import crypto from 'node:crypto';
import express, { type Response } from 'express';
import { query, queryOne, withTransaction } from './db.ts';
import {
  asyncHandler,
  hasPermission,
  logAudit,
  rateLimit,
  requireAuth,
  requirePermission,
  requireRole,
  type AuthRequest,
} from './auth.ts';
import { createNotification, isValidUuid, toIsoOrNull, toIsoString } from './utils.ts';
import { getDhakaDateString, getDhakaTimeString } from '../src/shared/crmRules.ts';
import {
  calculateAttendancePercentage,
  classifyCheckInStatus,
  countScheduledWorkingDays,
  DEFAULT_WEEKLY_WORKING_PATTERN,
  evaluateCheckOutStatus,
  getAttendanceCredit,
  getScheduleForDate,
  isTaskOverdue,
  validateProofUrlInput,
  validateScheduleDays,
  validateTaskStatusMutation,
} from '../src/shared/prooflyRules.ts';
import type {
  AttendanceStatus,
  LeadPriority,
  OfficeSchedule,
  OfficeScheduleDay,
  ProofSubmission,
  ProofSubmissionStatus,
  ProofSubmissionType,
  ProoflyPerformanceUserMetrics,
  TaskStatus,
  UserRole,
} from '../src/shared/types.ts';

export const prooflyRouter = express.Router();

const PRIORITY_SET = new Set<LeadPriority>(['Low', 'Medium', 'High', 'Urgent']);
const ATTENDANCE_STATUS_SET = new Set<AttendanceStatus>([
  'PRESENT',
  'LATE',
  'HALF_DAY',
  'ABSENT',
  'LEAVE',
]);

