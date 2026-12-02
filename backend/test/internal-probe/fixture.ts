import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createServer } from "node:net";
import { resolve } from "node:path";
import { loadConfig } from "../../src/config.js";
import { migrateUp } from "../../src/db/migrate.js";
import { buildApp } from "../../src/http/app.js";
import { WorkerImportApi } from "../../src/imports/api-service.js";
import { PgImportSourceStore } from "../../src/imports/pg-import-source-store.js";
import { PgImportRuntime } from "../../src/imports/runtime.js";
import { parseImportFile, TABULAR_VERSION, type ParsedTable } from "../../src/imports/tabular-parser.js";
import { hashPassword } from "../../src/security/passwords.js";
import { PgAuthService } from "../../src/services/pg-auth-service.js";
import { PgMvpService } from "../../src/services/pg-mvp-service.js";
import { createPostgresFixture } from "../helpers/postgres-fixture.js";

export const bootstrapDate = "2026-01-01T00:00:00.000Z";
export const hash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

async function loopbackPort() {
  const reserve = createServer();
  reserve.listen(0, "127.0.0.1");
  await once(reserve, "listening");
  const address = reserve.address();
  assert.ok(address && typeof address === "object");
  await new Promise<void>((complete, fail) => reserve.close(error => error ? fail(error) : complete()));
  return address.port;
}

