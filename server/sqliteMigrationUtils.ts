import type { QueryExecutor } from './db.ts';
import { validateImportedProoflyPermissions } from './prooflyPermissions.ts';

export const SOURCE_TABLES = [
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
  'notifications',
  'audit_logs',
  'import_archives',
] as const;

export type SourceTableName = (typeof SOURCE_TABLES)[number];
export type SourceDataMap = Record<SourceTableName, Record<string, any>[]>;

export const TIMESTAMP_COLUMNS_BY_TABLE: Record<SourceTableName, readonly string[]> = {
  tenants: ['created_at', 'deleted_at'],
  roles: ['created_at'],
  permissions: [],
  users: ['created_at', 'deleted_at'],
  business_categories: ['created_at'],
  services: ['created_at'],
  lead_sources: ['created_at'],
  lost_reasons: ['created_at'],
  companies: ['created_at', 'deleted_at'],
  leads: ['created_at', 'updated_at', 'deleted_at'],
  lead_services: ['created_at'],
  activities: ['occurred_at', 'created_at', 'deleted_at'],
  followups: ['completed_at', 'created_at', 'deleted_at'],
  tasks: ['created_at', 'deleted_at'],
  notifications: ['created_at'],
  audit_logs: ['created_at'],
  import_archives: ['created_at'],
};

export interface TimestampConversionContext {
  table?: string;
  column?: string;
  rowId?: unknown;
  sourceTimezone?: string;
}

const SQLITE_UTC_DATETIME_RE =
  /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,6}))?$/;
const ISO_EXPLICIT_TZ_RE =
  /^(\d{4})-(\d{2})-(\d{2})[Tt](\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,6}))?([Zz]|([+-])(\d{2}):?(\d{2}))$/;
const ISO_NAIVE_RE =
  /^(\d{4})-(\d{2})-(\d{2})[Tt](\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,6}))?$/;
const EXPLICIT_OFFSET_RE = /^([+-])(\d{2}):(\d{2})$/;

function formatLocation(ctx?: TimestampConversionContext): string {
  if (!ctx?.table && !ctx?.column && ctx?.rowId === undefined) return '';
  const field = [ctx?.table, ctx?.column].filter(Boolean).join('.');
  const parts = [field ? `at ${field}` : '', ctx?.rowId !== undefined ? `(row id=${String(ctx.rowId)})` : '']
    .filter(Boolean)
    .join(' ');
  return parts ? ` ${parts}` : '';
}

function isValidCalendarDateTime(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number
): boolean {
  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour < 0 ||
    hour > 23 ||
    minute < 0 ||
    minute > 59 ||
    second < 0 ||
    second > 59
  ) {
    return false;
  }
  const dt = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day &&
    dt.getUTCHours() === hour &&
    dt.getUTCMinutes() === minute &&
    dt.getUTCSeconds() === second
  );
}

function getIanaLocalParts(
  utcMs: number,
  timeZone: string
): { year: number; month: number; day: number; hour: number; minute: number; second: number } {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const parts = formatter.formatToParts(new Date(utcMs));
  const lookup = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((p) => p.type === type)?.value ?? NaN);
  return {
    year: lookup('year'),
    month: lookup('month'),
    day: lookup('day'),
    hour: lookup('hour') === 24 ? 0 : lookup('hour'),
    minute: lookup('minute'),
    second: lookup('second'),
  };
}

function getIanaZoneOffsetMs(utcMs: number, timeZone: string): number {
  const local = getIanaLocalParts(utcMs, timeZone);
  const zonedAsUtc = Date.UTC(
    local.year,
    local.month - 1,
    local.day,
    local.hour,
    local.minute,
    local.second
  );
  return zonedAsUtc - utcMs;
}

function matchesTargetWallClock(
  utcMs: number,
  timeZone: string,
  target: { year: number; month: number; day: number; hour: number; minute: number; second: number }
): boolean {
  const actual = getIanaLocalParts(utcMs, timeZone);
  return (
    actual.year === target.year &&
    actual.month === target.month &&
    actual.day === target.day &&
    actual.hour === target.hour &&
    actual.minute === target.minute &&
    actual.second === target.second
  );
}

function isValidPostgresOffset(sign: string, oh: string, om: string): boolean {
  const hour = Number(oh);
  const minute = Number(om);
  if (!Number.isInteger(hour) || !Number.isInteger(minute)) return false;
  if (hour > 15 || minute > 59) return false;
  if (sign === '-' && hour === 0 && minute === 0) return false;
  return true;
}

function convertNaiveIsoWithSourceTimezone(
  parts: {
    y: string;
    m: string;
    d: string;
    hh: string;
    mm: string;
    ss: string;
    frac?: string;
  },
  sourceTimezone: string,
  ctx?: TimestampConversionContext
): string {
  const tz = sourceTimezone.trim();
  const base = `${parts.y}-${parts.m}-${parts.d}T${parts.hh}:${parts.mm}:${parts.ss}${
    parts.frac ? `.${parts.frac}` : ''
  }`;

  if (tz.toUpperCase() === 'UTC' || tz.toUpperCase() === 'Z') {
    return `${base}Z`;
  }

  const offMatch = EXPLICIT_OFFSET_RE.exec(tz);
  if (offMatch) {
    const [, sign, oh, om] = offMatch;
    if (!isValidPostgresOffset(sign, oh, om)) {
      throw new Error(`Invalid SQLITE_SOURCE_TIMEZONE offset "${tz}"${formatLocation(ctx)}.`);
    }
    return `${base}${tz}`;
  }

  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz }).format(new Date(0));
  } catch {
    throw new Error(`Invalid SQLITE_SOURCE_TIMEZONE value "${tz}"${formatLocation(ctx)}.`);
  }

  const target = {
    year: Number(parts.y),
    month: Number(parts.m),
    day: Number(parts.d),
    hour: Number(parts.hh),
    minute: Number(parts.mm),
    second: Number(parts.ss),
  };
  const targetAsUtc = Date.UTC(
    target.year,
    target.month - 1,
    target.day,
    target.hour,
    target.minute,
    target.second
  );
  const firstGuess = targetAsUtc - getIanaZoneOffsetMs(targetAsUtc, tz);
  const refinedUtc = targetAsUtc - getIanaZoneOffsetMs(firstGuess, tz);

  // Reject nonexistent local wall-clock times (e.g., spring-forward DST gap)
  if (!matchesTargetWallClock(refinedUtc, tz, target)) {
    throw new Error(
      `Nonexistent local wall-clock timestamp "${base}" in timezone "${tz}" (DST spring-forward gap)${formatLocation(ctx)}.`
    );
  }

  // Reject ambiguous local wall-clock times (e.g., fall-back DST overlap occurring twice)
  for (const deltaMs of [-7_200_000, -5_400_000, -3_600_000, -1_800_000, 1_800_000, 3_600_000, 5_400_000, 7_200_000]) {
    const candidateUtc = refinedUtc + deltaMs;
    if (matchesTargetWallClock(candidateUtc, tz, target)) {
      throw new Error(
        `Ambiguous local wall-clock timestamp "${base}" in timezone "${tz}" (DST fall-back overlap occurs multiple times)${formatLocation(ctx)}.`
      );
    }
  }

  const isoUtc = new Date(refinedUtc).toISOString();
  if (!parts.frac) {
    return `${isoUtc.slice(0, 19)}Z`;
  }
  return `${isoUtc.slice(0, 19)}.${parts.frac}Z`;
}

