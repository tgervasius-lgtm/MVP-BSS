import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer } from "node:net";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import pg from "pg";
import { loadConfig } from "../../src/config.js";
import { migrateDown, migrateUp } from "../../src/db/migrate.js";
import { buildApp } from "../../src/http/app.js";
import { signDeviceRequest } from "../../src/security/device-signature.js";
import { hashPassword } from "../../src/security/passwords.js";
import { hashRfidUid } from "../../src/security/rfid.js";
import { signTerminalAcknowledgement } from "../../src/security/terminal-acknowledgement.js";
import type {
  AttendancePageView, AttendancePeriodView, CorrectionDecisionView, CorrectionRequestView,
  ReportExportView, ReportPreviewView, TerminalEventBatchView, TerminalEventWrite, TerminalPairView
} from "../../src/services/contracts.js";
import { PgAuthService } from "../../src/services/pg-auth-service.js";
import { PgMvpService } from "../../src/services/pg-mvp-service.js";
import { PgWebAttendanceService, type WebAttendanceWrite } from "../../src/services/pg-web-attendance-service.js";
import { createPostgresFixture, rewindMigrationsTo } from "../helpers/postgres-fixture.js";

const databaseUrl = process.env.BSS_TEST_DATABASE_URL;
const required = process.env.BSS_REQUIRE_POSTGRES_TESTS === "true";
const prefix = "/api/v1";
const webPath = "/me/web-attendance";
const prior = "2026-01-01T00:00:00.000Z";
const day = "2026-02-10";
const night = "2026-02-28";
const start = `${day}T07:00:00.000Z`;
const end = `${day}T15:00:00.000Z`;
const february = { reportType: "monthly_summary", periodFrom: "2026-02-01", periodTo: night } as const;

type Receipt = { eventId: string; eventType: WebAttendanceWrite["eventType"]; workDate: string; recordedAt: string };
type Account = { id: string; email: string; password: string; workerId: string | null };
type WebState = {
  enabled: boolean;
  nextAction?: WebAttendanceWrite["eventType"] | null;
  workDate?: string;
  locked?: boolean;
  binding?: string;
  receipt: Receipt | null;
};

async function portForBrowser() {
  const server = createServer();
  await new Promise<void>((complete, fail) => {
    server.once("error", fail);
    server.listen(0, "127.0.0.1", complete);
  });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  await new Promise<void>((complete, fail) => server.close(error => error ? fail(error) : complete()));
  return address.port;
}

async function seed(owner: pg.Client, password: string) {
  const hash = await hashPassword(password);
  const id = async (sql: string, values: unknown[]) => (await owner.query<{ id: string }>(sql, values)).rows[0]!.id;
  async function company(label: string, enabled: boolean) {
    const org = await id("INSERT INTO organizations (name, timezone, web_attendance_enabled) VALUES ($1,'Europe/Zagreb',$2) RETURNING id",
      [`BSS Ogled ${label}`, enabled]);
    const department = await id("INSERT INTO departments (organization_id, name) VALUES ($1,'Ogledni odjel') RETURNING id", [org]);
    const shifts = (await owner.query<{ id: string }>(
      `INSERT INTO shifts (organization_id, name, start_time, end_time, break_minutes, tolerance_minutes)
       VALUES ($1,'Jutarnja','08:00','16:00',30,5), ($1,'Noćna','22:00','06:00',30,5) RETURNING id`, [org])).rows;
    await owner.query("UPDATE organization_timezone_versions SET effective_from = $2 WHERE organization_id = $1", [org, prior]);
    await owner.query("UPDATE shift_configuration_versions SET effective_from = $2 WHERE organization_id = $1", [org, prior]);

    async function user(role: "admin" | "manager" | "worker", code: string = role, nights = false): Promise<Account> {
      const workerId = role === "worker" ? await id(
        "INSERT INTO workers (organization_id, code, name, department_id, shift_id) VALUES ($1,$2,$3,$4,$5) RETURNING id",
        [org, code, `Ogledni radnik ${code}`, department, shifts[nights ? 1 : 0]!.id]
      ) : null;
      if (workerId) {
        for (const table of ["worker_shift_assignments", "worker_department_assignments", "worker_status_versions"]) {
          await owner.query(`UPDATE ${table} SET effective_from = $2 WHERE worker_id = $1`, [workerId, prior]);
        }
      }
      const email = `${code.toLowerCase()}-${label}@ogled.example.test`;
      const userId = await id("INSERT INTO users (organization_id,email,password_hash,role,status,worker_id) VALUES ($1,$2,$3,$4,'active',$5) RETURNING id",
        [org, email, hash, role, workerId]);
      if (role === "manager") await owner.query(
        "INSERT INTO user_department_scopes (organization_id,user_id,department_id) VALUES ($1,$2,$3)", [org, userId, department]);
      return { id: userId, email, password, workerId };
    }
    return { org, user, admin: await user("admin"), manager: await user("manager") };
  }
  const web = await company("web", true);
  const terminal = await company("terminal", false);
  return {
    web, terminal, daily: await web.user("worker", "WEB-DAY"),
    overnight: await web.user("worker", "WEB-NIGHT", true), peer: await web.user("worker", "WEB-PEER"),
    foreign: await terminal.user("worker", "TERMINAL-DAY")
  };
}

