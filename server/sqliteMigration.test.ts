import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { QueryExecutor } from './db.ts';
import { PROOFLY_PERMISSION_MATRIX } from './prooflyPermissions.ts';
import {
  BACKFILL_TASK_ASSIGNMENTS_SQL,
  backfillTaskAssignmentsForImportedTasks,
  checkPostgresOrphanRecords,
  checkPreImportConflicts,
  deepJsonEqual,
  findSourceOrphanRecords,
  mapLegacyTaskStatus,
  SOURCE_TABLES,
  type SourceDataMap,
  toBool,
  toTimestamptz,
  validateSourceFieldFormats,
  validateSourceTimestamps,
  validateSourceToDestinationParity,
  validateTaskAssignmentsParity,
} from './sqliteMigrationUtils.ts';
import { cleanupIntegrationTestRecords } from './testDbGuard.ts';

function createEmptySourceData(): SourceDataMap {
  const data = {} as SourceDataMap;
  for (const t of SOURCE_TABLES) data[t] = [];
  return data;
}

function buildValid17TableFixture(): {
  tenantId: string;
  sourceData: SourceDataMap;
  destinationData: SourceDataMap;
} {
  const tenantId = '11111111-1111-4111-8111-111111111111';
  const roleAdminId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
  const roleMgrId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';
  const roleEmpId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3';
  const userId = '22222222-2222-4222-8222-222222222201';
  const catId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1';
  const svcId = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1';
  const srcId = 'dddddddd-dddd-4ddd-8ddd-ddddddddddd1';
  const lostId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1';
  const compId = '33333333-3333-4333-8333-333333333301';
  const leadId = '44444444-4444-4444-8444-444444444401';
  const lsId = '55555555-5555-4555-8555-555555555501';
  const actId = '66666666-6666-4666-8666-666666666601';
  const folId = '77777777-7777-4777-8777-777777777701';
  const taskId = '88888888-8888-4888-8888-888888888801';
  const notifId = '99999999-9999-4999-8999-999999999901';
  const auditId = '12121212-1212-4121-8121-121212121201';
  const archiveId = '13131313-1313-4131-8131-131313131301';
  const legacyPermId = '14141414-1414-4141-8141-141414141401';

  const sqliteTs = '2026-12-02 07:25:43';
  const pgTs = new Date('2026-12-02T07:25:43.000Z');

  const sourceData = createEmptySourceData();
  sourceData.tenants.push({
    id: tenantId,
    name: 'IT Solution & Service',
    tagline: 'Growth',
    founder_name: 'Saiful Islam',
    email: 'info@example.com',
    phone_primary: '01700000000',
    phone_secondary: '',
    website: 'https://example.com',
    address: 'Chattogram',
    currency: 'BDT',
    currency_symbol: '৳',
    timezone: 'Asia/Dhaka',
    date_format: 'DD MMM YYYY',
    logo_path: '',
    notification_prefs_json: '{"a":1,"b":{"c":true,"d":false}}',
    created_at: sqliteTs,
    deleted_at: null,
  });
  sourceData.roles.push(
    { id: roleAdminId, tenant_id: tenantId, name: 'ADMIN', description: 'Admin', created_at: sqliteTs },
    { id: roleMgrId, tenant_id: tenantId, name: 'MANAGER', description: 'Manager', created_at: sqliteTs },
    { id: roleEmpId, tenant_id: tenantId, name: 'EMPLOYEE', description: 'Employee', created_at: sqliteTs }
  );
  sourceData.permissions.push({
    id: legacyPermId,
    tenant_id: tenantId,
    role_id: roleAdminId,
    permission_key: 'leads.view_all',
    allowed: 1,
  });
  sourceData.users.push({
    id: userId,
    tenant_id: tenantId,
    role_id: roleAdminId,
    name: 'Admin User',
    email: 'admin@example.com',
    phone: '017',
    role: 'ADMIN',
    designation: 'Founder',
    password_hash: 'hash',
    is_active: 1,
    is_demo: 0,
    avatar_color: '#111827',
    created_at: sqliteTs,
    deleted_at: null,
  });
  sourceData.business_categories.push({ id: catId, tenant_id: tenantId, name: 'Education', is_active: 1, created_at: sqliteTs });
  sourceData.services.push({ id: svcId, tenant_id: tenantId, name: 'SEO', description: 'SEO desc', is_active: 1, created_at: sqliteTs });
  sourceData.lead_sources.push({ id: srcId, tenant_id: tenantId, name: 'Referral', is_active: 1, created_at: sqliteTs });
  sourceData.lost_reasons.push({ id: lostId, tenant_id: tenantId, name: 'Price', is_active: 1, created_at: sqliteTs });
  sourceData.companies.push({
    id: compId,
    tenant_id: tenantId,
    name: 'ABC Co',
    business_category: 'Education',
    general_phone: '018',
    general_email: '',
    website: '',
    address: '',
    notes: '',
    is_demo: 0,
    created_at: sqliteTs,
    deleted_at: null,
  });
  sourceData.leads.push({
    id: leadId,
    tenant_id: tenantId,
    company_id: compId,
    title: 'Site Build',
    contact_person: 'Tariq',
    phone_number: '018',
    whatsapp_number: '',
    whatsapp_availability: 'Not Checked',
    email: '',
    lead_source: 'Referral',
    priority: 'High',
    status: 'New',
    assigned_to: userId,
    created_by: userId,
    contact_date: '2026-12-02',
    last_followup_at: '',
    next_followup_date: '',
    next_followup_time: '',
    deal_value: 45000,
    conversion_date: '',
    lost_reason: '',
    closure_date: '',
    needs_review: 0,
    review_note: null,
    notes: '',
    is_demo: 0,
    created_at: sqliteTs,
    updated_at: '2026-12-02T07:25:43.000Z',
    deleted_at: null,
  });
  sourceData.lead_services.push({
    id: lsId,
    tenant_id: tenantId,
    lead_id: leadId,
    service_id: svcId,
    service_name: 'SEO',
    created_at: sqliteTs,
  });
  sourceData.activities.push({
    id: actId,
    tenant_id: tenantId,
    lead_id: leadId,
    company_id: compId,
    employee_id: userId,
    activity_type: 'Call',
    occurred_at: '2026-12-02T13:25:43+06:00',
    summary: 'Spoke with client',
    outcome: 'Interested',
    attachment_name: null,
    is_demo: 0,
    created_at: sqliteTs,
    deleted_at: null,
  });
  sourceData.followups.push({
    id: folId,
    tenant_id: tenantId,
    lead_id: leadId,
    company_id: compId,
    assigned_to: userId,
    scheduled_date: '2026-12-05',
    scheduled_time: '11:00',
    method: 'Phone Call',
    purpose: 'Proposal',
    reminder_minutes: 30,
    status: 'Completed',
    outcome_notes: 'Done',
    completed_at: '2026-12-02T07:25:43Z',
    is_demo: 0,
    created_at: sqliteTs,
    deleted_at: null,
  });
  sourceData.tasks.push({
    id: taskId,
    tenant_id: tenantId,
    lead_id: leadId,
    assigned_to: userId,
    title: 'Prepare quote',
    due_date: '',
    status: 'Completed',
    created_at: sqliteTs,
    deleted_at: null,
  });
  sourceData.notifications.push({
    id: notifId,
    tenant_id: tenantId,
    user_id: userId,
    type: 'FOLLOWUP_DUE',
    title: 'Due',
    message: 'Call client',
    lead_id: leadId,
    is_read: 0,
    created_at: sqliteTs,
  });
  sourceData.audit_logs.push({
    id: auditId,
    tenant_id: tenantId,
    actor_id: userId,
    actor_name: 'Admin User',
    action: 'LEAD_CREATED',
    entity_type: 'lead',
    entity_id: leadId,
    details: 'Created lead',
    created_at: sqliteTs,
  });
  sourceData.import_archives.push({
    id: archiveId,
    tenant_id: tenantId,
    batch_id: '15151515-1515-4151-8151-151515151501',
    file_name: 'leads.xlsx',
    row_index: 1,
    raw_data_json: '{"company":"ABC Co","tags":["vip","web"]}',
    normalized_status: 'New',
    whatsapp_availability: 'Not Checked',
    needs_review: 0,
    review_reason: null,
    duplicate_warning: null,
    imported_lead_id: leadId,
    created_at: sqliteTs,
  });

  // Build matching PostgreSQL destination rows
  const roleIdByName = new Map([
    ['ADMIN', roleAdminId],
    ['MANAGER', roleMgrId],
    ['EMPLOYEE', roleEmpId],
  ]);

  const destinationData = createEmptySourceData();
  destinationData.tenants.push({
    ...sourceData.tenants[0],
    // Intentionally reordered keys + parsed object from PG JSONB
    notification_prefs_json: { b: { d: false, c: true }, a: 1 },
    created_at: pgTs,
    deleted_at: null,
  });
  destinationData.roles = sourceData.roles.map((r) => ({ ...r, created_at: pgTs }));
  destinationData.permissions = [
    { id: legacyPermId, tenant_id: tenantId, role_id: roleAdminId, permission_key: 'leads.view_all', allowed: true },
    ...PROOFLY_PERMISSION_MATRIX.map((m, idx) => ({
      id: `90000000-0000-4000-8000-${String(idx + 1).padStart(12, '0')}`,
      tenant_id: tenantId,
      role_id: roleIdByName.get(m.roleName)!,
      permission_key: m.permissionKey,
      allowed: m.allowed,
    })),
  ];
  destinationData.users = sourceData.users.map((u) => ({
    ...u,
    is_active: true,
    is_demo: false,
    created_at: pgTs,
    deleted_at: null,
  }));
  destinationData.business_categories = sourceData.business_categories.map((r) => ({ ...r, is_active: true, created_at: pgTs }));
  destinationData.services = sourceData.services.map((r) => ({ ...r, is_active: true, created_at: pgTs }));
  destinationData.lead_sources = sourceData.lead_sources.map((r) => ({ ...r, is_active: true, created_at: pgTs }));
  destinationData.lost_reasons = sourceData.lost_reasons.map((r) => ({ ...r, is_active: true, created_at: pgTs }));
  destinationData.companies = sourceData.companies.map((r) => ({ ...r, is_demo: false, created_at: pgTs, deleted_at: null }));
  destinationData.leads.push({
    ...sourceData.leads[0],
    last_followup_at: null,
    next_followup_date: null,
    next_followup_time: null,
    deal_value: '45000.00', // PG NUMERIC string
    conversion_date: null,
    lost_reason: null,
    closure_date: null,
    needs_review: false,
    is_demo: false,
    created_at: pgTs,
    updated_at: pgTs,
    deleted_at: null,
  });
  destinationData.lead_services = sourceData.lead_services.map((r) => ({ ...r, created_at: pgTs }));
  destinationData.activities = sourceData.activities.map((r) => ({
    ...r,
    occurred_at: pgTs, // +06:00 13:25:43 === 07:25:43Z instant
    is_demo: false,
    created_at: pgTs,
    deleted_at: null,
  }));
  destinationData.followups = sourceData.followups.map((r) => ({
    ...r,
    completed_at: pgTs,
    is_demo: false,
    created_at: pgTs,
    deleted_at: null,
  }));
  destinationData.tasks.push({
    id: taskId,
    tenant_id: tenantId,
    lead_id: leadId,
    assigned_to: userId,
    created_by: userId, // generated
    title: 'Prepare quote',
    due_date: null, // '' -> NULL
    status: 'COMPLETED', // transformed
    completed_at: pgTs, // generated for COMPLETED
    created_at: pgTs,
    updated_at: pgTs, // generated
    deleted_at: null,
    description: '', // schema default
    priority: 'Medium', // schema default
    requires_proof: true, // schema default
  });
  destinationData.notifications.push({
    ...sourceData.notifications[0],
    is_read: false,
    task_id: null,
    created_at: pgTs,
  });
  destinationData.audit_logs = sourceData.audit_logs.map((r) => ({ ...r, created_at: pgTs }));
  destinationData.import_archives.push({
    ...sourceData.import_archives[0],
    raw_data_json: { tags: ['vip', 'web'], company: 'ABC Co' }, // reordered JSONB object
    needs_review: false,
    created_at: pgTs,
  });

  return { tenantId, sourceData, destinationData };
}

