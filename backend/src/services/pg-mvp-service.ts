import { createHash, timingSafeEqual } from "node:crypto";
import type pg from "pg";
import type { AppConfig } from "../config.js";
import { withTenant, type TenantTransaction } from "../db/tenant.js";
import { withTransaction } from "../db/transaction.js";
import { AppError } from "../domain/errors.js";
import type { ActorContext, EntityStatus, Page } from "../domain/types.js";
import { decryptDeviceCredential, encryptDeviceCredential } from "../security/device-credentials.js";
import { verifyDeviceSignature } from "../security/device-signature.js";
import { requireRole, requireWorkerScope } from "../security/rbac.js";
import { createOpaqueToken, hashToken } from "../security/tokens.js";
import { decodeTimelineCursor, encodeTimelineCursor } from "./cursors.js";
import { normalizeDatabaseError } from "./database-errors.js";
import { datasetVersion } from "./dataset-version.js";
import { insertAudit } from "./mvp-audit.js";
import { lockActiveLeaveWorker, requireNonOverlappingLeave, workingDays } from "./leave-calendar-days.js";
import { requireBoundedDateRange } from "./validation.js";
import {
  attendanceSelect,
  attendanceTimezone,
  attendanceView,
  type AttendanceRow
} from "./attendance-calculation.js";
import { PgAttendanceCalculationService } from "./pg-attendance-calculation-service.js";
import { PgAttendancePeriodService } from "./pg-attendance-period-service.js";
import { PgPhaseAService } from "./pg-phase-a-service.js";
import { approvedLeaveRangesSql, leaveBalanceWorkingDaysSql } from "./covered-leave-read-sql.js";
import { PgReportService } from "./pg-report-service.js";
import { requireTerminalPairingAllowed } from "./pg-web-attendance-service.js";
import { planOvertimeTimeOff } from "./pg-overtime-bank-service.js";
import {
  attendancePeriodParts,
  attendancePeriodState,
  isAttendancePeriodLocked,
  lockAttendancePeriod,
  requireLeaveApprovalPeriods
} from "./attendance-period-lock.js";
import { lockTerminalEventLifecycle } from "./terminal-event-lock.js";
import type {
  AttendancePageView,
  AttendancePeriodTransitionWrite,
  AttendancePeriodVersionView,
  AttendancePeriodView,
  AttendanceRecalculationView,
  AttendanceRecalculationWrite,
  AttendanceStatus,
  ApprovedLeaveCalendarView,
  AuditEventView,
  CorrectionDecisionView,
  CorrectionRequestView,
  CorrectionRequestWrite,
  DeviceRequestProof,
  LeaveRequestView,
  LeaveRequestWrite,
  MvpService,
  ReportArtifact,
  ReportExportVerificationView,
  ReportExportView,
  ReportExportWrite,
  ReportPreviewView,
  ReportPreviewWrite,
  RequestStatus,
  TerminalEventBatchView,
  TerminalEventBatchWrite,
  TerminalEventReconciliationView,
  TerminalEventReconciliationWrite,
  TerminalCredentialRotationView,
  TerminalCredentialRotationWrite,
  TerminalHeartbeatWrite,
  TerminalPairView,
  TerminalPairWrite,
  TerminalView
} from "./contracts.js";

type LeaveRow = {
  id: string;
  worker_id: string;
  department_id?: string;
  reservation_submission_key?: string | null;
  leave_type: LeaveRequestView["typeCode"];
  start_date: string | Date;
  end_date: string | Date;
  working_days: number;
  overtime_minutes?: number | null;
  approved_dates?: string[] | null;
  covered_workflow?: boolean;
  note: string | null;
  status: RequestStatus;
  created_at: string | Date;
  decided_at: string | Date | null;
  decided_by: string | null;
  decision_note: string | null;
  revision: string | number;
};

type CorrectionRow = {
  id: string;
  attendance_day_id: string;
  worker_id: string;
  department_id?: string;
  before_values: { checkIn?: string | null; checkOut?: string | null } | string;
  requested_values: { checkIn?: string | null; checkOut?: string | null } | string;
  reason: string;
  status: RequestStatus;
  created_at: string | Date;
  decided_at: string | Date | null;
  decided_by: string | null;
  decision_note: string | null;
  revision: string | number;
};

type AuditRow = {
  id: string;
  actor_type: AuditEventView["actorType"];
  actor_id: string | null;
  action: string;
  entity_type: string;
  entity_id: string | null;
  before_json: Record<string, unknown> | string | null;
  after_json: Record<string, unknown> | string | null;
  request_id: string;
  occurred_at: string | Date;
  metadata: Record<string, unknown> | string;
};

type TerminalRow = {
  id: string;
  name: string;
  location: string;
  status: TerminalView["status"];
  last_seen_at: string | Date | null;
  queue_depth: number;
  clock_offset_seconds: number;
  revision: string | number;
};

const leaveSelect = `SELECT l.id, l.worker_id, w.department_id, l.leave_type, l.start_date::text, l.end_date::text,
  l.working_days, (to_jsonb(l)->>'overtime_minutes')::integer AS overtime_minutes,
  l.note, l.status, l.created_at, l.decided_at, l.decided_by, l.decision_note, l.revision`;
const correctionSelect = `SELECT c.id, c.attendance_day_id, a.worker_id, w.department_id,
  c.before_values, c.requested_values, c.reason, c.status, c.created_at, c.decided_at,
  c.decided_by, c.decision_note, c.revision`;
const terminalSelect = `SELECT id, name, location, status, last_seen_at, queue_depth, clock_offset_seconds, revision`;

function iso(value: string | Date): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function dateOnly(value: string | Date): string {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}

function jsonObject<T>(value: T | string): T {
  return typeof value === "string" ? JSON.parse(value) as T : value;
}

function safeSecretEquals(actual: string, expected: string): boolean {
  const actualHash = createHash("sha256").update(actual, "utf8").digest();
  const expectedHash = createHash("sha256").update(expected, "utf8").digest();
  return timingSafeEqual(actualHash, expectedHash);
}

function leaveView(row: LeaveRow): LeaveRequestView {
  return {
    id: row.id,
    workerId: row.worker_id,
    typeCode: row.leave_type,
    startDate: dateOnly(row.start_date),
    endDate: dateOnly(row.end_date),
    workingDays: row.working_days,
    ...(row.overtime_minutes == null ? {} : { overtimeMinutes: row.overtime_minutes }),
    ...(row.covered_workflow ? { coveredWorkflow: true } : {}),
    ...(row.approved_dates == null ? {} : { approvedDates: row.approved_dates }),
    note: row.note ?? "",
    status: row.status,
    submittedAt: iso(row.created_at),
    decidedAt: row.decided_at ? iso(row.decided_at) : null,
    decidedBy: row.decided_by,
    decisionNote: row.decision_note,
    revision: String(row.revision)
  };
}

function correctionView(row: CorrectionRow): CorrectionRequestView {
  const before = jsonObject<{ checkIn?: string | null; checkOut?: string | null }>(row.before_values);
  const requested = jsonObject<{ checkIn?: string | null; checkOut?: string | null }>(row.requested_values);
  return {
    id: row.id,
    attendanceDayId: row.attendance_day_id,
    workerId: row.worker_id,
    oldValues: { checkIn: before.checkIn ?? null, checkOut: before.checkOut ?? null },
    newValues: { checkIn: requested.checkIn ?? null, checkOut: requested.checkOut ?? null },
    reason: row.reason,
    status: row.status,
    submittedAt: iso(row.created_at),
    decidedAt: row.decided_at ? iso(row.decided_at) : null,
    decidedBy: row.decided_by,
    decisionNote: row.decision_note,
    revision: String(row.revision)
  };
}

function terminalView(row: TerminalRow): TerminalView {
  return {
    id: row.id,
    name: row.name,
    location: row.location,
    status: row.status,
    lastSeenAt: row.last_seen_at ? iso(row.last_seen_at) : null,
    queueDepth: row.queue_depth,
    clockOffsetSeconds: row.clock_offset_seconds,
    revision: String(row.revision)
  };
}