test("online worker shift and signed terminal coexist on an isolated PostgreSQL candidate", { skip: !databaseUrl && !required }, async (t) => {
  assert.ok(databaseUrl);
  const fixture = await createPostgresFixture(databaseUrl, "web_attendance", 6);
  t.after(fixture.dispose);
  const { owner, appPool, role, databaseName } = fixture;
  await migrateUp(owner);
  const grants = (await readFile(new URL("../../deploy/runtime-grants.sql", import.meta.url), "utf8"))
    .split("\n").filter(line => !line.trimStart().startsWith("\\")).join("\n")
    .replaceAll(":DBNAME", databaseName).replaceAll(':"runtime_role"', role);
  await owner.query(grants);
  assert.deepEqual((await appPool.query(
    "SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user")).rows,
    [{ rolsuper: false, rolbypassrls: false }]);
  const { web, terminal, daily, overnight, peer, foreign } = await seed(owner, randomBytes(24).toString("base64url"));

  let instant = start;
  const browser = process.env.BSS_WEB_ATTENDANCE_BROWSER;
  const port = browser ? await portForBrowser() : 3000;
  const origin = `http://127.0.0.1:${port}`;
  const frontend = fileURLToPath(new URL("../../../dist", import.meta.url));
  const config = loadConfig({
    NODE_ENV: "test", LOG_LEVEL: "silent", DATABASE_URL: fixture.appUrl.href, PUBLIC_ORIGIN: origin,
    ...(browser ? { FRONTEND_ROOT: resolve(frontend) } : {}), TERMINAL_ACTIVATION_CODE: randomUUID()
  });
  const app = await buildApp({
    config, logger: false, authService: new PgAuthService(appPool, config),
    phaseAService: new PgMvpService(appPool, config), webAttendance: new PgWebAttendanceService(appPool, () => new Date(instant))
  });
  t.after(() => app.close());
  if (browser) await app.listen({ host: "127.0.0.1", port });

  let nextAddress = 2;
  async function login(account: Account, enabled: boolean) {
    const remoteAddress = `127.0.0.${nextAddress++}`;
    const response = await app.inject({
      method: "POST", url: prefix + "/auth/login", headers: { origin }, remoteAddress,
      payload: { email: account.email, password: account.password }
    });
    assert.equal(response.statusCode, 200, response.body);
    const binding = response.json().organization.webAttendanceBinding;
    if (enabled) assert.match(binding, /^[0-9a-f]{64}$/);
    else assert.equal(binding, undefined);
    const cookie = response.cookies.find(item => item.name === "bss_session")?.value;
    assert.ok(cookie);
    return { cookie, remoteAddress, binding: binding as string | undefined };
  }
  type Session = Awaited<ReturnType<typeof login>>;
  async function call<U>(session: Session | null, method: "GET" | "POST", path: string, code: number,
    payload?: object, headers?: Record<string, string>): Promise<U> {
    const response = await app.inject({
      method, url: prefix + path,
      headers: { origin, ...headers }, ...(payload ? { payload } : {}),
      ...(session ? { cookies: { bss_session: session.cookie }, remoteAddress: session.remoteAddress } : {})
    });
    assert.equal(response.statusCode, code, `${method} ${path}: ${response.body}`);
    assert.equal(response.headers["cache-control"], "no-store, private");
    return response.json<U>();
  }
  const bindings = new Map<string, string>();
  async function punch(session: Session, eventType: WebAttendanceWrite["eventType"], expectedWorkDate: string,
    key: string, code = 200) {
    return call<Receipt>(session, "POST", webPath, code, { eventType, expectedWorkDate, expectedBinding: bindings.get(session.cookie) ?? "0".repeat(64) }, { "Idempotency-Key": key });
  }
  async function own(session: Session, account: Account, from: string = february.periodFrom, to: string = february.periodTo) {
    return (await call<AttendancePageView>(session, "GET", `/workers/${account.workerId}/attendance?from=${from}&to=${to}`, 200)).items;
  }
  async function report(session: Session, workerId?: string) {
    return call<ReportPreviewView>(session, "POST", "/report-previews", 200,
      { ...february, ...(workerId ? { workerId } : {}) });
  }
  const dailySession = await login(daily, true);
  const nightSession = await login(overnight, true);
  const peerSession = await login(peer, true);
  const foreignSession = await login(foreign, false);
  const webManager = await login(web.manager, false);
  const webAdmin = await login(web.admin, false);
  const terminalAdmin = await login(terminal.admin, false);
  const terminalManager = await login(terminal.manager, false);
  for (const session of [dailySession, nightSession, peerSession]) {
    const { binding } = await call<WebState>(session, "GET", webPath, 200);
    assert.equal(binding, session.binding);
    assert.ok(binding);
    bindings.set(session.cookie, binding);
  }

  let arrival: Receipt;
  const firstKey = randomUUID();
  await t.test("identity, origin, explicit order, concurrent clicks and lost response receipt", async () => {
    await call(null, "GET", webPath, 401);
    await call(webManager, "GET", webPath, 403);
    await punch(webManager, "check_in", day, randomUUID(), 403);
    await punch(foreignSession, "check_in", day, randomUUID(), 403);
    await call(dailySession, "POST", webPath, 403, { eventType: "check_in", expectedWorkDate: day },
      { origin: "http://different.example.test", "Idempotency-Key": randomUUID() });
    await call(dailySession, "POST", webPath, 422, {
      eventType: "check_in", expectedWorkDate: day, expectedBinding: bindings.get(dailySession.cookie),
      occurredAt: start, workerId: foreign.workerId,
      organizationId: terminal.org, captureSource: "terminal"
    }, { "Idempotency-Key": randomUUID() });
    const initial = await call<WebState>(dailySession, "GET", webPath, 200);
    assert.equal(initial.nextAction, "check_in");
    assert.equal(initial.workDate, day);
    await call(dailySession, "POST", webPath, 409, {
      eventType: "check_in", expectedWorkDate: day, expectedBinding: bindings.get(peerSession.cookie)
    }, { "Idempotency-Key": randomUUID() });
    await punch(dailySession, "check_out", day, randomUUID(), 409);
    const writes = await Promise.all([
      punch(dailySession, "check_in", day, firstKey), punch(dailySession, "check_in", day, firstKey)
    ]);
    arrival = writes[0]!;
    assert.deepEqual(writes, [arrival, arrival]);
    assert.equal(arrival.recordedAt, start);
    const pending = await call<WebState>(dailySession, "GET", `${webPath}?requestKey=${firstKey}`, 200);
    assert.deepEqual(pending.receipt, arrival);
    assert.equal(pending.nextAction, "check_out");
    await punch(dailySession, "check_in", day, randomUUID(), 409);
    await punch(dailySession, "check_out", day, firstKey, 409);
    const foreignRead = await call<WebState>(foreignSession, "GET", `${webPath}?requestKey=${firstKey}`, 200);
    assert.deepEqual(foreignRead, { enabled: false, receipt: null });
    assert.equal((await call<WebState>(peerSession, "GET", `${webPath}?requestKey=${firstKey}`, 200)).receipt, null);
    await call(peerSession, "GET", `/workers/${daily.workerId}/attendance?from=${day}&to=${day}`, 403);
    assert.equal((await report(terminalManager, daily.workerId!)).totals.rowCount, 0);
  });

  await t.test("full daytime shift, common calculations, same-tenant report and raw evidence", async () => {
    instant = end;
    await punch(dailySession, "check_out", "2026-02-09", randomUUID(), 409);
    const keys = [randomUUID(), randomUUID()];
    const checkouts = await Promise.all(keys.map(key => app.inject({
      method: "POST", url: prefix + webPath, cookies: { bss_session: dailySession.cookie },
      remoteAddress: dailySession.remoteAddress, headers: { origin, "Idempotency-Key": key },
      payload: { eventType: "check_out", expectedWorkDate: day, expectedBinding: dailySession.binding }
    })));
    assert.deepEqual(checkouts.map(result => result.statusCode).sort(), [200, 409]);
    const acceptedIndex = checkouts.findIndex(result => result.statusCode === 200);
    const saved = checkouts[acceptedIndex]!.json<Receipt>();
    assert.equal(saved.recordedAt, end);
    assert.deepEqual(await punch(dailySession, "check_out", day, keys[acceptedIndex]!), saved);
    const [row] = await own(dailySession, daily);
    assert.ok(row);
    assert.deepEqual([row.checkIn, row.checkOut, row.workedMinutes, row.plannedMinutes, row.source],
      [start, end, 450, 450, "web"]);
    assert.deepEqual(row.provenance.sourceEventIds, [arrival.eventId, saved.eventId]);
    assert.equal((await report(webManager, daily.workerId!)).totals.workedMinutes, 450);
    const evidence = await owner.query(
      `SELECT count(*)::int AS events,
        count(*) FILTER (WHERE capture_source='web' AND terminal_id IS NULL AND web_user_id=$2)::int AS web_events
       FROM attendance_events WHERE worker_id=$1`, [daily.workerId, daily.id]);
    assert.deepEqual(evidence.rows, [{ events: 2, web_events: 2 }]);
    assert.equal((await owner.query(
      "SELECT count(*)::int AS n FROM audit_events WHERE actor_id=$1 AND action LIKE 'attendance.web.%'", [daily.id])).rows[0].n, 2);
    t.diagnostic("Day shift expected=450 min, Moji sati API=450 min, manager report=450 min");
  });

  await t.test("overnight beyond shift end and month boundary stays on the day of arrival", async () => {
    instant = "2026-02-28T21:00:00.000Z";
    await punch(nightSession, "check_in", night, randomUUID());
    instant = "2026-03-01T05:15:00.000Z";
    const current = await call<WebState>(nightSession, "GET", webPath, 200);
    assert.deepEqual([current.workDate, current.nextAction], [night, "check_out"]);
    await punch(nightSession, "check_out", night, randomUUID());
    const [row] = await own(nightSession, overnight);
    assert.ok(row);
    assert.deepEqual([row.workDate, row.workedMinutes, row.balanceMinutes, row.source], [night, 465, 15, "web"]);
    assert.deepEqual(await own(nightSession, overnight, "2026-03-01", "2026-03-07"), []);
    assert.equal((await report(webManager)).totals.workedMinutes, 915);
    t.diagnostic("Overnight shift expected=465 min, actual=465 min, worked date=2026-02-28; February before correction=915 min");
  });

  await t.test("parallel terminal tenant, terminal signing and channel exclusivity", async () => {
    const pair = { activationCode: config.terminalActivationCode, name: "Ogledni terminal", location: "Izdvojena proba" };
    await call(webAdmin, "POST", "/terminals/pair", 409, pair);
    const uid = randomBytes(16).toString("hex");
    await call(terminalAdmin, "POST", `/workers/${foreign.workerId}/rfid-cards`, 201, { uid, validFrom: prior });
    const paired = await call<TerminalPairView>(terminalAdmin, "POST", "/terminals/pair", 201, pair);
    await owner.query("UPDATE terminal_credentials SET valid_from=$1 WHERE terminal_id=$2", [prior, paired.terminal.id]);
    const events = [start, end].map((occurredAt, index): TerminalEventWrite => {
      const payload = {
        deviceEventId: randomUUID(), sequence: index + 1, occurredAt, acknowledgedAt: occurredAt,
        acknowledgementKeyId: paired.acknowledgementKey.id, acknowledgementKeyVersion: paired.acknowledgementKey.version,
        eventType: index === 0 ? "check_in" as const : "check_out" as const,
        cardUidHash: hashRfidUid(uid, config.rfidUidPepper).toString("hex"),
        clockStatus: "trusted" as const, deviceClockOffsetSeconds: 0
      };
      return { ...payload, acknowledgementSignature: signTerminalAcknowledgement(paired.deviceCredential, paired.terminal.id, payload) };
    });
    const path = prefix + "/terminal/v1/events/batch";
    const send = async (batch: TerminalEventWrite[]) => {
      const timestamp = new Date().toISOString();
      const nonce = randomUUID();
      const body = Buffer.from(JSON.stringify({ batchId: randomUUID(), sentAt: timestamp, events: batch }));
      const result = await app.inject({ method: "POST", url: path, payload: body, headers: {
        "Content-Type": "application/json", "x-bss-device-id": paired.terminal.id, "x-bss-timestamp": timestamp,
        "x-bss-nonce": nonce, "x-bss-signature": signDeviceRequest(paired.deviceCredential, { method: "POST", path, body, timestamp, nonce })
      } });
      assert.equal(result.statusCode, 200, result.body);
      return result.json<TerminalEventBatchView>().results.map(item => item.status);
    };
    assert.deepEqual(await send(events), ["synced", "synced"]);
    assert.deepEqual(await send([events[0]!]), ["duplicate"]);
    const [row] = await own(foreignSession, foreign);
    assert.deepEqual([row?.source, row?.workedMinutes], ["terminal", 450]);
    assert.equal((await report(terminalManager)).totals.workedMinutes, 450);
    assert.equal((await report(webManager, foreign.workerId!)).totals.rowCount, 0);
  });

  await t.test("web correction, locked month and retained export receipts", async () => {
    const [before] = await own(dailySession, daily);
    assert.ok(before);
    const request = await call<CorrectionRequestView>(dailySession, "POST", "/correction-requests", 201, {
      attendanceDayId: before.id, newCheckIn: start, newCheckOut: `${day}T15:15:00.000Z`, reason: "Ogledna korekcija odlaska"
    });
    const approved = await call<CorrectionDecisionView>(webManager, "POST", `/correction-requests/${request.id}/approve`,
      200, { note: "Potvrđeno u oglednoj evidenciji" }, { "If-Match": `"${request.revision}"` });
    assert.equal(approved.attendanceDay.workedMinutes, 465);
    assert.equal(approved.attendanceDay.source, "approved_correction");
    assert.deepEqual(approved.attendanceDay.provenance.sourceEventIds, before.provenance.sourceEventIds);
    assert.equal((await report(webManager)).totals.workedMinutes, 930);

    async function closeAndExport(session: Session, expected: number, rows: number) {
      let revision = "0";
      let period: AttendancePeriodView | undefined;
      for (const stage of ["review", "finalize", "close"]) {
        period = await call<AttendancePeriodView>(session, "POST", `/attendance-periods/2026/2/${stage}`, 200,
          { reason: "Ogledna provjera mjesečnog zaključavanja" },
          { "If-Match": `"${revision}"`, "Idempotency-Key": randomUUID() });
        revision = period.revision;
      }
      assert.equal(period?.status, "closed");
      assert.ok(period.datasetVersion);
      const files = [];
      for (const format of ["csv", "xlsx", "pdf"] as const) {
        const output: ReportExportView = await call<ReportExportView>(session, "POST", "/report-exports", 202,
          { ...february, format, periodVersionId: period.datasetVersion });
        assert.deepEqual([output.status, output.officialMinutes, output.rowCount], ["ready", expected, rows]);
        assert.equal(output.datasetChecksumSha256, period.datasetChecksumSha256);
        const artifact = await app.inject({ method: "GET", url: `${prefix}/report-exports/${output.id}/download`,
          cookies: { bss_session: session.cookie }, remoteAddress: session.remoteAddress });
        assert.equal(artifact.statusCode, 200, artifact.body);
        const checksum = createHash("sha256").update(artifact.rawPayload).digest("hex");
        assert.equal(checksum, output.checksumSha256);
        files.push({ format, checksum });
      }
      return files;
    }
    const webFiles = await closeAndExport(webAdmin, 930, 2);
    const terminalFiles = await closeAndExport(terminalAdmin, 450, 1);
    t.diagnostic(`Closed exports: web 930 min (${webFiles.length} files), terminal 450 min (${terminalFiles.length} files)`);
    instant = `${day}T07:00:00.000Z`;
    assert.equal((await call<WebState>(peerSession, "GET", webPath, 200)).locked, true);
    await punch(peerSession, "check_in", day, randomUUID(), 409);
    assert.deepEqual(await punch(dailySession, "check_in", day, firstKey), arrival);
  });

  await t.test("desktop and narrow touch browser use the real login and recover from both response-loss cases",
    { skip: !browser }, async () => {
      const { proveWebAttendanceInChromium } = await import("../helpers/web-attendance-browser.js");
      await proveWebAttendanceInChromium(browser!, origin, daily, overnight, value => { instant = value; });
      const rows = await own(dailySession, daily, "2026-03-01", "2026-03-31");
      assert.deepEqual(rows.map(row => [row.workDate, row.workedMinutes]), [["2026-03-11", 450], ["2026-03-10", 450]]);
      const rollover = await own(nightSession, overnight, "2026-12-01", "2026-12-31");
      assert.deepEqual(rollover.map(row => [row.workDate, row.workedMinutes]), [["2026-12-31", 465]]);
    });

  await t.test("disabling web writes preserves original receipts, attendance and exclusive channel", async () => {
    await owner.query("UPDATE organizations SET web_attendance_enabled=false WHERE id=$1", [web.org]);
    const priorReceipt = await call<WebState>(dailySession, "GET", `${webPath}?requestKey=${firstKey}`, 200);
    assert.deepEqual(priorReceipt, { enabled: false, receipt: arrival });
    await punch(peerSession, "check_in", day, randomUUID(), 403);
    await call(webAdmin, "POST", "/terminals/pair", 409, {
      activationCode: config.terminalActivationCode, name: "Ogledni terminal", location: "Izdvojena proba"
    });
    assert.equal((await report(webManager)).totals.workedMinutes, 930);
    const previous = process.env.BSS_ALLOW_DOWN_MIGRATIONS;
    process.env.BSS_ALLOW_DOWN_MIGRATIONS = "true";
    try {
      await rewindMigrationsTo(owner, "022");
      await assert.rejects(migrateDown(owner), { code: "23502" }, "Cannot downgrade and lose accepted web events");
    } finally {
      if (previous === undefined) delete process.env.BSS_ALLOW_DOWN_MIGRATIONS;
      else process.env.BSS_ALLOW_DOWN_MIGRATIONS = previous;
    }
    assert.equal((await call<WebState>(dailySession, "GET", `${webPath}?requestKey=${firstKey}`, 200)).receipt?.eventId, arrival.eventId);
  });
});

