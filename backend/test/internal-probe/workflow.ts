import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, type APIRequestContext, type Browser, type Page } from "@playwright/test";
import { signDeviceRequest } from "../../src/security/device-signature.js";
import { hashRfidUid } from "../../src/security/rfid.js";
import { signTerminalAcknowledgement } from "../../src/security/terminal-acknowledgement.js";
import type { AttendanceDayView, AttendancePageView, CorrectionDecisionView, CorrectionRequestView,
  LeaveRequestView, TerminalEventBatchView, TerminalEventWrite, TerminalPairView, WorkerView } from "../../src/services/contracts.js";
import { bootstrapDate, hash, startFixture } from "./fixture.js";
import { range, localTime, type Scenario } from "./scenario.js";

type Fixture = Awaited<ReturnType<typeof startFixture>>;
type Login = {email: string; password: string};
type Worker = WorkerView & { uid: string };
const {upload,map} = createRequire(import.meta.url)("../../../scripts/verify-import-ui.cjs") as {
  upload(page: Page, name: string, mime: string, content: Buffer): Promise<void>;
  map(page: Page, includeEmail: boolean, shifts: string[]): Promise<void>;
};

function inspectStatus(status: number, expected: number, method: string, path: string, error: string) {
  assert.equal(status, expected, `${method} ${path.split("?")[0]}: ${error}`);
}

export async function json<T>(api: APIRequestContext, method: "GET" | "POST", path: string, expected=200,
  data?: object, headers?: Record<string,string>): Promise<T> {
  const response = await api.fetch(`/api/v1${path}`, {method, ...(data?{data}:{}), ...(headers?{headers}:{})});
  const body = await response.json() as {code?: string; message?: string};
  inspectStatus(response.status(),expected,method,path,[body.code,body.message].filter(Boolean).join(" "));
  return body as T;
}

export async function login(api: APIRequestContext, user: Login) {
  await json(api,"POST","/auth/login",200,{email:user.email,password:user.password});
}

export async function importWorkers(page: Page, fixture: Fixture, scenario: Scenario, csv: Buffer) {
  await page.goto(fixture.origin);
  await page.locator("#loginEmail").fill(fixture.primary.admin.email);
  await page.locator("#loginPassword").fill(fixture.primary.admin.password);
  await page.getByRole("button",{name:"Prijavi se"}).click();
  await expect(page.locator("#content .screen")).toBeVisible();
  await page.evaluate(() => (globalThis as unknown as {navigate(screen: string): void}).navigate("workers"));
  await page.getByRole("button",{name:"Uvezi radnike",exact:true}).click();
  await page.getByRole("heading",{name:"1. Odaberite datoteku",exact:true}).waitFor();
  await upload(page,"ogledni-radnici.csv","text/csv",csv);
  await map(page,false,scenario.name==="month"?["Day","Night"]:["Day"]);
  await page.getByRole("button",{name:"Nastavi na potvrdu",exact:true}).click();
  await page.locator("#import-approval").check();
  const response = page.waitForResponse(item =>
    item.request().method()==="POST" && new URL(item.url()).pathname.endsWith("/commit"));
  await page.getByRole("button",{name:"Dodaj sve radnike",exact:true}).click();
  assert.equal((await response).status(),200);
  await page.getByRole("heading",{name:"Radnici su dodani",exact:true}).waitFor();
  const created = await json<{items: WorkerView[]}>(page.request,"GET","/workers?limit=100");
  assert.deepEqual(created.items.map(worker=>worker.code).sort(),scenario.workers.map(w=>w.code).sort());
  return scenario.workers.map((spec,index)=>{
    const worker=created.items.find(item=>item.code===spec.code)!;
    assert.equal(worker.name,spec.name);
    assert.equal(worker.annualLeaveAllowance,spec.annualLeaveAllowance);
    const shift=fixture.primary.shifts.find(item=>item.name===(spec.shift??"Day"));
    assert.equal(worker.shiftId,shift?.id);
    const card=String(index+1).padStart(2,"0");
    return {...worker,uid:`04:76:00:${card}`};
  });
}