/**
 * Strictly normalizes SQLite timestamps to PostgreSQL TIMESTAMPTZ ISO-8601 strings.
 * - Verified SQLite datetime('now') UTC strings ('YYYY-MM-DD HH:MM:SS') -> explicit 'Z'.
 * - Explicit ISO timestamps with 'Z' or numeric offset -> validated and instant-preserved.
 * - Ambiguous timezone-less ISO timestamps ('YYYY-MM-DDTHH:MM:SS') -> rejected unless an
 *   explicit documented `sourceTimezone` setting is supplied.
 */
export function toTimestamptz(
  v: unknown,
  ctx?: TimestampConversionContext
): string | null {
  if (v === null || v === undefined) return null;
  if (typeof v !== 'string') {
    throw new Error(
      `Invalid non-string timestamp value "${String(v)}"${formatLocation(ctx)}.`
    );
  }
  const raw = v.trim();
  if (raw === '') return null;

  const sqliteUtcMatch = SQLITE_UTC_DATETIME_RE.exec(raw);
  if (sqliteUtcMatch) {
    const [, y, m, d, hh, mm, ss, frac] = sqliteUtcMatch;
    if (!isValidCalendarDateTime(Number(y), Number(m), Number(d), Number(hh), Number(mm), Number(ss))) {
      throw new Error(`Invalid SQLite UTC timestamp "${raw}"${formatLocation(ctx)}.`);
    }
    return `${y}-${m}-${d}T${hh}:${mm}:${ss}${frac ? `.${frac}` : ''}Z`;
  }

  const explicitIsoMatch = ISO_EXPLICIT_TZ_RE.exec(raw);
  if (explicitIsoMatch) {
    const [, y, m, d, hh, mm, ss, frac, tzRaw, sign, oh, om] = explicitIsoMatch;
    if (!isValidCalendarDateTime(Number(y), Number(m), Number(d), Number(hh), Number(mm), Number(ss))) {
      throw new Error(`Invalid ISO timestamp calendar value "${raw}"${formatLocation(ctx)}.`);
    }
    let normalizedTz = 'Z';
    if (tzRaw.toUpperCase() !== 'Z') {
      if (!isValidPostgresOffset(sign, oh, om)) {
        throw new Error(
          `Invalid ISO timestamp offset "${tzRaw}" (PostgreSQL requires -15:59..+15:59 and rejects -00:00) in "${raw}"${formatLocation(ctx)}.`
        );
      }
      normalizedTz = `${sign}${oh}:${om}`;
    }
    const normalized = `${y}-${m}-${d}T${hh}:${mm}:${ss}${frac ? `.${frac}` : ''}${normalizedTz}`;
    if (!Number.isFinite(Date.parse(normalized))) {
      throw new Error(`Unparseable ISO timestamp "${raw}"${formatLocation(ctx)}.`);
    }
    return normalized;
  }

  const naiveIsoMatch = ISO_NAIVE_RE.exec(raw);
  if (naiveIsoMatch) {
    const [, y, m, d, hh, mm, ss, frac] = naiveIsoMatch;
    if (!isValidCalendarDateTime(Number(y), Number(m), Number(d), Number(hh), Number(mm), Number(ss))) {
      throw new Error(`Invalid timezone-less ISO calendar timestamp "${raw}"${formatLocation(ctx)}.`);
    }
    const configuredTz = ctx?.sourceTimezone?.trim();
    if (!configuredTz) {
      throw new Error(
        `Ambiguous timezone-less ISO timestamp "${raw}"${formatLocation(ctx)}. Refusing implicit +06:00 assumption; configure SQLITE_SOURCE_TIMEZONE (e.g., "UTC", "+06:00", or "Asia/Dhaka") if source timezone is verified.`
      );
    }
    return convertNaiveIsoWithSourceTimezone({ y, m, d, hh, mm, ss, frac }, configuredTz, ctx);
  }

  throw new Error(`Invalid or unrecognized timestamp "${raw}"${formatLocation(ctx)}.`);
}

export function validateSourceTimestamps(
  sourceData: SourceDataMap,
  sourceTimezone?: string
): void {
  const issues: string[] = [];
  for (const table of SOURCE_TABLES) {
    const columns = TIMESTAMP_COLUMNS_BY_TABLE[table];
    if (columns.length === 0) continue;
    for (const row of sourceData[table]) {
      for (const column of columns) {
        try {
          toTimestamptz(row[column], {
            table,
            column,
            rowId: row.id,
            sourceTimezone,
          });
        } catch (err: any) {
          issues.push(err?.message || `Invalid timestamp at ${table}.${column} (row id=${row.id})`);
        }
      }
    }
  }
  if (issues.length > 0) {
    throw new Error(
      `Source timestamp validation failed with ${issues.length} issue(s):\n- ${issues.join('\n- ')}`
    );
  }
}

export interface FieldContext {
  table?: string;
  column?: string;
  rowId?: unknown;
}

export function toBool(v: unknown, ctx?: FieldContext): boolean {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') {
    if (v === 1) return true;
    if (v === 0) return false;
  }
  if (typeof v === 'bigint') {
    if (v === 1n) return true;
    if (v === 0n) return false;
  }
  if (typeof v === 'string') {
    const trimmed = v.trim();
    if (trimmed === '1') return true;
    if (trimmed === '0') return false;
  }
  throw new Error(
    `Invalid boolean value ${JSON.stringify(v)}${formatLocation(ctx)}. Expected boolean or 0/1.`
  );
}

export function toJsonb(v: unknown, ctx?: FieldContext): string {
  if (v === null || v === undefined) return '{}';
  if (typeof v === 'string') {
    const trimmed = v.trim();
    if (!trimmed) return '{}';
    try {
      JSON.parse(trimmed);
      return trimmed;
    } catch {
      throw new Error(
        `Invalid JSON value in ${ctx?.table ?? 'unknown'}.${ctx?.column ?? 'json'} (row id=${String(
          ctx?.rowId ?? '?'
        )}).`
      );
    }
  }
  return JSON.stringify(v);
}

export function mapLegacyTaskStatus(status: unknown, ctx?: FieldContext): string {
  if (status === null || status === undefined || typeof status !== 'string') {
    throw new Error(
      `Invalid legacy task status ${JSON.stringify(status)}${formatLocation(
        ctx ?? { table: 'tasks', column: 'status' }
      )}.`
    );
  }
  const s = status.trim().toLowerCase();
  if (s === 'pending') return 'PENDING';
  if (s === 'in progress' || s === 'in_progress') return 'IN_PROGRESS';
  if (s === 'submitted') return 'SUBMITTED';
  if (s === 'completed') return 'COMPLETED';
  if (s === 'rejected') return 'REJECTED';
  if (s === 'cancelled') return 'CANCELLED';
  throw new Error(
    `Unknown legacy task status ${JSON.stringify(status)}${formatLocation(
      ctx ?? { table: 'tasks', column: 'status' }
    )}.`
  );
}

export interface ForeignKeySpec {
  childTable: SourceTableName;
  fkColumn: string;
  parentTable: SourceTableName;
  enforceSameTenant: boolean;
  nullable: boolean;
}

