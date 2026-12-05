import { createHash, randomUUID } from "node:crypto";
import type pg from "pg";
import { withTenant, type TenantTransaction } from "../db/tenant.js";
import { AppError } from "../domain/errors.js";
import type { ActorContext, SessionContext } from "../domain/types.js";
import { requireRole } from "../security/rbac.js";
import {
  MAX_ATTENDANCE_INTERVAL_HOURS, attendanceSelect, attendanceView, eventBusinessContext,
  insertCalculation, iso, jsonObject, withCurrentCalculation, type AttendanceRow, type ConfigurationSnapshot
} from "./attendance-calculation.js";
import { attendancePeriodParts, attendancePeriodState, isAttendancePeriodLocked } from "./attendance-period-lock.js";
import { insertAudit } from "./mvp-audit.js";
import { resolveTerminalConfiguration } from "./terminal-event-configuration.js";
import { lockTerminalEventLifecycle } from "./terminal-event-lock.js";
import { applyAttendanceEvent } from "./terminal-event-reconciliation.js";

export type WebAttendanceWrite = { eventType: "check_in" | "check_out"; expectedWorkDate: string; expectedBinding: string };
type WebEventType = WebAttendanceWrite["eventType"];

type ReceiptRow = { id: string; event_type: WebEventType; occurred_at: string | Date; work_date: string };
type Receipt = { eventId: string; eventType: WebEventType; recordedAt: string; workDate: string };
type Day = Pick<AttendanceRow, "work_date" | "capture_source" | "status" | "check_in" | "check_out">;
type WorkerIdentity = ActorContext & { selfWorkerId: string };

async function webEnabled(client: TenantTransaction, organizationId: string): Promise<boolean> {
  const { rows } = await client.query<{ enabled: boolean }>(
    `SELECT web_attendance_enabled AND status = 'active'
            AND NOT EXISTS (SELECT 1 FROM terminals WHERE organization_id = $1) AS enabled
     FROM organizations WHERE id = $1`,
    [organizationId]
  );
  return rows[0]?.enabled === true;
}

export async function requireTerminalPairingAllowed(client: TenantTransaction, organizationId: string): Promise<void> {
  await lockTerminalEventLifecycle(client, organizationId);
  const { rows } = await client.query<{ reserved: boolean }>(
    `SELECT web_attendance_enabled OR EXISTS (
       SELECT 1 FROM attendance_events WHERE organization_id = $1 AND capture_source = 'web'
     ) AS reserved FROM organizations WHERE id = $1`,
    [organizationId]
  );
  if (rows[0]?.reserved) {
    throw new AppError("CONFLICT", "Ova organizacija koristi web evidenciju. Povezivanje terminala nije dostupno.");
  }
}

function requireWorker(actor: ActorContext): asserts actor is WorkerIdentity {
  requireRole(actor, ["worker"]);
  if (!actor.selfWorkerId) throw new AppError("FORBIDDEN", "Korisnički račun nije povezan s radnikom.");
}

// A stale tab must not submit an action staged for a different signed-in worker.
function attendanceBinding(actor: Pick<WorkerIdentity, "organizationId" | "userId" | "selfWorkerId">): string {
  return createHash("sha256").update([actor.organizationId, actor.userId, actor.selfWorkerId].join(":")).digest("hex");
}

async function requireActiveBinding(client: TenantTransaction, actor: WorkerIdentity): Promise<void> {
  const result = await client.query(
    `SELECT w.id
     FROM workers w
     JOIN users u ON u.organization_id = w.organization_id AND u.worker_id = w.id
     JOIN auth_sessions s ON s.organization_id = u.organization_id AND s.user_id = u.id
     WHERE w.id = $1 AND u.id = $2 AND s.id = $3
       AND w.status = 'active' AND u.status = 'active' AND u.role = 'worker'
       AND s.revoked_at IS NULL AND s.access_expires_at > clock_timestamp()
     FOR SHARE OF w, u, s`,
    [actor.selfWorkerId, actor.userId, actor.sessionId]
  );
  if (!result.rows.length) throw new AppError("FORBIDDEN", "Radnik i postojeća sesija moraju biti aktivni.");
}

function receipt(row: ReceiptRow): Receipt {
  return { eventId: row.id, eventType: row.event_type, recordedAt: iso(row.occurred_at), workDate: row.work_date };
}