function getDhakaDayOfWeek(dhakaDateStr: string): number {
  const [y, m, d] = dhakaDateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

function addDaysToDateStr(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

function formatPgTimeHHMM(val: unknown): string | null {
  if (!val) return null;
  return String(val).slice(0, 5);
}

function mapSubmissionRow(row: Record<string, any>): ProofSubmission {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    taskId: row.task_id,
    attemptNumber: Number(row.attempt_number),
    previousSubmissionId: row.previous_submission_id || null,
    submissionType: row.submission_type as ProofSubmissionType,
    submittedBy: row.submitted_by,
    submittedByName: row.submitted_by_name || undefined,
    proofUrl: row.proof_url || null,
    submissionNote: row.submission_note || '',
    status: row.status as ProofSubmissionStatus,
    submittedAt: toIsoString(row.submitted_at),
    reviewedBy: row.reviewed_by || null,
    reviewedByName: row.reviewed_by_name || null,
    reviewedAt: toIsoOrNull(row.reviewed_at),
    rejectionReason: row.rejection_reason || null,
    reviewNote: row.review_note || null,
    taskTitle: row.task_title || undefined,
    taskRequiresProof:
      row.task_requires_proof !== undefined ? Boolean(row.task_requires_proof) : undefined,
  };
}

async function loadTenantSchedules(tenantId: string): Promise<OfficeSchedule[]> {
  const schedRes = await query<Record<string, any>>(
    `SELECT s.*, u.name AS created_by_name
     FROM office_schedules s
     LEFT JOIN users u ON u.id = s.created_by
     WHERE s.tenant_id = $1
     ORDER BY s.effective_from_date DESC, s.version_number DESC`,
    [tenantId]
  );

  if (schedRes.rows.length === 0) return [];

  const daysRes = await query<Record<string, any>>(
    `SELECT * FROM office_schedule_days
     WHERE tenant_id = $1
     ORDER BY day_of_week ASC`,
    [tenantId]
  );

  const daysBySched = new Map<string, OfficeScheduleDay[]>();
  for (const d of daysRes.rows) {
    const arr = daysBySched.get(d.schedule_id) || [];
    arr.push({
      dayOfWeek: Number(d.day_of_week),
      isWorkingDay: Boolean(d.is_working_day),
      startTime: formatPgTimeHHMM(d.start_time),
      endTime: formatPgTimeHHMM(d.end_time),
      lateGraceMinutes: Number(d.late_grace_minutes || 0),
      halfDayCutoffTime: formatPgTimeHHMM(d.half_day_cutoff_time),
      minHalfDayMinutes:
        d.min_half_day_minutes !== null && d.min_half_day_minutes !== undefined
          ? Number(d.min_half_day_minutes)
          : null,
    });
    daysBySched.set(d.schedule_id, arr);
  }

  return schedRes.rows.map((s) => ({
    id: s.id,
    tenantId: s.tenant_id,
    versionNumber: Number(s.version_number),
    effectiveFromDate: String(s.effective_from_date).slice(0, 10),
    changeReason: s.change_reason,
    createdBy: s.created_by,
    createdByName: s.created_by_name || undefined,
    createdAt: toIsoString(s.created_at),
    days: daysBySched.get(s.id) || [],
  }));
}

// ==========================================
// 1. TASK MANAGEMENT ROUTES
// ==========================================

prooflyRouter.get(
  '/tasks',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const user = req.user!;
    const canViewAll = await hasPermission(user, 'proofly.tasks.view_all');
    const canViewOwn = canViewAll || (await hasPermission(user, 'proofly.tasks.view_own'));
    if (!canViewOwn) {
      res.status(403).json({ error: 'Forbidden: missing task read permission.' });
      return;
    }

    const statusFilter = String(req.query.status || '').trim().toUpperCase();
    const assignedToFilter = String(req.query.assignedTo || '').trim();
    const leadIdFilter = String(req.query.leadId || '').trim();
    const overdueFilter = String(req.query.overdue || '').trim();
    const q = String(req.query.q || '').trim().toLowerCase();

    const params: unknown[] = [user.tenantId];
    let scopeSql = '';
    if (!canViewAll) {
      params.push(user.id);
      scopeSql = `AND t.assigned_to = $${params.length}`;
    } else if (assignedToFilter && isValidUuid(assignedToFilter)) {
      params.push(assignedToFilter);
      scopeSql = `AND t.assigned_to = $${params.length}`;
    }

    if (leadIdFilter) {
      if (!isValidUuid(leadIdFilter)) {
        res.json({ tasks: [] });
        return;
      }
      params.push(leadIdFilter);
      scopeSql += ` AND t.lead_id = $${params.length}`;
    }

    const taskRes = await query<Record<string, any>>(
      `SELECT t.*,
              l.title AS lead_title,
              c.name AS company_name,
              ua.name AS assigned_employee_name,
              uc.name AS created_by_name
       FROM tasks t
       LEFT JOIN leads l ON l.id = t.lead_id AND l.deleted_at IS NULL
       LEFT JOIN companies c ON c.id = l.company_id
       LEFT JOIN users ua ON ua.id = t.assigned_to
       LEFT JOIN users uc ON uc.id = t.created_by
       WHERE t.tenant_id = $1 AND t.deleted_at IS NULL ${scopeSql}
       ORDER BY
         CASE t.status
           WHEN 'REJECTED' THEN 1
           WHEN 'PENDING' THEN 2
           WHEN 'IN_PROGRESS' THEN 3
           WHEN 'SUBMITTED' THEN 4
           WHEN 'COMPLETED' THEN 5
           ELSE 6
         END,
         t.due_date ASC NULLS LAST,
         t.updated_at DESC`,
      params
    );

    const latestSubRes = await query<Record<string, any>>(
      `SELECT DISTINCT ON (ps.task_id) ps.*,
              us.name AS submitted_by_name,
              ur.name AS reviewed_by_name
       FROM proof_submissions ps
       LEFT JOIN users us ON us.id = ps.submitted_by
       LEFT JOIN users ur ON ur.id = ps.reviewed_by
       WHERE ps.tenant_id = $1
       ORDER BY ps.task_id, ps.attempt_number DESC`,
      [user.tenantId]
    );

    const latestByTask = new Map<string, ProofSubmission>();
    for (const s of latestSubRes.rows) {
      latestByTask.set(s.task_id, mapSubmissionRow(s));
    }

    const todayDhaka = getDhakaDateString();
    let tasks = taskRes.rows.map((r) => {
      const dueDate = r.due_date ? String(r.due_date).slice(0, 10) : null;
      const status = r.status as TaskStatus;
      return {
        id: r.id,
        tenantId: r.tenant_id,
        leadId: r.lead_id || null,
        leadTitle: r.lead_title || null,
        companyName: r.company_name || null,
        assignedTo: r.assigned_to,
        assignedEmployeeName: r.assigned_employee_name || 'Unknown',
        createdBy: r.created_by || null,
        createdByName: r.created_by_name || null,
        title: r.title,
        description: r.description || '',
        priority: (r.priority || 'Medium') as LeadPriority,
        dueDate,
        status,
        requiresProof: Boolean(r.requires_proof),
        completedAt: toIsoOrNull(r.completed_at),
        createdAt: toIsoString(r.created_at),
        updatedAt: toIsoString(r.updated_at),
        latestSubmission: latestByTask.get(r.id) || null,
        isOverdue: isTaskOverdue(dueDate, status, todayDhaka),
      };
    });

    tasks = tasks.filter((t) => {
      if (statusFilter && t.status !== statusFilter) return false;
      if (overdueFilter === 'true' && !t.isOverdue) return false;
      if (q) {
        const hay = `${t.title} ${t.description} ${t.assignedEmployeeName || ''} ${t.leadTitle || ''} ${t.companyName || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    res.json({ tasks });
  })
);

prooflyRouter.post(
  '/tasks',
  requireAuth,
  requirePermission('proofly.tasks.create'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const user = req.user!;
    const body = req.body || {};

    const title = String(body.title || '').trim();
    const description = String(body.description || '').trim();
    const assignedTo = String(body.assignedTo || '').trim();
    const leadId = body.leadId ? String(body.leadId).trim() : null;
    const priority = String(body.priority || 'Medium').trim() as LeadPriority;
    const dueDate = body.dueDate ? String(body.dueDate).trim() : null;
    const requiresProof = body.requiresProof !== undefined ? Boolean(body.requiresProof) : true;

    if (!title) {
      res.status(400).json({ error: 'Task title is required.' });
      return;
    }
    if (!isValidUuid(assignedTo)) {
      res.status(400).json({ error: 'A valid active assignee is required.' });
      return;
    }
    if (!PRIORITY_SET.has(priority)) {
      res.status(400).json({ error: 'Invalid priority value.' });
      return;
    }
    if (dueDate && !/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) {
      res.status(400).json({ error: 'Due date must be YYYY-MM-DD.' });
      return;
    }

    const assignee = await queryOne<{ id: string; name: string; is_active: boolean }>(
      `SELECT id, name, is_active FROM users WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL`,
      [assignedTo, user.tenantId]
    );
    if (!assignee || !assignee.is_active) {
      res.status(400).json({ error: 'Assignee must be an active user in this workspace.' });
      return;
    }

    let leadTitle: string | null = null;
    if (leadId) {
      if (!isValidUuid(leadId)) {
        res.status(400).json({ error: 'Invalid lead ID.' });
        return;
      }
      const lead = await queryOne<{ id: string; title: string }>(
        `SELECT id, title FROM leads WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL`,
        [leadId, user.tenantId]
      );
      if (!lead) {
        res.status(400).json({ error: 'Selected lead does not exist.' });
        return;
      }
      leadTitle = lead.title;
    }

    const taskId = crypto.randomUUID();
    const assignmentId = crypto.randomUUID();

    await withTransaction(async (client) => {
      await query(
        `INSERT INTO tasks (
           id, tenant_id, lead_id, assigned_to, created_by, title, description,
           priority, due_date, status, requires_proof
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'PENDING', $10)`,
        [
          taskId,
          user.tenantId,
          leadId,
          assignedTo,
          user.id,
          title,
          description,
          priority,
          dueDate,
          requiresProof,
        ],
        client
      );

      await query(
        `INSERT INTO task_assignments (id, tenant_id, task_id, assigned_to, assigned_by)
         VALUES ($1, $2, $3, $4, $5)`,
        [assignmentId, user.tenantId, taskId, assignedTo, user.id],
        client
      );

      if (assignedTo !== user.id) {
        await createNotification(
          user.tenantId,
          assignedTo,
          'Task Assigned',
          `New Task Assigned: ${title}`,
          `${user.name} assigned "${title}"${leadTitle ? ` (Lead: ${leadTitle})` : ''}.`,
          leadId,
          taskId,
          client
        );
      }

      await logAudit(
        user.tenantId,
        user.id,
        user.name,
        'TASK_CREATED',
        'task',
        taskId,
        `Created task "${title}" assigned to ${assignee.name} (requiresProof=${requiresProof})`,
        client
      );
    });

    res.status(201).json({ id: taskId });
  })
);

prooflyRouter.get(
  '/tasks/:id',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const user = req.user!;
    if (!isValidUuid(req.params.id)) {
      res.status(404).json({ error: 'Task not found.' });
      return;
    }

    const canViewAll = await hasPermission(user, 'proofly.tasks.view_all');
    const canViewOwn = canViewAll || (await hasPermission(user, 'proofly.tasks.view_own'));
    if (!canViewOwn) {
      res.status(403).json({ error: 'Forbidden: missing task read permission.' });
      return;
    }

    const row = await queryOne<Record<string, any>>(
      `SELECT t.*,
              l.title AS lead_title,
              c.name AS company_name,
              ua.name AS assigned_employee_name,
              uc.name AS created_by_name
       FROM tasks t
       LEFT JOIN leads l ON l.id = t.lead_id AND l.deleted_at IS NULL
       LEFT JOIN companies c ON c.id = l.company_id
       LEFT JOIN users ua ON ua.id = t.assigned_to
       LEFT JOIN users uc ON uc.id = t.created_by
       WHERE t.id = $1 AND t.tenant_id = $2 AND t.deleted_at IS NULL`,
      [req.params.id, user.tenantId]
    );

    if (!row) {
      res.status(404).json({ error: 'Task not found.' });
      return;
    }

    if (!canViewAll && row.assigned_to !== user.id) {
      res.status(403).json({ error: 'Forbidden: you can only view tasks assigned to you.' });
      return;
    }

    const assignRes = await query<Record<string, any>>(
      `SELECT ta.*,
              ua.name AS assigned_to_name,
              ub.name AS assigned_by_name
       FROM task_assignments ta
       LEFT JOIN users ua ON ua.id = ta.assigned_to
       LEFT JOIN users ub ON ub.id = ta.assigned_by
       WHERE ta.task_id = $1 AND ta.tenant_id = $2
       ORDER BY ta.assigned_at DESC`,
      [row.id, user.tenantId]
    );

    const subRes = await query<Record<string, any>>(
      `SELECT ps.*,
              us.name AS submitted_by_name,
              ur.name AS reviewed_by_name
       FROM proof_submissions ps
       LEFT JOIN users us ON us.id = ps.submitted_by
       LEFT JOIN users ur ON ur.id = ps.reviewed_by
       WHERE ps.task_id = $1 AND ps.tenant_id = $2
       ORDER BY ps.attempt_number DESC`,
      [row.id, user.tenantId]
    );

    const dueDate = row.due_date ? String(row.due_date).slice(0, 10) : null;
    const status = row.status as TaskStatus;
    const submissions = subRes.rows.map(mapSubmissionRow);

    res.json({
      task: {
        id: row.id,
        tenantId: row.tenant_id,
        leadId: row.lead_id || null,
        leadTitle: row.lead_title || null,
        companyName: row.company_name || null,
        assignedTo: row.assigned_to,
        assignedEmployeeName: row.assigned_employee_name || 'Unknown',
        createdBy: row.created_by || null,
        createdByName: row.created_by_name || null,
        title: row.title,
        description: row.description || '',
        priority: (row.priority || 'Medium') as LeadPriority,
        dueDate,
        status,
        requiresProof: Boolean(row.requires_proof),
        completedAt: toIsoOrNull(row.completed_at),
        createdAt: toIsoString(row.created_at),
        updatedAt: toIsoString(row.updated_at),
        latestSubmission: submissions[0] || null,
        isOverdue: isTaskOverdue(dueDate, status, getDhakaDateString()),
      },
      assignments: assignRes.rows.map((a) => ({
        id: a.id,
        tenantId: a.tenant_id,
        taskId: a.task_id,
        assignedTo: a.assigned_to,
        assignedToName: a.assigned_to_name || undefined,
        assignedBy: a.assigned_by,
        assignedByName: a.assigned_by_name || undefined,
        assignedAt: toIsoString(a.assigned_at),
        unassignedAt: toIsoOrNull(a.unassigned_at),
        reassignmentReason: a.reassignment_reason || null,
      })),
      submissions,
    });
  })
);

prooflyRouter.patch(
  '/tasks/:id',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const user = req.user!;
    if (!isValidUuid(req.params.id)) {
      res.status(404).json({ error: 'Task not found.' });
      return;
    }

    const canManage = await hasPermission(user, 'proofly.tasks.manage');
    const canProgressOwn = await hasPermission(user, 'proofly.tasks.progress_own');

    if (!canManage && !canProgressOwn) {
      res.status(403).json({ error: 'Forbidden: insufficient task permissions.' });
      return;
    }

    const body = req.body || {};

    const outcome = await withTransaction(async (client) => {
      const existing = await queryOne<Record<string, any>>(
        `SELECT * FROM tasks WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL FOR UPDATE`,
        [req.params.id, user.tenantId],
        client
      );

      if (!existing) {
        return { status: 404, payload: { error: 'Task not found.' } };
      }

      if (!canManage && existing.assigned_to !== user.id) {
        return {
          status: 403,
          payload: { error: 'Forbidden: you can only update tasks assigned to you.' },
        };
      }

      if (!canManage) {
        const forbiddenFieldEdit =
          body.title !== undefined ||
          body.description !== undefined ||
          body.priority !== undefined ||
          body.dueDate !== undefined ||
          body.assignedTo !== undefined ||
          body.leadId !== undefined ||
          body.requiresProof !== undefined;
        if (forbiddenFieldEdit) {
          return {
            status: 403,
            payload: { error: 'Only Admin or Manager can edit task details or reassign tasks.' },
          };
        }
      }

      const nextStatus = (body.status ?? existing.status) as TaskStatus;
      const statusCheck = validateTaskStatusMutation(
        existing.status as TaskStatus,
        nextStatus,
        user.role
      );
      if (!statusCheck.valid) {
        return { status: 400, payload: { error: statusCheck.error } };
      }

      const nextTitle =
        body.title !== undefined ? String(body.title).trim() : String(existing.title);
      if (!nextTitle) {
        return { status: 400, payload: { error: 'Task title cannot be empty.' } };
      }

      const nextDescription =
        body.description !== undefined
          ? String(body.description).trim()
          : String(existing.description || '');
      const nextPriority = (body.priority ?? existing.priority ?? 'Medium') as LeadPriority;
      if (!PRIORITY_SET.has(nextPriority)) {
        return { status: 400, payload: { error: 'Invalid priority value.' } };
      }

      const nextDueDate =
        body.dueDate !== undefined
          ? body.dueDate
            ? String(body.dueDate).trim()
            : null
          : existing.due_date
          ? String(existing.due_date).slice(0, 10)
          : null;
      if (nextDueDate && !/^\d{4}-\d{2}-\d{2}$/.test(nextDueDate)) {
        return { status: 400, payload: { error: 'Due date must be YYYY-MM-DD.' } };
      }

      let nextRequiresProof = Boolean(existing.requires_proof);
      if (
        body.requiresProof !== undefined &&
        Boolean(body.requiresProof) !== Boolean(existing.requires_proof)
      ) {
        if (existing.status === 'SUBMITTED' || existing.status === 'COMPLETED') {
          return {
            status: 400,
            payload: { error: 'Cannot change proof requirement on a submitted or completed task.' },
          };
        }
        nextRequiresProof = Boolean(body.requiresProof);
      }

      let nextLeadId: string | null = existing.lead_id || null;
      if (body.leadId !== undefined) {
        if (!body.leadId) {
          nextLeadId = null;
        } else {
          const candidateLeadId = String(body.leadId).trim();
          if (!isValidUuid(candidateLeadId)) {
            return { status: 400, payload: { error: 'Invalid lead ID.' } };
          }
          const leadCheck = await queryOne<{ id: string }>(
            `SELECT id FROM leads WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL`,
            [candidateLeadId, user.tenantId],
            client
          );
          if (!leadCheck) {
            return { status: 400, payload: { error: 'Selected lead does not exist.' } };
          }
          nextLeadId = candidateLeadId;
        }
      }

      let nextAssignedTo = existing.assigned_to as string;
      const reassigned =
        body.assignedTo !== undefined && String(body.assignedTo) !== String(existing.assigned_to);

      if (reassigned) {
        if (existing.status === 'SUBMITTED' || existing.status === 'COMPLETED') {
          return {
            status: 400,
            payload: { error: 'Cannot reassign a task while a submission is pending review or completed.' },
          };
        }
        const candidateAssignee = String(body.assignedTo || '').trim();
        if (!isValidUuid(candidateAssignee)) {
          return { status: 400, payload: { error: 'Invalid target assignee.' } };
        }
        const targetUser = await queryOne<{ id: string; name: string; is_active: boolean }>(
          `SELECT id, name, is_active FROM users WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL`,
          [candidateAssignee, user.tenantId],
          client
        );
        if (!targetUser || !targetUser.is_active) {
          return { status: 400, payload: { error: 'Target assignee must be an active user.' } };
        }

        const reassignmentReason =
          String(body.reassignmentReason || '').trim() || 'Reassigned by manager/admin';

        await query(
          `UPDATE task_assignments
           SET unassigned_at = NOW(), reassignment_reason = $1
           WHERE task_id = $2 AND tenant_id = $3 AND unassigned_at IS NULL`,
          [reassignmentReason, existing.id, user.tenantId],
          client
        );

        await query(
          `INSERT INTO task_assignments (id, tenant_id, task_id, assigned_to, assigned_by)
           VALUES ($1, $2, $3, $4, $5)`,
          [crypto.randomUUID(), user.tenantId, existing.id, candidateAssignee, user.id],
          client
        );

        nextAssignedTo = candidateAssignee;

        if (candidateAssignee !== user.id) {
          await createNotification(
            user.tenantId,
            candidateAssignee,
            'Task Reassigned',
            `Task Reassigned: ${nextTitle}`,
            `${user.name} reassigned "${nextTitle}" to you.`,
            nextLeadId,
            existing.id,
            client
          );
        }

        await logAudit(
          user.tenantId,
          user.id,
          user.name,
          'TASK_REASSIGNED',
          'task',
          existing.id,
          `Reassigned "${nextTitle}" to ${targetUser.name} (${reassignmentReason})`,
          client
        );
      }

      await query(
        `UPDATE tasks
         SET title = $1, description = $2, priority = $3, due_date = $4,
             status = $5, assigned_to = $6, lead_id = $7, requires_proof = $8, updated_at = NOW()
         WHERE id = $9 AND tenant_id = $10`,
        [
          nextTitle,
          nextDescription,
          nextPriority,
          nextDueDate,
          nextStatus,
          nextAssignedTo,
          nextLeadId,
          nextRequiresProof,
          existing.id,
          user.tenantId,
        ],
        client
      );

      await logAudit(
        user.tenantId,
        user.id,
        user.name,
        'TASK_UPDATED',
        'task',
        existing.id,
        `Updated "${nextTitle}" (status: ${existing.status} -> ${nextStatus})`,
        client
      );

      return { status: 200, payload: { ok: true } };
    });

    res.status(outcome.status).json(outcome.payload);
  })
);

prooflyRouter.delete(
  '/tasks/:id',
  requireAuth,
  requireRole('ADMIN'),
  requirePermission('proofly.tasks.manage'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const user = req.user!;
    if (!isValidUuid(req.params.id)) {
      res.status(404).json({ error: 'Task not found.' });
      return;
    }

    const row = await queryOne<{ id: string; title: string }>(
      `UPDATE tasks SET deleted_at = NOW(), updated_at = NOW()
       WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL
       RETURNING id, title`,
      [req.params.id, user.tenantId]
    );
    if (!row) {
      res.status(404).json({ error: 'Task not found.' });
      return;
    }

    await logAudit(
      user.tenantId,
      user.id,
      user.name,
      'TASK_SOFT_DELETED',
      'task',
      row.id,
      `Soft deleted task "${row.title}"`
    );

    res.json({ ok: true });
  })
);

// ==========================================
// 2. PROOF & COMPLETION REQUEST WORKFLOW
// ==========================================

prooflyRouter.post(
  '/tasks/:id/proofs',
  requireAuth,
  requirePermission('proofly.proofs.submit_own'),
  rateLimit(30, 60_000),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const user = req.user!;
    if (!isValidUuid(req.params.id)) {
      res.status(404).json({ error: 'Task not found.' });
      return;
    }

    const body = req.body || {};

    try {
      const outcome = await withTransaction(async (client) => {
        const task = await queryOne<Record<string, any>>(
          `SELECT * FROM tasks WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL FOR UPDATE`,
          [req.params.id, user.tenantId],
          client
        );

        if (!task) {
          return { status: 404, payload: { error: 'Task not found.' } };
        }

        if (task.assigned_to !== user.id) {
          return {
            status: 403,
            payload: { error: 'Forbidden: only the assigned employee can submit proof or completion for this task.' },
          };
        }

        if (!['PENDING', 'IN_PROGRESS', 'REJECTED'].includes(task.status)) {
          return {
            status: 409,
            payload: {
              error: `Cannot submit when task status is ${task.status}.`,
            },
          };
        }

        const requiresProof = Boolean(task.requires_proof);
        const submissionNote = String(body.submissionNote || '').trim();
        let submissionType: ProofSubmissionType = 'PROOF_URL';
        let proofUrl: string | null = null;

        if (requiresProof) {
          submissionType = 'PROOF_URL';
          const urlCheck = validateProofUrlInput(body.proofUrl);
          if (!urlCheck.valid || !urlCheck.url) {
            return { status: 400, payload: { error: urlCheck.error || 'Valid proof URL is required.' } };
          }
          proofUrl = urlCheck.url;
        } else {
          submissionType = 'COMPLETION_REQUEST';
          proofUrl = null;
          if (!submissionNote) {
            return {
              status: 400,
              payload: {
                error: 'A mandatory completion note is required to submit a completion request.',
              },
            };
          }
        }

        const latest = await queryOne<{ id: string; attempt_number: number }>(
          `SELECT id, attempt_number
           FROM proof_submissions
           WHERE task_id = $1 AND tenant_id = $2
           ORDER BY attempt_number DESC
           LIMIT 1`,
          [task.id, user.tenantId],
          client
        );

        const nextAttempt = (latest?.attempt_number ? Number(latest.attempt_number) : 0) + 1;
        const submissionId = crypto.randomUUID();

        await query(
          `INSERT INTO proof_submissions (
             id, tenant_id, task_id, attempt_number, previous_submission_id,
             submission_type, submitted_by, proof_url, submission_note, status
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'PENDING')`,
          [
            submissionId,
            user.tenantId,
            task.id,
            nextAttempt,
            latest?.id || null,
            submissionType,
            user.id,
            proofUrl,
            submissionNote,
          ],
          client
        );

        await query(
          `UPDATE tasks SET status = 'SUBMITTED', updated_at = NOW() WHERE id = $1 AND tenant_id = $2`,
          [task.id, user.tenantId],
          client
        );

        // Notify creator & tenant managers/admins (excluding the submitter)
        const reviewerRows = await query<{ id: string }>(
          `SELECT id FROM users
           WHERE tenant_id = $1 AND deleted_at IS NULL AND is_active = TRUE
             AND (role IN ('ADMIN', 'MANAGER') OR id = $2)
             AND id <> $3`,
          [user.tenantId, task.created_by || user.id, user.id],
          client
        );

        const label =
          submissionType === 'PROOF_URL' ? 'Proof Submitted' : 'Completion Request Submitted';
        for (const rev of reviewerRows.rows) {
          await createNotification(
            user.tenantId,
            rev.id,
            'Proof Submitted',
            `${label}: ${task.title}`,
            `${user.name} submitted ${
              submissionType === 'PROOF_URL' ? 'proof URL' : 'a completion request'
            } (Attempt #${nextAttempt}) for review.`,
            task.lead_id || null,
            task.id,
            client
          );
        }

        await logAudit(
          user.tenantId,
          user.id,
          user.name,
          submissionType === 'PROOF_URL' ? 'PROOF_SUBMITTED' : 'COMPLETION_REQUEST_SUBMITTED',
          'proof_submission',
          submissionId,
          `Task "${task.title}" attempt #${nextAttempt}`,
          client
        );

        return { status: 201, payload: { id: submissionId, attemptNumber: nextAttempt } };
      });

      res.status(outcome.status).json(outcome.payload);
    } catch (err: any) {
      if (err?.code === '23505') {
        res.status(409).json({ error: 'A pending submission already exists for this task.' });
        return;
      }
      throw err;
    }
  })
);

