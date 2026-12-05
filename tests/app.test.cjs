const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const test = require('node:test');
const {JSDOM} = require('jsdom');

const html = fs.readFileSync('index.html','utf8');
const source = fs.readFileSync('app.js','utf8');
const apiAdapterSource = fs.readFileSync('src/adapters/api.js','utf8');
const apiStateSource = fs.readFileSync('src/adapters/api-state.js','utf8');
const reportAuthoritySource = fs.readFileSync('src/adapters/api-report-authority.js','utf8');
const coreSources = [
  'src/adapters/runtime.js',
  'src/adapters/api.js',
  'src/adapters/api-state.js',
  'src/adapters/api-covered-leave.js',
  'src/adapters/api-leave.js',
  'src/adapters/theme-bootstrap.js',
  'src/domain/contracts.js',
  'src/domain/time.js',
  'src/policies/access.js',
  'src/use-cases/attendance.js',
  'src/use-cases/leave.js',
  'src/use-cases/corrections.js',
  'src/views/registry.js',
  'src/views/events.js',
  'src/views/attendance-operational.js',
  'src/views/my-time-operational.js',
  'src/views/workers-operational.js',
  'src/views/navigation-operational.js',
  'src/views/approvals-operational.js',
  'src/views/reports-operational.js',
  'src/views/leave-calendar-operational.js',
  'src/views/home-operational.js',
  'src/views/terminal-operational.js',
  'src/views/access-operational.js',
  'src/views/audit-operational.js',
  'src/views/contextual-help.js',
  'src/views/documents.js',
  'src/views/month-picker.js',
  'src/views/date-picker.js',
  'src/views/time-picker.js'
].map(path=>fs.readFileSync(path,'utf8'));
const styleEntry = fs.readFileSync('styles.css','utf8');
const styleLayerPaths = [
  'styles/base.css',
  'styles/layouts.css',
  'styles/components.css',
  'styles/screens.css',
  'styles/navigation.css',
  'styles/themes.css',
  'styles/responsive.css'
];
const styleLayers = styleLayerPaths.map(path=>fs.readFileSync(path,'utf8'));
const styles = [styleEntry,...styleLayers].join('\n');
const manifest = JSON.parse(fs.readFileSync('manifest.json','utf8'));
const designTokens = fs.readFileSync('design-system/tokens.css','utf8');
const designGuideHtml = fs.readFileSync('design-system/index.html','utf8');
const designGuideStyles = fs.readFileSync('design-system/guide.css','utf8');
const designGuideScript = fs.readFileSync('design-system/guide.js','utf8');
const designSystemDoc = fs.readFileSync('BSS_DESIGN_SYSTEM_V1.md','utf8');
const designFoundationDoc = fs.readFileSync('BSS_DESIGN_FOUNDATION_V1.md','utf8');
const productContractDoc = fs.readFileSync('BSS_V1_PRODUCT_CONTRACT.md','utf8');
const brandBookHtml = fs.readFileSync('brand-book/index.html','utf8');
const brandBookStyles = fs.readFileSync('brand-book/brand.css','utf8');
const brandBookScript = fs.readFileSync('brand-book/brand.js','utf8');
const brandBookDoc = fs.readFileSync('BSS_BRAND_BOOK_V1.md','utf8');
const brandBookPdf = fs.readFileSync('output/pdf/BSS_BRAND-BOOK_v1.0_11.07.2026.pdf');
const technicalAudit = fs.readFileSync('BSS_TECHNICAL_AUDIT_V1.md','utf8');
const scopeFreezeDoc = fs.readFileSync('BSS_MVP_SCOPE_FREEZE_V1.md','utf8');
const scopeFreeze = JSON.parse(fs.readFileSync('bss-mvp-scope-v1.json','utf8'));
const demoRoadmap = fs.readFileSync('DEMO_3_ROADMAP.md','utf8');
const serviceWorker = fs.readFileSync('sw.js','utf8');
const themeBootstrap = fs.readFileSync('src/adapters/theme-bootstrap.js','utf8');
const packageConfig = JSON.parse(fs.readFileSync('package.json','utf8'));
const eslintConfig = fs.readFileSync('eslint.config.mjs','utf8');
const playwrightConfig = fs.readFileSync('playwright.config.cjs','utf8');
const e2eSource = fs.readFileSync('tests/e2e/app.spec.cjs','utf8');
const buildScript = fs.readFileSync('scripts/build.mjs','utf8');
const cloudflareConfig = fs.readFileSync('wrangler.toml','utf8');
const cloudflareHeaders = fs.readFileSync('_headers','utf8');
const cloudflareDeployment = fs.readFileSync('CLOUDFLARE_DEPLOYMENT.md','utf8');
const qualityWorkflow = fs.readFileSync('.github/workflows/quality.yml','utf8');
const frontendFinalReview = fs.readFileSync('BSS_FRONTEND_FINAL_REVIEW_V1.md','utf8');
const backendHandoff = fs.readFileSync('BSS_BACKEND_HANDOFF_V1.md','utf8');
const reportingProfile = fs.readFileSync('BSS_REPORTING_PROFILE_V1.md','utf8');
const frontendHandoff = JSON.parse(fs.readFileSync('bss-frontend-handoff-v1.json','utf8'));
const apiContractDraft = fs.readFileSync('openapi/bss-mvp-api-v1.yaml','utf8');
const sharedLeaveCalendarScope = fs.readFileSync('BSS_SHARED_LEAVE_CALENDAR_SCOPE_V1_1.md','utf8');
const frontendRelease = fs.readFileSync('BSS_FRONTEND_RELEASE_V1.md','utf8');
const screenMap = fs.readFileSync('BSS_SCREEN_MAP_V1.md','utf8');
const frontendReleaseWorkflow = fs.readFileSync('.github/workflows/frontend-release-v1.yml','utf8');

function hexToken(css,name){
  const match=css.match(new RegExp(`${name}:\\s*(#[0-9a-f]{6})`,'i'));
  assert.ok(match,`nedostaje heksadecimalna vrijednost za ${name}`);
  return match[1];
}
function contrastRatio(foreground,background){
  const luminance=hex=>{
    const rgb=hex.match(/[0-9a-f]{2}/gi).map(value=>parseInt(value,16)/255).map(value=>value<=.04045?value/12.92:((value+.055)/1.055)**2.4);
    return .2126*rgb[0]+.7152*rgb[1]+.0722*rgb[2];
  };
  const first=luminance(foreground),second=luminance(background);
  return (Math.max(first,second)+.05)/(Math.min(first,second)+.05);
}

function boot(role='admin',options={}){
  const dom = new JSDOM(html,{url:'https://bss.test/',runScripts:'outside-only'});
  const NativeDate=dom.window.Date;
  const today=options.today||'2026-07-10T08:14:00+02:00';
  dom.window.Date=class extends NativeDate{
    constructor(...args){super(...(args.length?args:[today]));}
    static now(){return new NativeDate(today).getTime();}
  };
  dom.window.TextEncoder = TextEncoder;
  dom.window.Blob = Blob;
  if(options.theme) dom.window.localStorage.setItem('bss-theme-v1',options.theme);
  const context = dom.getInternalVMContext();
  coreSources.forEach(coreSource=>vm.runInContext(coreSource,context));
  vm.runInContext(source,context);
  vm.runInContext(`state=clone(DEFAULT_STATE);state.demoMode=true;currentRole=${JSON.stringify(role)};logged=true;requestStatusFilter=currentRole==='worker'?'Svi':'Na čekanju';syncDemoRoleConfig();screen='home';render();`,context);
  return {
    window:dom.window,
    document:dom.window.document,
    state:()=>vm.runInContext('state',context),
    evaluate:expression=>vm.runInContext(expression,context)
  };
}

function loadAdapter(adapterSource,globals={}){
  const context=vm.createContext({URLSearchParams,setTimeout,clearTimeout,...globals});
  vm.runInContext(adapterSource,context);
  return context.BSSCore;
}

test('weekly attendance vraća zadnjih pet jedinstvenih ISO datuma kronološki',()=>{
  const app=boot();
  app.evaluate(`state.records=[
    {workerId:1,date:'2026-07-03',start:'08:00',end:'16:00'},
    {workerId:1,date:'2026-07-01',start:'08:00',end:'16:00'},
    {workerId:1,date:'2026-07-06',start:'08:00',end:'16:00'},
    {workerId:1,date:'2026-07-02',start:'08:00',end:'16:00'},
    {workerId:1,date:'2026-07-05',start:'08:00',end:'16:00'},
    {workerId:1,date:'2026-07-04',start:'08:00',end:'16:00'},
    {workerId:1,date:'2026-07-06',start:'09:00',end:'17:00'},
    {workerId:2,date:'2026-07-07',start:'08:00',end:'16:00'}
  ]`);

  assert.deepEqual(Array.from(app.evaluate('weeklyAttendance([1]).map(day=>day.date)')),['2026-07-02','2026-07-03','2026-07-04','2026-07-05','2026-07-06']);
});

test('API adapter koristi jednu refresh rotaciju za paralelne 401 odgovore',async()=>{
  let protectedCalls=0,refreshCalls=0;
  const fetch=async url=>{
    if(String(url).endsWith('/auth/refresh')){
      refreshCalls+=1;
      await new Promise(resolve=>setTimeout(resolve,10));
      return{ok:true,status:204};
    }
    protectedCalls+=1;
    if(protectedCalls<=2)return{ok:false,status:401,json:async()=>({code:'UNAUTHENTICATED'})};
    return{ok:true,status:200,json:async()=>({url})};
  };
  const api=loadAdapter(apiAdapterSource,{fetch}).api;
  const responses=await Promise.all([api.get('/workers'),api.get('/departments')]);
  assert.equal(refreshCalls,1);
  assert.equal(protectedCalls,4);
  assert.equal(responses.length,2);
});

test('API adapter koordinira refresh rotaciju između više browser tabova',async()=>{
  const values=new Map();
  const localStorage={
    getItem:key=>values.get(String(key))??null,
    setItem:(key,value)=>values.set(String(key),String(value))
  };
  let lockTail=Promise.resolve(),activeRefreshes=0,maximumRefreshes=0,refreshCalls=0,protectedStarted=0,releaseInitial;
  const initialBarrier=new Promise(resolve=>{releaseInitial=resolve;});
  const locks={request:(_name,operation)=>{
    const result=lockTail.then(operation);
    lockTail=result.catch(()=>undefined);
    return result;
  }};
  const fetch=async url=>{
    if(String(url).endsWith('/auth/refresh')){
      refreshCalls+=1;activeRefreshes+=1;maximumRefreshes=Math.max(maximumRefreshes,activeRefreshes);
      await new Promise(resolve=>setTimeout(resolve,2));
      activeRefreshes-=1;
      return{ok:true,status:204};
    }
    if(values.get('bss-auth-refresh-version-v1')!=='1'){
      protectedStarted+=1;
      if(protectedStarted===2)releaseInitial();
      await initialBarrier;
      return{ok:false,status:401,json:async()=>({code:'UNAUTHENTICATED'})};
    }
    return{ok:true,status:200,json:async()=>({ok:true})};
  };
  const first=loadAdapter(apiAdapterSource,{fetch,localStorage,navigator:{locks}}).api;
  const second=loadAdapter(apiAdapterSource,{fetch,localStorage,navigator:{locks}}).api;
  const responses=await Promise.all([first.get('/workers'),second.get('/departments')]);
  assert.equal(refreshCalls,1);
  assert.equal(maximumRefreshes,1);
  assert.equal(responses.every(item=>item.ok),true);
});

test('API adapter dovršava 204 prije uspjeha i ne ponavlja zahtjev kod greške čitanja',async()=>{
  let calls=0,release,entered,settled=false;
  const reading=new Promise(resolve=>{entered=resolve;});
  const body=new Promise(resolve=>{release=resolve;});
  const api=loadAdapter(apiAdapterSource,{AbortController,fetch:async(url,options)=>{
    assert.equal(url,'/api/v1/auth/logout');assert.equal(options.method,'POST');calls+=1;
    return{ok:true,status:204,text:()=>{
      if(calls>1)throw new Error('Synthetic empty response read failure');
      entered(true);return body;
    }};
  }}).api;
  const pending=api.post('/auth/logout').then(value=>{settled=true;return value;});
  assert.equal(await Promise.race([reading,pending.then(()=>false)]),true,'Read completion is required');
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(settled,false,'A response header alone is not completion');
  release('');assert.equal(await pending,null);assert.equal(calls,1);
  await assert.rejects(api.post('/auth/logout'),error=>error.code==='NETWORK_ERROR'&&error.status===0);
  assert.equal(calls,2,'A failed response read does not replay the mutation');
});

test('API adapter prekida zaglavljeni mrežni zahtjev stabilnom pogreškom',async()=>{
  class ImmediateAbortController{
    constructor(){this.signal={};}
    abort(){this.signal.onabort?.();}
  }
  const fetch=(_url,{signal})=>new Promise((_resolve,reject)=>{
    signal.onabort=()=>{const error=new Error('aborted');error.name='AbortError';reject(error);};
  });
  const api=loadAdapter(apiAdapterSource,{
    fetch,
    AbortController:ImmediateAbortController,
    setTimeout:callback=>{queueMicrotask(callback);return 1;},
    clearTimeout:()=>undefined
  }).api;
  await assert.rejects(api.get('/workers'),error=>error.code==='NETWORK_TIMEOUT'&&error.status===0);
});

test('API state dohvaća sve cursor stranice i ograničava paralelne RFID pozive',async()=>{
  const apiState=loadAdapter(apiStateSource).apiState;
  assert.equal(apiState.localTime('2026-07-17T22:30:00.000Z','Europe/Zagreb'),'00:30');
  assert.equal(apiState.localDate('2026-07-17T22:30:00.000Z','Europe/Zagreb'),'2026-07-18');
  assert.match(apiState.localDateTime('2026-07-17T22:30:00.000Z','Europe/Zagreb'),/18\. 07\. 2026.*00:30/);
  assert.equal(apiState.zonedDateTimeToIso('2026-07-17','08:00','Europe/Zagreb'),'2026-07-17T06:00:00.000Z');
  assert.equal(apiState.zonedDateTimeToIso('2026-01-17','08:00','Europe/Zagreb'),'2026-01-17T07:00:00.000Z');
  assert.throws(()=>apiState.zonedDateTimeToIso('2026-03-29','02:30','Europe/Zagreb'),/ne postoji/);
  assert.equal(apiState.attendanceTimeZone({provenance:{timezone:'Europe/Zagreb'}}),'Europe/Zagreb');
  assert.equal(apiState.attendanceTimeZone({provenance:{status:'legacy_unavailable'}}),'UTC');
  const contractual={checkIn:'2026-10-25T00:30:00.000Z',checkOut:null,provenance:{eventTimeInterpretations:[{
    sourceEventId:'event-1',eventType:'check_in',utcInstant:'2026-10-25T00:30:00.000Z',timezoneVersionId:'timezone-1',
    timezone:'Invalid/Future-Rule-Name',localTimestamp:'2026-10-25T02:30:00.000',utcOffsetSeconds:7200
  }]}};
  assert.equal(apiState.contractualAttendanceTime(contractual,'check_in'),'02:30');
  assert.equal(apiState.contractualAttendanceTime({...contractual,provenance:{eventTimeInterpretations:[]}},'check_in'),'Nepoznato');
  const corrected={...contractual,source:'approved_correction',checkIn:'2026-10-25T07:00:00.000Z',checkOut:'2026-10-25T15:00:00.000Z',
    provenance:{...contractual.provenance,status:'complete',timezone:'Europe/Zagreb'}};
  assert.equal(apiState.contractualAttendanceTime(corrected,'check_in'),'08:00');
  assert.equal(apiState.contractualAttendanceTime(corrected,'check_out'),'16:00');
  assert.equal(apiState.contractualAttendanceTime({...corrected,provenance:{status:'legacy_unavailable'}},'check_in'),'Nepoznato');
  assert.match(apiStateSource,/start:contractualAttendanceTime\(item,'check_in'\),end:contractualAttendanceTime\(item,'check_out'\)/);
  const calls=[];
  const api={get:async(_path,params)=>{
    calls.push(params);
    return params.cursor
      ?{items:[3],page:{nextCursor:null,total:3}}
      :{items:[1,2],page:{nextCursor:'next',total:3}};
  }};
  const page=await apiState.getAllPages(api,'/items',{status:'active'});
  assert.deepEqual(Array.from(page.items),[1,2,3]);
  assert.equal(calls[0].limit,200);
  assert.equal(calls[1].cursor,'next');

  let active=0,maximumActive=0;
  const values=Array.from({length:12},(_,index)=>index);
  const result=await apiState.mapWithConcurrency(values,3,async value=>{
    active+=1;maximumActive=Math.max(maximumActive,active);
    await new Promise(resolve=>setTimeout(resolve,2));
    active-=1;return value*2;
  });
  assert.deepEqual(Array.from(result),values.map(value=>value*2));
  assert.equal(maximumActive,3);
});

test('API mode displays approved leave by worker ID and exact dates',async()=>{
  const apiState=loadAdapter(apiStateSource).apiState;
  const session={user:{role:'manager'},organization:{timezone:'Europe/Zagreb'},effectiveScope:{selfWorkerId:null}};
  const worker={id:'worker-1',name:'Isto ime',departmentId:'dept-1',status:'active',annualLeaveAllowance:5};
  const request={id:'leave-1',workerId:worker.id,typeCode:'annual_leave',status:'approved',
    startDate:'2030-01-07',endDate:'2030-01-15',approvedDates:['2030-01-07','2030-01-08','2030-01-10','2030-01-11','2030-01-15']};
  const legacy={...request,id:'leave-2',workerId:'worker-3'};
  delete legacy.approvedDates;
  const api={
    get:async path=>({
      '/workers':{items:[worker,{...worker,id:'worker-2'},{...worker,id:'worker-3'}]},
      '/leave-requests':{items:[request,legacy]},
      '/attendance':{items:[{id:'attendance-1',workerId:worker.id,workDate:'2030-01-09',
        status:'active',checkIn:'2030-01-09T07:00:00Z',checkOut:null}]}
    })[path]??[],
    getWithMeta:async()=>({data:[]})
  };
  const gap=await apiState.hydrate(api,session,'2030-01-09');
  assert.deepEqual(Array.from(gap.state.workers,item=>item.status),['Prisutan','Odsutna','Godišnji']);
  const approved=await apiState.hydrate(api,session,'2030-01-10');
  assert.deepEqual(Array.from(approved.state.workers,item=>item.status),['Godišnji','Odsutna','Godišnji']);
});

test('worker dashboard renders the server balance including zero and missing data',()=>{
  const app=boot('worker');
  app.evaluate(`state.demoMode=false;
    currentWorker().leaveBalance={year:2026,allowanceDays:5,approvedDays:0,plannedDays:5,remainingDays:5,availableDays:0};
    render();`);
  const available=()=>app.document.querySelector('.worker-summary-row[data-bss-action="navigate(\'vacations\')"] strong').textContent.trim();
  assert.equal(available(),'0 dana');
  app.evaluate(`currentWorker().leaveBalance.availableDays=2; render();`);
  assert.equal(available(),'2 dana');
  app.evaluate(`currentWorker().leaveBalance.year=2025; render();`);
  assert.equal(available(),'—');
});

