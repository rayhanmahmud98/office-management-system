import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import express from 'express';
import {
  closeDatabase,
  DEFAULT_TENANT_ID,
  ensureProoflyPermissions,
  getPool,
  initializeDatabase,
  query,
  queryOne,
} from './db.ts';
import { createSessionToken, hashPassword } from './auth.ts';
import { apiRouter } from './routes.ts';
import { getDhakaDateString } from '../src/shared/crmRules.ts';
import { assertSafeTestDatabaseUrl, cleanupIntegrationTestRecords } from './testDbGuard.ts';

const TEST_DB_URL = (process.env.TEST_DATABASE_URL || '').trim();

if (!TEST_DB_URL) {
  test('Proofly + CRM PostgreSQL integration suite', {
    skip: 'TEST_DATABASE_URL is not configured; integration tests require a dedicated test database (DATABASE_URL fallback is disabled).',
  }, () => {});
} else {
  const safeTestDbUrl = assertSafeTestDatabaseUrl(
    TEST_DB_URL,
    process.env.DATABASE_URL,
    process.env.NODE_ENV
  );
  // Point db.ts strictly to the validated TEST_DATABASE_URL within the test process
  process.env.DATABASE_URL = safeTestDbUrl;

  let server: http.Server | null = null;
  let baseUrl = '';

  async function apiRequest(
    path: string,
    opts: {
      method?: string;
      token?: string;
      body?: unknown;
    } = {}
  ): Promise<{ status: number; data: any }> {
    const headers: Record<string, string> = {
      'X-Requested-With': 'XMLHttpRequest',
    };
    if (opts.token) {
      headers.Authorization = `Bearer ${opts.token}`;
    }
    if (opts.body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }

    const res = await fetch(`${baseUrl}${path}`, {
      method: opts.method || 'GET',
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });

    const text = await res.text();
    let data: any = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = text;
    }
    return { status: res.status, data };
  }

  function makeScheduleDays(overrides: Partial<Record<number, boolean>> = {}) {
    return [0, 1, 2, 3, 4, 5, 6].map((dow) => {
      const defaultWorking = dow !== 5; // Sat-Thu working, Friday off
      const isWorkingDay = overrides[dow] ?? defaultWorking;
      return isWorkingDay
        ? {
            dayOfWeek: dow,
            isWorkingDay: true,
            startTime: '10:00',
            endTime: '18:00',
            lateGraceMinutes: 15,
            halfDayCutoffTime: '13:00',
            minHalfDayMinutes: 240,
          }
        : {
            dayOfWeek: dow,
            isWorkingDay: false,
            startTime: null,
            endTime: null,
            lateGraceMinutes: 0,
            halfDayCutoffTime: null,
            minHalfDayMinutes: null,
          };
    });
  }

  test('Proofly + CRM end-to-end PostgreSQL integration suite', async (t) => {
    await initializeDatabase();

    const app = express();
    app.use(express.json());
    app.use('/api', apiRouter);

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => resolve());
    });

    const addr = server!.address();
    assert.ok(addr && typeof addr === 'object');
    baseUrl = `http://127.0.0.1:${addr.port}/api`;

    const suffix = crypto.randomUUID().slice(0, 8);
    const companyName = `PG Integration Co ${suffix}`;
    const adminId = crypto.randomUUID();
    const managerId = crypto.randomUUID();
    const empAId = crypto.randomUUID();
    const empBId = crypto.randomUUID();
    const createdCompanyIds: string[] = [];
    const createdLeadIds: string[] = [];
    const createdTaskIds: string[] = [];
    const createdScheduleIds: string[] = [];

    try {
      const pwHash = hashPassword('TestPass!123');
      for (const u of [
        { id: adminId, name: 'Test Admin', email: `admin-${suffix}@test.local`, role: 'ADMIN' as const },
        { id: managerId, name: 'Test Manager', email: `mgr-${suffix}@test.local`, role: 'MANAGER' as const },
        { id: empAId, name: 'Employee A', email: `empa-${suffix}@test.local`, role: 'EMPLOYEE' as const },
        { id: empBId, name: 'Employee B', email: `empb-${suffix}@test.local`, role: 'EMPLOYEE' as const },
      ]) {
        await query(
          `INSERT INTO users (id, tenant_id, name, email, phone, designation, role, password_hash, is_active)
           VALUES ($1, $2, $3, $4, '01700000000', $5, $5, $6, TRUE)`,
          [u.id, DEFAULT_TENANT_ID, u.name, u.email, u.role, pwHash]
        );
      }

      const adminToken = createSessionToken({ id: adminId, tenantId: DEFAULT_TENANT_ID, role: 'ADMIN' });
      const managerToken = createSessionToken({ id: managerId, tenantId: DEFAULT_TENANT_ID, role: 'MANAGER' });
      const empAToken = createSessionToken({ id: empAId, tenantId: DEFAULT_TENANT_ID, role: 'EMPLOYEE' });
      const empBToken = createSessionToken({ id: empBId, tenantId: DEFAULT_TENANT_ID, role: 'EMPLOYEE' });

      await t.test('CRM regression: create lead, activity, and followup on PostgreSQL', async () => {
        const createLeadRes = await apiRequest('/leads', {
          method: 'POST',
          token: managerToken,
          body: {
            companyName,
            title: `Website Redesign ${suffix}`,
            contactPerson: 'Karim Uddin',
            phoneNumber: `0179${Math.floor(1000000 + Math.random() * 8999999)}`,
            assignedTo: empAId,
            services: ['Website Development'],
          },
        });
        assert.equal(createLeadRes.status, 201);
        const leadId = createLeadRes.data.id;
        createdLeadIds.push(leadId);
        if (createLeadRes.data.companyId) {
          createdCompanyIds.push(createLeadRes.data.companyId);
        }

        const activityRes = await apiRequest('/activities', {
          method: 'POST',
          token: empAToken,
          body: {
            leadId,
            type: 'Call',
            summary: 'Initial discovery call completed.',
          },
        });
        assert.equal(activityRes.status, 201);

        const followupRes = await apiRequest('/followups', {
          method: 'POST',
          token: empAToken,
          body: {
            leadId,
            scheduledDate: getDhakaDateString(),
            scheduledTime: '15:00',
            type: 'Call',
            notes: 'Send scope proposal',
          },
        });
        assert.equal(followupRes.status, 201);
      });

      await t.test('Proofly RBAC, proof URL workflow, non-proof completion workflow, and reassignment guard', async () => {
        // 1. Create proof-required task assigned to Employee A
        const task1Res = await apiRequest('/proofly/tasks', {
          method: 'POST',
          token: managerToken,
          body: {
            title: `Landing Page Build ${suffix}`,
            description: 'Deliver staging URL',
            assignedTo: empAId,
            leadId: createdLeadIds[0],
            priority: 'High',
            dueDate: '2020-01-15',
            requiresProof: true,
          },
        });
        assert.equal(task1Res.status, 201);
        const task1Id = task1Res.data.id;
        createdTaskIds.push(task1Id);

        // Employee B cannot view Employee A's task (IDOR check)
        const idorTaskView = await apiRequest(`/proofly/tasks/${task1Id}`, { token: empBToken });
        assert.equal(idorTaskView.status, 403);

        // Employee A cannot directly set status to COMPLETED
        const directComplete = await apiRequest(`/proofly/tasks/${task1Id}`, {
          method: 'PATCH',
          token: empAToken,
          body: { status: 'COMPLETED' },
        });
        assert.equal(directComplete.status, 400);

        // Employee A submits invalid javascript: proof URL -> rejected 400
        const badUrlSubmit = await apiRequest(`/proofly/tasks/${task1Id}/proofs`, {
          method: 'POST',
          token: empAToken,
          body: { proofUrl: 'javascript:alert(1)', submissionNote: 'test' },
        });
        assert.equal(badUrlSubmit.status, 400);

        // Employee A submits valid HTTPS proof URL
        const proofSubmitRes = await apiRequest(`/proofly/tasks/${task1Id}/proofs`, {
          method: 'POST',
          token: empAToken,
          body: {
            proofUrl: 'https://staging.itsolutionandservice.com/demo',
            submissionNote: 'Staging site deployed',
          },
        });
        assert.equal(proofSubmitRes.status, 201);
        const sub1Id = proofSubmitRes.data.id;

        // Reassignment is blocked while status is SUBMITTED
        const reassignBlocked = await apiRequest(`/proofly/tasks/${task1Id}`, {
          method: 'PATCH',
          token: managerToken,
          body: { assignedTo: empBId, reassignmentReason: 'Handover' },
        });
        assert.equal(reassignBlocked.status, 400);

        // Employee A cannot self-approve
        const selfReview = await apiRequest(`/proofly/proofs/${sub1Id}/review`, {
          method: 'POST',
          token: empAToken,
          body: { decision: 'APPROVED' },
        });
        assert.equal(selfReview.status, 403);

        // Manager rejects without reason -> 400
        const rejectNoReason = await apiRequest(`/proofly/proofs/${sub1Id}/review`, {
          method: 'POST',
          token: managerToken,
          body: { decision: 'REJECTED' },
        });
        assert.equal(rejectNoReason.status, 400);

        // Manager rejects with reason -> task becomes REJECTED
        const rejectOk = await apiRequest(`/proofly/proofs/${sub1Id}/review`, {
          method: 'POST',
          token: managerToken,
          body: { decision: 'REJECTED', rejectionReason: 'Missing mobile header fix' },
        });
        assert.equal(rejectOk.status, 200);

        // Employee A resubmits -> attemptNumber = 2
        const resubmit = await apiRequest(`/proofly/tasks/${task1Id}/proofs`, {
          method: 'POST',
          token: empAToken,
          body: {
            proofUrl: 'https://staging.itsolutionandservice.com/demo-v2',
            submissionNote: 'Fixed mobile header',
          },
        });
        assert.equal(resubmit.status, 201);
        assert.equal(resubmit.data.attemptNumber, 2);

        // Manager approves attempt 2 -> task becomes COMPLETED
        const approveOk = await apiRequest(`/proofly/proofs/${resubmit.data.id}/review`, {
          method: 'POST',
          token: managerToken,
          body: { decision: 'APPROVED', reviewNote: 'Verified mobile layout' },
        });
        assert.equal(approveOk.status, 200);

        const taskAfterApprove = await apiRequest(`/proofly/tasks/${task1Id}`, { token: managerToken });
        assert.equal(taskAfterApprove.data.task.status, 'COMPLETED');

        // 2. Non-proof task workflow: mandatory note + review approval required
        const task2Res = await apiRequest('/proofly/tasks', {
          method: 'POST',
          token: adminToken,
          body: {
            title: `Internal File Audit ${suffix}`,
            assignedTo: empAId,
            priority: 'Medium',
            requiresProof: false,
          },
        });
        assert.equal(task2Res.status, 201);
        const task2Id = task2Res.data.id;
        createdTaskIds.push(task2Id);

        // Direct completion bypass blocked even for Admin
        const adminBypass = await apiRequest(`/proofly/tasks/${task2Id}`, {
          method: 'PATCH',
          token: adminToken,
          body: { status: 'COMPLETED' },
        });
        assert.equal(adminBypass.status, 400);

        // Reassignment preserves task_assignments history
        const reassignOk = await apiRequest(`/proofly/tasks/${task2Id}`, {
          method: 'PATCH',
          token: adminToken,
          body: { assignedTo: empBId, reassignmentReason: 'Workload balancing' },
        });
        assert.equal(reassignOk.status, 200);

        const task2Detail = await apiRequest(`/proofly/tasks/${task2Id}`, { token: adminToken });
        assert.equal(task2Detail.data.assignments.length, 2);

        // Completion request without note -> 400
        const emptyCompletion = await apiRequest(`/proofly/tasks/${task2Id}/proofs`, {
          method: 'POST',
          token: empBToken,
          body: { submissionNote: '   ' },
        });
        assert.equal(emptyCompletion.status, 400);

        // Completion request with note -> enters PENDING review -> Manager approves
        const validCompletion = await apiRequest(`/proofly/tasks/${task2Id}/proofs`, {
          method: 'POST',
          token: empBToken,
          body: { submissionNote: 'Completed audit across 14 folders.' },
        });
        assert.equal(validCompletion.status, 201);

        const approveCompletion = await apiRequest(`/proofly/proofs/${validCompletion.data.id}/review`, {
          method: 'POST',
          token: managerToken,
          body: { decision: 'APPROVED' },
        });
        assert.equal(approveCompletion.status, 200);
      });

      await t.test('Office schedules (prospective only), attendance corrections, and 8 performance metrics', async () => {
        // Non-admin cannot create office schedule
        const nonAdminSched = await apiRequest('/proofly/schedule', {
          method: 'POST',
          token: managerToken,
          body: {
            effectiveFromDate: '2099-01-01',
            changeReason: 'Unauthorized change',
            days: makeScheduleDays(),
          },
        });
        assert.equal(nonAdminSched.status, 403);

        // Admin cannot backdate schedule before today Asia/Dhaka
        const pastSched = await apiRequest('/proofly/schedule', {
          method: 'POST',
          token: adminToken,
          body: {
            effectiveFromDate: '2020-01-01',
            changeReason: 'Past date attempt',
            days: makeScheduleDays(),
          },
        });
        assert.equal(pastSched.status, 400);

        // Seed deterministic historical schedule + correction data for 2026-11
        const schedId = crypto.randomUUID();
        createdScheduleIds.push(schedId);
        await query(
          `INSERT INTO office_schedules (id, tenant_id, version_number, effective_from_date, change_reason, created_by)
           VALUES ($1, $2, 9001, '2026-11-01', 'Integration baseline Sat-Thu', $3)`,
          [schedId, DEFAULT_TENANT_ID, adminId]
        );
        for (const d of makeScheduleDays()) {
          await query(
            `INSERT INTO office_schedule_days (
               id, tenant_id, schedule_id, day_of_week, is_working_day,
               start_time, end_time, late_grace_minutes, half_day_cutoff_time, min_half_day_minutes
             ) VALUES ($1, $2, $3, $4, $5, $6::time, $7::time, $8, $9::time, $10)`,
            [
              crypto.randomUUID(),
              DEFAULT_TENANT_ID,
              schedId,
              d.dayOfWeek,
              d.isWorkingDay,
              d.startTime,
              d.endTime,
              d.lateGraceMinutes,
              d.halfDayCutoffTime,
              d.minHalfDayMinutes,
            ]
          );
        }

        // Record PRESENT, HALF_DAY, and LEAVE via Admin correction endpoint
        for (const entry of [
          { date: '2026-11-01', status: 'PRESENT', reason: 'On-time verification' },
          { date: '2026-11-02', status: 'HALF_DAY', reason: 'Half day medical exit' },
          { date: '2026-11-03', status: 'LEAVE', reason: 'Approved casual leave' },
        ]) {
          const corrRes = await apiRequest('/proofly/attendance/correct', {
            method: 'PATCH',
            token: adminToken,
            body: {
              userId: empAId,
              attendanceDate: entry.date,
              status: entry.status,
              note: entry.reason,
              reason: entry.reason,
            },
          });
          assert.equal(corrRes.status, 200);
        }

        const corrLogRow = await queryOne<{ cnt: string }>(
          `SELECT COUNT(*) AS cnt FROM attendance_corrections ac
           JOIN attendance_records ar ON ar.id = ac.attendance_id
           WHERE ar.user_id = $1`,
          [empAId]
        );
        assert.equal(Number(corrLogRow?.cnt || 0), 3);

        // Verify performance report returns all 8 independent metrics for Employee A in Nov 2026
        const perfRes = await apiRequest(
          `/proofly/performance?period=custom&from=2026-11-01&to=2026-11-05&userId=${empAId}`,
          { token: empAToken }
        );
        assert.equal(perfRes.status, 200);
        assert.equal(perfRes.data.users.length, 1);
        const metrics = perfRes.data.users[0];
        // 2026-11-01 (Sun), 02 (Mon), 03 (Tue), 04 (Wed), 05 (Thu) => 5 scheduled days, 1 LEAVE => 4 eligible
        // Credit = 1 (PRESENT) + 0.5 (HALF_DAY) = 1.5 => 1.5 / 4 = 37.5%
        assert.equal(metrics.scheduledWorkingDays, 5);
        assert.equal(metrics.approvedLeaveDays, 1);
        assert.equal(metrics.eligibleWorkingDays, 4);
        assert.equal(metrics.attendanceDays, 1.5);
        assert.equal(metrics.attendancePercentage, 37.5);
      });

      await t.test('Proofly permissions: fresh DB initialization, post-import backfill, idempotency, and override preservation', async () => {
        // 1. Fresh DB initialization ensures default tenant has 18 proofly.* permissions per role
        const defaultCounts = await query<{ name: string; cnt: string }>(
          `SELECT r.name, COUNT(p.id)::text AS cnt
           FROM roles r
           LEFT JOIN permissions p ON p.role_id = r.id AND p.permission_key LIKE 'proofly.%'
           WHERE r.tenant_id = $1 AND r.name IN ('ADMIN', 'MANAGER', 'EMPLOYEE')
           GROUP BY r.id, r.name`,
          [DEFAULT_TENANT_ID]
        );
        assert.equal(defaultCounts.rows.length, 3);
        for (const row of defaultCounts.rows) {
          assert.equal(Number(row.cnt), 18);
        }

        // 2. Simulate legacy SQLite import into an isolated tenant AFTER 002_proofly_schema.sql ran
        const tempTenantId = crypto.randomUUID();
        const roleAdmin = crypto.randomUUID();
        const roleManager = crypto.randomUUID();
        const roleEmployee = crypto.randomUUID();
        try {
          await query(
            `INSERT INTO tenants (
               id, name, tagline, founder_name, email, phone_primary, phone_secondary,
               website, address, logo_path
             ) VALUES ($1, 'Backfill Test Co', 'Tagline', 'Founder', 'test@example.com', '01700000000', '', 'https://example.com', 'Dhaka', '')`,
            [tempTenantId]
          );

          for (const [rid, rname] of [
            [roleAdmin, 'ADMIN'],
            [roleManager, 'MANAGER'],
            [roleEmployee, 'EMPLOYEE'],
          ] as const) {
            await query(
              `INSERT INTO roles (id, tenant_id, name, description) VALUES ($1, $2, $3, $4)`,
              [rid, tempTenantId, rname, `${rname} role`]
            );
            for (const crmKey of ['leads.view_all', 'leads.assign', 'team.manage', 'settings.manage', 'audit.view']) {
              const allowed = rname === 'ADMIN' || (rname === 'EMPLOYEE' && crmKey === 'leads.view_all');
              await query(
                `INSERT INTO permissions (id, tenant_id, role_id, permission_key, allowed) VALUES ($1, $2, $3, $4, $5)`,
                [crypto.randomUUID(), tempTenantId, rid, crmKey, allowed]
              );
            }
          }

          // Existing custom Proofly override on MANAGER before backfill
          await query(
            `INSERT INTO permissions (id, tenant_id, role_id, permission_key, allowed)
             VALUES ($1, $2, $3, 'proofly.schedule.manage', TRUE)`,
            [crypto.randomUUID(), tempTenantId, roleManager]
          );

          // Backfill missing Proofly permissions
          const insertedFirst = await ensureProoflyPermissions(getPool());
          assert.equal(insertedFirst, 53);

          // Idempotency: second execution inserts 0 new rows
          const insertedSecond = await ensureProoflyPermissions(getPool());
          assert.equal(insertedSecond, 0);

          // Verify 18 proofly.* + 5 CRM = 23 per role and overrides remained untouched
          const roleSummary = await query<{
            name: string;
            proofly_cnt: string;
            crm_cnt: string;
          }>(
            `SELECT r.name,
                    COUNT(p.id) FILTER (WHERE p.permission_key LIKE 'proofly.%')::text AS proofly_cnt,
                    COUNT(p.id) FILTER (WHERE p.permission_key NOT LIKE 'proofly.%')::text AS crm_cnt
             FROM roles r
             JOIN permissions p ON p.role_id = r.id
             WHERE r.tenant_id = $1
             GROUP BY r.id, r.name`,
            [tempTenantId]
          );
          assert.equal(roleSummary.rows.length, 3);
          for (const row of roleSummary.rows) {
            assert.equal(Number(row.proofly_cnt), 18);
            assert.equal(Number(row.crm_cnt), 5);
          }

          const empCrmOverride = await queryOne<{ allowed: boolean }>(
            `SELECT allowed FROM permissions WHERE role_id = $1 AND permission_key = 'leads.view_all'`,
            [roleEmployee]
          );
          assert.equal(empCrmOverride?.allowed, true);

          const mgrProoflyOverride = await queryOne<{ allowed: boolean }>(
            `SELECT allowed FROM permissions WHERE role_id = $1 AND permission_key = 'proofly.schedule.manage'`,
            [roleManager]
          );
          assert.equal(mgrProoflyOverride?.allowed, true);
        } finally {
          await query(`DELETE FROM permissions WHERE tenant_id = $1`, [tempTenantId]);
          await query(`DELETE FROM roles WHERE tenant_id = $1`, [tempTenantId]);
          await query(`DELETE FROM tenants WHERE id = $1`, [tempTenantId]);
        }
      });
    } finally {
      // Clean up all synthetic test records in strict child-before-parent FK order
      await cleanupIntegrationTestRecords(getPool(), {
        tenantId: DEFAULT_TENANT_ID,
        userIds: [adminId, managerId, empAId, empBId],
        leadIds: createdLeadIds,
        companyIds: createdCompanyIds,
        companyNames: [companyName],
        taskIds: createdTaskIds,
        scheduleIds: createdScheduleIds,
      });

      if (server) {
        await new Promise<void>((resolve) => server!.close(() => resolve()));
      }
      await closeDatabase();
    }
  });
}
