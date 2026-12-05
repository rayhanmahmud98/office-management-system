import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { QueryExecutor } from './db.ts';
import {
  ensureProoflyPermissions,
  PROOFLY_PERMISSION_MATRIX,
  PROOFLY_PERMISSION_SQL,
  snapshotTenantProoflyPermissions,
  validateImportedProoflyPermissions,
  validateTenantProoflyPermissions,
} from './prooflyPermissions.ts';
import { assertSafeTestDatabaseUrl } from './testDbGuard.ts';

interface SimRole {
  id: string;
  tenant_id: string;
  name: string;
}

interface SimPermission {
  id: string;
  tenant_id: string;
  role_id: string;
  permission_key: string;
  allowed: boolean;
}

function createInMemoryExecutor() {
  const roles: SimRole[] = [];
  const permissions: SimPermission[] = [];
  const executedCalls: Array<{ sql: string; params: unknown[] }> = [];

  const executor = {
    async query(sql: string, params: unknown[] = []) {
      executedCalls.push({ sql, params });
      assert.match(sql, /ON CONFLICT\s*\(role_id,\s*permission_key\)\s*DO NOTHING/i);

      const [roleNames, permKeys, alloweds, tenantIds] = params as [
        string[],
        string[],
        boolean[],
        string[] | undefined,
      ];
      assert.equal(roleNames.length, PROOFLY_PERMISSION_MATRIX.length);
      assert.equal(permKeys.length, PROOFLY_PERMISSION_MATRIX.length);
      assert.equal(alloweds.length, PROOFLY_PERMISSION_MATRIX.length);

      const tenantFilter = tenantIds ? new Set(tenantIds) : null;
      if (tenantFilter) {
        assert.match(sql, /WHERE r\.tenant_id = ANY\(\$4::uuid\[\]\)/i);
      }

      let inserted = 0;
      for (const role of roles) {
        if (tenantFilter && !tenantFilter.has(role.tenant_id)) continue;
        for (let i = 0; i < roleNames.length; i++) {
          if (role.name !== roleNames[i]) continue;
          const exists = permissions.some(
            (p) => p.role_id === role.id && p.permission_key === permKeys[i]
          );
          if (!exists) {
            permissions.push({
              id: crypto.randomUUID(),
              tenant_id: role.tenant_id,
              role_id: role.id,
              permission_key: permKeys[i],
              allowed: alloweds[i],
            });
            inserted += 1;
          }
        }
      }
      return { rowCount: inserted, rows: [] };
    },
  } as unknown as QueryExecutor;

  return { roles, permissions, executedCalls, executor };
}

test('PROOFLY_PERMISSION_MATRIX matches 002_proofly_schema.sql permission matrix 1:1', () => {
  const migrationSql = fs.readFileSync(
    path.resolve(process.cwd(), 'server/migrations/002_proofly_schema.sql'),
    'utf8'
  );

  const tupleRegex = /\('(ADMIN|MANAGER|EMPLOYEE)',\s*'([^']+)',\s*(TRUE|FALSE)\)/g;
  const sqlEntries: Array<{ roleName: string; permissionKey: string; allowed: boolean }> = [];
  let match: RegExpExecArray | null;
  while ((match = tupleRegex.exec(migrationSql)) !== null) {
    sqlEntries.push({
      roleName: match[1],
      permissionKey: match[2],
      allowed: match[3] === 'TRUE',
    });
  }

  assert.equal(sqlEntries.length, 54);
  assert.equal(PROOFLY_PERMISSION_MATRIX.length, 54);
  assert.deepEqual(
    PROOFLY_PERMISSION_MATRIX.map((r) => ({ ...r })),
    sqlEntries
  );

  const byRole = (role: string) => PROOFLY_PERMISSION_MATRIX.filter((r) => r.roleName === role);
  assert.equal(byRole('ADMIN').length, 18);
  assert.equal(byRole('ADMIN').filter((r) => r.allowed).length, 18);

  assert.equal(byRole('MANAGER').length, 18);
  assert.equal(byRole('MANAGER').filter((r) => r.allowed).length, 15);
  assert.equal(byRole('MANAGER').filter((r) => !r.allowed).length, 3);

  assert.equal(byRole('EMPLOYEE').length, 18);
  assert.equal(byRole('EMPLOYEE').filter((r) => r.allowed).length, 8);
  assert.equal(byRole('EMPLOYEE').filter((r) => !r.allowed).length, 10);
});

