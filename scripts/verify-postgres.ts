import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { closeDatabase, getPool } from '../server/db.ts';

const SQLITE_PATH = path.resolve(process.cwd(), process.env.SQLITE_PATH || 'data/leadflow.db');

async function main() {
  const pool = getPool();
  await pool.query('SELECT 1');

  const expectedTables = [
    'tenants',
    'roles',
    'permissions',
    'users',
    'business_categories',
    'services',
    'lead_sources',
    'lost_reasons',
    'companies',
    'leads',
    'lead_services',
    'activities',
    'followups',
    'tasks',
    'task_assignments',
    'proof_submissions',
    'office_schedules',
    'office_schedule_days',
    'attendance_records',
    'attendance_corrections',
    'notifications',
    'audit_logs',
    'import_archives',
  ];

  const pgTablesRes = await pool.query<{ tablename: string }>(
    `SELECT tablename FROM pg_tables WHERE schemaname = 'public'`
  );
  const pgTables = new Set(pgTablesRes.rows.map((r) => r.tablename));

  for (const t of expectedTables) {
    if (!pgTables.has(t)) {
      throw new Error(`Missing expected PostgreSQL table: ${t}`);
    }
  }

  const indexesRes = await pool.query<{ indexname: string }>(
    `SELECT indexname FROM pg_indexes WHERE schemaname = 'public'`
  );
  const idxNames = new Set(indexesRes.rows.map((r) => r.indexname));
  for (const requiredIdx of [
    'idx_proof_one_pending_per_task',
    'idx_task_assignments_active',
    'uq_attendance_user_date',
  ]) {
    if (!idxNames.has(requiredIdx)) {
      throw new Error(`Missing required index/constraint: ${requiredIdx}`);
    }
  }

  // Compare base CRM row counts with SQLite if present
  if (fs.existsSync(SQLITE_PATH)) {
    const sqlite = new DatabaseSync(SQLITE_PATH, { readOnly: true });
    const crmTables = [
      'tenants', 'roles', 'users', 'companies', 'leads',
      'lead_services', 'activities', 'followups', 'notifications', 'audit_logs', 'import_archives',
    ];
    for (const t of crmTables) {
      const sqCount = (sqlite.prepare(`SELECT COUNT(*) AS cnt FROM "${t}"`).get() as { cnt: number }).cnt;
      const pgRes = await pool.query<{ cnt: string }>(`SELECT COUNT(*)::text AS cnt FROM "${t}"`);
      const pgCount = Number(pgRes.rows[0]?.cnt ?? 0);
      console.log(`Parity [${t}]: SQLite=${sqCount}, PostgreSQL=${pgCount}`);
      if (pgCount < sqCount) {
        throw new Error(`PostgreSQL has fewer rows than SQLite for ${t}`);
      }
    }
    sqlite.close();
  }

  // Verify Proofly permission matrix exists for ADMIN, MANAGER, EMPLOYEE
  const permRes = await pool.query<{ role_name: string; cnt: string }>(
    `SELECT r.name AS role_name, COUNT(p.id)::text AS cnt
     FROM roles r
     JOIN permissions p ON p.role_id = r.id
     WHERE p.permission_key LIKE 'proofly.%'
     GROUP BY r.name`
  );
  console.log('Proofly permission counts by role:', permRes.rows);
  if (permRes.rows.length < 3) {
    throw new Error('Proofly permissions are not seeded for all 3 roles.');
  }

  console.log('PostgreSQL verification passed.');
  await closeDatabase();
}

main().catch(async (err) => {
  console.error('PostgreSQL verification failed:', err.message);
  await closeDatabase();
  process.exit(1);
});