function correctionTimes(checkInValue: string, checkOutValue: string): { checkIn: Date; checkOut: Date } {
  const checkIn = new Date(checkInValue);
  const checkOut = new Date(checkOutValue);
  if (!Number.isFinite(checkIn.getTime()) || !Number.isFinite(checkOut.getTime()) ||
      checkOut <= checkIn || checkOut.getTime() - checkIn.getTime() > 16 * 60 * 60 * 1000) {
    throw new AppError("VALIDATION_FAILED", "Nova vremena prijave i odjave nisu valjana.");
  }
  return { checkIn, checkOut };
}

export class PgMvpService extends PgPhaseAService implements MvpService {
  private readonly attendanceCalculations: PgAttendanceCalculationService;
  private readonly attendancePeriods: PgAttendancePeriodService;
  private readonly reports: PgReportService;

  constructor(
    private readonly mvpPool: pg.Pool,
    private readonly config: Pick<AppConfig, "rfidUidPepper" | "deviceCredentialEncryptionKey" | "terminalActivationCode" | "publicOrigin">, coveredDateReads = false
  ) {
    super(mvpPool, config.rfidUidPepper, config.publicOrigin, coveredDateReads);
    this.attendanceCalculations = new PgAttendanceCalculationService(mvpPool, config.deviceCredentialEncryptionKey);
    this.attendancePeriods = new PgAttendancePeriodService(mvpPool, coveredDateReads);
    this.reports = new PgReportService(mvpPool, coveredDateReads);
  }

  listAttendancePeriodVersions(actor: ActorContext, year: number, month: number, cursor: string | undefined,
    limit: number): Promise<Page<AttendancePeriodVersionView>> {
    return this.attendancePeriods.listVersions(actor, year, month, cursor, limit);
  }

  async getAttendancePeriod(actor: ActorContext, year: number, month: number): Promise<AttendancePeriodView> {
    return this.attendancePeriods.get(actor, year, month);
  }

  async startAttendancePeriodReview(actor: ActorContext, year: number, month: number,
    input: AttendancePeriodTransitionWrite, revision: string, idempotencyKey: string, requestId: string): Promise<AttendancePeriodView> {
    return this.attendancePeriods.startReview(actor, year, month, input, revision, idempotencyKey, requestId);
  }

  async finalizeAttendancePeriod(actor: ActorContext, year: number, month: number,
    input: AttendancePeriodTransitionWrite, revision: string, idempotencyKey: string, requestId: string): Promise<AttendancePeriodView> {
    return this.attendancePeriods.finalize(actor, year, month, input, revision, idempotencyKey, requestId);
  }

  async closeAttendancePeriod(actor: ActorContext, year: number, month: number,
    input: AttendancePeriodTransitionWrite, revision: string, idempotencyKey: string, requestId: string): Promise<AttendancePeriodView> {
    return this.attendancePeriods.close(actor, year, month, input, revision, idempotencyKey, requestId);
  }

  async reopenAttendancePeriod(actor: ActorContext, year: number, month: number,
    input: AttendancePeriodTransitionWrite, revision: string, idempotencyKey: string, requestId: string): Promise<AttendancePeriodView> {
    return this.attendancePeriods.reopen(actor, year, month, input, revision, idempotencyKey, requestId);
  }

  override async createReportPreview(actor: ActorContext, input: ReportPreviewWrite): Promise<ReportPreviewView> {
    return this.reports.createPreview(actor, input);
  }

  async listAttendance(
    actor: ActorContext,
    filters: { from: string; to: string; departmentId?: string; workerId?: string; attendanceStatus?: AttendanceStatus; cursor?: string; limit: number }
  ): Promise<AttendancePageView> {
    requireRole(actor, ["admin", "manager"]);
    requireBoundedDateRange(filters.from, filters.to);
    return withTenant(this.mvpPool, actor, "list-attendance", (client) => this.listAttendanceInTransaction(client, actor, filters));
  }

  async listApprovedLeaveCalendar(
    actor: ActorContext,
    filters: { from: string; to: string }
  ): Promise<ApprovedLeaveCalendarView> {
    requireBoundedDateRange(filters.from, filters.to);
    return withTenant(this.mvpPool, actor, "approved-leave-calendar", async (client) => {
      const organization = await client.query<{ approved_leave_visibility: ApprovedLeaveCalendarView["visibility"]; revision: string }>(
        "SELECT approved_leave_visibility, revision::text FROM organizations WHERE id = $1",
        [actor.organizationId]
      );
      const visibility = organization.rows[0]?.approved_leave_visibility ?? "department";
      let departmentIds: readonly string[] = [];
      if (actor.role === "manager") departmentIds = actor.departmentIds;
      if (actor.role === "worker") {
        if (!actor.selfWorkerId) throw new AppError("FORBIDDEN", "Korisnik nije povezan s radnikom.");
        if (visibility !== "organization") {
          const worker = await client.query<{ department_id: string }>("SELECT department_id FROM workers WHERE id = $1", [actor.selfWorkerId]);
          if (!worker.rows[0]) throw new AppError("NOT_FOUND", "Radnik nije pronađen.");
          departmentIds = [worker.rows[0].department_id];
        }
      }
      const result = await client.query<{ id: string; employee_name: string; start_date: string; end_date: string }>(
        `SELECT absence.id, w.name AS employee_name,
           to_char(absence.start_date, 'YYYY-MM-DD') AS start_date,
           to_char(absence.end_date, 'YYYY-MM-DD') AS end_date
         FROM leave_requests l JOIN LATERAL (${approvedLeaveRangesSql(this.coveredDateReads)}) absence ON true
         JOIN workers w ON w.id = l.worker_id
         WHERE l.status = 'approved' AND l.leave_type = 'annual_leave' AND absence.leave_type = 'annual_leave'
           AND l.end_date >= $1::date AND l.start_date <= $2::date
           AND ($3::boolean OR w.department_id = ANY($4::uuid[]))
         ORDER BY absence.start_date, w.name, absence.id`,
        // Shared-calendar visibility never widens a manager's assigned departments.
        [filters.from, filters.to, ["admin", "accountant"].includes(actor.role)
          || (actor.role === "worker" && visibility === "organization"), departmentIds]
      );
      const items = result.rows.map((row) => ({
        id: row.id,
        employeeName: row.employee_name,
        startDate: row.start_date,
        endDate: row.end_date
      }));
      return {
        visibility,
        items,
        datasetVersion: datasetVersion({ filters, visibility, organizationRevision: organization.rows[0]?.revision ?? "0", items })
      };
    });
  }

  async getWorkerAttendance(
    actor: ActorContext,
    workerId: string,
    filters: { from: string; to: string; cursor?: string; limit: number }
  ): Promise<AttendancePageView> {
    requireRole(actor, ["admin", "manager", "worker"]);
    requireBoundedDateRange(filters.from, filters.to);
    return withTenant(this.mvpPool, actor, "worker-attendance-scope", async (client) => {
      const worker = await client.query<{ department_id: string }>("SELECT department_id FROM workers WHERE id = $1", [workerId]);
      if (!worker.rows[0]) throw new AppError("NOT_FOUND", "Radnik nije pronađen.");
      requireWorkerScope(actor, workerId, worker.rows[0].department_id);
      return this.listAttendanceInTransaction(client, actor, { ...filters, workerId });
    });
  }

  async recalculateAttendanceDay(
    actor: ActorContext,
    attendanceDayId: string,
    input: AttendanceRecalculationWrite,
    revision: string,
    requestId: string
  ): Promise<AttendanceRecalculationView> {
    return this.attendanceCalculations.recalculateAttendanceDay(actor, attendanceDayId, input, revision, requestId);
  }

