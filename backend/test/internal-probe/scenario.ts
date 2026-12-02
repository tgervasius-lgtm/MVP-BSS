import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { hash } from "./fixture.js";

export type Rule = { dayOffset: number; action: "replayArrival" | "omitDepartureThenApproveCorrection" | "approveAnnualLeave" | "shortenShift"; end?: string; correctedEnd?: string };
export type WorkerSpec = { code: string; name: string; annualLeaveAllowance: number; shift?: "Night"; overrides: Rule[]; expectedWorkedMinutes?: number; expectedApprovedLeaveDays?: number };
export type Scenario = { name: "week" | "month"; workers: WorkerSpec[]; dates: string[]; minutes: number; leaveDays: number; updatedMinutes?: number };

export function day(offset: number) {
  return new Date(Date.UTC(2026, 1, 2 + offset)).toISOString().slice(0, 10);
}

export async function weekScenario(path: string) {
  const bytes = await readFile(path);
  const fixture = JSON.parse(bytes.toString("utf8")) as {
    schemaVersion: number; timeZone: string;
    defaultShift: { start: string; end: string; configuredBreakMinutes: number; workingDayOffsets: number[] };
    workers: WorkerSpec[];
    expected: { importedWorkers: number; totalWorkedMinutes: number; totalApprovedLeaveDays: number };
  };
  assert.equal(fixture.schemaVersion, 1);
  assert.equal(fixture.timeZone, "Europe/Zagreb");
  assert.deepEqual(fixture.defaultShift,{start:"08:00",end:"16:00",configuredBreakMinutes:30,workingDayOffsets:[0,1,2,3,4]});
  assert.equal(fixture.workers.length, fixture.expected.importedWorkers);
  assert.equal(fixture.workers.length, 5);
  assert.equal(fixture.expected.totalWorkedMinutes, 10770);
  assert.equal(fixture.expected.totalApprovedLeaveDays, 1);
  return {
    fixtureHash: hash(bytes),
    scenario: { name: "week", workers: fixture.workers, dates: fixture.defaultShift.workingDayOffsets.map(day),
      minutes: fixture.expected.totalWorkedMinutes, leaveDays: fixture.expected.totalApprovedLeaveDays } satisfies Scenario
  };
}

export function monthScenario(): Scenario {
  const dates = Array.from({length: 28}, (_, i) => day(i)).filter(value =>
    value.startsWith("2026-02") && ![0,6].includes(new Date(`${value}T12:00:00Z`).getUTCDay()));
  assert.equal(dates.length,20);
  const workers: WorkerSpec[] = Array.from({length:30},(_,index) => ({
    code:`BSS-MJESEC-${String(index+1).padStart(2,"0")}`, name:`Ogledni mjesečni radnik ${String(index+1).padStart(2,"0")}`,
    annualLeaveAllowance:20, overrides:[]
  }));
  workers[0]!.overrides.push({dayOffset:4,action:"approveAnnualLeave"});
  workers[1]!.overrides.push({dayOffset:6,action:"omitDepartureThenApproveCorrection",correctedEnd:"16:00"},
    {dayOffset:15,action:"shortenShift",end:"15:30"});
  workers[2]!.overrides.push({dayOffset:2,action:"replayArrival"});
  workers[29]!.shift="Night";
  // A full Day or Night shift is 480 planned minutes less a 30-minute break.
  // Leave contributes no attendance minutes. The short shift loses 30 more.
  const minutes=30*20*(8*60-30)-(8*60-30)-30;
  assert.equal(minutes,269520);
  return {name:"month",dates,workers,minutes,leaveDays:1,updatedMinutes:minutes+30};
}

export function fixtureCsv(scenario: Scenario) {
  const columns=["Code","Name","Department","Shift","Days"];
  const rows=scenario.workers.map(w=>[w.code,w.name,"Department",w.shift??"Day",String(w.annualLeaveAllowance)]);
  assert.ok(rows.every(row=>row.every(value=>!/[;\n\r"]/.test(value) && !/^[=+@-]/.test(value))),"Only simple synthetic CSV values");
  return {columns,rows,csv:Buffer.from([columns,...rows].map(row=>row.join(";")).join("\n")+"\n")};
}

export function range(scenario: Scenario) {
  return scenario.name==="week"?{from:scenario.dates[0]!,to:scenario.dates.at(-1)!}:{from:"2026-02-01",to:"2026-02-28"};
}

// No DST transition occurs in these fixture dates. A captured time is modelled
// in the fixture's Zagreb winter timezone and transmitted as a normal UTC instant.
export function localTime(date: string, time: string, followingDay=false) {
  assert.match(date,/^2026-02-\d\d$/);
  const stamp=Date.parse(`${date}T${time}:00+01:00`);
  return new Date(stamp+(followingDay?86400000:0)).toISOString();
}