test('svaka uloga može otvoriti samo svoje ekrane bez greške',()=>{
  for(const role of ['admin','manager','worker','accountant']){
    const {window,document} = boot(role);
    const targets = [...new Set([...document.querySelectorAll('.desktop-nav .drawer-item')]
      .map(item=>item.getAttribute('data-bss-action').match(/'([^']+)'/)?.[1]).filter(Boolean))];
    assert.ok(targets.length >= 3);
    for(const target of targets){
      window.navigate(target);
      assert.ok(document.querySelector('.screen'));
      assert.equal(document.querySelector('#content').textContent.includes('undefined'),false);
    }
  }
});

test('evidencija i RFID simulator su odvojeni',()=>{
  const {window,document} = boot('admin');
  window.navigate('attendance');
  assert.ok(document.querySelector('table'));
  assert.equal(document.querySelector('.rfid-ring'),null);
  window.navigate('terminalDemo');
  assert.ok(document.querySelector('.rfid-ring'));
});

test('UX/UI Cleanup v1 svodi dashboard na četiri KPI-ja i tablični dnevni pregled',()=>{
  const {window,document,state} = boot('admin');
  assert.equal(document.querySelector('.version-chip'),null);
  assert.match(document.querySelector('.side-brand').textContent,/BSS/);
  assert.match(document.querySelector('.side-brand').textContent,/Bognar Smart Systems/);
  assert.match(document.querySelector('.side-footer').textContent,/People\. Work\. Progress\./);
  assert.equal(document.querySelectorAll('.home-summary-strip .home-summary-item').length,4);
  assert.equal(document.querySelector('[data-kpi="present"] b').textContent,'3');
  assert.equal(document.querySelector('[data-kpi="absent"] b').textContent,'3');
  assert.ok(document.querySelector('[data-kpi="review"]'));
  assert.ok(document.querySelector('[data-kpi="pending"]'));
  assert.equal(document.querySelector('.weekly-chart'),null);
  assert.equal(document.querySelectorAll('.weekly-attendance-table tbody tr').length,5);
  assert.equal(document.querySelectorAll('.home-attendance-pairs tbody tr').length,6);
  const metrics=window.dashboardMetrics(state().workers.filter(worker=>worker.active));
  assert.equal(metrics.active,7);
  assert.ok(metrics.monthMinutes>0);
  assert.ok(metrics.overtime>=0);
});

test('Visual Design Gate shell checkpoint koristi light enterprise desktop shell',()=>{
  const {window,document}=boot('admin');
  assert.equal(document.querySelector('.desktop-sidebar')?.tagName,'ASIDE');
  assert.match(document.querySelector('.side-brand')?.textContent||'',/Bognar Smart Systems/);
  assert.match(document.querySelector('.side-footer')?.textContent||'',/People\. Work\. Progress\./);
  window.switchRole('worker');
  assert.match(document.querySelector('.desktop-nav')?.textContent||'',/Kalendar/);
  assert.doesNotMatch(document.querySelector('.desktop-nav')?.textContent||'',/Zajednički godišnji/);
});

test('Attendance polish v2 zadržava semantičku boju samo kao signal',()=>{
  assert.match(styles,/Attendance polish v2: restrained enterprise semantics/);
  assert.match(styles,/background:transparent!important/);
  assert.match(styles,/td:nth-child\(9\) \.pill/);
  assert.match(styles,/td:nth-child\(10\) \.pill\.red/);
  assert.match(styles,/box-shadow:none/);
});

test('visual pass 2 uklanja dekorativne KPI ikone i koristi jedinstveni enterprise summary strip',()=>{
  const admin=boot('admin');
  admin.window.navigate('attendance');
  assert.equal(admin.document.querySelectorAll('.attendance-operational-kpis .attendance-op-kpi').length,5);
  assert.equal(admin.document.querySelectorAll('.attendance-op-icon').length,0);
  assert.match(admin.document.querySelector('.attendance-operational-kpis').textContent,/Prisutni/);
  admin.window.navigate('terminal');
  assert.equal(admin.document.querySelectorAll('.terminal-operational-kpis>button').length,4);
  assert.match(styles,/Owner visual review pass 2 — enterprise summary grammar/);
  assert.match(styles,/\.attendance-operational-kpis\{[\s\S]*?grid-template-columns:repeat\(5,minmax\(0,1fr\)\)/);
  assert.match(styles,/\.terminal-operational-kpis\{[\s\S]*?grid-template-columns:repeat\(4,minmax\(0,1fr\)\)/);
  assert.match(styles,/\.attendance-op-icon\{display:none!important\}/);
});

test('Attendance operational checkpoint odvaja status i anomaliju uz dnevni KPI strip',()=>{
  const {window,document}=boot('admin');
  window.navigate('attendance');
  assert.equal(document.querySelectorAll('.attendance-operational-kpis .attendance-op-kpi').length,5);
  for(const label of ['Prisutni','Bez dolaska','Odsutni','Anomalije','Ukupno']) assert.match(document.querySelector('.attendance-operational-kpis').textContent,new RegExp(label));
  const headers=[...document.querySelectorAll('.attendance-operational-table th')].map(node=>node.textContent.trim());
  assert.ok(headers.includes('Status'));
  assert.ok(headers.includes('Anomalija'));
  assert.ok(headers.includes('Planirano'));
  assert.equal(document.querySelectorAll('.attendance-operational-table tbody tr').length,7);
  window.setAttendanceDailyFilter('anomaly');
  assert.ok(document.querySelectorAll('.attendance-operational-table tbody tr').length>=1);
  assert.match(document.querySelector('.attendance-history-heading').textContent,/Povijest evidencije/);
});

test('UX/UI Cleanup v1.1 koristi tablice i kompaktne informacijske sažetke bez promjene funkcija',()=>{
  const admin=boot('admin');
  const screens=[
    ['workers','.workers-table'],
    ['shifts','.shifts-table'],
    ['requests','.requests-table'],
    ['corrections','.corrections-table'],
    ['audit','.audit-table']
  ];
  for(const [screen,selector] of screens){
    admin.window.navigate(screen);
    assert.ok(admin.document.querySelector(selector),`${screen} mora imati tablični prikaz`);
  }
  admin.window.navigate('vacations');
  assert.equal(admin.document.querySelectorAll('.year-calendar .month-card').length,12);
  assert.equal(admin.document.querySelector('.vacation-summary-card'),null);
  assert.ok(admin.document.querySelector('.department-capacity-table'));
  assert.ok(admin.document.querySelector('.vacation-balance-table'));

  const manager=boot('manager');
  assert.equal(manager.document.querySelectorAll('.home-summary-strip .home-summary-item').length,4);
  assert.ok(manager.document.querySelector('.workers-table'));

  const worker=boot('worker');
  const homeText=worker.document.querySelector('#content').textContent;
  assert.doesNotMatch(homeText,/Završeni sati u srpnju|Moji zadnji zapisi|Brze akcije/);
  assert.ok(worker.document.querySelector('.worker-home-workspace'));
  assert.ok(worker.document.querySelector('.worker-today-card'));
  assert.equal(worker.document.querySelectorAll('.worker-today-grid dt').length,3);
  assert.ok(worker.document.querySelector('.worker-today-card .worker-today-action[data-bss-action]'));
  assert.equal(worker.document.querySelectorAll('.worker-summary-row[data-bss-action]').length,4);
  worker.window.navigate('mytime');
  assert.ok(worker.document.querySelector('.mytime-summary-card'));
  assert.ok(worker.document.querySelector('.mytime-summary-grid>button[data-bss-action]'));
  assert.equal(worker.document.querySelectorAll('.mytime-summary-grid>button[data-bss-action]').length,4);
  assert.equal(worker.document.querySelector('.time-donut'),null);
  assert.equal(worker.document.querySelector('.data-summary-metrics'),null);
  assert.equal(worker.document.querySelector('.attendance-kpis'),null);
  let reviewButton=worker.document.querySelector('[data-bss-action="setMyTimeReview(true)"]');
  assert.ok(reviewButton);
  assert.equal(reviewButton.disabled,true);
  worker.state().records.find(record=>record.workerId===1&&record.date==='2026-07-09').status='Nepotpun zapis';
  worker.window.render();
  reviewButton=worker.document.querySelector('[data-bss-action="setMyTimeReview(true)"]');
  assert.equal(reviewButton.disabled,false);
  assert.match(reviewButton.textContent,/Za provjeru/);
  assert.doesNotMatch(worker.document.querySelector('#myTimeRecords').textContent,/Marko Marić|Petra Novak/);
});

test('svaki KPI i kompaktni brojčani sažetak ima drill-down bez slijepih kartica',()=>{
  const {window,document}=boot('admin');
  const dashboardActions={
    present:"openWorkerStatus('Prisutni')",
    review:'openAttendanceReview()',
    absent:"openWorkerStatus('Odsutni danas')",
    pending:'openPendingRequests()'
  };
  for(const [key,action] of Object.entries(dashboardActions)){
    const card=document.querySelector(`[data-kpi="${key}"]`);
    assert.equal(card.tagName,'BUTTON');
    assert.equal(card.getAttribute('data-bss-action'),action);
  }

  document.querySelector('[data-kpi="present"]').click();
  assert.match(document.querySelector('.tabs .active').textContent,/Prisutni/);
  window.navigate('home');
  document.querySelector('[data-kpi="review"]').click();
  assert.match(document.querySelector('.attendance-tabs button.active').textContent,/Za provjeru/);
  window.navigate('home');
  document.querySelector('[data-kpi="absent"]').click();
  assert.match(document.querySelector('.tabs .active').textContent,/Odsutni danas/);
  window.navigate('home');
  document.querySelector('[data-kpi="pending"]').click();
  assert.match(document.querySelector('.request-tabs button.active').textContent,/Na čekanju/);

  const summarySelectors=[
    '.home-summary-strip>.home-summary-item','.worker-today-card .worker-today-action','.worker-summary-row','.attendance-operational-kpis>.attendance-op-kpi',
    '.data-summary-metrics>*','.vacation-balance-grid>*','.admin-kpis>*','.terminal-kpis>*'
  ].join(',');
  for(const role of ['admin','manager','worker','accountant']){
    const app=boot(role);
    for(const screen of app.window.allowedScreens()){
      app.window.navigate(screen);
      for(const element of app.document.querySelectorAll(summarySelectors)){
        assert.equal(element.tagName,'BUTTON',`${role}/${screen}: ${element.className||element.parentElement?.className}`);
        assert.ok(element.hasAttribute('data-bss-action'),`${role}/${screen}: sažetak mora imati odredište`);
      }
    }
  }
});

test('user-facing business copy zadržava najmanje xs tipografsku skalu',()=>{
  assert.match(styles,/Owner visual readability sweep v2/);
  assert.match(styles,/\.table-card-heading p,[\s\S]*?font-size:var\(--bss-font-size-xs\)/);
  assert.match(styles,/\.table-actions button,[\s\S]*?font-size:var\(--bss-font-size-xs\)/);
  assert.match(styles,/\.terminal-identity,[\s\S]*?font-size:var\(--bss-font-size-xs\)/);
  assert.match(styles,/\.settings-workspace \.settings-tabs button,[\s\S]*?font-size:var\(--bss-font-size-xs\)/);
});

test('sekundarne tablične akcije koriste neutralni enterprise chrome',()=>{
  assert.match(styles,/Owner visual review — neutral secondary action chrome/);
  assert.match(styles,/\.table-detail-btn,[\s\S]*?background:var\(--bss-color-bg-surface\)/);
  assert.match(styles,/\.table-actions button:hover,[\s\S]*?background:var\(--bss-color-bg-hover\)/);
  assert.match(styles,/\.table-detail-btn\.danger,[\s\S]*?background:var\(--bss-color-danger-soft\)/);
});

test('operativni filteri koriste neutralni sivo-bijeli active treatment',()=>{
  assert.match(styles,/Owner visual review — neutral operational filters/);
  assert.match(styles,/\.request-tabs button\.active,[\s\S]*?background:var\(--bss-color-bg-subtle\)/);
  assert.match(styles,/\.workers-tabs \.tab\.active,[\s\S]*?border-color:var\(--bss-color-border-strong\)/);
  assert.match(styles,/\.view-switch button\.active,[\s\S]*?color:var\(--bss-color-text\)/);
});

test('statični sažeci vizualno se razlikuju od interaktivnih kontrola',()=>{
  assert.match(styles,/Owner visual review — interaction affordance clarity/);
  assert.match(styles,/\.approval-summary>div,[\s\S]*?background:var\(--bss-color-bg-subtle\)/);
  assert.match(styles,/\.access-summary>button\.active\{[\s\S]*?box-shadow:inset/);
  assert.match(styles,/\.terminal-operational-kpis>button,[\s\S]*?cursor:pointer/);
});

test('statusni filteri nemaju paralelni dekorativni duplikat',()=>{
  const requests=boot('admin');
  requests.window.navigate('requests');
  assert.equal(requests.document.querySelector('.approval-summary'),null);
  assert.equal(requests.document.querySelectorAll('.request-tabs').length,1);

  const workers=boot('admin');
  workers.window.navigate('workers');
  assert.equal(workers.document.querySelector('.workers-summary'),null);
  assert.equal(workers.document.querySelectorAll('.workers-tabs').length,1);

  const access=boot('admin');
  access.window.navigate('roles');
  assert.equal(access.document.querySelectorAll('.access-summary').length,1);
  assert.equal(access.document.querySelector('.access-filter'),null);
});

test('Kalendar operational checkpoint zadržava privacy-minimized podatke i jednostavan naziv',()=>{
  const worker=boot('worker');
  worker.window.navigate('sharedLeave');
  assert.equal(worker.document.querySelector('.section-title h1').textContent,'Kalendar');
  assert.match(worker.document.querySelector('.calendar-privacy-card').textContent,/samo ime zaposlenika i odobreni datumi godišnjeg/i);
  assert.equal(worker.document.querySelectorAll('.shared-leave-table th').length,3);
  assert.doesNotMatch(worker.document.querySelector('.shared-leave-table').textContent,/bolovanje|razlog|napomena|saldo/i);
  assert.equal(worker.document.querySelector('.scope-switch'),null);
});

test('zajednički godišnji je frontend demo za sve uloge i prikazuje samo odobrene minimalne podatke',()=>{
  for(const role of ['admin','manager','worker','accountant']){
    const app=boot(role);
    assert.ok(app.window.allowedScreens().includes('sharedLeave'));
    app.window.navigate('sharedLeave');
    assert.equal(app.document.querySelector('.section-title h1').textContent,'Kalendar');
    assert.equal(app.evaluate("sharedLeaveRequests().every(request=>request.type==='Godišnji odmor'&&request.status==='Odobreno')"),true);
    const text=app.document.querySelector('#content').textContent;
    assert.doesNotMatch(text,/Obiteljski odmor|Privatne obveze|Glavni godišnji|Bolovanje/);
    assert.ok(app.document.querySelector('.shared-leave-table'));
  }

  const admin=boot('admin');
  admin.window.navigate('sharedLeave');
  assert.equal(admin.document.querySelectorAll('.scope-switch button').length,3);
  admin.window.setSharedLeaveVisibility('organization');
  assert.equal(admin.state().sharedLeaveVisibility,'organization');
  assert.equal(admin.document.querySelectorAll('.shared-leave-table tbody tr').length,5);
  assert.equal(admin.document.querySelectorAll('.shared-leave-table th').length,3);
  assert.match(admin.document.querySelector('.shared-leave-table thead').textContent,/Zaposlenik.*Od.*Do/s);
  assert.doesNotMatch(admin.document.querySelector('.shared-leave-table').textContent,/napomena|razlog|status/i);

  const worker=boot('worker');
  worker.window.navigate('sharedLeave');
  assert.equal(worker.document.querySelector('.scope-switch'),null);
  assert.match(worker.document.querySelector('.shared-scope-readonly').textContent,/Odjel/);
  assert.equal(worker.evaluate("sharedLeaveRequests().every(request=>workerById(request.workerId).dept===currentWorker().dept)"),true);
});

test('kalendar koristi jednu period kontrolu bez duplog mjeseca iznad sadržaja',()=>{
  const worker=boot('worker');
  worker.window.navigate('vacations');
  worker.window.setCalendarMode('month');
  assert.equal(worker.document.querySelector('.calendar-workspace-toolbar'),null);
  assert.equal(worker.document.querySelectorAll('.calendar-card-toolbar').length,1);
  assert.equal(worker.document.querySelectorAll('.calendar-period-control button').length,2);
  assert.equal(worker.document.querySelector('.month-view>.month-card>h3')?.textContent.trim(),'srpanj 2026');
  worker.window.navigate('sharedLeave');
  assert.equal(worker.document.querySelector('.calendar-workspace-toolbar'),null);
  assert.equal(worker.document.querySelectorAll('.calendar-card-toolbar').length,1);
  assert.match(styles,/Owner visual review — calendar controls deduplicated/);
  assert.match(styles,/\.month-view>\.month-card>h3\{display:none\}/);
});

test('visual pass 2 zadržava oštriji calendar i leave surface treatment',()=>{
  assert.match(styles,/Owner visual review pass 2 — calendar and leave surface sharpness/);
  assert.match(styles,/\.leave-calendar-card \.month-card,[\s\S]*?border-radius:7px/);
  assert.match(styles,/\.month-view \.day\{[\s\S]*?border-radius:5px/);
  assert.match(styles,/\.leave-request-card\{[\s\S]*?border-radius:7px/);
  assert.match(styles,/\.leave-request-body>div,[\s\S]*?border-radius:6px/);
});

test('visual pass 2 uklanja dupli count i iz attendance/request headinga',()=>{
  const admin=boot('admin');
  admin.window.navigate('attendance');
  assert.equal(admin.document.querySelector('.attendance-operational-card .table-card-heading .pill'),null);
  admin.window.navigate('requests');
  assert.equal(admin.document.querySelector('.approval-table-card .table-card-heading .pill'),null);
  assert.ok(admin.document.querySelector('.request-tabs button.active'));
});

test('visual pass 2 uklanja ponovljene brojeve iz summary i table headinga',()=>{
  const admin=boot('admin');
  admin.window.navigate('corrections');
  assert.equal(admin.document.querySelector('.corrections-operational-card .table-card-heading .pill'),null);
  admin.window.navigate('audit');
  assert.equal(admin.document.querySelector('.audit-evidence-card .table-card-heading .pill'),null);
  admin.window.navigate('shifts');
  assert.equal(admin.document.querySelector('.shifts-operational-card .table-card-heading .pill'),null);
  assert.equal(admin.document.querySelectorAll('.shifts-summary>div').length,4);
});

test('visual pass 2 usklađuje moje sate i postavke s enterprise summary grammarom',()=>{
  const worker=boot('worker');
  worker.window.navigate('mytime');
  assert.equal(worker.document.querySelectorAll('.mytime-summary-grid>button').length,4);
  const admin=boot('admin');
  admin.window.navigate('settings');
  assert.equal(admin.document.querySelectorAll('.settings-workspace .admin-kpis>button').length,4);
  assert.match(styles,/Owner visual review pass 2 — personal\/admin summary consistency/);
  assert.match(styles,/\.mytime-summary-grid\{[\s\S]*?grid-template-columns:repeat\(4,minmax\(0,1fr\)\)/);
  assert.match(styles,/\.settings-workspace \.admin-kpis\{[\s\S]*?border-radius:7px/);
});

test('visual pass 2 usklađuje korekcije, audit i prava pristupa s enterprise summary grammarom',()=>{
  const admin=boot('admin');
  admin.window.navigate('corrections');
  assert.equal(admin.document.querySelectorAll('.approval-summary>div').length,4);
  admin.window.navigate('audit');
  assert.equal(admin.document.querySelectorAll('.audit-summary>div').length,4);
  admin.window.navigate('roles');
  assert.equal(admin.document.querySelectorAll('.access-summary>button').length,4);
  assert.match(styles,/Owner visual review pass 2 — secondary enterprise summary strips/);
  assert.match(styles,/\.approval-summary,[\s\S]*?\.access-summary\{[\s\S]*?border-radius:7px/);
  assert.match(styles,/\.access-summary>button\.active\{[\s\S]*?box-shadow:inset 0 -2px 0 var\(--bss-color-accent-text\)/);
});

test('Zahtjevi uklanjaju duplicirani sažetak, a korekcije čuvaju jedini operativni sažetak',()=>{
  const admin=boot('admin');
  admin.window.navigate('requests');
  assert.equal(admin.document.querySelector('.approval-summary'),null);
  assert.equal(admin.document.querySelectorAll('.request-tabs button').length,5);
  assert.match(admin.document.querySelector('.request-tabs button.active').textContent,/Na čekanju/);
  admin.window.openRequestDecision(1);
  assert.ok(admin.document.querySelector('#modal').classList.contains('open'));
  assert.match(admin.document.querySelector('#modal').textContent,/Marko Marić|Obiteljski odmor/);
  admin.window.closeModal();
  admin.window.navigate('corrections');
  assert.equal(admin.document.querySelectorAll('.approval-summary>div').length,4);
  assert.match(admin.document.querySelector('.corrections-operational-card').textContent,/Izvorno/);
  assert.match(admin.document.querySelector('.corrections-operational-card').textContent,/Predloženo/);
  const beforeCorrection=admin.state().corrections.find(item=>item.id===1).status;
  assert.equal(beforeCorrection,'Na čekanju');
  admin.window.updateCorrection(1,'Odobreno');
  assert.equal(admin.state().corrections.find(item=>item.id===1).status,'Odobreno');
  assert.match(admin.state().audit[0].action,/Odobrena korekcija/);
});

test('sharpness pass ostaje konzistentan na ekranima i compact layoutu',()=>{
  assert.match(styles,/Owner visual review — sharpness pass residual cleanup/);
  assert.match(styles,/\.admin-kpis,[\s\S]*?border-radius:8px/);
  assert.match(styles,/\.attendance-live-item\{[\s\S]*?border-radius:7px/);
  assert.match(styles,/Owner visual review — keep sharpness on compact layouts/);
  assert.match(styles,/@media\(max-width:959px\)\{[\s\S]*?\.card\{border-radius:8px\}/);
  assert.match(styles,/\.form input,[\s\S]*?border-radius:7px/);
});

test('enterprise sharpness pass smanjuje soft i pill treatment',()=>{
  assert.match(styles,/Owner visual review — enterprise sharpness pass/);
  assert.match(styles,/\.card\{[\s\S]*?border-radius:8px;[\s\S]*?box-shadow:none/);
  assert.match(styles,/\.pill\{[\s\S]*?border-radius:6px/);
  assert.match(styles,/\.avatar\{[\s\S]*?background:var\(--bss-color-bg-subtle\)/);
  assert.match(styles,/Owner visual review — enterprise navigation sharpness/);
  assert.match(styles,/\.drawer-item\{[\s\S]*?border-radius:6px/);
  assert.match(styles,/Owner visual review — business density and sharpness/);
  assert.match(styles,/\.request-tabs button,[\s\S]*?border-radius:6px/);
  assert.match(styles,/Owner visual review — desktop sharpness override/);
  assert.match(styles,/\.desktop-nav \.drawer-item\.active\{[\s\S]*?box-shadow:inset 2px 0 0 var\(--bss-color-accent-text\)/);
});

test('public demo credentials koriste isti neutralni login treatment i tocan CTA copy',()=>{
  const demoAuthCss=fs.readFileSync('src/demo-auth.css','utf8');
  const demoAuthJs=fs.readFileSync('src/demo-auth.js','utf8');
  assert.match(demoAuthCss,/background:var\(--bss-color-bg-subtle\)/);
  assert.match(demoAuthCss,/font-size:var\(--bss-font-size-xs\)/);
  assert.match(demoAuthJs,/Odaberi demo ulogu i klikni „Prijavi se”/);
  assert.doesNotMatch(demoAuthJs,/Uđi u BSS/);
});

test('login entry point koristi vecu tipografiju i centrirani fokus',()=>{
  assert.match(styles,/Owner visual review — focused login entry point/);
  assert.match(styles,/\.login\{[\s\S]*?place-items:center/);
  assert.match(styles,/\.login-inner\{[\s\S]*?width:min\(480px,100%\)/);
  assert.match(styles,/\.brand\{[\s\S]*?text-align:center/);
  assert.match(styles,/\.brand h1\{[\s\S]*?font-size:34px/);
  assert.match(styles,/\.login \.form input,[\s\S]*?font-size:13px/);
  assert.match(styles,/\.primary-login\{[\s\S]*?font-size:14px/);
});

test('login auth shell koristi neutralni enterprise treatment bez promjene login forme',()=>{
  const {document}=boot('admin',false);
  assert.match(document.querySelector('.brand').textContent,/Bognar Smart Systems/);
  assert.ok(document.querySelector('#loginEmail'));
  assert.ok(document.querySelector('#loginPassword'));
  assert.ok(document.querySelector('.primary-login'));
  assert.match(styles,/enterprise auth shell/);
  assert.match(styles,/\.login\{[^}]*background:var\(--bss-color-bg-canvas\)/);
  assert.match(styles,/\.mark\{[^}]*background:var\(--bss-color-brand-mark\)/);
});

test('Početna operational checkpoint koristi enterprise workspace grammar i čuva drill-down akcije',()=>{
  const admin=boot('admin');
  admin.window.navigate('home');
  assert.equal(admin.document.querySelector('.dashboard-hero'),null);
  assert.equal(admin.document.querySelectorAll('.home-summary-strip .home-summary-item').length,4);
  assert.ok(admin.document.querySelector('[data-kpi="review"]'));
  const worker=boot('worker');
  assert.doesNotMatch(worker.document.querySelector('#content').textContent,/Marko Marić|Petra Novak|Ana Kovač/);
  assert.match(worker.document.querySelector('.worker-home-workspace').textContent,/Moji dokumenti/);
  const accountant=boot('accountant');
  assert.match(accountant.document.querySelector('#content').textContent,/Samo čitanje/);
});


test('Home usvaja Reports enterprise grammar bez gubitka operativnih akcija',()=>{
  const admin=boot('admin');
  admin.window.navigate('home');
  assert.ok(admin.document.querySelector('.home-workspace-head'));
  assert.match(admin.document.querySelector('.home-workspace-scope').textContent,/Cijela tvrtka/);
  assert.equal(admin.document.querySelectorAll('.home-summary-strip .home-summary-item').length,4);
  assert.equal(admin.document.querySelectorAll('.home-queue-row[data-bss-action]').length>0,true);
  assert.ok(admin.document.querySelector('.home-operations-card'));
  assert.equal(admin.document.querySelectorAll('.home-operations-card .home-panel-section').length,2);
  assert.match(styles,/Owner visual review — Reports grammar adopted on Home/);
  assert.match(styles,/\.home-summary-strip\{[\s\S]*?grid-template-columns:repeat\(4,minmax\(0,1fr\)\)/);
  assert.match(styles,/\.home-queue-row\{[\s\S]*?border-bottom:1px solid var\(--bss-color-border\)/);
});

test('owner readability sweep koristi frozen Design System tipografsku skalu za poslovni tekst',()=>{
  assert.match(styles,/Owner visual readability sweep/);
  assert.match(styles,/worker-today-head p\{[\s\S]*?font-size:var\(--bss-font-size-sm\)/);
  assert.match(styles,/workers-table td:nth-child\(5\)>small\{[\s\S]*?font-size:var\(--bss-font-size-sm\)/);
  assert.match(styles,/worker-today-grid dt\{[\s\S]*?font-size:var\(--bss-font-size-sm\)/);
  assert.match(styles,/\.pill\{[\s\S]*?font-size:var\(--bss-font-size-xs\)/);
  assert.match(styles,/th\{[\s\S]*?font-size:var\(--bss-font-size-xs\)/);
  assert.match(styles,/\.nav-item\{[\s\S]*?font-size:var\(--bss-font-size-xs\)/);
});

test('owner visual review fixes razdvajaju smjenu, worker facts i demo alate',()=>{
  const admin=boot('admin');
  admin.window.navigate('workers');
  const shiftCell=admin.document.querySelector('.workers-table tbody tr td:nth-child(5)');
  assert.equal(shiftCell.querySelectorAll('b').length,1);
  assert.equal(shiftCell.querySelectorAll('small').length,1);
  admin.window.openDrawer();
  const demoTools=admin.document.querySelector('.demo-tools');
  assert.ok(demoTools);
  assert.equal(demoTools.open,true);
  assert.ok(demoTools.querySelector('select[data-bss-change]'));
  assert.match(demoTools.querySelector('summary').textContent,/nije dio korisničkog sučelja/);
  const worker=boot('worker');
  assert.ok(worker.document.querySelector('.worker-home-workspace'));
  assert.deepEqual(Array.from(worker.document.querySelectorAll('.worker-today-grid dt'),item=>item.textContent),['Dolazak','Odlazak','Evidentirano']);
  assert.match(worker.document.querySelector('.worker-summary-card').textContent,/Raspoloživi godišnji/);
});

test('primarna desktop navigacija razlikuje operativni fokus po ulozi',()=>{
  const admin=boot('admin');
  const adminPrimary=[...admin.document.querySelectorAll('.desktop-nav-primary .nav-label')].map(node=>node.textContent.trim());
  assert.deepEqual(adminPrimary,['Početna','Evidencija','Radnici','Kalendar','Zahtjevi','Izvještaji']);

  const manager=boot('manager');
  const managerPrimary=[...manager.document.querySelectorAll('.desktop-nav-primary .nav-label')].map(node=>node.textContent.trim());
  assert.deepEqual(managerPrimary,['Početna','Evidencija tima','Moj tim','Godišnji tima','Zahtjevi']);

  const worker=boot('worker');
  const workerPrimary=[...worker.document.querySelectorAll('.desktop-nav-primary .nav-label')].map(node=>node.textContent.trim());
  assert.deepEqual(workerPrimary,['Početna','Moji sati','Moj godišnji','Kalendar','Moji zahtjevi','Moji dokumenti']);

  const accountant=boot('accountant');
  const accountantPrimary=[...accountant.document.querySelectorAll('.desktop-nav-primary .nav-label')].map(node=>node.textContent.trim());
  assert.deepEqual(accountantPrimary,['Početna','Izvještaji','Dokumenti','Kalendar']);
});

test('desktop navigacija prikazuje samo primarne Admin stavke i puni izbornik ostaje u draweru',()=>{
  const {document}=boot('admin');
  const primary=[...document.querySelectorAll('.desktop-nav-primary .drawer-item .nav-label')].map(node=>node.textContent.trim());
  assert.deepEqual(primary,['Početna','Evidencija','Radnici','Kalendar','Zahtjevi','Izvještaji']);
  assert.equal(document.querySelectorAll('.desktop-more').length,1);
  const drawer=document.querySelector('#drawer').textContent;
  for(const label of ['Smjene','Godišnji','Korekcije','Terminali','Prava pristupa','Audit log','Postavke']) assert.match(drawer,new RegExp(label));
});

test('Detalj radnika operational checkpoint zadržava profile RFID i access granice',()=>{
  const admin=boot('admin');
  admin.window.openWorker(1);
  assert.ok(admin.document.querySelector('.worker-detail-workspace'));
  assert.equal(admin.document.querySelectorAll('.worker-detail-tabs .tab').length,4);
  assert.ok(admin.document.querySelector('.worker-detail-grid'));
  admin.window.setWorkerDetailTab('RFID kartica');
  assert.match(admin.document.querySelector('.worker-rfid-card').textContent,/RFID UID/);
  const manager=boot('manager');
  manager.window.openWorker(1);
  assert.equal(manager.document.querySelectorAll('.worker-detail-tabs .tab').length,3);
  assert.doesNotMatch(manager.document.querySelector('.worker-detail-workspace').textContent,/Korisnički pristup/);
});

test('Radnici operational lista skriva RFID iz glavne tablice ali ga zadržava u detalju radnika',()=>{
  const {window,document}=boot('admin');
  window.navigate('workers');
  const headers=[...document.querySelectorAll('.workers-table th')].map(node=>node.textContent.trim());
  assert.deepEqual(headers,['Šifra','Ime i prezime','Odjel','Radno mjesto','Smjena','Status','']);
  assert.equal(document.querySelector('.workers-summary'),null);
  assert.equal(document.querySelectorAll('.workers-tabs .tab').length,5);
  assert.doesNotMatch(document.querySelector('.workers-table').textContent,/RFID kartica/);
  window.openWorker(1);
  window.setWorkerDetailTab('RFID kartica');
  assert.match(document.querySelector('#content').textContent,/RFID UID/);
});

test('Popis radnika prikazuje izvornu šifru i razlikuje API zapis bez šifre od demo identifikatora',()=>{
  const {table}=require('../src/views/workers-operational.js');
  const worker={id:42,name:'Ogledni radnik',email:'',dept:'Odjel',shiftId:1,active:true,status:'Odsutan'};
  const escapeHtml=value=>String(value).replaceAll('<','&lt;').replaceAll('>','&gt;');
  const result=new JSDOM(table([
    {...worker,apiId:'worker-with-code',code:'00<A>'},
    {...worker,apiId:'worker-without-code',code:''},
    {...worker,jobTitle:'Operater'}
  ],{shiftById:()=>null,escapeHtml,pill:()=>''})).window.document;
  const [imported,unresolved,demo]=result.querySelectorAll('tbody tr');
  assert.equal(imported.cells[0].textContent,'00<A>');
  assert.equal(imported.cells[3].textContent,'—');
  assert.equal(unresolved.cells[0].textContent,'—');
  assert.equal(demo.cells[0].textContent,'R-042');
  assert.equal(demo.cells[3].textContent,'Operater');
});

test('navigacija je grupirana i prikazuje brojače otvorenih stavki',()=>{
  const {document} = boot('admin');
  const groups=new Set([...document.querySelectorAll('#drawer .nav-group-label')].map(item=>item.textContent));
  assert.deepEqual(groups,new Set(['Pregled','Ljudi i rasporedi','Odobravanja','Sustav','Demo alati']));
  const badges=[...document.querySelectorAll('#drawer .nav-count')].map(item=>Number(item.textContent));
  assert.ok(badges.length>=2);
  assert.ok(badges.every(value=>value>0));
});

test('Demo 3.0 ostaje unutar uskog BSS opsega',()=>{
  const {document}=boot('admin');
  const text=document.querySelector('#app').textContent.toLocaleLowerCase('hr');
  assert.doesNotMatch(text,/skladište|gps|geofencing|ai analitika|obračun plaće|otvaranje vrata|crm/);
});

test('Sprint 2 evidencija povezuje dnevni operativni roster i dokaznu povijest',()=>{
  const {window,document,state}=boot('admin');
  window.navigate('attendance');
  assert.equal(document.querySelectorAll('.attendance-operational-kpis .attendance-op-kpi').length,5);
  assert.equal(document.querySelectorAll('.attendance-operational-table tbody tr').length,7);
  assert.equal(document.querySelectorAll('.attendance-tabs button').length,3);
  assert.equal(document.querySelectorAll('.attendance-table .table-detail-btn').length,22);
  const summary=window.attendanceSummary(state().records);
  assert.equal(summary.records,22);
  assert.equal(summary.completed,18);
  assert.equal(summary.active,3);
  assert.equal(summary.review,4);
  assert.equal(summary.plannedMinutes,8100);
  assert.equal(summary.workedMinutes,8232);
  assert.equal(summary.balanceMinutes,132);

  window.setAttendanceView('review');
  assert.equal(window.filteredAttendanceRecords().length,4);
  assert.ok(window.filteredAttendanceRecords().every(record=>['Kašnjenje','Nepotpun zapis'].includes(record.status)));
  assert.equal(document.querySelectorAll('.attendance-table .table-detail-btn').length,4);

  window.setAttendanceView('active');
  assert.equal(window.filteredAttendanceRecords().length,3);
  assert.ok(window.filteredAttendanceRecords().every(record=>record.date==='2026-07-10'&&!record.end));
});

test('Moji sati operational checkpoint zadržava mjesečni filter i correction flow',()=>{
  const {window,document}=boot('worker');
  window.navigate('mytime');
  assert.equal(document.querySelectorAll('.mytime-summary-grid>button').length,4);
  assert.ok(document.querySelector('#myTimeMonth'));
  assert.ok(document.querySelector('#myTimeRecords'));
  assert.ok(document.querySelector('#corrDate'));
  assert.ok(document.querySelector('[data-bss-action="submitCorrection()"]'));
  window.setMyTimeReview(true);
  assert.match(document.querySelector('#content').textContent,/Zapisi za provjeru/);
});

test('detalj zapisa prikazuje smjenu, saldo i kontrolirani put korekcije',()=>{
  const {window,document}=boot('admin');
  window.navigate('attendance');
  window.openAttendanceRecord(8);
  assert.ok(document.querySelector('#modal').classList.contains('open'));
  const text=document.querySelector('#modal').textContent;
  assert.match(text,/Marko Marić/);
  assert.match(text,/Jutarnja/);
  assert.match(text,/Nepotpun zapis/);
  assert.match(text,/Korekcija: Na čekanju/);
  assert.equal(document.querySelectorAll('.record-detail-grid > div').length,6);
});

test('detalj API evidencije prikazuje stvarni izvor i ne pretpostavlja RFID kad izvor nedostaje',async()=>{
  const apiState=loadAdapter(apiStateSource).apiState;
  const worker={id:'worker-1',name:'Ogledni radnik',status:'active'};
  const session={user:{role:'worker'},organization:{name:'Ogled',timezone:'Europe/Zagreb'},
    effectiveScope:{selfWorkerId:worker.id}};
  const expected=['Web evidencija','RFID terminal','Odobrena korekcija','Izvor nije dostupan'];
  const items=['web','terminal','approved_correction',undefined].map((source,index)=>({
    id:`entry-${index}`,workerId:worker.id,workDate:`2026-07-0${index+1}`,
    status:source==='approved_correction'?'corrected':'complete',source
  }));
  const api={
    get:async path=>({
      '/workers/worker-1':worker,
      '/workers/worker-1/attendance':{items}
    })[path]??[],
    getWithMeta:async()=>({data:[]})
  };
  const result=await apiState.hydrate(api,session,'2026-07-10');
  const app=boot('worker');
  app.window.apiAttendanceState=JSON.stringify(result.state);
  app.evaluate('state=JSON.parse(globalThis.apiAttendanceState);');
  for(const [index,record] of result.state.records.entries()){
    app.window.openAttendanceRecord(record.id);
    assert.equal(app.document.querySelector('.record-source b').textContent,expected[index]);
    app.window.closeModal();
  }
});

test('radnikova evidencija ostaje privatna i korekcija kreće iz odabranog zapisa',()=>{
  const {window,document,state}=boot('worker');
  window.navigate('mytime');
  assert.equal(document.querySelector('#myTimeMonth').value,'2026-07');
  assert.equal(document.querySelectorAll('.mytime-day-list .mytime-day-button').length,5);
  const summary=window.attendanceSummary(state().records.filter(record=>record.workerId===1&&record.date.startsWith('2026-07')));
  assert.equal(summary.workedMinutes,1837);
  assert.equal(summary.plannedMinutes,1800);
  assert.equal(summary.balanceMinutes,37);
  assert.doesNotMatch(document.querySelector('#content').textContent,/Marko Marić|Petra Novak/);

  const picker=document.querySelector('#myTimeDay');
  picker.value='5';
  picker.dispatchEvent(new window.Event('change',{bubbles:true}));
  assert.equal(document.activeElement.id,'myTimeDay');
  assert.equal(document.querySelector('#myTimeDay-5').getAttribute('aria-pressed'),'true');
  window.render();
  assert.equal(document.querySelector('#myTimeDay').value,'5');
  assert.match(document.querySelector('#myTimeDayTitle').textContent,/10/);
  document.querySelector('.mytime-day-detail button').click();
  assert.equal(document.querySelector('#corrDate').value,'2026-07-10');
  assert.equal(document.querySelector('#corrStart').value,'07:42');
  assert.equal(document.querySelector('#corrEnd').value,'');
  document.querySelector('#corrEnd').value='16:00';
  document.querySelector('#corrReason').value='Zaboravljena odjava';
  const before=state().corrections.length;
  window.submitCorrection();
  assert.equal(state().corrections.length,before+1);
  assert.equal(state().corrections[0].workerId,1);
  assert.equal(state().corrections[0].status,'Na čekanju');
  assert.match(state().audit[0].action,/Poslana korekcija/);
  window.switchRole('admin');
  window.updateCorrection(state().corrections[0].id,'Odobreno');
  window.switchRole('worker');
  window.navigate('mytime');
  window.selectMyTimeDay(5);
  assert.match(document.querySelector('.mytime-day-detail').textContent,/16:00/);
  assert.match(document.querySelector('.mytime-day-detail').textContent,/Korekcija: Odobreno/);
  window.setMyTimeMonth('2032-06');
  assert.equal(document.querySelector('#myTimeDay'),null);
  assert.equal(document.querySelector('.mytime-day-detail'),null);
  assert.match(document.querySelector('#myTimeRecords').textContent,/Nema zapisa u ovom mjesecu/);
});

test('voditelj u Sprintu 2 ne može otvoriti zapis izvan svojih odjela',()=>{
  const {window,document}=boot('manager');
  window.navigate('attendance');
  const summary=window.attendanceSummary(window.attendanceRecordsForCurrentFilters());
  assert.equal(summary.records,12);
  assert.equal(summary.active,2);
  assert.equal(summary.review,2);
  const text=document.querySelector('#content').textContent;
  assert.match(text,/Ivan Horvat|Marko Marić|Marija Radić/);
  assert.doesNotMatch(text,/Ana Kovač|Petra Novak|Tomislav Bognar|Josip Jurić/);
  window.openAttendanceRecord(16);
  assert.equal(document.querySelector('#modal').classList.contains('open'),false);
});

test('korekcija odbija budući datum i evidenciju dulju od 16 sati',()=>{
  const {window,document,state}=boot('worker');
  window.navigate('mytime');
  const before=state().corrections.length;
  document.querySelector('#corrDate').value='2026-07-11';
  document.querySelector('#corrStart').value='07:42';
  document.querySelector('#corrEnd').value='16:00';
  document.querySelector('#corrReason').value='Test budućeg datuma';
  window.submitCorrection();
  assert.equal(state().corrections.length,before);
  assert.match(document.querySelector('#toast').textContent,/budući datum/);

  document.querySelector('#corrDate').value='2026-07-09';
  document.querySelector('#corrStart').value='00:00';
  document.querySelector('#corrEnd').value='23:00';
  document.querySelector('#corrReason').value='Test preduge evidencije';
  window.submitCorrection();
  assert.equal(state().corrections.length,before);
  assert.match(document.querySelector('#toast').textContent,/dulje od 16 sati/);
});

test('administrator ima godišnji pregled, radnik vidi samo sebe',()=>{
  const admin = boot('admin');
  admin.window.navigate('vacations');
  assert.equal(admin.document.querySelectorAll('.year-calendar .month-card').length,12);
  assert.ok(admin.document.querySelectorAll('button.day').length < admin.document.querySelectorAll('.day').length/2);

  const worker = boot('worker');
  worker.window.navigate('vacations');
  worker.window.setCalendarMode('year');
  const text = worker.document.querySelector('#content').textContent;
  assert.ok(worker.window.calendarRequests().every(request=>request.workerId===1));
  assert.doesNotMatch(text,/Marko Marić|Petra Novak/);
  assert.equal(worker.document.querySelector('.vacation-balance-visual .leave-donut'),null);
  assert.equal(worker.document.querySelectorAll('.vacation-balance-grid>button[data-bss-action]').length,4);
  assert.match(worker.document.querySelector('.vacation-balance-visual').getAttribute('aria-label'),/iskorišteno 10, planirano 3, raspoloživo 11/i);
  assert.equal(worker.document.querySelector('.vacation-summary-card'),null);
  assert.equal(worker.document.querySelector('.vacation-balance-table'),null);
  assert.equal(worker.document.querySelector('.personal-requests-table thead').textContent.includes('Radnik'),false);
});

test('Sprint 3 razdvaja statuse zahtjeva i kalendar rezervira samo aktivne odsutnosti',()=>{
  const {window,document,state}=boot('admin');
  window.navigate('requests');
  assert.equal(document.querySelectorAll('.request-tabs button').length,5);
  assert.equal(document.querySelectorAll('.requests-table .leave-request-row').length,3);
  assert.ok([...document.querySelectorAll('.requests-table .leave-request-row')].every(row=>row.dataset.status==='Na čekanju'));
  const counts=window.requestStatusCounts(state().requests);
  assert.equal(counts.Svi,11);
  assert.equal(counts['Na čekanju'],3);
  assert.equal(counts.Odobreno,6);
  assert.equal(counts.Odbijeno,1);
  assert.equal(counts.Poništeno,1);

  window.setRequestStatusFilter('Odbijeno');
  assert.equal(document.querySelectorAll('.requests-table .leave-request-row').length,1);
  assert.match(document.querySelector('#content').textContent,/Predloži drugi termin/);

  window.navigate('vacations');
  assert.equal(document.querySelectorAll('.year-calendar .month-card').length,12);
  assert.equal(window.calendarRequests().length,9);
  assert.ok(window.calendarRequests().every(request=>['Na čekanju','Odobreno'].includes(request.status)));
  assert.equal(document.querySelectorAll('#content .requests-table .leave-request-row').length,9);
  assert.equal(document.querySelectorAll('#content .leave-request-row[data-status="Odbijeno"],#content .leave-request-row[data-status="Poništeno"]').length,0);
  window.setVacationDepartment('Proizvodnja');
  assert.ok(window.calendarRequests().every(request=>state().workers.find(worker=>worker.id===request.workerId).dept==='Proizvodnja'));
  assert.equal(document.querySelectorAll('.department-capacity-table tbody tr').length,1);
  assert.equal(document.querySelectorAll('.vacation-balance-table tbody tr').length,2);
});

test('knjigovođa u godišnjem kalendaru vidi samo odobrene odsutnosti',()=>{
  const {window,document}=boot('accountant');
  window.navigate('vacations');
  assert.equal(window.calendarRequests().length,6);
  assert.ok(window.calendarRequests().every(request=>request.status==='Odobreno'));
  assert.equal(document.querySelectorAll('.vacation-balance-table').length,0);
  assert.equal(document.querySelectorAll('#content .leave-request-row[data-status="Na čekanju"]').length,0);
});

test('voditelj donosi odluku s napomenom samo za radnike svojeg opsega',()=>{
  const {window,document,state}=boot('manager');
  window.navigate('requests');
  assert.equal(document.querySelectorAll('.requests-table .leave-request-row').length,3);
  const marija=state().requests.find(request=>request.id===3);
  window.openRequestDecision(3);
  assert.ok(document.querySelector('#modal').classList.contains('open'));
  assert.match(document.querySelector('#modal').textContent,/Marija Radić/);
  assert.match(document.querySelector('#modal').textContent,/Preklapanje u odjelu/);
  window.decideRequest(3,'Odbijeno');
  assert.equal(marija.status,'Na čekanju');
  assert.match(document.querySelector('#toast').textContent,/upiši razlog/);
  document.querySelector('#requestDecisionNote').value='Predloži termin nakon 2. listopada.';
  window.decideRequest(3,'Odbijeno');
  assert.equal(marija.status,'Odbijeno');
  assert.equal(marija.decidedBy,'Voditelj');
  assert.match(marija.decisionNote,/nakon 2\. listopada/);
  assert.match(state().audit[0].action,/Odbijen zahtjev/);

  window.openRequestDecision(2);
  assert.equal(document.querySelector('#modal').classList.contains('open'),false);
});

test('radnik vidi vlastiti fond i poništavanjem vraća rezervirane dane',()=>{
  const {window,document,state}=boot('worker');
  window.navigate('requests');
  assert.equal(document.querySelectorAll('.requests-table .leave-request-row').length,4);
  assert.equal(document.querySelector('.request-summary-card'),null);
  assert.equal(document.querySelector('.leave-form-card'),null);
  assert.equal(document.querySelector('.personal-requests-table thead').textContent.includes('Radnik'),false);
  assert.doesNotMatch(document.querySelector('#content').textContent,/Marko Marić|Marija Radić|Petra Novak/);
  let balance=window.vacationBalanceSummary(1);
  assert.equal(balance.allowance,24);
  assert.equal(balance.used,10);
  assert.equal(balance.reserved,3);
  assert.equal(balance.remaining,14);
  assert.equal(balance.available,11);
  document.querySelector('.section-actions [data-bss-action="openVacationRequest()"]').click();
  assert.match(document.querySelector('#vacRequestPreview').textContent,/3 radnih dana.*nakon slanja 8/);
  window.closeModal();

  window.openCancelRequest(6);
  assert.ok(document.querySelector('#modal').classList.contains('open'));
  window.cancelVacationRequest(6);
  assert.equal(state().requests.find(request=>request.id===6).status,'Poništeno');
  balance=window.vacationBalanceSummary(1);
  assert.equal(balance.reserved,0);
  assert.equal(balance.available,14);
  assert.match(state().audit[0].action,/Poništen zahtjev/);
});

test('novi godišnji zahtjev provjerava budući datum, preklapanje i raspoloživi fond',()=>{
  const {window,document,state}=boot('worker');
  window.navigate('requests');
  window.openVacationRequest();
  const before=state().requests.length;

  document.querySelector('#vacStart').value='2026-09-30';
  document.querySelector('#vacEnd').value='2026-10-01';
  window.submitVacationRequest();
  assert.equal(state().requests.length,before);
  assert.match(document.querySelector('#vacRequestError').textContent,/preklapa/);
  assert.equal(document.querySelector('#submittedLeaveRequest')?.hidden ?? true,true);

  document.querySelector('#vacStart').value='2026-08-10';
  document.querySelector('#vacEnd').value='2026-08-28';
  window.submitVacationRequest();
  assert.equal(state().requests.length,before);
  assert.match(document.querySelector('#vacRequestError').textContent,/Nema dovoljno/);

  document.querySelector('#vacType').value='Slobodan dan';
  document.querySelector('#vacStart').value='2026-08-05';
  document.querySelector('#vacEnd').value='2026-08-09';
  document.querySelector('#vacNote').value='Privatne obveze';
  window.submitVacationRequest();
  assert.equal(state().requests.length,before+1);
  assert.equal(state().requests[0].status,'Na čekanju');
  assert.equal(window.businessDays(state().requests[0].start,state().requests[0].end),2);
  const receipt=document.querySelector('#submittedLeaveRequest');
  assert.equal(document.querySelector('#modal.open'),null);
  assert.ok(receipt && !receipt.hidden);
  assert.match(receipt.textContent,/Zahtjev je poslan.*Slobodan dan.*05\.\s*08\..*09\.\s*08\..*Na čekanju/);
  assert.equal(document.activeElement,receipt);
});

test('API potvrda prikazuje spremljeni zahtjev i uklanja filtre koji bi ga sakrili',async()=>{
  const app=boot('worker');
  const workerId='worker-test',requestId='leave-test';
  const session={user:{id:'worker-user',role:'worker'},organization:{id:'org-test',name:'BSS test',timezone:'Europe/Zagreb'},effectiveScope:{selfWorkerId:workerId}};
  const apiRequest={id:requestId,workerId,typeCode:'free_day',startDate:'2026-08-05',endDate:'2026-08-06',status:'pending'};
  let saved=false,posts=0;
  app.window.fetch=async(url,options={})=>{
    const path=new URL(url,app.window.location.href).pathname;
    if(options.method==='GET'){
      const responses={
        '/api/v1/me':session,
        '/api/v1/holidays':[],
        '/api/v1/departments':[],
        '/api/v1/shifts':[],
        '/api/v1/leave-requests':{items:saved?[apiRequest]:[]},
        [`/api/v1/workers/${workerId}`]:{id:workerId,code:'R001',name:'Ogledni radnik',status:'active',annualLeaveAllowance:20}
      };
      return {ok:true,status:200,headers:new Headers(),json:async()=>responses[path]??{items:[]}};
    }
    assert.equal(path,'/api/v1/leave-requests');
    assert.equal(options.method,'POST');
    posts+=1;
    if(posts===1)return {ok:false,status:422,json:async()=>({code:'VALIDATION_FAILED',message:'Provjeri datume.'})};
    saved=true;
    return {ok:true,status:201,json:async()=>apiRequest};
  };
  app.evaluate(fs.readFileSync('src/adapters/api-bindings.js','utf8'));
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(app.window.BSS_API_ACTIVE,true);
  app.evaluate(`navigate('requests');requestStatusFilter='Odobreno';requestSearch='Stari zahtjev';render()`);
  const setFields=()=>{
    app.document.querySelector('#vacType').value='Slobodan dan';
    app.document.querySelector('#vacStart').value=apiRequest.startDate;
    app.document.querySelector('#vacEnd').value=apiRequest.endDate;
  };
  app.window.openVacationRequest();
  setFields();await app.window.submitVacationRequest();
  assert.equal(app.document.querySelector('#submittedLeaveRequest').hidden,true);
  assert.match(app.document.querySelector('#modal.open #vacRequestError').textContent,/Provjeri datume/);
  assert.equal(app.document.querySelector('#vacStart').value,apiRequest.startDate);
  assert.equal(app.document.querySelector('#vacType').value,'Slobodan dan');
  await app.window.submitVacationRequest();
  const confirmation=app.document.querySelector('#submittedLeaveRequest');
  assert.equal(posts,2);
  assert.equal(confirmation.hidden,false);
  assert.equal(app.document.querySelector('#modal.open'),null);
  assert.match(confirmation.textContent,/Slobodan dan.*Na čekanju/);
  assert.equal(app.document.activeElement,confirmation);
  assert.equal(app.document.querySelector('#requestSearch').value,'');
  assert.equal(app.document.querySelector('tr.leave-request-row').dataset.status,'Na čekanju');
});

test('opt-in godišnji zadržava ključ slanja i potvrđuje samo odabrane radne dane',async()=>{
  const app=boot('worker'),workerId='worker-test',requestId='leave-test';
  const session={user:{id:'worker-user',role:'worker'},organization:{id:'org-test',name:'BSS test',timezone:'Europe/Zagreb'},effectiveScope:{selfWorkerId:workerId}};
  const request={id:requestId,workerId,typeCode:'annual_leave',startDate:'2026-07-13',endDate:'2026-07-16',workingDays:4,status:'pending',coveredWorkflow:true};
  const eligibleDates=['2026-07-13','2026-07-14','2026-07-15','2026-07-16'];
  const years=[{year:2026,requestedDays:4,reservedDays:2}];
  const keys=[],sent=[];
  let saved=false;
  app.window.fetch=async(url,options={})=>{
    const path=new URL(url,app.window.location.href).pathname;
    const response=(body,status=200)=>({ok:status<400,status,headers:new Headers(),json:async()=>body});
    if(options.method==='GET'){
      const responses={
        '/api/v1/me':session,
        '/api/v1/holidays':[],
        '/api/v1/departments':[],
        '/api/v1/shifts':[],
        ['/api/v1/workers/'+workerId]:{id:workerId,code:'R001',name:'Ogledni radnik',status:'active',annualLeaveAllowance:2},
        '/api/v1/leave-requests':{items:saved?[request]:[],coveredLeaveRequests:true},
        '/api/v1/leave-balances':{items:[{workerId,year:2026,allowanceDays:2,approvedDays:0,plannedDays:saved?2:0,availableDays:saved?0:2}]},
        ['/api/v1/leave-requests/'+requestId+'/covered-dates']:{requestId,revision:'1',status:'pending',dates:[],eligibleDates,years}
      };
      return response(responses[path]??{items:[]});
    }
    if(path==='/api/v1/leave-requests/covered-dates'){
      keys.push(options.headers['Idempotency-Key']);
      assert.deepEqual(JSON.parse(options.body),{startDate:request.startDate,endDate:request.endDate});
      if(keys.length===1)throw new Error('Odgovor je izgubljen.');
      saved=true;
      return response({requestId,revision:'1',status:'pending',years},201);
    }
    assert.equal(path,'/api/v1/leave-requests/'+requestId+'/covered-dates/confirm');
    sent.push({revision:options.headers['If-Match'],body:JSON.parse(options.body)});
    return response({requestId,revision:'2',status:'pending',dates:sent[0].body.dates});
  };
  app.evaluate(fs.readFileSync('src/adapters/api-bindings.js','utf8'));
  await new Promise(resolve=>setImmediate(resolve));
  app.window.openVacationRequest();
  app.document.querySelector('#vacStart').value=request.startDate;
  app.document.querySelector('#vacEnd').value=request.endDate;
  app.window.updateVacationRequestPreview();
  assert.match(app.document.querySelector('#vacRequestPreview').textContent,/nedostaje 2/);
  await app.window.submitVacationRequest();
  assert.ok(app.document.querySelector('#modal.open'));
  await app.window.submitVacationRequest();
  assert.equal(keys.length,2);
  assert.ok(keys[0]);
  assert.equal(keys[1],keys[0]);
  assert.match(app.document.querySelector('#submittedLeaveRequest').textContent,/Na čekanju.*rezervirano 2.*nepokriveno 2/);
  app.document.querySelector('[data-bss-action^="coveredLeaveAction"]').click();
  await new Promise(resolve=>setImmediate(resolve));
  const choices=[...app.document.querySelectorAll('#modal input[type="checkbox"]')];
  assert.equal(choices.length,4);
  choices.slice(0,3).forEach(choice=>choice.click());
  const confirm=app.document.querySelector('[data-covered-apply]');
  assert.equal(confirm.disabled,true);
  choices[1].click();
  confirm.click();
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(sent,[{revision:'"1"',body:{dates:[
    {date:eligibleDates[0],type:'annual_leave'},{date:eligibleDates[2],type:'annual_leave'}
  ]}}]);
  assert.equal(app.document.querySelector('#modal.open'),null);
  app.window.close();
});

test('opt-in godišnji preko Nove godine koristi oba fonda i prikazuje siječanjske zahtjeve jednom',async()=>{
  const app=boot('worker',{today:'2026-12-25T10:00:00+01:00'}),workerId='worker-year-test';
  const session={user:{id:'worker-year-user',role:'worker'},organization:{id:'org-year-test',name:'BSS test',timezone:'Europe/Zagreb'},effectiveScope:{selfWorkerId:workerId}};
  const cross={id:'leave-cross-year',workerId,typeCode:'annual_leave',startDate:'2026-12-28',endDate:'2027-01-05',status:'pending',coveredWorkflow:true};
  const january={...cross,id:'leave-january',startDate:'2027-01-07',endDate:'2027-01-08'};
  const queried=[];
  app.window.fetch=async url=>{
    const {pathname,searchParams}=new URL(url,app.window.location.href);
    const year=Number(searchParams.get('year')),next=searchParams.get('from')==='2027-01-01';
    let body={items:[]};
    if(pathname==='/api/v1/me')body=session;
    if(pathname==='/api/v1/workers/'+workerId)body={id:workerId,code:'R001',name:'Ogledni radnik',status:'active',annualLeaveAllowance:5};
    if(['/api/v1/departments','/api/v1/shifts'].includes(pathname))body=[];
    if(pathname==='/api/v1/holidays')body=year===2027?[{id:'holiday-next',date:'2027-01-01',name:'Nova godina'}]:[];
    if(pathname==='/api/v1/leave-balances')body={items:[{workerId,year,allowanceDays:5,availableDays:year===2027?3:2}]};
    if(pathname==='/api/v1/leave-requests'){
      queried.push(searchParams.get('from'));
      body={items:next?[cross,january]:[cross],coveredLeaveRequests:true};
    }
    return {ok:true,status:200,headers:new Headers(),json:async()=>body};
  };
  app.evaluate(fs.readFileSync('src/adapters/api-bindings.js','utf8'));
  await new Promise(resolve=>setImmediate(resolve));
  app.window.openVacationRequest();
  const select=id=>app.document.querySelector('#'+id);
  assert.equal(select('vacEnd').max,'2027-12-31');
  select('vacStart').value=cross.startDate;
  select('vacEnd').value=cross.endDate;
  app.window.updateVacationRequestPreview();
  assert.equal(select('vacEnd').validity.rangeOverflow,false);
  assert.match(select('vacRequestPreview').textContent,/2026.*traženo 4.*dostupno 2.*nedostaje 2/);
  assert.match(select('vacRequestPreview').textContent,/2027.*traženo 2.*dostupno 3/);
  select('vacType').value='Slobodan dan';
  app.window.updateVacationRequestPreview();
  assert.equal(select('vacEnd').max,'2026-12-31');
  assert.deepEqual(queried,['2026-01-01','2027-01-01']);
  assert.equal(app.evaluate('vacationBalanceSummary(currentWorker().id,2027).available'),3);
  assert.deepEqual(Array.from(app.state().requests,item=>item.apiId),[cross.id,january.id]);
  assert.match(app.evaluate("rangeLabel('2026-12-28','2027-01-05')"),/2026.*2027/);
  app.window.close();
});

test('voditelj nakon zastarjele potvrde ručno učitava nove datume prije odobravanja',async()=>{
  const app=boot('manager'),posts=[];
  const path='/api/v1/leave-requests/leave-test/covered-dates';
  const years=[{year:2026,requestedDays:7,reservedDays:5}];
  let currentRevision='2';
  app.window.fetch=async(url,options={})=>{
    const target=new URL(url,app.window.location.href).pathname;
    const response=(body,status=200)=>({ok:status<400,status,headers:new Headers(),json:async()=>body});
    if(target==='/api/v1/me')return response({code:'FORBIDDEN'},403);
    if(target===path){
      const date=currentRevision==='2'?'2026-07-09':'2026-07-10';
      return response({revision:currentRevision,status:'pending',dates:[{date,type:'annual_leave'}],years,eligibleDates:[]});
    }
    assert.equal(target,path+'/approve');
    assert.equal(options.body,undefined);
    const revision=options.headers['If-Match'];
    posts.push(revision);
    return revision==='"2"'?response({code:'STALE_REVISION'},409):response({status:'approved'});
  };
  app.evaluate(fs.readFileSync('src/adapters/api-bindings.js','utf8'));
  await new Promise(resolve=>setImmediate(resolve));
  app.evaluate(`state=clone(DEFAULT_STATE);state.demoMode=false;state.coveredLeaveRequests=true;currentRole='manager';logged=true;
    state.requests=[{id:991,apiId:'leave-test',workerId:1,type:'Godišnji odmor',start:'2026-07-06',end:'2026-07-14',status:'Na čekanju',coveredWorkflow:true}];navigate('requests');`);
  app.document.querySelector('[data-bss-action^="coveredLeaveAction"]').click();
  await new Promise(resolve=>setImmediate(resolve));
  const content=app.document.querySelector('.covered-leave-content');
  assert.match(content.textContent,/09\. 07\. 2026/);
  currentRevision='3';
  content.querySelector('[data-covered-apply]').click();
  await new Promise(resolve=>setImmediate(resolve));
  assert.match(content.textContent,/Zahtjev je izmijenjen tijekom pregleda/);
  assert.equal(content.querySelector('[data-covered-apply]'),null);
  assert.deepEqual(posts,['"2"']);
  content.querySelector('[data-bss-action]').click();
  await new Promise(resolve=>setImmediate(resolve));
  assert.match(content.textContent,/10\. 07\. 2026/);
  assert.doesNotMatch(content.textContent,/09\. 07\. 2026/);
  assert.deepEqual(posts,['"2"']);
  content.querySelector('[data-covered-apply]').click();
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(posts,['"2"','"3"']);
  assert.equal(app.document.querySelector('#modal.open'),null);
  app.window.close();
});

test('interni godišnji prikazuje samo odobrene datume umjesto cijelog raspona zahtjeva',()=>{
  const app=boot('admin');
  app.evaluate(`state.requests=[{id:991,workerId:1,type:'Godišnji odmor',start:'2026-07-06',end:'2026-07-14',
    status:'Odobreno',approvedDates:['2026-07-06','2026-07-07','2026-07-09','2026-07-10','2026-07-14']}];
    calendarYear=2026;calendarMonth=6;workerById(2).dept=workerById(1).dept;navigate('vacations');`);
  assert.ok(app.document.querySelector("button[data-bss-action=\"showVacationDay('2026-07-09')\"]"));
  assert.equal(app.document.querySelector("button[data-bss-action=\"showVacationDay('2026-07-08')\"]"),null);
  assert.equal(app.evaluate('departmentLeaveSummary(calendarRequests()).find(item=>item.department===workerById(1).dept).approvedDays'),5);
  assert.equal(app.evaluate("teamConflicts({id:992,workerId:2,start:'2026-07-08',end:'2026-07-08',status:'Na čekanju'}).length"),0);
  assert.equal(app.evaluate("teamConflicts({id:992,workerId:2,start:'2026-07-09',end:'2026-07-09',status:'Na čekanju'}).length"),1);
  app.window.close();
});

test('voditelj je ograničen na dodijeljene odjele',()=>{
  const {window,document} = boot('manager');
  window.navigate('workers');
  const text = document.querySelector('#content').textContent;
  assert.match(text,/Ivan Horvat/);
  assert.match(text,/Marko Marić/);
  assert.doesNotMatch(text,/Ana Kovač|Petra Novak/);
  window.navigate('reports');
  assert.ok(window.getReportData().rows.every(row=>['Sklapanje','Proizvodnja'].includes(row[1])));
});

test('radni dani izostavljaju vikende i hrvatske blagdane',()=>{
  const {window} = boot('worker');
  assert.equal(window.businessDays('2026-08-05','2026-08-09'),2);
  assert.equal(window.businessDays('2026-04-06','2026-04-10'),4);
});

test('dupla RFID kartica se odbija, a nova se može dodati',()=>{
  const {window,document,state} = boot('admin');
  window.navigate('workers');
  window.openWorkerModal();
  document.querySelector('#workerName').value='Test Radnik';
  document.querySelector('#workerEmail').value='test.radnik@bss.hr';
  document.querySelector('#workerCard').value='04 19 C2 8F';
  const before=state().workers.length;
  window.saveWorker(null);
  assert.equal(state().workers.length,before);
  document.querySelector('#workerCard').value='04 88 21 AB';
  window.saveWorker(null);
  assert.equal(state().workers.length,before+1);
});

test('odobrena korekcija mijenja zapis i stvara audit događaj',()=>{
  const {window,state} = boot('admin');
  window.navigate('corrections');
  window.updateCorrection(1,'Odobreno');
  const record=state().records.find(item=>item.workerId===2&&item.date==='2026-07-08');
  assert.equal(record.end,'16:02');
  assert.equal(record.status,'Ispravljeno');
  assert.match(state().audit[0].action,/Odobrena korekcija/);
});

test('Postavke operational checkpoint zadržava četiri administrativna taba i postojeće forme',()=>{
  const {window,document}=boot('admin');
  window.navigate('settings');
  assert.equal(document.querySelector('.section-title h1').textContent,'Postavke');
  assert.equal(document.querySelectorAll('.settings-tabs button').length,4);
  assert.ok(document.querySelector('.settings-workspace'));
  window.setSettingsTab('company');
  assert.ok(document.querySelector('#setOib'));
  window.setSettingsTab('organization');
  assert.ok(document.querySelector('[data-bss-action="openDepartmentModal()"]'));
  window.setSettingsTab('holidays');
  assert.ok(document.querySelector('[data-bss-action="openHolidayModal()"]'));
});

test('Sprint 6 daje administratoru cjelovit pregled konfiguracije',()=>{
  const {window,document,state}=boot('admin');
  window.navigate('settings');
  assert.equal(document.querySelectorAll('.settings-tabs button').length,4);
  assert.equal(document.querySelectorAll('.admin-kpis>button[data-bss-action]').length,4);
  assert.equal(state().departments.length,6);
  assert.equal(state().jobPositions.length,7);
  assert.equal(state().holidays.length,14);
  assert.equal(state().accessUsers.length,7);
  assert.equal(window.isValidOib('12345678903'),true);
  assert.equal(window.isValidOib('12345678901'),false);
  assert.match(document.querySelector('#content').textContent,/Demo ne šalje email.*ne sprema lozinku/s);
});

test('odjeli i radna mjesta imaju kontrolirano dodavanje i deaktivaciju',()=>{
  const {window,document,state}=boot('admin');
  window.navigate('settings');
  window.setSettingsTab('organization');

  window.openDepartmentModal();
  document.querySelector('#departmentName').value='Logistika';
  document.querySelector('#departmentCode').value='LOG';
  window.saveDepartment(null);
  const department=state().departments.find(item=>item.name==='Logistika');
  assert.ok(department?.active);

  window.openJobPositionModal();
  document.querySelector('#positionName').value='Koordinator';
  document.querySelector('#positionCode').value='KOORD';
  document.querySelector('#positionDepartment').value='Logistika';
  window.saveJobPosition(null);
  const position=state().jobPositions.find(item=>item.name==='Koordinator');
  assert.ok(position?.active);

  window.toggleDepartment(1);
  assert.equal(state().departments.find(item=>item.id===1).active,true);
  assert.match(document.querySelector('#toast').textContent,/radnika.*radnih mjesta/);
  window.toggleJobPosition(1);
  assert.equal(state().jobPositions.find(item=>item.id===1).active,true);
  assert.match(document.querySelector('#toast').textContent,/aktivnih radnika/);

  window.toggleJobPosition(position.id);
  assert.equal(position.active,false);
  window.toggleDepartment(department.id);
  assert.equal(department.active,false);
});

test('radnik se može dodati bez RFID kartice samo uz konfigurirani odjel i radno mjesto',()=>{
  const {window,document,state}=boot('admin');
  window.navigate('workers');
  window.openWorkerModal();
  document.querySelector('#workerName').value='Luka Testić';
  document.querySelector('#workerEmail').value='luka.testic@bss.hr';
  document.querySelector('#workerCard').value='';
  const before=state().workers.length;
  window.saveWorker(null);
  const worker=state().workers.find(item=>item.email==='luka.testic@bss.hr');
  assert.equal(state().workers.length,before+1);
  assert.equal(worker.card,'');
  assert.equal(worker.cardStatus,'Nije dodijeljena');
  assert.equal(state().accessUsers.some(item=>item.workerId===worker.id),false);
});

test('zadani fond tvrtke može biti nula i prenosi se na novog radnika',()=>{
  const {window,document,state}=boot('admin');
  state().company.defaultVacationAllowance=0;
  window.navigate('workers');
  window.openWorkerModal();
  assert.equal(document.querySelector('#workerAllowance').value,'0');
});

test('interni neradni dan mijenja obračun, a zakonski blagdan ostaje zaključan',()=>{
  const {window,document,state}=boot('admin');
  window.navigate('settings');
  window.setSettingsTab('holidays');
  assert.equal(window.businessDays('2026-12-24','2026-12-28'),2);

  window.openHolidayModal();
  document.querySelector('#holidayDate').value='2026-12-24';
  document.querySelector('#holidayName').value='Dan tvrtke';
  window.saveHoliday(null);
  const holiday=state().holidays.find(item=>item.date==='2026-12-24');
  assert.ok(holiday?.active);
  assert.equal(window.businessDays('2026-12-24','2026-12-28'),1);

  window.toggleHoliday(holiday.id);
  assert.equal(holiday.active,false);
  assert.equal(window.businessDays('2026-12-24','2026-12-28'),2);
  window.toggleHoliday(13);
  assert.equal(state().holidays.find(item=>item.id===13).active,true);

  const before=state().holidays.length;
  window.openHolidayModal();
  document.querySelector('#holidayDate').value='2026-12-25';
  document.querySelector('#holidayName').value='Duplikat';
  window.saveHoliday(null);
  assert.equal(state().holidays.length,before);
  assert.match(document.querySelector('#toast').textContent,/već postoji/);
});

test('korisničke uloge, reset i blokiranje imaju zaštitne granice i audit trag',()=>{
  const {window,document,state,evaluate}=boot('admin');
  window.navigate('roles');
  assert.equal(document.querySelectorAll('.access-table tbody tr').length,7);
  assert.equal(document.querySelectorAll('.invitation-item').length,1);
  assert.equal(document.querySelectorAll('.permission-table tbody tr').length,4);

  window.sendPasswordReset(1);
  const workerAccess=state().accessUsers.find(item=>item.id===1);
  assert.ok(workerAccess.passwordResetAt);
  assert.equal(Object.hasOwn(workerAccess,'password'),false);
  assert.equal(Object.hasOwn(workerAccess,'token'),false);
  assert.equal(state().audit[0].module,'Prava pristupa');

  window.toggleAccessUser(5);
  assert.equal(state().accessUsers.find(item=>item.id===5).status,'Aktivan');
  assert.match(document.querySelector('#toast').textContent,/ne može biti blokiran/);
  window.toggleAccessUser(1);
  assert.equal(workerAccess.status,'Blokiran');

  window.openAccessModal(2);
  for(const checkbox of document.querySelectorAll('.accessDept')) checkbox.checked=checkbox.value==='Proizvodnja';
  window.saveAccessUser(2);
  assert.equal(evaluate('JSON.stringify(ROLE_CONFIG.manager.departments)'),'["Proizvodnja"]');
});

test('Prava pristupa operational checkpoint zadržava sigurnosne akcije i role evidence',()=>{
  const {window,document,state}=boot('admin');
  window.navigate('roles');
  assert.equal(document.querySelectorAll('.access-summary>button').length,4);
  assert.equal(document.querySelector('.access-filter'),null);
  assert.match(document.querySelector('.access-summary>button.active').textContent,/Svi računi/);
  assert.equal(document.querySelectorAll('.permission-table tbody tr').length,4);
  window.openAccessModal(1);
  assert.ok(document.querySelector('#modal').classList.contains('open'));
  assert.match(document.querySelector('#modal').textContent,/Uredi korisnički pristup/);
  window.closeModal();
  window.sendPasswordReset(1);
  assert.ok(state().accessUsers.find(item=>item.id===1).passwordResetAt);
  assert.equal(state().audit[0].module,'Prava pristupa');
  assert.match(document.querySelector('.access-boundary-note').textContent,/backendu/);
});

test('pozivnica provjerava email i odjel te se može poništiti bez slanja emaila',()=>{
  const {window,document,state}=boot('admin');
  window.navigate('roles');
  const before=state().invitations.length;

  window.openInviteModal();
  document.querySelector('#inviteName').value='Dupli Korisnik';
  document.querySelector('#inviteEmail').value='ivan.horvat@bss.hr';
  document.querySelector('.accessDept[value="Proizvodnja"]').checked=true;
  window.sendInvitation();
  assert.equal(state().invitations.length,before);
  assert.match(document.querySelector('#toast').textContent,/račun.*već postoji/);

  document.querySelector('#inviteEmail').value='nova.radnica@bss.hr';
  for(const checkbox of document.querySelectorAll('.accessDept')) checkbox.checked=false;
  window.sendInvitation();
  assert.equal(state().invitations.length,before);
  assert.match(document.querySelector('#toast').textContent,/dodijeli barem jedan odjel/);

  document.querySelector('.accessDept[value="Prodaja"]').checked=true;
  window.sendInvitation();
  const invitation=state().invitations.find(item=>item.email==='nova.radnica@bss.hr');
  assert.equal(state().invitations.length,before+1);
  assert.equal(invitation.status,'Poslana');
  assert.deepEqual([...invitation.departments],['Prodaja']);
  window.cancelInvitation(invitation.id);
  assert.equal(invitation.status,'Poništena');

  window.openInviteModal();
  document.querySelector('#inviteName').value='Nova Knjigovotkinja';
  document.querySelector('#inviteEmail').value='nova.knjigovotkinja@bss.hr';
  document.querySelector('#inviteRole').value='Knjigovođa';
  document.querySelector('.accessDept[value="Prodaja"]').checked=true;
  window.sendInvitation();
  const accountantInvitation=state().invitations.find(item=>item.email==='nova.knjigovotkinja@bss.hr');
  assert.deepEqual([...accountantInvitation.departments],[]);
});

test('postavke tvrtke provjeravaju OIB i sigurnosne rokove prije spremanja',()=>{
  const {window,document,state}=boot('admin');
  window.navigate('settings');
  window.setSettingsTab('company');
  document.querySelector('#setName').value='BSS Nova d.o.o.';
  document.querySelector('#setOib').value='12345678901';
  window.saveSettings();
  assert.equal(state().company.name,'BSS Demo d.o.o.');
  assert.match(document.querySelector('#toast').textContent,/valjan OIB/);

  document.querySelector('#setOib').value='12345678903';
  document.querySelector('#setInviteHours').value='48';
  document.querySelector('#setResetMinutes').value='45';
  document.querySelector('#setSessionMinutes').value='600';
  window.saveSettings();
  assert.equal(state().company.name,'BSS Nova d.o.o.');
  assert.equal(state().security.inviteValidityHours,48);
  assert.equal(state().security.passwordResetValidityMinutes,45);
  assert.equal(state().security.sessionMinutes,600);
  assert.equal(state().audit[0].module,'Postavke');
});

test('Audit operational checkpoint zadržava evidence table i filtre',()=>{
  const {window,document}=boot('admin');
  window.navigate('audit');
  assert.equal(document.querySelectorAll('.audit-summary>div').length,4);
  assert.ok(document.querySelector('.audit-table'));
  assert.ok(document.querySelector('#auditModule'));
  assert.ok(document.querySelector('#auditSearch'));
});

test('audit trag filtrira administrativne radnje po modulu i tekstu',()=>{
  const {window,document}=boot('admin');
  window.navigate('roles');
  window.sendPasswordReset(1);
  window.navigate('audit');
  document.querySelector('#auditModule').value='Prava pristupa';
  document.querySelector('#auditSearch').value='reset lozinke';
  window.applyAuditFilters();
  const entries=[...document.querySelectorAll('.audit-table tbody tr')];
  assert.equal(entries.length,1);
  assert.match(entries[0].textContent,/Prava pristupa.*reset lozinke/s);
  window.clearAuditFilters();
  assert.ok(document.querySelectorAll('.audit-table tbody tr').length>entries.length);
});

test('Smjene operational checkpoint zadržava tablicu i read-only granicu',()=>{
  const admin=boot('admin');
  admin.window.navigate('shifts');
  assert.equal(admin.document.querySelectorAll('.shifts-summary>div').length,4);
  assert.ok(admin.document.querySelector('[data-bss-action="openShiftModal()"]'));
  const manager=boot('manager');
  manager.window.navigate('shifts');
  assert.match(manager.document.querySelector('#content').textContent,/Samo čitanje/);
  assert.equal(manager.document.querySelector('[data-bss-action="openShiftModal()"]'),null);
});

test('aktivna smjena se ne gasi dok ima radnike, a nova smjena mora imati valjano trajanje',()=>{
  const {window,document,state}=boot('admin');
  window.navigate('shifts');
  window.toggleShift(1);
  assert.equal(state().shifts.find(item=>item.id===1).active,true);
  assert.match(document.querySelector('#toast').textContent,/aktivnih radnika/);

  const before=state().shifts.length;
  window.openShiftModal();
  document.querySelector('#shiftName').value='Test smjena';
  document.querySelector('#shiftStart').value='08:00';
  document.querySelector('#shiftEnd').value='08:00';
  window.saveShift(null);
  assert.equal(state().shifts.length,before);
  assert.match(document.querySelector('#toast').textContent,/više od 0/);

  document.querySelector('#shiftEnd').value='12:00';
  window.saveShift(null);
  const shift=state().shifts.find(item=>item.name==='Test smjena');
  assert.ok(shift?.active);
  window.toggleShift(shift.id);
  assert.equal(shift.active,false);
});

test('administracijski ekrani ostaju nedostupni radniku i voditelju',()=>{
  for(const selectedRole of ['worker','manager']){
    const {window,document,evaluate}=boot(selectedRole);
    window.navigate('settings');
    assert.equal(evaluate('screen'),'home');
    assert.equal(document.querySelector('.settings-tabs'),null);
    window.navigate('roles');
    assert.equal(evaluate('screen'),'home');
    assert.equal(document.querySelector('.access-table'),null);
  }
});

test('Sprint 7 povezuje prodajnu priču od RFID kartice do izvoza',()=>{
  const {window,document}=boot('admin');
  window.navigate('flow');
  assert.equal(document.querySelectorAll('.process-step').length,5);
  assert.equal(document.querySelectorAll('.demo-proof-grid .card').length,3);
  assert.equal(document.querySelectorAll('.demo-story-hero .btn').length,2);
  const text=document.querySelector('#content').textContent;
  assert.match(text,/RFID karticu.*sinkronizira.*Voditelj.*XLSX.*CSV/s);
  assert.match(text,/RFID\/NFC, radnici, smjene, odsutnosti, korekcije, izvještaji, administracija i audit/);
  assert.doesNotMatch(text,/skladište|ERP|GPS|AI analitika|payroll|CRM/i);
});

test('aktivna navigacija ima semantiku i detalj radnika zadržava Radnike',()=>{
  const {window,document}=boot('admin');
  let active=document.querySelectorAll('.bottom-nav [aria-current="page"]');
  assert.equal(active.length,1);
  assert.match(active[0].textContent,/Početna/);
  window.navigate('workers');
  active=document.querySelectorAll('.bottom-nav [aria-current="page"]');
  assert.equal(active.length,1);
  assert.match(active[0].textContent,/Radnici/);
  window.openWorker(1);
  active=document.querySelectorAll('.bottom-nav [aria-current="page"]');
  assert.equal(active.length,1);
  assert.match(active[0].textContent,/Radnici/);
});

test('glavni sadržaj, tablice i naslov stranice imaju završnu pristupačnu semantiku',()=>{
  const {window,document}=boot('admin');
  assert.equal(document.querySelector('.skip-link').getAttribute('href'),'#content');
  assert.equal(document.title,'Početna | BSS 3.0');
  window.navigate('attendance');
  assert.equal(document.title,'Evidencija | BSS 3.0');
  const regions=[...document.querySelectorAll('.table-wrap')];
  assert.ok(regions.length>=1);
  assert.ok(regions.every(region=>region.getAttribute('role')==='region'&&region.tabIndex===0));
  assert.ok(regions.every(region=>/pomakni vodoravno/.test(region.getAttribute('aria-label'))));
  assert.equal(document.querySelectorAll('.table-scroll-hint').length,regions.length);
});

test('izbornik i modal podržavaju Escape, aria stanje i imenovani dijalog',()=>{
  const {window,document}=boot('admin');
  window.openDrawer();
  const drawer=document.querySelector('#drawer');
  assert.ok(drawer.classList.contains('open'));
  assert.equal(drawer.getAttribute('aria-hidden'),'false');
  assert.ok([...document.querySelectorAll('[aria-controls="drawer"]')].every(button=>button.getAttribute('aria-expanded')==='true'));
  document.dispatchEvent(new window.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
  assert.equal(drawer.classList.contains('open'),false);
  assert.equal(drawer.getAttribute('aria-hidden'),'true');

  window.openWorkerModal();
  const modal=document.querySelector('#modal');
  assert.ok(modal.classList.contains('open'));
  assert.equal(modal.getAttribute('aria-hidden'),'false');
  assert.equal(modal.getAttribute('aria-labelledby'),'activeModalTitle');
  assert.equal(document.querySelector('#activeModalTitle').textContent,'Dodaj radnika');
  document.dispatchEvent(new window.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
  assert.equal(modal.classList.contains('open'),false);
  assert.equal(modal.getAttribute('aria-hidden'),'true');
});

test('contract gap #232 veže službeni report preview i export verification na postojeći API',()=>{
  assert.match(reportAuthoritySource,/BSS_API\.post\('\/report-previews',\{\.\.\.body,limit:100\}\)/);
  assert.match(reportAuthoritySource,/sameFilters\(result\.filters,body\)/);
  assert.match(reportAuthoritySource,/datasetVersion/);
  assert.match(reportAuthoritySource,/preview\.truncated/);
  assert.match(reportAuthoritySource,/\/report-exports\/\$\{encodeURIComponent\(id\)\}\/verification/);
  assert.match(reportAuthoritySource,/artifactChecksumMatches/);
  assert.match(reportAuthoritySource,/datasetChecksumMatches/);
  assert.match(reportAuthoritySource,/if\(item\.status!=='ready'/);
  assert.match(reportAuthoritySource,/\['admin','manager','accountant'\]\.includes\(currentRole\)/);
  assert.match(source,/authoritativeReportPreviewHtml/);
  assert.match(source,/reportHistoryAuthorityAction/);
  assert.match(styles,/Contract gap #232 — authoritative reports and export verification/);
  assert.match(html,/src\/adapters\/api-report-authority\.js/);
  assert.match(serviceWorker,/src\/adapters\/api-attendance-lifecycle\.js/);
  assert.match(serviceWorker,/src\/adapters\/api-report-authority\.js/);
});

test('server-authoritative report preview ne koristi lokalni preview kao fallback uspjeha u API modu',()=>{
  assert.match(reportAuthoritySource,/Službeni pregled nije dostupan/);
  assert.match(reportAuthoritySource,/Ogledni podaci nisu službeni podaci izvještaja/);
  assert.match(reportAuthoritySource,/Zaprimljeni pregled ne odgovara odabranim kriterijima/);
  assert.match(reportAuthoritySource,/Službeni sažetak izvještaja/);
});

test('API izvještaj prikazuje hrvatska stanja i zadržava odbijanje neusklađenog pregleda',async()=>{
  const filters={type:'summary',month:'2026-07',department:'Svi',workerId:'Svi'};
  let respond;
  let result;
  const context=vm.createContext({
    BSS_API_ACTIVE:true,currentRole:'admin',
    BSS_API:{post:async()=>result??await new Promise(resolve=>{respond=resolve;})},
    normalizeReportFilters:value=>value,
    monthBounds:()=>({start:'2026-07-01',end:'2026-07-31'}),
    REPORT_TYPE_CONFIG:{summary:{label:'Mjesečni sažetak'}},
    escapeHtml:value=>String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;'),
    formatMinutes:String,formatSignedMinutes:String,render:()=>{}
  });
  vm.runInContext(reportAuthoritySource,context);
  const authority=context.BSSReportAuthority;
  authority.configure({getReportFilters:()=>filters,setReportFilters:()=>{}});
  assert.match(authority.previewHtml(),/Ogledni podaci nisu službeni podaci izvještaja/);
  const pending=authority.loadPreview();
  assert.match(authority.previewHtml(),/Učitavam službeni pregled/);
  respond({filters:{reportType:'monthly_summary',periodFrom:'2026-07-01',periodTo:'2026-07-31'},columns:[],rows:[],datasetVersion:'<verzija>'});
  assert.equal(await pending,true);
  assert.match(authority.previewHtml(),/Nema podataka za odabrane kriterije/);
  assert.match(authority.previewHtml(),/&lt;verzija&gt;/);
  assert.match(authority.metricsHtml(),/Službeni sažetak izvještaja/);
  result={filters:{reportType:'monthly_summary',periodFrom:'2026-08-01',periodTo:'2026-08-31'},rows:[{}]};
  assert.equal(await authority.loadPreview(),false);
  assert.match(authority.previewHtml(),/Službeni pregled nije dostupan/);
  assert.match(authority.previewHtml(),/ne odgovara odabranim kriterijima/);
  assert.equal(authority.hasRows(),false);
  assert.equal(authority.metricsHtml(),'');
});

test('izvoz spremljenog mjeseca blokira nedostupnu verziju i prosljeđuje samo izričito odabrani ID',async()=>{
  const {window}=new JSDOM('<div id="modal"></div>',{runScripts:'outside-only'});
  const modal=window.document.querySelector('#modal');
  const filters={type:'summary',month:'2026-07',department:'Svi',workerId:'Svi'};
  const context={organization:{id:'org',timezone:'UTC'},user:{id:'user',role:'accountant'},
    effectiveScope:{role:'accountant',departmentIds:[],selfWorkerId:null}};
  const downloads=[];
  let list=async()=>{throw new Error('unavailable');};
  Object.assign(window,{
    BSS_API_ACTIVE:true,currentRole:'accountant',apiLoading:false,state:{},
    BSS_API:{
      post:async(_path,input)=>{downloads.push(input);return {id:'export',status:'ready',periodVersionId:input.periodVersionId};},
      get:async path=>path==='/me'?structuredClone(context):{items:[]},
      download:async()=>({blob:{},fileName:'report.xlsx'})
    },
    BSS_API_STATE:{mapReportHistory:()=>[]},downloadBlob:()=>{},
    normalizeReportFilters:value=>value,
    monthBounds:()=>({start:'2026-07-01',end:'2026-07-31'}),
    REPORT_TYPE_CONFIG:{summary:{label:'Mjesečni sažetak'}},
    reportScopeLabel:()=> 'Cijela tvrtka',
    escapeHtml:String,$:selector=>window.document.querySelector(selector),
    showModal:()=>modal.classList.add('open'),closeModal:()=>modal.classList.remove('open'),
    toast:()=>{}
  });
  window.eval(reportAuthoritySource);
  const authority=window.BSSReportAuthority;
  authority.configure({
    getReportFilters:()=>filters,setReportFilters:()=>{},
    session:()=>({context,epoch:1}),listVersions:path=>list(path),versionDate:String,
    setLoading:value=>{window.apiLoading=value;}
  });
  const change=(id,value)=>{
    const select=modal.querySelector(id);
    select.value=value;
    select.dispatchEvent(new window.Event('change'));
  };
  const selectLocked=async()=>{
    change('#reportExportSource','locked');
    await new Promise(resolve=>setImmediate(resolve));
  };
  const confirm=()=>modal.querySelector('#confirmReportExport');
  authority.openExport('xlsx');
  assert.equal(confirm().disabled,true);
  await selectLocked();
  assert.match(modal.textContent,/Verzije nisu dostupne/);
  confirm().click();
  assert.equal(downloads.length,0);

  list=async path=>{
    assert.equal(path,'/attendance-periods/2026/7/versions');
    return {items:[{id:'new',finalizedAt:'2026-08-02',periodRevision:'5'},
      {id:'old',finalizedAt:'2026-08-01',periodRevision:'2'}]};
  };
  authority.openExport('xlsx');
  await selectLocked();
  assert.equal(confirm().disabled,true);
  assert.match(modal.querySelector('#reportExportVersion').options[1].text,/najnovija/);
  change('#reportExportVersion','old');
  assert.equal(confirm().disabled,false);
  change('#reportExportSource','current');
  await selectLocked();
  assert.equal(confirm().disabled,true);
  change('#reportExportVersion','old');
  confirm().click();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(downloads.length,1);
  assert.equal(downloads[0].periodVersionId,'old');
  assert.equal(downloads[0].periodFrom,'2026-07-01');
  assert.equal(downloads[0].format,'xlsx');
  assert.equal(modal.classList.contains('open'),false);
  window.close();
});

test('contract gap #227 veže attendance lifecycle i recalculation na postojeći API bez role proširenja',()=>{
  const bindings=fs.readFileSync('src/adapters/api-bindings.js','utf8');
  const lifecycle=fs.readFileSync('src/adapters/api-attendance-lifecycle.js','utf8');
  assert.match(lifecycle,/\/attendance-periods\/\$\{year\}\/\$\{monthNumber\}/);
  assert.match(lifecycle,/\/attendance-periods\/\$\{year\}\/\$\{monthNumber\}\/\$\{action\}/);
  assert.match(lifecycle,/Idempotency-Key/);
  assert.match(lifecycle,/callbacks\.revisionHeaders\(revision\)/);
  assert.match(lifecycle,/currentRole!=='admin'\|\|!period/);
  assert.match(lifecycle,/\/attendance\/\$\{record\.apiId\}\/recalculations/);
  assert.match(lifecycle,/calculationVersion:'attendance-v1'/);
  assert.match(lifecycle,/Ispravljeni zapis se ne preračunava ponovno/);
  assert.match(lifecycle,/currentPeriod\.data\.status!=='open'/);
  assert.match(lifecycle,/Preračun je dopušten samo u otvorenom periodu/);
  assert.match(lifecycle,/if\(record\.status==='Ispravljeno'\)/);
  assert.match(lifecycle,/Samo pregled\. Administrator mijenja stanje mjeseca/);
  assert.match(bindings,/BSSAttendanceLifecycle\?\.configure/);
  assert.match(html,/src\/adapters\/api-attendance-lifecycle\.js/);
  assert.match(styles,/Contract gap #227 — attendance period lifecycle/);
  const screenApiMap=JSON.parse(fs.readFileSync('backend/contracts/frontend-screen-api-map-v1.json','utf8'));
  assert.ok(screenApiMap.screens.find(item=>item.id==='attendance').operations.includes('recalculateAttendanceDay'));
  assert.ok(screenApiMap.screens.find(item=>item.id==='reports').operations.includes('reopenAttendancePeriod'));
  assert.equal(screenApiMap.contractDefinedUiGaps.some(item=>['attendance-recalculation-provenance','attendance-period-lifecycle'].includes(item.id)),false);
  assert.doesNotMatch(screenMap,/\| Attendance recalculation\/provenance \|/);
  assert.doesNotMatch(screenMap,/\| Period lifecycle i blocker recovery \|/);
});

test('produkcijski runtime ne vraća poslovne mock podatke u lokalnu pohranu',()=>{
  assert.match(source,/function loadState\(\)\{ return createApiState\(\); \}/);
  assert.match(source,/function saveState\(\)\{ \/\* Poslovni podaci spremaju se isključivo preko API-ja\. \*\/ \}/);
  assert.doesNotMatch(source,/BSS_RUNTIME\.state\.save\(/);
  const bindings=fs.readFileSync('src/adapters/api-bindings.js','utf8');
  assert.match(bindings,/resetDemo:disabledDemoAction/);
  assert.match(bindings,/simulateRfid:disabledDemoAction/);
});

test('mobilni, desktop, animacijski i PWA završni sloj imaju zaštitna pravila',()=>{
  assert.match(styles,/@media\(max-width:520px\)/);
  assert.match(styles,/@media\(min-width:960px\)/);
  assert.match(styles,/@media\(prefers-reduced-motion:reduce\)/);
  assert.match(styles,/@keyframes rfidPulse/);
  assert.doesNotMatch(styles,/@keyframes (?:fade|screenRise)\{[^}]*opacity/);
  assert.match(styles,/\.skip-link/);
  assert.equal(manifest.display,'standalone');
  assert.equal(manifest.lang,'hr');
  assert.ok(manifest.categories.includes('business'));
  assert.ok(manifest.categories.includes('productivity'));
});

test('Terminal operational checkpoint zadržava integrity evidence i kontrole',()=>{
  const admin=boot('admin');
  admin.window.navigate('terminal');
  assert.match(admin.document.querySelector('.terminal-summary-card').textContent,/BSS-T01.*Ulaz proizvodnje/s);
  assert.equal(admin.document.querySelectorAll('.terminal-operational-kpis>button').length,4);
  assert.match(admin.document.querySelector('.terminal-rule').textContent,/jedinstveni ID/);
  assert.ok(admin.document.querySelector('[data-terminal-controls]'));
  const manager=boot('manager');
  manager.window.navigate('terminal');
  assert.equal(manager.document.querySelector('[data-terminal-controls]'),null);
  assert.match(manager.document.querySelector('.terminal-readonly').textContent,/bez prava upravljanja/);
});

test('Sprint 5 prikazuje identitet, dijagnostiku i događaje terminala',()=>{
  const {window,document,state}=boot('admin');
  window.navigate('terminal');
  assert.match(document.querySelector('.terminal-hero').textContent,/BSS-T01.*Ulaz proizvodnje/);
  assert.equal(document.querySelectorAll('.terminal-kpis>button[data-bss-action]').length,4);
  assert.equal(document.querySelectorAll('.terminal-health-grid>div').length,4);
  assert.ok(document.querySelector('[data-terminal-controls]'));
  assert.equal(document.querySelectorAll('.terminal-event-table')[1].querySelectorAll('tbody tr').length,3);
  assert.equal(state().terminal.queue.length,0);
  assert.equal(state().terminal.unsynced,0);
});

test('offline očitanje ulazi u lokalni red i sinkronizira se bez promjene evidencije',()=>{
  const {window,state}=boot('admin');
  const recordsBefore=JSON.stringify(state().records);
  window.navigate('terminal');
  window.simulateTerminalOffline();
  assert.equal(state().terminal.online,false);
  assert.equal(state().terminal.queue.length,0);

  window.navigate('terminalDemo');
  window.demoOfflineScan();
  const queued=state().terminal.queue[0];
  assert.match(queued.eventId,/^T01-20260710-/);
  assert.equal(queued.status,'Čeka sinkronizaciju');
  assert.equal(state().terminal.unsynced,1);
  assert.equal(JSON.stringify(state().records),recordsBefore);

  window.navigate('terminal');
  window.restoreTerminal();
  assert.equal(state().terminal.online,true);
  assert.equal(state().terminal.unsynced,0);
  assert.equal(state().terminal.queue.length,0);
  assert.equal(state().terminal.syncRuns[0].received,1);
  assert.equal(state().terminal.syncRuns[0].accepted,1);
  assert.equal(state().terminal.syncRuns[0].duplicates,0);
  assert.equal(state().terminal.recentEvents.find(event=>event.eventId===queued.eventId).status,'Sinkronizirano');
  assert.equal(JSON.stringify(state().records),recordsBefore);
});

test('nepoznata RFID kartica odbija se lokalno i ne puni offline red',()=>{
  const {window,state}=boot('admin');
  const scansBefore=state().terminal.scans,recordsBefore=JSON.stringify(state().records);
  window.navigate('terminalDemo');
  window.demoUnknownCard();
  assert.equal(state().terminal.scans,scansBefore+1);
  assert.equal(state().terminal.queue.length,0);
  assert.equal(state().terminal.unsynced,0);
  assert.equal(state().terminal.recentEvents[0].status,'Odbijeno');
  assert.equal(state().lastScan.status,'Greška');
  assert.equal(JSON.stringify(state().records),recordsBefore);
});

test('sinkronizacija prepoznaje ponovljeni ID i ne prihvaća ga dvaput',()=>{
  const {window,state}=boot('admin');
  const existingId=state().terminal.syncedEventIds[0],recordsBefore=JSON.stringify(state().records);
  window.navigate('terminal');
  window.simulateTerminalOffline();
  const duplicate=window.queueTerminalEvent(1,'Prijava',existingId);
  assert.equal(state().terminal.unsynced,1);
  window.restoreTerminal();
  assert.equal(state().terminal.syncRuns[0].received,1);
  assert.equal(state().terminal.syncRuns[0].accepted,0);
  assert.equal(state().terminal.syncRuns[0].duplicates,1);
  assert.equal(state().terminal.recentEvents.find(event=>event===duplicate).status,'Duplikat');
  assert.equal(JSON.stringify(state().records),recordsBefore);
});

test('online simulator dodaje jedinstven sinkronizirani događaj, ne službeni zapis',()=>{
  const {window,state}=boot('admin');
  const recordsBefore=JSON.stringify(state().records),eventsBefore=state().terminal.recentEvents.length;
  window.navigate('terminalDemo');
  window.demoScan();
  assert.equal(state().terminal.queue.length,0);
  assert.equal(state().terminal.recentEvents.length,eventsBefore+1);
  assert.equal(state().terminal.recentEvents[0].status,'Sinkronizirano');
  assert.ok(state().terminal.syncedEventIds.includes(state().terminal.recentEvents[0].eventId));
  assert.equal(JSON.stringify(state().records),recordsBefore);
});

test('voditelj ima samo čitanje na operativnom ekranu terminala',()=>{
  const {window,document,state}=boot('manager');
  window.navigate('terminal');
  assert.equal(document.querySelector('[data-terminal-controls]'),null);
  assert.match(document.querySelector('.terminal-readonly').textContent,/bez prava upravljanja/);
  assert.match(document.querySelector('#content').textContent,/Ivan Horvat|Marko Marić/);
  assert.doesNotMatch(document.querySelector('#content').textContent,/Tomislav Bognar/);
  window.simulateTerminalOffline();
  assert.equal(state().terminal.online,true);
  window.restoreTerminal();
  assert.equal(state().terminal.syncRuns.length,1);
});

test('Reports operational workspace stavlja preview i kriterije ispred sekundarnih panela',()=>{
  const {window,document}=boot('admin');
  window.navigate('reports');
  assert.ok(document.querySelector('.report-workspace-controls'));
  assert.equal(document.querySelectorAll('.report-metrics>div').length,4);
  assert.ok(document.querySelector('.report-preview .report-table'));
  assert.ok(document.querySelector('.report-secondary-grid .report-export'));
  assert.match(document.querySelector('.report-boundary').textContent,/Ne izračunava plaću/);
});

test('Sprint 4 nudi pet poslovnih izvještaja iz istog skupa podataka',()=>{
  const {window,document}=boot('admin');
  window.navigate('reports');
  assert.equal(document.querySelectorAll('.report-type').length,5);
  assert.equal(document.querySelectorAll('.report-kpi').length,0);
  assert.ok(document.querySelector('.report-preview .report-table'));
  const exportButtons=[...document.querySelectorAll('.report-export .btns button')];
  assert.match(exportButtons[0].textContent,/XLSX/);
  assert.match(exportButtons[1].textContent,/PDF/);
  assert.match(exportButtons[2].textContent,/Tehnički CSV/);
  let data=window.getReportData();
  assert.equal(data.title,'Mjesečni sažetak');
  assert.equal(data.rows.length,7);
  assert.equal(data.rows.reduce((sum,row)=>sum+row[3],0),18);
  assert.equal(data.filenameBase,'BSS_mjesecni_sazetak_07_2026');
  assert.match(document.querySelector('.report-boundary').textContent,/Ne izračunava plaću/);

  window.setReportType('attendance');
  data=window.getReportData();
  assert.equal(data.rows.length,22);
  assert.equal(data.headers.length,12);
  assert.equal(data.filenameBase,'BSS_evidencija_radnog_vremena_07_2026');

  window.setReportType('exceptions');
  assert.equal(window.getReportData().rows.length,4);
  window.setReportType('vacations');
  data=window.getReportData();
  assert.equal(data.rows.length,1);
  assert.equal(data.rows[0][5],1);
  window.setReportType('corrections');
  assert.equal(window.getReportData().rows.length,2);
});

test('filtri odjela i radnika jednako ograničavaju pregled i izvoz',()=>{
  const {window,document,state}=boot('admin');
  window.navigate('reports');
  window.setReportType('attendance');
  window.updateReportDepartment('Proizvodnja');
  let data=window.getReportData();
  assert.equal(data.scope,'Odjel: Proizvodnja');
  assert.equal(data.rows.length,7);
  assert.ok(data.rows.every(row=>row[1]==='Proizvodnja'));
  assert.equal(document.querySelectorAll('#reportWorker option').length,3);

  document.querySelector('#reportWorker').value='7';
  window.applyReportFilters(false);
  data=window.getReportData();
  assert.equal(data.rows.length,2);
  assert.ok(data.rows.every(row=>row[0]==='Marija Radić'));
  assert.equal(window.csvContent(data).split('\r\n').length,3);
  assert.equal(state().reportHistory.length,0);
});

test('izvještaji poštuju prava voditelja, knjigovođe i radnika',()=>{
  const manager=boot('manager');
  manager.window.navigate('reports');
  let data=manager.window.getReportData();
  assert.equal(data.rows.length,3);
  assert.ok(data.rows.every(row=>['Sklapanje','Proizvodnja'].includes(row[1])));
  assert.deepEqual([...manager.document.querySelectorAll('#reportDept option')].map(item=>item.value),['Svi','Proizvodnja','Sklapanje']);
  manager.evaluate("reportFilters={month:'2026-07',department:'Ured',workerId:'3',type:'attendance'}");
  data=manager.window.getReportData();
  assert.ok(data.rows.every(row=>['Sklapanje','Proizvodnja'].includes(row[1])));
  assert.match(data.scope,/Dodijeljeni odjeli/);

  const accountant=boot('accountant');
  accountant.window.navigate('reports');
  assert.equal(accountant.window.getReportData().rows.length,7);
  assert.match(accountant.document.querySelector('#content').textContent,/Samo čitanje/);

  const worker=boot('worker');
  const auditBefore=worker.state().audit.length;
  worker.window.navigate('reports');
  assert.equal(worker.evaluate('screen'),'home');
  assert.equal(worker.document.querySelector('.report-hero'),null);
  worker.window.downloadReport('csv');
  assert.equal(worker.state().audit.length,auditBefore);
});

test('generiranje izvještaja ostavlja status, povijest i audit trag',()=>{
  const {window,state}=boot('admin');
  window.navigate('reports');
  const auditBefore=state().audit.length;
  window.applyReportFilters();
  assert.equal(state().reportHistory.length,1);
  assert.equal(state().reportHistory[0].type,'Mjesečni sažetak');
  assert.equal(state().reportHistory[0].rows,7);
  assert.match(state().lastReport,/Pregled generiran/);
  assert.equal(state().audit.length,auditBefore+1);
  assert.equal(state().audit[0].module,'Izvještaji');
  assert.match(state().audit[0].action,/Cijela tvrtka.*7 redaka/);
});

test('CSV je UTF-8, koristi točku-zarez i ispravno štiti navodnike',()=>{
  const {window}=boot('admin');
  window.setReportType('attendance');
  const data=window.getReportData(),csv=window.csvContent(data);
  assert.ok(csv.startsWith('\ufeff'));
  assert.match(csv,/"Radnik";"Odjel";"Datum"/);
  assert.match(csv,/RFID \/ Terminal 01/);
  assert.equal(csv.split('\r\n').length,23);
  assert.equal(window.csvContent({headers:['Polje'],rows:[['Vrijednost "BSS"']]}),'\ufeff"Polje"\r\n"Vrijednost ""BSS"""');
});

test('XLSX izvještaj ima stilove, zamrznuto zaglavlje i automatski filtar',async()=>{
  const {window}=boot('admin');
  const data=window.getReportData(),blob=window.buildXlsx(data.headers,data.rows,data.title);
  const bytes=new Uint8Array(await blob.arrayBuffer()),text=new TextDecoder().decode(bytes);
  assert.equal(blob.type,'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  assert.deepEqual([...bytes.slice(0,4)],[80,75,3,4]);
  assert.deepEqual([...bytes.slice(-22,-18)],[80,75,5,6]);
  assert.match(text,/xl\/styles\.xml/);
  assert.match(text,/state="frozen"/);
  assert.match(text,/<autoFilter ref="A1:/);
});

test('XLSX generator stvara valjani ZIP okvir',()=>{
  const {window} = boot('admin');
  const bytes=window.zipStore([{name:'test.txt',content:'BSS'}]);
  assert.deepEqual([...bytes.slice(0,4)],[80,75,3,4]);
  assert.deepEqual([...bytes.slice(-22,-18)],[80,75,5,6]);
});

test('Design System v1.0 ima jedinstvene primitive i semantičke tokene za obje teme',()=>{
  assert.ok(styleEntry.trimStart().startsWith('@import url("./design-system/tokens.css")'));
  for(const token of [
    '--bss-color-brand-600','--bss-color-bg-surface','--bss-color-text-muted',
    '--bss-color-accent-soft','--bss-color-action-primary','--bss-font-sans','--bss-space-4',
    '--bss-radius-lg','--bss-shadow-md','--bss-duration-normal','--bss-control-min-height',
    '--bss-safe-area-top','--bss-safe-area-bottom'
  ]) assert.match(designTokens,new RegExp(`${token}:`));
  assert.match(designTokens,/:root\[data-theme="dark"\]/);
  assert.match(designTokens,/--bss-color-bg-canvas: var\(--bss-color-neutral-950\)/);
  assert.doesNotMatch([designTokens,...styleLayers,designGuideStyles,brandBookStyles].join('\n'),/--(?:bg|surface(?:-2)?|line(?:-subtle)?|text|muted|teal(?:-dark|-soft)?|green(?:-soft)?|amber(?:-soft)?|red(?:-soft)?|blue(?:-soft)?|shadow(?:-hover)?|radius|safe(?:-top)?)(?=\s*[:)])/);
  assert.match(designSystemDoc,/Quality gate za novu komponentu/);
  assert.match(designSystemDoc,/Refactor v1 R5 dovršio je prijelaz na semantičke/);
});

test('Design Foundation v1.0 je prihvaćen nakon Visual Design Gatea pod zamrznutim Product Contract autoritetom',()=>{
  assert.match(designFoundationDoc,/Name \| BSS v1 Design Foundation/);
  assert.match(designFoundationDoc,/Version \| 1\.0/);
  assert.match(designFoundationDoc,/Status \| \*\*ACCEPTED \/ HARDENED\*\*/);
  assert.match(designFoundationDoc,/BSS_V1_PRODUCT_CONTRACT\.md.*ACCEPTED \/ FROZEN/);
  assert.match(productContractDoc,/\| Status \| \*\*ACCEPTED \/ FROZEN\*\* \|/);
  assert.match(designFoundationDoc,/Visual Design Gate acceptance — 03\.10\.2026/);
  assert.match(designFoundationDoc,/Shared approved-leave calendar visibility is already part of the frozen Product Contract/);

  for(const role of ['Admin','Voditelj','Radnik','Knjigovodstvo']) {
    assert.match(designFoundationDoc,new RegExp(`\\*\\*${role}\\*\\*`));
  }
  for(const screen of [
    'home','attendance','mytime','workers','worker','shifts','requests','vacations',
    'sharedLeave','corrections','reports','terminal','terminalDemo','flow','roles',
    'audit','settings'
  ]) assert.match(designFoundationDoc,new RegExp('\\| `' + screen + '` \\|'));
  for(const gap of [
    'attendance-recalculation','period-lifecycle','report-server-preview',
    'report-export-verification','terminal-reconciliation',
    'terminal-credential-rotation','customer-onboarding','employee-import',
    'locked-period-recovery'
  ]) assert.match(designFoundationDoc,new RegExp('\\| `' + gap + '` \\|'));
  for(const classification of [
    'CURRENT UI','TARGET DESIGN FOUNDATION','CONTRACT-DEFINED GAP',
    'DEMO/PREVIEW-ONLY','OUT-OF-SCOPE','FUTURE CANDIDATE'
  ]) assert.match(designFoundationDoc,new RegExp(classification.replace('/','\\/')));
  for(const state of [
    'Loading','Empty','Success','Validation','Permission denied','Not found',
    'Conflict / stale revision','Offline / degraded','Reconciliation required',
    'Blocked finalization','Destructive confirmation','Recovery / reopen',
    'Unavailable / legacy-unavailable'
  ]) assert.match(designFoundationDoc,new RegExp(`\\*\\*${state.replaceAll('/','\\/')}\\*\\*`,'i'));

  assert.match(designFoundationDoc,/Figma:\s+CANDIDATE \/ INACTIVE/i);
  assert.match(designFoundationDoc,/Storybook:\s+CANDIDATE \/ INACTIVE/i);
  assert.match(designFoundationDoc,/Neither tool is product authority/);
  assert.match(designFoundationDoc,/Employee terminal UX/);
  assert.match(designFoundationDoc,/Web\/PWA terminal administration/);
  assert.match(designFoundationDoc,/Acceptance of this document means \*\*DESIGN FOUNDATION ACCEPTED \/ HARDENED\*\*/);
  assert.match(designFoundationDoc,/does not mean implementation is complete/);
  assert.match(designFoundationDoc,/MUST NOT be marked ACCEPTED.*Visual Design Gate/);
  assert.match(designFoundationDoc,/AI-generated mockups.*IDEA \/ RESEARCH only/);
  assert.match(designFoundationDoc,/not generic placeholder dashboards or prose-only descriptions/);
  assert.match(designFoundationDoc,/Attendance recalculation.*Admin only; open period/);
  assert.doesNotMatch(designFoundationDoc,/Attendance recalculation.*Admin\/Voditelj/);
  assert.match(designFoundationDoc,/transitions: Admin only/);
  assert.match(designFoundationDoc,/Reports.*Voditelj assigned departments/);
  assert.match(designFoundationDoc,/Voditelj has read-only terminal status\/history visibility only for event-effective assigned departments/);
  assert.match(designFoundationDoc,/event-effective assigned departments and cannot pair, revoke, rotate, or reconcile/);
  assert.match(designFoundationDoc,/Workflow-level responsive and accessibility ownership/);
  assert.match(designFoundationDoc,/DRAFT -> COMPANY_SETUP -> PEOPLE_IMPORT -> ACCESS_SETUP -> TERMINAL_SETUP -> DRY_RUN -> READY_FOR_GO_LIVE -> GO_LIVE_APPROVED/);
  assert.match(designFoundationDoc,/UPLOAD -> PARSE -> NORMALIZE\/STAGE -> MAP -> VALIDATE -> PREVIEW -> APPROVE -> COMMIT -> RESULT\/AUDIT/);
  assert.doesNotMatch(designFoundationDoc,/`employee-onboarding-import`/);
});

test('final cross-screen polish zaključava focus touch i workflow state baseline',()=>{
  assert.match(styles,/Final cross-screen polish — shared workflow states and focus/);
  assert.match(styles,/:focus-visible/);
  assert.match(styles,/\.notice\.danger/);
  assert.match(styles,/\.empty-state/);
  assert.match(styles,/pointer:coarse/);
  assert.match(styles,/min-height:44px/);
  assert.match(styles,/prefers-reduced-motion:reduce/);
  assert.match(styles,/scroll-snap-type:x proximity/);
});

test('R5 učitava CSS slojeve istim redoslijedom i sprema ih za offline rad',()=>{
  const imports=['./design-system/tokens.css',...styleLayerPaths.map(path=>`./${path}`)];
  const positions=imports.map(path=>styleEntry.indexOf(`@import url("${path}")`));
  assert.ok(positions.every(position=>position>=0));
  assert.deepEqual(positions,[...positions].sort((a,b)=>a-b));
  assert.doesNotMatch(styleEntry,/[{}]/);
  const openingBlocks=styleLayers.reduce((sum,css)=>sum+(css.match(/{/g)||[]).length,0);
  const closingBlocks=styleLayers.reduce((sum,css)=>sum+(css.match(/}/g)||[]).length,0);
  assert.equal(openingBlocks,closingBlocks);
  assert.ok(openingBlocks>=780);
  for(const path of styleLayerPaths) assert.match(serviceWorker,new RegExp(path.replaceAll('.','\\.')));
});

test('ključni tekst i statusi Design Systema zadovoljavaju WCAG AA kontrast',()=>{
  assert.equal(hexToken(designTokens,'--bss-color-bg-canvas'),'#f0f3f6');
  assert.equal(hexToken(designTokens,'--bss-color-bg-navigation'),'#e4ecf4');
  assert.equal(hexToken(designTokens,'--bss-color-action-primary'),'#1546a5');
  assert.equal(hexToken(designTokens,'--bss-color-brand-mark'),'#17212b');
  assert.equal(hexToken(designTokens,'--bss-color-success-600'),'#067647');
  const pairs=[
    ['--bss-color-accent-text','--bss-color-accent-soft'],
    ['--bss-color-text-muted','--bss-color-bg-canvas'],
    ['--bss-color-text','--bss-color-bg-navigation'],
    ['--bss-color-neutral-0','--bss-color-action-primary'],
    ['--bss-color-neutral-600','--bss-color-neutral-50'],
    ['--bss-color-success-600','--bss-color-success-100'],
    ['--bss-color-warning-700','--bss-color-warning-100'],
    ['--bss-color-danger-700','--bss-color-danger-100'],
    ['--bss-color-info-700','--bss-color-info-100'],
    ['--bss-color-neutral-0','--bss-color-brand-600']
  ];
  for(const [foreground,background] of pairs){
    assert.ok(contrastRatio(hexToken(designTokens,foreground),hexToken(designTokens,background))>=4.5,`${foreground} nema AA kontrast na ${background}`);
  }
  const dark=designTokens.slice(designTokens.indexOf(':root[data-theme="dark"]'));
  for(const [foreground,background] of [
    ['--bss-color-accent-text','--bss-color-accent-soft'],
    ['--bss-color-text-muted','--bss-color-bg-surface'],
    ['--bss-color-success','--bss-color-success-soft'],
    ['--bss-color-warning','--bss-color-warning-soft'],
    ['--bss-color-danger','--bss-color-danger-soft'],
    ['--bss-color-info','--bss-color-info-soft']
  ]){
    const bg=background==='--bss-color-bg-surface'?hexToken(designTokens,'--bss-color-neutral-900'):hexToken(dark,background);
    assert.ok(contrastRatio(hexToken(dark,foreground),bg)>=4.5,`${foreground} nema AA kontrast na ${background} u tamnoj temi`);
  }
});

test('tema aplikacije je pristupačna, spremljena i preživljava ponovno iscrtavanje',()=>{
  assert.match(styles,/\.switch\{[^}]*width:44px;[^}]*height:44px/);
  const {window,document}=boot('admin');
  assert.equal(document.documentElement.dataset.theme,'light');
  window.openDrawer();
  let control=document.querySelector('[data-theme-switch]');
  assert.equal(control.getAttribute('role'),'switch');
  assert.equal(control.getAttribute('aria-checked'),'false');
  window.toggleTheme();
  assert.equal(document.documentElement.dataset.theme,'dark');
  assert.equal(window.localStorage.getItem('bss-theme-v1'),'dark');
  assert.equal(document.querySelector('meta[name="theme-color"]').content,'#071b17');
  assert.equal(control.getAttribute('aria-checked'),'true');
  assert.match(document.querySelector('[data-theme-copy]').textContent,/tamna tema/);
  window.render();
  control=document.querySelector('[data-theme-switch]');
  assert.equal(control.getAttribute('aria-checked'),'true');
  assert.ok(control.classList.contains('on'));

  const restored=boot('worker',{theme:'dark'});
  assert.equal(restored.document.documentElement.dataset.theme,'dark');
  assert.equal(restored.document.querySelector('[data-theme-switch]').getAttribute('aria-checked'),'true');
});

test('živi Design System vodič dokumentira komponente, responsive i pristupačnost',()=>{
  const guide = new JSDOM(designGuideHtml).window.document;
  for(const id of ['principles','colors','type','spacing','components','states','responsive','accessibility','icons']){
    assert.ok(guide.querySelector(`#${id}`),`nedostaje sekcija ${id}`);
  }
  assert.ok(guide.querySelector('[data-theme-switch][role="switch"]'));
  const scrollRegions=[...guide.querySelectorAll('.ds-swatches,.ds-table-wrap')];
  assert.equal(scrollRegions.length,2);
  assert.ok(scrollRegions.every(region=>region.tabIndex===0 && region.getAttribute('role')==='region' && region.getAttribute('aria-label')));
  assert.doesNotMatch(designGuideStyles,/\.state-disabled\{[^}]*opacity/);
  assert.match(designGuideStyles,/\.state-disabled\{[^}]*border-style:dashed/);
  assert.equal(guide.documentElement.lang,'hr');
  assert.match(guide.querySelector('title').textContent,/Design System v1\.0/);
  assert.match(designGuideStyles,/@media\(max-width:760px\)/);
  assert.match(designGuideStyles,/@media\(prefers-reduced-motion:reduce\)/);
  assert.match(designGuideStyles,/@media\(prefers-contrast:more\)/);
  assert.match(designGuideScript,/bss-theme-v1/);
  assert.match(designGuideScript,/IntersectionObserver/);
});

test('aplikacija povezuje vodič i offline predmemorira cijeli Design System',()=>{
  const {document}=boot('admin');
  document.querySelector('.role-badge').click();
  const link=document.querySelector('.design-system-link');
  assert.equal(link.getAttribute('href'),'./design-system/');
  assert.match(link.textContent,/Design System v1\.0/);
  for(const asset of ['design-system/index.html','design-system/tokens.css','design-system/guide.css','design-system/guide.js']){
    assert.match(serviceWorker,new RegExp(asset.replaceAll('.','\\.')));
  }
  assert.match(serviceWorker,/bss-backend-mvp-v1-r22/);
});

test('Brand Book v1.0 pokriva svih devet dogovorenih područja',()=>{
  const guide = new JSDOM(brandBookHtml).window.document;
  for(const id of ['brand','logo','colors','type','voice','imagery','device','applications','governance']){
    assert.ok(guide.querySelector(`#${id}`),`nedostaje Brand Book sekcija ${id}`);
  }
  assert.equal(guide.documentElement.lang,'hr');
  assert.match(guide.querySelector('title').textContent,/BSS Brand Book v1\.0/);
  assert.match(guide.querySelector('.bb-hero').textContent,/Od podatka na terenu do jasne odluke/);
  assert.match(guide.querySelector('#governance').textContent,/Product Ownera/);
  assert.equal(guide.querySelectorAll('.application-grid > a').length,4);
  assert.ok(guide.querySelector('.brand-color-grid .signal-color'));
  assert.match(brandBookStyles,/\.signal-color\{color:#062a26/);
  assert.match(brandBookStyles,/\.ratio\.signal\{background:#14b8a6;color:#062a26/);
  assert.doesNotMatch(brandBookStyles,/\.brand-color-grid small\{[^}]*opacity/);
  assert.match(brandBookDoc,/Bognar Smart Systems \(BSS\)/);
  assert.match(brandBookDoc,/tehnički audit i zamrzavanje funkcionalnog opsega/);
});

test('Brand Book ima ručno izrađene, pristupačne SVG assete',()=>{
  const assets=[
    'bss-symbol.svg','bss-logo-primary.svg','bss-logo-reversed.svg',
    'bss-logo-monochrome.svg','bss-business-card.svg',
    'bss-presentation-cover.svg','bss-terminal-label.svg'
  ];
  for(const asset of assets){
    const svg=fs.readFileSync(`brand-book/assets/${asset}`,'utf8');
    assert.match(svg,/^<svg[^>]+viewBox=/);
    assert.match(svg,/<title(?:\s|>)/);
    assert.match(svg,/<desc(?:\s|>)/);
    assert.doesNotMatch(svg,/<image\b|href=["'](?:data:image|https?:)/);
  }
});

test('tema Brand Booka je pristupačna i spremljena',()=>{
  const dom=new JSDOM(brandBookHtml,{url:'https://bss.test/brand-book/',runScripts:'outside-only'});
  dom.window.document.documentElement.dataset.theme='light';
  vm.runInContext(brandBookScript,dom.getInternalVMContext());
  const control=dom.window.document.querySelector('[data-theme-switch]');
  assert.equal(control.getAttribute('role'),'switch');
  assert.equal(control.getAttribute('aria-checked'),'false');
  control.click();
  assert.equal(dom.window.document.documentElement.dataset.theme,'dark');
  assert.equal(dom.window.localStorage.getItem('bss-theme-v1'),'dark');
  assert.equal(control.getAttribute('aria-checked'),'true');
  assert.match(brandBookStyles,/@media\(max-width:680px\)/);
  assert.match(brandBookStyles,/@media\(prefers-reduced-motion:reduce\)/);
  assert.match(brandBookStyles,/@media\(prefers-contrast:more\)/);
});

test('aplikacija povezuje Brand Book i cijeli paket radi offline',()=>{
  const {window,document}=boot('admin');
  window.openDrawer();
  const link=document.querySelector('.brand-book-link');
  assert.equal(link.getAttribute('href'),'./brand-book/');
  assert.match(link.textContent,/Brand Book v1\.0/);
  for(const asset of [
    'brand-book/index.html','brand-book/brand.css','brand-book/brand.js',
    'bss-symbol.svg','bss-logo-primary.svg','bss-business-card.svg',
    'bss-presentation-cover.svg','bss-terminal-label.svg',
    'BSS_BRAND-BOOK_v1.0_11.07.2026.pdf'
  ]) assert.match(serviceWorker,new RegExp(asset.replaceAll('.','\\.')));
  assert.match(serviceWorker,/bss-backend-mvp-v1-r22/);
  assert.match(serviceWorker,/path\.includes\('\/brand-book'\)/);
});

test('službeni Brand Book PDF nosi PDF/A-2u oznaku i ugrađene metapodatke',()=>{
  assert.ok(brandBookPdf.length>70000);
  const raw=brandBookPdf.toString('latin1');
  assert.ok(raw.startsWith('%PDF-1.7'));
  assert.match(raw,/pdfaid:part="2"/);
  assert.match(raw,/pdfaid:conformance="U"/);
  assert.match(raw,/Bognar Smart Systems/);
});

test('MVP scope v1.0 je zaključan na odobrenoj produkcijskoj osnovi',()=>{
  assert.equal(scopeFreeze.version,'1.0');
  assert.equal(scopeFreeze.status,'FROZEN');
  assert.equal(scopeFreeze.frozenAt,'2026-07-12');
  assert.equal(scopeFreeze.owner,'Tomislav Bognar');
  assert.equal(scopeFreeze.baseline.branch,'main');
  assert.equal(scopeFreeze.baseline.commit,'29353f893b16d7dbd48902320ae1c6837b572815');
  assert.equal(scopeFreeze.baseline.productionUrl,'https://mvp-bss.pages.dev/');
  assert.deepEqual(Object.keys(scopeFreeze.roles).sort(),['accountant','admin','manager','worker']);
});

test('scope manifest ima jedinstvene MVP module bez presjeka s isključenim funkcijama',()=>{
  assert.equal(new Set(scopeFreeze.includedModules).size,scopeFreeze.includedModules.length);
  assert.equal(new Set(scopeFreeze.excludedCapabilities).size,scopeFreeze.excludedCapabilities.length);
  for(const module of [
    'attendance','leave_requests','correction_requests','reports_csv_xlsx',
    'terminal_offline_sync','rbac_tenant_isolation','append_only_audit'
  ]) assert.ok(scopeFreeze.includedModules.includes(module),`nedostaje MVP modul ${module}`);
  assert.deepEqual(
    scopeFreeze.includedModules.filter(item=>scopeFreeze.excludedCapabilities.includes(item)),
    []
  );
});

test('scope manifest izričito sprječava dogovoreno širenje MVP-a',()=>{
  for(const capability of [
    'warehouse','inventory','erp','gps_tracking','geofencing','ai_analytics',
    'biometrics','payroll_calculation','door_access_control','crm','native_mobile_apps'
  ]) assert.ok(scopeFreeze.excludedCapabilities.includes(capability),`nedostaje isključenje ${capability}`);
  assert.ok(scopeFreeze.invariants.includes('no_payroll_calculation'));
  assert.ok(scopeFreeze.invariants.includes('private_api_responses_never_cached_by_service_worker'));
});

test('statusni kodovi scope manifesta su stabilni i bez duplikata',()=>{
  for(const values of Object.values(scopeFreeze.statuses)){
    assert.equal(new Set(values).size,values.length);
    assert.ok(values.every(value=>/^[a-z][a-z_]*$/.test(value)));
  }
  assert.deepEqual(scopeFreeze.statuses.leaveRequest,['pending','approved','rejected','cancelled']);
  assert.deepEqual(scopeFreeze.statuses.correctionRequest,scopeFreeze.statuses.leaveRequest);
  assert.deepEqual(scopeFreeze.statuses.terminalEvent,['queued','synced','duplicate','rejected','reconciliation_required']);
});

test('tehnički audit bilježi izmjerenu osnovu, prioritete i izlaz iz Refactora v1',()=>{
  for(const evidence of ['2.025 redaka','255','146','15','60/60']) assert.match(technicalAudit,new RegExp(evidence.replace('.','\\.')));
  assert.match(technicalAudit,/P0 – blokira stvarne podatke i pilot/);
  assert.match(technicalAudit,/P1 – mora biti riješeno prije pilota/);
  assert.match(technicalAudit,/Cloudflare i konfiguracija repozitorija nisu usklađeni/);
  assert.match(technicalAudit,/Kriteriji završetka Refactora v1/);
  assert.match(technicalAudit,/ne smiju unositi stvarni podaci radnika/);
});

test('scope dokument i roadmap zaključavaju promjene i vode u Refactor v1',()=>{
  assert.match(scopeFreezeDoc,/Status \| \*\*FROZEN\*\*/);
  assert.match(scopeFreezeDoc,/Kontrola promjene opsega/);
  assert.match(scopeFreezeDoc,/Tomislava Bognara/);
  assert.match(scopeFreezeDoc,/Refactor v1 ne smije promijeniti zaključani opseg/);
  assert.match(demoRoadmap,/Demo faza završena je odobrenim spajanjem/);
  assert.match(demoRoadmap,/Refactor v1 bez promjene funkcija i dizajna/);
  assert.deepEqual(scopeFreeze.nextPhases.slice(0,2),['refactor_v1','backend_contract']);
});

test('Backend MVP učitava API adaptere prije aplikacije i sprema shell za offline rad',()=>{
  const order=[
    html.indexOf('src/adapters/runtime.js'),
    html.indexOf('src/adapters/api.js'),
    html.indexOf('src/adapters/api-state.js'),
    html.indexOf('src/adapters/theme-bootstrap.js'),
    html.indexOf('src/domain/contracts.js'),
    html.indexOf('src/domain/time.js'),
    html.indexOf('src/policies/access.js'),
    html.indexOf('src/use-cases/attendance.js'),
    html.indexOf('src/use-cases/leave.js'),
    html.indexOf('src/use-cases/corrections.js'),
    html.indexOf('src/views/registry.js'),
    html.indexOf('src/views/events.js'),
    html.indexOf('src/views/month-picker.js'),
    html.indexOf('app.js'),
    html.indexOf('src/adapters/api-bindings.js')
  ];
  assert.ok(order.every(index=>index>=0));
  assert.deepEqual(order,[...order].sort((a,b)=>a-b));
  for(const asset of [
    'src/adapters/runtime.js','src/adapters/api.js','src/adapters/api-state.js','src/adapters/api-bindings.js','src/adapters/theme-bootstrap.js','src/domain/contracts.js','src/domain/time.js','src/policies/access.js',
    'src/use-cases/attendance.js','src/use-cases/leave.js','src/use-cases/corrections.js',
    'src/views/registry.js','src/views/events.js','src/views/month-picker.js'
  ]){
    assert.match(serviceWorker,new RegExp(asset.replaceAll('.','\\.')));
  }
  assert.match(serviceWorker,/bss-backend-mvp-v1-r22/);
});

test('cache invalidation hotfix osvježava app shell i odmah preuzima otvorene klijente',()=>{
  assert.match(serviceWorker,/const CACHE_NAME = 'bss-backend-mvp-v1-r22'/);
  assert.match(serviceWorker,/new Request\(asset,\{cache:'reload'\}\)/);
  assert.match(serviceWorker,/new Request\(request,\{cache:'no-store'\}\)/);
  assert.match(serviceWorker,/new Request\(request,\{cache:'no-cache'\}\)/);
  assert.match(serviceWorker,/cache\.put\(request,response\.clone\(\)\)/);
  assert.match(serviceWorker,/request\.mode==='navigate'/);
  assert.match(serviceWorker,/path\.endsWith\('\/index\.html'\)/);
  assert.match(serviceWorker,/keys\.filter\(key=>key\.startsWith\('bss-'\)&&key!==CACHE_NAME\).*caches\.delete/s);
  assert.match(serviceWorker,/self\.skipWaiting\(\)/);
  assert.match(serviceWorker,/self\.clients\.claim\(\)/);
  assert.match(source,/serviceWorker\.register\('\.\/sw\.js',\{updateViaCache:'none'\}\)/);
  assert.match(cloudflareHeaders,/\/sw\.js[\s\S]*Cache-Control: no-store, no-cache, must-revalidate, max-age=0/);
  assert.match(cloudflareHeaders,/\/index\.html[\s\S]*Cache-Control: no-store, no-cache, must-revalidate, max-age=0/);
  assert.match(cloudflareHeaders,/\n\/[\r\n]+\s+Cache-Control: no-store, no-cache, must-revalidate, max-age=0/);
});

test('Service Worker izvršava fresh precache, briše legacy cache i koristi mrežu za navigaciju',async()=>{
  const listeners={},deleted=[],precacheRequests=[],matched=[],updated=[];
  let skipped=false,claimed=false,networkRequest=null;
  class MockRequest{
    constructor(input,init={}){
      const source=typeof input==='string'?{}:input;
      this.url=typeof input==='string'?input:input.url;
      this.method=init.method||source.method||'GET';
      this.mode=init.mode||source.mode||'same-origin';
      this.cache=init.cache||source.cache||'default';
    }
  }
  const context={
    URL,
    Request:MockRequest,
    self:{
      addEventListener:(type,handler)=>{listeners[type]=handler;},
      skipWaiting:async()=>{skipped=true;},
      clients:{claim:async()=>{claimed=true;}},
      location:{origin:'https://mvp-bss.pages.dev'}
    },
    caches:{
      open:async()=>({
        addAll:async requests=>{precacheRequests.push(...requests);},
        put:async(request,response)=>{updated.push([request.url,response.source]);}
      }),
      keys:async()=>['bss-refactor-v1-r6','bss-brand-book-v1','bss-backend-mvp-v1-r1','another-app-cache'],
      delete:async key=>{deleted.push(key);return true;},
      match:async request=>{matched.push(typeof request==='string'?request:request.url);return {source:'offline'};}
    },
    fetch:async request=>{
      networkRequest=request;
      return {source:'network',ok:true,type:'basic',clone(){return this;}};
    }
  };
  vm.runInNewContext(serviceWorker,vm.createContext(context));

  let installPromise;
  listeners.install({waitUntil:promise=>{installPromise=promise;}});
  await installPromise;
  assert.equal(skipped,true);
  assert.ok(precacheRequests.length>30);
  assert.ok(precacheRequests.every(request=>request.cache==='reload'));
  assert.ok(precacheRequests.some(request=>request.url==='./src/views/month-picker.js'));

  let activatePromise;
  listeners.activate({waitUntil:promise=>{activatePromise=promise;}});
  await activatePromise;
  assert.deepEqual(deleted.sort(),['bss-backend-mvp-v1-r1','bss-brand-book-v1','bss-refactor-v1-r6']);
  assert.equal(claimed,true);

  let navigationResponse;
  listeners.fetch({
    request:new MockRequest('https://mvp-bss.pages.dev/',{mode:'navigate'}),
    respondWith:promise=>{navigationResponse=promise;}
  });
  assert.equal((await navigationResponse).source,'network');
  assert.equal(networkRequest.cache,'no-store');
  assert.deepEqual(matched,[]);

  let assetResponse;
  listeners.fetch({
    request:new MockRequest('https://mvp-bss.pages.dev/app.js'),
    respondWith:promise=>{assetResponse=promise;}
  });
  assert.equal((await assetResponse).source,'network');
  assert.equal(networkRequest.cache,'no-cache');
  assert.deepEqual(updated,[['https://mvp-bss.pages.dev/app.js','network']]);
});

test('R6 uklanja inline skripte i zaključava temu prije prikaza stranice',()=>{
  for(const documentSource of [html,designGuideHtml,brandBookHtml]){
    assert.doesNotMatch(documentSource,/<script(?![^>]*\bsrc=)[^>]*>/i);
    assert.match(documentSource,/theme-bootstrap\.js/);
  }
  assert.match(themeBootstrap,/bss-theme-v1/);
  assert.match(themeBootstrap,/prefers-color-scheme: dark/);
  assert.doesNotMatch(themeBootstrap,/innerHTML|document\.write|eval\s*\(/);
});

test('R6 quality gate pokriva lint, deterministički build, Chromium E2E i axe',()=>{
  for(const script of ['build','lint','test:e2e','ci'])assert.equal(typeof packageConfig.scripts[script],'string');
  assert.match(eslintConfig,/no-eval/);
  assert.match(eslintConfig,/no-new-func/);
  assert.match(buildScript,/build-manifest\.json/);
  assert.match(buildScript,/createHash\('sha256'\)/);
  assert.match(playwrightConfig,/desktop-chromium/);
  assert.match(playwrightConfig,/mobile-chromium/);
  assert.match(e2eSource,/AxeBuilder/);
  assert.match(e2eSource,/Moj godišnji/);
  assert.match(e2eSource,/department-capacity-table/);
  assert.match(qualityWorkflow,/BSS_E2E_FULLSTACK: "false"/);
  assert.match(qualityWorkflow,/BSS_E2E_FULLSTACK: "true"/);
  for(const command of ['npm run lint','npm test','npm run build','playwright install --with-deps chromium','npm run test:e2e']){
    assert.match(qualityWorkflow,new RegExp(command.replace(/[.*+?^$()|[\]\\]/g,'\\$&')));
  }
});

test('R6 zaključava Cloudflare Pages izlaz bez automatske produkcijske objave',()=>{
  assert.equal(fs.existsSync('netlify.toml'),false);
  assert.match(cloudflareConfig,/name = "mvp-bss"/);
  assert.match(cloudflareConfig,/pages_build_output_dir = "\.\/dist"/);
  assert.match(cloudflareHeaders,/Content-Security-Policy:/);
  assert.match(cloudflareHeaders,/script-src 'self'/);
  assert.match(cloudflareHeaders,/X-Content-Type-Options: nosniff/);
  assert.match(cloudflareDeployment,/Produkcijska grana \| `main`/);
  assert.match(cloudflareDeployment,/ne mijenja bez odobrenja Product Ownera/);
  assert.doesNotMatch(qualityWorkflow,/wrangler\s+(?:pages\s+)?deploy|cloudflare\/pages-action/i);
});

test('domenski ugovor zaključava četiri uloge i hrvatske oznake statusa',()=>{
  const {evaluate}=boot('admin');
  const roles=evaluate('BSS_CORE.contracts.roles');
  assert.deepEqual({...roles},{ADMIN:'admin',MANAGER:'manager',WORKER:'worker',ACCOUNTANT:'accountant'});
  assert.deepEqual([...evaluate('BSS_CORE.contracts.requestStatus.labels')],['Na čekanju','Odobreno','Odbijeno','Poništeno']);
  assert.deepEqual([...evaluate('REQUEST_STATUSES')],[...evaluate('BSS_CORE.contracts.requestStatus.labels')]);
  assert.equal(evaluate('BSS_CORE.contracts.terminalEventStatus.RECONCILIATION_REQUIRED'),'Potrebna provjera');
});

test('izdvojena vremenska domena čuva noćne smjene, pauzu i aktivni demo zapis',()=>{
  const {evaluate}=boot('admin');
  assert.equal(evaluate("BSS_CORE.time.plannedShiftMinutes({start:'22:00',end:'06:00',breakMinutes:30})"),450);
  assert.equal(evaluate("BSS_CORE.time.recordMinutes({date:'2026-07-09',start:'22:00',end:'06:00',breakMinutes:30})"),450);
  assert.equal(evaluate("BSS_CORE.time.recordMinutes({start:'02:30',end:'02:30',workedMinutes:60})"),60);
  assert.equal(evaluate("BSS_CORE.time.recordMinutes({date:'2026-07-10',start:'08:00',end:'',breakMinutes:0},{includeActive:true,today:'2026-07-10',now:'10:00'})"),120);
  assert.equal(evaluate("BSS_CORE.time.formatMinutes(450)"),'7:30 h');
});

test('izdvojena vremenska domena računa radne dane i preklapanja bez stanja UI-ja',()=>{
  const {evaluate}=boot('admin');
  assert.equal(evaluate("BSS_CORE.time.businessDays('2026-04-03','2026-04-07',new Set(['2026-04-06']))"),2);
  assert.equal(evaluate("BSS_CORE.time.intervalsOverlap('2026-08-17','2026-08-21','2026-08-21','2026-08-25')"),true);
  assert.equal(evaluate("BSS_CORE.time.intervalsOverlap('2026-08-17','2026-08-20','2026-08-21','2026-08-25')"),false);
});

test('izdvojene access politike provode admin, voditelj, radnik i knjigovođa granice',()=>{
  const {evaluate}=boot('admin');
  const expression=role=>`BSS_CORE.access.visibleWorkers('${role}',state.workers,ROLE_CONFIG['${role}']).map(worker=>worker.id)`;
  assert.deepEqual([...evaluate(expression('admin'))],[1,2,3,4,5,6,7]);
  assert.deepEqual([...evaluate(expression('manager'))],[1,2,7]);
  assert.deepEqual([...evaluate(expression('worker'))],[1]);
  assert.deepEqual([...evaluate(expression('accountant'))],[]);
  assert.equal(evaluate("BSS_CORE.access.canViewScopedEntity('accountant',7,state.workers,ROLE_CONFIG.accountant)"),true);
  assert.equal(evaluate("BSS_CORE.access.canViewScopedEntity('manager',3,state.workers,ROLE_CONFIG.manager)"),false);
  assert.equal(evaluate("BSS_CORE.access.canApprove('worker')"),false);
  assert.equal(evaluate("BSS_CORE.access.canApprove('manager')"),true);
});

test('runtime adapter sprema tekst i JSON bez izravne ovisnosti o localStorageu',()=>{
  const {evaluate}=boot('admin');
  const result=evaluate(`(()=>{
    const memory=BSS_CORE.runtime.createMemoryStorage();
    const runtime=BSS_CORE.runtime.create({storage:memory,now:()=>new Date('2026-07-12T08:00:00Z')});
    runtime.storage.set('tekst','BSS');
    runtime.storage.setJson('json',{version:1,value:7});
    return [runtime.storage.get('tekst'),runtime.storage.getJson('json').value];
  })()`);
  assert.deepEqual([...result],['BSS',7]);
});

test('runtime adapter prelazi na memoriju kada preglednik odbije pohranu',()=>{
  const {evaluate}=boot('admin');
  const result=evaluate(`(()=>{
    const blocked={
      getItem(){throw new Error('blocked');},
      setItem(){throw new Error('blocked');},
      removeItem(){throw new Error('blocked');}
    };
    const runtime=BSS_CORE.runtime.create({storage:blocked});
    runtime.storage.set('session','aktivna');
    const saved=runtime.storage.get('session');
    runtime.storage.remove('session');
    return [saved,runtime.storage.get('session')];
  })()`);
  assert.deepEqual([...result],['aktivna',null]);
});

test('state adapter prihvaća samo očekivanu verziju i klonira fallback',()=>{
  const {evaluate}=boot('admin');
  const result=evaluate(`(()=>{
    const memory=BSS_CORE.runtime.createMemoryStorage({'state':'{"version":7,"value":"staro"}'});
    const runtime=BSS_CORE.runtime.create({storage:memory});
    const fallback={version:8,nested:{value:'novo'}};
    const first=runtime.state.load('state',{version:8,fallback});
    first.nested.value='promijenjeno';
    const second=runtime.state.load('state',{version:8,fallback});
    runtime.state.save('state',{version:8,nested:{value:'spremljeno'}});
    const stored=runtime.state.load('state',{version:8,fallback});
    return [second.nested.value,stored.nested.value];
  })()`);
  assert.deepEqual([...result],['novo','spremljeno']);
});

test('zamjenjivi sat i monotoni ID generator daju determinističan rezultat',()=>{
  const {evaluate}=boot('admin');
  const result=evaluate(`(()=>{
    const fixed=new Date('2026-07-12T08:00:00.000Z');
    const runtime=BSS_CORE.runtime.create({storage:BSS_CORE.runtime.createMemoryStorage(),now:()=>fixed});
    return [runtime.clock.nowMs(),runtime.clock.futureDate(2).getTime(),runtime.ids.next(),runtime.ids.next(),runtime.ids.next()];
  })()`);
  assert.equal(result[1]-result[0],7200000);
  assert.deepEqual([...result.slice(2)],[result[0],result[0]+1,result[0]+2]);
});

test('aplikacija koristi runtime granicu za pohranu, sat i nove ID-eve',()=>{
  assert.doesNotMatch(source,/\blocalStorage\b/);
  assert.doesNotMatch(source,/Date\.now\s*\(/);
  assert.match(source,/function loadState\(\)\{ return createApiState\(\); \}/);
  assert.doesNotMatch(source,/BSS_RUNTIME\.state\.load/);
  assert.match(source,/BSS_RUNTIME\.clock\.nowLabel/);
  assert.match(source,/BSS_RUNTIME\.ids\.next/);
  assert.doesNotMatch(html,/localStorage\.getItem/);
});

test('attendance use-case računa isti sažetak i čisto primjenjuje korekciju',()=>{
  const {evaluate}=boot('admin');
  const summary=evaluate(`BSS_CORE.useCases.attendance.summarize([
    {workerId:1,date:'2026-07-10',start:'08:00',end:'16:00',breakMinutes:30,status:'Uredno'},
    {workerId:1,date:'2026-07-10',start:'08:10',end:'',breakMinutes:0,status:'Kašnjenje'}
  ],{today:'2026-07-10',recordMinutes:r=>BSS_CORE.time.recordMinutes(r),plannedShiftMinutes:()=>450})`);
  assert.equal(summary.records,2);
  assert.equal(summary.completed,1);
  assert.equal(summary.active,1);
  assert.equal(summary.late,1);
  assert.equal(summary.workedMinutes,450);
  assert.equal(summary.balanceMinutes,0);
  const applied=evaluate(`BSS_CORE.useCases.attendance.applyApprovedCorrection({
    correction:{date:'2026-07-09',newStart:'08:00',newEnd:'16:00'},record:null,workerId:7,shiftBreakMinutes:30,id:99
  })`);
  assert.equal(applied.created,true);
  assert.deepEqual({...applied.record},{id:99,workerId:7,date:'2026-07-09',start:'08:00',end:'16:00',breakMinutes:30,status:'Ispravljeno'});
});

test('leave use-case vraća stabilne kodove za granice novog zahtjeva',()=>{
  const {evaluate}=boot('admin');
  const codes=evaluate(`(()=>{
    const useCase=BSS_CORE.useCases.leave;
    const base={workerId:1,type:'Godišnji odmor',start:'2026-08-17',end:'2026-08-21',today:'2026-07-10',year:'2026',requests:[],availableDays:5,businessDays:()=>5,intervalsOverlap:BSS_CORE.time.intervalsOverlap};
    return [
      useCase.validateSubmission({...base,end:'2026-08-16'}).code,
      useCase.validateSubmission({...base,start:'2026-07-10'}).code,
      useCase.validateSubmission({...base,start:'2027-01-01',end:'2027-01-02'}).code,
      useCase.validateSubmission({...base,businessDays:()=>0}).code,
      useCase.validateSubmission({...base,availableDays:4}).code,
      useCase.validateSubmission({...base,requests:[{workerId:1,start:'2026-08-20',end:'2026-08-22',status:'Odobreno'}]}).code
    ];
  })()`);
  assert.deepEqual([...codes],['INVALID_RANGE','NOT_FUTURE','OUTSIDE_YEAR','NO_WORKING_DAYS','INSUFFICIENT_BALANCE','OVERLAP']);
});

test('leave use-case provodi nepromjenjive prijelaze odluke i poništavanja',()=>{
  const {evaluate}=boot('admin');
  const result=evaluate(`(()=>{
    const useCase=BSS_CORE.useCases.leave;
    const original=useCase.createRequest({id:1,workerId:7,type:'Godišnji odmor',start:'2026-08-17',end:'2026-08-21',note:'',submittedAt:'sada'});
    const missing=useCase.decide(original,{status:'Odbijeno',note:'',actor:'Voditelj',decidedAt:'kasnije'});
    const approved=useCase.decide(original,{status:'Odobreno',note:'',actor:'Voditelj',decidedAt:'kasnije'});
    const cancelled=useCase.cancel(original,{workerId:7,decidedAt:'kasnije'});
    return [original.status,missing.code,approved.request.status,approved.request.decisionNote,cancelled.request.status];
  })()`);
  assert.deepEqual([...result],['Na čekanju','REJECTION_NOTE_REQUIRED','Odobreno','Odobreno bez dodatne napomene.','Poništeno']);
});

test('correction use-case validira zahtjev i odobrenjem mijenja jedan zapis',()=>{
  const {evaluate}=boot('admin');
  const result=evaluate(`(()=>{
    const useCase=BSS_CORE.useCases.corrections;
    const base={workerId:1,date:'2026-07-09',newStart:'08:00',newEnd:'16:00',reason:'Ispravak',today:'2026-07-10',records:[],corrections:[],timeToMinutes:BSS_CORE.time.timeToMinutes};
    const equal=useCase.validateSubmission({...base,newEnd:'08:00'}).code;
    const long=useCase.validateSubmission({...base,newEnd:'01:00'}).code;
    const valid=useCase.validateSubmission(base);
    const request=useCase.createRequest({id:2,...base,oldStart:valid.oldStart,oldEnd:valid.oldEnd});
    const decision=useCase.decide(request,{status:'Odobreno',record:null,workerId:1,shiftBreakMinutes:30,id:3});
    return [equal,long,request.status,decision.correction.status,decision.created,decision.record.status];
  })()`);
  assert.deepEqual([...result],['EQUAL_TIMES','TOO_LONG','Na čekanju','Odobreno',true,'Ispravljeno']);
});

test('UI funkcije delegiraju poslovne odluke izdvojenim R3 use-caseovima',()=>{
  assert.match(source,/BSS_USE_CASES\.attendance\.summarize/);
  assert.match(source,/BSS_USE_CASES\.leave\.validateSubmission/);
  assert.match(source,/BSS_USE_CASES\.leave\.decide/);
  assert.match(source,/BSS_USE_CASES\.corrections\.validateSubmission/);
  assert.match(source,/BSS_USE_CASES\.corrections\.decide/);
});

test('R4 source i renderirani DOM nemaju inline JavaScript handlere',()=>{
  assert.doesNotMatch(source,/\son(?:click|change|input|keydown|submit)\s*=/i);
  for(const role of ['admin','manager','worker','accountant']){
    const {document}=boot(role);
    assert.equal(document.querySelectorAll('[onclick],[onchange],[oninput],[onkeydown],[onsubmit]').length,0);
    assert.ok(document.querySelectorAll('[data-bss-action]').length>5);
  }
});

test('screen registry zaključava sve BSS ekrane i sigurno vraća početni prikaz',()=>{
  const {evaluate}=boot('admin');
  const screens=evaluate('BSS_CORE.views.registry.screens');
  assert.deepEqual(Object.keys(screens).sort(),[
    'attendance','audit','corrections','documents','flow','home','mytime','onboarding','reports','requests','roles','settings',
    'sharedLeave','shifts','terminal','terminalDemo','vacations','worker','workerImports','workers'
  ]);
  assert.equal(evaluate("BSS_CORE.views.registry.has('reports')"),true);
  assert.equal(evaluate("BSS_CORE.views.registry.has('__proto__')"),false);
  assert.match(evaluate("BSS_CORE.views.registry.render('nepoznato',globalThis)"),/Početna/);
});

test('event registry parsira samo dopuštene akcije bez evala',()=>{
  const {evaluate}=boot('admin');
  const parsed=evaluate(`(()=>{
    const element={value:'manager'};
    const first=BSS_CORE.views.events.parse("navigate('reports')",element);
    const second=BSS_CORE.views.events.parse('switchRole(this.value)',element);
    return [first.name,first.args[0],second.name,second.args[0]];
  })()`);
  assert.deepEqual([...parsed],['navigate','reports','switchRole','manager']);
  assert.equal(evaluate("BSS_CORE.views.events.parse(\"constructor.constructor('return 1')()\",{})"),null);
  assert.equal(evaluate("BSS_CORE.views.events.parse(\"unknownAction()\",{})"),null);
  assert.doesNotMatch(fs.readFileSync('src/views/events.js','utf8'),/\beval\s*\(|new Function|Function\s*\(/);
});

test('mjesečni period registrira odabir mjeseca i potvrdu prijelaza',()=>{
  const {window}=boot('admin');
  const events=window.BSSCore.views.events;
  assert.equal(events.parse('loadAttendancePeriod(this.value)',{value:'2026-11'}).args[0],'2026-11');
  assert.equal(events.parse("openPeriodTransition('review')").args[0],'review');
  assert.equal(events.parse("submitPeriodTransition('close')").args[0],'close');
});

test('mjesečni period ignorira zakašnjeli odgovor i ne potvrđuje drugi mjesec iz otvorenog dijaloga',async()=>{
  const {window}=new JSDOM('<div id="modal"></div>');
  const {document}=window;
  const reads=new Map(),writes=[],notices=[];
  const BSS_API={
    getWithMeta:path=>new Promise(resolve=>reads.set(path,resolve)),
    post:async(path,body,headers)=>{writes.push({path,body,headers});return{revision:'4',status:'review'};}
  };
  const context=vm.createContext({
    BSS_API,currentRole:'admin',render:()=>{},toast:message=>notices.push(message),
    $:selector=>document.querySelector(selector),escapeHtml:String,monthDisplay:String,
    showModal:modal=>modal.classList.add('open'),closeModal:()=>document.querySelector('#modal').classList.remove('open')
  });
  vm.runInContext(fs.readFileSync('src/adapters/api-attendance-lifecycle.js','utf8'),context);
  const lifecycle=context.BSSAttendanceLifecycle;
  lifecycle.configure({
    baseViewReports:lifecycleHtml=>lifecycleHtml,revisionHeaders:revision=>({'If-Match':revision}),
    mutateApi:action=>action(),apiMessage:error=>error.message
  });
  const respond=(month,revision)=>reads.get(`/attendance-periods/2026/${month}`)({data:{revision,status:'open'}});
  const october=lifecycle.load('2026-10');
  const november=lifecycle.load('2026-11');
  respond(11,'2');
  await november;
  respond(10,'1');
  await october;
  assert.match(lifecycle.viewReports(),/value="2026-11"/);

  const december=lifecycle.load('2026-12');
  lifecycle.openTransition('review');
  assert.match(document.querySelector('#modal').textContent,/2026-11/);
  document.querySelector('#periodTransitionReason').value='Provjera mjeseca';
  respond(12,'3');
  await december;
  await lifecycle.submitTransition('review');
  assert.equal(writes.length,0);
  assert.match(notices.at(-1),/ponovno/i);

  lifecycle.openTransition('review');
  document.querySelector('#periodTransitionReason').value='Provjera stare revizije';
  const refreshedDecember=lifecycle.load('2026-12');
  respond(12,'4');
  await refreshedDecember;
  await lifecycle.submitTransition('review');
  assert.equal(writes.length,0);

  lifecycle.openTransition('review');
  document.querySelector('#periodTransitionReason').value='Provjera prosinca';
  await lifecycle.submitTransition('review');
  assert.equal(writes.length,1);
  assert.equal(writes[0].path,'/attendance-periods/2026/12/review');
  assert.equal(writes[0].headers['If-Match'],'4');
});

test('delegirani click i change zadržavaju navigaciju i promjenu uloge',()=>{
  const {window,document,evaluate}=boot('admin');
  document.querySelector('[data-bss-action="navigate(\'reports\')"]').click();
  assert.equal(evaluate('screen'),'reports');
  document.querySelector('.role-badge').click();
  const select=document.querySelector('.role-panel select');
  select.value='manager';
  select.dispatchEvent(new window.Event('change',{bubbles:true}));
  assert.equal(evaluate('currentRole'),'manager');
});

test('delegirana tipka Enter aktivira red, a backdrop samo vlastitu pozadinu',()=>{
  const {window,document,evaluate}=boot('manager');
  const workerRow=document.createElement('div');
  workerRow.setAttribute('role','button');
  workerRow.setAttribute('tabindex','0');
  workerRow.setAttribute('data-bss-action',"navigate('workers')");
  document.querySelector('#content').append(workerRow);
  workerRow.dispatchEvent(new window.KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));
  assert.equal(evaluate('screen'),'workers');
  window.openDrawer();
  const drawer=document.querySelector('#drawer');
  drawer.querySelector('.drawer-panel').dispatchEvent(new window.MouseEvent('click',{bubbles:true}));
  assert.ok(drawer.classList.contains('open'));
  drawer.dispatchEvent(new window.MouseEvent('click',{bubbles:true}));
  assert.equal(drawer.classList.contains('open'),false);
});

test('svaka renderirana akcija svakog dopuštenog ekrana pripada R4 registryju',()=>{
  for(const role of ['admin','manager','worker','accountant']){
    const app=boot(role);
    const screens=[...app.evaluate('allowedScreens()')];
    for(const target of screens){
      app.window.navigate(target);
      const invalid=app.evaluate(`[...document.querySelectorAll('[data-bss-action],[data-bss-change]')]
        .filter(element=>!BSS_CORE.views.events.parse(element.dataset.bssAction||element.dataset.bssChange,element))
        .map(element=>element.dataset.bssAction||element.dataset.bssChange)`);
      assert.deepEqual([...invalid],[],`${role}/${target}: nevaljane akcije`);
    }
  }
});

test('završni frontend handoff pokriva sve ekrane, uloge i granice MVP-a',()=>{
  const expectedScreens=[
    'attendance','audit','corrections','flow','home','mytime','reports','requests','roles','settings',
    'sharedLeave','shifts','terminal','terminalDemo','vacations','worker','workers'
  ];
  assert.deepEqual(frontendHandoff.screens.map(item=>item.id).sort(),expectedScreens);
  assert.deepEqual(Object.keys(frontendHandoff.roles).sort(),['accountant','admin','manager','worker']);
  assert.equal(frontendHandoff.status,'FRONTEND_FROZEN_BACKEND_CONTRACT_APPROVED');
  assert.equal(frontendHandoff.release.tag,'frontend-v1.0.0');
  assert.equal(frontendHandoff.baseline.commit,'91323c7cdbbbbf7b965c4926c94a11af6d31bf62');
  assert.deepEqual(frontendHandoff.approvedExportFormats,['csv','xlsx']);
  assert.deepEqual(frontendHandoff.proposedExportFormatsRequiringScopeApproval,['pdf_pdfa_2u']);
  assert.ok(frontendHandoff.excludedCapabilities.includes('payroll_calculation'));
  assert.ok(frontendHandoff.excludedCapabilities.includes('gps_tracking'));
  assert.equal(frontendHandoff.screens.find(item=>item.id==='terminalDemo').mode,'demo_only');
  assert.equal(frontendHandoff.screens.find(item=>item.id==='flow').mode,'demo_only');
  assert.equal(frontendHandoff.screens.find(item=>item.id==='sharedLeave').mode,'frontend_demo_only');
});

test('pregled, reporting profil i implementirani API v1.3 zaključavaju tablični smjer',()=>{
  assert.match(frontendFinalReview,/Preglednost ispred kompleksnosti/);
  assert.match(frontendFinalReview,/najviše četiri klikabilna KPI-ja/i);
  assert.match(frontendFinalReview,/tjedni i dekorativni grafovi uklonjeni/i);
  assert.match(frontendFinalReview,/cjelogodišnji admin\/voditelj pogled/i);
  assert.match(backendHandoff,/Faza B implementirana/);
  assert.match(backendHandoff,/server je jedini autoritet/i);
  assert.match(reportingProfile,/pravi Office Open XML `\.xlsx`/);
  assert.match(reportingProfile,/PDF\/A-2u/);
  assert.match(reportingProfile,/ne računa plaću, poreze ni doprinose/i);
  for(const path of [
    '/auth/login:','/workers:','/attendance:','/leave-requests:','/correction-requests:',
    '/report-exports:','/audit-events:','/terminals:','/terminal/v1/events/batch:'
  ]) assert.match(apiContractDraft,new RegExp(path.replaceAll('/','\\/')));
  assert.match(apiContractDraft,/enum: \[csv, xlsx, pdf\]/);
  assert.match(apiContractDraft,/PDF is approved as a professional business export in v1\.1/);
  assert.doesNotMatch(apiContractDraft,/payroll-calculation|gps-tracking|door-access-control/i);
});

test('Frontend Freeze v1.0 ostaje baza, a Backend MVP ugovor je verzioniran na v1.10',()=>{
  const baseline='91323c7cdbbbbf7b965c4926c94a11af6d31bf62';
  for(const document of [frontendRelease,frontendFinalReview,backendHandoff,reportingProfile,designSystemDoc,screenMap,apiContractDraft]){
    assert.match(document,new RegExp(baseline));
  }
  assert.match(frontendRelease,/FRONTEND FROZEN/);
  assert.match(frontendRelease,/frontend-v1\.0\.0/);
  assert.match(frontendRelease,/BACKEND OPENAPI v1 ODOBREN/);
  assert.match(frontendRelease,/nema stvarnog login\/session sustava, API-ja, baze podataka/i);
  assert.match(frontendRelease,/40 putanja i 51 operacija/);
  assert.match(screenMap,/Broj registriranih ekrana \| 18/);
  for(const id of frontendHandoff.screens.map(item=>item.id)){
    assert.ok(screenMap.includes(`\`${id}\``),`Screen Map ne sadrži ${id}`);
  }
  const pathsSection=apiContractDraft.match(/^paths:\r?\n([\s\S]*?)^components:/m)?.[1]||'';
  assert.equal((pathsSection.match(/^ {2}\/[^\n]+:/gm)||[]).length,73);
  assert.equal((apiContractDraft.match(/^ {6}operationId:/gm)||[]).length,87);
  assert.match(apiContractDraft,/version: 1\.10\.0/);
  assert.match(apiContractDraft,/x-bss-status: MVP_IMPLEMENTED/);
  assert.match(apiContractDraft,/x-bss-frontend-release: frontend-v1\.0\.0/);
  assert.match(frontendReleaseWorkflow,/branches: \[main\]/);
  assert.match(frontendReleaseWorkflow,/npm run check/);
  assert.match(frontendReleaseWorkflow,/npm run test:e2e -- --reporter=line/);
  assert.match(frontendReleaseWorkflow,/gh release create frontend-v1\.0\.0/);
  assert.match(frontendReleaseWorkflow,/--target "\$GITHUB_SHA"/);
  assert.match(frontendReleaseWorkflow,/--notes-file BSS_FRONTEND_RELEASE_V1\.md/);
});

test('MVP Scope v1.1 zajednički godišnji ostaje privatno minimiziran i koristi stvarni API',()=>{
  assert.match(sharedLeaveCalendarScope,/frontend i backend implementirani/i);
  assert.match(sharedLeaveCalendarScope,/GET \/api\/v1\/approved-leave-calendar/);
  assert.match(apiContractDraft,/\/approved-leave-calendar:/);
  assert.match(apiContractDraft,/ApprovedLeaveCalendar/);
  assert.match(sharedLeaveCalendarScope,/`team`[\s\S]*`department`[\s\S]*`organization`/);
  assert.match(sharedLeaveCalendarScope,/ime zaposlenika/);
  assert.match(sharedLeaveCalendarScope,/početak i završetak odobrenog godišnjeg/);
  assert.match(sharedLeaveCalendarScope,/bolovanje/);
  assert.match(sharedLeaveCalendarScope,/pending\/odbijene\/poništene zahtjeve/);
  assert.match(fs.readFileSync('src/adapters/api-state.js','utf8'),/approved-leave-calendar/);
  assert.doesNotMatch(apiContractDraft,/sick_leave|medical_reason|diagnosis/i);
});

function terminalReconciliationHarness(role='admin',post=async(_path,body)=>({attendanceEventId:'30000000-0000-4000-8000-000000000003',resolution:body.resolution})){
  const dom=new JSDOM('<div id="modal"></div>');
  const rawId='30000000-0000-4000-8000-000000000003';
  const item={syncEventId:'10000000-0000-4000-8000-000000000001',eventId:'20000000-0000-4000-8000-000000000002',attendanceEventId:rawId,statusCode:'reconciliation_required',status:'Za usklađenje',label:'Radnik <script>',type:'Prijava',occurredAt:'2026-10-03T08:00:00Z',reconciliation:null,reconciliationLoaded:true};
  const context=vm.createContext({document:dom.window.document,Element:dom.window.Element,BSS_API_ACTIVE:true,logged:true,screen:'terminal',currentRole:role,state:{terminal:{recentEvents:[item]},company:{timezone:'Europe/Zagreb'}},BSS_API:{post},$:selector=>dom.window.document.querySelector(selector),escapeHtml:value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char])),showModal:modal=>modal.classList.add('open'),closeModal:()=>dom.window.document.querySelector('#modal').classList.remove('open'),toast:message=>{context.message=message;}});
  vm.runInContext(fs.readFileSync('src/adapters/api-terminal-reconciliation.js','utf8'),context);
  const module=context.BSSTerminalReconciliation;
  module.configure({refresh:async()=>true});
  Object.assign(context,{openTerminalEvent:module.open,submitTerminalReconciliation:module.submit,reloadTerminalEvents:module.reload});
  vm.runInContext(fs.readFileSync('src/views/events.js','utf8'),context);
  const fill=(resolution='accepted',reason='Provjera dokaza')=>{
    dom.window.document.querySelector('#terminalResolution').value=resolution;
    dom.window.document.querySelector('#terminalResolutionReason').value=reason;
    dom.window.document.querySelector('#terminalResolutionConfirm').checked=true;
  };
  return{context,module,item,fill,document:dom.window.document};
}

test('terminal reconciliation uses raw receipt ID, trims reason and prevents concurrent submission',async()=>{
  let release,calls=0,path,payload;
  const h=terminalReconciliationHarness('admin',async(value,body)=>{calls++;path=value;payload=body;return new Promise(resolve=>{release=()=>resolve({attendanceEventId:h.item.attendanceEventId,resolution:body.resolution});});});
  await h.module.open(h.item.syncEventId);h.fill('rejected','  Provjeren dokaz  ');
  assert.equal(h.document.querySelector('script'),null);
  const first=h.module.submit();await h.module.submit();
  assert.equal(calls,1);assert.equal(path,`/attendance-events/${h.item.attendanceEventId}/reconciliation`);
  assert.equal(payload.reason,'Provjeren dokaz');assert.equal(payload.resolution,'rejected');
  assert.equal(h.document.querySelector('#terminalResolution').disabled,true);
  release();await first;
  assert.match(h.context.message,/Odbijeno/);
});

test('terminal reconciliation rejects invalid reason, missing confirmation, missing raw ID and old read contract',async()=>{
  let calls=0;const h=terminalReconciliationHarness('admin',async()=>{calls++;});
  await h.module.open(h.item.syncEventId);h.fill('accepted',' x ');await h.module.submit();assert.equal(calls,0);
  h.fill();h.document.querySelector('#terminalResolutionConfirm').checked=false;await h.module.submit();assert.equal(calls,0);
  h.item.attendanceEventId=null;await h.module.open(h.item.syncEventId);assert.equal(h.document.querySelector('#terminalResolution'),null);
  h.item.attendanceEventId='30000000-0000-4000-8000-000000000003';h.item.reconciliationLoaded=false;
  await h.module.open(h.item.syncEventId);assert.equal(h.document.querySelector('#terminalResolution'),null);
});

test('terminal reconciliation read-back recognizes a committed timeout without retrying',async()=>{
  let calls=0;const h=terminalReconciliationHarness('admin',async()=>{calls++;h.item.reconciliation={resolution:'accepted',createdAt:'2026-10-03T10:00:00Z',attendanceDayId:'day'};throw new Error('timeout');});
  await h.module.open(h.item.syncEventId);h.fill();await h.module.submit();
  assert.equal(calls,1);assert.match(h.context.message,/Spremljena odluka: Prihvaćeno/);
  await h.module.open(h.item.syncEventId);
  assert.equal(h.document.querySelector('#terminalResolution'),null);
  assert.match(h.document.querySelector('#modal').textContent,/Za usklađenje/);
  assert.match(h.document.querySelector('#modal').textContent,/Zaključena odluka: Prihvaćeno/);
});

test('terminal reconciliation preserves unknown outcome and never retries automatically',async()=>{
  let calls=0;const h=terminalReconciliationHarness('admin',async()=>{calls++;throw new Error('network');});
  await h.module.open(h.item.syncEventId);h.fill();h.module.configure({refresh:async()=>false});
  await h.module.submit();await h.module.submit();
  assert.equal(calls,1);assert.match(h.context.message,/Ishod zahtjeva nije poznat/);
});

test('terminal reconciliation respects role, refreshed competing decision and event action registration',async()=>{
  for(const role of ['manager','worker','accountant']){
    let calls=0;const h=terminalReconciliationHarness(role,async()=>{calls++;});
    await h.module.open(h.item.syncEventId);await h.module.submit();
    assert.equal(h.document.querySelector('#terminalResolution'),null);assert.equal(calls,0);
  }
  const h=terminalReconciliationHarness();h.module.configure({refresh:async()=>{h.item.reconciliation={resolution:'rejected',createdAt:'2026-10-03T10:00:00Z',attendanceDayId:null};return true;}});
  await h.module.open(h.item.syncEventId);assert.equal(h.document.querySelector('#terminalResolution'),null);
  assert.ok(h.context.BSSCore.views.events.parse(`openTerminalEvent('${h.item.syncEventId}')`));
  assert.ok(h.context.BSSCore.views.events.parse('submitTerminalReconciliation()'));
});


function terminalRotationHarness(role='admin',request=null){
  const dom=new JSDOM('<div id="modal"></div>');
  const terminal={apiId:'10000000-0000-4000-8000-000000000001',revision:'7',statusCode:'offline',name:'Testni terminal',location:'Ulaz'};
  const result=()=>({terminal:{id:terminal.apiId,revision:'8',status:'offline'},deviceCredential:'synthetic-one-time-test-value',acknowledgementKey:{id:'20000000-0000-4000-8000-000000000002',version:2,derivation:'BSS-TERMINAL-ACK-KEY-V1'}});
  const copied=[],calls=[];
  const context=vm.createContext({document:dom.window.document,Element:dom.window.Element,BSS_API_ACTIVE:true,logged:true,currentRole:role,screen:'terminal',state:{terminal},navigator:{clipboard:{writeText:async value=>copied.push(value)}},BSS_API:{request:async(...args)=>{calls.push(args);return request?request(...args):result();}},$:selector=>dom.window.document.querySelector(selector),escapeHtml:value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char])),showModal:modal=>{context.BSSTerminalCredential.clear();modal.classList.add('open');},toast:message=>{context.message=message;}});
  vm.runInContext(fs.readFileSync('src/adapters/api-terminal-credential.js','utf8'),context);
  const module=context.BSSTerminalCredential;let refreshes=0;
  module.configure({refresh:async()=>{refreshes++;return true;}});
  const fill=(reason='normal_rotation')=>{dom.window.document.querySelector('#terminalRotationReason').value=reason;module.changeReason();dom.window.document.querySelector('#terminalRotationConfirm').checked=true;};
  return{context,module,terminal,result,calls,copied,fill,document:dom.window.document,refreshes:()=>refreshes};
}

test('terminal rotation sends explicit reason and If-Match once without session replay; secret remains transient',async()=>{
  for(const reason of ['normal_rotation','suspected_compromise']){
    const h=terminalRotationHarness();await h.module.open();h.fill(reason);await h.module.submit();
    assert.equal(h.calls.length,1);assert.equal(h.calls[0][0],`/terminals/${h.terminal.apiId}/credentials/rotate`);
    const options=h.calls[0][1];assert.equal(options.body.reason,reason);assert.equal(options.headers['If-Match'],'"7"');assert.equal(options.retrySession,false);
    const field=h.document.querySelector('#terminalCredential');assert.equal(field.type,'password');assert.equal(field.value,'synthetic-one-time-test-value');
    assert.equal(JSON.stringify(h.context.state).includes(field.value),false);
    assert.equal(h.document.querySelector('#modal').innerHTML.includes(field.value),false);
    h.module.reveal();assert.equal(field.type,'text');await h.module.copy();assert.deepEqual(h.copied,['synthetic-one-time-test-value']);
    h.module.clear();assert.equal(field.value,'');assert.equal(field.type,'password');await h.module.copy();assert.equal(h.copied.length,1);
    assert.equal(h.terminal.revision,'8');
  }
});

test('terminal rotation requires explicit confirmation and changing reason cancels that confirmation',async()=>{
  const h=terminalRotationHarness();await h.module.open();await h.module.submit();assert.equal(h.calls.length,0);
  h.fill();h.document.querySelector('#terminalRotationReason').value='suspected_compromise';h.module.changeReason();
  assert.equal(h.document.querySelector('#terminalRotationConfirm').checked,false);await h.module.submit();assert.equal(h.calls.length,0);
});

test('terminal rotation prevents duplicate submissions and discards a late credential after dialog dismissal',async()=>{
  let release;const h=terminalRotationHarness('admin',()=>new Promise(resolve=>{release=()=>resolve(h.result());}));
  await h.module.open();h.fill();const first=h.module.submit();await h.module.submit();assert.equal(h.calls.length,1);
  h.module.clear();release();await first;
  assert.equal(h.document.querySelector('#terminalCredential'),null);assert.match(h.module.controlsHtml(),/prikaz je zatvoren/);
});

test('terminal rotation fails closed for other roles, revoked devices and missing revisions',async()=>{
  for(const role of ['manager','worker','accountant']){
    const h=terminalRotationHarness(role);await h.module.open();await h.module.submit();assert.equal(h.module.controlsHtml(),'');assert.equal(h.calls.length,0);
  }
  const h=terminalRotationHarness();h.terminal.statusCode='revoked';await h.module.open();assert.equal(h.document.querySelector('#terminalRotationReason'),null);
  h.terminal.statusCode='offline';h.terminal.revision='0';await h.module.open();assert.equal(h.calls.length,0);assert.equal(h.module.controlsHtml(),'');
});

test('terminal rotation handles stale revision, expiry and ambiguous timeout without automatic retry or error echo',async()=>{
  for(const error of [{code:'STALE_REVISION',status:409},{status:401},{status:429},new Error('sensitive-server-value')]){
    const h=terminalRotationHarness('admin',async()=>{throw error;});await h.module.open();h.fill();await h.module.submit();await h.module.submit();
    assert.equal(h.calls.length,1);assert.equal(h.refreshes(),2);assert.equal(h.document.querySelector('#terminalCredential'),null);
    assert.equal(h.module.controlsHtml().includes('sensitive-server-value'),false);
    if(!error.status)assert.match(h.module.controlsHtml(),/Ishod rotacije nije poznat/);
    if(error.code==='STALE_REVISION')assert.match(h.module.controlsHtml(),/u međuvremenu promijenjen/);
  }
});

test('terminal rotation rejects mismatched response and registers the actual UI actions',async()=>{
  const h=terminalRotationHarness('admin',async()=>({...h.result(),terminal:{...h.result().terminal,id:'wrong-id'}}));
  await h.module.open();h.fill();await h.module.submit();assert.equal(h.document.querySelector('#terminalCredential'),null);assert.match(h.module.controlsHtml(),/Ishod rotacije nije poznat/);
  vm.runInContext(fs.readFileSync('src/views/events.js','utf8'),h.context);
  for(const action of ['openTerminalRotation','submitTerminalRotation','changeTerminalRotationReason','revealTerminalCredential','copyTerminalCredential'])assert.ok(h.context.BSSCore.views.events.parse(`${action}()`));
});

test('render, modal replacement, closing and API logout clear terminal credential references',async()=>{
  const app=boot();const credentialSource=fs.readFileSync('src/adapters/api-terminal-credential.js','utf8');app.evaluate(credentialSource);
  let cleared=0;app.window.BSSTerminalCredential={clear:()=>{cleared++;}};
  app.window.render();app.window.showModal(app.document.querySelector('#modal'));app.window.closeModal();app.window.navigate('terminal');
  assert.equal(cleared,4);
  const bindings=fs.readFileSync('src/adapters/api-bindings.js','utf8');
  assert.match(bindings,/async function apiLogout\(\)\{\s*authenticationEpoch\+=1;\s*root\.BSSTerminalCredential\?\.clear\(\);\s*root\.BSSWebAttendance\?\.clear\(\);\s*try\{await BSS_API\.post\('\/auth\/logout'\)/);
});

test('failed session refresh consumes its response body and never replays the protected request',async()=>{
  let protectedCalls=0,refreshCalls=0,consumed=0;
  const api=loadAdapter(apiAdapterSource,{fetch:async url=>{
    if(String(url).endsWith('/auth/refresh')){
      refreshCalls++;
      return{ok:false,status:401,text:async()=>{consumed++;return'{"code":"UNAUTHENTICATED"}';}};
    }
    protectedCalls++;
    return{ok:false,status:401,json:async()=>({code:'UNAUTHENTICATED',message:'Prijava je potrebna.'})};
  }}).api;
  await assert.rejects(api.get('/workers'),error=>error.status===401&&error.code==='UNAUTHENTICATED');
  assert.equal(protectedCalls,1);assert.equal(refreshCalls,1);assert.equal(consumed,1);
});

test('contextual help persists dismissal per screen and role and can restore',()=>{
  const app=boot('worker');
  assert.ok(app.document.querySelector('.screen-help p'));
  app.evaluate('hideScreenHelp()');
  assert.equal(app.document.querySelector('.screen-help p'),null);
  assert.ok(app.document.querySelector('[data-bss-action="openScreenHelp()"]'));
  app.evaluate("navigate('mytime')");
  assert.ok(app.document.querySelector('.screen-help p'));
  app.evaluate("navigate('home')");
  assert.equal(app.document.querySelector('.screen-help p'),null);
  app.evaluate('openScreenHelp()');
  assert.ok(app.document.querySelector('#modal.open'));
  assert.match(app.document.querySelector('#modal').textContent,/Moji sati/);
  app.evaluate('restoreScreenHelp()');
  assert.ok(app.document.querySelector('.screen-help p'));
  app.evaluate('hideScreenHelp();currentRole="admin";render()');
  assert.ok(app.document.querySelector('.screen-help p'));
  app.evaluate("navigate('settings')");
  assert.equal(app.document.querySelector('.screen-help'),null);
  app.evaluate('openScreenHelp()');
  assert.equal(app.document.querySelector('#modal.open'),null);
});

test('sandučic radnika prikazuje vlastite ogledne dokumente, filtre i zabranu voditelju',async()=>{
  const app=boot('worker');app.window.navigate('documents');
  assert.equal(app.document.querySelectorAll('.document-row').length,2);
  assert.equal(app.document.querySelector('[data-bss-action="openDocumentUpload()"]'),null);
  app.document.querySelector('#documentCategory').value='contract';app.window.filterDocuments();
  assert.equal(app.document.querySelectorAll('.document-row').length,1);
  assert.match(app.document.querySelector('.document-row').textContent,/Ugovor/);
  app.window.switchRole('manager');assert.equal(app.window.allowedScreens().includes('documents'),false);
  app.window.navigate('documents');assert.equal(app.evaluate('screen'),'home');
});

test('API sandučić ne prikazuje demo dokumente kada nije aktiviran i odbacuje zakašnjeli odgovor nakon odjave',async()=>{
  const app=boot('worker');const calls=[];
  app.window.fetch=async url=>{calls.push(url);return{ok:true,status:200,json:async()=>({enabled:false,maxBytes:5242880})};};
  app.evaluate("state.demoMode=false;sessionContext={organization:{id:'one'},user:{id:'worker'}};navigate('documents')");
  await new Promise(resolve=>setImmediate(resolve));
  assert.match(app.document.querySelector('#content').textContent,/trenutačno nisu dostupni/);
  assert.equal(app.document.querySelectorAll('.document-row').length,0);assert.equal(calls.length,1);
  let finish;
  app.window.fetch=async url=>String(url).endsWith('/config')?{ok:true,status:200,json:async()=>({enabled:true})}:new Promise(resolve=>{finish=resolve;});
  const pending=app.window.reloadDocuments();await new Promise(resolve=>setImmediate(resolve));
  app.window.logout();finish({ok:true,status:200,json:async()=>({items:[{id:'private',title:'Private late document'}],nextCursor:null})});await pending;
  assert.doesNotMatch(app.document.body.textContent,/Private late document/);
  assert.equal(app.document.querySelectorAll('.document-row').length,0);
});

test('API dokumenta: eksplicitni nacrt, stabilan uploadId pri ponavljanju i bez refresh/replay mutacije',async()=>{
  const app=boot('accountant'),calls=[],worker='00000000-0000-4000-8000-000000000005';
  app.window.fetch=async(url,options={})=>{
    calls.push({url:String(url),...options});
    if(options.method==='POST')return{ok:false,status:401,json:async()=>({code:'UNAUTHENTICATED',message:'Prijava je potrebna.'})};
    const data=String(url).endsWith('/config')?{enabled:true}:String(url).includes('/recipients')?{items:[{id:worker,name:'Synthetic',code:'W-1'}]}:{items:[],nextCursor:null};
    return{ok:true,status:200,json:async()=>data};
  };
  app.evaluate("state.demoMode=false;sessionContext={organization:{id:'one'},user:{id:'accountant'}};navigate('documents')");await new Promise(resolve=>setImmediate(resolve));
  app.window.openDocumentUpload();await app.window.findDocumentRecipients();
  app.document.querySelector('#documentRecipient').value=worker;
  app.document.querySelector('#documentTitle').value='Platna lista';app.document.querySelector('#documentUploadPeriod').value='2026-10';
  Object.defineProperty(app.document.querySelector('#documentFile'),'files',{value:[new app.window.File(['%PDF-1.4\nfixture\n%%EOF'],'fixture.pdf',{type:'application/pdf'})]});
  await app.window.submitDocumentUpload();await app.window.submitDocumentUpload();
  const sent=calls.filter(x=>x.method==='POST');assert.equal(sent.length,2);
  assert.equal(JSON.parse(sent[0].body).uploadId,JSON.parse(sent[1].body).uploadId);
  assert.equal(calls.some(x=>x.url.includes('/auth/refresh')),false);assert.equal(calls.some(x=>x.url.includes('/publish')),false);
  app.window.closeModal();assert.equal(app.document.querySelector('#documentFile'),null);
  assert.ok(!Object.values(app.window.localStorage).some(value=>String(value).includes('contentBase64')));
});

test('početna sparuje dolazak i odlazak po radniku i radnom danu, uključujući noćnu smjenu',()=>{
  const app=boot('admin');
  app.evaluate(`state.records=[
    {id:901,workerId:1,date:'2026-07-09',start:'22:00',end:'06:00',status:'Uredno'},
    {id:902,workerId:1,date:'2026-07-10',start:'22:00',end:'',status:'Aktivno'},
    {id:903,workerId:2,date:'2026-07-10',start:'08:00',end:'16:00',status:'Uredno'}
  ];render();`);
  const rows=Array.from(app.document.querySelectorAll('.home-attendance-pairs tbody tr'));
  assert.equal(rows.length,3);
  const night=rows.find(row=>row.textContent.includes('06:00'));
  assert.match(night.textContent,/Ivan Horvat/);
  assert.match(night.textContent,/22:00/);
  assert.match(night.textContent,/Sljedeći dan/);
  const active=rows.find(row=>row.textContent.includes('Aktivno'));
  assert.equal(active.children[3].textContent,'—');
  assert.doesNotMatch(active.textContent,/06:00/);
  app.window.switchRole('worker');
  assert.equal(app.document.querySelector('.home-attendance-pairs'),null);
});

test('odbijanje korekcije traži obrazloženje i radnik vidi samo svoj odgovor',()=>{
  const app=boot('admin');
  app.evaluate(`state.corrections=[{id:990,workerId:1,date:'2026-07-09',oldStart:'08:00',oldEnd:'',newStart:'08:00',newEnd:'16:00',reason:'Zaboravljena odjava',status:'Na čekanju'},{id:991,workerId:2,date:'2026-07-09',oldStart:'08:00',oldEnd:'',newStart:'08:00',newEnd:'16:00',reason:'Tuđi razlog',status:'Odbijeno',decisionNote:'Privatni odgovor drugom radniku'}];navigate('corrections');`);
  app.window.openCorrectionDecision(990,'Odbijeno');
  app.window.updateCorrection(990,'Odbijeno');
  assert.equal(app.state().corrections[0].status,'Na čekanju');
  const note='<script>ne</script> Potvrdite vrijeme s voditeljem.';
  app.document.querySelector('#correctionDecisionNote').value=note;
  app.window.updateCorrection(990,'Odbijeno');
  assert.equal(app.state().corrections[0].decisionNote,note);
  assert.ok(app.state().corrections[0].decidedAt);
  app.window.switchRole('worker');app.window.navigate('corrections');
  assert.match(app.document.querySelector('#content').textContent,/Potvrdite vrijeme s voditeljem/);
  assert.doesNotMatch(app.document.querySelector('#content').textContent,/Privatni odgovor drugom radniku/);
  assert.equal(app.document.querySelector('.correction-reply script'),null);
  assert.ok(app.document.querySelector('[data-bss-action="reloadCorrections()"]'));
  app.window.openCorrectionDecision(990,'Odobreno');
  assert.equal(app.document.querySelector('#correctionDecisionNote'),null);
});

test('odobrena korekcija čuva odgovor i ne dopušta ponovnu odluku',()=>{
  const app=boot('admin');
  app.window.navigate('corrections');
  app.window.openCorrectionDecision(1,'Odobreno');
  app.document.querySelector('#correctionDecisionNote').value='Vrijeme je potvrđeno s voditeljem.';
  app.window.updateCorrection(1,'Odobreno');
  const item=app.state().corrections.find(value=>value.id===1);
  assert.equal(item.status,'Odobreno');assert.match(item.decisionNote,/potvrđeno/);
  const note=item.decisionNote;
  app.window.updateCorrection(1,'Odbijeno');
  assert.equal(item.status,'Odobreno');assert.equal(item.decisionNote,note);
});

test('stvarni API adapter šalje uneseno obrazloženje i reviziju bez generičke poruke',async()=>{
  const app=boot('admin'),calls=[];
  app.window.fetch=async(url,options={})=>{
    calls.push({url:String(url),...options});
    return String(url).includes('/correction-requests/')
      ?{ok:true,status:204}
      :{ok:false,status:401,json:async()=>({code:'UNAUTHENTICATED'})};
  };
  app.evaluate(fs.readFileSync('src/adapters/api-bindings.js','utf8'));
  await new Promise(resolve=>setTimeout(resolve,10));
  app.evaluate(`state=clone(DEFAULT_STATE);state.demoMode=false;currentRole='admin';logged=true;state.corrections[0].apiId='00000000-0000-4000-8000-000000000001';state.corrections[0].revision='7';render();navigate('corrections');`);
  app.window.openCorrectionDecision(1,'Odbijeno');
  await app.window.updateCorrection(1,'Odbijeno');
  assert.equal(calls.filter(item=>item.url.includes('/correction-requests/')).length,0);
  app.document.querySelector('#correctionDecisionNote').value='Provjerite odjavu sa svojim voditeljem.';
  await app.window.updateCorrection(1,'Odbijeno');
  const sent=calls.filter(item=>item.url.includes('/correction-requests/'));
  assert.equal(sent.length,1);
  assert.match(sent[0].url,/\/reject$/);
  assert.deepEqual(JSON.parse(sent[0].body),{note:'Provjerite odjavu sa svojim voditeljem.'});
  assert.equal(sent[0].headers['If-Match'],'"7"');
});

test('design audit: Croatian month control preserves ISO filters and arbitrary years',()=>{
  const app=boot('worker');app.window.navigate('mytime');
  const choose=()=>app.document.querySelector('[aria-label="Mjesec — mjesec"]');
  assert.equal(choose().selectedOptions[0].textContent,'srpanj');
  choose().value='06';choose().dispatchEvent(new app.window.Event('change',{bubbles:true}));
  assert.equal(app.document.querySelector('#myTimeMonth').value,'2026-06');
  assert.match(app.document.querySelector('.mytime-summary-head h2').textContent,/lipanj/);
  const year=app.document.querySelector('[aria-label="Mjesec — godina"]');
  year.value='2032';year.dispatchEvent(new app.window.Event('change',{bubbles:true}));
  assert.equal(app.document.querySelector('#myTimeMonth').value,'2032-06');
  app.window.navigate('reports'); // worker remains scoped to home
  assert.equal(app.evaluate('screen'),'home');
});

test('design audit: blank document month can be selected and cleared without a filter side effect',()=>{
  const app=boot();const modal=app.document.querySelector('#modal');
  modal.innerHTML='<label>Mjesec platne liste<input id="periodFixture" type="month"></label>';
  app.window.showModal(modal);
  const month=modal.querySelector('select'),year=modal.querySelector('input[type="number"]'),value=modal.querySelector('#periodFixture');
  assert.equal(value.value,'');month.value='12';year.value='2027';month.dispatchEvent(new app.window.Event('change',{bubbles:true}));
  assert.equal(value.value,'2027-12');month.value='';month.dispatchEvent(new app.window.Event('change',{bubbles:true}));
  assert.equal(value.value,'');assert.equal(modal.querySelectorAll('input[type="month"]').length,0);
});

test('design audit: synthetic clock and available leave agree across worker views',()=>{
  const app=boot('worker');assert.equal(app.evaluate('DEMO_TODAY'),'2026-07-10');
  assert.match(app.document.querySelector('.worker-summary-card').textContent,/11 dana/);
  app.window.navigate('vacations');assert.match(app.document.querySelector('.vacation-balance-visual').textContent,/11/);
  app.window.switchRole('admin');assert.match(app.document.querySelector('.home-workspace-scope').textContent,/10.*srpnja.*2026/);
});

test('month picker extraction preserves current reference year, validation and single change delivery',()=>{
  const app=boot();const modal=app.document.querySelector('#modal');
  app.evaluate("DEMO_TODAY='2031-09-10'");
  modal.innerHTML='<input id="periodFixture" type="month" aria-label="Razdoblje dokumenta">';
  const value=modal.querySelector('#periodFixture');let changes=0;
  value.addEventListener('change',()=>{changes+=1;});
  app.window.showModal(modal);app.window.showModal(modal);
  const month=modal.querySelector('select'),year=modal.querySelector('input[type="number"]');
  assert.equal(year.value,'2031');assert.equal(month.options.length,13);
  assert.equal(modal.querySelectorAll('.month-picker').length,1);
  assert.equal(month.getAttribute('aria-label'),'Razdoblje dokumenta — mjesec');
  assert.equal(year.getAttribute('aria-label'),'Razdoblje dokumenta — godina');
  month.value='02';month.dispatchEvent(new app.window.Event('change',{bubbles:true}));
  assert.equal(value.value,'2031-02');assert.equal(changes,1);
  year.value='10000';year.dispatchEvent(new app.window.Event('change',{bubbles:true}));
  assert.equal(value.value,'');assert.equal(changes,2);
  year.value='1';year.dispatchEvent(new app.window.Event('change',{bubbles:true}));
  assert.equal(value.value,'0001-02');assert.equal(changes,3);
});

test('Croatian date controls preserve leap days, bounds, blank values and one delegated change',()=>{
  const app=boot();const modal=app.document.querySelector('#modal');
  modal.innerHTML='<label>Datum<input id="fixtureDate" type="date" min="2024-01-01" max="2024-12-31" value="2024-02-29"></label>';
  const value=modal.querySelector('#fixtureDate');let changes=0;value.addEventListener('change',()=>{changes++;});
  app.window.showModal(modal);app.window.showModal(modal);
  const day=modal.querySelector('[aria-label="Datum — dan"]'),month=modal.querySelector('[aria-label="Datum — mjesec"]'),year=modal.querySelector('[aria-label="Datum — godina"]');
  assert.equal(modal.querySelectorAll('.date-picker').length,1);assert.equal(value.value,'2024-02-29');
  assert.equal(month.options[2].textContent,'veljača');assert.equal(day.value,'29');
  year.value='2025';year.dispatchEvent(new app.window.Event('change',{bubbles:true}));
  assert.equal(value.value,'');assert.equal(changes,1);assert.match(modal.querySelector('.date-error').textContent,/valjan datum/);
  year.value='2024';month.value='04';day.value='31';month.dispatchEvent(new app.window.Event('change',{bubbles:true}));assert.equal(value.value,'');
  day.value='30';day.dispatchEvent(new app.window.Event('change',{bubbles:true}));assert.equal(value.value,'2024-04-30');
  assert.equal(modal.querySelector('.date-error').textContent,'');
  month.value='';month.dispatchEvent(new app.window.Event('change',{bubbles:true}));assert.equal(value.value,'');assert.equal(changes,4);
});

test('date controls follow external clears and replacement values without stale validation',()=>{
  const app=boot();const modal=app.document.querySelector('#modal');
  modal.innerHTML='<label>Datum<input id="fixtureDate" type="date" max="2024-12-31" value="2024-02-29"></label>';
  app.window.showModal(modal);
  const value=modal.querySelector('#fixtureDate'),day=modal.querySelector('[aria-label="Datum — dan"]'),month=modal.querySelector('[aria-label="Datum — mjesec"]'),year=modal.querySelector('[aria-label="Datum — godina"]');
  year.value='2025';year.dispatchEvent(new app.window.Event('change',{bubbles:true}));
  assert.match(modal.querySelector('.date-error').textContent,/valjan datum/);
  assert.equal(year.value,'2025');assert.equal(day.value,'29');
  value.value='2024-04-30';value.dispatchEvent(new app.window.Event('change',{bubbles:true}));
  assert.equal(year.value,'2024');assert.equal(month.value,'04');assert.equal(day.value,'30');
  assert.equal(modal.querySelector('.date-error').textContent,'');assert.equal(day.validity.valid,true);
  value.value='';value.dispatchEvent(new app.window.Event('change',{bubbles:true}));
  assert.equal(year.value,'');assert.equal(month.value,'');assert.equal(day.value,'');
});

test('date controls preserve disabled and read-only source fields',()=>{
  const app=boot();const modal=app.document.querySelector('#modal');
  modal.innerHTML='<label>Zaključan datum<input type="date" disabled value="2024-02-29"></label><label>Datum za pregled<input type="date" readonly value="2024-03-01"></label>';
  app.window.showModal(modal);
  for(const control of modal.querySelectorAll('.date-picker select,.date-picker input'))assert.equal(control.disabled,true);
  assert.equal(modal.querySelectorAll('.date-picker').length,2);
});

test('24-hour time choices retain midnight, bounds, step and one change event',()=>{
  const app=boot();const modal=app.document.querySelector('#modal');
  modal.innerHTML='<label>Vrijeme<input id="fixtureTime" type="time" min="08:00" max="18:00" step="900" value="08:00"></label>';
  const value=modal.querySelector('#fixtureTime');let changes=0;value.addEventListener('change',()=>{changes++;});
  app.window.showModal(modal);app.window.showModal(modal);
  const hours=modal.querySelector('[aria-label="Vrijeme — sati"]'),minutes=modal.querySelector('[aria-label="Vrijeme — minute"]');
  assert.equal(modal.querySelectorAll('.time-picker').length,1);assert.equal(hours.options.length,25);assert.equal(minutes.options.length,61);
  assert.equal(hours.value,'08');assert.equal(minutes.value,'00');
  hours.value='00';hours.dispatchEvent(new app.window.Event('change',{bubbles:true}));
  assert.equal(value.value,'');assert.equal(changes,1);assert.match(modal.querySelector('.time-error').textContent,/valjano vrijeme/);
  hours.value='08';minutes.value='01';minutes.dispatchEvent(new app.window.Event('change',{bubbles:true}));assert.equal(value.value,'');
  minutes.value='15';minutes.dispatchEvent(new app.window.Event('change',{bubbles:true}));assert.equal(value.value,'08:15');assert.equal(changes,3);
  assert.equal(hours.getAttribute('aria-invalid'),'false');
  value.removeAttribute('min');value.removeAttribute('max');value.removeAttribute('step');
  hours.value='00';minutes.value='00';hours.dispatchEvent(new app.window.Event('change',{bubbles:true}));assert.equal(value.value,'00:00');
  hours.value='23';minutes.value='59';minutes.dispatchEvent(new app.window.Event('change',{bubbles:true}));assert.equal(value.value,'23:59');
  minutes.value='';minutes.dispatchEvent(new app.window.Event('change',{bubbles:true}));assert.equal(value.value,'');
  value.value='12:30';value.dispatchEvent(new app.window.Event('change',{bubbles:true}));assert.equal(hours.value,'12');assert.equal(minutes.value,'30');
  value.value='';value.dispatchEvent(new app.window.Event('change',{bubbles:true}));assert.equal(hours.value,'');assert.equal(minutes.value,'');
});

test('24-hour controls refresh correction preview and save an overnight shift unchanged',()=>{
  const app=boot('worker');app.window.navigate('corrections');
  const hours=app.document.querySelector('[aria-label="Ispravan odlazak — sati"]'),minutes=app.document.querySelector('[aria-label="Ispravan odlazak — minute"]');
  hours.value='16';minutes.value='00';minutes.dispatchEvent(new app.window.Event('change',{bubbles:true}));
  assert.equal(app.document.querySelector('#corrEnd').value,'16:00');assert.equal(app.evaluate('correctionDraft.end'),'16:00');
  app.window.switchRole('admin');app.window.openShiftModal();
  const choose=(label,part,value)=>{const select=app.document.querySelector(`[aria-label="${label} — ${part}"]`);select.value=value;select.dispatchEvent(new app.window.Event('change',{bubbles:true}));};
  app.document.querySelector('#shiftName').value='Ogledna noćna';
  choose('Početak','sati','18');choose('Početak','minute','00');choose('Završetak','sati','06');choose('Završetak','minute','00');
  app.window.saveShift(null);const shift=app.state().shifts.find(item=>item.name==='Ogledna noćna');
  assert.equal(shift.start,'18:00');assert.equal(shift.end,'06:00');
});

test('worker correction and leave dates use Croatian controls and refresh existing previews',()=>{
  const app=boot('worker');app.window.navigate('corrections');
  const month=app.document.querySelector('[aria-label="Datum — mjesec"]');assert.ok(month);
  const value=app.document.querySelector('#corrDate'),day=app.document.querySelector('[aria-label="Datum — dan"]');
  day.value='01';day.dispatchEvent(new app.window.Event('change',{bubbles:true}));assert.match(value.value,/-01$/);
  app.window.navigate('requests');app.window.openVacationRequest();assert.equal(app.document.querySelectorAll('.date-picker').length,2);
  assert.equal(app.document.querySelector('[aria-label="Od — mjesec"]').options[7].textContent,'srpanj');
});

function importUxHarness(){
  const {mount}=require('../src/views/import-onboarding-preview.js');
  const document=new JSDOM(fs.readFileSync('design-system/import-onboarding.html','utf8'),{url:'https://preview.invalid/design-system/import-onboarding.html'}).window.document;
  mount(document);
  const click=action=>document.querySelector(`[data-action="${action}"]`).click();
  const change=(id,value)=>{
    const input=document.getElementById(id);
    if(input.type==='checkbox')input.checked=value;else input.value=value;
    input.dispatchEvent(new document.defaultView.Event('change',{bubbles:true}));
  };
  const map=()=>{
    click('csv');click('parsed');
    ['code','name','email','department','shift','annualLeaveAllowance'].forEach((field,index)=>change(`map-${field}`,String(index+1)));
    change('map-department-value','demo-department');change('map-shift-value','demo-shift');
  };
  return {document,click,change,map};
}

test('UX prijedlog blokira nepotpuno/duplicirano povezivanje i traži izričitu potvrdu',()=>{
  const {document,click,change,map}=importUxHarness();
  map();
  change('map-name','1');
  assert.equal(document.querySelector('[data-action="validate"]').disabled,true);
  change('map-name','2');click('validate');click('approve');
  assert.equal(document.querySelector('[data-action="commit"]').disabled,true);
  change('approve-import',true);
  click('review');click('approve');
  assert.equal(document.getElementById('approve-import').checked,false);
  change('approve-import',true);click('commit');
  assert.match(document.getElementById('preview-content').textContent,/Stvarni popis radnika ostaje nepromijenjen/);
  click('onboarding');
  assert.match(document.getElementById('preview-content').textContent,/Ogledni rezultat uvoza/);
  assert.match(document.getElementById('preview-content').textContent,/Nije odobreno/);
});

test('UX prijedlog cijelog neispravnog popisa ostaje blokiran i može se otkazati',()=>{
  const {document,click,change,map}=importUxHarness();
  change('preview-scenario','invalid');map();click('validate');
  assert.equal(document.querySelector('[data-action="approve"]').disabled,true);
  assert.match(document.getElementById('preview-content').textContent,/duplikat u datoteci/);
  assert.match(document.getElementById('preview-content').textContent,/cijeli broj od 0 do 366/);
  click('cancelAsk');click('cancel');
  assert.match(document.getElementById('preview-content').textContent,/Priprema je otkazana/);
  click('replace');
  assert.equal(document.querySelector('[data-action="validate"]'),null);
  assert.match(document.getElementById('preview-content').textContent,/Nije odabrana/);
});

for(const scenario of ['expired','stale','uncertain']){
  test(`UX prijedlog prikazuje siguran oporavak: ${scenario}`,()=>{
    const {document,click,change,map}=importUxHarness();
    change('preview-scenario',scenario);map();click('validate');click('approve');change('approve-import',true);click('commit');
    const content=document.getElementById('preview-content');
    if(scenario==='expired')assert.match(content.textContent,/Priprema je istekla/);
    if(scenario==='stale'){
      assert.match(content.textContent,/Potvrda nije prihvaćena/);click('refresh');click('approve');
      assert.equal(document.getElementById('approve-import').checked,false);
    }
    if(scenario==='uncertain'){
      assert.match(content.textContent,/Uvoz je možda uspio/);
      assert.equal(document.querySelector('[data-action="replace"]'),null);
      click('readback');assert.match(content.textContent,/Ogledni rezultat: 3 radnika dodana/);
    }
  });
}

test('UX prijedlog nema ulaz datoteke, API pozive, trajnu pohranu ni vezu s produkcijskim stanjem',()=>{
  const {document}=importUxHarness();
  const previewSource=fs.readFileSync('src/views/import-onboarding-preview.js','utf8');
  assert.equal(document.querySelector('input[type="file"]'),null);
  assert.doesNotMatch(previewSource,/\b(fetch|XMLHttpRequest|localStorage|sessionStorage|indexedDB)\b/);
  assert.doesNotMatch(previewSource,/\bstate\.workers\b|\/api\/v1\//);
  document.querySelector('[data-view="onboarding"]').click();
  assert.match(document.getElementById('preview-content').textContent,/Blokirano/);
});

test('report-version UX blocks unavailable locked sources and invalidates edited confirmation',()=>{
  const documentHtml=fs.readFileSync('design-system/report-versions.html','utf8');
  const controller=fs.readFileSync('src/views/report-version-preview.js','utf8');
  const dom=new JSDOM(documentHtml,{runScripts:'outside-only'});
  try{
    dom.window.eval(controller);
    const doc=dom.window.document;
    const change=()=>new dom.window.Event('change',{bubbles:true});
    const locked=doc.querySelector('input[value="locked"]');
    locked.checked=true;locked.dispatchEvent(change());
    const prepare=doc.getElementById('prepare'),version=doc.getElementById('version');
    assert.equal(prepare.disabled,true);
    version.value='sample-v1';version.dispatchEvent(change());prepare.click();
    assert.match(doc.getElementById('confirmation-copy').textContent,/Verzija 1/);
    const format=doc.getElementById('format');format.value='PDF';format.dispatchEvent(change());
    assert.equal(doc.getElementById('confirmation').hidden,true);
    const scenario=doc.getElementById('scenario');
    for(const value of ['empty','error','gone']){
      scenario.value=value;scenario.dispatchEvent(change());
      assert.equal(prepare.disabled,true);assert.equal(locked.checked,true);
      prepare.click();assert.equal(doc.getElementById('confirmation').hidden,true);
    }
    scenario.value='ready';scenario.dispatchEvent(change());
    assert.equal(prepare.disabled,true);
  }finally{dom.window.close();}
});

require('./worker-imports.test.cjs');

require('./onboarding.test.cjs');

test('Cloudflare forwards only the authenticated preview API and preserves both BSS cookies',async()=>{
  const {forwardPreviewApi}=await import('../functions/api/v1/[[path]].js');
  const env={BSS_PREVIEW_API_ORIGIN:'https://bss-ogled-fake.onrender.com'};
  const demo=new Request('https://mvp-bss.pages.dev/api/v1/me');
  const fallback=()=>new Response('demo');
  const noFetch=()=>assert.fail('Public or unconfigured origins must not reach the API');
  assert.equal(await (await forwardPreviewApi({request:demo,env,next:fallback},noFetch)).text(),'demo');
  const url='https://agent-bss-ogled.mvp-bss.pages.dev/api/v1/me/web-attendance?requestKey=test-key';
  const emptyRequest=new Request(url);
  assert.equal((await forwardPreviewApi({request:emptyRequest,env,next:fallback},noFetch)).status,403);
  const request=new Request(url,{headers:{
    'cf-access-jwt-assertion':'verified-at-origin','cookie':'CF_Authorization=private; bss_session=a; bss_refresh=b',
    'origin':'https://agent-bss-ogled.mvp-bss.pages.dev'
  }});
  const result=await forwardPreviewApi({request,env,next:fallback},async (upstream,options)=>{
    assert.equal(upstream.href,'https://bss-ogled-fake.onrender.com/api/v1/me/web-attendance?requestKey=test-key');
    assert.equal(options.headers.get('cookie'),'bss_session=a; bss_refresh=b');
    assert.equal(options.headers.get('cf-access-jwt-assertion'),'verified-at-origin');
    assert.equal(options.redirect,'manual');
    const headers=new Headers();
    headers.append('set-cookie','bss_session=one; Secure; HttpOnly');
    headers.append('set-cookie','bss_refresh=two; Secure; HttpOnly');
    return Response.json({enabled:true},{headers});
  });
  assert.equal(result.status,200);
  assert.equal(result.headers.getSetCookie().length,2);
  assert.equal(result.headers.get('cache-control'),'no-store, private');
  for(const status of [301,302,303,307,308]){
    const redirect=await forwardPreviewApi({request,env,next:fallback},async ()=>
      new Response(null,{status,headers:{location:'https://other.example.com'}})
    );
    assert.equal(redirect.status,502);
    assert.equal(redirect.headers.get('location'),null);
  }
  const unchanged=await forwardPreviewApi({request,env,next:fallback},async ()=>
    new Response(null,{status:304,headers:{etag:'"unchanged"'}})
  );
  assert.equal(unchanged.status,304);
  assert.equal(unchanged.headers.get('etag'),'"unchanged"');
  assert.equal((await forwardPreviewApi({request,env:{BSS_PREVIEW_API_ORIGIN:'https://other.example.com'},next:fallback},noFetch)).status,503);
});