  async listLeaveRequests(
    actor: ActorContext,
    filters: { from: string; to: string; departmentId?: string; leaveStatus?: RequestStatus; cursor?: string; limit: number }
  ): Promise<Page<LeaveRequestView>> {
    requireBoundedDateRange(filters.from, filters.to);
    const coveredSelect = this.coveredDateReads ? `, l.reservation_submission_key IS NOT NULL AS covered_workflow,
      CASE WHEN l.status = 'approved' AND l.reservation_submission_key IS NOT NULL THEN ARRAY(
        SELECT to_char(d.absence_date, 'YYYY-MM-DD')
        FROM annual_leave_decision_dates d
        WHERE d.organization_id = l.organization_id AND d.request_id = l.id
          AND d.approved_revision IS NOT NULL
        ORDER BY d.absence_date
      ) END AS approved_dates` : "";
    return withTenant(this.mvpPool, actor, "list-leave-requests", async (client) => {
      const after = decodeTimelineCursor(filters.cursor);
      const params = [filters.from, filters.to, actor.role, actor.departmentIds, actor.selfWorkerId, filters.departmentId ?? null, filters.leaveStatus ?? null];
      const rows = await client.query<LeaveRow>(
        `${leaveSelect}${coveredSelect}
         FROM leave_requests l JOIN workers w ON w.id = l.worker_id
         WHERE l.end_date >= $1::date AND l.start_date <= $2::date
           AND ($3::text <> 'manager' OR w.department_id = ANY($4::uuid[]))
           AND ($3::text <> 'worker' OR w.id = $5::uuid)
           AND ($3::text <> 'accountant' OR l.status = 'approved')
           AND ($6::uuid IS NULL OR w.department_id = $6)
           AND ($7::text IS NULL OR l.status = $7)
           AND ($8::timestamptz IS NULL OR (l.created_at, l.id) < ($8::timestamptz, $9::uuid))
         ORDER BY l.created_at DESC, l.id DESC LIMIT $10`,
        [...params, after?.at ?? null, after?.id ?? null, filters.limit + 1]
      );
      const count = await client.query<{ count: string }>(
        `SELECT COUNT(*)::text AS count FROM leave_requests l JOIN workers w ON w.id = l.worker_id
         WHERE l.end_date >= $1::date AND l.start_date <= $2::date
           AND ($3::text <> 'manager' OR w.department_id = ANY($4::uuid[]))
           AND ($3::text <> 'worker' OR w.id = $5::uuid)
           AND ($3::text <> 'accountant' OR l.status = 'approved')
           AND ($6::uuid IS NULL OR w.department_id = $6)
           AND ($7::text IS NULL OR l.status = $7)`,
        params
      );
      const hasMore = rows.rows.length > filters.limit;
      const pageRows = rows.rows.slice(0, filters.limit);
      return {
        items: pageRows.map((row) => actor.role === "accountant" ? { ...leaveView(row), note: "", decisionNote: null } : leaveView(row)),
        page: { nextCursor: hasMore && pageRows.at(-1) ? encodeTimelineCursor(pageRows.at(-1)!.created_at, pageRows.at(-1)!.id) : null, total: Number(count.rows[0]?.count ?? 0) }
      };
    });
  }

  async createLeaveRequest(actor: ActorContext, input: LeaveRequestWrite, requestId: string): Promise<LeaveRequestView> {
    requireRole(actor, ["worker"]);
    const workerId = actor.selfWorkerId;
    if (!workerId) throw new AppError("FORBIDDEN", "Korisnik nije povezan s radnikom.");
    requireBoundedDateRange(input.startDate, input.endDate);
    try {
      return await withTenant(this.mvpPool, actor, requestId, async (client) => {
        const days = await workingDays(client, input.startDate, input.endDate);
        if (days <= 0) throw new AppError("VALIDATION_FAILED", "Odabrano razdoblje nema radnih dana.");
        const worker = await lockActiveLeaveWorker(client, workerId);
        await requireNonOverlappingLeave(client, workerId, input.startDate, input.endDate, this.coveredDateReads);
        const overtime = await planOvertimeTimeOff(client, workerId, input);
        if (input.typeCode === "annual_leave") {
          const firstYear = Number(input.startDate.slice(0, 4));
          const lastYear = Number(input.endDate.slice(0, 4));
          for (let year = firstYear; year <= lastYear; year += 1) {
            const yearStart = `${year}-01-01`;
            const yearEnd = `${year}-12-31`;
            const requestedDays = await workingDays(
              client,
              input.startDate > yearStart ? input.startDate : yearStart,
              input.endDate < yearEnd ? input.endDate : yearEnd
            );
            const used = await client.query<{ days: number }>(
              `SELECT COALESCE(SUM(days.working_days), 0)::integer AS days
               FROM leave_requests l
               CROSS JOIN LATERAL (${leaveBalanceWorkingDaysSql(this.coveredDateReads)}) days
               WHERE l.worker_id = $2 AND l.leave_type = 'annual_leave'
                 AND l.status IN ('pending', 'approved')
                 AND l.end_date >= make_date($1, 1, 1) AND l.start_date <= make_date($1, 12, 31)`,
              [year, workerId]
            );
            if ((used.rows[0]?.days ?? 0) + requestedDays > worker.annual_leave_allowance) {
              throw new AppError("VALIDATION_FAILED", `Zahtjev prelazi raspoloživi fond godišnjeg odmora za ${year}. godinu.`);
            }
          }
        }
        const result = await client.query<LeaveRow>(
          `INSERT INTO leave_requests (
             organization_id, worker_id, leave_type, start_date, end_date, working_days, note${overtime ? ", overtime_minutes" : ""}
           ) VALUES ($1, $2, $3, $4, $5, $6, $7${overtime ? ", $8" : ""})
           RETURNING id, worker_id, leave_type, start_date::text, end_date::text, working_days, note, status,
             (to_jsonb(leave_requests)->>'overtime_minutes')::integer AS overtime_minutes,
             created_at, decided_at, decided_by, decision_note, revision`,
          [actor.organizationId, workerId, input.typeCode, input.startDate, input.endDate, overtime?.fullDays ?? days,
            input.note ?? null, ...(overtime ? [overtime.minutes] : [])]
        );
        const row = result.rows[0]!;
        await insertAudit(client, actor, requestId, "leave_request.create", "leave_request", row.id, null, row, "leave");
        return leaveView(row);
      });
    } catch (error) {
      return normalizeDatabaseError(error);
    }
  }

  async approveLeaveRequest(actor: ActorContext, requestIdValue: string, revision: string, note: string | undefined, requestId: string): Promise<LeaveRequestView> {
    requireRole(actor, ["admin", "manager"]);
    return this.decideLeave(actor, requestIdValue, revision, "approved", note ?? null, requestId);
  }

  async rejectLeaveRequest(actor: ActorContext, requestIdValue: string, revision: string, note: string, requestId: string): Promise<LeaveRequestView> {
    requireRole(actor, ["admin", "manager"]);
    return this.decideLeave(actor, requestIdValue, revision, "rejected", note, requestId);
  }

  async revokeOvertimeLeaveRequest(actor: ActorContext, requestIdValue: string, revision: string, note: string, requestId: string): Promise<LeaveRequestView> {
    requireRole(actor, ["admin", "manager"]);
    return this.decideLeave(actor, requestIdValue, revision, "cancelled", note, requestId);
  }