prooflyRouter.get(
  '/tasks/:id/proofs',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const user = req.user!;
    if (!isValidUuid(req.params.id)) {
      res.status(404).json({ error: 'Task not found.' });
      return;
    }

    const canViewAll = await hasPermission(user, 'proofly.proofs.view_all');
    const canViewOwn = canViewAll || (await hasPermission(user, 'proofly.proofs.view_own'));
    if (!canViewOwn) {
      res.status(403).json({ error: 'Forbidden: missing proof view permission.' });
      return;
    }

    const task = await queryOne<{ id: string; assigned_to: string }>(
      `SELECT id, assigned_to FROM tasks WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL`,
      [req.params.id, user.tenantId]
    );
    if (!task) {
      res.status(404).json({ error: 'Task not found.' });
      return;
    }

    if (!canViewAll && task.assigned_to !== user.id) {
      res.status(403).json({ error: 'Forbidden: you can only view submissions for your own tasks.' });
      return;
    }

    const rows = await query<Record<string, any>>(
      `SELECT ps.*, us.name AS submitted_by_name, ur.name AS reviewed_by_name,
              t.title AS task_title, t.requires_proof AS task_requires_proof
       FROM proof_submissions ps
       JOIN tasks t ON t.id = ps.task_id
       LEFT JOIN users us ON us.id = ps.submitted_by
       LEFT JOIN users ur ON ur.id = ps.reviewed_by
       WHERE ps.task_id = $1 AND ps.tenant_id = $2
       ORDER BY ps.attempt_number DESC`,
      [task.id, user.tenantId]
    );

    res.json({ submissions: rows.rows.map(mapSubmissionRow) });
  })
);

