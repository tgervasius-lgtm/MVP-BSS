ALTER TABLE organizations ADD COLUMN web_attendance_enabled boolean NOT NULL DEFAULT false;

ALTER TABLE attendance_days
  ADD COLUMN capture_source text NOT NULL DEFAULT 'terminal' CHECK (capture_source IN ('terminal', 'web'));

ALTER TABLE attendance_events
  ADD COLUMN capture_source text NOT NULL DEFAULT 'terminal',
  ADD COLUMN web_user_id uuid,
  ADD COLUMN web_request_key uuid,
  ALTER COLUMN terminal_id DROP NOT NULL,
  ALTER COLUMN device_event_id DROP NOT NULL,
  ALTER COLUMN sequence DROP NOT NULL,
  ALTER COLUMN card_uid_hash DROP NOT NULL,
  ADD CONSTRAINT attendance_event_web_user_same_tenant
    FOREIGN KEY (organization_id, web_user_id)
    REFERENCES users (organization_id, id) ON DELETE RESTRICT,
  ADD CONSTRAINT attendance_event_capture_source_check CHECK (
    (capture_source = 'terminal'
      AND terminal_id IS NOT NULL AND device_event_id IS NOT NULL AND sequence IS NOT NULL AND card_uid_hash IS NOT NULL
      AND web_user_id IS NULL AND web_request_key IS NULL)
    OR
    (capture_source = 'web'
      AND terminal_id IS NULL AND device_event_id IS NULL AND sequence IS NULL AND card_uid_hash IS NULL
      AND rfid_card_id IS NULL AND event_fingerprint IS NULL AND device_clock_offset_seconds = 0
      AND web_user_id IS NOT NULL AND web_request_key IS NOT NULL
      AND worker_id IS NOT NULL AND effective_department_id IS NOT NULL AND attendance_day_id IS NOT NULL
      AND processing_status = 'accepted' AND rejection_code IS NULL)
  );

CREATE UNIQUE INDEX attendance_events_web_request_idx
  ON attendance_events (organization_id, worker_id, web_user_id, web_request_key)
  WHERE capture_source = 'web';