async function findReceipt(client: TenantTransaction, actor: WorkerIdentity, key: string): Promise<Receipt | null> {
  const { rows } = await client.query<ReceiptRow>(
    `SELECT e.id, e.event_type, e.occurred_at, a.work_date::text
     FROM attendance_events e JOIN attendance_days a
       ON a.organization_id = e.organization_id AND a.id = e.attendance_day_id
     WHERE e.organization_id = $1 AND e.worker_id = $2 AND e.web_user_id = $3 AND e.web_request_key = $4
       AND e.capture_source = 'web'`,
    [actor.organizationId, actor.selfWorkerId, actor.userId, key]
  );
  return rows[0] ? receipt(rows[0]) : null;
}

function nextAction(day: Day | undefined): WebEventType | null {
  if (!day) return "check_in";
  if (day.capture_source !== "web" || day.status === "corrected" || day.check_out) return null;
  return day.check_in ? "check_out" : "check_in";
}

async function resolveContext(client: TenantTransaction, actor: WorkerIdentity, occurredAt: string) {
  const resolved = await resolveTerminalConfiguration(client, actor.selfWorkerId, occurredAt, occurredAt);
  if (resolved.outcome !== "accepted") {
    throw new AppError("CONFLICT", "Nije dostupna aktivna smjena s vremenskom zonom.");
  }
  const { configuration, interpretation } = resolved;
  const scheduledDate = eventBusinessContext(interpretation, configuration.shift.startTime, configuration.shift.endTime).workDate;
  // A checkout within the allowed interval belongs to its original business date even after scheduled shift end.
  const { rows } = await client.query<Day>(
    `SELECT work_date::text, capture_source, status, check_in, check_out FROM attendance_days
     WHERE worker_id = $1 AND (work_date = $2::date OR (
       capture_source = 'web' AND check_out IS NULL AND status <> 'corrected'
       AND check_in >= $3::timestamptz - ($4::integer * interval '1 hour')
       AND check_in <= $3::timestamptz
     ))
     ORDER BY (check_in IS NOT NULL AND check_out IS NULL AND capture_source = 'web' AND status <> 'corrected') DESC,
       work_date DESC
     LIMIT 1`,
    [actor.selfWorkerId, scheduledDate, occurredAt, MAX_ATTENDANCE_INTERVAL_HOURS]
  );
  const day = rows[0];
  return { configuration, interpretation, day, workDate: day ? String(day.work_date) : scheduledDate };
}

export class PgWebAttendanceService {
  constructor(private readonly pool: pg.Pool, private readonly clock: () => Date = () => new Date()) {}

  async bindingForSession(context: SessionContext, requestId: string): Promise<string | null> {
    const { user, organization, effectiveScope } = context;
    if (user.role !== "worker" || !effectiveScope.selfWorkerId) return null;
    const worker = { userId: user.id, role: user.role, organizationId: organization.id, selfWorkerId: effectiveScope.selfWorkerId };
    const enabled = await withTenant(this.pool, worker, requestId, (client) => webEnabled(client, organization.id));
    return enabled ? attendanceBinding(worker) : null;
  }

  async status(actor: ActorContext, key: string | undefined, requestId: string) {
    requireWorker(actor);
    return withTenant(this.pool, actor, requestId, async (client) => {
      // Read through the same serialization boundary when resolving a lost response.
      if (key) await lockTerminalEventLifecycle(client, actor.organizationId);
      const accepted = key ? await findReceipt(client, actor, key) : null;
      if (!await webEnabled(client, actor.organizationId)) return { enabled: false as const, receipt: accepted };
      const { configuration, day, workDate } = await resolveContext(client, actor, this.clock().toISOString());
      const { year, month } = attendancePeriodParts(workDate);
      const locked = isAttendancePeriodLocked(await attendancePeriodState(client, year, month));
      return {
        enabled: true as const, workDate, timezone: configuration.timezone.name, locked, binding: attendanceBinding(actor),
        nextAction: locked ? null : nextAction(day),
        checkIn: day?.check_in ? iso(day.check_in) : null,
        checkOut: day?.check_out ? iso(day.check_out) : null,
        receipt: accepted
      };
    });
  }