export async function emitAttendance(api: APIRequestContext, fixture: Fixture, scenario: Scenario, workers: Worker[]) {
  // Seed the inception time of imported test configuration, as the existing
  // PostgreSQL terminal fixtures do for retrospective simulated events.
  const workerIds=workers.map(worker=>worker.id);
  for (const table of ["worker_shift_assignments","worker_department_assignments","worker_status_versions"]) {
    await fixture.owner.query(`UPDATE ${table} SET effective_from=$2 WHERE worker_id=ANY($1::uuid[])`,[workerIds,bootstrapDate]);
  }
  for(const worker of workers){
    await json(api,"POST",`/workers/${worker.id}/rfid-cards`,201,{uid:worker.uid,validFrom:bootstrapDate});
  }
  const paired=await json<TerminalPairView>(api,"POST","/terminals/pair",201,
    {activationCode:fixture.config.terminalActivationCode,name:"Ogledni simulator",location:"Izdvojena proba"});
  await fixture.owner.query("UPDATE terminal_credentials SET valid_from=$2 WHERE terminal_id=$1",[paired.terminal.id,bootstrapDate]);
  const captures: Array<{uid:string;occurredAt:string;eventType:TerminalEventWrite["eventType"]; replay?:boolean}>=[];
  for(const [index,spec] of scenario.workers.entries()){
    const uid=workers[index]!.uid;
    for(const [offset,date] of scenario.dates.entries()){
      const override=spec.overrides.find(rule=>rule.dayOffset===offset);
      if(override?.action==="approveAnnualLeave")continue;
      const night=spec.shift==="Night";
      captures.push({uid,occurredAt:localTime(date,night?"22:00":"08:00"),eventType:"check_in",replay:override?.action==="replayArrival"});
      if(override?.action==="omitDepartureThenApproveCorrection")continue;
      const end=override?.action==="shortenShift"?override.end!:(night?"06:00":"16:00");
      captures.push({uid,occurredAt:localTime(date,end,night),eventType:"check_out"});
    }
  }
  captures.sort((a,b)=>a.occurredAt.localeCompare(b.occurredAt));
  let replay: TerminalEventWrite | undefined;
  const events=captures.map((entry,index)=>{
    const payload={
      acknowledgementKeyId:paired.acknowledgementKey.id,acknowledgementKeyVersion:paired.acknowledgementKey.version,
      deviceEventId:randomUUID(),sequence:index+1,occurredAt:entry.occurredAt,eventType:entry.eventType,
      cardUidHash:hashRfidUid(entry.uid,fixture.config.rfidUidPepper).toString("hex"),
      deviceClockOffsetSeconds:0,clockStatus:"trusted" as const,acknowledgedAt:new Date(Date.parse(entry.occurredAt)+1000).toISOString()
    };
    const signed={...payload,acknowledgementSignature:signTerminalAcknowledgement(paired.deviceCredential,paired.terminal.id,payload)};
    if(entry.replay)replay=signed;
    return signed;
  });
  async function send(batch: TerminalEventWrite[]) {
    const timestamp=new Date().toISOString();
    const nonce=randomUUID();
    const path="/api/v1/terminal/v1/events/batch";
    const raw=Buffer.from(JSON.stringify({batchId:randomUUID(),sentAt:timestamp,events:batch}));
    const response=await fetch(fixture.origin+path,{method:"POST",body:new Uint8Array(raw),headers:{"Content-Type":"application/json",
      "x-bss-device-id":paired.terminal.id,"x-bss-timestamp":timestamp,"x-bss-nonce":nonce,
      "x-bss-signature":signDeviceRequest(paired.deviceCredential,{method:"POST",path,body:raw,timestamp,nonce})}});
    const body=await response.json() as TerminalEventBatchView & {code?:string;message?:string};
    inspectStatus(response.status,200,"POST",path,[body.code,body.message].filter(Boolean).join(" "));
    assert.equal(body.results.length,batch.length);
    return body.results;
  }
  for(let offset=0;offset<events.length;offset+=60){
    const results=await send(events.slice(offset,offset+60));
    assert.deepEqual(results.filter(item=>item.status!=="synced"),[],"Signed synthetic terminal batch");
  }
  assert.ok(replay);
  assert.deepEqual((await send([replay])).map(item=>item.status),["duplicate"]);
  const rawCount=(await fixture.owner.query<{num:number}>(`SELECT count(*)::int AS num FROM attendance_events
      WHERE organization_id=$1 AND device_event_id=$2`,[fixture.primary.org,replay.deviceEventId])).rows[0]!.num;
  assert.equal(rawCount,1);
  return {uniqueEvents:events.length,replayStatus:"duplicate",storedReplayRows:rawCount};
}

export async function readAttendance(api: APIRequestContext, scenario: Scenario, workerId?: string) {
  const {from,to}=range(scenario);
  const items: AttendanceDayView[]=[];
  let cursor: string | null=null;
  do{
    const query=new URLSearchParams({from,to,limit:"100"});
    if(cursor)query.set("cursor",cursor);
    const path=workerId?`/workers/${workerId}/attendance`:"/attendance";
    const page: AttendancePageView=await json(api,"GET",`${path}?${query}`);
    items.push(...page.items);
    cursor=page.page.nextCursor;
  }while(cursor);
  return items;
}

export function correctionData(day: AttendanceDayView, date: string, end="16:00") {
  return {attendanceDayId:day.id,newCheckIn:localTime(date,"08:00"),newCheckOut:localTime(date,end),
    reason:"Sintetička proba evidentira ispravan odlazak"};
}