export const SOURCE_FOREIGN_KEYS: readonly ForeignKeySpec[] = [
  { childTable: 'roles', fkColumn: 'tenant_id', parentTable: 'tenants', enforceSameTenant: false, nullable: false },
  { childTable: 'permissions', fkColumn: 'tenant_id', parentTable: 'tenants', enforceSameTenant: false, nullable: false },
  { childTable: 'permissions', fkColumn: 'role_id', parentTable: 'roles', enforceSameTenant: true, nullable: false },
  { childTable: 'users', fkColumn: 'tenant_id', parentTable: 'tenants', enforceSameTenant: false, nullable: false },
  { childTable: 'users', fkColumn: 'role_id', parentTable: 'roles', enforceSameTenant: true, nullable: true },
  { childTable: 'business_categories', fkColumn: 'tenant_id', parentTable: 'tenants', enforceSameTenant: false, nullable: false },
  { childTable: 'services', fkColumn: 'tenant_id', parentTable: 'tenants', enforceSameTenant: false, nullable: false },
  { childTable: 'lead_sources', fkColumn: 'tenant_id', parentTable: 'tenants', enforceSameTenant: false, nullable: false },
  { childTable: 'lost_reasons', fkColumn: 'tenant_id', parentTable: 'tenants', enforceSameTenant: false, nullable: false },
  { childTable: 'companies', fkColumn: 'tenant_id', parentTable: 'tenants', enforceSameTenant: false, nullable: false },
  { childTable: 'leads', fkColumn: 'tenant_id', parentTable: 'tenants', enforceSameTenant: false, nullable: false },
  { childTable: 'leads', fkColumn: 'company_id', parentTable: 'companies', enforceSameTenant: true, nullable: false },
  { childTable: 'leads', fkColumn: 'assigned_to', parentTable: 'users', enforceSameTenant: true, nullable: true },
  { childTable: 'leads', fkColumn: 'created_by', parentTable: 'users', enforceSameTenant: true, nullable: false },
  { childTable: 'lead_services', fkColumn: 'tenant_id', parentTable: 'tenants', enforceSameTenant: false, nullable: false },
  { childTable: 'lead_services', fkColumn: 'lead_id', parentTable: 'leads', enforceSameTenant: true, nullable: false },
  { childTable: 'lead_services', fkColumn: 'service_id', parentTable: 'services', enforceSameTenant: true, nullable: true },
  { childTable: 'activities', fkColumn: 'tenant_id', parentTable: 'tenants', enforceSameTenant: false, nullable: false },
  { childTable: 'activities', fkColumn: 'lead_id', parentTable: 'leads', enforceSameTenant: true, nullable: false },
  { childTable: 'activities', fkColumn: 'company_id', parentTable: 'companies', enforceSameTenant: true, nullable: false },
  { childTable: 'activities', fkColumn: 'employee_id', parentTable: 'users', enforceSameTenant: true, nullable: false },
  { childTable: 'followups', fkColumn: 'tenant_id', parentTable: 'tenants', enforceSameTenant: false, nullable: false },
  { childTable: 'followups', fkColumn: 'lead_id', parentTable: 'leads', enforceSameTenant: true, nullable: false },
  { childTable: 'followups', fkColumn: 'company_id', parentTable: 'companies', enforceSameTenant: true, nullable: false },
  { childTable: 'followups', fkColumn: 'assigned_to', parentTable: 'users', enforceSameTenant: true, nullable: false },
  { childTable: 'tasks', fkColumn: 'tenant_id', parentTable: 'tenants', enforceSameTenant: false, nullable: false },
  { childTable: 'tasks', fkColumn: 'lead_id', parentTable: 'leads', enforceSameTenant: true, nullable: true },
  { childTable: 'tasks', fkColumn: 'assigned_to', parentTable: 'users', enforceSameTenant: true, nullable: false },
  { childTable: 'notifications', fkColumn: 'tenant_id', parentTable: 'tenants', enforceSameTenant: false, nullable: false },
  { childTable: 'notifications', fkColumn: 'user_id', parentTable: 'users', enforceSameTenant: true, nullable: false },
  { childTable: 'notifications', fkColumn: 'lead_id', parentTable: 'leads', enforceSameTenant: true, nullable: true },
  { childTable: 'audit_logs', fkColumn: 'tenant_id', parentTable: 'tenants', enforceSameTenant: false, nullable: false },
  { childTable: 'import_archives', fkColumn: 'tenant_id', parentTable: 'tenants', enforceSameTenant: false, nullable: false },
  { childTable: 'import_archives', fkColumn: 'imported_lead_id', parentTable: 'leads', enforceSameTenant: true, nullable: true },
];

export function findSourceOrphanRecords(sourceData: SourceDataMap): string[] {
  const parentMaps = new Map<SourceTableName, Map<string, Record<string, any>>>();
  for (const table of SOURCE_TABLES) {
    const map = new Map<string, Record<string, any>>();
    for (const row of sourceData[table]) {
      if (row.id !== null && row.id !== undefined && String(row.id).trim() !== '') {
        map.set(String(row.id), row);
      }
    }
    parentMaps.set(table, map);
  }

  const orphans: string[] = [];
  for (const fk of SOURCE_FOREIGN_KEYS) {
    const parents = parentMaps.get(fk.parentTable)!;
    for (const row of sourceData[fk.childTable]) {
      const fkVal = row[fk.fkColumn];
      if (fkVal === null || fkVal === undefined) {
        if (!fk.nullable) {
          orphans.push(
            `${fk.childTable} row id=${row.id} is missing required FK ${fk.fkColumn} (must reference ${fk.parentTable})`
          );
        }
        continue;
      }
      if (typeof fkVal === 'string' && fkVal.trim() === '') {
        orphans.push(
          `${fk.childTable} row id=${row.id} has empty string "" in ${
            fk.nullable ? 'nullable' : 'required'
          } UUID FK ${fk.fkColumn} (must be UUID or SQL NULL)`
        );
        continue;
      }
      const parent = parents.get(String(fkVal));
      if (!parent) {
        orphans.push(
          `${fk.childTable} row id=${row.id} has orphan ${fk.fkColumn}=${fkVal} (missing in ${fk.parentTable})`
        );
      } else if (fk.enforceSameTenant && String(parent.tenant_id) !== String(row.tenant_id)) {
        orphans.push(
          `${fk.childTable} row id=${row.id} (tenant=${row.tenant_id}) references ${fk.parentTable} id=${fkVal} in different tenant=${parent.tenant_id}`
        );
      }
    }
  }
  return orphans;
}

const DATE_YMD_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function isValidYmd(raw: string): boolean {
  const m = DATE_YMD_RE.exec(raw);
  if (!m) return false;
  return isValidCalendarDateTime(Number(m[1]), Number(m[2]), Number(m[3]), 0, 0, 0);
}

const BOOLEAN_COLUMNS_BY_TABLE: Partial<Record<SourceTableName, readonly string[]>> = {
  permissions: ['allowed'],
  users: ['is_active', 'is_demo'],
  business_categories: ['is_active'],
  services: ['is_active'],
  lead_sources: ['is_active'],
  lost_reasons: ['is_active'],
  companies: ['is_demo'],
  leads: ['needs_review', 'is_demo'],
  activities: ['is_demo'],
  followups: ['is_demo'],
  notifications: ['is_read'],
  import_archives: ['needs_review'],
};

/**
 * Validates non-timestamp source field formats pre-flight:
 * strict booleans, legacy task statuses, JSONB text, numeric/integer fields, and DATE formats.
 */
