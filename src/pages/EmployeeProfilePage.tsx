import { useEffect, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { apiFetch } from '../api/client';
import { formatDateBD } from '../shared/crmRules';
import { LeadStatusBadge } from '../components/StatusBadge';
import type { Activity, Lead, ProoflyPerformanceUserMetrics, User } from '../shared/types';
import type { NavKey } from '../components/Layout';

export function EmployeeProfilePage({
  employeeId,
  onNavigate,
}: {
  employeeId: string;
  onNavigate: (nav: NavKey, paramId?: string) => void;
}) {
  const [data, setData] = useState<{
    employee: User;
    performance: {
      assignedLeads: number;
      wonDeals: number;
      lostDeals: number;
      qualifiedConversionRate: number;
      overallConversionRate: number;
    };
    leads: Lead[];
    activities: Activity[];
  } | null>(null);
  const [prooflyMetrics, setProoflyMetrics] = useState<ProoflyPerformanceUserMetrics | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    Promise.all([
      apiFetch(`/team/${employeeId}`),
      apiFetch<{ users: ProoflyPerformanceUserMetrics[] }>(
        `/proofly/performance?period=monthly&userId=${encodeURIComponent(employeeId)}&includeInactive=true`
      ).catch(() => ({ users: [] })),
    ])
      .then(([teamRes, perfRes]) => {
        setData(teamRes);
        setProoflyMetrics(perfRes.users?.[0] || null);
      })
      .finally(() => setLoading(false));
  }, [employeeId]);

  if (loading) {
    return <div className="h-64 bg-white border border-slate-200 rounded-xl animate-pulse" />;
  }
  if (!data) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-6 text-sm text-rose-700">
        Employee profile unavailable.
      </div>
    );
  }

  const { employee, performance, leads, activities } = data;

  return (
    <div className="space-y-5">
      <div>
        <button
          type="button"
          onClick={() => onNavigate('team')}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-[#111827] mb-2 cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Back to Team Members
        </button>
        <div className="flex items-center gap-3.5">
          <div
            className="w-12 h-12 rounded-full flex items-center justify-center text-white text-base font-bold"
            style={{ backgroundColor: employee.avatarColor }}
          >
            {employee.name.slice(0, 2).toUpperCase()}
          </div>
          <div>
            <h1 className="text-2xl font-display font-bold text-[#111827]">{employee.name}</h1>
            <p className="text-sm text-slate-600">
              {employee.designation} · {employee.role} · {employee.email}
            </p>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Assigned Leads</p>
          <p className="text-2xl font-display font-bold font-mono-tabular mt-1">
            {performance.assignedLeads}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Won Deals</p>
          <p className="text-2xl font-display font-bold font-mono-tabular text-emerald-700 mt-1">
            {performance.wonDeals}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Lost Deals</p>
          <p className="text-2xl font-display font-bold font-mono-tabular text-rose-700 mt-1">
            {performance.lostDeals}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Qualified Conv. Rate</p>
          <p className="text-2xl font-display font-bold font-mono-tabular text-[#079FE0] mt-1">
            {performance.qualifiedConversionRate}%
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Overall Conv. Rate</p>
          <p className="text-2xl font-display font-bold font-mono-tabular mt-1">
            {performance.overallConversionRate}%
          </p>
        </div>
      </div>

      {prooflyMetrics && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display font-semibold text-base text-[#111827]">
              Proofly Monthly Execution &amp; Attendance
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('proofly-reports')}
              className="text-xs font-semibold text-[#079FE0] hover:underline cursor-pointer"
            >
              Open Full Proofly Reports
            </button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3 text-xs">
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200/80">
              <span className="text-slate-500 block">Tasks Assigned</span>
              <strong className="text-lg font-mono-tabular">{prooflyMetrics.tasksAssigned}</strong>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200/80">
              <span className="text-slate-500 block">Completed</span>
              <strong className="text-lg font-mono-tabular text-emerald-700">
                {prooflyMetrics.tasksCompleted}
              </strong>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200/80">
              <span className="text-slate-500 block">Overdue</span>
              <strong className="text-lg font-mono-tabular text-rose-700">
                {prooflyMetrics.tasksOverdue}
              </strong>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200/80">
              <span className="text-slate-500 block">Proofs Submitted</span>
              <strong className="text-lg font-mono-tabular text-[#079FE0]">
                {prooflyMetrics.proofsSubmitted}
              </strong>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200/80">
              <span className="text-slate-500 block">Approved</span>
              <strong className="text-lg font-mono-tabular text-emerald-700">
                {prooflyMetrics.proofsApproved}
              </strong>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200/80">
              <span className="text-slate-500 block">Rejected</span>
              <strong className="text-lg font-mono-tabular text-amber-700">
                {prooflyMetrics.proofsRejected}
              </strong>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200/80">
              <span className="text-slate-500 block">Attendance Days</span>
              <strong className="text-lg font-mono-tabular">
                {prooflyMetrics.attendanceDays}
              </strong>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200/80">
              <span className="text-slate-500 block">Attendance %</span>
              <strong className="text-lg font-mono-tabular">
                {prooflyMetrics.attendancePercentage.toFixed(1)}%
              </strong>
            </div>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <h2 className="font-display font-semibold text-base text-[#111827] mb-3">
            Assigned Leads ({leads.length})
          </h2>
          {leads.length === 0 ? (
            <p className="text-xs text-slate-500">No leads visible for this employee.</p>
          ) : (
            <div className="divide-y divide-slate-100">
              {leads.map((l) => (
                <div key={l.id} className="py-2.5 flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => onNavigate('lead-profile', l.id)}
                    className="text-xs font-semibold text-[#111827] hover:text-[#079FE0] text-left cursor-pointer"
                  >
                    {l.companyName} — {l.title}
                  </button>
                  <LeadStatusBadge status={l.status} />
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <h2 className="font-display font-semibold text-base text-[#111827] mb-3">
            Historical Activities ({activities.length})
          </h2>
          {activities.length === 0 ? (
            <p className="text-xs text-slate-500">No activities visible.</p>
          ) : (
            <div className="divide-y divide-slate-100">
              {activities.map((a) => (
                <div key={a.id} className="py-2.5 text-xs">
                  <div className="flex justify-between">
                    <span className="font-semibold text-[#079FE0]">{a.activityType}</span>
                    <span className="font-mono-tabular text-slate-400">
                      {formatDateBD(a.occurredAt)}
                    </span>
                  </div>
                  <p className="font-medium text-[#111827] mt-0.5">{a.companyName}</p>
                  <p className="text-slate-600">{a.summary}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
