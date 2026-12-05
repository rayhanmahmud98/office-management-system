import type { QueryExecutor } from './db.ts';
import type { UserRole } from '../src/shared/types.ts';

export interface ProoflyPermissionRule {
  roleName: UserRole;
  permissionKey: string;
  allowed: boolean;
}

/**
 * Exact canonical Proofly RBAC matrix matching server/migrations/002_proofly_schema.sql.
 * Used for idempotent permission seeding and post-SQLite-import backfill.
 */
export const PROOFLY_PERMISSION_MATRIX: readonly ProoflyPermissionRule[] = [
  // ADMIN (18 keys, all TRUE)
  { roleName: 'ADMIN', permissionKey: 'proofly.tasks.view_all', allowed: true },
  { roleName: 'ADMIN', permissionKey: 'proofly.tasks.view_own', allowed: true },
  { roleName: 'ADMIN', permissionKey: 'proofly.tasks.create', allowed: true },
  { roleName: 'ADMIN', permissionKey: 'proofly.tasks.manage', allowed: true },
  { roleName: 'ADMIN', permissionKey: 'proofly.tasks.progress_own', allowed: true },
  { roleName: 'ADMIN', permissionKey: 'proofly.proofs.submit_own', allowed: true },
  { roleName: 'ADMIN', permissionKey: 'proofly.proofs.view_all', allowed: true },
  { roleName: 'ADMIN', permissionKey: 'proofly.proofs.view_own', allowed: true },
  { roleName: 'ADMIN', permissionKey: 'proofly.proofs.review', allowed: true },
  { roleName: 'ADMIN', permissionKey: 'proofly.attendance.mark_own', allowed: true },
  { roleName: 'ADMIN', permissionKey: 'proofly.attendance.view_all', allowed: true },
  { roleName: 'ADMIN', permissionKey: 'proofly.attendance.view_own', allowed: true },
  { roleName: 'ADMIN', permissionKey: 'proofly.attendance.correct', allowed: true },
  { roleName: 'ADMIN', permissionKey: 'proofly.schedule.view', allowed: true },
  { roleName: 'ADMIN', permissionKey: 'proofly.schedule.manage', allowed: true },
  { roleName: 'ADMIN', permissionKey: 'proofly.reports.view_all', allowed: true },
  { roleName: 'ADMIN', permissionKey: 'proofly.reports.view_own', allowed: true },
  { roleName: 'ADMIN', permissionKey: 'proofly.settings.manage', allowed: true },

  // MANAGER (18 keys: 15 TRUE, 3 FALSE)
  { roleName: 'MANAGER', permissionKey: 'proofly.tasks.view_all', allowed: true },
  { roleName: 'MANAGER', permissionKey: 'proofly.tasks.view_own', allowed: true },
  { roleName: 'MANAGER', permissionKey: 'proofly.tasks.create', allowed: true },
  { roleName: 'MANAGER', permissionKey: 'proofly.tasks.manage', allowed: true },
  { roleName: 'MANAGER', permissionKey: 'proofly.tasks.progress_own', allowed: true },
  { roleName: 'MANAGER', permissionKey: 'proofly.proofs.submit_own', allowed: true },
  { roleName: 'MANAGER', permissionKey: 'proofly.proofs.view_all', allowed: true },
  { roleName: 'MANAGER', permissionKey: 'proofly.proofs.view_own', allowed: true },
  { roleName: 'MANAGER', permissionKey: 'proofly.proofs.review', allowed: true },
  { roleName: 'MANAGER', permissionKey: 'proofly.attendance.mark_own', allowed: true },
  { roleName: 'MANAGER', permissionKey: 'proofly.attendance.view_all', allowed: true },
  { roleName: 'MANAGER', permissionKey: 'proofly.attendance.view_own', allowed: true },
  { roleName: 'MANAGER', permissionKey: 'proofly.attendance.correct', allowed: false },
  { roleName: 'MANAGER', permissionKey: 'proofly.schedule.view', allowed: true },
  { roleName: 'MANAGER', permissionKey: 'proofly.schedule.manage', allowed: false },
  { roleName: 'MANAGER', permissionKey: 'proofly.reports.view_all', allowed: true },
  { roleName: 'MANAGER', permissionKey: 'proofly.reports.view_own', allowed: true },
  { roleName: 'MANAGER', permissionKey: 'proofly.settings.manage', allowed: false },

  // EMPLOYEE (18 keys: 8 TRUE, 10 FALSE)
  { roleName: 'EMPLOYEE', permissionKey: 'proofly.tasks.view_all', allowed: false },
  { roleName: 'EMPLOYEE', permissionKey: 'proofly.tasks.view_own', allowed: true },
  { roleName: 'EMPLOYEE', permissionKey: 'proofly.tasks.create', allowed: false },
  { roleName: 'EMPLOYEE', permissionKey: 'proofly.tasks.manage', allowed: false },
  { roleName: 'EMPLOYEE', permissionKey: 'proofly.tasks.progress_own', allowed: true },
  { roleName: 'EMPLOYEE', permissionKey: 'proofly.proofs.submit_own', allowed: true },
  { roleName: 'EMPLOYEE', permissionKey: 'proofly.proofs.view_all', allowed: false },
  { roleName: 'EMPLOYEE', permissionKey: 'proofly.proofs.view_own', allowed: true },
  { roleName: 'EMPLOYEE', permissionKey: 'proofly.proofs.review', allowed: false },
  { roleName: 'EMPLOYEE', permissionKey: 'proofly.attendance.mark_own', allowed: true },
  { roleName: 'EMPLOYEE', permissionKey: 'proofly.attendance.view_all', allowed: false },
  { roleName: 'EMPLOYEE', permissionKey: 'proofly.attendance.view_own', allowed: true },
  { roleName: 'EMPLOYEE', permissionKey: 'proofly.attendance.correct', allowed: false },
  { roleName: 'EMPLOYEE', permissionKey: 'proofly.schedule.view', allowed: true },
  { roleName: 'EMPLOYEE', permissionKey: 'proofly.schedule.manage', allowed: false },
  { roleName: 'EMPLOYEE', permissionKey: 'proofly.reports.view_all', allowed: false },
  { roleName: 'EMPLOYEE', permissionKey: 'proofly.reports.view_own', allowed: true },
  { roleName: 'EMPLOYEE', permissionKey: 'proofly.settings.manage', allowed: false },
];