export function validateSourceFieldFormats(sourceData: SourceDataMap): string[] {
  const issues: string[] = [];

  for (const table of SOURCE_TABLES) {
    const boolCols = BOOLEAN_COLUMNS_BY_TABLE[table] ?? [];
    for (const row of sourceData[table]) {
      if (row.id === null || row.id === undefined || (typeof row.id === 'string' && row.id.trim() === '')) {
        issues.push(`${table}: row missing primary key id (${JSON.stringify(row.id)})`);
      }

      for (const col of boolCols) {
        try {
          toBool(row[col], { table, column: col, rowId: row.id });
        } catch (err: any) {
          issues.push(err.message);
        }
      }

      if (table === 'tenants') {
        try {
          toJsonb(row.notification_prefs_json, {
            table: 'tenants',
            column: 'notification_prefs_json',
            rowId: row.id,
          });
        } catch (err: any) {
          issues.push(err.message);
        }
      }

      if (table === 'import_archives') {
        try {
          toJsonb(row.raw_data_json, {
            table: 'import_archives',
            column: 'raw_data_json',
            rowId: row.id,
          });
        } catch (err: any) {
          issues.push(err.message);
        }
        const idxVal = row.row_index;
        if (
          idxVal === null ||
          idxVal === undefined ||
          (typeof idxVal === 'string' && idxVal.trim() === '') ||
          typeof idxVal === 'boolean' ||
          !Number.isInteger(Number(idxVal))
        ) {
          issues.push(`import_archives[${row.id}].row_index: invalid integer ${JSON.stringify(idxVal)}`);
        }
      }

      if (table === 'leads') {
        const dv = row.deal_value;
        if (dv !== null && dv !== undefined) {
          if (typeof dv === 'string' && dv.trim() === '') {
            issues.push(`leads[${row.id}].deal_value: empty string "" is invalid for nullable numeric column`);
          } else if (typeof dv === 'boolean' || !Number.isFinite(Number(dv))) {
            issues.push(`leads[${row.id}].deal_value: invalid numeric value ${JSON.stringify(dv)}`);
          }
        }
        if (typeof row.contact_date !== 'string' || !isValidYmd(row.contact_date.trim())) {
          issues.push(`leads[${row.id}].contact_date: invalid required DATE ${JSON.stringify(row.contact_date)}`);
        }
        for (const optDate of ['last_followup_at', 'next_followup_date', 'conversion_date', 'closure_date']) {
          const val = row[optDate];
          if (val !== null && val !== undefined && val !== '') {
            if (typeof val !== 'string' || !isValidYmd(val)) {
              issues.push(`leads[${row.id}].${optDate}: invalid DATE ${JSON.stringify(val)}`);
            }
          }
        }
      }

      if (table === 'followups') {
        if (typeof row.scheduled_date !== 'string' || !isValidYmd(row.scheduled_date.trim())) {
          issues.push(
            `followups[${row.id}].scheduled_date: invalid required DATE ${JSON.stringify(row.scheduled_date)}`
          );
        }
        const rem = row.reminder_minutes;
        if (
          rem === null ||
          rem === undefined ||
          (typeof rem === 'string' && rem.trim() === '') ||
          typeof rem === 'boolean' ||
          !Number.isInteger(Number(rem))
        ) {
          issues.push(
            `followups[${row.id}].reminder_minutes: invalid integer ${JSON.stringify(rem)}`
          );
        }
      }

      if (table === 'tasks') {
        try {
          mapLegacyTaskStatus(row.status, { table: 'tasks', column: 'status', rowId: row.id });
        } catch (err: any) {
          issues.push(err.message);
        }
        if (row.due_date !== null && row.due_date !== undefined && row.due_date !== '') {
          if (typeof row.due_date !== 'string' || !isValidYmd(row.due_date)) {
            issues.push(`tasks[${row.id}].due_date: invalid DATE ${JSON.stringify(row.due_date)}`);
          }
        }
      }
    }
  }

  return issues;
}

export async function checkPostgresOrphanRecords(
  executor: QueryExecutor,
  importedTenantIds: string[]
): Promise<string[]> {
  if (importedTenantIds.length === 0) return [];
  const orphans: string[] = [];

  for (const fk of SOURCE_FOREIGN_KEYS) {
    const tenantCondition = fk.enforceSameTenant ? `OR p.tenant_id <> c.tenant_id` : '';
    const res = await executor.query<{
      child_id: string;
      fk_val: string;
      child_tenant: string;
      parent_tenant: string | null;
    }>(
      `SELECT c.id::text AS child_id,
              c."${fk.fkColumn}"::text AS fk_val,
              c.tenant_id::text AS child_tenant,
              ${fk.parentTable === 'tenants' ? 'NULL::text' : 'p.tenant_id::text'} AS parent_tenant
       FROM "${fk.childTable}" c
       LEFT JOIN "${fk.parentTable}" p ON p.id = c."${fk.fkColumn}"
       WHERE c.tenant_id = ANY($1::uuid[])
         AND c."${fk.fkColumn}" IS NOT NULL
         AND (p.id IS NULL ${tenantCondition})`,
      [importedTenantIds]
    );
    for (const r of res.rows) {
      if (r.parent_tenant && r.parent_tenant !== r.child_tenant) {
        orphans.push(
          `PostgreSQL cross-tenant FK violation on ${fk.childTable} id=${r.child_id} (${fk.fkColumn}=${r.fk_val}, tenant=${r.child_tenant} vs ${fk.parentTable}.tenant=${r.parent_tenant})`
        );
      } else {
        orphans.push(
          `PostgreSQL orphan FK on ${fk.childTable} id=${r.child_id}: ${fk.fkColumn}=${r.fk_val} missing in ${fk.parentTable}`
        );
      }
    }
  }

  // Also check Proofly tasks.created_by -> users.id and task_assignments FKs
  const taskCreatorRes = await executor.query<{ child_id: string; fk_val: string }>(
    `SELECT t.id::text AS child_id, t.created_by::text AS fk_val
     FROM tasks t
     LEFT JOIN users u ON u.id = t.created_by
     WHERE t.tenant_id = ANY($1::uuid[])
       AND t.created_by IS NOT NULL
       AND (u.id IS NULL OR u.tenant_id <> t.tenant_id)`,
    [importedTenantIds]
  );
  for (const r of taskCreatorRes.rows) {
    orphans.push(
      `PostgreSQL orphan FK on tasks id=${r.child_id}: created_by=${r.fk_val} missing or cross-tenant in users`
    );
  }

  for (const taFk of [
    { col: 'task_id', parent: 'tasks' },
    { col: 'assigned_to', parent: 'users' },
    { col: 'assigned_by', parent: 'users' },
  ] as const) {
    const taRes = await executor.query<{ child_id: string; fk_val: string }>(
      `SELECT ta.id::text AS child_id, ta."${taFk.col}"::text AS fk_val
       FROM task_assignments ta
       LEFT JOIN "${taFk.parent}" p ON p.id = ta."${taFk.col}"
       WHERE ta.tenant_id = ANY($1::uuid[])
         AND (p.id IS NULL OR p.tenant_id <> ta.tenant_id)`,
      [importedTenantIds]
    );
    for (const r of taRes.rows) {
      orphans.push(
        `PostgreSQL orphan FK on task_assignments id=${r.child_id}: ${taFk.col}=${r.fk_val} missing or cross-tenant in ${taFk.parent}`
      );
    }
  }

  return orphans;
}

