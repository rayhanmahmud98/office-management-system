import React, { useCallback, useEffect, useState } from 'react';
import { Plus, Search } from 'lucide-react';
import { apiFetch } from '../api/client';
import { formatDateBD } from '../shared/crmRules';
import { ACTIVITY_TYPES, type Activity, type ActivityType, type Lead } from '../shared/types';
import type { NavKey } from '../components/Layout';

export function ActivitiesPage({ onNavigate }: { onNavigate: (nav: NavKey, paramId?: string) => void }) {
  const [activities, setActivities] = useState<Activity[]>([]);
  const [typeFilter, setTypeFilter] = useState('');
  const [q, setQ] = useState('');
  const [loading, setLoading] = useState(true);

  const [modalOpen, setModalOpen] = useState(false);
  const [leads, setLeads] = useState<Lead[]>([]);
  const [leadId, setLeadId] = useState('');
  const [activityType, setActivityType] = useState<ActivityType>('Phone Call');
  const [summary, setSummary] = useState('');
  const [outcome, setOutcome] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (typeFilter) params.set('type', typeFilter);
      if (q) params.set('q', q);
      const res = await apiFetch<{ activities: Activity[] }>(`/activities?${params.toString()}`);
      setActivities(res.activities);
    } finally {
      setLoading(false);
    }
  }, [typeFilter, q]);

  useEffect(() => {
    load();
  }, [load]);

  const openModal = async () => {
    const res = await apiFetch<{ leads: Lead[] }>('/leads');
    setLeads(res.leads);
    setLeadId(res.leads[0]?.id || '');
    setModalOpen(true);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!leadId || !summary.trim()) return;
    await apiFetch('/activities', {
      method: 'POST',
      body: JSON.stringify({
        leadId,
        activityType,
        summary: summary.trim(),
        outcome: outcome.trim(),
      }),
    });
    setModalOpen(false);
    setSummary('');
    setOutcome('');
    load();
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-display font-bold text-[#111827]">Activity Management</h1>
          <p className="text-sm text-slate-600">
            Immutable chronological log of WhatsApp discussions, phone calls, meetings, and
            proposals.
          </p>
        </div>
        <button
          type="button"
          onClick={openModal}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#079FE0] hover:bg-[#0689C2] text-white text-sm font-medium cursor-pointer self-start"
        >
          <Plus className="w-4 h-4" />
          Log Activity
        </button>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search activity summary, company, or employee..."
            className="w-full pl-9 pr-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm"
          />
        </div>
        <select
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value)}
          aria-label="Filter by activity type"
          className="px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm"
        >
          <option value="">All Activity Types</option>
          {ACTIVITY_TYPES.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
      </div>

      {loading ? (
        <div className="h-64 bg-white border border-slate-200 rounded-xl animate-pulse" />
      ) : activities.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
          No activities recorded matching your filter.
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
          {activities.map((a) => (
            <div key={a.id} className="p-4 flex flex-col sm:flex-row sm:items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="px-2 py-0.5 rounded bg-[#079FE0]/10 text-[#079FE0] font-semibold">
                    {a.activityType}
                  </span>
                  <button
                    type="button"
                    onClick={() => onNavigate('lead-profile', a.leadId)}
                    className="font-bold text-[#111827] hover:text-[#079FE0] cursor-pointer"
                  >
                    {a.companyName} — {a.leadTitle}
                  </button>
                </div>
                <p className="text-sm text-slate-700">{a.summary}</p>
                {a.outcome && (
                  <p className="text-xs text-slate-500">
                    <strong>Outcome:</strong> {a.outcome}
                  </p>
                )}
              </div>
              <div className="text-xs text-slate-500 shrink-0 sm:text-right">
                <p className="font-medium text-[#111827]">{a.employeeName}</p>
                <p className="font-mono-tabular">{formatDateBD(a.occurredAt)}</p>
              </div>
            </div>
          ))}
        </div>
      )}

      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4" role="dialog" aria-modal="true">
          <form
            onSubmit={handleCreate}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4"
          >
            <h3 className="text-lg font-display font-bold text-[#111827]">Log Activity</h3>
            <select
              value={leadId}
              onChange={(e) => setLeadId(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm"
            >
              {leads.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.companyName} — {l.title}
                </option>
              ))}
            </select>
            <select
              value={activityType}
              onChange={(e) => setActivityType(e.target.value as ActivityType)}
              className="w-full px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm"
            >
              {ACTIVITY_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
            <textarea
              required
              rows={3}
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              placeholder="Discussion summary..."
              className="w-full px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm"
            />
            <input
              type="text"
              value={outcome}
              onChange={(e) => setOutcome(e.target.value)}
              placeholder="Outcome (optional)"
              className="w-full px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="px-4 py-2 rounded-lg border border-slate-200 text-sm cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-[#079FE0] text-white text-sm font-semibold cursor-pointer"
              >
                Save Activity
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
