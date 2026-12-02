import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium, request, type APIRequestContext, type Browser, type Page } from "@playwright/test";
import type { AttendancePeriodView, LeaveRequestView } from "../../src/services/contracts.js";
import { startFixture } from "./fixture.js";
import { fixtureCsv, monthScenario, range, localTime, weekScenario, type Scenario } from "./scenario.js";
import { approveCorrection, correctionData, emitAttendance, importWorkers, json, login, processLeave, readAttendance,
  verifyIsolation, visualReference } from "./workflow.js";
import { assertRetainedExports, exportVersion, periodPath, transition } from "./exports.js";

const source=process.env.BSS_PROBE_WEEK_FIXTURE;
const output=process.env.BSS_PROBE_OUTPUT;
const requested=process.env.BSS_PROBE_SCENARIO;
const exactFixture=process.env.BSS_PROBE_FIXTURE_PARSER==="true";
assert.ok(source && output && requested);
const {fixtureHash,scenario:week}=await weekScenario(source);
const evidence={head:process.env.BSS_PROBE_HEAD,tree:process.env.BSS_PROBE_TREE,productChanges:process.env.BSS_PROBE_PRODUCT_CHANGES,
  timeZone:process.env.TZ,fixtureHash,parser:exactFixture?"exact-synthetic-fixture":"runtime-sandbox"};
await mkdir(output,{recursive:true});

