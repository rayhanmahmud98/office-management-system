import crypto from 'node:crypto';
import { query, type QueryExecutor } from './db.ts';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidUuid(value: string | null | undefined): boolean {
  if (!value) return false;
  return UUID_REGEX.test(value.trim());
}

export function toIsoString(val: unknown): string {
  if (!val) return '';
  if (val instanceof Date) return val.toISOString();
  return String(val);
}

export function toIsoOrNull(val: unknown): string | null {
  if (!val) return null;
  if (val instanceof Date) return val.toISOString();
  return String(val);
}

export async function createNotification(
  tenantId: string,
  userId: string | null | undefined,
  type: string,
  title: string,
  message: string,
  leadId: string | null = null,
  taskId: string | null = null,
  executor?: QueryExecutor
): Promise<void> {
  if (!userId) return;
  await query(
    `INSERT INTO notifications (id, tenant_id, user_id, type, title, message, lead_id, task_id, is_read)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, FALSE)`,
    [crypto.randomUUID(), tenantId, userId, type, title, message, leadId, taskId],
    executor
  );
}
