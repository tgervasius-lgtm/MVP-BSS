ALTER TABLE leave_requests DROP CONSTRAINT leave_requests_leave_type_check;
ALTER TABLE leave_requests
  ADD CONSTRAINT leave_requests_leave_type_check
    CHECK (leave_type IN ('annual_leave', 'paid_leave', 'unpaid_leave', 'free_day', 'overtime_time_off')),
  ADD COLUMN overtime_minutes integer,
  ADD CONSTRAINT leave_requests_overtime_minutes_check CHECK (
    (leave_type = 'overtime_time_off' AND overtime_minutes IS NOT NULL AND overtime_minutes > 0) OR
    (leave_type <> 'overtime_time_off' AND overtime_minutes IS NULL)
  );

CREATE TABLE overtime_settlements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  worker_id uuid NOT NULL,
  approval_reference text NOT NULL CHECK (length(btrim(approval_reference)) BETWEEN 3 AND 100),
  minutes integer NOT NULL CHECK (minutes BETWEEN 1 AND 525600),
  disposition text NOT NULL CHECK (disposition IN ('time_off', 'paid')),
  recorded_by uuid NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (organization_id, worker_id) REFERENCES workers(organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, recorded_by) REFERENCES users(organization_id, id) ON DELETE RESTRICT
);

CREATE UNIQUE INDEX overtime_settlements_reference_idx
  ON overtime_settlements (organization_id, worker_id, lower(approval_reference));
CREATE TRIGGER overtime_settlements_immutable
  BEFORE UPDATE OR DELETE ON overtime_settlements FOR EACH ROW EXECUTE FUNCTION bss_reject_immutable_change();
CREATE INDEX leave_requests_overtime_bank_idx
  ON leave_requests (organization_id, worker_id, status)
  WHERE leave_type = 'overtime_time_off' AND status IN ('pending', 'approved');

ALTER TABLE overtime_settlements ENABLE ROW LEVEL SECURITY;
ALTER TABLE overtime_settlements FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON overtime_settlements
  USING (organization_id = bss_current_organization_id())
  WITH CHECK (organization_id = bss_current_organization_id());