async function run(browser: Browser, scenario: Scenario, out: string) {
  const started=Date.now();
  const {csv,columns,rows}=fixtureCsv(scenario);
  const fixture=await startFixture(csv,columns,rows,exactFixture);
  const admin=await browser.newContext({baseURL:fixture.origin,viewport:{width:1366,height:768},colorScheme:"light",
    extraHTTPHeaders:{Origin:fixture.origin},reducedMotion:"reduce",serviceWorkers:"block"});
  const sessions: APIRequestContext[]=[];
  let page: Page | undefined;
  let stage="start";
  async function connect(account: {email: string; password:string}) {
    const api=await request.newContext({baseURL:fixture.origin,extraHTTPHeaders:{Origin:fixture.origin}});
    sessions.push(api);
    await login(api,account);
    return api;
  }
  try{
    stage="import";
    page=await admin.newPage();
    page.setDefaultTimeout(15_000);
    const workers=await importWorkers(page,fixture,scenario,csv);
    const api=admin.request;
    console.log(`${scenario.name}: imported ${workers.length} synthetic workers into ${fixture.identity?.database}`);
    const pointedWorker=(action:string)=>scenario.workers.findIndex(spec=>spec.overrides.some(rule=>rule.action===action));
    const correctedIndex=pointedWorker("omitDepartureThenApproveCorrection");
    const leaveIndex=pointedWorker("approveAnnualLeave");
    const shortIndex=pointedWorker("shortenShift");
    const replayIndex=pointedWorker("replayArrival");
    const dateFor=(index:number,action:string)=>scenario.dates[scenario.workers[index]!.overrides.find(rule=>rule.action===action)!.dayOffset]!;
    const corrActor=await fixture.addUser(fixture.primary.org,"worker-correction","worker",workers[correctedIndex]!.id);
    const leaveActor=await fixture.addUser(fixture.primary.org,"worker-leave","worker",workers[leaveIndex]!.id);
    const other=await connect(fixture.other.admin);
    const reviewer=await connect(fixture.manager);
    const corrWorker=await connect(corrActor);
    const leaveWorker=await connect(leaveActor);
    stage="tenant isolation";
    const isolation=await verifyIsolation(api,other,fixture,workers[0]!);
    stage="terminal";
    const terminal=await emitAttendance(api,fixture,scenario,workers);
    stage="reported anomaly and correction";
    const correctedDate=dateFor(correctedIndex,"omitDepartureThenApproveCorrection");
    const before=(await readAttendance(corrWorker,scenario,workers[correctedIndex]!.id)).find(item=>item.workDate===correctedDate);
    assert.ok(before,"Missing departure exists in the worker's own attendance");
    assert.equal(before.checkOut,null);
    assert.ok(["active","incomplete"].includes(before.status));
    const anomaly=(await json<AttendancePeriodView>(api,"GET",periodPath)).unresolved;
    assert.ok(anomaly.active+anomaly.incomplete>=1,"Missing departure is reported as a blocker");
    const correction=await approveCorrection(corrWorker,reviewer,before,correctedDate);
    stage="annual leave";
    const leave=await processLeave(leaveWorker,reviewer,api,dateFor(leaveIndex,"approveAnnualLeave"),scenario.name==="month");
    const {from,to}=range(scenario);
    const leaveItems=await json<{items:LeaveRequestView[]}>(api,"GET",`/leave-requests?from=${from}&to=${to}`);
    const approved=leaveItems.items.filter(item=>item.typeCode==="annual_leave"&&item.status==="approved");
    const leaveDays=approved.reduce((sum,item)=>sum+item.workingDays,0);
    assert.equal(approved.length,1);
    assert.equal(leaveDays,scenario.leaveDays);
    const available=await json<{items:Array<{workerId:string; availableDays:number}>}>(api,"GET","/leave-balances?year=2026");
    assert.equal(available.items.find(item=>item.workerId===workers[leaveIndex]!.id)?.availableDays,19);
    stage="worked-minute reconciliation";
    const actual=await readAttendance(api,scenario);
    const expectedDays=scenario.workers.length*scenario.dates.length-1;
    assert.equal(actual.length,expectedDays);
    assert.equal(new Set(actual.map(item=>`${item.workerId}:${item.workDate}`)).size,expectedDays);
    const byWorker=scenario.workers.map((spec,index)=>{
      const rows=actual.filter(item=>item.workerId===workers[index]!.id);
      const minutes=rows.reduce((sum,item)=>sum+item.workedMinutes,0);
      const computed=scenario.dates.length*450-spec.overrides.reduce((delta,rule)=>delta+
        (rule.action==="approveAnnualLeave"?450:rule.action==="shortenShift"?30:0),0);
      assert.equal(minutes,spec.expectedWorkedMinutes??computed,spec.code);
      if(spec.expectedApprovedLeaveDays!==undefined){
        const byWorkerLeave=approved.filter(item=>item.workerId===workers[index]!.id).reduce((sum,item)=>sum+item.workingDays,0);
        assert.equal(byWorkerLeave,spec.expectedApprovedLeaveDays,spec.code);
      }
      return {code:spec.code,days:rows.length,minutes};
    });
    const minutes=byWorker.reduce((sum,item)=>sum+item.minutes,0);
    assert.equal(minutes,scenario.minutes);
    const shortDate=dateFor(shortIndex,"shortenShift");
    const short=actual.find(item=>item.workerId===workers[shortIndex]!.id&&item.workDate===shortDate);
    assert.equal(short?.workedMinutes,420);
    assert.ok(!actual.some(row=>row.workerId===workers[leaveIndex]!.id&&row.workDate===dateFor(leaveIndex,"approveAnnualLeave")));
    const replayDate=dateFor(replayIndex,"replayArrival");
    assert.equal(actual.filter(item=>item.workerId===workers[replayIndex]!.id&&item.workDate===replayDate).length,1);
    assert.equal((await json<AttendancePeriodView>(api,"GET",periodPath)).unresolved.total,0);
    const summary={expected:{minutes:scenario.minutes,leaveDays:scenario.leaveDays,attendanceDays:expectedDays},actual:{minutes,leaveDays,attendanceDays:actual.length},
      from,to,importCount:workers.length,terminal,isolation,anomaly:{status:before.status,period:anomaly},correction,leave,byWorker};
    let additional={};
    if(scenario.name==="month"){
      stage="night shift";
      const i=scenario.workers.findIndex(item=>item.shift==="Night");
      const date=scenario.dates[0]!;
      const shift=actual.find(row=>row.workerId===workers[i]!.id&&row.workDate===date);
      assert.equal(shift?.checkIn,localTime(date,"22:00"));
      assert.equal(shift?.checkOut,localTime(date,"06:00",true));
      assert.equal(shift?.workedMinutes,450);
      stage="closing, exports and reopening";
      const opened=await json<AttendancePeriodView>(api,"GET",periodPath);
      const reviewed=await transition(api,"review",opened.revision);
      const finalized=await transition(api,"finalize",reviewed.revision);
      assert.ok(finalized.datasetVersion && finalized.datasetChecksumSha256);
      const closed=await transition(api,"close",finalized.revision);
      assert.equal(closed.status,"closed");
      assert.ok(short);
      const blocked=await json<{code:string}>(corrWorker,"POST","/correction-requests",409,correctionData(short,shortDate));
      assert.equal(blocked.code,"CONFLICT");
      const codes=scenario.workers.map(spec=>spec.code);
      const exports=await exportVersion(api,finalized.datasetVersion,finalized.datasetChecksumSha256,scenario.minutes,codes);
      const reopened=await transition(api,"reopen",closed.revision);
      assert.equal(reopened.status,"open");
      await approveCorrection(corrWorker,reviewer,short,shortDate);
      const reviewAfter=await transition(api,"review",reopened.revision);
      const finalizeAfter=await transition(api,"finalize",reviewAfter.revision);
      assert.ok(finalizeAfter.datasetVersion && finalizeAfter.datasetChecksumSha256 && scenario.updatedMinutes!==undefined);
      assert.notEqual(finalizeAfter.datasetVersion,finalized.datasetVersion);
      assert.notEqual(finalizeAfter.datasetChecksumSha256,finalized.datasetChecksumSha256);
      const closeAfter=await transition(api,"close",finalizeAfter.revision);
      assert.equal(closeAfter.status,"closed");
      const after=(await readAttendance(api,scenario)).reduce((sum,item)=>sum+item.workedMinutes,0);
      assert.equal(after,scenario.updatedMinutes);
      const updated=await exportVersion(api,finalizeAfter.datasetVersion,finalizeAfter.datasetChecksumSha256,scenario.updatedMinutes,codes);
      await assertRetainedExports(api,exports);
      const metadata=(format:typeof exports[number])=>({format:format.format,id:format.id,bytes:format.bytes.length,
        checksum:format.checksum,rowCount:format.rowCount,officialMinutes:format.officialMinutes});
      additional={night:{date,checkIn:shift.checkIn,checkOut:shift.checkOut,workedMinutes:shift.workedMinutes},
        originalVersion:finalized.datasetVersion,originalChecksum:finalized.datasetChecksumSha256,
        newVersion:finalizeAfter.datasetVersion,newChecksum:finalizeAfter.datasetChecksumSha256,
        lockedCorrectionStatus:409,retainedBytes:true,updatedExpectedMinutes:scenario.updatedMinutes,updatedMinutes:after,
        exports:exports.map(metadata),updatedExports:updated.map(metadata)};
    }
    stage="v94 reference UI";
    const visual=scenario.name==="week"?await visualReference(browser,page,corrWorker,fixture,out):undefined;
    return {status:"PASS",...evidence,...summary,...additional,visual,seconds:(Date.now()-started)/1000,database:fixture.identity?.database};
  }catch(error){
    if(page)await page.screenshot({path:join(out,"failure.png"),animations:"disabled",mask:[page.locator("#loginPassword"),page.locator("#loginEmail")]}).catch(()=>{});
    throw new Error(`${scenario.name} / ${stage}: ${error instanceof Error?error.message:String(error)}`,{cause:error});
  }finally{
    try{await Promise.all(sessions.map(api=>api.dispose()));await admin.close();}
    finally{await fixture.close();}
  }
}
const browser=await chromium.launch({headless:true,
  ...(process.env.BSS_PROBE_BROWSER?{executablePath:process.env.BSS_PROBE_BROWSER}:{})});
try{
  const scenarios=requested==="week"?[week]:requested==="month"?[monthScenario()]:[week,monthScenario()];
  for(const scenario of scenarios){
    const path=join(output,scenario.name);
    await mkdir(path,{recursive:true});
    try{
      const result=await run(browser,scenario,path);
      await writeFile(join(path,"result.json"),JSON.stringify(result,null,2)+"\n");
      console.log(`${scenario.name}: PASS ${result.actual.minutes} min, ${result.actual.leaveDays} leave day, ${result.seconds.toFixed(1)} s`);
    }catch(error){
      await writeFile(join(path,"result.json"),JSON.stringify({status:"FAIL",...evidence,
        error:error instanceof Error?error.message:String(error)},null,2)+"\n");
      throw error;
    }
  }
}finally{await browser.close();}