test('toTimestamptz strictly normalizes SQLite UTC, preserves explicit offsets, and rejects ambiguous or malformed timestamps', () => {
  assert.equal(toTimestamptz(null), null);
  assert.equal(toTimestamptz('   '), null);

  // Verified SQLite datetime('now') UTC format -> explicit Z
  assert.equal(toTimestamptz('2026-12-02 07:25:43'), '2026-12-02T07:25:43Z');
  assert.equal(toTimestamptz('2026-12-02 07:25:43.123'), '2026-12-02T07:25:43.123Z');

  // Explicit ISO with Z or numeric offset -> instant preserved
  assert.equal(toTimestamptz('2026-12-02T07:25:43.000z'), '2026-12-02T07:25:43.000Z');
  assert.equal(toTimestamptz('2026-12-02T13:25:43+06:00'), '2026-12-02T13:25:43+06:00');
  assert.equal(toTimestamptz('2026-12-02T13:25:43+0600'), '2026-12-02T13:25:43+06:00');

  // Ambiguous timezone-less ISO -> rejected unless explicit sourceTimezone is configured
  assert.throws(
    () =>
      toTimestamptz('2026-11-29T12:00:00', {
        table: 'activities',
        column: 'occurred_at',
        rowId: 'act-1',
      }),
    /Ambiguous timezone-less ISO timestamp.*activities\.occurred_at/
  );
  assert.throws(
    () =>
      toTimestamptz('2026-11-29T12:00:00.250', {
        table: 'followups',
        column: 'completed_at',
      }),
    /followups\.completed_at/
  );

  // Explicit documented sourceTimezone resolves timezone-less ISO without silent +06:00 hardcoding
  assert.equal(
    toTimestamptz('2026-11-29T12:00:00', {
      table: 'activities',
      column: 'occurred_at',
      sourceTimezone: 'UTC',
    }),
    '2026-11-29T12:00:00Z'
  );
  assert.equal(
    toTimestamptz('2026-11-29T12:00:00', {
      table: 'activities',
      column: 'occurred_at',
      sourceTimezone: 'Asia/Dhaka',
    }),
    '2026-11-29T06:00:00Z'
  );

  // Anchored regexes reject extra suffixes, double offsets, date-only strings, and invalid calendar values
  for (const bad of [
    '2026-12-02 07:25:43+06:00',
    '2026-12-02T07:25:43Z+06:00',
    '2026-12-02T07:25:43Z garbage',
    '2026-12-02',
    '2026-02-30T12:00:00Z',
    '2026-12-02T12:00:00+25:00',
    '2026-12-02T12:00:00-00:00',
  ]) {
    assert.throws(() => toTimestamptz(bad, { table: 'leads', column: 'created_at' }), /Invalid|Unparseable/);
  }

  // validateSourceTimestamps reports table.column for ambiguous entries across tables
  const src = createEmptySourceData();
  src.activities.push({ id: 'a1', occurred_at: '2026-11-29T12:00:00', created_at: '2026-12-02 07:25:43', deleted_at: null });
  src.followups.push({ id: 'f1', completed_at: '2026-11-27T15:00:00', created_at: '2026-12-02 07:25:43', deleted_at: null });
  assert.throws(
    () => validateSourceTimestamps(src),
    (err: Error) => err.message.includes('activities.occurred_at') && err.message.includes('followups.completed_at')
  );
});