test('ensureProoflyPermissions handles fresh DB empty-roles state, post-import backfill, idempotency, and override preservation', async () => {
  const sim = createInMemoryExecutor();
  const tenantId = '11111111-1111-4111-8111-111111111111';

  // 1. Fresh DB before roles are imported -> 0 permissions inserted
  const initialCount = await ensureProoflyPermissions(sim.executor);
  assert.equal(initialCount, 0);
  assert.equal(sim.permissions.length, 0);

  // 2. Simulate legacy SQLite roles + 15 CRM permissions + 1 custom override imported afterward
  const adminRoleId = crypto.randomUUID();
  const managerRoleId = crypto.randomUUID();
  const employeeRoleId = crypto.randomUUID();
  sim.roles.push(
    { id: adminRoleId, tenant_id: tenantId, name: 'ADMIN' },
    { id: managerRoleId, tenant_id: tenantId, name: 'MANAGER' },
    { id: employeeRoleId, tenant_id: tenantId, name: 'EMPLOYEE' }
  );

  const crmKeys = ['leads.view_all', 'leads.assign', 'team.manage', 'settings.manage', 'audit.view'];
  for (const r of sim.roles) {
    for (const k of crmKeys) {
      sim.permissions.push({
        id: crypto.randomUUID(),
        tenant_id: tenantId,
        role_id: r.id,
        permission_key: k,
        allowed: r.name === 'ADMIN' || (r.name === 'EMPLOYEE' && k === 'leads.view_all'), // custom CRM override for EMPLOYEE
      });
    }
  }
  // Custom Proofly permission override pre-existing before backfill
  sim.permissions.push({
    id: crypto.randomUUID(),
    tenant_id: tenantId,
    role_id: managerRoleId,
    permission_key: 'proofly.schedule.manage',
    allowed: true, // overridden from default FALSE
  });

  // 3. Post-import backfill inserts missing 53 Proofly permissions without overwriting existing ones
  const backfilled = await ensureProoflyPermissions(sim.executor);
  assert.equal(backfilled, 53);
  assert.equal(sim.permissions.length, 69); // 15 CRM + 54 Proofly

  for (const roleId of [adminRoleId, managerRoleId, employeeRoleId]) {
    const roleProofly = sim.permissions.filter(
      (p) => p.role_id === roleId && p.permission_key.startsWith('proofly.')
    );
    const roleCrm = sim.permissions.filter(
      (p) => p.role_id === roleId && !p.permission_key.startsWith('proofly.')
    );
    assert.equal(roleProofly.length, 18);
    assert.equal(roleCrm.length, 5);
  }

  // Verify overrides were preserved
  assert.equal(
    sim.permissions.find((p) => p.role_id === employeeRoleId && p.permission_key === 'leads.view_all')
      ?.allowed,
    true
  );
  assert.equal(
    sim.permissions.find(
      (p) => p.role_id === managerRoleId && p.permission_key === 'proofly.schedule.manage'
    )?.allowed,
    true
  );

  // 4. Idempotency: re-running inserts 0 rows and preserves total counts & overrides
  const secondPass = await ensureProoflyPermissions(sim.executor);
  assert.equal(secondPass, 0);
  assert.equal(sim.permissions.length, 69);
  assert.match(PROOFLY_PERMISSION_SQL, /ON CONFLICT \(role_id, permission_key\) DO NOTHING/);
});

test('ensureProoflyPermissions with tenantIds restricts backfill strictly to imported tenants without touching unrelated tenants', async () => {
  const sim = createInMemoryExecutor();
  const importedTenant = '11111111-1111-4111-8111-111111111111';
  const unrelatedTenant = '22222222-2222-4222-8222-222222222222';

  const impAdmin = crypto.randomUUID();
  const impMgr = crypto.randomUUID();
  const impEmp = crypto.randomUUID();
  const otherAdmin = crypto.randomUUID();

  sim.roles.push(
    { id: impAdmin, tenant_id: importedTenant, name: 'ADMIN' },
    { id: impMgr, tenant_id: importedTenant, name: 'MANAGER' },
    { id: impEmp, tenant_id: importedTenant, name: 'EMPLOYEE' },
    { id: otherAdmin, tenant_id: unrelatedTenant, name: 'ADMIN' }
  );

  // Pre-existing override in imported tenant
  sim.permissions.push({
    id: crypto.randomUUID(),
    tenant_id: importedTenant,
    role_id: impMgr,
    permission_key: 'proofly.schedule.manage',
    allowed: true,
  });

  // Empty tenantIds list inserts 0 without querying
  assert.equal(await ensureProoflyPermissions(sim.executor, []), 0);
  assert.equal(sim.executedCalls.length, 0);

  // Scoped backfill inserts 53 rows for importedTenant only; unrelatedTenant remains untouched
  const inserted = await ensureProoflyPermissions(sim.executor, [importedTenant]);
  assert.equal(inserted, 53);

  const importedPerms = sim.permissions.filter((p) => p.tenant_id === importedTenant);
  const unrelatedPerms = sim.permissions.filter((p) => p.tenant_id === unrelatedTenant);
  assert.equal(importedPerms.length, 54);
  assert.equal(unrelatedPerms.length, 0);
  assert.equal(
    importedPerms.find((p) => p.role_id === impMgr && p.permission_key === 'proofly.schedule.manage')
      ?.allowed,
    true
  );
});