  async cancelOwnLeaveRequest(actor: ActorContext, requestIdValue: string, revision: string, requestId: string): Promise<LeaveRequestView> {
    requireRole(actor, ["worker"]);
    if (!actor.selfWorkerId) throw new AppError("FORBIDDEN", "Korisnik nije povezan s radnikom.");
    return withTenant(this.mvpPool, actor, requestId, async (client) => {
      const before = await client.query<LeaveRow>(
        `${leaveSelect} FROM leave_requests l JOIN workers w ON w.id = l.worker_id WHERE l.id = $1 FOR UPDATE OF l`,
        [requestIdValue]
      );
      const row = before.rows[0];
      if (!row) throw new AppError("NOT_FOUND", "Zahtjev nije pronađen.");
      if (row.worker_id !== actor.selfWorkerId) throw new AppError("FORBIDDEN", "Možete poništiti samo vlastiti zahtjev.");
      if (String(row.revision) !== revision || row.status !== "pending") throw new AppError("STALE_REVISION", "Zahtjev više nije na čekanju.");
      const updated = await client.query<LeaveRow>(
        `UPDATE leave_requests SET status = 'cancelled', decided_by = $2, decided_at = clock_timestamp(),
           decision_note = 'Poništio radnik.', revision = revision + 1
         WHERE id = $1 RETURNING id, worker_id, leave_type, start_date::text, end_date::text, working_days, note,
           status, created_at, decided_at, decided_by, decision_note, revision,
           (to_jsonb(leave_requests)->>'overtime_minutes')::integer AS overtime_minutes`,
        [requestIdValue, actor.userId]
      );
      const result = updated.rows[0]!;
      await insertAudit(client, actor, requestId, "leave_request.cancel", "leave_request", result.id, row, result, "leave");
      return leaveView(result);
    });
  }

  async listCorrectionRequests(
    actor: ActorContext,
    filters: { from: string; to: string; correctionStatus?: RequestStatus; cursor?: string; limit: number }
  ): Promise<Page<CorrectionRequestView>> {
    requireRole(actor, ["admin", "manager", "worker"]);
    requireBoundedDateRange(filters.from, filters.to);
    return withTenant(this.mvpPool, actor, "list-corrections", async (client) => {
      const after = decodeTimelineCursor(filters.cursor);
      const params = [filters.from, filters.to, actor.role, actor.departmentIds, actor.selfWorkerId, filters.correctionStatus ?? null];
      const result = await client.query<CorrectionRow>(
        `${correctionSelect}
         FROM correction_requests c
         JOIN attendance_days a ON a.id = c.attendance_day_id
         JOIN workers w ON w.id = a.worker_id
         WHERE c.created_at >= $1::date AND c.created_at < ($2::date + interval '1 day')
           AND ($3::text <> 'manager' OR w.department_id = ANY($4::uuid[]))
           AND ($3::text <> 'worker' OR w.id = $5::uuid)
           AND ($6::text IS NULL OR c.status = $6)
           AND ($7::timestamptz IS NULL OR (c.created_at, c.id) < ($7::timestamptz, $8::uuid))
         ORDER BY c.created_at DESC, c.id DESC LIMIT $9`,
        [...params, after?.at ?? null, after?.id ?? null, filters.limit + 1]
      );
      const count = await client.query<{ count: string }>(
        `SELECT COUNT(*)::text AS count FROM correction_requests c
         JOIN attendance_days a ON a.id = c.attendance_day_id
         JOIN workers w ON w.id = a.worker_id
         WHERE c.created_at >= $1::date AND c.created_at < ($2::date + interval '1 day')
           AND ($3::text <> 'manager' OR w.department_id = ANY($4::uuid[]))
           AND ($3::text <> 'worker' OR w.id = $5::uuid)
           AND ($6::text IS NULL OR c.status = $6)`,
        params
      );
      const hasMore = result.rows.length > filters.limit;
      const rows = result.rows.slice(0, filters.limit);
      return {
        items: rows.map(correctionView),
        page: { nextCursor: hasMore && rows.at(-1) ? encodeTimelineCursor(rows.at(-1)!.created_at, rows.at(-1)!.id) : null, total: Number(count.rows[0]?.count ?? 0) }
      };
    });
  }

  async createCorrectionRequest(actor: ActorContext, input: CorrectionRequestWrite, requestId: string): Promise<CorrectionRequestView> {
    requireRole(actor, ["worker"]);
    if (!actor.selfWorkerId) throw new AppError("FORBIDDEN", "Korisnik nije povezan s radnikom.");
    if (input.reason.trim().length < 3) throw new AppError("VALIDATION_FAILED", "Razlog korekcije mora imati najmanje tri znaka.");
    const { checkIn, checkOut } = correctionTimes(input.newCheckIn, input.newCheckOut);
    try {
      return await withTenant(this.mvpPool, actor, requestId, async (client) => {
        const periodResult = await client.query<{ work_date: string; worker_id: string; department_id: string }>(
          `SELECT a.work_date::text, a.worker_id, w.department_id FROM attendance_days a
           JOIN workers w ON w.id = a.worker_id WHERE a.id = $1`, [input.attendanceDayId]
        );
        const periodDay = periodResult.rows[0];
        if (!periodDay) throw new AppError("NOT_FOUND", "Evidencijski zapis nije pronađen.");
        requireWorkerScope(actor, periodDay.worker_id, periodDay.department_id);
        const period = attendancePeriodParts(periodDay.work_date);
        await lockAttendancePeriod(client, actor.organizationId, period.year, period.month);
        if (isAttendancePeriodLocked(await attendancePeriodState(client, period.year, period.month))) {
          throw new AppError("CONFLICT", "Mjesec je zaključan za izmjene.");
        }
        const day = await client.query<AttendanceRow & { department_id: string }>(
          `${attendanceSelect}, w.department_id
           FROM attendance_days a JOIN workers w ON w.id = a.worker_id
           WHERE a.id = $1 FOR UPDATE OF a`,
          [input.attendanceDayId]
        );
        const row = day.rows[0];
        if (!row) throw new AppError("NOT_FOUND", "Evidencijski zapis nije pronađen.");
        if (row.worker_id !== actor.selfWorkerId) throw new AppError("FORBIDDEN", "Korekciju možete zatražiti samo za vlastiti zapis.");
        const aligned = await client.query<{ aligned: boolean }>(
          "SELECT (($1::timestamptz AT TIME ZONE $3)::date = $2::date) AS aligned",
          [checkIn.toISOString(), dateOnly(row.work_date), attendanceTimezone(row)]
        );
        if (aligned.rows[0]?.aligned !== true) {
          throw new AppError("VALIDATION_FAILED", "Nova prijava mora pripadati datumu evidencije u njezinoj povijesnoj vremenskoj zoni.");
        }
        const beforeValues = { checkIn: row.check_in ? iso(row.check_in) : null, checkOut: row.check_out ? iso(row.check_out) : null };
        const requestedValues = { checkIn: checkIn.toISOString(), checkOut: checkOut.toISOString() };
        const created = await client.query<CorrectionRow>(
          `INSERT INTO correction_requests (
             organization_id, attendance_day_id, requested_by, before_values, requested_values, reason
           ) VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, $6)
           RETURNING id, attendance_day_id, $7::uuid AS worker_id, before_values, requested_values,
             reason, status, created_at, decided_at, decided_by, decision_note, revision`,
          [actor.organizationId, input.attendanceDayId, actor.userId, JSON.stringify(beforeValues), JSON.stringify(requestedValues), input.reason.trim(), actor.selfWorkerId]
        );
        const result = created.rows[0]!;
        await insertAudit(client, actor, requestId, "correction_request.create", "correction_request", result.id, null, result, "corrections");
        return correctionView(result);
      });
    } catch (error) {
      return normalizeDatabaseError(error);
    }
  }