prooflyRouter.get(
  '/proofs',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const user = req.user!;
    const canViewAll = await hasPermission(user, 'proofly.proofs.view_all');
    const canViewOwn = canViewAll || (await hasPermission(user, 'proofly.proofs.view_own'));
    if (!canViewOwn) {
      res.status(403).json({ error: 'Forbidden: missing proof view permission.' });
      return;
    }

    const statusFilter = String(req.query.status || '').trim().toUpperCase();
    const submittedByFilter = String(req.query.submittedBy || '').trim();
    const typeFilter = String(req.query.submissionType || '').trim().toUpperCase();

    const params: unknown[] = [user.tenantId];
    let scopeSql = '';
    if (!canViewAll) {
      params.push(user.id);
      scopeSql += ` AND ps.submitted_by = $${params.length}`;
    } else if (submittedByFilter && isValidUuid(submittedByFilter)) {
      params.push(submittedByFilter);
      scopeSql += ` AND ps.submitted_by = $${params.length}`;
    }

    if (statusFilter && ['PENDING', 'APPROVED', 'REJECTED'].includes(statusFilter)) {
      params.push(statusFilter);
      scopeSql += ` AND ps.status = $${params.length}`;
    }
    if (typeFilter && ['PROOF_URL', 'COMPLETION_REQUEST'].includes(typeFilter)) {
      params.push(typeFilter);
      scopeSql += ` AND ps.submission_type = $${params.length}`;
    }

    const rows = await query<Record<string, any>>(
      `SELECT ps.*,
              us.name AS submitted_by_name,
              ur.name AS reviewed_by_name,
              t.title AS task_title,
              t.requires_proof AS task_requires_proof,
              t.priority AS task_priority,
              t.due_date AS task_due_date,
              t.lead_id AS task_lead_id,
              l.title AS lead_title,
              c.name AS company_name
       FROM proof_submissions ps
       JOIN tasks t ON t.id = ps.task_id AND t.deleted_at IS NULL
       LEFT JOIN leads l ON l.id = t.lead_id AND l.deleted_at IS NULL
       LEFT JOIN companies c ON c.id = l.company_id
       LEFT JOIN users us ON us.id = ps.submitted_by
       LEFT JOIN users ur ON ur.id = ps.reviewed_by
       WHERE ps.tenant_id = $1 ${scopeSql}
       ORDER BY
         CASE ps.status WHEN 'PENDING' THEN 1 WHEN 'REJECTED' THEN 2 ELSE 3 END,
         ps.submitted_at DESC`,
      params
    );

    res.json({
      submissions: rows.rows.map((r) => ({
        ...mapSubmissionRow(r),
        taskPriority: r.task_priority,
        taskDueDate: r.task_due_date ? String(r.task_due_date).slice(0, 10) : null,
        leadId: r.task_lead_id || null,
        leadTitle: r.lead_title || null,
        companyName: r.company_name || null,
      })),
    });
  })
);