test('database initialization and SQLite import script wire ensureProoflyPermissions in exact sequence', () => {
  const dbTs = fs.readFileSync(path.resolve(process.cwd(), 'server/db.ts'), 'utf8');
  const importTs = fs.readFileSync(
    path.resolve(process.cwd(), 'scripts/migrate-sqlite-to-postgres.ts'),
    'utf8'
  );

  const runMigIdx = dbTs.indexOf('await runMigrations();');
  const seedIdx = dbTs.indexOf('await seedInitialData();');
  const ensureDbIdx = dbTs.indexOf('await ensureProoflyPermissions(pool);');
  assert.ok(runMigIdx !== -1 && seedIdx !== -1 && ensureDbIdx !== -1);
  assert.ok(ensureDbIdx > runMigIdx && ensureDbIdx > seedIdx);

  const permsImportIdx = importTs.indexOf('sourceData.permissions');
  const snapshotIdx = importTs.indexOf('snapshotTenantProoflyPermissions(');
  const ensureImportIdx = importTs.indexOf('await ensureProoflyPermissions(client, importedTenantIds);');
  const usersImportIdx = importTs.indexOf('sourceData.users');
  const tasksImportIdx = importTs.indexOf('sourceData.tasks');
  const taskAssignBackfillIdx = importTs.indexOf('backfillTaskAssignmentsForImportedTasks(');
  const validateImportIdx = importTs.indexOf('validateImportedProoflyPermissions(');
  assert.ok(
    permsImportIdx !== -1 &&
      snapshotIdx !== -1 &&
      ensureImportIdx !== -1 &&
      usersImportIdx !== -1 &&
      tasksImportIdx !== -1 &&
      taskAssignBackfillIdx !== -1 &&
      validateImportIdx !== -1
  );
  assert.ok(snapshotIdx > permsImportIdx && snapshotIdx < ensureImportIdx);
  assert.ok(ensureImportIdx < usersImportIdx && validateImportIdx > usersImportIdx);
  assert.ok(taskAssignBackfillIdx > tasksImportIdx && taskAssignBackfillIdx < validateImportIdx);

  const intTestTs = fs.readFileSync(
    path.resolve(process.cwd(), 'server/proofly.integration.test.ts'),
    'utf8'
  );
  assert.equal(
    intTestTs.includes('process.env.TEST_DATABASE_URL || process.env.DATABASE_URL'),
    false
  );
  assert.ok(intTestTs.includes('assertSafeTestDatabaseUrl('));
});