  async approveCorrectionRequest(
    actor: ActorContext,
    requestIdValue: string,
    revision: string,
    note: string | undefined,
    requestId: string
  ): Promise<CorrectionDecisionView> {
    requireRole(actor, ["admin", "manager"]);
    return withTenant(this.mvpPool, actor, requestId, async (client) => {
      const periodResult = await client.query<{ work_date: string; worker_id: string; department_id: string }>(
        `SELECT a.work_date::text, a.worker_id, w.department_id FROM correction_requests c
         JOIN attendance_days a ON a.id = c.attendance_day_id
         JOIN workers w ON w.id = a.worker_id WHERE c.id = $1`, [requestIdValue]
      );
      const periodDay = periodResult.rows[0];
      if (!periodDay) throw new AppError("NOT_FOUND", "Zahtjev za korekciju nije pronađen.");
      requireWorkerScope(actor, periodDay.worker_id, periodDay.department_id);
      const period = attendancePeriodParts(periodDay.work_date);
      await lockAttendancePeriod(client, actor.organizationId, period.year, period.month);
      if (isAttendancePeriodLocked(await attendancePeriodState(client, period.year, period.month))) {
        throw new AppError("CONFLICT", "Mjesec je zaključan za izmjene.");
      }
      const requestResult = await client.query<CorrectionRow>(
        `${correctionSelect}
         FROM correction_requests c
         JOIN attendance_days a ON a.id = c.attendance_day_id
         JOIN workers w ON w.id = a.worker_id
         WHERE c.id = $1 FOR UPDATE OF c, a`,
        [requestIdValue]
      );
      const requestRow = requestResult.rows[0];
      if (!requestRow) throw new AppError("NOT_FOUND", "Zahtjev za korekciju nije pronađen.");
      requireWorkerScope(actor, requestRow.worker_id, requestRow.department_id);
      if (String(requestRow.revision) !== revision || requestRow.status !== "pending") throw new AppError("STALE_REVISION", "Zahtjev više nije na čekanju.");
      const beforeDay = await client.query<AttendanceRow>(`${attendanceSelect} FROM attendance_days a WHERE a.id = $1`, [requestRow.attendance_day_id]);
      const attendanceRow = beforeDay.rows[0]!;
      const values = jsonObject<{ checkIn?: string | null; checkOut?: string | null }>(requestRow.requested_values);
      if (!values.checkIn || !values.checkOut) throw new AppError("VALIDATION_FAILED", "Zahtjev nema potpuna vremena korekcije.");
      const beforeValues = jsonObject<{ checkIn?: string | null; checkOut?: string | null }>(requestRow.before_values);
      const currentCheckIn = attendanceRow.check_in ? iso(attendanceRow.check_in) : null;
      const currentCheckOut = attendanceRow.check_out ? iso(attendanceRow.check_out) : null;
      if ((beforeValues.checkIn ?? null) !== currentCheckIn || (beforeValues.checkOut ?? null) !== currentCheckOut) {
        throw new AppError("CONFLICT", "Evidencija se promijenila nakon slanja zahtjeva; zahtjev treba ponovno provjeriti.");
      }
      const { checkIn, checkOut } = correctionTimes(values.checkIn, values.checkOut);
      const aligned = await client.query<{ aligned: boolean }>(
        "SELECT (($1::timestamptz AT TIME ZONE $3)::date = $2::date) AS aligned",
        [checkIn.toISOString(), dateOnly(attendanceRow.work_date), attendanceTimezone(attendanceRow)]
      );
      if (aligned.rows[0]?.aligned !== true) {
        throw new AppError("VALIDATION_FAILED", "Nova prijava mora pripadati datumu evidencije u njezinoj povijesnoj vremenskoj zoni.");
      }
      const duration = Math.max(0, Math.floor((checkOut.getTime() - checkIn.getTime()) / 60_000) - attendanceRow.break_minutes);
      await client.query(
        `UPDATE attendance_days SET check_in = $2, check_out = $3, worked_minutes = $4,
           status = 'corrected', revision = revision + 1
         WHERE id = $1`,
        [requestRow.attendance_day_id, checkIn.toISOString(), checkOut.toISOString(), duration]
      );
      const updatedDay = await client.query<AttendanceRow>(
        `${attendanceSelect} FROM attendance_days a WHERE a.id = $1`, [requestRow.attendance_day_id]
      );
      const updatedRequest = await client.query<CorrectionRow>(
        `UPDATE correction_requests SET status = 'approved', decided_by = $2, decided_at = clock_timestamp(),
           decision_note = $3, revision = revision + 1
         WHERE id = $1
         RETURNING id, attendance_day_id, $4::uuid AS worker_id, before_values, requested_values,
           reason, status, created_at, decided_at, decided_by, decision_note, revision`,
        [requestIdValue, actor.userId, note ?? null, requestRow.worker_id]
      );
      const auditEventId = await insertAudit(
        client, actor, requestId, "correction_request.approve", "attendance_day", requestRow.attendance_day_id,
        attendanceRow, updatedDay.rows[0], "corrections"
      );
      return { request: correctionView(updatedRequest.rows[0]!), attendanceDay: attendanceView(updatedDay.rows[0]!), auditEventId };
    });
  }

  async rejectCorrectionRequest(actor: ActorContext, requestIdValue: string, revision: string, note: string, requestId: string): Promise<CorrectionRequestView> {
    requireRole(actor, ["admin", "manager"]);
    return this.decideCorrection(actor, requestIdValue, revision, "rejected", note, requestId);
  }

  async cancelOwnCorrectionRequest(actor: ActorContext, requestIdValue: string, revision: string, requestId: string): Promise<CorrectionRequestView> {
    requireRole(actor, ["worker"]);
    if (!actor.selfWorkerId) throw new AppError("FORBIDDEN", "Korisnik nije povezan s radnikom.");
    return withTenant(this.mvpPool, actor, requestId, async (client) => {
      const before = await client.query<CorrectionRow>(
        `${correctionSelect}
         FROM correction_requests c JOIN attendance_days a ON a.id = c.attendance_day_id
         JOIN workers w ON w.id = a.worker_id WHERE c.id = $1 FOR UPDATE OF c`,
        [requestIdValue]
      );
      const row = before.rows[0];
      if (!row) throw new AppError("NOT_FOUND", "Zahtjev za korekciju nije pronađen.");
      if (row.worker_id !== actor.selfWorkerId) throw new AppError("FORBIDDEN", "Možete poništiti samo vlastiti zahtjev.");
      if (String(row.revision) !== revision || row.status !== "pending") throw new AppError("STALE_REVISION", "Zahtjev više nije na čekanju.");
      const updated = await client.query<CorrectionRow>(
        `UPDATE correction_requests SET status = 'cancelled', decided_by = $2, decided_at = clock_timestamp(),
           decision_note = 'Poništio radnik.', revision = revision + 1
         WHERE id = $1
         RETURNING id, attendance_day_id, $3::uuid AS worker_id, before_values, requested_values,
           reason, status, created_at, decided_at, decided_by, decision_note, revision`,
        [requestIdValue, actor.userId, row.worker_id]
      );
      const result = updated.rows[0]!;
      await insertAudit(client, actor, requestId, "correction_request.cancel", "correction_request", result.id, row, result, "corrections");
      return correctionView(result);
    });
  }

  async listReportExports(actor: ActorContext, cursor: string | undefined, limit: number): Promise<Page<ReportExportView>> {
    return this.reports.listExports(actor, cursor, limit);
  }

  async createReportExport(actor: ActorContext, input: ReportExportWrite, requestId: string): Promise<ReportExportView> {
    return this.reports.createExport(actor, input, requestId);
  }

  async getReportExport(actor: ActorContext, exportId: string): Promise<ReportExportView> {
    return this.reports.getExport(actor, exportId);
  }

  async downloadReportExport(actor: ActorContext, exportId: string): Promise<ReportArtifact> {
    return this.reports.downloadExport(actor, exportId);
  }

  async verifyReportExport(actor: ActorContext, exportId: string): Promise<ReportExportVerificationView> {
    return this.reports.verifyExport(actor, exportId);
  }

