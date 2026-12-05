import { useCallback, useEffect, useState } from 'react';
import * as XLSX from 'xlsx';
import { Download, RefreshCw } from 'lucide-react';
import { apiFetch } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { formatDateBD, getDhakaDateString } from '../shared/crmRules';
import type { ProoflyPerformanceUserMetrics, User } from '../shared/types';

export function ProoflyReportsPage() {
  const { user } = useAuth();
  const isManagerOrAdmin = user?.role === 'ADMIN' || user?.role === 'MANAGER';
  const todayDhaka = getDhakaDateString();

  const [period, setPeriod] = useState<'daily' | 'monthly' | 'yearly' | 'custom'>('monthly');
  const [dateParam, setDateParam] = useState(todayDhaka);
  const [monthParam, setMonthParam] = useState(todayDhaka.slice(0, 7));
  const [yearParam, setYearParam] = useState(todayDhaka.slice(0, 4));
  const [fromParam, setFromParam] = useState(`${todayDhaka.slice(0, 7)}-01`);
  const [toParam, setToParam] = useState(todayDhaka);
  const [userIdFilter, setUserIdFilter] = useState('');
  const [includeInactive, setIncludeInactive] = useState(false);

  const [team, setTeam] = useState<User[]>([]);
  const [metrics, setMetrics] = useState<ProoflyPerformanceUserMetrics[]>([]);
  const [meta, setMeta] = useState<{
    startDate: string;
    endDate: string;
    denominatorEndDate: string;
    scheduledWorkingDays: number;
    scheduleConfigured: boolean;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!isManagerOrAdmin) return;
    apiFetch<{ team: User[] }>('/team')
      .then((res) => setTeam(res.team || []))
      .catch(() => {});
  }, [isManagerOrAdmin]);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams({ period });
      if (period === 'daily') qs.set('date', dateParam);
      if (period === 'monthly') qs.set('month', monthParam);
      if (period === 'yearly') qs.set('year', yearParam);
      if (period === 'custom') {
        qs.set('from', fromParam);
        qs.set('to', toParam);
      }
      if (userIdFilter) qs.set('userId', userIdFilter);
      if (includeInactive) qs.set('includeInactive', 'true');

      const res = await apiFetch<{
        startDate: string;
        endDate: string;
        denominatorEndDate: string;
        scheduledWorkingDays: number;
        scheduleConfigured: boolean;
        users: ProoflyPerformanceUserMetrics[];
      }>(`/proofly/performance?${qs.toString()}`);

      setMeta({
        startDate: res.startDate,
        endDate: res.endDate,
        denominatorEndDate: res.denominatorEndDate,
        scheduledWorkingDays: res.scheduledWorkingDays,
        scheduleConfigured: res.scheduleConfigured,
      });
      setMetrics(res.users);
    } catch (err: any) {
      setError(err.message || 'Failed to load Proofly performance metrics.');
    } finally {
      setLoading(false);
    }
  }, [period, dateParam, monthParam, yearParam, fromParam, toParam, userIdFilter, includeInactive]);

  useEffect(() => {
    load();
  }, [load]);

  const totals = metrics.reduce(
    (acc, u) => ({
      tasksAssigned: acc.tasksAssigned + u.tasksAssigned,
      tasksCompleted: acc.tasksCompleted + u.tasksCompleted,
      tasksOverdue: acc.tasksOverdue + u.tasksOverdue,
      proofsSubmitted: acc.proofsSubmitted + u.proofsSubmitted,
      proofsApproved: acc.proofsApproved + u.proofsApproved,
      proofsRejected: acc.proofsRejected + u.proofsRejected,
    }),
    {
      tasksAssigned: 0,
      tasksCompleted: 0,
      tasksOverdue: 0,
      proofsSubmitted: 0,
      proofsApproved: 0,
      proofsRejected: 0,
    }
  );

  const exportExcel = () => {
    const rows = metrics.map((u) => ({
      Employee: u.userName,
      Role: u.role,
      Designation: u.designation,
      'Tasks Assigned': u.tasksAssigned,
      'Tasks Completed': u.tasksCompleted,
      'Tasks Overdue': u.tasksOverdue,
      'Proofs Submitted': u.proofsSubmitted,
      'Proofs Approved': u.proofsApproved,
      'Proofs Rejected': u.proofsRejected,
      'Attendance Days': u.attendanceDays,
      'Eligible Working Days': u.eligibleWorkingDays,
      'Approved Leave Days': u.approvedLeaveDays,
      'Attendance Percentage': `${u.attendancePercentage}%`,
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Proofly Performance');
    XLSX.writeFile(wb, `proofly-performance-${meta?.startDate || period}.xlsx`);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-display font-bold text-[#111827]">
            Proofly · Employee Performance Metrics
          </h1>
          <p className="text-sm text-slate-600">
            8 independent operational &amp; attendance metrics per employee (no synthetic composite score).
          </p>
        </div>

        <button
          type="button"
          onClick={exportExcel}
          disabled={metrics.length === 0}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#111827] hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer disabled:opacity-50 shrink-0"
        >
          <Download className="w-3.5 h-3.5" />
          Export XLSX
        </button>
      </div>

      {/* Period & Filter Controls */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center gap-3">
        <div className="inline-flex gap-1 p-1 bg-[#F3F4F6] rounded-lg">
          {(['daily', 'monthly', 'yearly', 'custom'] as const).map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => setPeriod(p)}
              className={`px-3 py-1.5 rounded-md text-xs font-medium capitalize cursor-pointer ${
                period === p ? 'bg-[#079FE0] text-white' : 'text-slate-700 hover:bg-white'
              }`}
            >
              {p}
            </button>
          ))}
        </div>

        {period === 'daily' && (
          <input
            type="date"
            value={dateParam}
            onChange={(e) => setDateParam(e.target.value)}
            className="px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-xs"
          />
        )}
        {period === 'monthly' && (
          <input
            type="month"
            value={monthParam}
            onChange={(e) => setMonthParam(e.target.value)}
            className="px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-xs"
          />
        )}
        {period === 'yearly' && (
          <input
            type="number"
            min={2020}
            max={2099}
            value={yearParam}
            onChange={(e) => setYearParam(e.target.value)}
            className="w-24 px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-xs"
          />
        )}
        {period === 'custom' && (
          <>
            <input
              type="date"
              value={fromParam}
              onChange={(e) => setFromParam(e.target.value)}
              className="px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-xs"
            />
            <input
              type="date"
              value={toParam}
              onChange={(e) => setToParam(e.target.value)}
              className="px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-xs"
            />
          </>
        )}

        {isManagerOrAdmin && (
          <>
            <select
              value={userIdFilter}
              onChange={(e) => setUserIdFilter(e.target.value)}
              aria-label="Filter employee"
              className="px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-xs"
            >
              <option value="">All Team Members</option>
              {team.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name} ({u.role})
                </option>
              ))}
            </select>
            <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={includeInactive}
                onChange={(e) => setIncludeInactive(e.target.checked)}
                className="rounded border-slate-300 text-[#079FE0]"
              />
              Include Inactive
            </label>
          </>
        )}

        <button
          type="button"
          onClick={load}
          className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-slate-200 text-xs font-medium hover:bg-slate-50 cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Refresh
        </button>
      </div>

      {meta && (
        <div className="text-xs text-slate-600 flex flex-wrap items-center gap-3">
          <span>
            Period: <strong className="font-mono-tabular">{formatDateBD(meta.startDate)}</strong> –{' '}
            <strong className="font-mono-tabular">{formatDateBD(meta.endDate)}</strong>
          </span>
          <span>·</span>
          <span>
            Scheduled Working Days (to{' '}
            <span className="font-mono-tabular">{formatDateBD(meta.denominatorEndDate)}</span>):{' '}
            <strong className="font-mono-tabular">{meta.scheduledWorkingDays}</strong>
          </span>
          {!meta.scheduleConfigured && (
            <span className="text-amber-700 font-medium">
              (Using default Sat–Thu working pattern until Admin configures an office schedule)
            </span>
          )}
        </div>
      )}

      {error && (
        <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs font-medium text-rose-700">
          {error}
        </div>
      )}

      {/* 6 Task/Proof Summary Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Tasks Assigned</p>
          <p className="text-2xl font-display font-bold font-mono-tabular mt-1">{totals.tasksAssigned}</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Tasks Completed</p>
          <p className="text-2xl font-display font-bold font-mono-tabular text-emerald-700 mt-1">
            {totals.tasksCompleted}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Tasks Overdue</p>
          <p className="text-2xl font-display font-bold font-mono-tabular text-rose-700 mt-1">
            {totals.tasksOverdue}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Proofs Submitted</p>
          <p className="text-2xl font-display font-bold font-mono-tabular text-[#079FE0] mt-1">
            {totals.proofsSubmitted}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Proofs Approved</p>
          <p className="text-2xl font-display font-bold font-mono-tabular text-emerald-700 mt-1">
            {totals.proofsApproved}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Proofs Rejected</p>
          <p className="text-2xl font-display font-bold font-mono-tabular text-amber-700 mt-1">
            {totals.proofsRejected}
          </p>
        </div>
      </div>

      {/* 8-Metric Per-Employee Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {loading ? (
          <div className="h-48 animate-pulse bg-slate-50" />
        ) : metrics.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            No employee metrics available for this period.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-4 py-3 font-semibold">Employee</th>
                  <th className="px-3 py-3 font-semibold text-right">Tasks Assigned</th>
                  <th className="px-3 py-3 font-semibold text-right">Tasks Completed</th>
                  <th className="px-3 py-3 font-semibold text-right">Tasks Overdue</th>
                  <th className="px-3 py-3 font-semibold text-right">Proofs Submitted</th>
                  <th className="px-3 py-3 font-semibold text-right">Proofs Approved</th>
                  <th className="px-3 py-3 font-semibold text-right">Proofs Rejected</th>
                  <th className="px-3 py-3 font-semibold text-right">Attendance Days</th>
                  <th className="px-4 py-3 font-semibold text-right">Attendance %</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {metrics.map((u) => (
                  <tr key={u.userId} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3">
                      <p className="font-semibold text-[#111827]">
                        {u.userName}
                        {!u.isActive && (
                          <span className="ml-1.5 text-[10px] text-slate-400">(Inactive)</span>
                        )}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {u.designation} · {u.role}
                      </p>
                    </td>
                    <td className="px-3 py-3 text-right font-mono-tabular font-semibold">
                      {u.tasksAssigned}
                    </td>
                    <td className="px-3 py-3 text-right font-mono-tabular font-semibold text-emerald-700">
                      {u.tasksCompleted}
                    </td>
                    <td className="px-3 py-3 text-right font-mono-tabular font-semibold text-rose-700">
                      {u.tasksOverdue}
                    </td>
                    <td className="px-3 py-3 text-right font-mono-tabular text-[#079FE0] font-semibold">
                      {u.proofsSubmitted}
                    </td>
                    <td className="px-3 py-3 text-right font-mono-tabular text-emerald-700 font-semibold">
                      {u.proofsApproved}
                    </td>
                    <td className="px-3 py-3 text-right font-mono-tabular text-amber-700 font-semibold">
                      {u.proofsRejected}
                    </td>
                    <td className="px-3 py-3 text-right font-mono-tabular">
                      <span>{u.attendanceDays}</span>
                      <span className="text-slate-400"> / {u.eligibleWorkingDays}</span>
                      {u.approvedLeaveDays > 0 && (
                        <span className="block text-[10px] text-indigo-600">
                          {u.approvedLeaveDays} leave excl.
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right font-mono-tabular font-bold text-[#111827]">
                      {u.attendancePercentage.toFixed(1)}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