test('validateTenantProoflyPermissions validates roles, all 18 keys, default values, unexpected keys, custom overrides, and tenant scoping', async () => {
  const tenantA = '11111111-1111-4111-8111-111111111111';
  const tenantB = '99999999-9999-4999-8999-999999999999';

  const rolesA = [
    { id: 'r-admin', name: 'ADMIN' },
    { id: 'r-mgr', name: 'MANAGER' },
    { id: 'r-emp', name: 'EMPLOYEE' },
  ];
  const roleIdByName = new Map(rolesA.map((r) => [r.name, r.id]));

  const buildValidPerms = () =>
    PROOFLY_PERMISSION_MATRIX.map((m) => ({
      roleId: roleIdByName.get(m.roleName)!,
      permissionKey: m.permissionKey,
      allowed: m.allowed,
    }));

  // 1. Valid canonical set passes
  validateTenantProoflyPermissions({
    tenantId: tenantA,
    roles: rolesA,
    permissions: buildValidPerms(),
  });

  // 2. Preserves pre-existing custom Proofly overrides without failing
  const overriddenPerms = buildValidPerms().map((p) =>
    p.roleId === 'r-mgr' && p.permissionKey === 'proofly.schedule.manage'
      ? { ...p, allowed: true }
      : p
  );
  const preExisting = new Map<string, boolean>([['r-mgr:proofly.schedule.manage', true]]);
  validateTenantProoflyPermissions({
    tenantId: tenantA,
    roles: rolesA,
    permissions: overriddenPerms,
    preExistingProoflyPermissions: preExisting,
  });

  // 3. Rejects mismatched allowed value when permission was newly inserted (not pre-existing)
  assert.throws(
    () =>
      validateTenantProoflyPermissions({
        tenantId: tenantA,
        roles: rolesA,
        permissions: overriddenPerms,
        preExistingProoflyPermissions: new Map(),
      }),
    /unexpected allowed=true/i
  );

  // 4. Rejects missing role
  assert.throws(
    () =>
      validateTenantProoflyPermissions({
        tenantId: tenantA,
        roles: rolesA.slice(0, 2),
        permissions: buildValidPerms(),
      }),
    /Missing required role\(s\).*EMPLOYEE/
  );

  // 5. Rejects missing Proofly key
  assert.throws(
    () =>
      validateTenantProoflyPermissions({
        tenantId: tenantA,
        roles: rolesA,
        permissions: buildValidPerms().filter(
          (p) => !(p.roleId === 'r-emp' && p.permissionKey === 'proofly.tasks.view_own')
        ),
      }),
    /missing 1 Proofly permission key\(s\): proofly\.tasks\.view_own/
  );

  // 6. Rejects unexpected Proofly key
  assert.throws(
    () =>
      validateTenantProoflyPermissions({
        tenantId: tenantA,
        roles: rolesA,
        permissions: [
          ...buildValidPerms(),
          { roleId: 'r-admin', permissionKey: 'proofly.unknown.perm', allowed: true },
        ],
      }),
    /Unexpected Proofly permission key "proofly\.unknown\.perm"/
  );

  // 7. Tenant-scoped DB validator ignores unrelated broken tenants
  const tenantRoles = [
    ...rolesA.map((r) => ({ id: r.id, tenant_id: tenantA, name: r.name })),
    { id: 'r-other', tenant_id: tenantB, name: 'BROKEN_ROLE' },
  ];
  const tenantPerms = [
    ...buildValidPerms().map((p) => ({
      role_id: p.roleId,
      tenant_id: tenantA,
      permission_key: p.permissionKey,
      allowed: p.allowed,
    })),
    {
      role_id: 'r-other',
      tenant_id: tenantB,
      permission_key: 'proofly.bogus',
      allowed: true,
    },
  ];
  const scopedExecutor = {
    async query(sql: string, params: unknown[] = []) {
      const targetTenant = String(params[0]);
      if (sql.includes('FROM roles')) {
        return {
          rows: tenantRoles.filter((r) => r.tenant_id === targetTenant),
          rowCount: null,
        };
      }
      return {
        rows: tenantPerms.filter((p) => p.tenant_id === targetTenant),
        rowCount: null,
      };
    },
  } as unknown as QueryExecutor;

  const snapA = await snapshotTenantProoflyPermissions(scopedExecutor, tenantA);
  assert.equal(snapA.size, 54);
  await validateImportedProoflyPermissions(scopedExecutor, tenantA, snapA);
});

test('assertSafeTestDatabaseUrl accepts dedicated _test/-test databases and rejects missing, non-test-suffixed, or production configs', () => {
  assert.equal(
    assertSafeTestDatabaseUrl(
      'postgres://postgres:pass@localhost:5432/leadflow_test',
      'postgres://postgres:pass@localhost:5432/leadflow_prod',
      'test'
    ),
    'postgres://postgres:pass@localhost:5432/leadflow_test'
  );
  assert.equal(
    assertSafeTestDatabaseUrl(
      'postgresql://postgres:pass@localhost:5432/leadflow-test',
      'postgres://postgres:pass@localhost:5432/leadflow_prod',
      'test'
    ),
    'postgresql://postgres:pass@localhost:5432/leadflow-test'
  );

  assert.throws(
    () => assertSafeTestDatabaseUrl('postgres://postgres:pass@localhost:5432/leadflow_test', undefined, 'production'),
    /NODE_ENV=production/
  );
  assert.throws(
    () =>
      assertSafeTestDatabaseUrl(
        'postgres://postgres:pass@localhost:5432/leadflow_dev',
        undefined,
        'test'
      ),
    /must end in "_test" or "-test"/
  );
  assert.throws(
    () =>
      assertSafeTestDatabaseUrl(
        'postgres://postgres:pass@localhost:5432/leadflow_test',
        'postgres://postgres:pass@localhost:5432/leadflow_test',
        'test'
      ),
    /must not match DATABASE_URL/
  );
  assert.throws(
    () => assertSafeTestDatabaseUrl('postgres://postgres:pass@localhost:5432/leadflow_prod'),
    /must end in "_test" or "-test"/
  );
  assert.throws(
    () => assertSafeTestDatabaseUrl('postgres://postgres:pass@localhost:5432/leadflow_prod_test'),
    /probable production database/
  );
  assert.throws(
    () => assertSafeTestDatabaseUrl('postgres://postgres:pass@prod.db.internal:5432/leadflow_test'),
    /probable production database/
  );
});