prooflyRouter.post(
  '/proofs/:id/review',
  requireAuth,
  requirePermission('proofly.proofs.review'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const user = req.user!;
    if (!isValidUuid(req.params.id)) {
      res.status(404).json({ error: 'Submission not found.' });
      return;
    }

    const decision = String(req.body?.decision || '').trim().toUpperCase();
    const rejectionReason = String(req.body?.rejectionReason || '').trim();
    const reviewNote = String(req.body?.reviewNote || '').trim();

    if (decision !== 'APPROVED' && decision !== 'REJECTED') {
      res.status(400).json({ error: 'Decision must be APPROVED or REJECTED.' });
      return;
    }
    if (decision === 'REJECTED' && !rejectionReason) {
      res.status(400).json({ error: 'A rejection reason is required when rejecting a submission.' });
      return;
    }

    const outcome = await withTransaction(async (client) => {
      const sub = await queryOne<Record<string, any>>(
        `SELECT ps.*, t.title AS task_title, t.lead_id AS task_lead_id, t.assigned_to AS task_assigned_to
         FROM proof_submissions ps
         JOIN tasks t ON t.id = ps.task_id AND t.deleted_at IS NULL
         WHERE ps.id = $1 AND ps.tenant_id = $2
         FOR UPDATE`,
        [req.params.id, user.tenantId],
        client
      );

      if (!sub) {
        return { status: 404, payload: { error: 'Submission not found.' } };
      }
      if (sub.submitted_by === user.id) {
        return {
          status: 403,
          payload: { error: 'You cannot review or approve your own submission.' },
        };
      }
      if (sub.status !== 'PENDING') {
        return {
          status: 409,
          payload: { error: `Submission has already been ${sub.status.toLowerCase()}.` },
        };
      }

      await query(
        `UPDATE proof_submissions
         SET status = $1, reviewed_by = $2, reviewed_at = NOW(),
             rejection_reason = $3, review_note = $4
         WHERE id = $5 AND tenant_id = $6`,
        [
          decision,
          user.id,
          decision === 'REJECTED' ? rejectionReason : null,
          reviewNote || null,
          sub.id,
          user.tenantId,
        ],
        client
      );

      if (decision === 'APPROVED') {
        await query(
          `UPDATE tasks
           SET status = 'COMPLETED', completed_at = NOW(), updated_at = NOW()
           WHERE id = $1 AND tenant_id = $2`,
          [sub.task_id, user.tenantId],
          client
        );

        await createNotification(
          user.tenantId,
          sub.submitted_by,
          'Proof Approved',
          `Approved: ${sub.task_title}`,
          `${user.name} approved your ${
            sub.submission_type === 'PROOF_URL' ? 'proof submission' : 'completion request'
          }. Task is now completed.`,
          sub.task_lead_id || null,
          sub.task_id,
          client
        );

        await logAudit(
          user.tenantId,
          user.id,
          user.name,
          'PROOF_APPROVED',
          'proof_submission',
          sub.id,
          `Approved attempt #${sub.attempt_number} for "${sub.task_title}"`,
          client
        );
      } else {
        await query(
          `UPDATE tasks
           SET status = 'REJECTED', completed_at = NULL, updated_at = NOW()
           WHERE id = $1 AND tenant_id = $2`,
          [sub.task_id, user.tenantId],
          client
        );

        await createNotification(
          user.tenantId,
          sub.submitted_by,
          'Proof Rejected',
          `Changes Requested: ${sub.task_title}`,
          `${user.name} rejected attempt #${sub.attempt_number}: ${rejectionReason}`,
          sub.task_lead_id || null,
          sub.task_id,
          client
        );

        await logAudit(
          user.tenantId,
          user.id,
          user.name,
          'PROOF_REJECTED',
          'proof_submission',
          sub.id,
          `Rejected attempt #${sub.attempt_number} for "${sub.task_title}": ${rejectionReason}`,
          client
        );
      }

      return { status: 200, payload: { ok: true, decision } };
    });

    res.status(outcome.status).json(outcome.payload);
  })
);

// ==========================================
// 3. OFFICE SCHEDULE MANAGEMENT (ADMIN CONFIGURABLE)
// ==========================================

prooflyRouter.get(
  '/schedule',
  requireAuth,
  requirePermission('proofly.schedule.view'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const user = req.user!;
    const targetDate = String(req.query.date || getDhakaDateString()).trim();
    const schedules = await loadTenantSchedules(user.tenantId);
    const activeSchedule = getScheduleForDate(targetDate, schedules);
    const upcomingSchedules = schedules.filter((s) => s.effectiveFromDate > targetDate);

    res.json({
      configured: schedules.length > 0,
      date: targetDate,
      activeSchedule,
      upcomingSchedules,
      defaultWeeklyPattern: DEFAULT_WEEKLY_WORKING_PATTERN,
    });
  })
);

prooflyRouter.get(
  '/schedule/history',
  requireAuth,
  requireRole('ADMIN'),
  requirePermission('proofly.schedule.manage'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const user = req.user!;
    const schedules = await loadTenantSchedules(user.tenantId);
    res.json({ schedules });
  })
);

prooflyRouter.post(
  '/schedule',
  requireAuth,
  requireRole('ADMIN'),
  requirePermission('proofly.schedule.manage'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const user = req.user!;
    const body = req.body || {};
    const effectiveFromDate = String(body.effectiveFromDate || '').trim();
    const changeReason = String(body.changeReason || '').trim();
    const days: OfficeScheduleDay[] = Array.isArray(body.days) ? body.days : [];

    if (!/^\d{4}-\d{2}-\d{2}$/.test(effectiveFromDate)) {
      res.status(400).json({ error: 'effectiveFromDate (YYYY-MM-DD) is required.' });
      return;
    }
    if (!changeReason) {
      res.status(400).json({ error: 'A change reason is required for schedule audit history.' });
      return;
    }

    const daysCheck = validateScheduleDays(days);
    if (!daysCheck.valid) {
      res.status(400).json({ error: daysCheck.error });
      return;
    }

    const todayDhaka = getDhakaDateString();
    if (effectiveFromDate < todayDhaka) {
      res.status(400).json({
        error: 'Office schedule changes cannot be backdated to past dates; historical records stay immutable.',
      });
      return;
    }

    try {
      const outcome = await withTransaction(async (client) => {
        if (effectiveFromDate === todayDhaka) {
          const todayAttendance = await queryOne<{ cnt: string }>(
            `SELECT COUNT(*) AS cnt FROM attendance_records
             WHERE tenant_id = $1 AND attendance_date = $2::date`,
            [user.tenantId, todayDhaka],
            client
          );
          if (Number(todayAttendance?.cnt || 0) > 0) {
            return {
              status: 400,
              payload: {
                error:
                  'Attendance has already been recorded today. Schedule changes must take effect tomorrow or later.',
              },
            };
          }
        }

        const versionRow = await queryOne<{ next_version: number }>(
          `SELECT COALESCE(MAX(version_number), 0) + 1 AS next_version
           FROM office_schedules WHERE tenant_id = $1`,
          [user.tenantId],
          client
        );
        const versionNumber = Number(versionRow?.next_version || 1);
        const scheduleId = crypto.randomUUID();

        await query(
          `INSERT INTO office_schedules (
             id, tenant_id, version_number, effective_from_date, change_reason, created_by
           ) VALUES ($1, $2, $3, $4::date, $5, $6)`,
          [scheduleId, user.tenantId, versionNumber, effectiveFromDate, changeReason, user.id],
          client
        );

        for (const d of days) {
          await query(
            `INSERT INTO office_schedule_days (
               id, tenant_id, schedule_id, day_of_week, is_working_day,
               start_time, end_time, late_grace_minutes, half_day_cutoff_time, min_half_day_minutes
             ) VALUES ($1, $2, $3, $4, $5, $6::time, $7::time, $8, $9::time, $10)`,
            [
              crypto.randomUUID(),
              user.tenantId,
              scheduleId,
              d.dayOfWeek,
              Boolean(d.isWorkingDay),
              d.isWorkingDay ? d.startTime : null,
              d.isWorkingDay ? d.endTime : null,
              d.isWorkingDay ? Number(d.lateGraceMinutes || 0) : 0,
              d.isWorkingDay ? d.halfDayCutoffTime : null,
              d.isWorkingDay && d.minHalfDayMinutes ? Number(d.minHalfDayMinutes) : null,
            ],
            client
          );
        }

        const activeStaff = await query<{ id: string }>(
          `SELECT id FROM users WHERE tenant_id = $1 AND deleted_at IS NULL AND is_active = TRUE AND id <> $2`,
          [user.tenantId, user.id],
          client
        );
        for (const emp of activeStaff.rows) {
          await createNotification(
            user.tenantId,
            emp.id,
            'Office Schedule Updated',
            `Office Schedule v${versionNumber} Effective ${effectiveFromDate}`,
            `${user.name} published updated office hours effective ${effectiveFromDate}: ${changeReason}`,
            null,
            null,
            client
          );
        }

        await logAudit(
          user.tenantId,
          user.id,
          user.name,
          'OFFICE_SCHEDULE_CREATED',
          'office_schedule',
          scheduleId,
          `Created schedule v${versionNumber} effective ${effectiveFromDate}: ${changeReason}`,
          client
        );

        return { status: 201, payload: { id: scheduleId, versionNumber, effectiveFromDate } };
      });

      res.status(outcome.status).json(outcome.payload);
    } catch (err: any) {
      if (err?.code === '23505') {
        res.status(409).json({
          error: 'An office schedule version already exists for this effective date.',
        });
        return;
      }
      throw err;
    }
  })
);