export async function checkPreImportConflicts(
  executor: QueryExecutor,
  sourceData: SourceDataMap
): Promise<void> {
  const conflicts: string[] = [];

  // 1. Source internal PK and unique-key checks
  for (const table of SOURCE_TABLES) {
    const seenIds = new Set<string>();
    const dupIds: string[] = [];
    for (const row of sourceData[table]) {
      const id = String(row.id);
      if (seenIds.has(id)) dupIds.push(id);
      seenIds.add(id);
    }
    if (dupIds.length > 0) {
      conflicts.push(`Source SQLite ${table} contains duplicate primary key(s): ${dupIds.join(', ')}`);
    }
  }

  const checkSourceUnique = (
    table: SourceTableName,
    label: string,
    keyFn: (row: Record<string, any>) => string
  ) => {
    const seen = new Set<string>();
    const dups: string[] = [];
    for (const row of sourceData[table]) {
      const k = keyFn(row);
      if (seen.has(k)) dups.push(k);
      seen.add(k);
    }
    if (dups.length > 0) {
      conflicts.push(`Source SQLite ${table} contains duplicate ${label}: ${dups.join(', ')}`);
    }
  };
  checkSourceUnique('roles', '(tenant_id, name)', (r) => `${r.tenant_id}:${r.name}`);
  checkSourceUnique('permissions', '(role_id, permission_key)', (r) => `${r.role_id}:${r.permission_key}`);
  checkSourceUnique('users', '(tenant_id, email)', (r) => `${r.tenant_id}:${r.email}`);

  // 2. Destination PostgreSQL PK conflicts on all 17 tables
  for (const table of SOURCE_TABLES) {
    const ids = Array.from(new Set(sourceData[table].map((r) => String(r.id))));
    if (ids.length === 0) continue;
    const res = await executor.query<{ id: string }>(
      `SELECT id::text AS id FROM "${table}" WHERE id = ANY($1::uuid[])`,
      [ids]
    );
    if (res.rows.length > 0) {
      const existing = res.rows.map((r) => r.id);
      conflicts.push(
        `Destination table "${table}" already contains ${existing.length} conflicting primary key(s): ${existing.join(', ')}`
      );
    }
  }

  // 3. Destination PostgreSQL unique-key conflicts
  if (sourceData.roles.length > 0) {
    const res = await executor.query<{ id: string; tenant_id: string; name: string }>(
      `SELECT r.id::text AS id, r.tenant_id::text AS tenant_id, r.name
       FROM roles r
       JOIN UNNEST($1::uuid[], $2::text[]) AS s(tenant_id, name)
         ON r.tenant_id = s.tenant_id AND r.name = s.name`,
      [
        sourceData.roles.map((r) => String(r.tenant_id)),
        sourceData.roles.map((r) => String(r.name)),
      ]
    );
    if (res.rows.length > 0) {
      conflicts.push(
        `Destination table "roles" has unique (tenant_id, name) conflict(s): ${res.rows
          .map((r) => `id=${r.id} (${r.tenant_id}/${r.name})`)
          .join(', ')}`
      );
    }
  }

  if (sourceData.permissions.length > 0) {
    const res = await executor.query<{ id: string; role_id: string; permission_key: string }>(
      `SELECT p.id::text AS id, p.role_id::text AS role_id, p.permission_key
       FROM permissions p
       JOIN UNNEST($1::uuid[], $2::text[]) AS s(role_id, permission_key)
         ON p.role_id = s.role_id AND p.permission_key = s.permission_key`,
      [
        sourceData.permissions.map((r) => String(r.role_id)),
        sourceData.permissions.map((r) => String(r.permission_key)),
      ]
    );
    if (res.rows.length > 0) {
      conflicts.push(
        `Destination table "permissions" has unique (role_id, permission_key) conflict(s): ${res.rows
          .map((r) => `id=${r.id} (${r.role_id}/${r.permission_key})`)
          .join(', ')}`
      );
    }
  }

  if (sourceData.users.length > 0) {
    const res = await executor.query<{ id: string; tenant_id: string; email: string }>(
      `SELECT u.id::text AS id, u.tenant_id::text AS tenant_id, u.email
       FROM users u
       JOIN UNNEST($1::uuid[], $2::text[]) AS s(tenant_id, email)
         ON u.tenant_id = s.tenant_id AND u.email = s.email`,
      [
        sourceData.users.map((r) => String(r.tenant_id)),
        sourceData.users.map((r) => String(r.email)),
      ]
    );
    if (res.rows.length > 0) {
      conflicts.push(
        `Destination table "users" has unique (tenant_id, email) conflict(s): ${res.rows
          .map((r) => `id=${r.id} (${r.tenant_id}/${r.email})`)
          .join(', ')}`
      );
    }
  }

  if (conflicts.length > 0) {
    throw new Error(
      `Pre-import conflict check aborted migration (${conflicts.length} conflict group(s)):\n- ${conflicts.join(
        '\n- '
      )}`
    );
  }
}

export function deepJsonEqual(a: unknown, b: unknown): boolean {
  const parseIfString = (v: unknown): unknown => {
    if (v === null) return null;
    if (typeof v !== 'string') return v;
    const trimmed = v.trim();
    if (!trimmed) return {};
    return JSON.parse(trimmed);
  };

  if (a === undefined || b === undefined) return false;

  let valA: unknown;
  let valB: unknown;
  try {
    valA = parseIfString(a);
    valB = parseIfString(b);
  } catch {
    return false;
  }

  const eq = (x: unknown, y: unknown): boolean => {
    if (Object.is(x, y)) return true;
    if (x === null || y === null || typeof x !== typeof y) return false;
    if (Array.isArray(x) || Array.isArray(y)) {
      if (!Array.isArray(x) || !Array.isArray(y) || x.length !== y.length) return false;
      return x.every((item, idx) => eq(item, y[idx]));
    }
    if (typeof x === 'object' && typeof y === 'object') {
      const objX = x as Record<string, unknown>;
      const objY = y as Record<string, unknown>;
      const keysX = Object.keys(objX).sort();
      const keysY = Object.keys(objY).sort();
      if (keysX.length !== keysY.length) return false;
      return keysX.every((k, idx) => k === keysY[idx] && eq(objX[k], objY[k]));
    }
    return false;
  };

  return eq(valA, valB);
}

const ISO_FRAC_EXTRACT_RE = /^\d{4}-\d{2}-\d{2}[Tt ]\d{2}:\d{2}:\d{2}(?:\.(\d{1,6}))?/;

function parseEpochMicrosecondsIfIsoString(val: unknown): bigint | null {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  const ms = Date.parse(trimmed);
  if (!Number.isFinite(ms)) return null;
  const fracMatch = ISO_FRAC_EXTRACT_RE.exec(trimmed);
  const padded = (fracMatch?.[1] || '').padEnd(6, '0');
  const subMsMicros = Number(padded.slice(3, 6));
  return BigInt(ms) * 1000n + BigInt(subMsMicros);
}

/**
 * Compares PostgreSQL TIMESTAMPTZ values against expected ISO instants.
 *
 * Precision note: PostgreSQL TIMESTAMPTZ stores microsecond (10^-6s) resolution,
 * whereas `node-postgres` parses OID 1184 into JS `Date` instances with millisecond
 * (10^-3s) precision, truncating sub-millisecond digits (places 4-6). When both values
 * are ISO strings carrying fractional digits, full 6-digit microsecond equality is checked;
 * when PostgreSQL returns a JS `Date`, comparison operates at millisecond resolution.
 */
function sameInstant(pgVal: unknown, expectedIso: string | null): boolean {
  if (expectedIso === null) return pgVal === null || pgVal === undefined;
  if (pgVal === null || pgVal === undefined) return false;

  if (typeof pgVal === 'string') {
    const pgMicros = parseEpochMicrosecondsIfIsoString(pgVal);
    const expMicros = parseEpochMicrosecondsIfIsoString(expectedIso);
    if (pgMicros !== null && expMicros !== null) {
      return pgMicros === expMicros;
    }
  }

  const pgMs = pgVal instanceof Date ? pgVal.getTime() : Date.parse(String(pgVal));
  const expMs = Date.parse(expectedIso);
  return Number.isFinite(pgMs) && Number.isFinite(expMs) && pgMs === expMs;
}

function normalizeDateString(val: unknown): string | null {
  if (val === null || val === undefined || val === '') return null;
  if (val instanceof Date) return val.toISOString().slice(0, 10);
  const s = String(val).trim();
  return s.length >= 10 ? s.slice(0, 10) : s;
}