test('main SQLite migration inserts reject ON CONFLICT DO NOTHING while Proofly backfill intentionally retains it', () => {
  const scriptSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'scripts/migrate-sqlite-to-postgres.ts'),
    'utf8'
  );
  const codeWithoutComments = scriptSrc.replace(/^\s*\/\/.*$/gm, '');
  assert.equal(/ON CONFLICT/i.test(codeWithoutComments), false);
  assert.ok(scriptSrc.includes('checkPreImportConflicts('));
  assert.ok(scriptSrc.includes('ensureProoflyPermissions(client, importedTenantIds)'));
  assert.match(scriptSrc, /backfillTaskAssignmentsForImportedTasks\(\s*client,\s*importedTenantIds\s*\)/);
});

test('checkPreImportConflicts detects PK and unique-key conflicts in PostgreSQL before any insert', async () => {
  const { sourceData } = buildValid17TableFixture();
  const mockExecutor = {
    async query(sql: string) {
      if (sql.includes('FROM "tenants"')) {
        return { rows: [{ id: sourceData.tenants[0].id }], rowCount: 1 };
      }
      if (sql.includes('FROM users u')) {
        return {
          rows: [
            {
              id: 'existing-user-id',
              tenant_id: sourceData.users[0].tenant_id,
              email: sourceData.users[0].email,
            },
          ],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    },
  } as unknown as QueryExecutor;

  await assert.rejects(
    () => checkPreImportConflicts(mockExecutor, sourceData),
    (err: Error) =>
      err.message.includes('Destination table "tenants" already contains 1 conflicting primary key') &&
      err.message.includes('Destination table "users" has unique (tenant_id, email) conflict(s)')
  );
});

test('validateSourceToDestinationParity validates all 17 tables, JSONB structure, transformed/generated task fields, and orphan FKs', () => {
  const { tenantId, sourceData, destinationData } = buildValid17TableFixture();

  assert.equal(deepJsonEqual('{"a":1,"b":[2,3]}', { b: [2, 3], a: 1 }), true);
  assert.equal(deepJsonEqual('{"a":1}', { a: 2 }), false);

  // Clean 17-table fixture passes with zero errors and zero source orphans
  assert.deepEqual(findSourceOrphanRecords(sourceData), []);
  const cleanErrors = validateSourceToDestinationParity({
    sourceData,
    destinationData,
    importedTenantIds: [tenantId],
  });
  assert.deepEqual(cleanErrors, []);

  // Mutate JSONB structure, task-generated field, missing row, and orphan FK -> all mismatches caught
  const mutatedDest: SourceDataMap = {
    ...destinationData,
    tenants: [
      {
        ...destinationData.tenants[0],
        notification_prefs_json: { a: 999, b: { c: true, d: false } },
      },
    ],
    tasks: [
      {
        ...destinationData.tasks[0],
        completed_at: null, // missing generated timestamp for COMPLETED task
      },
    ],
    audit_logs: [], // missing source row
  };

  const errors = validateSourceToDestinationParity({
    sourceData,
    destinationData: mutatedDest,
    importedTenantIds: [tenantId],
  });
  assert.ok(errors.some((e) => e.includes('tenants[') && e.includes('notification_prefs_json')));
  assert.ok(errors.some((e) => e.includes('tasks[') && e.includes('completed_at')));
  assert.ok(errors.some((e) => e.includes('audit_logs: missing 1 source primary key')));

  const orphanSource: SourceDataMap = {
    ...sourceData,
    leads: [{ ...sourceData.leads[0], company_id: '00000000-0000-4000-8000-000000000999' }],
  };
  const orphans = findSourceOrphanRecords(orphanSource);
  assert.ok(orphans.some((o) => o.includes('leads row id=') && o.includes('company_id')));
});

test('toTimestamptz rejects DST spring-forward nonexistent and fall-back ambiguous local times and enforces PG offset bounds', () => {
  // Spring forward gap in America/New_York (2026-03-08 02:00 jumps to 03:00)
  assert.throws(
    () =>
      toTimestamptz('2026-03-08T02:30:00', {
        table: 'activities',
        column: 'occurred_at',
        rowId: 'dst-gap',
        sourceTimezone: 'America/New_York',
      }),
    /Nonexistent local wall-clock timestamp.*DST spring-forward gap/
  );

  // Fall back overlap in America/New_York (2026-11-01 01:00-02:00 happens twice)
  assert.throws(
    () =>
      toTimestamptz('2026-11-01T01:30:00', {
        table: 'activities',
        column: 'occurred_at',
        rowId: 'dst-overlap',
        sourceTimezone: 'America/New_York',
      }),
    /Ambiguous local wall-clock timestamp.*DST fall-back overlap/
  );

  // Unambiguous America/New_York summer & winter local times convert cleanly
  assert.equal(
    toTimestamptz('2026-06-15T12:00:00', { sourceTimezone: 'America/New_York' }),
    '2026-06-15T16:00:00Z'
  );
  assert.equal(
    toTimestamptz('2026-01-15T12:00:00', { sourceTimezone: 'America/New_York' }),
    '2026-01-15T17:00:00Z'
  );

  // PostgreSQL TIMESTAMPTZ offset bounds (-15:59..+15:59, no -00:00)
  assert.equal(toTimestamptz('2026-12-02T12:00:00+15:59'), '2026-12-02T12:00:00+15:59');
  assert.equal(toTimestamptz('2026-12-02T12:00:00-15:59'), '2026-12-02T12:00:00-15:59');
  assert.throws(
    () => toTimestamptz('2026-12-02T12:00:00+16:00', { table: 'leads', column: 'created_at' }),
    /Invalid ISO timestamp offset/
  );
  assert.throws(
    () =>
      toTimestamptz('2026-12-02T12:00:00', {
        table: 'leads',
        column: 'created_at',
        sourceTimezone: '+16:00',
      }),
    /Invalid SQLITE_SOURCE_TIMEZONE offset/
  );
  assert.throws(
    () =>
      toTimestamptz('2026-12-02T12:00:00', {
        table: 'leads',
        column: 'created_at',
        sourceTimezone: '-00:00',
      }),
    /Invalid SQLITE_SOURCE_TIMEZONE offset/
  );
});

test('strict booleans, legacy task statuses, empty-string FKs, and nullable numeric fields reject invalid values', () => {
  for (const [val, expected] of [
    [true, true],
    [false, false],
    [1, true],
    [0, false],
    ['1', true],
    ['0', false],
    [1n, true],
    [0n, false],
  ] as const) {
    assert.equal(toBool(val), expected);
  }

  for (const invalidBool of ['true', 'false', 'yes', 2, -1, '', '   ', null, undefined]) {
    assert.throws(
      () => toBool(invalidBool, { table: 'users', column: 'is_active', rowId: 'u1' }),
      /Invalid boolean value.*users\.is_active/
    );
  }

  assert.equal(mapLegacyTaskStatus('Pending'), 'PENDING');
  assert.equal(mapLegacyTaskStatus('In Progress'), 'IN_PROGRESS');
  assert.equal(mapLegacyTaskStatus('in_progress'), 'IN_PROGRESS');
  assert.equal(mapLegacyTaskStatus('Completed'), 'COMPLETED');
  for (const invalidStatus of ['Archived', '', '  ', null, undefined, 42]) {
    assert.throws(
      () => mapLegacyTaskStatus(invalidStatus, { table: 'tasks', column: 'status', rowId: 't1' }),
      /legacy task status.*tasks\.status/
    );
  }

  // Empty strings in nullable/required UUID FKs & nullable numeric fields
  const { sourceData } = buildValid17TableFixture();
  assert.deepEqual(validateSourceFieldFormats(sourceData), []);

  const badSource: SourceDataMap = {
    ...sourceData,
    users: [{ ...sourceData.users[0], role_id: '', is_active: 'true' }],
    leads: [{ ...sourceData.leads[0], assigned_to: '', deal_value: '' }],
    tasks: [{ ...sourceData.tasks[0], lead_id: '', status: 'BOGUS' }],
  };

  const orphans = findSourceOrphanRecords(badSource);
  assert.ok(orphans.some((o) => o.includes('users row id=') && o.includes('role_id')));
  assert.ok(orphans.some((o) => o.includes('leads row id=') && o.includes('assigned_to')));
  assert.ok(orphans.some((o) => o.includes('tasks row id=') && o.includes('lead_id')));

  const fieldIssues = validateSourceFieldFormats(badSource);
  assert.ok(fieldIssues.some((e) => e.includes('users.is_active')));
  assert.ok(fieldIssues.some((e) => e.includes('deal_value') && e.includes('empty string')));
  assert.ok(fieldIssues.some((e) => e.includes('tasks.status')));
});

test('deepJsonEqual preserves JSON literal null and parity checks microsecond ISO timestamps', () => {
  assert.equal(deepJsonEqual(null, 'null'), true);
  assert.equal(deepJsonEqual('null', null), true);
  assert.equal(deepJsonEqual(null, '{}'), false);
  assert.equal(deepJsonEqual('null', {}), false);
  assert.equal(deepJsonEqual('', {}), true);
  assert.equal(deepJsonEqual(undefined, 'null'), false);

  const { tenantId, sourceData, destinationData } = buildValid17TableFixture();
  const microSrc: SourceDataMap = {
    ...sourceData,
    audit_logs: [{ ...sourceData.audit_logs[0], created_at: '2026-12-02 07:25:43.123456' }],
  };
  const microMatchDest: SourceDataMap = {
    ...destinationData,
    audit_logs: [{ ...destinationData.audit_logs[0], created_at: '2026-12-02T07:25:43.123456Z' }],
  };
  const microMismatchDest: SourceDataMap = {
    ...destinationData,
    audit_logs: [{ ...destinationData.audit_logs[0], created_at: '2026-12-02T07:25:43.123457Z' }],
  };

  assert.deepEqual(
    validateSourceToDestinationParity({
      sourceData: microSrc,
      destinationData: microMatchDest,
      importedTenantIds: [tenantId],
    }),
    []
  );
  const microErrors = validateSourceToDestinationParity({
    sourceData: microSrc,
    destinationData: microMismatchDest,
    importedTenantIds: [tenantId],
  });
  assert.ok(microErrors.some((e) => e.includes('audit_logs[') && e.includes('created_at')));
});

test('backfillTaskAssignmentsForImportedTasks creates historical assignments idempotently and validates parity + FKs', async () => {
  const { tenantId, sourceData } = buildValid17TableFixture();
  const executed: Array<{ sql: string; params: unknown[] }> = [];
  const assignments: Array<Record<string, any>> = [];
  const tasksRows = [
    {
      id: sourceData.tasks[0].id,
      tenant_id: tenantId,
      assigned_to: sourceData.tasks[0].assigned_to,
      created_by: sourceData.tasks[0].assigned_to,
      created_at: new Date('2026-12-02T07:25:43.000Z'),
    },
    {
      // Unrelated tenant task must not be modified by scoped backfill
      id: '88888888-8888-4888-8888-999999999999',
      tenant_id: '99999999-9999-4999-8999-999999999999',
      assigned_to: '22222222-2222-4222-8222-222222222299',
      created_by: '22222222-2222-4222-8222-222222222299',
      created_at: new Date('2026-12-02T07:25:43.000Z'),
    },
  ];

  const simExecutor = {
    async query(sql: string, params: unknown[] = []) {
      executed.push({ sql, params });
      if (sql === BACKFILL_TASK_ASSIGNMENTS_SQL) {
        const scoped = new Set(params[0] as string[]);
        let inserted = 0;
        for (const t of tasksRows) {
          if (!scoped.has(t.tenant_id)) continue;
          if (assignments.some((a) => a.task_id === t.id)) continue;
          assignments.push({
            id: `70000000-0000-4000-8000-${String(inserted + 1).padStart(12, '0')}`,
            tenant_id: t.tenant_id,
            task_id: t.id,
            assigned_to: t.assigned_to,
            assigned_by: t.created_by ?? t.assigned_to,
            assigned_at: t.created_at,
            unassigned_at: null,
          });
          inserted += 1;
        }
        return { rowCount: inserted, rows: [] };
      }
      return { rowCount: 0, rows: [] };
    },
  } as unknown as QueryExecutor;

  const firstCount = await backfillTaskAssignmentsForImportedTasks(simExecutor, [tenantId]);
  assert.equal(firstCount, 1);
  assert.equal(assignments.length, 1);
  assert.equal(assignments[0].task_id, sourceData.tasks[0].id);
  assert.equal(assignments[0].assigned_to, sourceData.tasks[0].assigned_to);

  // Re-running preserves existing assignment history without creating duplicates
  const secondCount = await backfillTaskAssignmentsForImportedTasks(simExecutor, [tenantId]);
  assert.equal(secondCount, 0);
  assert.equal(assignments.length, 1);

  assert.deepEqual(
    validateTaskAssignmentsParity({
      sourceTasks: sourceData.tasks,
      destinationTaskAssignments: assignments,
    }),
    []
  );

  // Missing assignment row fails validation
  const missingErrs = validateTaskAssignmentsParity({
    sourceTasks: sourceData.tasks,
    destinationTaskAssignments: [],
  });
  assert.ok(missingErrs.some((e) => e.includes('missing initial assignment history row')));

  // Verify checkPostgresOrphanRecords inspects task_assignments FKs
  const queriedTables: string[] = [];
  const orphanCheckExec = {
    async query(sql: string) {
      const m = /FROM\s+"?([a-z_]+)"?/i.exec(sql);
      if (m) queriedTables.push(m[1]);
      return { rowCount: 0, rows: [] };
    },
  } as unknown as QueryExecutor;
  await checkPostgresOrphanRecords(orphanCheckExec, [tenantId]);
  assert.ok(queriedTables.includes('task_assignments'));
});

test('cleanupIntegrationTestRecords deletes synthetic test rows in strict ON DELETE RESTRICT FK order and is idempotent', async () => {
  const deletedOrder: string[] = [];
  const mockPool = {
    async query(sql: string) {
      assert.match(sql, /tenant_id\s*=\s*\$1/i);
      if (sql.includes('SELECT id FROM companies')) {
        return { rows: [{ id: 'comp-1' }], rowCount: 1 };
      }
      if (sql.includes('SELECT id FROM leads')) {
        return { rows: [{ id: 'lead-1' }], rowCount: 1 };
      }
      if (sql.includes('SELECT id FROM tasks')) {
        return { rows: [{ id: 'task-1' }], rowCount: 1 };
      }
      if (sql.includes('FROM proof_submissions') && sql.startsWith('SELECT')) {
        return {
          rows: [
            { id: 'sub-2', attempt_number: 2, previous_submission_id: 'sub-1' },
            { id: 'sub-1', attempt_number: 1, previous_submission_id: null },
          ],
          rowCount: 2,
        };
      }
      if (sql.includes('SELECT id FROM office_schedules')) {
        return { rows: [{ id: 'sched-1' }], rowCount: 1 };
      }
      if (sql.includes('SELECT id FROM attendance_records')) {
        return { rows: [{ id: 'att-1' }], rowCount: 1 };
      }
      const delMatch = /DELETE FROM\s+([a-z_]+)/i.exec(sql);
      if (delMatch) deletedOrder.push(delMatch[1]);
      return { rows: [], rowCount: 0 };
    },
  } as unknown as QueryExecutor;

  const target = {
    tenantId: '11111111-1111-4111-8111-111111111111',
    userIds: ['user-1', 'user-2'],
    leadIds: ['lead-1'],
    companyNames: ['PG Integration Co test'],
    taskIds: ['task-1'],
    scheduleIds: ['sched-1'],
  };

  await cleanupIntegrationTestRecords(mockPool, target);

  assert.ok(deletedOrder.indexOf('proof_submissions') < deletedOrder.indexOf('tasks'));
  assert.ok(deletedOrder.indexOf('task_assignments') < deletedOrder.indexOf('tasks'));
  assert.ok(deletedOrder.indexOf('activities') < deletedOrder.indexOf('leads'));
  assert.ok(deletedOrder.indexOf('followups') < deletedOrder.indexOf('leads'));
  assert.ok(deletedOrder.indexOf('lead_services') < deletedOrder.indexOf('leads'));
  assert.ok(deletedOrder.indexOf('import_archives') < deletedOrder.indexOf('leads'));
  assert.ok(deletedOrder.indexOf('leads') < deletedOrder.indexOf('companies'));
  assert.ok(deletedOrder.indexOf('attendance_corrections') < deletedOrder.indexOf('attendance_records'));
  assert.ok(deletedOrder.indexOf('attendance_records') < deletedOrder.indexOf('office_schedules'));
  assert.ok(deletedOrder.indexOf('office_schedule_days') < deletedOrder.indexOf('office_schedules'));
  assert.ok(deletedOrder.indexOf('office_schedules') < deletedOrder.indexOf('users'));
  assert.ok(deletedOrder.indexOf('companies') < deletedOrder.indexOf('users'));

  // Repeatable without error when called a second time
  deletedOrder.length = 0;
  await cleanupIntegrationTestRecords(mockPool, target);
  assert.equal(deletedOrder[deletedOrder.length - 1], 'users');
});

test('cleanupIntegrationTestRecords deletes multi-attempt linked proof_submissions leaf-first without violating ON DELETE RESTRICT', async () => {
  const tenantId = '11111111-1111-4111-8111-111111111111';
  const taskId = '88888888-8888-4888-8888-888888888801';
  const userId = '22222222-2222-4222-8222-222222222201';

  // Store oldest attempt first (matching PostgreSQL heap order)
  const proofSubmissions = [
    {
      id: 'sub-attempt-1',
      tenant_id: tenantId,
      task_id: taskId,
      attempt_number: 1,
      previous_submission_id: null as string | null,
      submitted_by: userId,
      reviewed_by: userId,
    },
    {
      id: 'sub-attempt-2',
      tenant_id: tenantId,
      task_id: taskId,
      attempt_number: 2,
      previous_submission_id: 'sub-attempt-1',
      submitted_by: userId,
      reviewed_by: userId,
    },
    {
      id: 'sub-attempt-3',
      tenant_id: tenantId,
      task_id: taskId,
      attempt_number: 3,
      previous_submission_id: 'sub-attempt-2',
      submitted_by: userId,
      reviewed_by: null as string | null,
    },
  ];
  const deletedSubmissionOrder: string[] = [];

  const fkEnforcingExecutor = {
    async query(sql: string, params: unknown[] = []) {
      if (sql.includes('SELECT id FROM tasks')) {
        return { rows: [{ id: taskId }], rowCount: 1 };
      }
      if (sql.includes('FROM proof_submissions') && sql.startsWith('SELECT')) {
        const [qTenant] = params as [string];
        // Return in ascending order intentionally to confirm leaf-first sort does not rely on SQL order alone
        const matched = proofSubmissions.filter((s) => s.tenant_id === qTenant);
        return { rows: matched.map((s) => ({ ...s })), rowCount: matched.length };
      }
      if (sql.startsWith('DELETE FROM proof_submissions')) {
        const [qTenant, subId] = params as [string, string];
        const targetIdx = proofSubmissions.findIndex((s) => s.tenant_id === qTenant && s.id === subId);
        if (targetIdx !== -1) {
          const targetRow = proofSubmissions[targetIdx];
          // Enforce PostgreSQL ON DELETE RESTRICT: fail immediately if any remaining row references targetRow.id
          const dependent = proofSubmissions.find((s) => s.previous_submission_id === targetRow.id);
          if (dependent) {
            throw new Error(
              `FK violation proof_submissions_previous_submission_id_fkey: cannot delete ${targetRow.id} while ${dependent.id} references it`
            );
          }
          proofSubmissions.splice(targetIdx, 1);
          deletedSubmissionOrder.push(targetRow.id);
          return { rowCount: 1, rows: [] };
        }
        return { rowCount: 0, rows: [] };
      }
      return { rowCount: 0, rows: [] };
    },
  } as unknown as QueryExecutor;

  await cleanupIntegrationTestRecords(fkEnforcingExecutor, {
    tenantId,
    userIds: [userId],
    taskIds: [taskId],
  });

  assert.deepEqual(deletedSubmissionOrder, ['sub-attempt-3', 'sub-attempt-2', 'sub-attempt-1']);
  assert.equal(proofSubmissions.length, 0);

  // Repeat call succeeds cleanly when 0 submissions remain
  await cleanupIntegrationTestRecords(fkEnforcingExecutor, {
    tenantId,
    userIds: [userId],
    taskIds: [taskId],
  });
});

test('cleanupIntegrationTestRecords strictly isolates target tenant across all SELECT and DELETE queries', async () => {
  const tenantA = '11111111-1111-4111-8111-111111111111';
  const tenantB = '22222222-2222-4222-8222-222222222222';

  const db = {
    users: [
      { id: 'u-a', tenant_id: tenantA },
      { id: 'u-b', tenant_id: tenantB },
    ],
    companies: [
      { id: 'c-a', tenant_id: tenantA, name: 'Shared Co Name' },
      { id: 'c-b', tenant_id: tenantB, name: 'Shared Co Name' },
    ],
    leads: [
      { id: 'l-a', tenant_id: tenantA, company_id: 'c-a', assigned_to: 'u-a', created_by: 'u-a' },
      { id: 'l-b', tenant_id: tenantB, company_id: 'c-b', assigned_to: 'u-b', created_by: 'u-b' },
    ],
    lead_services: [
      { id: 'ls-a', tenant_id: tenantA, lead_id: 'l-a' },
      { id: 'ls-b', tenant_id: tenantB, lead_id: 'l-b' },
    ],
    activities: [
      { id: 'act-a', tenant_id: tenantA, lead_id: 'l-a', company_id: 'c-a', employee_id: 'u-a' },
      { id: 'act-b', tenant_id: tenantB, lead_id: 'l-b', company_id: 'c-b', employee_id: 'u-b' },
    ],
    followups: [
      { id: 'fol-a', tenant_id: tenantA, lead_id: 'l-a', company_id: 'c-a', assigned_to: 'u-a' },
      { id: 'fol-b', tenant_id: tenantB, lead_id: 'l-b', company_id: 'c-b', assigned_to: 'u-b' },
    ],
    import_archives: [
      { id: 'ia-a', tenant_id: tenantA, imported_lead_id: 'l-a' },
      { id: 'ia-b', tenant_id: tenantB, imported_lead_id: 'l-b' },
    ],
    tasks: [
      { id: 't-a', tenant_id: tenantA, lead_id: 'l-a', assigned_to: 'u-a', created_by: 'u-a' },
      { id: 't-b', tenant_id: tenantB, lead_id: 'l-b', assigned_to: 'u-b', created_by: 'u-b' },
    ],
    task_assignments: [
      { id: 'ta-a', tenant_id: tenantA, task_id: 't-a', assigned_to: 'u-a', assigned_by: 'u-a' },
      { id: 'ta-b', tenant_id: tenantB, task_id: 't-b', assigned_to: 'u-b', assigned_by: 'u-b' },
    ],
    proof_submissions: [
      { id: 'ps-a1', tenant_id: tenantA, task_id: 't-a', attempt_number: 1, previous_submission_id: null, submitted_by: 'u-a', reviewed_by: 'u-a' },
      { id: 'ps-a2', tenant_id: tenantA, task_id: 't-a', attempt_number: 2, previous_submission_id: 'ps-a1', submitted_by: 'u-a', reviewed_by: 'u-a' },
      { id: 'ps-b1', tenant_id: tenantB, task_id: 't-b', attempt_number: 1, previous_submission_id: null, submitted_by: 'u-b', reviewed_by: 'u-b' },
      { id: 'ps-b2', tenant_id: tenantB, task_id: 't-b', attempt_number: 2, previous_submission_id: 'ps-b1', submitted_by: 'u-b', reviewed_by: 'u-b' },
    ],
    office_schedules: [
      { id: 'os-a', tenant_id: tenantA, created_by: 'u-a' },
      { id: 'os-b', tenant_id: tenantB, created_by: 'u-b' },
    ],
    office_schedule_days: [
      { id: 'osd-a', tenant_id: tenantA, schedule_id: 'os-a' },
      { id: 'osd-b', tenant_id: tenantB, schedule_id: 'os-b' },
    ],
    attendance_records: [
      { id: 'att-a', tenant_id: tenantA, user_id: 'u-a', schedule_id: 'os-a' },
      { id: 'att-b', tenant_id: tenantB, user_id: 'u-b', schedule_id: 'os-b' },
    ],
    attendance_corrections: [
      { id: 'ac-a', tenant_id: tenantA, attendance_id: 'att-a', corrected_by: 'u-a' },
      { id: 'ac-b', tenant_id: tenantB, attendance_id: 'att-b', corrected_by: 'u-b' },
    ],
    notifications: [
      { id: 'n-a', tenant_id: tenantA, user_id: 'u-a', lead_id: 'l-a', task_id: 't-a' },
      { id: 'n-b', tenant_id: tenantB, user_id: 'u-b', lead_id: 'l-b', task_id: 't-b' },
    ],
    audit_logs: [
      { id: 'al-a', tenant_id: tenantA, actor_id: 'u-a' },
      { id: 'al-b', tenant_id: tenantB, actor_id: 'u-b' },
    ],
  };

  const seenQueries: string[] = [];
  const multiTenantExec = {
    async query(sql: string, params: unknown[] = []) {
      seenQueries.push(sql);
      // Every single discovery SELECT and DELETE must carry tenant_id = $1 scoped to tenantA
      assert.match(sql, /\btenant_id\s*=\s*\$1\b/i);
      assert.equal(params[0], tenantA);

      if (sql.includes('SELECT id FROM companies')) {
        const [, ids, names, leadIds] = params as [string, string[], string[], string[]];
        const leadCompanies = db.leads
          .filter((l) => l.tenant_id === params[0] && leadIds.includes(l.id))
          .map((l) => l.company_id);
        return {
          rows: db.companies.filter(
            (c) =>
              c.tenant_id === params[0] &&
              (ids.includes(c.id) || names.includes(c.name.toLowerCase()) || leadCompanies.includes(c.id))
          ),
          rowCount: null,
        };
      }
      if (sql.includes('SELECT id FROM leads')) {
        const [, ids, compIds, uIds] = params as [string, string[], string[], string[]];
        return {
          rows: db.leads.filter(
            (l) =>
              l.tenant_id === params[0] &&
              (ids.includes(l.id) || compIds.includes(l.company_id) || uIds.includes(l.assigned_to) || uIds.includes(l.created_by))
          ),
          rowCount: null,
        };
      }
      if (sql.includes('SELECT id FROM tasks')) {
        const [, ids, lIds, uIds] = params as [string, string[], string[], string[]];
        return {
          rows: db.tasks.filter(
            (t) =>
              t.tenant_id === params[0] &&
              (ids.includes(t.id) || lIds.includes(t.lead_id) || uIds.includes(t.assigned_to) || uIds.includes(t.created_by))
          ),
          rowCount: null,
        };
      }
      if (sql.includes('FROM proof_submissions') && sql.startsWith('SELECT')) {
        const [, tIds, uIds] = params as [string, string[], string[]];
        return {
          rows: db.proof_submissions.filter(
            (s) =>
              s.tenant_id === params[0] &&
              (tIds.includes(s.task_id) || uIds.includes(s.submitted_by) || uIds.includes(s.reviewed_by))
          ),
          rowCount: null,
        };
      }
      if (sql.includes('SELECT id FROM office_schedules')) {
        const [, sIds, uIds] = params as [string, string[], string[]];
        return {
          rows: db.office_schedules.filter(
            (s) => s.tenant_id === params[0] && (sIds.includes(s.id) || uIds.includes(s.created_by))
          ),
          rowCount: null,
        };
      }
      if (sql.includes('SELECT id FROM attendance_records')) {
        const [, uIds, sIds] = params as [string, string[], string[]];
        return {
          rows: db.attendance_records.filter(
            (a) => a.tenant_id === params[0] && (uIds.includes(a.user_id) || sIds.includes(a.schedule_id))
          ),
          rowCount: null,
        };
      }

      const delMatch = /DELETE FROM\s+([a-z_]+)/i.exec(sql);
      if (delMatch) {
        const tbl = delMatch[1] as keyof typeof db;
        const rows = db[tbl] as Array<Record<string, any>>;
        const qTenant = params[0] as string;
        if (tbl === 'proof_submissions') {
          const subId = params[1] as string;
          const idx = rows.findIndex((r) => r.tenant_id === qTenant && r.id === subId);
          if (idx !== -1) {
            const dep = rows.find((r) => r.previous_submission_id === rows[idx].id);
            assert.equal(dep, undefined, `Attempted to delete parent submission before child`);
            rows.splice(idx, 1);
          }
          return { rowCount: idx !== -1 ? 1 : 0, rows: [] };
        }
        const idSets = params.slice(1).filter((p): p is string[] => Array.isArray(p));
        const allIds = new Set(idSets.flat());
        for (let i = rows.length - 1; i >= 0; i--) {
          const r = rows[i];
          if (r.tenant_id !== qTenant) continue;
          const matchesAny = Object.values(r).some((v) => typeof v === 'string' && allIds.has(v));
          if (matchesAny) rows.splice(i, 1);
        }
      }
      return { rowCount: 0, rows: [] };
    },
  } as unknown as QueryExecutor;

  // Deliberately include tenantB IDs & shared company name in target to test tenant isolation
  await cleanupIntegrationTestRecords(multiTenantExec, {
    tenantId: tenantA,
    userIds: ['u-a', 'u-b'],
    leadIds: ['l-a', 'l-b'],
    companyIds: ['c-a', 'c-b'],
    companyNames: ['Shared Co Name'],
    taskIds: ['t-a', 't-b'],
    scheduleIds: ['os-a', 'os-b'],
  });

  assert.ok(seenQueries.length >= 20);
  // All tenantA records cleaned up; ALL tenantB records remain untouched
  for (const [table, rows] of Object.entries(db)) {
    const remainingA = rows.filter((r) => r.tenant_id === tenantA);
    const remainingB = rows.filter((r) => r.tenant_id === tenantB);
    assert.equal(remainingA.length, 0, `Expected 0 remaining rows for tenantA in ${table}`);
    assert.ok(remainingB.length >= 1, `Expected tenantB rows untouched in ${table}`);
  }
});