// ==========================================
// 4. ATTENDANCE TRACKING & ADMIN CORRECTIONS
// ==========================================

prooflyRouter.post(
  '/attendance/check-in',
  requireAuth,
  requirePermission('proofly.attendance.mark_own'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const user = req.user!;
    const now = new Date();
    const todayDhaka = getDhakaDateString(now);
    const timeDhaka = getDhakaTimeString(now);
    const dow = getDhakaDayOfWeek(todayDhaka);
    const note = String(req.body?.note || '').trim();

    const schedules = await loadTenantSchedules(user.tenantId);
    const activeSchedule = getScheduleForDate(todayDhaka, schedules);
    if (!activeSchedule) {
      res.status(400).json({
        error: 'Office hours are not configured yet. Please contact an Admin to configure the office schedule.',
      });
      return;
    }

    const dayRule = activeSchedule.days.find((d) => d.dayOfWeek === dow);
    if (!dayRule || !dayRule.isWorkingDay) {
      res.status(400).json({
        error: 'Today is marked as a non-working day / weekly holiday in the active office schedule.',
      });
      return;
    }

    const status = classifyCheckInStatus(timeDhaka, dayRule);
    const snapshot = {
      versionNumber: activeSchedule.versionNumber,
      effectiveFromDate: activeSchedule.effectiveFromDate,
      dayRule,
      arrivalTimeDhaka: timeDhaka,
    };

    const id = crypto.randomUUID();
    try {
      await withTransaction(async (client) => {
        await query(
          `INSERT INTO attendance_records (
             id, tenant_id, user_id, attendance_date, status, checked_in_at,
             schedule_id, schedule_snapshot, source, note
           ) VALUES ($1, $2, $3, $4::date, $5, $6::timestamptz, $7, $8::jsonb, 'SELF', $9)`,
          [
            id,
            user.tenantId,
            user.id,
            todayDhaka,
            status,
            now.toISOString(),
            activeSchedule.id,
            JSON.stringify(snapshot),
            note,
          ],
          client
        );

        await logAudit(
          user.tenantId,
          user.id,
          user.name,
          'ATTENDANCE_CHECK_IN',
          'attendance',
          id,
          `Checked in on ${todayDhaka} at ${timeDhaka} Asia/Dhaka (${status})`,
          client
        );
      });

      res.status(201).json({ id, attendanceDate: todayDhaka, status, checkedInAt: now.toISOString() });
    } catch (err: any) {
      if (err?.code === '23505') {
        res.status(409).json({ error: 'You have already checked in for today.' });
        return;
      }
      throw err;
    }
  })
);

prooflyRouter.post(
  '/attendance/check-out',
  requireAuth,
  requirePermission('proofly.attendance.mark_own'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const user = req.user!;
    const now = new Date();
    const todayDhaka = getDhakaDateString(now);

    const outcome = await withTransaction(async (client) => {
      const record = await queryOne<Record<string, any>>(
        `SELECT * FROM attendance_records
         WHERE tenant_id = $1 AND user_id = $2 AND attendance_date = $3::date
         FOR UPDATE`,
        [user.tenantId, user.id, todayDhaka],
        client
      );

      if (!record || !record.checked_in_at) {
        return { status: 400, payload: { error: 'You must check in before checking out.' } };
      }
      if (record.checked_out_at) {
        return { status: 409, payload: { error: 'You have already checked out today.' } };
      }

      const checkedInMs = new Date(record.checked_in_at).getTime();
      const workedMinutes = Math.max(0, Math.floor((now.getTime() - checkedInMs) / 60_000));

      const snapshotObj =
        typeof record.schedule_snapshot === 'string'
          ? JSON.parse(record.schedule_snapshot || '{}')
          : record.schedule_snapshot || {};
      const dayRule: OfficeScheduleDay | null = snapshotObj?.dayRule || null;

      const evaluatedStatus = evaluateCheckOutStatus(
        record.status as AttendanceStatus,
        workedMinutes,
        dayRule
      );

      await query(
        `UPDATE attendance_records
         SET checked_out_at = $1::timestamptz, status = $2, updated_at = NOW()
         WHERE id = $3 AND tenant_id = $4`,
        [now.toISOString(), evaluatedStatus, record.id, user.tenantId],
        client
      );

      await logAudit(
        user.tenantId,
        user.id,
        user.name,
        'ATTENDANCE_CHECK_OUT',
        'attendance',
        record.id,
        `Checked out on ${todayDhaka} after ${workedMinutes} min (${record.status} -> ${evaluatedStatus})`,
        client
      );

      return {
        status: 200,
        payload: {
          ok: true,
          workedMinutes,
          status: evaluatedStatus,
          checkedOutAt: now.toISOString(),
        },
      };
    });

    res.status(outcome.status).json(outcome.payload);
  })
);

prooflyRouter.get(
  '/attendance',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const user = req.user!;
    const canViewAll = await hasPermission(user, 'proofly.attendance.view_all');
    const canViewOwn = canViewAll || (await hasPermission(user, 'proofly.attendance.view_own'));
    if (!canViewOwn) {
      res.status(403).json({ error: 'Forbidden: missing attendance read permission.' });
      return;
    }

    const userIdFilter = String(req.query.userId || '').trim();
    const dateFrom = String(req.query.dateFrom || '').trim();
    const dateTo = String(req.query.dateTo || '').trim();
    const statusFilter = String(req.query.status || '').trim().toUpperCase();

    const params: unknown[] = [user.tenantId];
    let filterSql = '';

    if (!canViewAll) {
      params.push(user.id);
      filterSql += ` AND ar.user_id = $${params.length}`;
    } else if (userIdFilter && isValidUuid(userIdFilter)) {
      params.push(userIdFilter);
      filterSql += ` AND ar.user_id = $${params.length}`;
    }

    if (dateFrom && /^\d{4}-\d{2}-\d{2}$/.test(dateFrom)) {
      params.push(dateFrom);
      filterSql += ` AND ar.attendance_date >= $${params.length}::date`;
    }
    if (dateTo && /^\d{4}-\d{2}-\d{2}$/.test(dateTo)) {
      params.push(dateTo);
      filterSql += ` AND ar.attendance_date <= $${params.length}::date`;
    }
    if (statusFilter && ATTENDANCE_STATUS_SET.has(statusFilter as AttendanceStatus)) {
      params.push(statusFilter);
      filterSql += ` AND ar.status = $${params.length}`;
    }

    const rowsRes = await query<Record<string, any>>(
      `SELECT ar.*, u.name AS user_name
       FROM attendance_records ar
       JOIN users u ON u.id = ar.user_id
       WHERE ar.tenant_id = $1 ${filterSql}
       ORDER BY ar.attendance_date DESC, u.name ASC
       LIMIT 300`,
      params
    );

    const recordIds = rowsRes.rows.map((r) => r.id);
    const correctionsByRecord = new Map<string, any[]>();
    if (recordIds.length > 0) {
      const corrRes = await query<Record<string, any>>(
        `SELECT ac.*, uc.name AS corrected_by_name
         FROM attendance_corrections ac
         LEFT JOIN users uc ON uc.id = ac.corrected_by
         WHERE ac.tenant_id = $1 AND ac.attendance_id = ANY($2::uuid[])
         ORDER BY ac.corrected_at DESC`,
        [user.tenantId, recordIds]
      );
      for (const c of corrRes.rows) {
        const arr = correctionsByRecord.get(c.attendance_id) || [];
        arr.push({
          id: c.id,
          tenantId: c.tenant_id,
          attendanceId: c.attendance_id,
          previousStatus: c.previous_status || null,
          newStatus: c.new_status,
          previousNote: c.previous_note || null,
          newNote: c.new_note || '',
          correctedBy: c.corrected_by,
          correctedByName: c.corrected_by_name || undefined,
          reason: c.reason,
          correctedAt: toIsoString(c.corrected_at),
        });
        correctionsByRecord.set(c.attendance_id, arr);
      }
    }

    const todayDhaka = getDhakaDateString();
    const dow = getDhakaDayOfWeek(todayDhaka);
    const schedules = await loadTenantSchedules(user.tenantId);
    const activeSchedule = getScheduleForDate(todayDhaka, schedules);
    const todayDayRule = activeSchedule
      ? activeSchedule.days.find((d) => d.dayOfWeek === dow) || null
      : null;

    const myTodayRow = await queryOne<Record<string, any>>(
      `SELECT ar.*, u.name AS user_name
       FROM attendance_records ar
       JOIN users u ON u.id = ar.user_id
       WHERE ar.tenant_id = $1 AND ar.user_id = $2 AND ar.attendance_date = $3::date`,
      [user.tenantId, user.id, todayDhaka]
    );

    const mapAttendanceRow = (r: Record<string, any>) => ({
      id: r.id,
      tenantId: r.tenant_id,
      userId: r.user_id,
      userName: r.user_name || undefined,
      attendanceDate: String(r.attendance_date).slice(0, 10),
      status: r.status as AttendanceStatus,
      checkedInAt: toIsoOrNull(r.checked_in_at),
      checkedOutAt: toIsoOrNull(r.checked_out_at),
      scheduleId: r.schedule_id || null,
      scheduleSnapshot:
        typeof r.schedule_snapshot === 'string'
          ? JSON.parse(r.schedule_snapshot || '{}')
          : r.schedule_snapshot || {},
      source: r.source,
      note: r.note || '',
      createdAt: toIsoString(r.created_at),
      updatedAt: toIsoString(r.updated_at),
      corrections: correctionsByRecord.get(r.id) || [],
    });

    res.json({
      records: rowsRes.rows.map(mapAttendanceRow),
      today: {
        date: todayDhaka,
        scheduleConfigured: Boolean(activeSchedule),
        activeSchedule,
        dayRule: todayDayRule,
        myRecord: myTodayRow ? mapAttendanceRow(myTodayRow) : null,
      },
    });
  })
);