function sameNullableValue(pgVal: unknown, expected: unknown): boolean {
  const normPg = pgVal === undefined ? null : pgVal;
  const normExp = expected === undefined ? null : expected;
  if (normPg === null && normExp === null) return true;
  if (normPg === null || normExp === null) return false;
  return String(normPg) === String(normExp);
}

function sameNullableNumber(pgVal: unknown, expected: unknown): boolean {
  const normPg = pgVal === undefined ? null : pgVal;
  const normExp = expected === undefined ? null : expected;
  if (normPg === null && normExp === null) return true;
  if (normPg === null || normExp === null) return false;
  if (typeof normPg === 'string' && normPg.trim() === '') return false;
  if (typeof normExp === 'string' && normExp.trim() === '') return false;
  const numPg = Number(normPg);
  const numExp = Number(normExp);
  return Number.isFinite(numPg) && Number.isFinite(numExp) && numPg === numExp;
}

export async function fetchDestinationData(
  executor: QueryExecutor,
  importedTenantIds: string[]
): Promise<SourceDataMap> {
  const result = {} as SourceDataMap;
  for (const table of SOURCE_TABLES) {
    if (importedTenantIds.length === 0) {
      result[table] = [];
      continue;
    }
    if (table === 'tenants') {
      const res = await executor.query<Record<string, any>>(
        `SELECT * FROM tenants WHERE id = ANY($1::uuid[])`,
        [importedTenantIds]
      );
      result[table] = res.rows;
    } else {
      const res = await executor.query<Record<string, any>>(
        `SELECT * FROM "${table}" WHERE tenant_id = ANY($1::uuid[])`,
        [importedTenantIds]
      );
      result[table] = res.rows;
    }
  }
  return result;
}

