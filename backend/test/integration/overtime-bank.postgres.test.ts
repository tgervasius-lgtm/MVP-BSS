import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer } from "node:net";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { loadConfig } from "../../src/config.js";
import { migrateUp } from "../../src/db/migrate.js";
import { buildApp } from "../../src/http/app.js";
import { hashPassword } from "../../src/security/passwords.js";
import type { LeaveRequestView, OvertimeBankView } from "../../src/services/contracts.js";
import { PgAuthService } from "../../src/services/pg-auth-service.js";
import { PgMvpService } from "../../src/services/pg-mvp-service.js";
import { PgOvertimeBankService } from "../../src/services/pg-overtime-bank-service.js";
import { createPostgresFixture } from "../helpers/postgres-fixture.js";

const databaseUrl = process.env.BSS_TEST_DATABASE_URL;
const required = process.env.BSS_REQUIRE_POSTGRES_TESTS === "true";
const on = (startDate: string, overtimeMinutes?: number) => ({
  typeCode: "overtime_time_off", startDate, endDate: startDate, overtimeMinutes
});

test("approved overtime is reserved, charged once, scoped and returned on an authorized reversal", { skip: !databaseUrl && !required }, async (t) => {
  assert.ok(databaseUrl);
  const fixture = await createPostgresFixture(databaseUrl, "overtime", 8);
  t.after(fixture.dispose);
  const { owner, appPool, role, databaseName } = fixture;
  await migrateUp(owner, "022_web_attendance");
  const id = async (sql: string, params: unknown[]) => (await owner.query<{ id: string }>(sql, params)).rows[0]!.id;
  const password = randomBytes(22).toString("base64url");
  const hash = await hashPassword(password);
  const organizationId = await id("INSERT INTO organizations (name,timezone) VALUES ($1,'Europe/Zagreb') RETURNING id", ["Ogledno konto"]);
  const department = async (name: string) => id("INSERT INTO departments (organization_id,name) VALUES ($1,$2) RETURNING id", [organizationId,name]);
  const scopedDepartment = await department("Pogon");
  const otherDepartment = await department("Ured");
  const shift = await id(
    "INSERT INTO shifts (organization_id,name,start_time,end_time,break_minutes,tolerance_minutes) VALUES ($1,'Jutarnja','08:00','16:00',0,5) RETURNING id",
    [organizationId]
  );
  const worker = async (code: string, dept: string) => {
    const workerId = await id(
      "INSERT INTO workers (organization_id,code,name,department_id,shift_id) VALUES ($1,$2,$2,$3,$4) RETURNING id",
      [organizationId,code,dept,shift]
    );
    await owner.query("UPDATE worker_shift_assignments SET effective_from = '2026-01-01' WHERE worker_id = $1", [workerId]);
    return workerId;
  };
  await owner.query("UPDATE shift_configuration_versions SET effective_from = '2026-01-01' WHERE shift_id = $1", [shift]);
  const workerId = await worker("M1", scopedDepartment);
  const otherWorkerId = await worker("M2", otherDepartment);
  const user = async (key: string, roleName: string, linkedWorker: string | null = null, dept?: string) => {
    const email = `${key}@ot-ogled.example.test`;
    const userId = await id(
      "INSERT INTO users (organization_id,email,password_hash,role,status,worker_id) VALUES ($1,$2,$3,$4,'active',$5) RETURNING id",
      [organizationId,email,hash,roleName,linkedWorker]
    );
    if (dept) await owner.query(
      "INSERT INTO user_department_scopes (organization_id,user_id,department_id) VALUES ($1,$2,$3)", [organizationId,userId,dept]
    );
    return email;
  };
  const adminEmail = await user("admin", "admin");
  const managerEmail = await user("manager", "manager", null, scopedDepartment);
  const unrelatedEmail = await user("unrelated", "manager", null, otherDepartment);
  const workerEmail = await user("worker", "worker", workerId);
  const legacy = await id(
    "INSERT INTO leave_requests (organization_id,worker_id,leave_type,start_date,end_date,working_days) VALUES ($1,$2,'free_day','2026-12-15','2026-12-15',1) RETURNING id",
    [organizationId,workerId]
  );
  await migrateUp(owner);
  const grants = (await readFile(new URL("../../deploy/runtime-grants.sql", import.meta.url), "utf8"))
    .split("\n").filter((line) => !line.trimStart().startsWith("\\")).join("\n")
    .replaceAll(":DBNAME", databaseName).replaceAll(':"runtime_role"', role);
  await owner.query(grants);
  assert.deepEqual((await owner.query("SELECT leave_type, overtime_minutes FROM leave_requests WHERE id = $1", [legacy])).rows,
    [{ leave_type: "free_day", overtime_minutes: null }]);
  assert.equal((await appPool.query("SELECT count(*)::int AS count FROM overtime_settlements")).rows[0].count, 0);

  const browserPath = process.env.BSS_WEB_ATTENDANCE_BROWSER;
  const socket = createServer();
  await new Promise<void>((complete, fail) => socket.once("error", fail).listen(0, "127.0.0.1", complete));
  const address = socket.address();
  assert.ok(address && typeof address !== "string");
  await new Promise<void>((complete, fail) => socket.close(error => error ? fail(error) : complete()));
  const origin = `http://127.0.0.1:${address.port}`;
  const config = loadConfig({
    NODE_ENV: "test", LOG_LEVEL: "silent", DATABASE_URL: fixture.appUrl.href, PUBLIC_ORIGIN: origin,
    ...(browserPath ? { FRONTEND_ROOT: fileURLToPath(new URL("../../../dist", import.meta.url)) } : {})
  });
  const app = await buildApp({
    config, logger: false, authService: new PgAuthService(appPool, config), phaseAService: new PgMvpService(appPool, config),
    overtimeBank: new PgOvertimeBankService(appPool)
  });
  t.after(() => app.close());
  const login = async (email: string) => {
    const response = await app.inject({ method: "POST", url: "/api/v1/auth/login", headers: { origin }, payload: { email, password } });
    assert.equal(response.statusCode, 200, response.body);
    assert.equal(response.json().organization.overtimeBankEnabled, true);
    const cookie = response.cookies.find((item) => item.name === "bss_session")?.value;
    assert.ok(cookie);
    return cookie;
  };
  const [admin, manager, unrelated, employee] = await Promise.all([
    login(adminEmail), login(managerEmail), login(unrelatedEmail), login(workerEmail)
  ]);
  const send = (cookie: string, method: "GET" | "POST", path: string, payload?: object, revision?: string) => app.inject({
    method, url: `/api/v1${path}`, headers: { origin, ...(revision ? { "if-match": `"${revision}"` } : {}) },
    cookies: { bss_session: cookie }, ...(payload ? { payload } : {})
  });
  const assertStatus = (response: Awaited<ReturnType<typeof send>>, expected: number) => assert.equal(response.statusCode, expected, response.body);
  const bankPath = `/workers/${workerId}/overtime-bank`;
  const settlementPath = `/workers/${workerId}/overtime-settlements`;
  const bank = async (): Promise<OvertimeBankView> => {
    const response = await send(employee, "GET", bankPath);
    assertStatus(response, 200);
    return response.json();
  };
  const credit = { approvalReference: "ODL-12", minutes: 720, disposition: "time_off" };
  assertStatus(await send(employee, "GET", `/workers/${otherWorkerId}/overtime-bank`), 403);
  assertStatus(await send(manager, "POST", settlementPath, credit), 403);
  assertStatus(await send(unrelated, "GET", bankPath), 403);
  assertStatus(await send(employee, "POST", "/leave-requests", on("2026-12-07")), 409);

  const recorded = await send(admin, "POST", settlementPath, credit);
  const duplicate = await send(admin, "POST", settlementPath, { ...credit, approvalReference: " odl-12 " });
  assertStatus(recorded, 200);
  assertStatus(duplicate, 200);
  assert.equal(recorded.json().id, duplicate.json().id);
  assertStatus(await send(admin, "POST", settlementPath, { ...credit, disposition: "paid" }), 409);
  assertStatus(await send(admin, "POST", settlementPath, { approvalReference: "ODL-PAID", minutes: 120, disposition: "paid" }), 200);
  assert.equal((await bank()).creditedMinutes, 720);

  const candidates = await Promise.all(["2026-12-07", "2026-12-08"].map((date) => send(employee, "POST", "/leave-requests", on(date))));
  assert.deepEqual(candidates.map((item) => item.statusCode).sort(), [201,409]);
  const before = candidates.find((item) => item.statusCode === 201)!.json<LeaveRequestView>();
  assert.equal(before.workingDays, 1);
  assert.equal(before.overtimeMinutes, 480);
  assert.equal((await bank()).balanceMinutes, 720);
  assert.equal((await bank()).reservedMinutes, 480);
  assert.equal((await bank()).availableMinutes, 240);
  const approvePath = `/leave-requests/${before.id}/approve`;
  assertStatus(await send(unrelated, "POST", approvePath, {}, before.revision), 403);
  const approvals = await Promise.all(Array.from({ length: 2 }, () => send(manager, "POST", approvePath, {}, before.revision)));
  assert.deepEqual(approvals.map((item) => item.statusCode).sort(), [200,409]);
  const approved = approvals.find((item) => item.statusCode === 200)!.json<LeaveRequestView>();
  const after = await bank();
  assert.deepEqual([after.usedMinutes,after.balanceMinutes,after.reservedMinutes,after.availableMinutes], [480,240,0,240]);

  const report = await send(admin, "POST", "/report-previews", {
    reportType: "approved_absences", periodFrom: "2026-12-01", periodTo: "2026-12-31"
  });
  assertStatus(report, 200);
  assert.equal(report.json().rows.find((item: { typeCode: string }) => item.typeCode === "overtime_time_off")?.overtimeMinutes, 480);
  const half = await send(employee, "POST", "/leave-requests", on("2026-12-10", 120));
  assertStatus(half, 201);
  const partial = half.json<LeaveRequestView>();
  assert.equal(partial.workingDays, 0);
  assert.equal((await bank()).availableMinutes, 120);
  assertStatus(await send(employee, "POST", `/leave-requests/${partial.id}/cancel`, undefined, partial.revision), 200);
  assert.equal((await bank()).availableMinutes, 240);

  const revoked = await send(manager, "POST", `/leave-requests/${approved.id}/revoke-overtime`, { note: "Termin je promijenjen." }, approved.revision);
  assertStatus(revoked, 200);
  assert.equal(revoked.json().status, "cancelled");
  assert.equal((await bank()).balanceMinutes, 720);
  const reasons = (await owner.query("SELECT action FROM audit_events WHERE entity_id = $1 ORDER BY occurred_at", [approved.id])).rows.map((entry) => entry.action);
  assert.deepEqual(reasons, ["leave_request.create","leave_request.approved","leave_request.cancelled"]);

  await t.test("the worker can request two hours from the real browser and see the bank decrease on approval", { skip: !browserPath }, async () => {
    assert.ok(browserPath);
    await app.listen({ host: "127.0.0.1", port: address.port });
    const { chromium } = await import("@playwright/test");
    const browser = await chromium.launch({ executablePath: browserPath, headless: true, args: ["--no-sandbox"] });
    try {
      const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
      await page.goto(origin);
      const email = page.locator("#loginEmail");
      await email.fill(workerEmail);
      await page.locator("#loginPassword").fill(password);
      await page.locator('[data-bss-action="login()"]').click();
      await page.getByRole("button", { name: "Novi zahtjev" }).first().click();
      await page.locator("#vacType").selectOption({ label: "Korištenje prekovremenih" });
      await page.locator("#vacOvertimeUnit").selectOption("hours");
      await page.locator("#vacOvertimeHours").fill("2");
      const date = new Date(Date.now() + 2 * 86_400_000);
      while (date.getUTCDay() === 0 || date.getUTCDay() === 6) date.setUTCDate(date.getUTCDate() + 1);
      await page.locator("#vacStart").evaluate((input: HTMLInputElement, value) => {
        input.value = value;
        input.dispatchEvent(new Event("change", { bubbles: true }));
      }, date.toISOString().slice(0,10));
      assert.equal(await page.getByLabel("Do — dan").isVisible(), false);
      for (const width of [360,390,1366]) {
        await page.setViewportSize({ width, height: 844 });
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
      }
      const [created] = await Promise.all([
        page.waitForResponse(response => response.url().endsWith("/api/v1/leave-requests") && response.request().method() === "POST"),
        page.getByRole("button", { name: "Pošalji zahtjev" }).click()
      ]);
      assert.equal(created.status(),201,await created.text());
      const item = await created.json() as LeaveRequestView;
      assert.equal(item.overtimeMinutes,120);
      await page.locator("#submittedLeaveRequest").waitFor({ state: "visible" });
      assert.deepEqual([(await bank()).balanceMinutes,(await bank()).reservedMinutes],[720,120]);
      assertStatus(await send(manager,"POST",`/leave-requests/${item.id}/approve`,{},item.revision),200);
      assert.deepEqual([(await bank()).balanceMinutes,(await bank()).reservedMinutes],[600,0]);
    } finally { await browser.close(); }
  });
});
