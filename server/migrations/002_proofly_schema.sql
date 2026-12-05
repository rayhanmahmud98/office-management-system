-- Migration 002: Proofly Module Schema Extensions
-- Extends existing tasks & notifications, adds task_assignments, proof_submissions,
-- office_schedules, office_schedule_days, attendance_records, attendance_corrections,
-- and seeds Proofly permissions for existing ADMIN, MANAGER, and EMPLOYEE roles.

-- 1. Extend existing tasks table additively (no duplicate company_id column)
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS created_by UUID REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS description TEXT NOT NULL DEFAULT '';
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS priority VARCHAR(16) NOT NULL DEFAULT 'Medium';
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS requires_proof BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

-- Normalize any legacy Title Case statuses safely before enforcing lifecycle constraint
UPDATE tasks
SET status = CASE
  WHEN LOWER(status) = 'pending' THEN 'PENDING'
  WHEN LOWER(status) IN ('in progress', 'in_progress') THEN 'IN_PROGRESS'
  WHEN LOWER(status) = 'submitted' THEN 'SUBMITTED'
  WHEN LOWER(status) = 'completed' THEN 'COMPLETED'
  WHEN LOWER(status) = 'rejected' THEN 'REJECTED'
  WHEN LOWER(status) = 'cancelled' THEN 'CANCELLED'
  ELSE 'PENDING'
END;

UPDATE tasks
SET completed_at = COALESCE(completed_at, updated_at, created_at, NOW())
WHERE status = 'COMPLETED' AND completed_at IS NULL;