export function validateSourceToDestinationParity(params: {
  sourceData: SourceDataMap;
  destinationData: SourceDataMap;
  importedTenantIds: string[];
  sourceTimezone?: string;
}): string[] {
  const { sourceData, destinationData, importedTenantIds, sourceTimezone } = params;
  const errors: string[] = [];

  const checkEqual = (
    table: SourceTableName,
    rowId: string,
    field: string,
    actual: unknown,
    expected: unknown,
    note?: string
  ) => {
    if (!sameNullableValue(actual, expected)) {
      errors.push(
        `${table}[${rowId}].${field}${note ? ` (${note})` : ''}: expected=${JSON.stringify(
          expected
        )}, actual=${JSON.stringify(actual)}`
      );
    }
  };

  const checkBool = (table: SourceTableName, rowId: string, field: string, actual: unknown, expected: boolean) => {
    if (Boolean(actual) !== expected || typeof actual !== 'boolean') {
      errors.push(
        `${table}[${rowId}].${field}: expected boolean ${expected}, actual=${JSON.stringify(actual)}`
      );
    }
  };

  const checkTs = (
    table: SourceTableName,
    rowId: string,
    field: string,
    actual: unknown,
    rawSource: unknown,
    note?: string
  ) => {
    const expectedIso = toTimestamptz(rawSource, {
      table,
      column: field,
      rowId,
      sourceTimezone,
    });
    if (!sameInstant(actual, expectedIso)) {
      errors.push(
        `${table}[${rowId}].${field}${note ? ` (${note})` : ''}: expected instant ${expectedIso}, actual=${JSON.stringify(
          actual
        )}`
      );
    }
  };

  // 1. Exact primary-key coverage and row counts across all 17 tables
  for (const table of SOURCE_TABLES) {
    const srcRows = sourceData[table];
    const pgRows = destinationData[table];
    const uniqueSrcIds = new Set(srcRows.map((r) => String(r.id)));
    if (uniqueSrcIds.size !== srcRows.length) {
      errors.push(`${table}: duplicate primary key detected in source rows (${srcRows.length} rows vs ${uniqueSrcIds.size} unique IDs).`);
    }

    const pgById = new Map(pgRows.map((r) => [String(r.id), r]));
    const missingIds: string[] = [];
    for (const id of uniqueSrcIds) {
      if (!pgById.has(id)) missingIds.push(id);
    }
    if (missingIds.length > 0) {
      errors.push(`${table}: missing ${missingIds.length} source primary key(s) in PostgreSQL: ${missingIds.join(', ')}`);
    }

    if (table === 'permissions') {
      const srcLegacy = srcRows.filter((r) => !String(r.permission_key).startsWith('proofly.'));
      const pgLegacy = pgRows.filter((r) => !String(r.permission_key).startsWith('proofly.'));
      const pgProofly = pgRows.filter((r) => String(r.permission_key).startsWith('proofly.'));

      if (pgLegacy.length !== srcLegacy.length) {
        errors.push(
          `permissions (legacy): exact row count mismatch SQLite=${srcLegacy.length}, PostgreSQL=${pgLegacy.length}`
        );
      }

      const expectedProoflyCount = importedTenantIds.length * 54;
      if (pgProofly.length !== expectedProoflyCount) {
        errors.push(
          `permissions (proofly.*): exact row count mismatch expected=${expectedProoflyCount} (54 per tenant), PostgreSQL=${pgProofly.length}`
        );
      }

      const expectedTotal = srcLegacy.length + expectedProoflyCount;
      if (pgRows.length !== expectedTotal) {
        errors.push(
          `permissions (total): exact row count mismatch expected=${expectedTotal} (${srcLegacy.length} legacy + ${expectedProoflyCount} proofly.*), PostgreSQL=${pgRows.length}`
        );
      }

      // Compare every imported SQLite permission pair (role_id, permission_key, allowed)
      const pgPairMap = new Map(pgRows.map((p) => [`${p.role_id}:${p.permission_key}`, p]));
      for (const s of srcRows) {
        const pairKey = `${s.role_id}:${s.permission_key}`;
        const p = pgPairMap.get(pairKey);
        if (!p) {
          errors.push(`permissions[${s.id}]: missing permission pair (${pairKey}) in PostgreSQL`);
          continue;
        }
        checkEqual('permissions', String(s.id), 'id', p.id, s.id);
        checkEqual('permissions', String(s.id), 'tenant_id', p.tenant_id, s.tenant_id);
        checkBool('permissions', String(s.id), 'allowed', p.allowed, toBool(s.allowed));
      }
      continue;
    }

    if (pgRows.length !== srcRows.length) {
      errors.push(`${table}: exact row count mismatch SQLite=${srcRows.length}, PostgreSQL=${pgRows.length}`);
    }

    const extraIds = pgRows.filter((r) => !uniqueSrcIds.has(String(r.id))).map((r) => String(r.id));
    if (extraIds.length > 0) {
      errors.push(`${table}: unexpected extra row(s) in PostgreSQL for imported tenant(s): ${extraIds.join(', ')}`);
    }

    // 2. Per-table field-by-field verification (accounting for transformations, generated defaults, JSONB, nulls)
    for (const s of srcRows) {
      const id = String(s.id);
      const p = pgById.get(id);
      if (!p) continue;

      switch (table) {
        case 'tenants': {
          for (const col of [
            'name', 'tagline', 'founder_name', 'email', 'phone_primary', 'phone_secondary',
            'website', 'address', 'currency', 'currency_symbol', 'timezone', 'date_format', 'logo_path',
          ]) {
            checkEqual(table, id, col, p[col], s[col]);
          }
          const expectedJson = toJsonb(s.notification_prefs_json, {
            table,
            column: 'notification_prefs_json',
            rowId: id,
          });
          if (!deepJsonEqual(p.notification_prefs_json, expectedJson)) {
            errors.push(`${table}[${id}].notification_prefs_json: parsed JSON structure mismatch`);
          }
          checkTs(table, id, 'created_at', p.created_at, s.created_at);
          checkTs(table, id, 'deleted_at', p.deleted_at, s.deleted_at);
          break;
        }
        case 'roles': {
          for (const col of ['tenant_id', 'name', 'description']) checkEqual(table, id, col, p[col], s[col]);
          checkTs(table, id, 'created_at', p.created_at, s.created_at);
          break;
        }
        case 'users': {
          for (const col of [
            'tenant_id', 'role_id', 'name', 'email', 'phone', 'role', 'designation', 'password_hash', 'avatar_color',
          ]) {
            checkEqual(table, id, col, p[col], s[col]);
          }
          checkBool(table, id, 'is_active', p.is_active, toBool(s.is_active));
          checkBool(table, id, 'is_demo', p.is_demo, toBool(s.is_demo));
          checkTs(table, id, 'created_at', p.created_at, s.created_at);
          checkTs(table, id, 'deleted_at', p.deleted_at, s.deleted_at);
          break;
        }
        case 'business_categories':
        case 'lead_sources':
        case 'lost_reasons': {
          checkEqual(table, id, 'tenant_id', p.tenant_id, s.tenant_id);
          checkEqual(table, id, 'name', p.name, s.name);
          checkBool(table, id, 'is_active', p.is_active, toBool(s.is_active));
          checkTs(table, id, 'created_at', p.created_at, s.created_at);
          break;
        }
        case 'services': {
          checkEqual(table, id, 'tenant_id', p.tenant_id, s.tenant_id);
          checkEqual(table, id, 'name', p.name, s.name);
          checkEqual(table, id, 'description', p.description, s.description);
          checkBool(table, id, 'is_active', p.is_active, toBool(s.is_active));
          checkTs(table, id, 'created_at', p.created_at, s.created_at);
          break;
        }
        case 'companies': {
          for (const col of [
            'tenant_id', 'name', 'business_category', 'general_phone', 'general_email', 'website', 'address', 'notes',
          ]) {
            checkEqual(table, id, col, p[col], s[col]);
          }
          checkBool(table, id, 'is_demo', p.is_demo, toBool(s.is_demo));
          checkTs(table, id, 'created_at', p.created_at, s.created_at);
          checkTs(table, id, 'deleted_at', p.deleted_at, s.deleted_at);
          break;
        }
        case 'leads': {
          for (const col of [
            'tenant_id', 'company_id', 'title', 'contact_person', 'phone_number', 'whatsapp_number',
            'whatsapp_availability', 'email', 'lead_source', 'priority', 'status', 'assigned_to',
            'created_by', 'review_note', 'notes',
          ]) {
            checkEqual(table, id, col, p[col], s[col]);
          }
          // Legitimate empty-string -> NULL conversions on optional date/text fields
          for (const dateCol of ['contact_date', 'last_followup_at', 'next_followup_date', 'conversion_date', 'closure_date']) {
            const expectedDate = normalizeDateString(s[dateCol] || null);
            const actualDate = normalizeDateString(p[dateCol]);
            checkEqual(table, id, dateCol, actualDate, expectedDate, 'DATE/null normalization');
          }
          checkEqual(table, id, 'next_followup_time', p.next_followup_time, s.next_followup_time || null, 'null normalization');
          checkEqual(table, id, 'lost_reason', p.lost_reason, s.lost_reason || null, 'null normalization');
          if (!sameNullableNumber(p.deal_value, s.deal_value)) {
            errors.push(`${table}[${id}].deal_value: numeric mismatch SQLite=${s.deal_value}, PostgreSQL=${p.deal_value}`);
          }
          checkBool(table, id, 'needs_review', p.needs_review, toBool(s.needs_review));
          checkBool(table, id, 'is_demo', p.is_demo, toBool(s.is_demo));
          checkTs(table, id, 'created_at', p.created_at, s.created_at);
          checkTs(table, id, 'updated_at', p.updated_at, s.updated_at);
          checkTs(table, id, 'deleted_at', p.deleted_at, s.deleted_at);
          break;
        }
        case 'lead_services': {
          for (const col of ['tenant_id', 'lead_id', 'service_id', 'service_name']) {
            checkEqual(table, id, col, p[col], s[col]);
          }
          checkTs(table, id, 'created_at', p.created_at, s.created_at);
          break;
        }
        case 'activities': {
          for (const col of [
            'tenant_id', 'lead_id', 'company_id', 'employee_id', 'activity_type', 'summary', 'outcome', 'attachment_name',
          ]) {
            checkEqual(table, id, col, p[col], s[col]);
          }
          checkTs(table, id, 'occurred_at', p.occurred_at, s.occurred_at);
          checkBool(table, id, 'is_demo', p.is_demo, toBool(s.is_demo));
          checkTs(table, id, 'created_at', p.created_at, s.created_at);
          checkTs(table, id, 'deleted_at', p.deleted_at, s.deleted_at);
          break;
        }
        case 'followups': {
          for (const col of [
            'tenant_id', 'lead_id', 'company_id', 'assigned_to', 'scheduled_time', 'method', 'purpose', 'status', 'outcome_notes',
          ]) {
            checkEqual(table, id, col, p[col], s[col]);
          }
          checkEqual(
            table,
            id,
            'scheduled_date',
            normalizeDateString(p.scheduled_date),
            normalizeDateString(s.scheduled_date)
          );
          if (!sameNullableNumber(p.reminder_minutes, s.reminder_minutes)) {
            errors.push(`${table}[${id}].reminder_minutes: expected=${s.reminder_minutes}, actual=${p.reminder_minutes}`);
          }
          checkTs(table, id, 'completed_at', p.completed_at, s.completed_at);
          checkBool(table, id, 'is_demo', p.is_demo, toBool(s.is_demo));
          checkTs(table, id, 'created_at', p.created_at, s.created_at);
          checkTs(table, id, 'deleted_at', p.deleted_at, s.deleted_at);
          break;
        }
        case 'tasks': {
          // Original SQLite fields
          for (const col of ['tenant_id', 'lead_id', 'assigned_to', 'title']) {
            checkEqual(table, id, col, p[col], s[col]);
          }
          checkEqual(
            table,
            id,
            'due_date',
            normalizeDateString(p.due_date),
            normalizeDateString(s.due_date || null),
            'DATE/null normalization'
          );
          checkTs(table, id, 'created_at', p.created_at, s.created_at);
          checkTs(table, id, 'deleted_at', p.deleted_at, s.deleted_at);

          // Explicitly transformed field
          const expectedStatus = mapLegacyTaskStatus(s.status);
          checkEqual(table, id, 'status', p.status, expectedStatus, 'transformed legacy status');

          // Migration-generated / defaulted fields (NOT original SQLite columns)
          checkEqual(table, id, 'created_by', p.created_by, s.assigned_to, 'generated from assigned_to');
          checkTs(
            table,
            id,
            'completed_at',
            p.completed_at,
            expectedStatus === 'COMPLETED' ? s.created_at : null,
            'generated for COMPLETED tasks'
          );
          checkTs(table, id, 'updated_at', p.updated_at, s.created_at, 'generated from created_at');
          checkEqual(table, id, 'description', p.description, '', 'generated schema default');
          checkEqual(table, id, 'priority', p.priority, 'Medium', 'generated schema default');
          checkBool(table, id, 'requires_proof', p.requires_proof, true);
          break;
        }
        case 'notifications': {
          for (const col of ['tenant_id', 'user_id', 'type', 'title', 'message', 'lead_id']) {
            checkEqual(table, id, col, p[col], s[col]);
          }
          checkBool(table, id, 'is_read', p.is_read, toBool(s.is_read));
          checkEqual(table, id, 'task_id', p.task_id ?? null, null, 'generated schema default');
          checkTs(table, id, 'created_at', p.created_at, s.created_at);
          break;
        }
        case 'audit_logs': {
          for (const col of ['tenant_id', 'actor_id', 'actor_name', 'action', 'entity_type', 'entity_id', 'details']) {
            checkEqual(table, id, col, p[col], s[col]);
          }
          checkTs(table, id, 'created_at', p.created_at, s.created_at);
          break;
        }
        case 'import_archives': {
          for (const col of [
            'tenant_id', 'batch_id', 'file_name', 'normalized_status', 'whatsapp_availability',
            'review_reason', 'duplicate_warning', 'imported_lead_id',
          ]) {
            checkEqual(table, id, col, p[col], s[col]);
          }
          if (!sameNullableNumber(p.row_index, s.row_index)) {
            errors.push(`${table}[${id}].row_index: expected=${s.row_index}, actual=${p.row_index}`);
          }
          const expectedArchiveJson = toJsonb(s.raw_data_json, {
            table,
            column: 'raw_data_json',
            rowId: id,
          });
          if (!deepJsonEqual(p.raw_data_json, expectedArchiveJson)) {
            errors.push(`${table}[${id}].raw_data_json: parsed JSON structure mismatch`);
          }
          checkBool(table, id, 'needs_review', p.needs_review, toBool(s.needs_review));
          checkTs(table, id, 'created_at', p.created_at, s.created_at);
          break;
        }
      }
    }
  }

  return errors;
}

