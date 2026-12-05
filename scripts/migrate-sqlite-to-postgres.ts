import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  closeDatabase,
  ensureProoflyPermissions,
  getPool,
  runMigrations,
  withTransaction,
} from '../server/db.ts';
import {
  snapshotTenantProoflyPermissions,
  validateImportedProoflyPermissions,
} from '../server/prooflyPermissions.ts';
import {
  backfillTaskAssignmentsForImportedTasks,
  checkPostgresOrphanRecords,
  checkPreImportConflicts,
  fetchDestinationData,
  fetchDestinationTaskAssignments,
  findSourceOrphanRecords,
  mapLegacyTaskStatus,
  SOURCE_TABLES,
  type SourceDataMap,
  toBool,
  toJsonb,
  toTimestamptz,
  validateSourceFieldFormats,
  validateSourceTimestamps,
  validateSourceToDestinationParity,
  validateTaskAssignmentsParity,
} from '../server/sqliteMigrationUtils.ts';

const SQLITE_PATH = path.resolve(process.cwd(), process.env.SQLITE_PATH || 'data/leadflow.db');
const SQLITE_SOURCE_TIMEZONE = process.env.SQLITE_SOURCE_TIMEZONE?.trim() || undefined;

async function main() {
  if (!fs.existsSync(SQLITE_PATH)) {
    console.error(`SQLite database not found at: ${SQLITE_PATH}`);
    process.exit(1);
  }

  // Test PostgreSQL connectivity & ensure schema migrations are applied first
  const pool = getPool();
  await pool.query('SELECT 1');
  await runMigrations();

  const sqlite = new DatabaseSync(SQLITE_PATH, { readOnly: true });
  const readAll = (table: string) =>
    sqlite.prepare(`SELECT * FROM "${table}"`).all() as Record<string, any>[];

  const sourceData: SourceDataMap = {
    tenants: readAll('tenants'),
    roles: readAll('roles'),
    permissions: readAll('permissions'),
    users: readAll('users'),
    business_categories: readAll('business_categories'),
    services: readAll('services'),
    lead_sources: readAll('lead_sources'),
    lost_reasons: readAll('lost_reasons'),
    companies: readAll('companies'),
    leads: readAll('leads'),
    lead_services: readAll('lead_services'),
    activities: readAll('activities'),
    followups: readAll('followups'),
    tasks: readAll('tasks'),
    notifications: readAll('notifications'),
    audit_logs: readAll('audit_logs'),
    import_archives: readAll('import_archives'),
  };
  sqlite.close();

  // Pre-flight source integrity checks (timestamps, field formats, & referential integrity) before opening write transaction
  validateSourceTimestamps(sourceData, SQLITE_SOURCE_TIMEZONE);
  const fieldIssues = validateSourceFieldFormats(sourceData);
  if (fieldIssues.length > 0) {
    throw new Error(
      `Source SQLite database contains ${fieldIssues.length} invalid field value(s):\n- ${fieldIssues.join(
        '\n- '
      )}`
    );
  }
  const sourceOrphans = findSourceOrphanRecords(sourceData);
  if (sourceOrphans.length > 0) {
    throw new Error(
      `Source SQLite database contains ${sourceOrphans.length} orphan/cross-tenant FK record(s):\n- ${sourceOrphans.join(
        '\n- '
      )}`
    );
  }

  const ts = (table: string, column: string, rowId: unknown, value: unknown) =>
    toTimestamptz(value, {
      table,
      column,
      rowId,
      sourceTimezone: SQLITE_SOURCE_TIMEZONE,
    });

  await withTransaction(async (client) => {
    await client.query(`SET LOCAL TIME ZONE 'UTC'`);

    // Reject conflicting primary keys or unique-key records already present in PostgreSQL
    await checkPreImportConflicts(client, sourceData);

    for (const r of sourceData.tenants) {
      await client.query(
        `INSERT INTO tenants (
          id, name, tagline, founder_name, email, phone_primary, phone_secondary,
          website, address, currency, currency_symbol, timezone, date_format,
          logo_path, notification_prefs_json, created_at, deleted_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15::jsonb,$16,$17)`,
        [
          r.id,
          r.name,
          r.tagline,
          r.founder_name,
          r.email,
          r.phone_primary,
          r.phone_secondary,
          r.website,
          r.address,
          r.currency,
          r.currency_symbol,
          r.timezone,
          r.date_format,
          r.logo_path,
          toJsonb(r.notification_prefs_json, {
            table: 'tenants',
            column: 'notification_prefs_json',
            rowId: r.id,
          }),
          ts('tenants', 'created_at', r.id, r.created_at),
          ts('tenants', 'deleted_at', r.id, r.deleted_at),
        ]
      );
    }

    for (const r of sourceData.roles) {
      await client.query(
        `INSERT INTO roles (id, tenant_id, name, description, created_at)
         VALUES ($1,$2,$3,$4,$5)`,
        [r.id, r.tenant_id, r.name, r.description, ts('roles', 'created_at', r.id, r.created_at)]
      );
    }

    for (const r of sourceData.permissions) {
      await client.query(
        `INSERT INTO permissions (id, tenant_id, role_id, permission_key, allowed)
         VALUES ($1,$2,$3,$4,$5)`,
        [
          r.id,
          r.tenant_id,
          r.role_id,
          r.permission_key,
          toBool(r.allowed, { table: 'permissions', column: 'allowed', rowId: r.id }),
        ]
      );
    }

    const importedTenantIds = Array.from(
      new Set([
        ...sourceData.tenants.map((t) => String(t.id)),
        ...sourceData.roles.map((r) => String(r.tenant_id)),
      ])
    );
    const preExistingByTenant = new Map<string, Map<string, boolean>>();
    for (const tenantId of importedTenantIds) {
      preExistingByTenant.set(tenantId, await snapshotTenantProoflyPermissions(client, tenantId));
    }

    // Intentionally scoped to importedTenantIds; backfills missing Proofly keys without touching unrelated tenants or existing overrides
    const backfilledProoflyPerms = await ensureProoflyPermissions(client, importedTenantIds);
    console.log(`Backfilled missing Proofly permissions: ${backfilledProoflyPerms}`);

    for (const r of sourceData.users) {
      await client.query(
        `INSERT INTO users (
          id, tenant_id, role_id, name, email, phone, role, designation,
          password_hash, is_active, is_demo, avatar_color, created_at, deleted_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
        [
          r.id,
          r.tenant_id,
          r.role_id,
          r.name,
          r.email,
          r.phone,
          r.role,
          r.designation,
          r.password_hash,
          toBool(r.is_active),
          toBool(r.is_demo),
          r.avatar_color,
          ts('users', 'created_at', r.id, r.created_at),
          ts('users', 'deleted_at', r.id, r.deleted_at),
        ]
      );
    }

    for (const r of sourceData.business_categories) {
      await client.query(
        `INSERT INTO business_categories (id, tenant_id, name, is_active, created_at)
         VALUES ($1,$2,$3,$4,$5)`,
        [
          r.id,
          r.tenant_id,
          r.name,
          toBool(r.is_active),
          ts('business_categories', 'created_at', r.id, r.created_at),
        ]
      );
    }

    for (const r of sourceData.services) {
      await client.query(
        `INSERT INTO services (id, tenant_id, name, description, is_active, created_at)
         VALUES ($1,$2,$3,$4,$5,$6)`,
        [
          r.id,
          r.tenant_id,
          r.name,
          r.description,
          toBool(r.is_active),
          ts('services', 'created_at', r.id, r.created_at),
        ]
      );
    }

    for (const r of sourceData.lead_sources) {
      await client.query(
        `INSERT INTO lead_sources (id, tenant_id, name, is_active, created_at)
         VALUES ($1,$2,$3,$4,$5)`,
        [
          r.id,
          r.tenant_id,
          r.name,
          toBool(r.is_active),
          ts('lead_sources', 'created_at', r.id, r.created_at),
        ]
      );
    }

    for (const r of sourceData.lost_reasons) {
      await client.query(
        `INSERT INTO lost_reasons (id, tenant_id, name, is_active, created_at)
         VALUES ($1,$2,$3,$4,$5)`,
        [
          r.id,
          r.tenant_id,
          r.name,
          toBool(r.is_active),
          ts('lost_reasons', 'created_at', r.id, r.created_at),
        ]
      );
    }

    for (const r of sourceData.companies) {
      await client.query(
        `INSERT INTO companies (
          id, tenant_id, name, business_category, general_phone, general_email,
          website, address, notes, is_demo, created_at, deleted_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [
          r.id,
          r.tenant_id,
          r.name,
          r.business_category,
          r.general_phone,
          r.general_email,
          r.website,
          r.address,
          r.notes,
          toBool(r.is_demo),
          ts('companies', 'created_at', r.id, r.created_at),
          ts('companies', 'deleted_at', r.id, r.deleted_at),
        ]
      );
    }

    for (const r of sourceData.leads) {
      await client.query(
        `INSERT INTO leads (
          id, tenant_id, company_id, title, contact_person, phone_number, whatsapp_number,
          whatsapp_availability, email, lead_source, priority, status, assigned_to, created_by,
          contact_date, last_followup_at, next_followup_date, next_followup_time, deal_value,
          conversion_date, lost_reason, closure_date, needs_review, review_note, notes, is_demo,
          created_at, updated_at, deleted_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29)`,
        [
          r.id,
          r.tenant_id,
          r.company_id,
          r.title,
          r.contact_person,
          r.phone_number,
          r.whatsapp_number,
          r.whatsapp_availability,
          r.email,
          r.lead_source,
          r.priority,
          r.status,
          r.assigned_to,
          r.created_by,
          r.contact_date,
          r.last_followup_at || null,
          r.next_followup_date || null,
          r.next_followup_time || null,
          r.deal_value,
          r.conversion_date || null,
          r.lost_reason || null,
          r.closure_date || null,
          toBool(r.needs_review),
          r.review_note,
          r.notes,
          toBool(r.is_demo),
          ts('leads', 'created_at', r.id, r.created_at),
          ts('leads', 'updated_at', r.id, r.updated_at),
          ts('leads', 'deleted_at', r.id, r.deleted_at),
        ]
      );
    }

    for (const r of sourceData.lead_services) {
      await client.query(
        `INSERT INTO lead_services (id, tenant_id, lead_id, service_id, service_name, created_at)
         VALUES ($1,$2,$3,$4,$5,$6)`,
        [
          r.id,
          r.tenant_id,
          r.lead_id,
          r.service_id,
          r.service_name,
          ts('lead_services', 'created_at', r.id, r.created_at),
        ]
      );
    }

    for (const r of sourceData.activities) {
      await client.query(
        `INSERT INTO activities (
          id, tenant_id, lead_id, company_id, employee_id, activity_type,
          occurred_at, summary, outcome, attachment_name, is_demo, created_at, deleted_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
        [
          r.id,
          r.tenant_id,
          r.lead_id,
          r.company_id,
          r.employee_id,
          r.activity_type,
          ts('activities', 'occurred_at', r.id, r.occurred_at),
          r.summary,
          r.outcome,
          r.attachment_name,
          toBool(r.is_demo),
          ts('activities', 'created_at', r.id, r.created_at),
          ts('activities', 'deleted_at', r.id, r.deleted_at),
        ]
      );
    }

    for (const r of sourceData.followups) {
      await client.query(
        `INSERT INTO followups (
          id, tenant_id, lead_id, company_id, assigned_to, scheduled_date, scheduled_time,
          method, purpose, reminder_minutes, status, outcome_notes, completed_at, is_demo, created_at, deleted_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
        [
          r.id,
          r.tenant_id,
          r.lead_id,
          r.company_id,
          r.assigned_to,
          r.scheduled_date,
          r.scheduled_time,
          r.method,
          r.purpose,
          r.reminder_minutes,
          r.status,
          r.outcome_notes,
          ts('followups', 'completed_at', r.id, r.completed_at),
          toBool(r.is_demo),
          ts('followups', 'created_at', r.id, r.created_at),
          ts('followups', 'deleted_at', r.id, r.deleted_at),
        ]
      );
    }

    for (const r of sourceData.tasks) {
      const normalizedStatus = mapLegacyTaskStatus(r.status, {
        table: 'tasks',
        column: 'status',
        rowId: r.id,
      });
      const createdAt = ts('tasks', 'created_at', r.id, r.created_at);
      await client.query(
        `INSERT INTO tasks (id, tenant_id, lead_id, assigned_to, created_by, title, due_date, status, completed_at, created_at, updated_at, deleted_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [
          r.id,
          r.tenant_id,
          r.lead_id,
          r.assigned_to,
          r.assigned_to,
          r.title,
          r.due_date || null,
          normalizedStatus,
          normalizedStatus === 'COMPLETED' ? createdAt : null,
          createdAt,
          createdAt,
          ts('tasks', 'deleted_at', r.id, r.deleted_at),
        ]
      );
    }

    const backfilledTaskAssignments = await backfillTaskAssignmentsForImportedTasks(
      client,
      importedTenantIds
    );
    console.log(`Backfilled historical Proofly task_assignments: ${backfilledTaskAssignments}`);

    for (const r of sourceData.notifications) {
      await client.query(
        `INSERT INTO notifications (id, tenant_id, user_id, type, title, message, lead_id, is_read, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [
          r.id,
          r.tenant_id,
          r.user_id,
          r.type,
          r.title,
          r.message,
          r.lead_id,
          toBool(r.is_read),
          ts('notifications', 'created_at', r.id, r.created_at),
        ]
      );
    }

    for (const r of sourceData.audit_logs) {
      await client.query(
        `INSERT INTO audit_logs (id, tenant_id, actor_id, actor_name, action, entity_type, entity_id, details, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [
          r.id,
          r.tenant_id,
          r.actor_id,
          r.actor_name,
          r.action,
          r.entity_type,
          r.entity_id,
          r.details,
          ts('audit_logs', 'created_at', r.id, r.created_at),
        ]
      );
    }

    for (const r of sourceData.import_archives) {
      await client.query(
        `INSERT INTO import_archives (
          id, tenant_id, batch_id, file_name, row_index, raw_data_json, normalized_status,
          whatsapp_availability, needs_review, review_reason, duplicate_warning, imported_lead_id, created_at
        ) VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,$10,$11,$12,$13)`,
        [
          r.id,
          r.tenant_id,
          r.batch_id,
          r.file_name,
          r.row_index,
          toJsonb(r.raw_data_json, {
            table: 'import_archives',
            column: 'raw_data_json',
            rowId: r.id,
          }),
          r.normalized_status,
          r.whatsapp_availability,
          toBool(r.needs_review),
          r.review_reason,
          r.duplicate_warning,
          r.imported_lead_id,
          ts('import_archives', 'created_at', r.id, r.created_at),
        ]
      );
    }

    // Exact source-to-destination validation across all 17 tables, task_assignments, Proofly matrix, and FK integrity before commit
    const destinationData = await fetchDestinationData(client, importedTenantIds);
    const validationErrors = validateSourceToDestinationParity({
      sourceData,
      destinationData,
      importedTenantIds,
      sourceTimezone: SQLITE_SOURCE_TIMEZONE,
    });

    const destinationTaskAssignments = await fetchDestinationTaskAssignments(
      client,
      importedTenantIds
    );
    validationErrors.push(
      ...validateTaskAssignmentsParity({
        sourceTasks: sourceData.tasks,
        destinationTaskAssignments,
        sourceTimezone: SQLITE_SOURCE_TIMEZONE,
      })
    );

    for (const tenantId of importedTenantIds) {
      try {
        await validateImportedProoflyPermissions(
          client,
          tenantId,
          preExistingByTenant.get(tenantId)
        );
        console.log(
          `Validated Proofly roles (ADMIN, MANAGER, EMPLOYEE) and all 18 permission keys for tenant ${tenantId}`
        );
      } catch (err: any) {
        validationErrors.push(
          err?.message || `Proofly permission validation failed for tenant ${tenantId}`
        );
      }
    }

    const pgOrphans = await checkPostgresOrphanRecords(client, importedTenantIds);
    validationErrors.push(...pgOrphans);

    if (validationErrors.length > 0) {
      throw new Error(
        `Post-import validation failed before commit (${validationErrors.length} mismatch(es)); rolling back transaction:\n- ${validationErrors.join(
          '\n- '
        )}`
      );
    }

    for (const table of SOURCE_TABLES) {
      console.log(
        `Validated ${table}: SQLite=${sourceData[table].length}, PostgreSQL(scoped)=${destinationData[table].length}`
      );
    }
  });

  console.log('SQLite-to-PostgreSQL data migration completed and verified successfully.');
  await closeDatabase();
}

main().catch(async (err) => {
  console.error('SQLite-to-PostgreSQL migration failed:', err.message);
  await closeDatabase();
  process.exit(1);
});
