import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateAttendancePercentage,
  classifyCheckInStatus,
  countScheduledWorkingDays,
  evaluateCheckOutStatus,
  getAttendanceCredit,
  isTaskOverdue,
  validateProofUrlInput,
  validateScheduleDays,
  validateTaskStatusMutation,
} from './prooflyRules.ts';
import type { OfficeSchedule, OfficeScheduleDay } from './types.ts';

function makeDefaultDays(): OfficeScheduleDay[] {
  return [0, 1, 2, 3, 4, 5, 6].map((dow) =>
    dow === 5
      ? {
          dayOfWeek: dow,
          isWorkingDay: false,
          startTime: null,
          endTime: null,
          lateGraceMinutes: 0,
          halfDayCutoffTime: null,
          minHalfDayMinutes: null,
        }
      : {
          dayOfWeek: dow,
          isWorkingDay: true,
          startTime: '10:00',
          endTime: '18:00',
          lateGraceMinutes: 15,
          halfDayCutoffTime: '13:00',
          minHalfDayMinutes: 240,
        }
  );
}

test('validateScheduleDays accepts Sat-Thu working week with Friday off and rejects invalid time ranges', () => {
  const validDays = makeDefaultDays();
  assert.equal(validateScheduleDays(validDays).valid, true);

  const badDays = makeDefaultDays();
  badDays[0].endTime = '09:00'; // before startTime
  assert.equal(validateScheduleDays(badDays).valid, false);

  const badCutoff = makeDefaultDays();
  badCutoff[0].halfDayCutoffTime = '10:05'; // before grace deadline 10:15
  assert.equal(validateScheduleDays(badCutoff).valid, false);
});

test('classifyCheckInStatus classifies PRESENT, LATE, and HALF_DAY strictly from configured rule', () => {
  const rule = makeDefaultDays()[0];
  assert.equal(classifyCheckInStatus('09:55', rule), 'PRESENT');
  assert.equal(classifyCheckInStatus('10:15', rule), 'PRESENT'); // exact grace boundary
  assert.equal(classifyCheckInStatus('10:16', rule), 'LATE');
  assert.equal(classifyCheckInStatus('13:00', rule), 'LATE'); // exact half-day boundary
  assert.equal(classifyCheckInStatus('13:01', rule), 'HALF_DAY');
});

test('evaluateCheckOutStatus converts PRESENT/LATE to HALF_DAY on early departure below minHalfDayMinutes', () => {
  const rule = makeDefaultDays()[0]; // minHalfDayMinutes = 240
  assert.equal(evaluateCheckOutStatus('PRESENT', 200, rule), 'HALF_DAY');
  assert.equal(evaluateCheckOutStatus('LATE', 240, rule), 'LATE');
});

test('Attendance credit and percentage exclude Friday, count HALF_DAY=0.5, exclude approved LEAVE, and handle zero denominator', () => {
  assert.equal(getAttendanceCredit('PRESENT'), 1);
  assert.equal(getAttendanceCredit('LATE'), 1);
  assert.equal(getAttendanceCredit('HALF_DAY'), 0.5);
  assert.equal(getAttendanceCredit('ABSENT'), 0);
  assert.equal(getAttendanceCredit('LEAVE'), 0);

  const schedule: OfficeSchedule = {
    id: 'sched-1',
    tenantId: 't1',
    versionNumber: 1,
    effectiveFromDate: '2026-12-01',
    changeReason: 'Initial schedule',
    createdBy: 'u1',
    createdAt: '2026-12-01T00:00:00Z',
    days: makeDefaultDays(),
  };

  // 2026-12-01 (Tue) to 2026-12-07 (Mon) = 7 days, includes 1 Friday (Dec 4) => 6 working days
  const scheduled = countScheduledWorkingDays('2026-12-01', '2026-12-07', [schedule]);
  assert.equal(scheduled, 6);

  // 4 PRESENT (4) + 1 HALF_DAY (0.5) = 4.5 credit, 1 approved LEAVE => eligible = 5 => 90.0%
  const calc = calculateAttendancePercentage(4.5, scheduled, 1);
  assert.equal(calc.eligibleWorkingDays, 5);
  assert.equal(calc.attendancePercentage, 90);

  // Zero denominator returns 0% safely
  const zero = calculateAttendancePercentage(0, 1, 1);
  assert.equal(zero.eligibleWorkingDays, 0);
  assert.equal(zero.attendancePercentage, 0);
});

test('countScheduledWorkingDays respects prospective effective dates without rewriting historical schedule days', () => {
  const v1: OfficeSchedule = {
    id: 'v1',
    tenantId: 't1',
    versionNumber: 1,
    effectiveFromDate: '2026-12-01',
    changeReason: 'v1',
    createdBy: 'u1',
    createdAt: '2026-12-01T00:00:00Z',
    days: makeDefaultDays(), // 6 days/wk (Fri off)
  };
  const v2Days = makeDefaultDays();
  v2Days[6].isWorkingDay = false; // Turn Saturday off starting Dec 5
  const v2: OfficeSchedule = {
    id: 'v2',
    tenantId: 't1',
    versionNumber: 2,
    effectiveFromDate: '2026-12-05',
    changeReason: 'v2 Sat off',
    createdBy: 'u1',
    createdAt: '2026-12-04T00:00:00Z',
    days: v2Days,
  };

  // Dec 1-6: Dec 1(Tue,v1:1), Dec 2(Wed,v1:1), Dec 3(Thu,v1:1), Dec 4(Fri,v1:0), Dec 5(Sat,v2:0), Dec 6(Sun,v2:1) = 4
  assert.equal(countScheduledWorkingDays('2026-12-01', '2026-12-06', [v1, v2]), 4);
});

test('validateProofUrlInput blocks javascript/file schemes and validateTaskStatusMutation blocks direct completion', () => {
  assert.equal(validateProofUrlInput('javascript:alert(1)').valid, false);
  assert.equal(validateProofUrlInput('file:///etc/passwd').valid, false);
  assert.equal(validateProofUrlInput('https://drive.google.com/file/d/123').valid, true);

  assert.equal(validateTaskStatusMutation('IN_PROGRESS', 'COMPLETED', 'EMPLOYEE').valid, false);
  assert.equal(validateTaskStatusMutation('IN_PROGRESS', 'COMPLETED', 'ADMIN').valid, false);
  assert.equal(validateTaskStatusMutation('PENDING', 'IN_PROGRESS', 'EMPLOYEE').valid, true);
  assert.equal(validateTaskStatusMutation('SUBMITTED', 'CANCELLED', 'ADMIN').valid, false);
  assert.equal(isTaskOverdue('2026-12-04', 'IN_PROGRESS', '2026-12-05'), true);
  assert.equal(isTaskOverdue('2026-12-04', 'COMPLETED', '2026-12-05'), false);
});