  async listAuditEvents(
    actor: ActorContext,
    filters: { from: string; to: string; module?: string; entityId?: string; cursor?: string; limit: number }
  ): Promise<Page<AuditEventView>> {
    requireRole(actor, ["admin"]);
    requireBoundedDateRange(filters.from, filters.to);
    return withTenant(this.mvpPool, actor, "list-audit-events", async (client) => {
      const after = decodeTimelineCursor(filters.cursor);
      const params = [filters.from, filters.to, filters.module ?? null, filters.entityId ?? null];
      const result = await client.query<AuditRow>(
        `SELECT id, actor_type, actor_id, action, entity_type, entity_id, before_json, after_json,
           request_id, occurred_at, metadata
         FROM audit_events
         WHERE occurred_at >= $1::date AND occurred_at < ($2::date + interval '1 day')
           AND ($3::text IS NULL OR COALESCE(metadata->>'module', entity_type) = $3)
           AND ($4::uuid IS NULL OR entity_id = $4)
           AND ($5::timestamptz IS NULL OR (occurred_at, id) < ($5::timestamptz, $6::uuid))
         ORDER BY occurred_at DESC, id DESC LIMIT $7`,
        [...params, after?.at ?? null, after?.id ?? null, filters.limit + 1]
      );
      const count = await client.query<{ count: string }>(
        `SELECT COUNT(*)::text AS count FROM audit_events
         WHERE occurred_at >= $1::date AND occurred_at < ($2::date + interval '1 day')
           AND ($3::text IS NULL OR COALESCE(metadata->>'module', entity_type) = $3)
           AND ($4::uuid IS NULL OR entity_id = $4)`,
        params
      );
      const hasMore = result.rows.length > filters.limit;
      const rows = result.rows.slice(0, filters.limit);
      const items = rows.map((row): AuditEventView => {
        const metadata = jsonObject<Record<string, unknown>>(row.metadata);
        return {
          id: row.id,
          actorType: row.actor_type,
          actorId: row.actor_id,
          action: row.action,
          module: typeof metadata.module === "string" ? metadata.module : row.entity_type,
          entityType: row.entity_type,
          entityId: row.entity_id ?? row.id,
          before: row.before_json === null ? null : jsonObject<Record<string, unknown>>(row.before_json),
          after: row.after_json === null ? null : jsonObject<Record<string, unknown>>(row.after_json),
          createdAt: iso(row.occurred_at),
          requestId: row.request_id
        };
      });
      return {
        items,
        page: { nextCursor: hasMore && rows.at(-1) ? encodeTimelineCursor(rows.at(-1)!.occurred_at, rows.at(-1)!.id) : null, total: Number(count.rows[0]?.count ?? 0) }
      };
    });
  }

  async listTerminals(actor: ActorContext): Promise<TerminalView[]> {
    requireRole(actor, ["admin", "manager"]);
    return withTenant(this.mvpPool, actor, "list-terminals", async (client) => {
      const result = await client.query<TerminalRow>(
        `SELECT id, name, location,
           CASE WHEN status = 'online' AND (last_seen_at IS NULL OR last_seen_at < clock_timestamp() - interval '2 minutes')
             THEN 'offline' ELSE status END AS status,
           last_seen_at, queue_depth, clock_offset_seconds, revision
         FROM terminals ORDER BY name`
      );
      return result.rows.map(terminalView);
    });
  }

  async pairTerminal(actor: ActorContext, input: TerminalPairWrite, requestId: string): Promise<TerminalPairView> {
    requireRole(actor, ["admin"]);
    if (input.name.trim().length < 2 || input.location.trim().length < 2) {
      throw new AppError("VALIDATION_FAILED", "Naziv i lokacija terminala moraju imati najmanje dva znaka.");
    }
    if (!safeSecretEquals(input.activationCode, this.config.terminalActivationCode)) {
      throw new AppError("VALIDATION_FAILED", "Aktivacijski kod terminala nije valjan.");
    }
    const credential = createOpaqueToken();
    const encrypted = encryptDeviceCredential(this.config.deviceCredentialEncryptionKey, credential);
    return withTenant(this.mvpPool, actor, requestId, async (client) => {
      await requireTerminalPairingAllowed(client, actor.organizationId);
      const terminal = await client.query<TerminalRow>(
        `INSERT INTO terminals (organization_id, name, location, status)
         VALUES ($1, $2, $3, 'offline')
         RETURNING id, name, location, status, last_seen_at, queue_depth, clock_offset_seconds, revision`,
        [actor.organizationId, input.name.trim(), input.location.trim()]
      );
      const row = terminal.rows[0]!;
      const acknowledgementKey = await client.query<{ id: string; acknowledgement_key_version: number }>(
        `INSERT INTO terminal_credentials (
           organization_id, terminal_id, credential_hash, credential_ciphertext, credential_iv,
           credential_auth_tag, key_version
         ) VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING id, acknowledgement_key_version`,
        [actor.organizationId, row.id, hashToken(credential), encrypted.ciphertext, encrypted.iv, encrypted.authTag, encrypted.keyVersion]
      );
      await insertAudit(client, actor, requestId, "terminal.pair", "terminal", row.id, null, terminalView(row), "terminals");
      return {
        terminal: terminalView(row),
        deviceCredential: credential,
        acknowledgementKey: {
          id: acknowledgementKey.rows[0]!.id,
          version: acknowledgementKey.rows[0]!.acknowledgement_key_version,
          derivation: "BSS-TERMINAL-ACK-KEY-V1"
        }
      };
    });
  }

  async revokeTerminal(actor: ActorContext, terminalId: string, revision: string, requestId: string): Promise<TerminalView> {
    requireRole(actor, ["admin"]);
    return withTenant(this.mvpPool, actor, requestId, async (client) => {
      await lockTerminalEventLifecycle(client, actor.organizationId);
      const before = await client.query<TerminalRow>(`${terminalSelect} FROM terminals WHERE id = $1 FOR UPDATE`, [terminalId]);
      const row = before.rows[0];
      if (!row) throw new AppError("NOT_FOUND", "Terminal nije pronađen.");
      if (String(row.revision) !== revision) throw new AppError("STALE_REVISION", "Terminal je u međuvremenu promijenjen.");
      const updated = await client.query<TerminalRow>(
        `UPDATE terminals SET status = 'revoked', revision = revision + 1 WHERE id = $1
         RETURNING id, name, location, status, last_seen_at, queue_depth, clock_offset_seconds, revision`,
        [terminalId]
      );
      await client.query("UPDATE terminal_credentials SET revoked_at = transaction_timestamp(), valid_to = transaction_timestamp() WHERE terminal_id = $1 AND revoked_at IS NULL", [terminalId]);
      await insertAudit(client, actor, requestId, "terminal.revoke", "terminal", terminalId, row, updated.rows[0], "terminals");
      return terminalView(updated.rows[0]!);
    });
  }

  async ingestTerminalEventBatch(proof: DeviceRequestProof, input: TerminalEventBatchWrite, requestId: string): Promise<TerminalEventBatchView> {
    return this.withVerifiedDevice(proof, requestId, (client, organizationId, terminalId) =>
      this.attendanceCalculations.ingestVerifiedTerminalBatch(client, organizationId, terminalId, input, requestId)
    );
  }