export const PROOFLY_PERMISSION_SQL = `
WITH perm_matrix(role_name, perm_key, allowed) AS (
  SELECT * FROM UNNEST($1::text[], $2::text[], $3::boolean[])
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
ON CONFLICT (role_id, permission_key) DO NOTHING
`.trim();

export const PROOFLY_PERMISSION_SCOPED_SQL = `
WITH perm_matrix(role_name, perm_key, allowed) AS (
  SELECT * FROM UNNEST($1::text[], $2::text[], $3::boolean[])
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
WHERE r.tenant_id = ANY($4::uuid[])
ON CONFLICT (role_id, permission_key) DO NOTHING
`.trim();

/**
 * Idempotently inserts any missing Proofly permissions for existing ADMIN, MANAGER, and EMPLOYEE roles
 * without overwriting existing CRM or customized permissions.
 * When `tenantIds` is supplied, restricts insertion strictly to those tenant IDs.
 */
export async function ensureProoflyPermissions(
  executor: QueryExecutor,
  tenantIds?: readonly string[]
): Promise<number> {
  const roleNames = PROOFLY_PERMISSION_MATRIX.map((r) => r.roleName);
  const permKeys = PROOFLY_PERMISSION_MATRIX.map((r) => r.permissionKey);
  const alloweds = PROOFLY_PERMISSION_MATRIX.map((r) => r.allowed);

  if (tenantIds !== undefined) {
    const scopedIds = Array.from(new Set(tenantIds.map((id) => String(id))));
    if (scopedIds.length === 0) return 0;
    const result = await executor.query(PROOFLY_PERMISSION_SCOPED_SQL, [
      roleNames,
      permKeys,
      alloweds,
      scopedIds,
    ]);
    return result.rowCount ?? 0;
  }

  const result = await executor.query(PROOFLY_PERMISSION_SQL, [roleNames, permKeys, alloweds]);
  return result.rowCount ?? 0;
}

export const EXPECTED_PROOFLY_ROLES: readonly UserRole[] = ['ADMIN', 'MANAGER', 'EMPLOYEE'];