prooflyRouter.patch(
  '/attendance/correct',
  requireAuth,
  requireRole('ADMIN'),
  requirePermission('proofly.attendance.correct'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const user = req.user!;
    const body = req.body || {};
    const targetUserId = String(body.userId || '').trim();
    const attendanceDate = String(body.attendanceDate || '').trim();
    const newStatus = String(body.status || '').trim().toUpperCase() as AttendanceStatus;
    const newNote = String(body.note || '').trim();
    const reason = String(body.reason || '').trim();

    if (!isValidUuid(targetUserId)) {
      res.status(400).json({ error: 'Valid target user is required.' });
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(attendanceDate)) {
      res.status(400).json({ error: 'attendanceDate (YYYY-MM-DD) is required.' });
      return;
    }
    if (!ATTENDANCE_STATUS_SET.has(newStatus)) {
      res.status(400).json({ error: 'Invalid attendance status.' });
      return;
    }
    if (!reason) {
      res.status(400).json({ error: 'A mandatory reason is required for attendance corrections.' });
      return;
    }

    const targetUser = await queryOne<{ id: string; name: string }>(
      `SELECT id, name FROM users WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL`,
      [targetUserId, user.tenantId]
    );
    if (!targetUser) {
      res.status(404).json({ error: 'Employee not found.' });
      return;
    }

    const schedules = await loadTenantSchedules(user.tenantId);
    const historicalSchedule = getScheduleForDate(attendanceDate, schedules);
    const dow = getDhakaDayOfWeek(attendanceDate);
    const dayRule = historicalSchedule
      ? historicalSchedule.days.find((d) => d.dayOfWeek === dow) || null
      : null;

    const attendanceId = await withTransaction(async (client) => {
      const existing = await queryOne<Record<string, any>>(
        `SELECT * FROM attendance_records
         WHERE tenant_id = $1 AND user_id = $2 AND attendance_date = $3::date
         FOR UPDATE`,
        [user.tenantId, targetUserId, attendanceDate],
        client
      );

      let recId: string;
      let previousStatus: AttendanceStatus | null = null;
      let previousNote: string | null = null;

      if (existing) {
        recId = existing.id;
        previousStatus = existing.status as AttendanceStatus;
        previousNote = existing.note || '';
        await query(
          `UPDATE attendance_records
           SET status = $1, note = $2, source = 'ADMIN_CORRECTION', updated_at = NOW()
           WHERE id = $3 AND tenant_id = $4`,
          [newStatus, newNote, recId, user.tenantId],
          client
        );
      } else {
        recId = crypto.randomUUID();
        const snapshot = historicalSchedule
          ? {
              versionNumber: historicalSchedule.versionNumber,
              effectiveFromDate: historicalSchedule.effectiveFromDate,
              dayRule,
            }
          : {};
        await query(
          `INSERT INTO attendance_records (
             id, tenant_id, user_id, attendance_date, status, schedule_id,
             schedule_snapshot, source, note
           ) VALUES ($1, $2, $3, $4::date, $5, $6, $7::jsonb, 'ADMIN_ENTRY', $8)`,
          [
            recId,
            user.tenantId,
            targetUserId,
            attendanceDate,
            newStatus,
            historicalSchedule?.id || null,
            JSON.stringify(snapshot),
            newNote,
          ],
          client
        );
      }

      await query(
        `INSERT INTO attendance_corrections (
           id, tenant_id, attendance_id, previous_status, new_status,
           previous_note, new_note, corrected_by, reason
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [
          crypto.randomUUID(),
          user.tenantId,
          recId,
          previousStatus,
          newStatus,
          previousNote,
          newNote,
          user.id,
          reason,
        ],
        client
      );

      if (targetUserId !== user.id) {
        await createNotification(
          user.tenantId,
          targetUserId,
          'Attendance Corrected',
          `Attendance Updated (${attendanceDate})`,
          `${user.name} set your attendance for ${attendanceDate} to ${newStatus}: ${reason}`,
          null,
          null,
          client
        );
      }

      await logAudit(
        user.tenantId,
        user.id,
        user.name,
        'ATTENDANCE_CORRECTED',
        'attendance',
        recId,
        `${targetUser.name} on ${attendanceDate}: ${previousStatus || 'NONE'} -> ${newStatus} (${reason})`,
        client
      );

      return recId;
    });

    res.json({ ok: true, id: attendanceId });
  })
);

// ==========================================
// 5. EMPLOYEE PERFORMANCE METRICS (8 SEPARATE METRICS)
// ==========================================

function resolvePerformanceRange(req: express.Request, todayDhaka: string): {
  period: string;
  startDate: string;
  endDate: string;
  denominatorEndDate: string;
} {
  const period = String(req.query.period || 'monthly').trim().toLowerCase();
  let startDate = `${todayDhaka.slice(0, 7)}-01`;
  let endDate = todayDhaka;

  if (period === 'daily') {
    const dateParam = String(req.query.date || todayDhaka).trim();
    const valid = /^\d{4}-\d{2}-\d{2}$/.test(dateParam) ? dateParam : todayDhaka;
    startDate = valid;
    endDate = valid;
  } else if (period === 'yearly') {
    const yearParam = String(req.query.year || todayDhaka.slice(0, 4)).trim();
    const y = /^\d{4}$/.test(yearParam) ? yearParam : todayDhaka.slice(0, 4);
    startDate = `${y}-01-01`;
    endDate = `${y}-12-31`;
  } else if (period === 'custom') {
    const fromParam = String(req.query.from || '').trim();
    const toParam = String(req.query.to || '').trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(fromParam) && /^\d{4}-\d{2}-\d{2}$/.test(toParam) && fromParam <= toParam) {
      startDate = fromParam;
      endDate = toParam;
    }
  } else {
    // monthly default
    const monthParam = String(req.query.month || todayDhaka.slice(0, 7)).trim();
    if (/^\d{4}-\d{2}$/.test(monthParam)) {
      const [y, m] = monthParam.split('-').map(Number);
      const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
      startDate = `${monthParam}-01`;
      endDate = `${monthParam}-${String(lastDay).padStart(2, '0')}`;
    }
  }

  // Clamp elapsed denominator at todayDhaka so ongoing month/year doesn't penalize future days
  const denominatorEndDate =
    endDate > todayDhaka ? (startDate > todayDhaka ? addDaysToDateStr(startDate, -1) : todayDhaka) : endDate;

  return { period, startDate, endDate, denominatorEndDate };
}

prooflyRouter.get(
  '/performance',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const user = req.user!;
    const canViewAll = await hasPermission(user, 'proofly.reports.view_all');
    const canViewOwn = canViewAll || (await hasPermission(user, 'proofly.reports.view_own'));
    if (!canViewOwn) {
      res.status(403).json({ error: 'Forbidden: missing performance report permission.' });
      return;
    }

    const todayDhaka = getDhakaDateString();
    const { period, startDate, endDate, denominatorEndDate } = resolvePerformanceRange(req, todayDhaka);
    const requestedUserId = String(req.query.userId || '').trim();
    const includeInactive = String(req.query.includeInactive || 'false') === 'true';

    const userParams: unknown[] = [user.tenantId];
    let userWhere = `WHERE tenant_id = $1 AND deleted_at IS NULL`;
    if (!canViewAll) {
      userParams.push(user.id);
      userWhere += ` AND id = $${userParams.length}`;
    } else {
      if (requestedUserId && isValidUuid(requestedUserId)) {
        userParams.push(requestedUserId);
        userWhere += ` AND id = $${userParams.length}`;
      }
      if (!includeInactive) {
        userWhere += ` AND is_active = TRUE`;
      }
    }

    const usersRes = await query<Record<string, any>>(
      `SELECT id, name, role, designation, is_active
       FROM users
       ${userWhere}
       ORDER BY created_at ASC`,
      userParams
    );

    // 1. Tasks Assigned in period (via task_assignments history in Asia/Dhaka)
    const assignedRes = await query<{ user_id: string; cnt: string }>(
      `SELECT ta.assigned_to AS user_id, COUNT(DISTINCT ta.task_id) AS cnt
       FROM task_assignments ta
       JOIN tasks t ON t.id = ta.task_id AND t.deleted_at IS NULL
       WHERE ta.tenant_id = $1
         AND (ta.assigned_at AT TIME ZONE 'Asia/Dhaka')::date BETWEEN $2::date AND $3::date
       GROUP BY ta.assigned_to`,
      [user.tenantId, startDate, endDate]
    );

    // 2. Tasks Completed in period (only approved tasks with completed_at in period)
    const completedRes = await query<{ user_id: string; cnt: string }>(
      `SELECT t.assigned_to AS user_id, COUNT(*) AS cnt
       FROM tasks t
       WHERE t.tenant_id = $1
         AND t.deleted_at IS NULL
         AND t.status = 'COMPLETED'
         AND t.completed_at IS NOT NULL
         AND (t.completed_at AT TIME ZONE 'Asia/Dhaka')::date BETWEEN $2::date AND $3::date
       GROUP BY t.assigned_to`,
      [user.tenantId, startDate, endDate]
    );

    // 3. Tasks Overdue (for daily viewing today: all active tasks past due; for period ranges: due within period and past due)
    const overdueSql =
      period === 'daily' && startDate === todayDhaka
        ? `SELECT t.assigned_to AS user_id, COUNT(*) AS cnt
           FROM tasks t
           WHERE t.tenant_id = $1
             AND t.deleted_at IS NULL
             AND t.status NOT IN ('COMPLETED', 'CANCELLED')
             AND t.due_date IS NOT NULL
             AND t.due_date < $2::date
           GROUP BY t.assigned_to`
        : `SELECT t.assigned_to AS user_id, COUNT(*) AS cnt
           FROM tasks t
           WHERE t.tenant_id = $1
             AND t.deleted_at IS NULL
             AND t.status NOT IN ('COMPLETED', 'CANCELLED')
             AND t.due_date IS NOT NULL
             AND t.due_date BETWEEN $3::date AND $4::date
             AND t.due_date < $2::date
           GROUP BY t.assigned_to`;
    const overdueParams =
      period === 'daily' && startDate === todayDhaka
        ? [user.tenantId, todayDhaka]
        : [user.tenantId, todayDhaka, startDate, endDate];
    const overdueRes = await query<{ user_id: string; cnt: string }>(overdueSql, overdueParams);

    // 4. Proofs Submitted in period
    const submittedRes = await query<{ user_id: string; cnt: string }>(
      `SELECT ps.submitted_by AS user_id, COUNT(*) AS cnt
       FROM proof_submissions ps
       JOIN tasks t ON t.id = ps.task_id AND t.deleted_at IS NULL
       WHERE ps.tenant_id = $1
         AND (ps.submitted_at AT TIME ZONE 'Asia/Dhaka')::date BETWEEN $2::date AND $3::date
       GROUP BY ps.submitted_by`,
      [user.tenantId, startDate, endDate]
    );

    // 5 & 6. Proofs Approved & Proofs Rejected in period
    const reviewedRes = await query<{ user_id: string; status: string; cnt: string }>(
      `SELECT ps.submitted_by AS user_id, ps.status, COUNT(*) AS cnt
       FROM proof_submissions ps
       JOIN tasks t ON t.id = ps.task_id AND t.deleted_at IS NULL
       WHERE ps.tenant_id = $1
         AND ps.status IN ('APPROVED', 'REJECTED')
         AND ps.reviewed_at IS NOT NULL
         AND (ps.reviewed_at AT TIME ZONE 'Asia/Dhaka')::date BETWEEN $2::date AND $3::date
       GROUP BY ps.submitted_by, ps.status`,
      [user.tenantId, startDate, endDate]
    );

    // 7 & 8. Attendance records in period
    const attendanceRes = await query<{ user_id: string; status: AttendanceStatus }>(
      `SELECT ar.user_id, ar.status
       FROM attendance_records ar
       WHERE ar.tenant_id = $1
         AND ar.attendance_date BETWEEN $2::date AND $3::date`,
      [user.tenantId, startDate, endDate]
    );

    const schedules = await loadTenantSchedules(user.tenantId);
    const scheduledWorkingDays =
      denominatorEndDate >= startDate
        ? countScheduledWorkingDays(startDate, denominatorEndDate, schedules)
        : 0;

    const toCountMap = (rows: Array<{ user_id: string; cnt: string }>) => {
      const m = new Map<string, number>();
      for (const r of rows) m.set(r.user_id, Number(r.cnt || 0));
      return m;
    };

    const assignedMap = toCountMap(assignedRes.rows);
    const completedMap = toCountMap(completedRes.rows);
    const overdueMap = toCountMap(overdueRes.rows);
    const submittedMap = toCountMap(submittedRes.rows);

    const approvedMap = new Map<string, number>();
    const rejectedMap = new Map<string, number>();
    for (const r of reviewedRes.rows) {
      if (r.status === 'APPROVED') approvedMap.set(r.user_id, Number(r.cnt || 0));
      if (r.status === 'REJECTED') rejectedMap.set(r.user_id, Number(r.cnt || 0));
    }

    const attCreditMap = new Map<string, number>();
    const leaveMap = new Map<string, number>();
    for (const r of attendanceRes.rows) {
      attCreditMap.set(
        r.user_id,
        (attCreditMap.get(r.user_id) || 0) + getAttendanceCredit(r.status)
      );
      if (r.status === 'LEAVE') {
        leaveMap.set(r.user_id, (leaveMap.get(r.user_id) || 0) + 1);
      }
    }

    const users: ProoflyPerformanceUserMetrics[] = usersRes.rows.map((u) => {
      const attendanceDays = Number((attCreditMap.get(u.id) || 0).toFixed(1));
      const approvedLeaveDays = leaveMap.get(u.id) || 0;
      const { eligibleWorkingDays, attendancePercentage } = calculateAttendancePercentage(
        attendanceDays,
        scheduledWorkingDays,
        approvedLeaveDays
      );

      return {
        userId: u.id,
        userName: u.name,
        role: u.role as UserRole,
        designation: u.designation || '',
        isActive: Boolean(u.is_active),
        tasksAssigned: assignedMap.get(u.id) || 0,
        tasksCompleted: completedMap.get(u.id) || 0,
        tasksOverdue: overdueMap.get(u.id) || 0,
        proofsSubmitted: submittedMap.get(u.id) || 0,
        proofsApproved: approvedMap.get(u.id) || 0,
        proofsRejected: rejectedMap.get(u.id) || 0,
        attendanceDays,
        scheduledWorkingDays,
        approvedLeaveDays,
        eligibleWorkingDays,
        attendancePercentage,
      };
    });

    res.json({
      period,
      startDate,
      endDate,
      denominatorEndDate,
      scheduledWorkingDays,
      scheduleConfigured: schedules.length > 0,
      users,
    });
  })
);