  async rotateTerminalCredential(
    actor: ActorContext,
    terminalId: string,
    input: TerminalCredentialRotationWrite,
    revision: string,
    requestId: string
  ): Promise<TerminalCredentialRotationView> {
    requireRole(actor, ["admin"]);
    const credential = createOpaqueToken();
    const encrypted = encryptDeviceCredential(this.config.deviceCredentialEncryptionKey, credential);
    return withTenant(this.mvpPool, actor, requestId, async (client) => {
      await lockTerminalEventLifecycle(client, actor.organizationId);
      const before = await client.query<TerminalRow>(`${terminalSelect} FROM terminals WHERE id = $1 FOR UPDATE`, [terminalId]);
      const row = before.rows[0];
      if (!row) throw new AppError("NOT_FOUND", "Terminal nije pronađen.");
      if (row.status === "revoked") throw new AppError("CONFLICT", "Opozvani terminal ne može dobiti novu vjerodajnicu.");
      if (String(row.revision) !== revision) throw new AppError("STALE_REVISION", "Terminal je u međuvremenu promijenjen.");
      const versionResult = await client.query<{ next_version: number }>(
        `SELECT COALESCE(MAX(acknowledgement_key_version), 0)::integer + 1 AS next_version
         FROM terminal_credentials WHERE terminal_id = $1`,
        [terminalId]
      );
      const nextVersion = versionResult.rows[0]!.next_version;
      await client.query(
        `UPDATE terminal_credentials SET valid_to = transaction_timestamp(),
           revoked_at = CASE WHEN $2 = 'suspected_compromise' THEN transaction_timestamp() ELSE revoked_at END
         WHERE terminal_id = $1 AND valid_to IS NULL AND revoked_at IS NULL`,
        [terminalId, input.reason]
      );
      const newKey = await client.query<{ id: string }>(
        `INSERT INTO terminal_credentials (
           organization_id, terminal_id, credential_hash, credential_ciphertext, credential_iv,
           credential_auth_tag, key_version, acknowledgement_key_version, valid_from
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, transaction_timestamp()) RETURNING id`,
        [actor.organizationId, terminalId, hashToken(credential), encrypted.ciphertext, encrypted.iv,
          encrypted.authTag, encrypted.keyVersion, nextVersion]
      );
      const updated = await client.query<TerminalRow>(
        `UPDATE terminals SET revision = revision + 1 WHERE id = $1
         RETURNING id, name, location, status, last_seen_at, queue_depth, clock_offset_seconds, revision`,
        [terminalId]
      );
      const terminal = terminalView(updated.rows[0]!);
      await insertAudit(client, actor, requestId, "terminal.credential.rotate", "terminal", terminalId,
        { ...terminalView(row), acknowledgementKeyVersion: nextVersion - 1 },
        { ...terminal, acknowledgementKeyId: newKey.rows[0]!.id, acknowledgementKeyVersion: nextVersion,
          rotationReason: input.reason }, "terminals");
      return {
        terminal,
        deviceCredential: credential,
        acknowledgementKey: { id: newKey.rows[0]!.id, version: nextVersion, derivation: "BSS-TERMINAL-ACK-KEY-V1" }
      };
    });
  }

  async resolveTerminalEventReconciliation(
    actor: ActorContext,
    attendanceEventId: string,
    input: TerminalEventReconciliationWrite,
    requestId: string
  ): Promise<TerminalEventReconciliationView> {
    return this.attendanceCalculations.resolveTerminalEventReconciliation(actor, attendanceEventId, input, requestId);
  }

  async terminalHeartbeat(proof: DeviceRequestProof, input: TerminalHeartbeatWrite, requestId: string): Promise<void> {
    await this.withVerifiedDevice(proof, requestId, async (client, organizationId, terminalId) => {
      await client.query(
        `UPDATE terminals SET status = 'online', last_seen_at = clock_timestamp(), queue_depth = $2,
           clock_offset_seconds = $3, software_version = $4, revision = revision + 1
         WHERE id = $1`,
        [terminalId, input.queueDepth, input.deviceClockOffsetSeconds ?? 0, input.softwareVersion]
      );
      await client.query(
        `INSERT INTO audit_events (
           organization_id, actor_type, actor_id, action, entity_type, entity_id, request_id, metadata
         ) VALUES ($1, 'terminal', $2, 'terminal.heartbeat', 'terminal', $2, $3, $4::jsonb)`,
        [organizationId, terminalId, requestId, JSON.stringify({ module: "terminals", sequence: input.sequence, queueDepth: input.queueDepth })]
      );
    });
  }

  private async listAttendanceInTransaction(
    client: TenantTransaction,
    actor: ActorContext,
    filters: { from: string; to: string; departmentId?: string; workerId?: string; attendanceStatus?: AttendanceStatus; cursor?: string; limit: number }
  ): Promise<AttendancePageView> {
    if (actor.role === "worker" && !actor.selfWorkerId) {
      throw new AppError("FORBIDDEN", "Korisnik nije povezan s radnikom.");
    }
    const after = decodeTimelineCursor(filters.cursor);
    const parameters = [
      filters.from,
      filters.to,
      actor.role,
      actor.departmentIds,
      actor.selfWorkerId,
      filters.departmentId ?? null,
      filters.workerId ?? null,
      filters.attendanceStatus ?? null
    ];
    const result = await client.query<AttendanceRow>(
      `${attendanceSelect}
       FROM attendance_days a JOIN workers w ON w.id = a.worker_id
       WHERE a.work_date BETWEEN $1::date AND $2::date
         AND ($3::text <> 'manager' OR w.department_id = ANY($4::uuid[]))
         AND ($3::text <> 'worker' OR w.id = $5::uuid)
         AND ($6::uuid IS NULL OR w.department_id = $6)
         AND ($7::uuid IS NULL OR w.id = $7)
         AND ($8::text IS NULL OR a.status = $8)
         AND ($9::date IS NULL OR (a.work_date, a.id) < ($9::date, $10::uuid))
       ORDER BY a.work_date DESC, a.id DESC LIMIT $11`,
      [...parameters, after?.at ?? null, after?.id ?? null, filters.limit + 1]
    );
    const totalsResult = await client.query<{
      row_count: string; completed_count: string; active_count: string; review_count: string;
      worked_minutes: string; planned_minutes: string; balance_minutes: string; revision: string;
    }>(
      `SELECT COUNT(*)::text AS row_count,
         COUNT(*) FILTER (WHERE a.check_out IS NOT NULL)::text AS completed_count,
         COUNT(*) FILTER (WHERE a.check_in IS NOT NULL AND a.check_out IS NULL)::text AS active_count,
         COUNT(*) FILTER (WHERE a.status IN ('late', 'incomplete'))::text AS review_count,
         COALESCE(SUM(a.worked_minutes), 0)::text AS worked_minutes,
         COALESCE(SUM(a.planned_minutes), 0)::text AS planned_minutes,
         COALESCE(SUM(a.worked_minutes - a.planned_minutes), 0)::text AS balance_minutes,
         COALESCE(MAX(a.revision), 0)::text AS revision
       FROM attendance_days a JOIN workers w ON w.id = a.worker_id
       WHERE a.work_date BETWEEN $1::date AND $2::date
         AND ($3::text <> 'manager' OR w.department_id = ANY($4::uuid[]))
         AND ($3::text <> 'worker' OR w.id = $5::uuid)
         AND ($6::uuid IS NULL OR w.department_id = $6)
         AND ($7::uuid IS NULL OR w.id = $7)
         AND ($8::text IS NULL OR a.status = $8)`,
      parameters
    );
    const totalsRow = totalsResult.rows[0]!;
    const hasMore = result.rows.length > filters.limit;
    const rows = result.rows.slice(0, filters.limit);
    const totals = {
      rowCount: Number(totalsRow.row_count),
      completedCount: Number(totalsRow.completed_count),
      activeCount: Number(totalsRow.active_count),
      reviewCount: Number(totalsRow.review_count),
      workedMinutes: Number(totalsRow.worked_minutes),
      plannedMinutes: Number(totalsRow.planned_minutes),
      balanceMinutes: Number(totalsRow.balance_minutes)
    };
    const items = rows.map(attendanceView);
    return {
      items,
      totals,
      page: { nextCursor: hasMore && rows.at(-1) ? encodeTimelineCursor(dateOnly(rows.at(-1)!.work_date), rows.at(-1)!.id) : null, total: totals.rowCount },
      datasetVersion: datasetVersion({ filters, totals, revision: totalsRow.revision, items })
    };
  }

