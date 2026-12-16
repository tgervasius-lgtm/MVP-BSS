import type pg from "pg";
import { withTenant, type TenantTransaction } from "../db/tenant.js";
import { AppError } from "../domain/errors.js";
import type { ActorContext } from "../domain/types.js";
import { requireRole, requireWorkerScope } from "../security/rbac.js";
import { plannedMinutes } from "./attendance-calculation.js";
import type { LeaveRequestWrite, OvertimeBalance, OvertimeBankView, OvertimeSettlementView, OvertimeSettlementWrite } from "./contracts.js";
import { lockActiveLeaveWorker } from "./leave-calendar-days.js";
import { insertAudit } from "./mvp-audit.js";

type SettlementRow = {
  id: string;
  approval_reference: string;
  minutes: number;
  disposition: OvertimeSettlementWrite["disposition"];
  recorded_at: Date;
};

const settlementSelect = "id, approval_reference, minutes, disposition, recorded_at";

function settlementView(row: SettlementRow): OvertimeSettlementView {
  return {
    id: row.id, approvalReference: row.approval_reference, minutes: row.minutes,
    disposition: row.disposition, recordedAt: row.recorded_at.toISOString()
  };
}

export async function overtimeBalance(client: TenantTransaction, workerId: string): Promise<OvertimeBalance> {
  const result = await client.query<{ credited: string; reserved: string; used: string }>(
    `SELECT
       (SELECT COALESCE(SUM(minutes), 0)::text FROM overtime_settlements
        WHERE worker_id = $1 AND disposition = 'time_off') AS credited,
       COALESCE(SUM(overtime_minutes) FILTER (WHERE status = 'pending'), 0)::text AS reserved,
       COALESCE(SUM(overtime_minutes) FILTER (WHERE status = 'approved'), 0)::text AS used
     FROM leave_requests WHERE worker_id = $1 AND leave_type = 'overtime_time_off'
       AND status IN ('pending', 'approved')`,
    [workerId]
  );
  const row = result.rows[0]!;
  const creditedMinutes = Number(row.credited);
  const reservedMinutes = Number(row.reserved);
  const usedMinutes = Number(row.used);
  const balanceMinutes = creditedMinutes - usedMinutes;
  return { creditedMinutes, reservedMinutes, usedMinutes, balanceMinutes, availableMinutes: balanceMinutes - reservedMinutes };
}

export async function planOvertimeTimeOff(
  client: TenantTransaction, workerId: string, input: LeaveRequestWrite
): Promise<{ minutes: number; fullDays: number } | null> {
  if (input.typeCode !== "overtime_time_off") {
    if (input.overtimeMinutes !== undefined) throw new AppError("VALIDATION_FAILED", "Minute se unose samo za korištenje prekovremenih.");
    return null;
  }
  if (input.overtimeMinutes !== undefined &&
      (!Number.isSafeInteger(input.overtimeMinutes) || input.overtimeMinutes <= 0 || input.startDate !== input.endDate)) {
    throw new AppError("VALIDATION_FAILED", "Za korištenje u satima odaberi jedan radni datum i točno trajanje.");
  }
  const plans = await client.query<{ start_time: string | null; end_time: string | null; break_minutes: number | null }>(
    `SELECT shift.start_time::text, shift.end_time::text, shift.break_minutes
     FROM workers w JOIN organizations o ON o.id = w.organization_id
     CROSS JOIN generate_series($2::date, $3::date, interval '1 day') day(value)
     CROSS JOIN LATERAL (
       SELECT ((day.value::date + 1)::timestamp - interval '1 microsecond') AT TIME ZONE o.timezone AS instant
     ) moment
     LEFT JOIN LATERAL (
       SELECT v.start_time, v.end_time, v.break_minutes
       FROM worker_shift_assignments a JOIN shift_configuration_versions v
         ON v.organization_id = a.organization_id AND v.shift_id = a.shift_id
       WHERE a.organization_id = w.organization_id AND a.worker_id = w.id
         AND a.effective_from <= moment.instant AND (a.effective_to IS NULL OR a.effective_to > moment.instant)
         AND v.effective_from <= moment.instant AND (v.effective_to IS NULL OR v.effective_to > moment.instant)
         AND v.status = 'active'
       ORDER BY a.effective_from DESC, v.effective_from DESC LIMIT 1
     ) shift ON true
     WHERE w.id = $1 AND EXTRACT(ISODOW FROM day.value) < 6
       AND NOT EXISTS (SELECT 1 FROM holidays h WHERE h.holiday_date = day.value::date)
     ORDER BY day.value`,
    [workerId, input.startDate, input.endDate]
  );
  let planned = 0;
  for (const shift of plans.rows) {
    if (shift.start_time === null || shift.end_time === null || shift.break_minutes === null) {
      throw new AppError("VALIDATION_FAILED", "Za sve odabrane radne dane potrebna je planirana smjena.");
    }
    const daily = plannedMinutes(shift.start_time, shift.end_time, shift.break_minutes);
    if (daily <= 0) throw new AppError("VALIDATION_FAILED", "Planirana smjena mora imati radne minute.");
    planned += daily;
  }
  const minutes = input.overtimeMinutes ?? planned;
  if (minutes > planned || minutes <= 0) {
    throw new AppError("VALIDATION_FAILED", "Traženo trajanje mora biti unutar planiranih radnih minuta.");
  }
  if (minutes > (await overtimeBalance(client, workerId)).availableMinutes) {
    throw new AppError("CONFLICT", "Na kontu nema dovoljno raspoloživih odobrenih prekovremenih.");
  }
  return { minutes, fullDays: minutes === planned ? plans.rows.length : 0 };
}

