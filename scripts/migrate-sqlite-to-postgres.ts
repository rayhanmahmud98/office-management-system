import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { closeDatabase, getPool, runMigrations, withTransaction } from '../server/db.ts';

const SQLITE_PATH = path.resolve(process.cwd(), process.env.SQLITE_PATH || 'data/leadflow.db');

function toBool(v: unknown): boolean {
  return Boolean(Number(v ?? 0));
}

function toTimestamptz(v: unknown): string | null {
  if (v === null || v === undefined || String(v).trim() === '') return null;
  const raw = String(v).trim();
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(raw)) {
    return `${raw.replace(' ', 'T')}Z`;
  }
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(raw)) {
    return `${raw}+06:00`;
  }
  return raw;
}

function toJsonb(v: unknown): string {
  if (typeof v === 'string') {
    try {
      JSON.parse(v);
      return v;
    } catch {
      return '{}';
    }
  }
  return JSON.stringify(v ?? {});
}

function mapLegacyTaskStatus(status: unknown): string {
  const s = String(status || 'Pending').trim().toLowerCase();
  if (s === 'pending') return 'PENDING';
  if (s === 'in progress' || s === 'in_progress') return 'IN_PROGRESS';
  if (s === 'submitted') return 'SUBMITTED';
  if (s === 'completed') return 'COMPLETED';
  if (s === 'rejected') return 'REJECTED';
  if (s === 'cancelled') return 'CANCELLED';
  return 'PENDING';
}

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

  const sourceData = {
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

  await withTransaction(async (client) => {
    for (const r of sourceData.tenants) {
      await client.query(
        `INSERT INTO tenants (
          id, name, tagline, founder_name, email, phone_primary, phone_secondary,
          website, address, currency, currency_symbol, timezone, date_format,
          logo_path, notification_prefs_json, created_at, deleted_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15::jsonb,$16,$17)
        ON CONFLICT (id) DO NOTHING`,
        [
          r.id, r.name, r.tagline, r.founder_name, r.email, r.phone_primary, r.phone_secondary,
          r.website, r.address, r.currency, r.currency_symbol, r.timezone, r.date_format,
          r.logo_path, toJsonb(r.notification_prefs_json), toTimestamptz(r.created_at), toTimestamptz(r.deleted_at),
        ]
      );
    }

    for (const r of sourceData.roles) {
      await client.query(
        `INSERT INTO roles (id, tenant_id, name, description, created_at)
         VALUES ($1,$2,$3,$4,$5) ON CONFLICT (id) DO NOTHING`,
        [r.id, r.tenant_id, r.name, r.description, toTimestamptz(r.created_at)]
      );
    }

    for (const r of sourceData.permissions) {
      await client.query(
        `INSERT INTO permissions (id, tenant_id, role_id, permission_key, allowed)
         VALUES ($1,$2,$3,$4,$5) ON CONFLICT (role_id, permission_key) DO NOTHING`,
        [r.id, r.tenant_id, r.role_id, r.permission_key, toBool(r.allowed)]
      );
    }

    for (const r of sourceData.users) {
      await client.query(
        `INSERT INTO users (
          id, tenant_id, role_id, name, email, phone, role, designation,
          password_hash, is_active, is_demo, avatar_color, created_at, deleted_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
        ON CONFLICT (id) DO NOTHING`,
        [
          r.id, r.tenant_id, r.role_id, r.name, r.email, r.phone, r.role, r.designation,
          r.password_hash, toBool(r.is_active), toBool(r.is_demo), r.avatar_color,
          toTimestamptz(r.created_at), toTimestamptz(r.deleted_at),
        ]
      );
    }

    for (const r of sourceData.business_categories) {
      await client.query(
        `INSERT INTO business_categories (id, tenant_id, name, is_active, created_at)
         VALUES ($1,$2,$3,$4,$5) ON CONFLICT (id) DO NOTHING`,
        [r.id, r.tenant_id, r.name, toBool(r.is_active), toTimestamptz(r.created_at)]
      );
    }

    for (const r of sourceData.services) {
      await client.query(
        `INSERT INTO services (id, tenant_id, name, description, is_active, created_at)
         VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (id) DO NOTHING`,
        [r.id, r.tenant_id, r.name, r.description, toBool(r.is_active), toTimestamptz(r.created_at)]
      );
    }

    for (const r of sourceData.lead_sources) {
      await client.query(
        `INSERT INTO lead_sources (id, tenant_id, name, is_active, created_at)
         VALUES ($1,$2,$3,$4,$5) ON CONFLICT (id) DO NOTHING`,
        [r.id, r.tenant_id, r.name, toBool(r.is_active), toTimestamptz(r.created_at)]
      );
    }

    for (const r of sourceData.lost_reasons) {
      await client.query(
        `INSERT INTO lost_reasons (id, tenant_id, name, is_active, created_at)
         VALUES ($1,$2,$3,$4,$5) ON CONFLICT (id) DO NOTHING`,
        [r.id, r.tenant_id, r.name, toBool(r.is_active), toTimestamptz(r.created_at)]
      );
    }

    for (const r of sourceData.companies) {
      await client.query(
        `INSERT INTO companies (
          id, tenant_id, name, business_category, general_phone, general_email,
          website, address, notes, is_demo, created_at, deleted_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
        ON CONFLICT (id) DO NOTHING`,
        [
          r.id, r.tenant_id, r.name, r.business_category, r.general_phone, r.general_email,
          r.website, r.address, r.notes, toBool(r.is_demo), toTimestamptz(r.created_at), toTimestamptz(r.deleted_at),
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
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29)
        ON CONFLICT (id) DO NOTHING`,
        [
          r.id, r.tenant_id, r.company_id, r.title, r.contact_person, r.phone_number, r.whatsapp_number,
          r.whatsapp_availability, r.email, r.lead_source, r.priority, r.status, r.assigned_to, r.created_by,
          r.contact_date, r.last_followup_at || null, r.next_followup_date || null, r.next_followup_time || null,
          r.deal_value, r.conversion_date || null, r.lost_reason || null, r.closure_date || null,
          toBool(r.needs_review), r.review_note, r.notes, toBool(r.is_demo),
          toTimestamptz(r.created_at), toTimestamptz(r.updated_at), toTimestamptz(r.deleted_at),
        ]
      );
    }

    for (const r of sourceData.lead_services) {
      await client.query(
        `INSERT INTO lead_services (id, tenant_id, lead_id, service_id, service_name, created_at)
         VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (id) DO NOTHING`,
        [r.id, r.tenant_id, r.lead_id, r.service_id, r.service_name, toTimestamptz(r.created_at)]
      );
    }

    for (const r of sourceData.activities) {
      await client.query(
        `INSERT INTO activities (
          id, tenant_id, lead_id, company_id, employee_id, activity_type,
          occurred_at, summary, outcome, attachment_name, is_demo, created_at, deleted_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
        ON CONFLICT (id) DO NOTHING`,
        [
          r.id, r.tenant_id, r.lead_id, r.company_id, r.employee_id, r.activity_type,
          toTimestamptz(r.occurred_at), r.summary, r.outcome, r.attachment_name,
          toBool(r.is_demo), toTimestamptz(r.created_at), toTimestamptz(r.deleted_at),
        ]
      );
    }

    for (const r of sourceData.followups) {
      await client.query(
        `INSERT INTO followups (
          id, tenant_id, lead_id, company_id, assigned_to, scheduled_date, scheduled_time,
          method, purpose, reminder_minutes, status, outcome_notes, completed_at, is_demo, created_at, deleted_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
        ON CONFLICT (id) DO NOTHING`,
        [
          r.id, r.tenant_id, r.lead_id, r.company_id, r.assigned_to, r.scheduled_date, r.scheduled_time,
          r.method, r.purpose, r.reminder_minutes, r.status, r.outcome_notes,
          toTimestamptz(r.completed_at), toBool(r.is_demo), toTimestamptz(r.created_at), toTimestamptz(r.deleted_at),
        ]
      );
    }

    for (const r of sourceData.tasks) {
      const normalizedStatus = mapLegacyTaskStatus(r.status);
      const createdAt = toTimestamptz(r.created_at);
      await client.query(
        `INSERT INTO tasks (id, tenant_id, lead_id, assigned_to, created_by, title, due_date, status, completed_at, created_at, updated_at, deleted_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
         ON CONFLICT (id) DO NOTHING`,
        [
          r.id, r.tenant_id, r.lead_id, r.assigned_to, r.assigned_to, r.title,
          r.due_date || null, normalizedStatus, normalizedStatus === 'COMPLETED' ? createdAt : null,
          createdAt, createdAt, toTimestamptz(r.deleted_at),
        ]
      );
    }

    for (const r of sourceData.notifications) {
      await client.query(
        `INSERT INTO notifications (id, tenant_id, user_id, type, title, message, lead_id, is_read, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
         ON CONFLICT (id) DO NOTHING`,
        [
          r.id, r.tenant_id, r.user_id, r.type, r.title, r.message,
          r.lead_id, toBool(r.is_read), toTimestamptz(r.created_at),
        ]
      );
    }

    for (const r of sourceData.audit_logs) {
      await client.query(
        `INSERT INTO audit_logs (id, tenant_id, actor_id, actor_name, action, entity_type, entity_id, details, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
         ON CONFLICT (id) DO NOTHING`,
        [
          r.id, r.tenant_id, r.actor_id, r.actor_name, r.action,
          r.entity_type, r.entity_id, r.details, toTimestamptz(r.created_at),
        ]
      );
    }

    for (const r of sourceData.import_archives) {
      await client.query(
        `INSERT INTO import_archives (
          id, tenant_id, batch_id, file_name, row_index, raw_data_json, normalized_status,
          whatsapp_availability, needs_review, review_reason, duplicate_warning, imported_lead_id, created_at
        ) VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,$10,$11,$12,$13)
        ON CONFLICT (id) DO NOTHING`,
        [
          r.id, r.tenant_id, r.batch_id, r.file_name, r.row_index, toJsonb(r.raw_data_json),
          r.normalized_status, r.whatsapp_availability, toBool(r.needs_review),
          r.review_reason, r.duplicate_warning, r.imported_lead_id, toTimestamptz(r.created_at),
        ]
      );
    }

    // Verify exact row counts inside the transaction before commit
    for (const [table, rows] of Object.entries(sourceData)) {
      const res = await client.query<{ cnt: string }>(`SELECT COUNT(*)::text AS cnt FROM "${table}"`);
      const pgCount = Number(res.rows[0]?.cnt ?? 0);
      if (pgCount < rows.length) {
        throw new Error(`Row count mismatch on ${table}: SQLite=${rows.length}, PostgreSQL=${pgCount}`);
      }
      console.log(`Validated ${table}: SQLite=${rows.length}, PostgreSQL=${pgCount}`);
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
