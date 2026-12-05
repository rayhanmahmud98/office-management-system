import type { QueryExecutor } from './db.ts';

function normalizePort(url: URL): string {
  return url.port || '5432';
}

function normalizeDbName(url: URL): string {
  return decodeURIComponent(url.pathname.replace(/^\/+/, '').split('/')[0] || '').toLowerCase();
}

/**
 * Validates that TEST_DATABASE_URL points to a dedicated non-production PostgreSQL test database.
 * Rejects NODE_ENV=production, URLs matching runtime DATABASE_URL, and obvious production host/db names.
 */
export function assertSafeTestDatabaseUrl(
  rawTestDbUrl: string | undefined,
  runtimeDatabaseUrl?: string,
  nodeEnv?: string
): string {
  if ((nodeEnv || '').trim().toLowerCase() === 'production') {
    throw new Error('Refusing to run integration tests while NODE_ENV=production.');
  }

  const trimmed = (rawTestDbUrl || '').trim();
  if (!trimmed) {
    throw new Error('TEST_DATABASE_URL is required for PostgreSQL integration tests.');
  }

  let parsedTest: URL;
  try {
    parsedTest = new URL(trimmed);
  } catch {
    throw new Error('TEST_DATABASE_URL is not a valid URL.');
  }

  if (parsedTest.protocol !== 'postgres:' && parsedTest.protocol !== 'postgresql:') {
    throw new Error('TEST_DATABASE_URL must use a postgres:// or postgresql:// connection string.');
  }

  const testHost = parsedTest.hostname.toLowerCase();
  const testDbName = normalizeDbName(parsedTest);
  if (!testDbName) {
    throw new Error('TEST_DATABASE_URL must explicitly specify a test database name.');
  }

  if (!/(?:_test|-test)$/.test(testDbName)) {
    throw new Error(
      `Refusing to run integration tests: TEST_DATABASE_URL database name "${testDbName}" must end in "_test" or "-test".`
    );
  }

  if (
    /(^|[-_])(prod|production|live)($|[-_])/.test(testDbName) ||
    testDbName === 'main' ||
    /(^|[.-])(prod|production|live)([.-]|$)/.test(testHost)
  ) {
    throw new Error(
      `Refusing to run integration tests against probable production database "${testHost}/${testDbName}".`
    );
  }

  const prodTrimmed = (runtimeDatabaseUrl || '').trim();
  if (prodTrimmed) {
    if (prodTrimmed === trimmed) {
      throw new Error(
        'Refusing to run integration tests: TEST_DATABASE_URL must not match DATABASE_URL.'
      );
    }
    try {
      const parsedRuntime = new URL(prodTrimmed);
      if (
        parsedRuntime.hostname.toLowerCase() === testHost &&
        normalizePort(parsedRuntime) === normalizePort(parsedTest) &&
        normalizeDbName(parsedRuntime) === testDbName
      ) {
        throw new Error(
          'Refusing to run integration tests: TEST_DATABASE_URL resolves to the same database as DATABASE_URL.'
        );
      }
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('Refusing to run integration tests')) {
        throw err;
      }
    }
  }

  return trimmed;
}

export interface IntegrationCleanupTarget {
  tenantId: string;
  userIds: string[];
  leadIds?: string[];
  companyIds?: string[];
  companyNames?: string[];
  taskIds?: string[];
  scheduleIds?: string[];
}

function uniqueStrings(values: Array<string | null | undefined>): string[] {
  return Array.from(new Set(values.map((v) => (v || '').trim()).filter(Boolean)));
}

interface ProofSubmissionNode {
  id: string;
  attempt_number: number;
  previous_submission_id: string | null;
}

function sortProofSubmissionsLeafFirst(rows: ProofSubmissionNode[]): string[] {
  const byId = new Map<string, ProofSubmissionNode>();
  for (const r of rows) {
    byId.set(String(r.id), r);
  }

  const childrenByParent = new Map<string, ProofSubmissionNode[]>();
  for (const r of rows) {
    if (r.previous_submission_id && byId.has(String(r.previous_submission_id))) {
      const parentId = String(r.previous_submission_id);
      const list = childrenByParent.get(parentId) ?? [];
      list.push(r);
      childrenByParent.set(parentId, list);
    }
  }

  const visited = new Set<string>();
  const visiting = new Set<string>();
  const ordered: string[] = [];

  const visit = (node: ProofSubmissionNode) => {
    const id = String(node.id);
    if (visited.has(id) || visiting.has(id)) return;
    visiting.add(id);
    const children = (childrenByParent.get(id) ?? []).sort(
      (a, b) => Number(b.attempt_number) - Number(a.attempt_number)
    );
    for (const child of children) {
      visit(child);
    }
    visiting.delete(id);
    visited.add(id);
    ordered.push(id);
  };

  const sortedByAttemptDesc = [...rows].sort(
    (a, b) => Number(b.attempt_number) - Number(a.attempt_number)
  );
  for (const node of sortedByAttemptDesc) {
    visit(node);
  }

  return ordered;
}