export const BACKFILL_TASK_ASSIGNMENTS_SQL = `
INSERT INTO task_assignments (id, tenant_id, task_id, assigned_to, assigned_by, assigned_at)
SELECT
  (
    substr(md5(t.id::text || ':init'), 1, 8) || '-' ||
    substr(md5(t.id::text || ':init'), 9, 4) || '-' ||
    '4' || substr(md5(t.id::text || ':init'), 14, 3) || '-' ||
    '8' || substr(md5(t.id::text || ':init'), 18, 3) || '-' ||
    substr(md5(t.id::text || ':init'), 21, 12)
  )::uuid,
  t.tenant_id,
  t.id,
  t.assigned_to,
  COALESCE(t.created_by, t.assigned_to),
  t.created_at
FROM tasks t
WHERE t.tenant_id = ANY($1::uuid[])
  AND NOT EXISTS (
    SELECT 1 FROM task_assignments ta WHERE ta.task_id = t.id
  )
`.trim();

/**
 * Creates initial historical task_assignments rows for migrated legacy SQLite tasks
 * strictly scoped to `importedTenantIds`, preserving any pre-existing assignment history.
 */
export async function backfillTaskAssignmentsForImportedTasks(
  executor: QueryExecutor,
  importedTenantIds: readonly string[]
): Promise<number> {
  const scopedIds = Array.from(new Set(importedTenantIds.map((id) => String(id))));
  if (scopedIds.length === 0) return 0;
  const res = await executor.query(BACKFILL_TASK_ASSIGNMENTS_SQL, [scopedIds]);
  return res.rowCount ?? 0;
}

export async function fetchDestinationTaskAssignments(
  executor: QueryExecutor,
  importedTenantIds: readonly string[]
): Promise<Record<string, any>[]> {
  if (importedTenantIds.length === 0) return [];
  const res = await executor.query<Record<string, any>>(
    `SELECT * FROM task_assignments WHERE tenant_id = ANY($1::uuid[])`,
    [importedTenantIds]
  );
  return res.rows;
}

export function validateTaskAssignmentsParity(params: {
  sourceTasks: Record<string, any>[];
  destinationTaskAssignments: Record<string, any>[];
  sourceTimezone?: string;
}): string[] {
  const { sourceTasks, destinationTaskAssignments, sourceTimezone } = params;
  const errors: string[] = [];
  const byTaskId = new Map<string, Record<string, any>[]>();
  for (const row of destinationTaskAssignments) {
    const tid = String(row.task_id);
    const list = byTaskId.get(tid) ?? [];
    list.push(row);
    byTaskId.set(tid, list);
  }

  for (const task of sourceTasks) {
    const taskId = String(task.id);
    const rows = byTaskId.get(taskId) ?? [];
    if (rows.length === 0) {
      errors.push(
        `task_assignments: migrated task ${taskId} is missing initial assignment history row.`
      );
      continue;
    }

    const activeRows = rows.filter((r) => r.unassigned_at === null || r.unassigned_at === undefined);
    if (activeRows.length !== 1) {
      errors.push(
        `task_assignments: migrated task ${taskId} expected 1 active assignment row, found ${activeRows.length}.`
      );
      continue;
    }

    const active = activeRows[0];
    if (String(active.tenant_id) !== String(task.tenant_id)) {
      errors.push(
        `task_assignments[${active.id}].tenant_id: expected=${task.tenant_id}, actual=${active.tenant_id}`
      );
    }
    if (String(active.assigned_to) !== String(task.assigned_to)) {
      errors.push(
        `task_assignments[${active.id}].assigned_to: expected=${task.assigned_to}, actual=${active.assigned_to}`
      );
    }
    if (!active.assigned_by || String(active.assigned_by).trim() === '') {
      errors.push(`task_assignments[${active.id}].assigned_by: missing required assigned_by`);
    }

    const expectedAssignedAt = toTimestamptz(task.created_at, {
      table: 'tasks',
      column: 'created_at',
      rowId: taskId,
      sourceTimezone,
    });
    if (!sameInstant(active.assigned_at, expectedAssignedAt)) {
      errors.push(
        `task_assignments[${active.id}].assigned_at: expected instant ${expectedAssignedAt}, actual=${JSON.stringify(
          active.assigned_at
        )}`
      );
    }
  }

  return errors;
}

export async function validateFullMigration(params: {
  executor: QueryExecutor;
  sourceData: SourceDataMap;
  importedTenantIds: string[];
  preExistingProoflyByTenant: Map<string, Map<string, boolean>>;
  sourceTimezone?: string;
}): Promise<void> {
  const { executor, sourceData, importedTenantIds, preExistingProoflyByTenant, sourceTimezone } = params;
  const allErrors: string[] = [];

  const destinationData = await fetchDestinationData(executor, importedTenantIds);
  allErrors.push(
    ...validateSourceToDestinationParity({
      sourceData,
      destinationData,
      importedTenantIds,
      sourceTimezone,
    })
  );

  const destinationTaskAssignments = await fetchDestinationTaskAssignments(executor, importedTenantIds);
  allErrors.push(
    ...validateTaskAssignmentsParity({
      sourceTasks: sourceData.tasks,
      destinationTaskAssignments,
      sourceTimezone,
    })
  );

  for (const tenantId of importedTenantIds) {
    try {
      await validateImportedProoflyPermissions(
        executor,
        tenantId,
        preExistingProoflyByTenant.get(tenantId)
      );
    } catch (err: any) {
      allErrors.push(err?.message || `Proofly permission validation failed for tenant ${tenantId}`);
    }
  }

  const pgOrphans = await checkPostgresOrphanRecords(executor, importedTenantIds);
  allErrors.push(...pgOrphans);

  if (allErrors.length > 0) {
    throw new Error(
      `Post-import validation failed before commit (${allErrors.length} mismatch(es)); rolling back transaction:\n- ${allErrors.join(
        '\n- '
      )}`
    );
  }
}