export function validateTenantProoflyPermissions(params: {
  tenantId: string;
  roles: Array<{ id: string; name: string }>;
  permissions: Array<{ roleId: string; permissionKey: string; allowed: boolean }>;
  preExistingProoflyPermissions?: Map<string, boolean>;
}): void {
  const { tenantId, roles, permissions } = params;
  const preExisting = params.preExistingProoflyPermissions ?? new Map<string, boolean>();

  const expectedByRole = new Map<UserRole, Map<string, boolean>>();
  for (const role of EXPECTED_PROOFLY_ROLES) {
    expectedByRole.set(role, new Map());
  }
  for (const rule of PROOFLY_PERMISSION_MATRIX) {
    expectedByRole.get(rule.roleName)!.set(rule.permissionKey, rule.allowed);
  }

  const expectedRoleSet = new Set<string>(EXPECTED_PROOFLY_ROLES);
  const roleByName = new Map<UserRole, { id: string; name: UserRole }>();

  for (const role of roles) {
    if (!expectedRoleSet.has(role.name)) {
      throw new Error(`Unexpected role "${role.name}" found for imported tenant ${tenantId}.`);
    }
    const roleName = role.name as UserRole;
    if (roleByName.has(roleName)) {
      throw new Error(`Duplicate role "${roleName}" found for imported tenant ${tenantId}.`);
    }
    roleByName.set(roleName, { id: role.id, name: roleName });
  }

  const missingRoles = EXPECTED_PROOFLY_ROLES.filter((r) => !roleByName.has(r));
  if (missingRoles.length > 0) {
    throw new Error(
      `Missing required role(s) for imported tenant ${tenantId}: ${missingRoles.join(', ')}.`
    );
  }

  for (const roleName of EXPECTED_PROOFLY_ROLES) {
    const role = roleByName.get(roleName)!;
    const expectedKeys = expectedByRole.get(roleName)!;
    const actualProofly = permissions.filter(
      (p) => p.roleId === role.id && p.permissionKey.startsWith('proofly.')
    );

    const actualMap = new Map<string, boolean>();
    for (const perm of actualProofly) {
      if (actualMap.has(perm.permissionKey)) {
        throw new Error(
          `Duplicate Proofly permission key "${perm.permissionKey}" for ${roleName} in tenant ${tenantId}.`
        );
      }
      if (!expectedKeys.has(perm.permissionKey)) {
        throw new Error(
          `Unexpected Proofly permission key "${perm.permissionKey}" for ${roleName} in tenant ${tenantId}.`
        );
      }
      actualMap.set(perm.permissionKey, Boolean(perm.allowed));
    }

    const missingKeys: string[] = [];
    for (const [expectedKey, expectedAllowed] of expectedKeys.entries()) {
      if (!actualMap.has(expectedKey)) {
        missingKeys.push(expectedKey);
        continue;
      }
      const actualAllowed = actualMap.get(expectedKey)!;
      const overrideKey = `${role.id}:${expectedKey}`;
      if (preExisting.has(overrideKey)) {
        const preExistingAllowed = preExisting.get(overrideKey)!;
        if (actualAllowed !== preExistingAllowed) {
          throw new Error(
            `Existing Proofly permission override "${expectedKey}" for ${roleName} in tenant ${tenantId} was modified.`
          );
        }
      } else if (actualAllowed !== expectedAllowed) {
        throw new Error(
          `Proofly permission "${expectedKey}" for ${roleName} in tenant ${tenantId} has unexpected allowed=${actualAllowed} (expected ${expectedAllowed}).`
        );
      }
    }

    if (missingKeys.length > 0) {
      throw new Error(
        `Role ${roleName} in tenant ${tenantId} is missing ${missingKeys.length} Proofly permission key(s): ${missingKeys.join(', ')}.`
      );
    }
  }
}

export async function snapshotTenantProoflyPermissions(
  executor: QueryExecutor,
  tenantId: string
): Promise<Map<string, boolean>> {
  const res = await executor.query<{
    role_id: string;
    permission_key: string;
    allowed: boolean;
  }>(
    `SELECT role_id, permission_key, allowed
     FROM permissions
     WHERE tenant_id = $1 AND permission_key LIKE 'proofly.%'`,
    [tenantId]
  );

  const map = new Map<string, boolean>();
  for (const row of res.rows) {
    map.set(`${row.role_id}:${row.permission_key}`, Boolean(row.allowed));
  }
  return map;
}

export async function validateImportedProoflyPermissions(
  executor: QueryExecutor,
  tenantId: string,
  preExistingProoflyPermissions?: Map<string, boolean>
): Promise<void> {
  const rolesRes = await executor.query<{ id: string; name: string }>(
    `SELECT id, name FROM roles WHERE tenant_id = $1`,
    [tenantId]
  );
  const permsRes = await executor.query<{
    role_id: string;
    permission_key: string;
    allowed: boolean;
  }>(
    `SELECT role_id, permission_key, allowed
     FROM permissions
     WHERE tenant_id = $1 AND permission_key LIKE 'proofly.%'`,
    [tenantId]
  );

  validateTenantProoflyPermissions({
    tenantId,
    roles: rolesRes.rows,
    permissions: permsRes.rows.map((r) => ({
      roleId: r.role_id,
      permissionKey: r.permission_key,
      allowed: Boolean(r.allowed),
    })),
    preExistingProoflyPermissions,
  });
}
