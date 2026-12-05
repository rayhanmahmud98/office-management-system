import { getDhakaDateString, sanitizeExternalUrl } from './crmRules.ts';
import type {
  AttendanceStatus,
  OfficeSchedule,
  OfficeScheduleDay,
  TaskStatus,
  UserRole,
} from './types.ts';

export const DAY_OF_WEEK_LABELS = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const;

// Confirmed organizational default: Saturday-Thursday working, Friday off (times unset until Admin configures).
export const DEFAULT_WEEKLY_WORKING_PATTERN: Readonly<Record<number, boolean>> = {
  0: true, // Sunday
  1: true, // Monday
  2: true, // Tuesday
  3: true, // Wednesday
  4: true, // Thursday
  5: false, // Friday (weekly holiday)
  6: true, // Saturday
};

export function isValidTimeHHMM(value: string | null | undefined): boolean {
  if (!value) return false;
  return /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(value.trim());
}

export function timeToMinutes(timeStr: string): number {
  const [hh, mm] = timeStr.trim().split(':').map(Number);
  return hh * 60 + mm;
}

export function addMinutesToTimeHHMM(timeStr: string, deltaMinutes: number): string {
  const total = Math.max(0, Math.min(23 * 60 + 59, timeToMinutes(timeStr) + deltaMinutes));
  const hh = String(Math.floor(total / 60)).padStart(2, '0');
  const mm = String(total % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

/**
 * Validates Admin-configured 7-day office schedule rules.
 * Ensures no invalid time ranges, negative grace periods, or illogical half-day cutoffs.
 */
export function validateScheduleDays(days: OfficeScheduleDay[]): { valid: boolean; error?: string } {
  if (!Array.isArray(days) || days.length !== 7) {
    return { valid: false, error: 'Office schedule must specify rules for all 7 days (Sunday-Saturday).' };
  }

  const seenDays = new Set<number>();
  let workingDayCount = 0;

  for (const d of days) {
    if (!Number.isInteger(d.dayOfWeek) || d.dayOfWeek < 0 || d.dayOfWeek > 6) {
      return { valid: false, error: 'Invalid dayOfWeek value (must be 0..6).' };
    }
    if (seenDays.has(d.dayOfWeek)) {
      return { valid: false, error: `Duplicate rule for ${DAY_OF_WEEK_LABELS[d.dayOfWeek]}.` };
    }
    seenDays.add(d.dayOfWeek);

    if (!d.isWorkingDay) {
      continue;
    }

    workingDayCount += 1;
    const label = DAY_OF_WEEK_LABELS[d.dayOfWeek];

    if (!isValidTimeHHMM(d.startTime) || !isValidTimeHHMM(d.endTime)) {
      return { valid: false, error: `${label}: valid startTime and endTime (HH:MM) are required.` };
    }
    const startMin = timeToMinutes(d.startTime!);
    const endMin = timeToMinutes(d.endTime!);
    if (endMin <= startMin) {
      return { valid: false, error: `${label}: closing time must be after start time.` };
    }

    const grace = Number(d.lateGraceMinutes ?? 0);
    if (!Number.isInteger(grace) || grace < 0 || grace > 240) {
      return { valid: false, error: `${label}: late grace minutes must be an integer between 0 and 240.` };
    }

    if (!isValidTimeHHMM(d.halfDayCutoffTime)) {
      return { valid: false, error: `${label}: valid halfDayCutoffTime (HH:MM) is required.` };
    }
    const halfMin = timeToMinutes(d.halfDayCutoffTime!);
    if (halfMin < startMin + grace || halfMin > endMin) {
      return {
        valid: false,
        error: `${label}: half-day cutoff must be between grace deadline (${addMinutesToTimeHHMM(d.startTime!, grace)}) and closing time.`,
      };
    }

    if (d.minHalfDayMinutes !== null && d.minHalfDayMinutes !== undefined) {
      if (!Number.isInteger(d.minHalfDayMinutes) || d.minHalfDayMinutes <= 0 || d.minHalfDayMinutes > endMin - startMin) {
        return {
          valid: false,
          error: `${label}: minimum half-day duration must be between 1 and total shift minutes.`,
        };
      }
    }
  }

  if (workingDayCount === 0) {
    return { valid: false, error: 'At least one working day must be enabled in the weekly schedule.' };
  }

  return { valid: true };
}

/**
 * Classifies an employee check-in using the database-driven office schedule rule for that day.
 */
export function classifyCheckInStatus(
  arrivalTimeHHMM: string,
  dayRule: OfficeScheduleDay
): 'PRESENT' | 'LATE' | 'HALF_DAY' {
  if (!dayRule.isWorkingDay || !dayRule.startTime || !dayRule.halfDayCutoffTime) {
    throw new Error('Cannot classify check-in against a non-working or unconfigured day rule.');
  }
  const arrivalMin = timeToMinutes(arrivalTimeHHMM);
  const startMin = timeToMinutes(dayRule.startTime);
  const graceDeadline = startMin + Number(dayRule.lateGraceMinutes || 0);
  const halfDayCutoff = timeToMinutes(dayRule.halfDayCutoffTime);

  if (arrivalMin <= graceDeadline) {
    return 'PRESENT';
  }
  if (arrivalMin > halfDayCutoff) {
    return 'HALF_DAY';
  }
  return 'LATE';
}

/**
 * Evaluates whether an early check-out converts PRESENT/LATE into HALF_DAY.
 */
export function evaluateCheckOutStatus(
  currentStatus: AttendanceStatus,
  workedMinutes: number,
  dayRule: OfficeScheduleDay | null
): AttendanceStatus {
  if (
    dayRule &&
    dayRule.minHalfDayMinutes !== null &&
    dayRule.minHalfDayMinutes !== undefined &&
    workedMinutes < dayRule.minHalfDayMinutes &&
    (currentStatus === 'PRESENT' || currentStatus === 'LATE')
  ) {
    return 'HALF_DAY';
  }
  return currentStatus;
}

export function getAttendanceCredit(status: AttendanceStatus): number {
  switch (status) {
    case 'PRESENT':
    case 'LATE':
      return 1;
    case 'HALF_DAY':
      return 0.5;
    case 'ABSENT':
    case 'LEAVE':
    default:
      return 0;
  }
}

export function calculateAttendancePercentage(
  attendanceCredit: number,
  scheduledWorkingDays: number,
  approvedLeaveDays: number
): { eligibleWorkingDays: number; attendancePercentage: number } {
  const eligibleWorkingDays = Math.max(0, scheduledWorkingDays - approvedLeaveDays);
  if (eligibleWorkingDays <= 0) {
    return { eligibleWorkingDays: 0, attendancePercentage: 0 };
  }
  const pct = Number(((attendanceCredit / eligibleWorkingDays) * 100).toFixed(1));
  return { eligibleWorkingDays, attendancePercentage: pct };
}

/**
 * Resolves the schedule version in effect for a specific YYYY-MM-DD date.
 */
export function getScheduleForDate(
  dateStr: string,
  schedulesDesc: OfficeSchedule[]
): OfficeSchedule | null {
  for (const s of schedulesDesc) {
    if (s.effectiveFromDate <= dateStr) {
      return s;
    }
  }
  return null;
}

/**
 * Counts scheduled working days in [startDate, endDate] (inclusive YYYY-MM-DD in Asia/Dhaka),
 * honoring historical effective schedule versions and falling back to Saturday-Thursday when unconfigured.
 */
export function countScheduledWorkingDays(
  startDate: string,
  endDate: string,
  schedulesAscOrDesc: OfficeSchedule[]
): number {
  if (!startDate || !endDate || startDate > endDate) return 0;
  const schedulesDesc = [...schedulesAscOrDesc].sort((a, b) =>
    b.effectiveFromDate.localeCompare(a.effectiveFromDate)
  );

  let count = 0;
  const [sy, sm, sd] = startDate.split('-').map(Number);
  const [ey, em, ed] = endDate.split('-').map(Number);
  const cur = new Date(Date.UTC(sy, sm - 1, sd));
  const end = new Date(Date.UTC(ey, em - 1, ed));

  while (cur.getTime() <= end.getTime()) {
    const dateStr = cur.toISOString().slice(0, 10);
    const dow = cur.getUTCDay();
    const activeSchedule = getScheduleForDate(dateStr, schedulesDesc);
    if (activeSchedule) {
      const rule = activeSchedule.days.find((d) => d.dayOfWeek === dow);
      if (rule ? rule.isWorkingDay : Boolean(DEFAULT_WEEKLY_WORKING_PATTERN[dow])) {
        count += 1;
      }
    } else if (DEFAULT_WEEKLY_WORKING_PATTERN[dow]) {
      count += 1;
    }
    cur.setUTCDate(cur.getUTCDate() + 1);
  }

  return count;
}

export function isTaskOverdue(
  dueDate: string | null | undefined,
  status: TaskStatus,
  cutoffDate: string = getDhakaDateString()
): boolean {
  if (!dueDate) return false;
  if (status === 'COMPLETED' || status === 'CANCELLED') return false;
  return dueDate < cutoffDate;
}

export function validateProofUrlInput(rawUrl: string | null | undefined): {
  valid: boolean;
  url?: string;
  error?: string;
} {
  const trimmed = rawUrl ? rawUrl.trim() : '';
  if (!trimmed) {
    return { valid: false, error: 'Proof URL is required.' };
  }
  if (trimmed.length > 2048) {
    return { valid: false, error: 'Proof URL must be 2048 characters or fewer.' };
  }
  if (!/^https?:\/\//i.test(trimmed)) {
    return { valid: false, error: 'Proof URL must start with http:// or https://.' };
  }
  const clean = sanitizeExternalUrl(trimmed);
  if (!clean) {
    return { valid: false, error: 'Proof URL must be a valid http:// or https:// URL.' };
  }
  return { valid: true, url: clean };
}

export function validateTaskStatusMutation(
  currentStatus: TaskStatus,
  nextStatus: TaskStatus,
  actorRole: UserRole
): { valid: boolean; error?: string } {
  if (nextStatus === currentStatus) return { valid: true };

  // Direct completion via PATCH is always blocked: tasks become COMPLETED strictly upon proof/completion-request approval.
  if (nextStatus === 'COMPLETED') {
    return {
      valid: false,
      error:
        'Tasks can only become COMPLETED when an Admin or Manager approves the submitted proof or completion request.',
    };
  }

  if (actorRole === 'EMPLOYEE') {
    if (currentStatus === 'PENDING' && nextStatus === 'IN_PROGRESS') {
      return { valid: true };
    }
    return {
      valid: false,
      error: 'Employees can only move their assigned PENDING task to IN_PROGRESS, or submit proof/completion request.',
    };
  }

  if (currentStatus === 'COMPLETED') {
    return { valid: false, error: 'Completed tasks cannot be reverted or cancelled.' };
  }

  if (nextStatus === 'CANCELLED' && currentStatus === 'SUBMITTED') {
    return {
      valid: false,
      error: 'Review the pending submission before cancelling this task.',
    };
  }

  if (nextStatus === 'SUBMITTED' || nextStatus === 'REJECTED') {
    return {
      valid: false,
      error: 'SUBMITTED and REJECTED states are managed by the proof submission and review workflow.',
    };
  }

  return { valid: true };
}
