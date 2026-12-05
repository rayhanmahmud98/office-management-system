-- Rollback script for staging/pre-production only.
-- WARNING: Do NOT execute against production containing live Proofly records without exporting backups first.

ALTER TABLE notifications DROP COLUMN IF EXISTS task_id;

DROP TABLE IF EXISTS attendance_corrections;
DROP TABLE IF EXISTS attendance_records;
DROP TABLE IF EXISTS office_schedule_days;
DROP TABLE IF EXISTS office_schedules;
DROP TABLE IF EXISTS proof_submissions;
DROP TABLE IF EXISTS task_assignments;

ALTER TABLE tasks DROP CONSTRAINT IF EXISTS chk_tasks_completed_at;
ALTER TABLE tasks DROP CONSTRAINT IF EXISTS chk_tasks_status;
ALTER TABLE tasks DROP CONSTRAINT IF EXISTS chk_tasks_priority;

DROP INDEX IF EXISTS idx_tasks_tenant_assigned_status;
DROP INDEX IF EXISTS idx_tasks_tenant_due;
DROP INDEX IF EXISTS idx_tasks_lead;

ALTER TABLE tasks DROP COLUMN IF EXISTS updated_at;
ALTER TABLE tasks DROP COLUMN IF EXISTS completed_at;
ALTER TABLE tasks DROP COLUMN IF EXISTS requires_proof;
ALTER TABLE tasks DROP COLUMN IF EXISTS priority;
ALTER TABLE tasks DROP COLUMN IF EXISTS description;
ALTER TABLE tasks DROP COLUMN IF EXISTS created_by;

DELETE FROM permissions WHERE permission_key LIKE 'proofly.%';
DELETE FROM schema_migrations WHERE version = '002_proofly_schema.sql';