  private async decideLeave(
    actor: ActorContext,
    requestIdValue: string,
    revision: string,
    status: "approved" | "rejected" | "cancelled",
    note: string | null,
    requestId: string
  ): Promise<LeaveRequestView> {
    return withTenant(this.mvpPool, actor, requestId, async (client) => {
      const before = await client.query<LeaveRow>(
        `${leaveSelect}, l.reservation_submission_key
         FROM leave_requests l JOIN workers w ON w.id = l.worker_id WHERE l.id = $1 FOR UPDATE OF l`,
        [requestIdValue]
      );
      const row = before.rows[0];
      if (!row) throw new AppError("NOT_FOUND", "Zahtjev nije pronađen.");
      requireWorkerScope(actor, row.worker_id, row.department_id);
      const requiredStatus = status === "cancelled" ? "approved" : "pending";
      if (String(row.revision) !== revision || row.status !== requiredStatus) throw new AppError("STALE_REVISION", "Status zahtjeva se promijenio.");
      if (status === "cancelled" && row.leave_type !== "overtime_time_off") {
        throw new AppError("CONFLICT", "Ova radnja vrijedi samo za odobreno korištenje prekovremenih.");
      }
      if (status !== "rejected") {
        if (row.reservation_submission_key != null) {
          throw new AppError("CONFLICT", "Zahtjev s rezervacijom zahtijeva postupak odobravanja rezervacije.");
        }
        await requireLeaveApprovalPeriods(client, actor.organizationId, dateOnly(row.start_date), dateOnly(row.end_date));
      }
      const result = await client.query<LeaveRow>(
        `UPDATE leave_requests SET status = $2, decided_by = $3, decided_at = clock_timestamp(),
           decision_note = $4, revision = revision + 1 WHERE id = $1
         RETURNING id, worker_id, leave_type, start_date::text, end_date::text, working_days, note,
           status, created_at, decided_at, decided_by, decision_note, revision,
           (to_jsonb(leave_requests)->>'overtime_minutes')::integer AS overtime_minutes`,
        [requestIdValue, status, actor.userId, note]
      );
      const updated = result.rows[0]!;
      const { reservation_submission_key: _submissionKey, ...beforeAudit } = row;
      await insertAudit(client, actor, requestId, `leave_request.${status}`, "leave_request", updated.id, beforeAudit, updated, "leave");
      return leaveView(updated);
    });
  }

  private async decideCorrection(
    actor: ActorContext,
    requestIdValue: string,
    revision: string,
    status: "rejected",
    note: string,
    requestId: string
  ): Promise<CorrectionRequestView> {
    return withTenant(this.mvpPool, actor, requestId, async (client) => {
      const before = await client.query<CorrectionRow>(
        `${correctionSelect}
         FROM correction_requests c JOIN attendance_days a ON a.id = c.attendance_day_id
         JOIN workers w ON w.id = a.worker_id WHERE c.id = $1 FOR UPDATE OF c`,
        [requestIdValue]
      );
      const row = before.rows[0];
      if (!row) throw new AppError("NOT_FOUND", "Zahtjev za korekciju nije pronađen.");
      requireWorkerScope(actor, row.worker_id, row.department_id);
      if (String(row.revision) !== revision || row.status !== "pending") throw new AppError("STALE_REVISION", "Zahtjev više nije na čekanju.");
      const result = await client.query<CorrectionRow>(
        `UPDATE correction_requests SET status = $2, decided_by = $3, decided_at = clock_timestamp(),
           decision_note = $4, revision = revision + 1 WHERE id = $1
         RETURNING id, attendance_day_id, $5::uuid AS worker_id, before_values, requested_values,
           reason, status, created_at, decided_at, decided_by, decision_note, revision`,
        [requestIdValue, status, actor.userId, note, row.worker_id]
      );
      const updated = result.rows[0]!;
      await insertAudit(client, actor, requestId, "correction_request.reject", "correction_request", updated.id, row, updated, "corrections");
      return correctionView(updated);
    });
  }

  private async withVerifiedDevice<T>(
    proof: DeviceRequestProof,
    requestId: string,
    operation: (client: TenantTransaction, organizationId: string, terminalId: string) => Promise<T>
  ): Promise<T> {
    type CredentialRow = {
      organization_id: string;
      terminal_id: string;
      terminal_status: TerminalView["status"];
      credential_hash: Buffer;
      credential_ciphertext: Buffer | null;
      credential_iv: Buffer | null;
      credential_auth_tag: Buffer | null;
      valid_from: string | Date;
      valid_to: string | Date | null;
      revoked_at: string | Date | null;
    };
    const lookup = await this.mvpPool.query<CredentialRow>("SELECT * FROM bss_terminal_credential_lookup($1)", [proof.terminalId]);
    const credential = lookup.rows[0];
    const now = Date.now();
    if (!credential || credential.terminal_status === "revoked" || credential.revoked_at ||
      new Date(credential.valid_from).getTime() > now ||
      (credential.valid_to && new Date(credential.valid_to).getTime() <= now) ||
      !credential.credential_ciphertext || !credential.credential_iv || !credential.credential_auth_tag) {
      throw new AppError("UNAUTHENTICATED", "Terminalski identitet nije valjan.");
    }
    let secret: string;
    try {
      secret = decryptDeviceCredential(this.config.deviceCredentialEncryptionKey, {
        ciphertext: credential.credential_ciphertext,
        iv: credential.credential_iv,
        authTag: credential.credential_auth_tag
      });
    } catch {
      throw new AppError("UNAUTHENTICATED", "Terminalski identitet nije valjan.");
    }
    const secretHash = hashToken(secret);
    if (secretHash.length !== credential.credential_hash.length || !timingSafeEqual(secretHash, credential.credential_hash) ||
      !verifyDeviceSignature(secret, {
        method: proof.method,
        path: proof.path,
        body: proof.rawBody,
        timestamp: proof.timestamp,
        nonce: proof.nonce
      }, proof.signature)) {
      throw new AppError("UNAUTHENTICATED", "Potpis terminalskog zahtjeva nije valjan.");
    }

    return withTransaction(
      this.mvpPool,
      async (client) => {
        await client.query("SELECT set_config('bss.organization_id', $1, true)", [credential.organization_id]);
        await client.query("SELECT set_config('bss.actor_id', $1, true)", [credential.terminal_id]);
        await client.query("SELECT set_config('bss.actor_role', 'terminal', true)");
        await client.query("SELECT set_config('bss.request_id', $1, true)", [requestId]);
        await client.query("SET LOCAL statement_timeout = '10s'");
        await lockTerminalEventLifecycle(client, credential.organization_id);
        const currentCredential = await client.query(
          `SELECT 1 FROM terminal_credentials
           WHERE terminal_id = $1 AND credential_hash = $2
             AND valid_from <= transaction_timestamp()
             AND (valid_to IS NULL OR valid_to > transaction_timestamp())
             AND (revoked_at IS NULL OR revoked_at > transaction_timestamp())`,
          [credential.terminal_id, secretHash]
        );
        if (!currentCredential.rows[0]) {
          throw new AppError("UNAUTHENTICATED", "Terminalska vjerodajnica više nije aktivna.");
        }
        const currentTerminal = await client.query<{ status: TerminalView["status"]; organization_status: EntityStatus }>(
          `SELECT t.status, o.status AS organization_status
           FROM terminals t JOIN organizations o ON o.id = t.organization_id
           WHERE t.id = $1 FOR SHARE OF t`,
          [credential.terminal_id]
        );
        if (!currentTerminal.rows[0] || currentTerminal.rows[0].status === "revoked" || currentTerminal.rows[0].organization_status !== "active") {
          throw new AppError("UNAUTHENTICATED", "Terminalski identitet više nije aktivan.");
        }
        try {
          await client.query(
            `INSERT INTO terminal_request_nonces (
               organization_id, terminal_id, nonce, request_timestamp, expires_at
             ) VALUES ($1, $2, $3, $4, $4::timestamptz + interval '10 minutes')`,
            [credential.organization_id, credential.terminal_id, proof.nonce, proof.timestamp]
          );
        } catch (error) {
          const code = typeof error === "object" && error !== null && "code" in error ? String(error.code) : "";
          if (code === "23505") throw new AppError("UNAUTHENTICATED", "Terminalski nonce je već iskorišten.");
          throw error;
        }
        await client.query("DELETE FROM terminal_request_nonces WHERE expires_at < clock_timestamp()");
      },
      (client) => operation(client, credential.organization_id, credential.terminal_id)
    );
  }

}