export async function startFixture(csv: Buffer, columns: string[], rows: string[][], exactFixture: boolean) {
  assert.equal(process.env.NODE_ENV, "test");
  assert.equal(process.env.BSS_PROBE_LOCAL, "synthetic-only");
  const url = new URL(process.env.BSS_TEST_DATABASE_URL ?? "");
  assert.equal(url.hostname, "127.0.0.1", "Only the fresh loopback cluster is eligible");
  assert.equal(url.pathname, "/postgres");
  const db = await createPostgresFixture(url.href, "internal_probe", 6);
  try {
    await migrateUp(db.owner);
    const productionGrants = (await readFile(new URL("../../deploy/runtime-grants.sql", import.meta.url), "utf8"))
      .split("\n").filter(line => !line.trimStart().startsWith("\\")).join("\n")
      .replaceAll(":DBNAME", db.databaseName).replaceAll(':"runtime_role"', db.role);
    await db.owner.query(productionGrants);
    await db.owner.query(`GRANT SELECT, INSERT ON worker_import_sessions, worker_import_staging,
      worker_import_commits, worker_import_commit_workers TO ${db.role};
      GRANT UPDATE, DELETE ON worker_import_sessions, worker_import_staging TO ${db.role};
      GRANT EXECUTE ON FUNCTION bss_import_healthy(),bss_import_admit(text,uuid),bss_import_lease(uuid,text),
        bss_import_cleanup(),bss_import_parser_budget(uuid) TO ${db.role}`);
    const identity = (await db.appPool.query<{ database: string; bind: string; restricted: boolean }>(
      `SELECT current_database() AS database, host(inet_server_addr()) AS bind,
        NOT rolsuper AND NOT rolbypassrls AS restricted FROM pg_roles WHERE rolname = current_user`
    )).rows[0];
    assert.deepEqual(identity, { database: db.databaseName, bind: "127.0.0.1", restricted: true });
    const pass = randomBytes(24).toString("base64url");
    const passwordHash = await hashPassword(pass);
    async function addUser(org: string, label: string, role: "admin" | "manager" | "worker", workerId: string | null = null) {
      const email = `${label}@ogled.example.test`;
      const user = (await db.owner.query<{ id: string }>(
        "INSERT INTO users(organization_id,email,password_hash,role,status,worker_id) VALUES ($1,$2,$3,$4,'active',$5) RETURNING id",
        [org, email, passwordHash, role, workerId]
      )).rows[0]!;
      return { id: user.id, email, password: pass };
    }
    async function seedOrganization(label: string) {
      const org = (await db.owner.query<{ id: string }>(
        "INSERT INTO organizations(name,timezone) VALUES ($1,'Europe/Zagreb') RETURNING id", [`BSS Ogled ${label}`]
      )).rows[0]!.id;
      const dept = (await db.owner.query<{ id: string }>(
        "INSERT INTO departments(organization_id,name) VALUES ($1,'Department') RETURNING id", [org]
      )).rows[0]!.id;
      const shifts = (await db.owner.query<{ id: string; name: string }>(
        `INSERT INTO shifts(organization_id,name,start_time,end_time,break_minutes,tolerance_minutes)
         VALUES ($1,'Day','08:00','16:00',30,5),($1,'Night','22:00','06:00',30,5) RETURNING id,name`, [org]
      )).rows;
      await db.owner.query("UPDATE organization_timezone_versions SET effective_from=$2 WHERE organization_id=$1", [org, bootstrapDate]);
      await db.owner.query("UPDATE shift_configuration_versions SET effective_from=$2 WHERE organization_id=$1", [org, bootstrapDate]);
      const admin = await addUser(org, `admin-${label}`, "admin");
      return { org, dept, shifts, admin };
    }
    const primary = await seedOrganization("a");
    const other = await seedOrganization("b");
    const foreign = (await db.owner.query<{ id: string }>(
      `INSERT INTO workers(organization_id,code,name,department_id,shift_id) VALUES ($1,'BSS-OGLED-FOREIGN','Ogledna firma B',$2,$3) RETURNING id`,
      [other.org, other.dept, other.shifts.find(s => s.name === "Day")!.id]
    )).rows[0]!.id;
    const manager = await addUser(primary.org, "manager-a", "manager");
    await db.owner.query("INSERT INTO user_department_scopes(organization_id,user_id,department_id) VALUES ($1,$2,$3)",
      [primary.org, manager.id, primary.dept]);
    const validation = await db.owner.query(
      "SELECT holiday_date FROM holidays WHERE organization_id=$1 AND holiday_date BETWEEN '2026-02-01' AND '2026-02-28'",
      [primary.org]
    );
    assert.equal(validation.rowCount, 0, "The synthetic calendar has no holidays in the fixture range");
    const port = await loopbackPort();
    const origin = `http://127.0.0.1:${port}`;
    const config = loadConfig({
      NODE_ENV: "test", HOST: "127.0.0.1", PORT: String(port), PUBLIC_ORIGIN: origin,
      DATABASE_URL: db.appUrl.href, DATABASE_SSL: "false", COOKIE_SECURE: "false", LOG_LEVEL: "silent",
      FRONTEND_ROOT: resolve("../dist"), RFID_UID_PEPPER: randomBytes(24).toString("hex"),
      DEVICE_CREDENTIAL_ENCRYPTION_KEY: randomBytes(32).toString("hex"), TERMINAL_ACTIVATION_CODE: randomUUID()
    });
    const runtime = new PgImportRuntime(db.appPool, () => {});
    await runtime.start();
    let app: Awaited<ReturnType<typeof buildApp>> | undefined;
    try {
      // As in the existing import UI fixture, only the one known synthetic CSV
      // is accepted here when the host cannot start the production sandbox.
      const fixedFixture = async (bytes: Buffer, format: string, delimiter: string): Promise<ParsedTable> => {
        assert.ok(bytes.equals(csv) && format === "csv" && delimiter === ";", "Unknown synthetic import bytes");
        return { version: TABULAR_VERSION, fileChecksum: hash(bytes), headers: columns, rows };
      };
      const imports = new WorkerImportApi(new PgImportSourceStore(db.appPool), runtime, randomBytes(32),
        exactFixture ? fixedFixture : parseImportFile);
      app = await buildApp({ config, authService: new PgAuthService(db.appPool, config),
        phaseAService: new PgMvpService(db.appPool, config), imports, logger: false });
      await app.listen({ host: "127.0.0.1", port });
      return { ...db, origin, config, primary, other, manager, foreign, addUser, identity, async close() {
        try { await app?.close(); } finally { try { await runtime.stop(); } finally { await db.dispose(); } }
      } };
    } catch (error) {
      try { await app?.close(); } finally { await runtime.stop(); }
      throw error;
    }
  } catch (error) {
    await db.dispose();
    throw error;
  }
}
