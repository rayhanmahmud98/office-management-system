import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  CheckCircle2,
  Clock,
  List,
  MessageCircle,
  Phone,
  Plus,
  RefreshCw,
} from 'lucide-react';
import { apiFetch } from '../api/client';
import { useAuth } from '../context/AuthContext';
import {
  buildWhatsAppUrl,
  formatDateBD,
  formatTime12h,
  getDhakaDateString,
} from '../shared/crmRules';
import {
  ACTIVITY_TYPES,
  type ActivityType,
  type Followup,
  type Lead,
} from '../shared/types';
import type { NavKey } from '../components/Layout';

export function FollowupsPage({ onNavigate }: { onNavigate: (nav: NavKey, paramId?: string) => void }) {
  const { refreshSession } = useAuth();
  const [tab, setTab] = useState<'today' | 'upcoming' | 'overdue' | 'completed'>('today');
  const [viewMode, setViewMode] = useState<'list' | 'calendar'>('list');
  const [followups, setFollowups] = useState<Followup[]>([]);
  const [counts, setCounts] = useState({ today: 0, upcoming: 0, overdue: 0, completed: 0 });
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');

  // Complete Modal
  const [completing, setCompleting] = useState<Followup | null>(null);
  const [outcomeNotes, setOutcomeNotes] = useState('');

  // Reschedule Modal
  const [rescheduling, setRescheduling] = useState<Followup | null>(null);
  const [reschedDate, setReschedDate] = useState('');
  const [reschedTime, setReschedTime] = useState('11:00');

  // New Follow-up Modal
  const [newOpen, setNewOpen] = useState(false);
  const [leads, setLeads] = useState<Lead[]>([]);
  const [newLeadId, setNewLeadId] = useState('');
  const [newDate, setNewDate] = useState(getDhakaDateString());
  const [newTime, setNewTime] = useState('11:00');
  const [newMethod, setNewMethod] = useState<ActivityType>('Phone Call');
  const [newPurpose, setNewPurpose] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{
        followups: Followup[];
        counts: { today: number; upcoming: number; overdue: number; completed: number };
      }>(`/followups?tab=${viewMode === 'calendar' ? 'all' : tab}`);
      setFollowups(res.followups);
      setCounts(res.counts);
    } finally {
      setLoading(false);
    }
  }, [tab, viewMode]);

  useEffect(() => {
    load();
  }, [load]);

  const openNewModal = async () => {
    const leadsRes = await apiFetch<{ leads: Lead[] }>('/leads');
    setLeads(leadsRes.leads);
    setNewLeadId(leadsRes.leads[0]?.id || '');
    setNewOpen(true);
  };

  const handleCompleteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!completing || !outcomeNotes.trim()) return;
    setError('');
    try {
      await apiFetch(`/followups/${completing.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ action: 'complete', outcomeNotes: outcomeNotes.trim() }),
      });
      setCompleting(null);
      setOutcomeNotes('');
      setFeedback('Follow-up marked Completed and logged to activity timeline. Lead status preserved.');
      await load();
      await refreshSession();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleRescheduleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rescheduling || !reschedDate) return;
    setError('');
    try {
      await apiFetch(`/followups/${rescheduling.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          action: 'reschedule',
          scheduledDate: reschedDate,
          scheduledTime: reschedTime,
        }),
      });
      setRescheduling(null);
      setFeedback('Follow-up rescheduled.');
      await load();
      await refreshSession();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleCreateNew = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newLeadId || !newDate) return;
    setError('');
    try {
      await apiFetch('/followups', {
        method: 'POST',
        body: JSON.stringify({
          leadId: newLeadId,
          scheduledDate: newDate,
          scheduledTime: newTime,
          method: newMethod,
          purpose: newPurpose.trim(),
        }),
      });
      setNewOpen(false);
      setNewPurpose('');
      setFeedback('New follow-up scheduled.');
      await load();
      await refreshSession();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const calendarGrouped = useMemo(() => {
    const groups = new Map<string, Followup[]>();
    for (const f of followups) {
      const list = groups.get(f.scheduledDate) || [];
      list.push(f);
      groups.set(f.scheduledDate, list);
    }
    return Array.from(groups.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [followups]);

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-display font-bold text-[#111827]">Follow-up Center</h1>
          <p className="text-sm text-slate-600">
            Track scheduled outreach in Asia/Dhaka time. Completing a follow-up logs an activity
            without auto-closing the lead.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="inline-flex p-1 bg-white border border-slate-200 rounded-lg">
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className={`px-3 py-1.5 rounded-md text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer ${
                viewMode === 'list' ? 'bg-[#111827] text-white' : 'text-slate-600'
              }`}
            >
              <List className="w-3.5 h-3.5" />
              List
            </button>
            <button
              type="button"
              onClick={() => setViewMode('calendar')}
              className={`px-3 py-1.5 rounded-md text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer ${
                viewMode === 'calendar' ? 'bg-[#111827] text-white' : 'text-slate-600'
              }`}
            >
              <Calendar className="w-3.5 h-3.5" />
              Calendar
            </button>
          </div>
          <button
            type="button"
            onClick={openNewModal}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#079FE0] hover:bg-[#0689C2] text-white text-sm font-medium cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Schedule
          </button>
        </div>
      </div>

      {viewMode === 'list' && (
        <div className="inline-flex flex-wrap gap-1 p-1 bg-white border border-slate-200 rounded-lg">
          {(
            [
              ['today', `Today's (${counts.today})`],
              ['upcoming', `Upcoming (${counts.upcoming})`],
              ['overdue', `Overdue (${counts.overdue})`],
              ['completed', `Completed (${counts.completed})`],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className={`px-3.5 py-1.5 rounded-md text-xs font-medium cursor-pointer ${
                tab === key ? 'bg-[#079FE0] text-white' : 'text-slate-600 hover:bg-slate-50'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      )}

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

      {loading ? (
        <div className="h-56 bg-white border border-slate-200 rounded-xl animate-pulse" />
      ) : viewMode === 'calendar' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {calendarGrouped.map(([dateStr, items]) => (
            <div key={dateStr} className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                <h2 className="text-sm font-display font-bold text-[#111827]">
                  {formatDateBD(dateStr)}
                </h2>
                <span className="text-xs font-mono-tabular text-slate-500">
                  {items.length} item(s)
                </span>
              </div>
              <div className="space-y-2">
                {items.map((f) => (
                  <div
                    key={f.id}
                    className={`p-2.5 rounded-lg border text-xs ${
                      f.isOverdue
                        ? 'bg-rose-50 border-rose-200'
                        : f.status === 'Completed'
                        ? 'bg-emerald-50 border-emerald-200'
                        : 'bg-slate-50 border-slate-200'
                    }`}
                  >
                    <div className="flex items-center justify-between font-semibold">
                      <button
                        type="button"
                        onClick={() => onNavigate('lead-profile', f.leadId)}
                        className="text-[#111827] hover:text-[#079FE0] text-left cursor-pointer"
                      >
                        {f.companyName}
                      </button>
                      <span className="font-mono-tabular">{formatTime12h(f.scheduledTime)}</span>
                    </div>
                    <p className="text-slate-600 mt-0.5">{f.purpose || f.method}</p>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      {f.assignedEmployeeName} · {f.isOverdue ? 'Overdue' : f.status}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      ) : followups.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
          No follow-ups in this category.
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
          {followups.map((f) => {
            const waUrl = buildWhatsAppUrl(
              f.whatsappNumber || f.phoneNumber,
              f.whatsappAvailability || 'Not Checked'
            );
            return (
              <div
                key={f.id}
                className="p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onNavigate('lead-profile', f.leadId)}
                      className="text-sm font-bold text-[#111827] hover:text-[#079FE0] cursor-pointer"
                    >
                      {f.companyName}
                    </button>
                    <span className="text-xs text-slate-500">· {f.leadTitle}</span>
                    {f.isOverdue && (
                      <span className="px-2 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200 text-[11px] font-semibold">
                        Overdue
                      </span>
                    )}
                    {f.status === 'Completed' && (
                      <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 text-[11px] font-semibold">
                        Completed
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-600 flex flex-wrap items-center gap-3">
                    <span className="inline-flex items-center gap-1 font-mono-tabular">
                      <Clock className="w-3.5 h-3.5 text-[#079FE0]" />
                      {formatDateBD(f.scheduledDate)} at {formatTime12h(f.scheduledTime)}
                    </span>
                    <span>Method: {f.method}</span>
                    <span>Assigned: {f.assignedEmployeeName}</span>
                  </p>
                  {f.purpose && <p className="text-xs text-slate-700">Purpose: {f.purpose}</p>}
                  {f.outcomeNotes && (
                    <p className="text-xs text-emerald-800 bg-emerald-50/60 px-2.5 py-1 rounded inline-block">
                      Outcome: {f.outcomeNotes}
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {waUrl && (
                    <a
                      href={waUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 text-xs font-medium"
                    >
                      <MessageCircle className="w-3.5 h-3.5" />
                      WhatsApp
                    </a>
                  )}
                  {f.phoneNumber && (
                    <a
                      href={`tel:${f.phoneNumber.replace(/\s+/g, '')}`}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-sky-50 text-[#079FE0] border border-sky-200 text-xs font-medium"
                    >
                      <Phone className="w-3.5 h-3.5" />
                      Call
                    </a>
                  )}
                  {f.status !== 'Completed' && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setCompleting(f);
                          setOutcomeNotes('');
                        }}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#079FE0] text-white text-xs font-semibold cursor-pointer"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Complete
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setRescheduling(f);
                          setReschedDate(f.scheduledDate);
                          setReschedTime(f.scheduledTime);
                        }}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 text-xs font-medium cursor-pointer"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        Reschedule
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Complete Modal */}
      {completing && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4" role="dialog" aria-modal="true">
          <form
            onSubmit={handleCompleteSubmit}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4"
          >
            <h3 className="text-lg font-display font-bold text-[#111827]">
              Complete Follow-up: {completing.companyName}
            </h3>
            <p className="text-xs text-slate-500">
              Your outcome notes will be added to the lead&apos;s activity history. Lead stage will
              not be changed automatically.
            </p>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="complete-outcome">
                Outcome Notes *
              </label>
              <textarea
                id="complete-outcome"
                required
                rows={3}
                value={outcomeNotes}
                onChange={(e) => setOutcomeNotes(e.target.value)}
                placeholder="Describe what was discussed and the next step..."
                className="w-full px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCompleting(null)}
                className="px-4 py-2 rounded-lg border border-slate-200 text-sm cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-[#079FE0] text-white text-sm font-semibold cursor-pointer"
              >
                Mark Completed
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Reschedule Modal */}
      {rescheduling && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4" role="dialog" aria-modal="true">
          <form
            onSubmit={handleRescheduleSubmit}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-sm p-6 space-y-4"
          >
            <h3 className="text-lg font-display font-bold text-[#111827]">
              Reschedule Follow-up
            </h3>
            <div className="grid grid-cols-2 gap-3">
              <input
                type="date"
                required
                value={reschedDate}
                onChange={(e) => setReschedDate(e.target.value)}
                className="px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm"
              />
              <input
                type="time"
                required
                value={reschedTime}
                onChange={(e) => setReschedTime(e.target.value)}
                className="px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRescheduling(null)}
                className="px-4 py-2 rounded-lg border border-slate-200 text-sm cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-[#079FE0] text-white text-sm font-semibold cursor-pointer"
              >
                Save Schedule
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Schedule New Modal */}
      {newOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4" role="dialog" aria-modal="true">
          <form
            onSubmit={handleCreateNew}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4"
          >
            <h3 className="text-lg font-display font-bold text-[#111827]">
              Schedule Follow-up
            </h3>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="new-fu-lead">
                Lead *
              </label>
              <select
                id="new-fu-lead"
                value={newLeadId}
                onChange={(e) => setNewLeadId(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm"
              >
                {leads.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.companyName} — {l.title}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <input
                type="date"
                required
                value={newDate}
                onChange={(e) => setNewDate(e.target.value)}
                className="px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm"
              />
              <input
                type="time"
                required
                value={newTime}
                onChange={(e) => setNewTime(e.target.value)}
                className="px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm"
              />
            </div>
            <select
              value={newMethod}
              onChange={(e) => setNewMethod(e.target.value as ActivityType)}
              className="w-full px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm"
            >
              {ACTIVITY_TYPES.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={newPurpose}
              onChange={(e) => setNewPurpose(e.target.value)}
              placeholder="Purpose of follow-up"
              className="w-full px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setNewOpen(false)}
                className="px-4 py-2 rounded-lg border border-slate-200 text-sm cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-[#079FE0] text-white text-sm font-semibold cursor-pointer"
              >
                Schedule
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
