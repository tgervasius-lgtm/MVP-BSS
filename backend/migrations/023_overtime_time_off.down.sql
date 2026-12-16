ALTER TABLE overtime_settlements NO FORCE ROW LEVEL SECURITY;
ALTER TABLE leave_requests NO FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM overtime_settlements) OR
     EXISTS (SELECT 1 FROM leave_requests WHERE leave_type = 'overtime_time_off') THEN
    RAISE EXCEPTION 'Cannot remove overtime settlement or time off evidence';
  END IF;
END;
$$;

DROP INDEX leave_requests_overtime_bank_idx;
DROP TABLE overtime_settlements;
ALTER TABLE leave_requests
  DROP CONSTRAINT leave_requests_overtime_minutes_check,
  DROP CONSTRAINT leave_requests_leave_type_check,
  DROP COLUMN overtime_minutes;
ALTER TABLE leave_requests ADD CONSTRAINT leave_requests_leave_type_check
  CHECK (leave_type IN ('annual_leave', 'paid_leave', 'unpaid_leave', 'free_day'));
ALTER TABLE leave_requests FORCE ROW LEVEL SECURITY;
