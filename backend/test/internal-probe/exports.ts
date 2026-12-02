import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import ExcelJS from "exceljs";
import type { APIRequestContext } from "@playwright/test";
import type { AttendancePeriodView, ReportExportVerificationView, ReportExportView } from "../../src/services/contracts.js";
import { hash } from "./fixture.js";
import { json } from "./workflow.js";

export const periodPath="/attendance-periods/2026/2";
export async function transition(admin: APIRequestContext, action: "review" | "finalize" | "close" | "reopen",
  revision: string) {
  return json<AttendancePeriodView>(admin,"POST",`${periodPath}/${action}`,200,
    {reason:`Ogledni mjesec, korak ${action}`},{"If-Match":`"${revision}"`,"Idempotency-Key":randomUUID()});
}

type Format="csv"|"xlsx"|"pdf";
type Artifact={format: Format; id: string; bytes: Buffer; checksum: string; rowCount: number; officialMinutes: number};
async function download(api: APIRequestContext, id: string) {
  const response=await api.get(`/api/v1/report-exports/${id}/download`);
  assert.equal(response.status(),200);
  const bytes=await response.body();
  assert.equal(response.headers()["x-content-sha256"],hash(bytes));
  return bytes;
}

async function artifactTotals(format: Format, bytes: Buffer, workerCount: number, version: string, codes: string[]) {
  if(format==="pdf"){
    const txt=execFileSync("pdftotext",["-layout","-","-"],{input:bytes,encoding:"utf8"});
    const match=txt.match(/Ukupno redaka: (\d+)\s*·\s*Odrađeno: (\d+\.\d+) h/u);
    assert.ok(match,"PDF contains an independently readable total");
    assert.equal(Number(match[1]),workerCount);
    assert.ok(txt.includes(version.slice(0,12)));
    const lines=txt.split(/\r?\n/u).map(line=>line.trim());
    const minutes=codes.reduce((sum,code)=>{
      const rows=lines.filter(line=>line.startsWith(`${code} `));
      assert.equal(rows.length,1,`PDF has one row for ${code}`);
      const hours=rows[0]!.match(/(-?\d+\.\d+) h/u);
      assert.ok(hours,`PDF has a worked-hour value for ${code}`);
      return sum+Math.round(Number(hours[1])*60);
    },0);
    assert.equal(minutes,Math.round(Number(match[2])*60));
    return minutes;
  }
  const workbook=new ExcelJS.Workbook();
  if(format==="xlsx"){
    await workbook.xlsx.load(bytes as never);
    const sheet=workbook.getWorksheet("Izvještaj");
    assert.ok(sheet);
    const header=Array.from({length:sheet.columnCount},(_,i)=>sheet.getRow(4).getCell(i+1).text);
    const minutes=header.indexOf("Odrađeno")+1;
    const code=header.indexOf("Šifra")+1;
    assert.ok(minutes>0 && code>0);
    const actualCodes=Array.from({length:workerCount},(_,i)=>sheet.getRow(i+5).getCell(code).text);
    assert.deepEqual(actualCodes.sort(),[...codes].sort());
    assert.match(sheet.getRow(workerCount+6).getCell(1).text,new RegExp(`^Ukupno redaka: ${workerCount}$`));
    const meta=workbook.getWorksheet("Metapodaci");
    assert.ok(meta);
    const versionRow=meta.getRows(1,meta.rowCount)?.find(row=>row.getCell(1).text==="period_version_id");
    assert.equal(versionRow?.getCell(2).text,version);
    return Math.round(Array.from({length:workerCount},(_,i)=>Number(sheet.getRow(i+5).getCell(minutes).value))
      .reduce((sum,hours)=>sum+hours,0)*60);
  }
  const lines=bytes.toString("utf8").replace(/^\uFEFF/,"").split(/\r?\n/u);
  assert.ok(lines.includes(`# period_version_id;${version}`));
  const content=lines.filter(line=>line && !line.startsWith("# "));
  const sheet=await workbook.csv.read(Readable.from([content.join("\n")]),{parserOptions:{delimiter:";"}});
  const header=Array.from({length:sheet.columnCount},(_,i)=>sheet.getRow(1).getCell(i+1).text);
  const minutes=header.indexOf("Odrađeno")+1;
  const code=header.indexOf("Šifra")+1;
  assert.ok(minutes>0 && code>0);
  assert.equal(sheet.rowCount-1,workerCount);
  const actualCodes=Array.from({length:workerCount},(_,i)=>sheet.getRow(i+2).getCell(code).text);
  assert.deepEqual(actualCodes.sort(),[...codes].sort());
  return Array.from({length:workerCount},(_,i)=>Number(sheet.getRow(i+2).getCell(minutes).value))
    .reduce((sum,value)=>sum+value,0);
}

export async function exportVersion(api: APIRequestContext, version: string, snapshotChecksum: string,
  expectedMinutes: number, codes: string[]) {
  const results: Artifact[]=[];
  for(const format of ["csv","xlsx","pdf"] as const){
    const value=await json<ReportExportView>(api,"POST","/report-exports",202,{
      reportType:"monthly_summary",format,periodFrom:"2026-02-01",periodTo:"2026-02-28",periodVersionId:version
    });
    assert.equal(value.status,"ready");
    assert.equal(value.periodVersionId,version);
    assert.equal(value.officialMinutes,expectedMinutes);
    assert.equal(value.rowCount,codes.length);
    assert.equal(value.datasetChecksumSha256,snapshotChecksum);
    const bytes=await download(api,value.id);
    const checksum=hash(bytes);
    assert.equal(value.checksumSha256,checksum);
    assert.equal(await artifactTotals(format,bytes,codes.length,version,codes),expectedMinutes);
    const receipt=await json<ReportExportVerificationView>(api,"GET",`/report-exports/${value.id}/verification`);
    assert.equal(receipt.periodVersionId,version);
    assert.equal(receipt.verified,true);
    assert.equal(receipt.datasetChecksumSha256,snapshotChecksum);
    results.push({format,id:value.id,bytes,checksum,rowCount:value.rowCount,officialMinutes:value.officialMinutes});
  }
  return results;
}

export async function assertRetainedExports(api: APIRequestContext, before: Artifact[]) {
  for(const original of before){
    assert.ok((await download(api,original.id)).equals(original.bytes),`Original ${original.format} artifact retained with the same bytes`);
  }
}
