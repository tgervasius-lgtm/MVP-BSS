import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import pg from "pg";
import { migrateUp } from "../dist/src/db/migrate.js";
import { hashPassword } from "../dist/src/security/passwords.js";

const previewOrigin = "https://agent-bss-ogled.mvp-bss.pages.dev";
const organizationId = "8dba267c-92c7-4a2d-bac5-97e21a92c65e";
const organizationName = "BSS Cloudflare ogled";
const runtimeRole = "bss_cloudflare_demo_runtime";
const get = (name) => {
  const value = process.env[name];
  if (!value) throw new Error(`Missing preview configuration: ${name}`);
  return value;
};

assert.equal(get("BSS_PREVIEW_ACCESS_REQUIRED"), "true");
assert.equal(get("BSS_PREVIEW_SYNTHETIC"), "true");
assert.equal(get("PUBLIC_ORIGIN"), previewOrigin);
assert.equal(get("COOKIE_SECURE"), "true");
const accountPassword = get("BSS_PREVIEW_ACCOUNT_PASSWORD");
const runtimePassword = get("BSS_PREVIEW_RUNTIME_PASSWORD");
assert.ok(accountPassword.length >= 12 && runtimePassword.length >= 24, "Use distinct preview credentials");
assert.notEqual(accountPassword, runtimePassword);
const ownerUrl = new URL(get("BSS_PREVIEW_DB_OWNER_URL"));
assert.equal(ownerUrl.pathname, "/bss_cloudflare_ogled");
const local = process.env.BSS_PREVIEW_LOCAL_REHEARSAL === "true";
assert.ok(local ? ownerUrl.hostname === "127.0.0.1" : /^dpg-[a-z0-9-]+$/.test(ownerUrl.hostname),
  "Use the dedicated database on the private network");
assert.notEqual(ownerUrl.username, runtimeRole);

const owner = new pg.Client({ connectionString: ownerUrl.href, connectionTimeoutMillis: 10_000 });
await owner.connect();
try {
  await owner.query("SELECT pg_advisory_lock(726273023)");
  const migrator = (await owner.query("SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname=current_user")).rows[0];
  assert.ok(migrator?.rolsuper || migrator?.rolbypassrls,
    "Initial BSS migrations require a trusted PostgreSQL migrator that can build the tenant-secured authentication lookups");
  await migrateUp(owner);
  const runtimeExists = (await owner.query("SELECT 1 FROM pg_roles WHERE rolname = $1", [runtimeRole])).rowCount > 0;
  const runtimeSql = (await owner.query("SELECT format($1, $2::text) AS sql", [
    runtimeExists ? `ALTER ROLE ${runtimeRole} PASSWORD %L` : `CREATE ROLE ${runtimeRole} LOGIN PASSWORD %L`, runtimePassword
  ])).rows[0].sql;
  await owner.query(runtimeSql);
  const roles = (await owner.query("SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = $1", [runtimeRole])).rows;
  assert.deepEqual(roles, [{ rolsuper: false, rolbypassrls: false }]);
  // The managed migration user does not need authority to change the runtime role's superuser flags.
  const grants = (await readFile(new URL("../deploy/runtime-grants.sql", import.meta.url), "utf8"))
    .split("\n").filter((line) => !line.trimStart().startsWith("\\") && !line.startsWith('ALTER ROLE :"runtime_role"'))
    .join("\n").replaceAll(":DBNAME", "bss_cloudflare_ogled").replaceAll(':"runtime_role"', runtimeRole);
  await owner.query(grants);

  await owner.query("BEGIN");
  await owner.query("SELECT set_config('bss.organization_id', $1, true), set_config('bss.actor_role', 'system', true)", [organizationId]);
  const args = [organizationId, organizationName];
  await owner.query("INSERT INTO organizations (id,name,timezone,web_attendance_enabled) VALUES ($1,$2,'Europe/Zagreb',true) ON CONFLICT (id) DO NOTHING", args);
  assert.equal((await owner.query("SELECT name FROM organizations WHERE id=$1", [organizationId])).rows[0]?.name, organizationName);
  const found = async (table, name) => (await owner.query(`SELECT id FROM ${table} WHERE organization_id=$1 AND name=$2`,
    [organizationId,name])).rows[0]?.id;
  const departmentId = await found("departments", "Ogledni odjel") ??
    (await owner.query("INSERT INTO departments (organization_id,name) VALUES ($1,'Ogledni odjel') RETURNING id", [organizationId])).rows[0].id;
  const shiftId = await found("shifts", "Ogledna 08–16") ?? (await owner.query(
    "INSERT INTO shifts (organization_id,name,start_time,end_time,break_minutes,tolerance_minutes) VALUES ($1,'Ogledna 08–16','08:00','16:00',0,5) RETURNING id",
    [organizationId]
  )).rows[0].id;
  const workerId = (await owner.query("SELECT id FROM workers WHERE organization_id=$1 AND code='OG-01'", [organizationId])).rows[0]?.id ??
    (await owner.query(
      "INSERT INTO workers (organization_id,code,name,department_id,shift_id) VALUES ($1,'OG-01','Ogledni radnik',$2,$3) RETURNING id",
      [organizationId,departmentId,shiftId]
    )).rows[0].id;
  const passwordHash = await hashPassword(accountPassword);
  const account = async (email, role, linkedWorker = null) => {
    const row = (await owner.query(
      `INSERT INTO users (organization_id,email,password_hash,role,status,worker_id)
       VALUES ($1,$2,$3,$4,'active',$5)
       ON CONFLICT (organization_id,email) DO NOTHING RETURNING id`,
      [organizationId,email,passwordHash,role,linkedWorker]
    )).rows[0];
    return row?.id ?? (await owner.query("SELECT id FROM users WHERE organization_id=$1 AND email=$2", [organizationId,email])).rows[0].id;
  };
  const adminId = await account("admin@cloud-ogled.example.test", "admin");
  const managerId = await account("voditelj@cloud-ogled.example.test", "manager");
  await owner.query("INSERT INTO user_department_scopes (organization_id,user_id,department_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING",
    [organizationId,managerId,departmentId]);
  await account("radnik@cloud-ogled.example.test", "worker", workerId);
  await owner.query(
    `INSERT INTO overtime_settlements (organization_id,worker_id,approval_reference,minutes,disposition,recorded_by)
     VALUES ($1,$2,'OGLED-12-SATI',720,'time_off',$3) ON CONFLICT DO NOTHING`, [organizationId,workerId,adminId]);
  await owner.query("COMMIT");
} catch (error) {
  await owner.query("ROLLBACK");
  throw error;
} finally {
  await owner.end();
}

const appUrl = new URL(ownerUrl);
appUrl.username = runtimeRole;
appUrl.password = runtimePassword;
delete process.env.BSS_PREVIEW_DB_OWNER_URL;
delete process.env.BSS_PREVIEW_ACCOUNT_PASSWORD;
process.env.DATABASE_URL = appUrl.href;
for (const name of ["RFID_UID_PEPPER", "DEVICE_CREDENTIAL_ENCRYPTION_KEY", "TERMINAL_ACTIVATION_CODE"]) {
  process.env[name] ||= randomBytes(32).toString("base64url");
}
await import("../dist/src/server.js");