export class PgOvertimeBankService {
  constructor(private readonly pool: pg.Pool) {}

  async read(actor: ActorContext, workerId: string, requestId: string): Promise<OvertimeBankView> {
    requireRole(actor, ["worker", "admin", "manager"]);
    return withTenant(this.pool, actor, requestId, async (client) => {
      const { rows } = await client.query<{ department_id: string }>("SELECT department_id FROM workers WHERE id = $1", [workerId]);
      if (!rows[0]) throw new AppError("NOT_FOUND", "Radnik nije pronađen.");
      requireWorkerScope(actor, workerId, rows[0].department_id);
      const { rows: settlements } = await client.query<SettlementRow>(
        `SELECT ${settlementSelect} FROM overtime_settlements
         WHERE worker_id = $1 ORDER BY recorded_at DESC, id DESC LIMIT 25`, [workerId]
      );
      return { ...await overtimeBalance(client, workerId), settlements: settlements.map(settlementView) };
    });
  }

  async record(actor: ActorContext, workerId: string, input: OvertimeSettlementWrite, requestId: string): Promise<OvertimeSettlementView> {
    requireRole(actor, ["admin"]);
    const reference = input.approvalReference.trim();
    if (reference.length < 3 || reference.length > 100 || !Number.isSafeInteger(input.minutes) ||
        input.minutes < 1 || input.minutes > 525600 || !["time_off", "paid"].includes(input.disposition)) {
      throw new AppError("VALIDATION_FAILED", "Unesi valjanu referencu, odobrene minute i način obračuna.");
    }
    return withTenant(this.pool, actor, requestId, async (client) => {
      await lockActiveLeaveWorker(client, workerId);
      const { rows } = await client.query<SettlementRow>(
        `INSERT INTO overtime_settlements (organization_id, worker_id, approval_reference, minutes, disposition, recorded_by)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (organization_id, worker_id, lower(approval_reference)) DO NOTHING
         RETURNING ${settlementSelect}`,
        [actor.organizationId, workerId, reference, input.minutes, input.disposition, actor.userId]
      );
      if (!rows[0]) {
        const { rows: existing } = await client.query<SettlementRow>(
          `SELECT ${settlementSelect} FROM overtime_settlements WHERE worker_id = $1 AND lower(approval_reference) = lower($2)`,
          [workerId, reference]
        );
        if (existing[0]?.minutes === input.minutes && existing[0].disposition === input.disposition) return settlementView(existing[0]);
        throw new AppError("CONFLICT", "Ova referenca prekovremenih već je knjižena.");
      }
      const recorded = settlementView(rows[0]);
      await insertAudit(client, actor, requestId, "overtime_settlement.record", "overtime_settlement", recorded.id, null,
        { workerId, minutes: recorded.minutes, disposition: recorded.disposition }, "leave");
      return recorded;
    });
  }
}
