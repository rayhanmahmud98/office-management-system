import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Clock, Edit3, LogIn, LogOut, X } from 'lucide-react';
import { apiFetch } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { formatDateBD, formatTime12h, getDhakaDateString } from '../shared/crmRules';
import { DAY_OF_WEEK_LABELS } from '../shared/prooflyRules';
import { AttendanceStatusBadge } from '../components/StatusBadge';
import type {
  AttendanceRecord,
  AttendanceStatus,
  OfficeSchedule,
  OfficeScheduleDay,
  User,
} from '../shared/types';

function formatTimestampTime(iso: string | null): string {
  if (!iso) return '—';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '—';
  const dhakaMs = dt.getTime() + 6 * 60 * 60 * 1000;
  const d = new Date(dhakaMs);
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return formatTime12h(`${hh}:${mm}`);
}

export function ProoflyAttendancePage() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'ADMIN';
  const isManagerOrAdmin = user?.role === 'ADMIN' || user?.role === 'MANAGER';

  const [records, setRecords] = useState<AttendanceRecord[]>([]);
  const [todayInfo, setTodayInfo] = useState<{
    date: string;
    scheduleConfigured: boolean;
    activeSchedule: OfficeSchedule | null;
    dayRule: OfficeScheduleDay | null;
    myRecord: AttendanceRecord | null;
  } | null>(null);
  const [team, setTeam] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');

  // Filters
  const [userIdFilter, setUserIdFilter] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [statusFilter, setStatusFilter] = useState('');

  // Check-in Note
  const [checkInNote, setCheckInNote] = useState('');
  const [submittingPunch, setSubmittingPunch] = useState(false);

  // Admin Correction Modal
  const [corrOpen, setCorrOpen] = useState(false);
  const [corrUserId, setCorrUserId] = useState('');
  const [corrDate, setCorrDate] = useState(getDhakaDateString());
  const [corrStatus, setCorrStatus] = useState<AttendanceStatus>('PRESENT');
  const [corrNote, setCorrNote] = useState('');
  const [corrReason, setCorrReason] = useState('');
  const [submittingCorr, setSubmittingCorr] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams();
      if (userIdFilter) qs.set('userId', userIdFilter);
      if (dateFrom) qs.set('dateFrom', dateFrom);
      if (dateTo) qs.set('dateTo', dateTo);
      if (statusFilter) qs.set('status', statusFilter);

      const res = await apiFetch<{
        records: AttendanceRecord[];
        today: {
          date: string;
          scheduleConfigured: boolean;
          activeSchedule: OfficeSchedule | null;
          dayRule: OfficeScheduleDay | null;
          myRecord: AttendanceRecord | null;
        };
      }>(`/proofly/attendance?${qs.toString()}`);
      setRecords(res.records);
      setTodayInfo(res.today);
    } catch (err: any) {
      setError(err.message || 'Failed to load attendance records.');
    } finally {
      setLoading(false);
    }
  }, [userIdFilter, dateFrom, dateTo, statusFilter]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (!isManagerOrAdmin) return;
    apiFetch<{ team: User[] }>('/team')
      .then((res) => {
        setTeam(res.team || []);
        if (res.team?.length && !corrUserId) {
          setCorrUserId(res.team[0].id);
        }
      })
      .catch(() => {});
  }, [isManagerOrAdmin, corrUserId]);

  const handleCheckIn = async () => {
    setError('');
    setFeedback('');
    setSubmittingPunch(true);
    try {
      const res = await apiFetch<{ status: AttendanceStatus }>('/proofly/attendance/check-in', {
        method: 'POST',
        body: JSON.stringify({ note: checkInNote.trim() }),
      });
      setCheckInNote('');
      setFeedback(`Checked in for today (${res.status}).`);
      await load();
    } catch (err: any) {
      setError(err.message || 'Check-in failed.');
    } finally {
      setSubmittingPunch(false);
    }
  };

  const handleCheckOut = async () => {
    setError('');
    setFeedback('');
    setSubmittingPunch(true);
    try {
      const res = await apiFetch<{ status: AttendanceStatus; workedMinutes: number }>(
        '/proofly/attendance/check-out',
        { method: 'POST' }
      );
      setFeedback(`Checked out after ${res.workedMinutes} minutes (Status: ${res.status}).`);
      await load();
    } catch (err: any) {
      setError(err.message || 'Check-out failed.');
    } finally {
      setSubmittingPunch(false);
    }
  };

  const handleAdminCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setFeedback('');
    setSubmittingCorr(true);
    try {
      await apiFetch('/proofly/attendance/correct', {
        method: 'PATCH',
        body: JSON.stringify({
          userId: corrUserId,
          attendanceDate: corrDate,
          status: corrStatus,
          note: corrNote.trim(),
          reason: corrReason.trim(),
        }),
      });
      setCorrOpen(false);
      setCorrReason('');
      setCorrNote('');
      setFeedback('Attendance record updated and immutable correction log appended.');
      await load();
    } catch (err: any) {
      setError(err.message || 'Correction failed.');
    } finally {
      setSubmittingCorr(false);
    }
  };

  const myToday = todayInfo?.myRecord;
  const dayRule = todayInfo?.dayRule;

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-display font-bold text-[#111827]">
            Proofly · Daily Attendance
          </h1>
          <p className="text-sm text-slate-600">
            Business dates and office hours are evaluated strictly in Asia/Dhaka using versioned office schedules.
          </p>
        </div>

        {isAdmin && (
          <button
            type="button"
            onClick={() => setCorrOpen(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#111827] hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer shrink-0"
          >
            <Edit3 className="w-3.5 h-3.5" />
            Correct / Record Attendance
          </button>
        )}
      </div>

      {feedback && (
        <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs font-medium text-emerald-700">
          {feedback}
        </div>
      )}
      {error && (
        <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs font-medium text-rose-700">
          {error}
        </div>
      )}

      {/* Today's Self Check-in / Check-out Panel */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2">
            <Clock className="w-4 h-4 text-[#079FE0]" />
            <span className="text-sm font-display font-bold text-[#111827]">
              Today ({todayInfo ? formatDateBD(todayInfo.date) : formatDateBD(getDhakaDateString())})
            </span>
            {myToday && <AttendanceStatusBadge status={myToday.status} />}
          </div>

          {!todayInfo?.scheduleConfigured ? (
            <p className="text-xs text-amber-800 flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              Office hours have not been configured by Admin yet. Self check-in is disabled until an Admin publishes an office schedule.
            </p>
          ) : dayRule && !dayRule.isWorkingDay ? (
            <p className="text-xs text-slate-600">
              {DAY_OF_WEEK_LABELS[dayRule.dayOfWeek]} is marked as a non-working holiday in Schedule v{todayInfo.activeSchedule?.versionNumber}.
            </p>
          ) : dayRule ? (
            <p className="text-xs text-slate-600">
              Schedule v{todayInfo.activeSchedule?.versionNumber}:{' '}
              <strong className="font-mono-tabular">
                {formatTime12h(dayRule.startTime)} – {formatTime12h(dayRule.endTime)}
              </strong>{' '}
              (Grace {dayRule.lateGraceMinutes} min · Half-day cutoff{' '}
              <span className="font-mono-tabular">{formatTime12h(dayRule.halfDayCutoffTime)}</span>)
            </p>
          ) : null}

          {myToday && (
            <p className="text-xs text-slate-700 font-mono-tabular">
              Check-in: {formatTimestampTime(myToday.checkedInAt)} · Check-out:{' '}
              {formatTimestampTime(myToday.checkedOutAt)}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {!myToday && todayInfo?.scheduleConfigured && dayRule?.isWorkingDay && (
            <>
              <input
                type="text"
                value={checkInNote}
                onChange={(e) => setCheckInNote(e.target.value)}
                placeholder="Optional check-in note"
                className="px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-xs"
              />
              <button
                type="button"
                disabled={submittingPunch}
                onClick={handleCheckIn}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#079FE0] hover:bg-[#0689C2] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                <LogIn className="w-4 h-4" />
                Check In Now
              </button>
            </>
          )}
          {myToday && myToday.checkedInAt && !myToday.checkedOutAt && (
            <button
              type="button"
              disabled={submittingPunch}
              onClick={handleCheckOut}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#111827] hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
            >
              <LogOut className="w-4 h-4" />
              Check Out Now
            </button>
          )}
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center gap-3">
        {isManagerOrAdmin && (
          <select
            value={userIdFilter}
            onChange={(e) => setUserIdFilter(e.target.value)}
            aria-label="Filter by employee"
            className="px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-xs"
          >
            <option value="">All Employees</option>
            {team.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name} ({u.role})
              </option>
            ))}
          </select>
        )}
        <input
          type="date"
          value={dateFrom}
          onChange={(e) => setDateFrom(e.target.value)}
          aria-label="Date from"
          className="px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-xs"
        />
        <input
          type="date"
          value={dateTo}
          onChange={(e) => setDateTo(e.target.value)}
          aria-label="Date to"
          className="px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-xs"
        />
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          aria-label="Filter by status"
          className="px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-xs"
        >
          <option value="">All Statuses</option>
          <option value="PRESENT">Present</option>
          <option value="LATE">Late</option>
          <option value="HALF_DAY">Half Day (0.5 credit)</option>
          <option value="ABSENT">Absent</option>
          <option value="LEAVE">Leave (Excluded from denominator)</option>
        </select>
      </div>

      {/* Attendance Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {loading ? (
          <div className="h-48 animate-pulse bg-slate-50" />
        ) : records.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            No attendance records found for the selected criteria.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-4 py-3 font-semibold">Date</th>
                  <th className="px-4 py-3 font-semibold">Employee</th>
                  <th className="px-4 py-3 font-semibold">Status</th>
                  <th className="px-4 py-3 font-semibold">Check In</th>
                  <th className="px-4 py-3 font-semibold">Check Out</th>
                  <th className="px-4 py-3 font-semibold">Source</th>
                  <th className="px-4 py-3 font-semibold">Notes / Corrections</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {records.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3 font-mono-tabular whitespace-nowrap">
                      {formatDateBD(r.attendanceDate)}
                    </td>
                    <td className="px-4 py-3 font-semibold text-[#111827]">{r.userName}</td>
                    <td className="px-4 py-3">
                      <AttendanceStatusBadge status={r.status} />
                    </td>
                    <td className="px-4 py-3 font-mono-tabular">
                      {formatTimestampTime(r.checkedInAt)}
                    </td>
                    <td className="px-4 py-3 font-mono-tabular">
                      {formatTimestampTime(r.checkedOutAt)}
                    </td>
                    <td className="px-4 py-3 text-slate-600">{r.source}</td>
                    <td className="px-4 py-3 text-slate-600">
                      {r.note && <p>{r.note}</p>}
                      {r.corrections && r.corrections.length > 0 && (
                        <p className="text-[11px] text-amber-800 mt-0.5">
                          Corrected by {r.corrections[0].correctedByName}: {r.corrections[0].reason}
                        </p>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Admin Attendance Correction Modal */}
      {corrOpen && isAdmin && (
        <div
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleAdminCorrection}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-display font-bold text-[#111827]">
                Admin Attendance Correction
              </h2>
              <button
                type="button"
                onClick={() => setCorrOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Employee *</label>
              <select
                required
                value={corrUserId}
                onChange={(e) => setCorrUserId(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm"
              >
                {team.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name} ({u.role})
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Date *</label>
                <input
                  type="date"
                  required
                  value={corrDate}
                  onChange={(e) => setCorrDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Status *</label>
                <select
                  value={corrStatus}
                  onChange={(e) => setCorrStatus(e.target.value as AttendanceStatus)}
                  className="w-full px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm"
                >
                  <option value="PRESENT">Present (1.0)</option>
                  <option value="LATE">Late (1.0)</option>
                  <option value="HALF_DAY">Half Day (0.5)</option>
                  <option value="ABSENT">Absent (0.0)</option>
                  <option value="LEAVE">Approved Leave (Excluded)</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Mandatory Correction Reason *
              </label>
              <textarea
                required
                rows={2}
                value={corrReason}
                onChange={(e) => setCorrReason(e.target.value)}
                placeholder="e.g., Approved medical leave / Forgot check-in verified by manager"
                className="w-full px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Note</label>
              <input
                value={corrNote}
                onChange={(e) => setCorrNote(e.target.value)}
                placeholder="Optional note"
                className="w-full px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setCorrOpen(false)}
                className="px-4 py-2 rounded-lg border border-slate-200 text-sm cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submittingCorr}
                className="px-4 py-2 rounded-lg bg-[#079FE0] text-white text-sm font-semibold cursor-pointer disabled:opacity-60"
              >
                {submittingCorr ? 'Saving...' : 'Save Correction'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