/**
 * Deletes synthetic integration-test rows in strict child-before-parent topological order
 * matching every ON DELETE RESTRICT foreign key in 001_crm_base_schema.sql and 002_proofly_schema.sql,
 * including the self-referencing proof_submissions.previous_submission_id FK.
 * Every discovery SELECT and DELETE query is strictly scoped to target.tenantId.
 * Safe to invoke repeatedly or after partial test failures.
 */
export async function cleanupIntegrationTestRecords(
  executor: QueryExecutor,
  target: IntegrationCleanupTarget
): Promise<void> {
  const tenantId = (target.tenantId || '').trim();
  if (!tenantId) {
    throw new Error('cleanupIntegrationTestRecords requires a non-empty tenantId.');
  }

  const userIds = uniqueStrings(target.userIds);
  const trackedLeadIds = uniqueStrings(target.leadIds || []);
  const trackedCompanyIds = uniqueStrings(target.companyIds || []);
  const trackedCompanyNames = uniqueStrings(target.companyNames || []).map((n) => n.toLowerCase());
  const trackedTaskIds = uniqueStrings(target.taskIds || []);
  const trackedScheduleIds = uniqueStrings(target.scheduleIds || []);

  // Discover all records strictly within target.tenantId
  const companyRes = await executor.query<{ id: string }>(
    `SELECT id FROM companies
     WHERE tenant_id = $1
       AND (
         id = ANY($2::uuid[])
         OR LOWER(name) = ANY($3::text[])
         OR id IN (
           SELECT company_id FROM leads WHERE tenant_id = $1 AND id = ANY($4::uuid[])
         )
       )`,
    [tenantId, trackedCompanyIds, trackedCompanyNames, trackedLeadIds]
  );
  const companyIds = uniqueStrings(companyRes.rows.map((r) => r.id));

  const leadRes = await executor.query<{ id: string }>(
    `SELECT id FROM leads
     WHERE tenant_id = $1
       AND (
         id = ANY($2::uuid[])
         OR company_id = ANY($3::uuid[])
         OR assigned_to = ANY($4::uuid[])
         OR created_by = ANY($4::uuid[])
       )`,
    [tenantId, trackedLeadIds, companyIds, userIds]
  );
  const leadIds = uniqueStrings(leadRes.rows.map((r) => r.id));

  const taskRes = await executor.query<{ id: string }>(
    `SELECT id FROM tasks
     WHERE tenant_id = $1
       AND (
         id = ANY($2::uuid[])
         OR lead_id = ANY($3::uuid[])
         OR assigned_to = ANY($4::uuid[])
         OR created_by = ANY($4::uuid[])
       )`,
    [tenantId, trackedTaskIds, leadIds, userIds]
  );
  const taskIds = uniqueStrings(taskRes.rows.map((r) => r.id));

  const submissionRes = await executor.query<ProofSubmissionNode>(
    `SELECT id, attempt_number, previous_submission_id
     FROM proof_submissions
     WHERE tenant_id = $1
       AND (
         task_id = ANY($2::uuid[])
         OR submitted_by = ANY($3::uuid[])
         OR reviewed_by = ANY($3::uuid[])
       )
     ORDER BY attempt_number DESC, submitted_at DESC`,
    [tenantId, taskIds, userIds]
  );
  const submissionIdsLeafFirst = sortProofSubmissionsLeafFirst(submissionRes.rows);

  const scheduleRes = await executor.query<{ id: string }>(
    `SELECT id FROM office_schedules
     WHERE tenant_id = $1
       AND (
         id = ANY($2::uuid[])
         OR created_by = ANY($3::uuid[])
       )`,
    [tenantId, trackedScheduleIds, userIds]
  );
  const scheduleIds = uniqueStrings(scheduleRes.rows.map((r) => r.id));

  const attRes = await executor.query<{ id: string }>(
    `SELECT id FROM attendance_records
     WHERE tenant_id = $1
       AND (
         user_id = ANY($2::uuid[])
         OR schedule_id = ANY($3::uuid[])
       )`,
    [tenantId, userIds, scheduleIds]
  );
  const attendanceIds = uniqueStrings(attRes.rows.map((r) => r.id));

  // 1. Leaf telemetry/notifications (tenant-scoped)
  await executor.query(
    `DELETE FROM notifications
     WHERE tenant_id = $1
       AND (
         user_id = ANY($2::uuid[])
         OR lead_id = ANY($3::uuid[])
         OR task_id = ANY($4::uuid[])
       )`,
    [tenantId, userIds, leadIds, taskIds]
  );
  await executor.query(
    `DELETE FROM audit_logs
     WHERE tenant_id = $1 AND actor_id = ANY($2::text[])`,
    [tenantId, userIds]
  );

  // 2. Proofly task children BEFORE tasks:
  // Delete linked proof_submissions strictly leaf-first to satisfy self-FK previous_submission_id (ON DELETE RESTRICT).
  for (const submissionId of submissionIdsLeafFirst) {
    await executor.query(
      `DELETE FROM proof_submissions
       WHERE tenant_id = $1 AND id = $2::uuid`,
      [tenantId, submissionId]
    );
  }
  await executor.query(
    `DELETE FROM task_assignments
     WHERE tenant_id = $1
       AND (
         task_id = ANY($2::uuid[])
         OR assigned_to = ANY($3::uuid[])
         OR assigned_by = ANY($3::uuid[])
       )`,
    [tenantId, taskIds, userIds]
  );
  await executor.query(
    `DELETE FROM tasks
     WHERE tenant_id = $1 AND id = ANY($2::uuid[])`,
    [tenantId, taskIds]
  );

  // 3. Lead children BEFORE leads & companies (activities & followups have ON DELETE RESTRICT -> leads, companies)
  await executor.query(
    `DELETE FROM activities
     WHERE tenant_id = $1
       AND (
         lead_id = ANY($2::uuid[])
         OR company_id = ANY($3::uuid[])
         OR employee_id = ANY($4::uuid[])
       )`,
    [tenantId, leadIds, companyIds, userIds]
  );
  await executor.query(
    `DELETE FROM followups
     WHERE tenant_id = $1
       AND (
         lead_id = ANY($2::uuid[])
         OR company_id = ANY($3::uuid[])
         OR assigned_to = ANY($4::uuid[])
       )`,
    [tenantId, leadIds, companyIds, userIds]
  );
  await executor.query(
    `DELETE FROM lead_services
     WHERE tenant_id = $1 AND lead_id = ANY($2::uuid[])`,
    [tenantId, leadIds]
  );
  await executor.query(
    `DELETE FROM import_archives
     WHERE tenant_id = $1 AND imported_lead_id = ANY($2::uuid[])`,
    [tenantId, leadIds]
  );

  // 4. Leads BEFORE companies (leads.company_id has ON DELETE RESTRICT -> companies)
  await executor.query(
    `DELETE FROM leads
     WHERE tenant_id = $1 AND id = ANY($2::uuid[])`,
    [tenantId, leadIds]
  );
  await executor.query(
    `DELETE FROM companies
     WHERE tenant_id = $1 AND id = ANY($2::uuid[])`,
    [tenantId, companyIds]
  );

  // 5. Attendance children BEFORE attendance_records BEFORE office_schedules
  await executor.query(
    `DELETE FROM attendance_corrections
     WHERE tenant_id = $1
       AND (
         attendance_id = ANY($2::uuid[])
         OR corrected_by = ANY($3::uuid[])
       )`,
    [tenantId, attendanceIds, userIds]
  );
  await executor.query(
    `DELETE FROM attendance_records
     WHERE tenant_id = $1
       AND (
         id = ANY($2::uuid[])
         OR user_id = ANY($3::uuid[])
         OR schedule_id = ANY($4::uuid[])
       )`,
    [tenantId, attendanceIds, userIds, scheduleIds]
  );
  await executor.query(
    `DELETE FROM office_schedule_days
     WHERE tenant_id = $1 AND schedule_id = ANY($2::uuid[])`,
    [tenantId, scheduleIds]
  );
  await executor.query(
    `DELETE FROM office_schedules
     WHERE tenant_id = $1 AND id = ANY($2::uuid[])`,
    [tenantId, scheduleIds]
  );

  // 6. Synthetic users last
  await executor.query(
    `DELETE FROM users
     WHERE tenant_id = $1 AND id = ANY($2::uuid[])`,
    [tenantId, userIds]
  );
}

