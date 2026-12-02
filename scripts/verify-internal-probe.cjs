// Runs only against a fresh PostgreSQL cluster on loopback.
const {execFileSync,spawnSync}=require('node:child_process');
const {mkdtempSync,mkdirSync,readFileSync,rmSync}=require('node:fs');
const {tmpdir}=require('node:os');
const {join,resolve}=require('node:path');
const {createServer}=require('node:net');
const {parseArgs}=require('node:util');

function freePort(){
  return new Promise((resolvePort,reject)=>{
    const reserve=createServer();
    reserve.once('error',reject);
    reserve.listen(0,'127.0.0.1',()=>{
      const {port}=reserve.address();
      reserve.close(error=>error?reject(error):resolvePort(port));
    });
  });
}

async function main(){
  const {values:options}=parseArgs({options:{
    'pg-bin':{type:'string'},
    'week-fixture':{type:'string'},
    'output':{type:'string'},
    'browser':{type:'string'},
    'fixture-parser':{type:'boolean',default:false},
    'scenario':{type:'string',default:'all'}
  }});
  if(!options['pg-bin']||!options['week-fixture']||!options.output||!['week','month','all'].includes(options.scenario)){
    throw new Error('Provide --pg-bin, --week-fixture, --output and optionally --scenario=week|month|all or --browser');
  }
  const repo=resolve(__dirname,'..');
  const output=resolve(options.output);
  const binary=name=>join(resolve(options['pg-bin']),name);
  const cluster=mkdtempSync(join(tmpdir(),'bss-internal-probe-'));
  const started=Date.now();
  let dbStarted=false;
  try{
    mkdirSync(output,{recursive:true});
    const head=execFileSync('git',['rev-parse','HEAD'],{cwd:repo,encoding:'utf8'}).trim();
    const tree=execFileSync('git',['rev-parse','HEAD^{tree}'],{cwd:repo,encoding:'utf8'}).trim();
    const productChanges=execFileSync('git',['status','--porcelain','--','app.js','src','styles','design-system','backend/src','backend/migrations','openapi'],
      {cwd:repo,encoding:'utf8'}).trim();
    const env={...process.env,NODE_ENV:'test',TZ:'Europe/Zagreb',BSS_PROBE_LOCAL:'synthetic-only',
      BSS_IMPORT_UI_SYNTHETIC_TEST:'synthetic-ci-only',BSS_PROBE_HEAD:head,BSS_PROBE_TREE:tree,BSS_PROBE_PRODUCT_CHANGES:productChanges,
      BSS_PROBE_WEEK_FIXTURE:resolve(options['week-fixture']),BSS_PROBE_OUTPUT:output,BSS_PROBE_SCENARIO:options.scenario,
      BSS_PROBE_FIXTURE_PARSER:options['fixture-parser']?'true':'false',BSS_PROBE_BROWSER:options.browser&&resolve(options.browser)};
    execFileSync(process.execPath,['scripts/build.mjs'],{cwd:repo,env,stdio:'inherit'});
    const port=await freePort();
    execFileSync(binary('initdb'),['-D',cluster,'-U','postgres','-A','trust','--encoding=UTF8','--locale=C'],{stdio:'pipe'});
    execFileSync(binary('pg_ctl'),['-D',cluster,'-l',join(cluster,'postgres.log'),'-o',
      `-h 127.0.0.1 -p ${port} -c unix_socket_directories=`,'-w','start'],{stdio:'pipe'});
    dbStarted=true;
    env.BSS_TEST_DATABASE_URL=`postgres://postgres@127.0.0.1:${port}/postgres`;
    const result=spawnSync(process.execPath,['--import','tsx','test/internal-probe/run.ts'],{cwd:join(repo,'backend'),env,stdio:'inherit'});
    if(result.error)throw result.error;
    if(result.status!==0)process.exitCode=result.status||1;
  }catch(error){
    const log=join(cluster,'postgres.log');
    try{console.error(readFileSync(log,'utf8').trim().split('\n').slice(-6).join('\n'));}catch{
      // Initialization can fail before the server creates its log.
    }
    throw error;
  }finally{
    if(dbStarted)spawnSync(binary('pg_ctl'),['-D',cluster,'-m','fast','-w','stop'],{stdio:'ignore'});
    const stopped=!dbStarted||spawnSync(binary('pg_ctl'),['-D',cluster,'status'],{stdio:'ignore'}).status===3;
    if(stopped)rmSync(cluster,{recursive:true,force:true});
    else{
      console.error(`Could not confirm shutdown of the disposable cluster at ${cluster}`);
      process.exitCode=1;
    }
    console.log(`Internal probe runtime: ${((Date.now()-started)/1000).toFixed(1)} s`);
  }
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