export async function approveCorrection(worker: APIRequestContext, reviewer: APIRequestContext, day: AttendanceDayView, date: string,
  end="16:00") {
  const request=await json<CorrectionRequestView>(worker,"POST","/correction-requests",201,correctionData(day,date,end));
  const result=await json<CorrectionDecisionView>(reviewer,"POST",`/correction-requests/${request.id}/approve`,200,
    {note:"Potvrđen ogledni zapis"},{"If-Match":`"${request.revision}"`});
  assert.equal(result.request.status,"approved");
  assert.equal(result.attendanceDay.id,day.id);
  assert.equal(result.attendanceDay.workDate,date);
  assert.equal(result.attendanceDay.status,"corrected");
  assert.equal(result.attendanceDay.workedMinutes,450);
  return {requestId:request.id,auditId:result.auditEventId,workedMinutes:result.attendanceDay.workedMinutes};
}

export async function processLeave(worker: APIRequestContext, reviewer: APIRequestContext, admin: APIRequestContext,
  date: string, exerciseConcurrency: boolean) {
  const data={typeCode:"annual_leave",startDate:date,endDate:date,note:"Ogledni godišnji"};
  const request=await json<LeaveRequestView>(worker,"POST","/leave-requests",201,data);
  assert.equal(request.workingDays,1);
  assert.equal(request.startDate,date);
  const path=`/api/v1/leave-requests/${request.id}/approve`;
  const options={data:{note:"Odobren ogledni godišnji"},headers:{"If-Match":`"${request.revision}"`}};
  if(!exerciseConcurrency){
    const reply=await json<LeaveRequestView>(reviewer,"POST",`/leave-requests/${request.id}/approve`,200,options.data,options.headers);
    assert.equal(reply.status,"approved");
    return {requestId:request.id,decision:"approved"};
  }
  const duplicate=await json<{code:string}>(worker,"POST","/leave-requests",409,data);
  assert.equal(duplicate.code,"CONFLICT");
  const decisions=await Promise.all([reviewer.post(path,options),admin.post(path,options)]);
  const statuses=decisions.map(item=>item.status()).sort((a,b)=>a-b);
  assert.deepEqual(statuses,[200,409]);
  const accepted=await decisions.find(item=>item.ok())!.json() as LeaveRequestView;
  assert.equal(accepted.id,request.id);
  assert.equal(accepted.status,"approved");
  return {requestId:request.id,duplicate:duplicate.code,decisionStatuses:statuses};
}

export async function verifyIsolation(admin: APIRequestContext, outsider: APIRequestContext, fixture: Fixture, worker: Worker) {
  const mine=await json<WorkerView>(outsider,"GET",`/workers/${fixture.foreign}`);
  assert.equal(mine.code,"BSS-OGLED-FOREIGN","The second administrator is a real authenticated tenant");
  const first=await json<{code:string}>(admin,"GET",`/workers/${fixture.foreign}`,404);
  const second=await json<{code:string}>(outsider,"GET",`/workers/${worker.id}`,404);
  assert.equal(first.code,"NOT_FOUND");
  assert.equal(second.code,"NOT_FOUND");
  const unscoped=(await fixture.appPool.query<{num:number}>("SELECT count(*)::int AS num FROM workers")).rows[0]!.num;
  assert.equal(unscoped,0);
  return {tenantAToB:404,tenantBToA:404,unscopedRows:unscoped};
}

export async function visualReference(browser: Browser, adminPage: Page, workerApi: APIRequestContext,
  fixture: Fixture, output: string) {
  await mkdir(output,{recursive:true});
  // Confirm the candidate with newly imported test accounts and real HTTP data.
  await adminPage.setViewportSize({width:1366,height:768});
  await adminPage.evaluate(() => (globalThis as unknown as {navigate(screen: string): void}).navigate("attendance"));
  await expect(adminPage.locator(".section-title h1")).toHaveText("Evidencija");
  await expect(adminPage.locator("#content")).toHaveCSS("background-color","rgb(240, 243, 246)");
  await expect(adminPage.getByText("Današnji dolasci i odlasci",{exact:true})).toBeVisible();
  await adminPage.screenshot({path:join(output,"v94-evidencija-1366.png"),animations:"disabled"});
  const mobile=await browser.newContext({viewport:{width:360,height:800},colorScheme:"light",
    reducedMotion:"reduce",serviceWorkers:"block",storageState:await workerApi.storageState()});
  try{
    const page=await mobile.newPage();
    await page.goto(fixture.origin);
    await expect(page.locator(".section-title h1")).toHaveText("Moja radna početna");
    await expect(page.locator("#content")).toHaveCSS("background-color","rgb(240, 243, 246)");
    await expect(page.getByRole("region",{name:"Moja smjena"})).toBeVisible();
    for(const current of [adminPage,page]){
      assert.ok(await current.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)<=1);
    }
    await page.screenshot({path:join(output,"v94-radnik-360.png"),animations:"disabled"});
  }finally{await mobile.close();}
  const surfaces=await Promise.all(["v94-evidencija-1366.png","v94-radnik-360.png"].map(async name=>
    [name,hash(await readFile(join(output,name)))]));
  await writeFile(join(output,"visual-manifest.json"),JSON.stringify(Object.fromEntries(surfaces),null,2)+"\n");
  return Object.fromEntries(surfaces) as Record<string,string>;
}