ALTER TABLE tasks ALTER COLUMN status SET DEFAULT 'PENDING';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_tasks_priority'
  ) THEN
    ALTER TABLE tasks
      ADD CONSTRAINT chk_tasks_priority CHECK (priority IN ('Low', 'Medium', 'High', 'Urgent'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_tasks_status'
  ) THEN
    ALTER TABLE tasks
      ADD CONSTRAINT chk_tasks_status CHECK (
        status IN ('PENDING', 'IN_PROGRESS', 'SUBMITTED', 'COMPLETED', 'REJECTED', 'CANCELLED')
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_tasks_completed_at'
  ) THEN
    ALTER TABLE tasks
      ADD CONSTRAINT chk_tasks_completed_at CHECK (status <> 'COMPLETED' OR completed_at IS NOT NULL);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_tasks_tenant_assigned_status
  ON tasks(tenant_id, assigned_to, status) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_tasks_tenant_due
  ON tasks(tenant_id, due_date) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_tasks_lead
  ON tasks(lead_id) WHERE lead_id IS NOT NULL AND deleted_at IS NULL;

-- 2. Historical Task Assignment Tracking
CREATE TABLE IF NOT EXISTS task_assignments (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  task_id UUID NOT NULL REFERENCES tasks(id) ON DELETE RESTRICT,
  assigned_to UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  assigned_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  unassigned_at TIMESTAMPTZ,
  reassignment_reason TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_task_assignments_active
  ON task_assignments(task_id) WHERE unassigned_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_task_assignments_tenant_user
  ON task_assignments(tenant_id, assigned_to, assigned_at, unassigned_at);

-- Backfill initial assignment history for any pre-existing tasks
INSERT INTO task_assignments (id, tenant_id, task_id, assigned_to, assigned_by, assigned_at)
SELECT
  (
    substr(md5(t.id::text || ':init'), 1, 8) || '-' ||
    substr(md5(t.id::text || ':init'), 9, 4) || '-' ||
    '4' || substr(md5(t.id::text || ':init'), 14, 3) || '-' ||
    '8' || substr(md5(t.id::text || ':init'), 18, 3) || '-' ||
    substr(md5(t.id::text || ':init'), 21, 12)
  )::uuid,
  t.tenant_id,
  t.id,
  t.assigned_to,
  COALESCE(t.created_by, t.assigned_to),
  t.created_at
FROM tasks t
WHERE NOT EXISTS (
  SELECT 1 FROM task_assignments ta WHERE ta.task_id = t.id
);

-- 3. Immutable Proof & Completion Request Submission History
CREATE TABLE IF NOT EXISTS proof_submissions (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  task_id UUID NOT NULL REFERENCES tasks(id) ON DELETE RESTRICT,
  attempt_number INTEGER NOT NULL CHECK (attempt_number >= 1),
  previous_submission_id UUID REFERENCES proof_submissions(id) ON DELETE RESTRICT,
  submission_type VARCHAR(24) NOT NULL DEFAULT 'PROOF_URL'
    CHECK (submission_type IN ('PROOF_URL', 'COMPLETION_REQUEST')),
  submitted_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  proof_url TEXT,
  submission_note TEXT NOT NULL DEFAULT '',
  status VARCHAR(20) NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reviewed_by UUID REFERENCES users(id) ON DELETE RESTRICT,
  reviewed_at TIMESTAMPTZ,
  rejection_reason TEXT,
  review_note TEXT,
  CONSTRAINT chk_proof_payload CHECK (
    (submission_type = 'PROOF_URL' AND proof_url IS NOT NULL AND LENGTH(TRIM(proof_url)) > 0)
    OR (submission_type = 'COMPLETION_REQUEST' AND LENGTH(TRIM(submission_note)) > 0)
  ),
  CONSTRAINT chk_proof_rejection_reason CHECK (
    status <> 'REJECTED' OR (rejection_reason IS NOT NULL AND LENGTH(TRIM(rejection_reason)) > 0)
  ),
  CONSTRAINT chk_proof_review_metadata CHECK (
    status = 'PENDING' OR (reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL)
  ),
  UNIQUE (task_id, attempt_number)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_proof_one_pending_per_task
  ON proof_submissions(task_id) WHERE status = 'PENDING';
CREATE INDEX IF NOT EXISTS idx_proof_tenant_status
  ON proof_submissions(tenant_id, status, submitted_at DESC);
CREATE INDEX IF NOT EXISTS idx_proof_submitter
  ON proof_submissions(tenant_id, submitted_by, submitted_at DESC);

-- 4. Admin-Configurable Versioned Office Schedules
CREATE TABLE IF NOT EXISTS office_schedules (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  version_number INTEGER NOT NULL CHECK (version_number >= 1),
  effective_from_date DATE NOT NULL,
  change_reason TEXT NOT NULL CHECK (LENGTH(TRIM(change_reason)) > 0),
  created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, version_number),
  UNIQUE (tenant_id, effective_from_date)
);

CREATE TABLE IF NOT EXISTS office_schedule_days (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  schedule_id UUID NOT NULL REFERENCES office_schedules(id) ON DELETE CASCADE,
  day_of_week SMALLINT NOT NULL CHECK (day_of_week BETWEEN 0 AND 6),
  is_working_day BOOLEAN NOT NULL,
  start_time TIME,
  end_time TIME,
  late_grace_minutes INTEGER NOT NULL DEFAULT 0 CHECK (late_grace_minutes >= 0),
  half_day_cutoff_time TIME,
  min_half_day_minutes INTEGER CHECK (min_half_day_minutes IS NULL OR min_half_day_minutes > 0),
  UNIQUE (schedule_id, day_of_week),
  CONSTRAINT chk_schedule_day_times CHECK (
    (NOT is_working_day)
    OR (
      start_time IS NOT NULL
      AND end_time IS NOT NULL
      AND end_time > start_time
      AND half_day_cutoff_time IS NOT NULL
      AND half_day_cutoff_time >= start_time
      AND half_day_cutoff_time <= end_time
    )
  )
);

CREATE INDEX IF NOT EXISTS idx_office_schedules_tenant_effective
  ON office_schedules(tenant_id, effective_from_date DESC);

-- 5. Attendance Records & Immutable Correction History
CREATE TABLE IF NOT EXISTS attendance_records (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  attendance_date DATE NOT NULL,
  status VARCHAR(20) NOT NULL CHECK (status IN ('PRESENT', 'LATE', 'HALF_DAY', 'ABSENT', 'LEAVE')),
  checked_in_at TIMESTAMPTZ,
  checked_out_at TIMESTAMPTZ,
  schedule_id UUID REFERENCES office_schedules(id) ON DELETE RESTRICT,
  schedule_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
  source VARCHAR(24) NOT NULL DEFAULT 'SELF' CHECK (source IN ('SELF', 'ADMIN_ENTRY', 'ADMIN_CORRECTION')),
  note TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_attendance_user_date UNIQUE (tenant_id, user_id, attendance_date)
);

CREATE INDEX IF NOT EXISTS idx_attendance_tenant_date
  ON attendance_records(tenant_id, attendance_date DESC);
CREATE INDEX IF NOT EXISTS idx_attendance_user_date
  ON attendance_records(tenant_id, user_id, attendance_date DESC);

CREATE TABLE IF NOT EXISTS attendance_corrections (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  attendance_id UUID NOT NULL REFERENCES attendance_records(id) ON DELETE RESTRICT,
  previous_status VARCHAR(20),
  new_status VARCHAR(20) NOT NULL CHECK (new_status IN ('PRESENT', 'LATE', 'HALF_DAY', 'ABSENT', 'LEAVE')),
  previous_note TEXT,
  new_note TEXT NOT NULL DEFAULT '',
  corrected_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  reason TEXT NOT NULL CHECK (LENGTH(TRIM(reason)) > 0),
  corrected_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_attendance_corrections_record
  ON attendance_corrections(tenant_id, attendance_id, corrected_at DESC);

-- 6. Additive Task Link on Notifications
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS task_id UUID REFERENCES tasks(id) ON DELETE SET NULL;

-- 7. Seed Proofly Permission Keys for Existing Roles (idempotent)
WITH perm_matrix(role_name, perm_key, allowed) AS (
  VALUES
    ('ADMIN', 'proofly.tasks.view_all', TRUE),
    ('ADMIN', 'proofly.tasks.view_own', TRUE),
    ('ADMIN', 'proofly.tasks.create', TRUE),
    ('ADMIN', 'proofly.tasks.manage', TRUE),
    ('ADMIN', 'proofly.tasks.progress_own', TRUE),
    ('ADMIN', 'proofly.proofs.submit_own', TRUE),
    ('ADMIN', 'proofly.proofs.view_all', TRUE),
    ('ADMIN', 'proofly.proofs.view_own', TRUE),
    ('ADMIN', 'proofly.proofs.review', TRUE),
    ('ADMIN', 'proofly.attendance.mark_own', TRUE),
    ('ADMIN', 'proofly.attendance.view_all', TRUE),
    ('ADMIN', 'proofly.attendance.view_own', TRUE),
    ('ADMIN', 'proofly.attendance.correct', TRUE),
    ('ADMIN', 'proofly.schedule.view', TRUE),
    ('ADMIN', 'proofly.schedule.manage', TRUE),
    ('ADMIN', 'proofly.reports.view_all', TRUE),
    ('ADMIN', 'proofly.reports.view_own', TRUE),
    ('ADMIN', 'proofly.settings.manage', TRUE),

    ('MANAGER', 'proofly.tasks.view_all', TRUE),
    ('MANAGER', 'proofly.tasks.view_own', TRUE),
    ('MANAGER', 'proofly.tasks.create', TRUE),
    ('MANAGER', 'proofly.tasks.manage', TRUE),
    ('MANAGER', 'proofly.tasks.progress_own', TRUE),
    ('MANAGER', 'proofly.proofs.submit_own', TRUE),
    ('MANAGER', 'proofly.proofs.view_all', TRUE),
    ('MANAGER', 'proofly.proofs.view_own', TRUE),
    ('MANAGER', 'proofly.proofs.review', TRUE),
    ('MANAGER', 'proofly.attendance.mark_own', TRUE),
    ('MANAGER', 'proofly.attendance.view_all', TRUE),
    ('MANAGER', 'proofly.attendance.view_own', TRUE),
    ('MANAGER', 'proofly.attendance.correct', FALSE),
    ('MANAGER', 'proofly.schedule.view', TRUE),
    ('MANAGER', 'proofly.schedule.manage', FALSE),
    ('MANAGER', 'proofly.reports.view_all', TRUE),
    ('MANAGER', 'proofly.reports.view_own', TRUE),
    ('MANAGER', 'proofly.settings.manage', FALSE),

    ('EMPLOYEE', 'proofly.tasks.view_all', FALSE),
    ('EMPLOYEE', 'proofly.tasks.view_own', TRUE),
    ('EMPLOYEE', 'proofly.tasks.create', FALSE),
    ('EMPLOYEE', 'proofly.tasks.manage', FALSE),
    ('EMPLOYEE', 'proofly.tasks.progress_own', TRUE),
    ('EMPLOYEE', 'proofly.proofs.submit_own', TRUE),
    ('EMPLOYEE', 'proofly.proofs.view_all', FALSE),
    ('EMPLOYEE', 'proofly.proofs.view_own', TRUE),
    ('EMPLOYEE', 'proofly.proofs.review', FALSE),
    ('EMPLOYEE', 'proofly.attendance.mark_own', TRUE),
    ('EMPLOYEE', 'proofly.attendance.view_all', FALSE),
    ('EMPLOYEE', 'proofly.attendance.view_own', TRUE),
    ('EMPLOYEE', 'proofly.attendance.correct', FALSE),
    ('EMPLOYEE', 'proofly.schedule.view', TRUE),
    ('EMPLOYEE', 'proofly.schedule.manage', FALSE),
    ('EMPLOYEE', 'proofly.reports.view_all', FALSE),
    ('EMPLOYEE', 'proofly.reports.view_own', TRUE),
    ('EMPLOYEE', 'proofly.settings.manage', FALSE)
)
INSERT INTO permissions (id, tenant_id, role_id, permission_key, allowed)
SELECT
  (
    substr(md5(r.id::text || ':' || pm.perm_key), 1, 8) || '-' ||
    substr(md5(r.id::text || ':' || pm.perm_key), 9, 4) || '-' ||
    '4' || substr(md5(r.id::text || ':' || pm.perm_key), 14, 3) || '-' ||
    '8' || substr(md5(r.id::text || ':' || pm.perm_key), 18, 3) || '-' ||
    substr(md5(r.id::text || ':' || pm.perm_key), 21, 12)
  )::uuid,
  r.tenant_id,
  r.id,
  pm.perm_key,
  pm.allowed
FROM roles r
JOIN perm_matrix pm ON pm.role_name = r.name
ON CONFLICT (role_id, permission_key) DO NOTHING;
