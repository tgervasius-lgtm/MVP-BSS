-- Restoring NOT NULL fails atomically if any immutable web events exist.
-- Disable new web entries with the organization setting to preserve recorded work.
ALTER TABLE attendance_events
  ALTER COLUMN terminal_id SET NOT NULL,
  ALTER COLUMN device_event_id SET NOT NULL,
  ALTER COLUMN sequence SET NOT NULL,
  ALTER COLUMN card_uid_hash SET NOT NULL;

DROP INDEX attendance_events_web_request_idx;

ALTER TABLE attendance_events
  DROP CONSTRAINT attendance_event_capture_source_check,
  DROP CONSTRAINT attendance_event_web_user_same_tenant,
  DROP COLUMN web_request_key,
  DROP COLUMN web_user_id,
  DROP COLUMN capture_source;

ALTER TABLE attendance_days DROP COLUMN capture_source;
ALTER TABLE organizations DROP COLUMN web_attendance_enabled;