test("migration upgrades a PostgreSQL copy with terminal data and rolls back only before web use",
  { skip: !databaseUrl && !required }, async (t) => {
    assert.ok(databaseUrl);
    const source = await createPostgresFixture(databaseUrl, "web_base_copy");
    t.after(source.dispose);
    const previous = process.env.BSS_ALLOW_DOWN_MIGRATIONS;
    process.env.BSS_ALLOW_DOWN_MIGRATIONS = "true";
    t.after(() => {
      if (previous === undefined) delete process.env.BSS_ALLOW_DOWN_MIGRATIONS;
      else process.env.BSS_ALLOW_DOWN_MIGRATIONS = previous;
    });
    const sql = source.owner;
    await migrateUp(sql, "021_annual_leave_decision_dates");
    const eventId = randomUUID();
    await sql.query(`
      WITH o AS (INSERT INTO organizations (name) VALUES ('Stari terminalski ogled') RETURNING id),
        device AS (
          INSERT INTO terminals (organization_id, name, location, status) SELECT id, 'Stari terminal', 'Ogled', 'offline' FROM o
          RETURNING id, organization_id
        )
      INSERT INTO attendance_events (id, organization_id, terminal_id, device_event_id, sequence,
        occurred_at, event_type, card_uid_hash, processing_status)
      SELECT $1, organization_id, id, $2, 1, $3, 'check_in', decode(repeat('a',64),'hex'), 'accepted' FROM device`,
    [eventId, randomUUID(), start]);
    const original = (await sql.query("SELECT to_jsonb(e) AS data FROM attendance_events e WHERE e.id=$1", [eventId])).rows[0];
    assert.ok(original);
    const ledger = (await sql.query("SELECT version, checksum FROM bss_schema_migrations ORDER BY version")).rows;
    assert.equal(ledger.at(-1)?.version, "021_annual_leave_decision_dates");
    await sql.end();

    const administrator = new pg.Client(databaseUrl);
    await administrator.connect();
    t.after(() => administrator.end());
    const copyName = `bss_web_copy_${source.suffix}`;
    await administrator.query(`CREATE DATABASE ${copyName} TEMPLATE ${source.databaseName}`);
    const url = new URL(databaseUrl);
    url.pathname = "/" + copyName;
    const copy = new pg.Client(url.href);
    try {
      await copy.connect();
      await migrateUp(copy, "022_web_attendance");
      const upgraded = (await copy.query(
        `SELECT to_jsonb(e) - ARRAY['capture_source','web_user_id','web_request_key'] AS data,
          capture_source, web_attendance_enabled
         FROM attendance_events e JOIN organizations o ON o.id=e.organization_id WHERE e.id=$1`, [eventId])).rows[0];
      assert.deepEqual(upgraded, { ...original, capture_source: "terminal", web_attendance_enabled: false });
      assert.deepEqual((await copy.query("SELECT version, checksum FROM bss_schema_migrations ORDER BY version")).rows.slice(0, -1), ledger);
      await assert.rejects(copy.query("INSERT INTO attendance_events SELECT (jsonb_populate_record(NULL::attendance_events, $1)).*",
        [{ ...original.data, id: randomUUID(), capture_source: "terminal", terminal_id: null }]), { code: "23514" });
      await migrateDown(copy);
      assert.deepEqual((await copy.query("SELECT to_jsonb(e) AS data FROM attendance_events e WHERE e.id=$1", [eventId])).rows[0], original);
      await migrateUp(copy);
      assert.equal((await copy.query("SELECT capture_source FROM attendance_events WHERE id=$1", [eventId])).rows[0]?.capture_source, "terminal");
    } finally {
      await copy.end();
      await administrator.query(`DROP DATABASE ${copyName} WITH (FORCE)`);
    }
  });