  async write(actor: ActorContext, input: WebAttendanceWrite, key: string, requestId: string): Promise<Receipt> {
    requireWorker(actor);
    return withTenant(this.pool, actor, requestId, async (client) => {
      await lockTerminalEventLifecycle(client, actor.organizationId);
      await requireActiveBinding(client, actor);
      const accepted = await findReceipt(client, actor, key);
      if (accepted) {
        if (accepted.eventType !== input.eventType || accepted.workDate !== input.expectedWorkDate) {
          throw new AppError("CONFLICT", "Ključ zahtjeva već je povezan s drugim upisom.");
        }
        return accepted;
      }
      if (!await webEnabled(client, actor.organizationId)) {
        throw new AppError("FORBIDDEN", "Web evidencija nije uključena za ovu organizaciju.");
      }
      if (input.expectedBinding !== attendanceBinding(actor)) {
        throw new AppError("CONFLICT", "Prijavljeni radnik se promijenio. Ponovno otvorite prikaz.");
      }
      const occurredAt = this.clock().toISOString();
      const { day, workDate, configuration, interpretation } = await resolveContext(client, actor, occurredAt);
      if (workDate !== input.expectedWorkDate || nextAction(day) !== input.eventType) {
        throw new AppError("CONFLICT", "Stanje smjene se promijenilo. Osvježite prikaz prije novog upisa.");
      }
      const department = await client.query<{ department_id: string }>(
        `SELECT department_id FROM worker_department_assignments
         WHERE worker_id = $1 AND effective_from <= $2 AND (effective_to IS NULL OR effective_to > $2)
         LIMIT 2`,
        [actor.selfWorkerId, occurredAt]
      );
      if (department.rows.length !== 1) throw new AppError("CONFLICT", "Nije dostupan važeći odjel radnika.");
      const applied = await applyAttendanceEvent(client, actor.organizationId, actor.selfWorkerId,
        { eventType: input.eventType, occurredAt }, configuration, interpretation, { workDate });
      if (applied.status !== "synced" || !applied.attendanceDayId) {
        const message = applied.code === "PERIOD_FINALIZED"
          ? "Mjesec je zaključan. Upis nije spremljen."
          : "Smjena nije u stanju u kojem se taj upis može spremiti.";
        throw new AppError("CONFLICT", message);
      }
      const event = await client.query<ReceiptRow>(
        `INSERT INTO attendance_events (
           organization_id, worker_id, web_user_id, web_request_key, capture_source, attendance_day_id,
           effective_department_id, event_type, occurred_at, processing_status, lifecycle_evidence,
           timezone_version_id, timezone_name, resolved_local_at, resolved_utc_offset_seconds
         ) VALUES ($1, $2, $3, $4, 'web', $5, $6, $7, $8, 'accepted', '{"source":"web","decision":"accepted"}',
           $9, $10, $11::timestamp, $12)
         RETURNING id, event_type, occurred_at, $13::text AS work_date`,
        [actor.organizationId, actor.selfWorkerId, actor.userId, key, applied.attendanceDayId,
          department.rows[0]!.department_id, input.eventType, occurredAt, interpretation.timezoneVersionId,
          interpretation.timezone, interpretation.localTimestamp, interpretation.utcOffsetSeconds, workDate]
      );

      const { rows } = await client.query<AttendanceRow>(
        `${attendanceSelect} FROM attendance_days a WHERE a.id = $1`, [applied.attendanceDayId]
      );
      const row = rows[0]!;
      const snapshot = jsonObject<ConfigurationSnapshot>(row.configuration_snapshot);
      if (snapshot.provenanceStatus !== "complete") throw new Error("Missing authoritative web attendance configuration");
      const sourceIds = jsonObject<Exclude<AttendanceRow["event_interpretations"], string | null | undefined>>(row.event_interpretations ?? [])
        .map((item) => item.sourceEventId);
      const calculationId = randomUUID();
      const before = applied.beforeDay ? attendanceView(applied.beforeDay) : null;
      const after = attendanceView(withCurrentCalculation(row, calculationId, sourceIds));
      await insertCalculation(client, {
        id: calculationId, organizationId: actor.organizationId, attendanceDayId: applied.attendanceDayId,
        configuration: snapshot, sourceEventIds: sourceIds, before, after, reason: "web_event_recorded",
        actorType: "user", actorId: actor.userId, supersedesId: row.current_calculation_id, workDate, requestId
      });
      const result = receipt(event.rows[0]!);
      await insertAudit(client, actor, requestId, `attendance.web.${input.eventType}`,
        "attendance_event", result.eventId, null, result, "attendance");
      return result;
    });
  }
}
