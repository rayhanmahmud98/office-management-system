import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CalendarPlus,
  MessageCircle,
  Pencil,
  Phone,
  Plus,
} from 'lucide-react';
import { apiFetch } from '../api/client';
import {
  buildWhatsAppUrl,
  formatBDT,
  formatDateBD,
  formatTime12h,
  getDhakaDateString,
  sanitizeExternalUrl,
} from '../shared/crmRules';
import {
  LeadStatusBadge,
  PriorityBadge,
  TaskStatusBadge,
  WhatsAppBadge,
} from '../components/StatusBadge';
import {
  ACTIVITY_TYPES,
  LOST_REASONS,
  PIPELINE_STAGES,
  type Activity,
  type ActivityType,
  type Followup,
  type Lead,
  type LeadStatus,
  type TaskItem,
} from '../shared/types';
import type { NavKey } from '../components/Layout';

export function LeadProfilePage({
  leadId,
  onNavigate,
  onEditLead,
}: {
  leadId: string;
  onNavigate: (nav: NavKey, paramId?: string) => void;
  onEditLead: (lead: Lead) => void;
}) {
  const [lead, setLead] = useState<Lead | null>(null);
  const [activities, setActivities] = useState<Activity[]>([]);
  const [followups, setFollowups] = useState<Followup[]>([]);
  const [linkedTasks, setLinkedTasks] = useState<TaskItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');

  // Add Activity Form
  const [actType, setActType] = useState<ActivityType>('Phone Call');
  const [actSummary, setActSummary] = useState('');
  const [actOutcome, setActOutcome] = useState('');
  const [actAttachment, setActAttachment] = useState('');

  // Schedule Follow-up Form
  const [fDate, setFDate] = useState(getDhakaDateString());
  const [fTime, setFTime] = useState('11:00');
  const [fMethod, setFMethod] = useState<ActivityType>('Phone Call');
  const [fPurpose, setFPurpose] = useState('');

  // Stage transition modal for Won/Lost
  const [pendingStage, setPendingStage] = useState<LeadStatus | null>(null);
  const [conversionDate, setConversionDate] = useState(getDhakaDateString());
  const [dealValue, setDealValue] = useState('');
  const [lostReason, setLostReason] = useState('Price');
  const [closureDate, setClosureDate] = useState(getDhakaDateString());

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [res, tasksRes] = await Promise.all([
        apiFetch<{
          lead: Lead;
          activities: Activity[];
          followups: Followup[];
        }>(`/leads/${leadId}`),
        apiFetch<{ tasks: TaskItem[] }>(`/proofly/tasks?leadId=${encodeURIComponent(leadId)}`).catch(
          () => ({ tasks: [] })
        ),
      ]);
      setLead(res.lead);
      setActivities(res.activities);
      setFollowups(res.followups);
      setLinkedTasks(tasksRes.tasks || []);
    } catch (err: any) {
      setError(err.message || 'Failed to load lead profile.');
    } finally {
      setLoading(false);
    }
  }, [leadId]);

  useEffect(() => {
    load();
  }, [load]);

  const handleStageSelect = async (nextStage: LeadStatus) => {
    if (!lead || nextStage === lead.status) return;
    if (nextStage === 'Won' || nextStage === 'Lost') {
      setDealValue(lead.dealValue !== null ? String(lead.dealValue) : '');
      setPendingStage(nextStage);
      return;
    }
    try {
      await apiFetch(`/leads/${lead.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStage }),
      });
      setFeedback(`Lead stage updated to ${nextStage}.`);
      load();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const confirmStageTransition = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!lead || !pendingStage) return;
    try {
      await apiFetch(`/leads/${lead.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          status: pendingStage,
          conversionDate: pendingStage === 'Won' ? conversionDate : null,
          dealValue: pendingStage === 'Won' && dealValue !== '' ? Number(dealValue) : lead.dealValue,
          lostReason: pendingStage === 'Lost' ? lostReason : null,
          closureDate: pendingStage === 'Lost' ? closureDate : null,
        }),
      });
      setPendingStage(null);
      setFeedback(`Lead marked as ${pendingStage}.`);
      load();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleAddActivity = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!lead || !actSummary.trim()) return;
    try {
      await apiFetch('/activities', {
        method: 'POST',
        body: JSON.stringify({
          leadId: lead.id,
          activityType: actType,
          summary: actSummary.trim(),
          outcome: actOutcome.trim(),
          attachmentName: actAttachment.trim() || null,
        }),
      });
      setActSummary('');
      setActOutcome('');
      setActAttachment('');
      setFeedback('Activity appended to chronological timeline.');
      load();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleScheduleFollowup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!lead || !fDate) return;
    try {
      await apiFetch('/followups', {
        method: 'POST',
        body: JSON.stringify({
          leadId: lead.id,
          scheduledDate: fDate,
          scheduledTime: fTime,
          method: fMethod,
          purpose: fPurpose.trim(),
        }),
      });
      setFPurpose('');
      setFeedback('Follow-up scheduled.');
      load();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleResolveReview = async () => {
    if (!lead) return;
    await apiFetch(`/leads/${lead.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ needsReview: false, reviewNote: null }),
    });
    setFeedback('Import review flag cleared.');
    load();
  };

  if (loading) {
    return <div className="h-72 bg-white border border-slate-200 rounded-xl animate-pulse" />;
  }
  if (error || !lead) {
    return (
      <div className="bg-white border border-rose-200 rounded-xl p-6 text-sm text-rose-700">
        {error || 'Lead not found.'}
      </div>
    );
  }

  const waUrl = buildWhatsAppUrl(lead.whatsappNumber || lead.phoneNumber, lead.whatsappAvailability);
  const safeSite = sanitizeExternalUrl(lead.companyWebsite);

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <button
            type="button"
            onClick={() => onNavigate('leads')}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-[#111827] mb-2 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to All Leads
          </button>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-2xl font-display font-bold text-[#111827]">{lead.title}</h1>
            <LeadStatusBadge status={lead.status} />
            <PriorityBadge priority={lead.priority} />
          </div>
          <p className="text-sm text-slate-600 mt-1">
            Company:{' '}
            <button
              type="button"
              onClick={() => onNavigate('company-profile', lead.companyId)}
              className="font-semibold text-[#079FE0] hover:underline cursor-pointer"
            >
              {lead.companyName}
            </button>{' '}
            · {lead.businessCategory} · Assigned to <strong>{lead.assignedEmployeeName}</strong>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {waUrl && (
            <a
              href={waUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
            >
              <MessageCircle className="w-4 h-4" />
              WhatsApp Chat
            </a>
          )}
          <a
            href={`tel:${lead.phoneNumber.replace(/\s+/g, '')}`}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#111827] hover:bg-slate-800 text-white text-xs font-semibold"
          >
            <Phone className="w-4 h-4" />
            Call {lead.phoneNumber}
          </a>
          <button
            type="button"
            onClick={() => onEditLead(lead)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-[#111827] cursor-pointer"
          >
            <Pencil className="w-3.5 h-3.5" />
            Edit Lead
          </button>
        </div>
      </div>

      {feedback && (
        <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs font-medium text-emerald-700">
          {feedback}
        </div>
      )}

      {lead.needsReview && (
        <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-xs text-amber-900">
            <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">Imported Record Flagged for Review</p>
              <p>{lead.reviewNote}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleResolveReview}
            className="px-3 py-1.5 rounded-lg bg-amber-600 text-white text-xs font-medium cursor-pointer shrink-0"
          >
            Mark Reviewed
          </button>
        </div>
      )}

      {/* Stage Strip */}
      <div className="bg-white border border-slate-200 rounded-xl p-4">
        <p className="text-xs font-semibold text-slate-500 mb-2.5">Pipeline Stage</p>
        <div className="flex flex-wrap gap-1.5">
          {PIPELINE_STAGES.map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => handleStageSelect(st)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                lead.status === st
                  ? 'bg-[#079FE0] text-white border-[#079FE0]'
                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              {st}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left Details Column */}
        <div className="lg:col-span-4 space-y-5">
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3 text-sm">
            <h2 className="font-display font-semibold text-[#111827]">Lead Details</h2>
            <div className="space-y-2 text-xs">
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Contact Person</span>
                <span className="font-medium text-[#111827]">{lead.contactPerson}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Phone</span>
                <span className="font-mono-tabular text-[#111827]">{lead.phoneNumber}</span>
              </div>
              <div className="flex justify-between items-center gap-2">
                <span className="text-slate-500">WhatsApp Status</span>
                <WhatsAppBadge availability={lead.whatsappAvailability} />
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Email</span>
                <span className="text-[#111827]">{lead.email || '—'}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Deal Value</span>
                <span className="font-mono-tabular font-semibold text-[#111827]">
                  {formatBDT(lead.dealValue)}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Lead Source</span>
                <span className="text-[#111827]">{lead.leadSource}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Contact Date</span>
                <span className="font-mono-tabular text-[#111827]">
                  {formatDateBD(lead.contactDate)}
                </span>
              </div>
              {lead.conversionDate && (
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Conversion Date</span>
                  <span className="font-mono-tabular text-emerald-700 font-semibold">
                    {formatDateBD(lead.conversionDate)}
                  </span>
                </div>
              )}
              {lead.lostReason && (
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Lost Reason</span>
                  <span className="text-rose-700 font-semibold">{lead.lostReason}</span>
                </div>
              )}
              {safeSite && (
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Website</span>
                  <a
                    href={safeSite}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[#079FE0] hover:underline truncate max-w-[180px]"
                  >
                    {lead.companyWebsite}
                  </a>
                </div>
              )}
            </div>
            <div className="pt-3 border-t border-slate-100">
              <p className="text-xs font-medium text-slate-500 mb-1.5">Interested Services</p>
              <div className="flex flex-wrap gap-1.5">
                {lead.services.map((s) => (
                  <span
                    key={s}
                    className="px-2.5 py-1 rounded bg-[#F5F2E8] border border-[#B8AD89]/40 text-xs font-medium text-[#111827]"
                  >
                    {s}
                  </span>
                ))}
              </div>
            </div>
            {lead.notes && (
              <div className="pt-3 border-t border-slate-100">
                <p className="text-xs font-medium text-slate-500 mb-1">Notes</p>
                <p className="text-xs text-slate-700 whitespace-pre-line">{lead.notes}</p>
              </div>
            )}
          </div>

          {/* Schedule Follow-up Card */}
          <form
            onSubmit={handleScheduleFollowup}
            className="bg-white border border-slate-200 rounded-xl p-5 space-y-3"
          >
            <h2 className="font-display font-semibold text-sm text-[#111827] flex items-center gap-2">
              <CalendarPlus className="w-4 h-4 text-[#079FE0]" />
              Schedule Follow-up
            </h2>
            <div className="grid grid-cols-2 gap-2.5">
              <input
                type="date"
                required
                value={fDate}
                onChange={(e) => setFDate(e.target.value)}
                aria-label="Follow-up date"
                className="px-2.5 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-xs"
              />
              <input
                type="time"
                required
                value={fTime}
                onChange={(e) => setFTime(e.target.value)}
                aria-label="Follow-up time"
                className="px-2.5 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-xs"
              />
            </div>
            <select
              value={fMethod}
              onChange={(e) => setFMethod(e.target.value as ActivityType)}
              aria-label="Follow-up method"
              className="w-full px-2.5 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-xs"
            >
              {ACTIVITY_TYPES.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={fPurpose}
              onChange={(e) => setFPurpose(e.target.value)}
              placeholder="Purpose (e.g., Review quotation)"
              className="w-full px-2.5 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-xs"
            />
            <button
              type="submit"
              className="w-full py-2 rounded-lg bg-[#111827] hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer"
            >
              Schedule Follow-up
            </button>

            {followups.length > 0 && (
              <div className="pt-3 border-t border-slate-100 space-y-2">
                <p className="text-[11px] font-semibold text-slate-500 uppercase">Follow-up History</p>
                {followups.map((f) => (
                  <div key={f.id} className="text-xs p-2 rounded-lg bg-slate-50 border border-slate-100">
                    <div className="flex justify-between font-medium">
                      <span>
                        {formatDateBD(f.scheduledDate)} · {formatTime12h(f.scheduledTime)}
                      </span>
                      <span
                        className={
                          f.status === 'Completed'
                            ? 'text-emerald-700'
                            : f.isOverdue
                            ? 'text-rose-700'
                            : 'text-[#079FE0]'
                        }
                      >
                        {f.isOverdue ? 'Overdue' : f.status}
                      </span>
                    </div>
                    {f.purpose && <p className="text-slate-600 mt-0.5">{f.purpose}</p>}
                  </div>
                ))}
              </div>
            )}
          </form>

          {/* Linked Proofly Tasks */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display font-semibold text-sm text-[#111827]">
                Linked Proofly Tasks ({linkedTasks.length})
              </h2>
              <button
                type="button"
                onClick={() => onNavigate('proofly-tasks', '')}
                className="text-xs font-semibold text-[#079FE0] hover:underline cursor-pointer"
              >
                Open Tasks
              </button>
            </div>
            {linkedTasks.length === 0 ? (
              <p className="text-xs text-slate-500">No Proofly tasks linked to this lead.</p>
            ) : (
              <div className="space-y-2">
                {linkedTasks.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => onNavigate('proofly-tasks', t.id)}
                    className="w-full text-left p-2.5 rounded-lg bg-slate-50 border border-slate-200/80 hover:border-[#079FE0] space-y-1 cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[#111827] truncate">
                        {t.title}
                      </span>
                      <TaskStatusBadge status={t.status} />
                    </div>
                    <p className="text-[11px] text-slate-500">
                      {t.assignedEmployeeName}
                      {t.dueDate ? ` · Due ${formatDateBD(t.dueDate)}` : ''}
                    </p>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Right Chronological Activity Timeline Column */}
        <div className="lg:col-span-8 space-y-5">
          <form
            onSubmit={handleAddActivity}
            className="bg-white border border-slate-200 rounded-xl p-5 space-y-3"
          >
            <h2 className="font-display font-semibold text-sm text-[#111827] flex items-center gap-2">
              <Plus className="w-4 h-4 text-[#079FE0]" />
              Log New Activity (Preserves Full Discussion History)
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <select
                value={actType}
                onChange={(e) => setActType(e.target.value as ActivityType)}
                aria-label="Activity type"
                className="px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-xs"
              >
                {ACTIVITY_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
              <input
                type="text"
                value={actOutcome}
                onChange={(e) => setActOutcome(e.target.value)}
                placeholder="Outcome (e.g., Requested proposal)"
                className="px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-xs"
              />
              <input
                type="text"
                value={actAttachment}
                onChange={(e) => setActAttachment(e.target.value)}
                placeholder="Attachment reference (optional)"
                className="px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-xs"
              />
            </div>
            <textarea
              required
              rows={2}
              value={actSummary}
              onChange={(e) => setActSummary(e.target.value)}
              placeholder="Write discussion summary..."
              className="w-full px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm focus:bg-white focus:border-[#079FE0] focus:outline-none"
            />
            <div className="flex justify-end">
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-[#079FE0] hover:bg-[#0689C2] text-white text-xs font-semibold cursor-pointer"
              >
                Add Activity Record
              </button>
            </div>
          </form>

          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <h2 className="font-display font-semibold text-base text-[#111827] mb-4">
              Chronological Activity Timeline ({activities.length})
            </h2>
            {activities.length === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">
                No activities logged yet.
              </p>
            ) : (
              <div className="space-y-4">
                {activities.map((a) => (
                  <div
                    key={a.id}
                    className="p-4 rounded-xl bg-slate-50 border border-slate-200/80 space-y-1.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2">
                        <span className="px-2 py-0.5 rounded bg-[#079FE0]/10 text-[#079FE0] font-semibold">
                          {a.activityType}
                        </span>
                        <span className="font-semibold text-[#111827]">{a.employeeName}</span>
                      </div>
                      <span className="font-mono-tabular text-slate-500">
                        {formatDateBD(a.occurredAt)}
                      </span>
                    </div>
                    <p className="text-sm text-slate-800">{a.summary}</p>
                    {a.outcome && (
                      <p className="text-xs text-slate-600">
                        <strong>Outcome:</strong> {a.outcome}
                      </p>
                    )}
                    {a.attachmentName && (
                      <p className="text-xs text-[#079FE0]">Attachment: {a.attachmentName}</p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Won / Lost Transition Modal */}
      {pendingStage && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4" role="dialog" aria-modal="true">
          <form
            onSubmit={confirmStageTransition}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4"
          >
            <h3 className="text-lg font-display font-bold text-[#111827]">
              Move Lead to {pendingStage}
            </h3>
            {pendingStage === 'Won' ? (
              <>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="won-conv-date">
                    Conversion Date *
                  </label>
                  <input
                    id="won-conv-date"
                    type="date"
                    required
                    value={conversionDate}
                    onChange={(e) => setConversionDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="won-deal-val">
                    Deal Value (BDT ৳)
                  </label>
                  <input
                    id="won-deal-val"
                    type="number"
                    min="0"
                    value={dealValue}
                    onChange={(e) => setDealValue(e.target.value)}
                    placeholder="e.g., 50000"
                    className="w-full px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm"
                  />
                </div>
              </>
            ) : (
              <>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="lost-reason">
                    Lost Reason *
                  </label>
                  <select
                    id="lost-reason"
                    value={lostReason}
                    onChange={(e) => setLostReason(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm"
                  >
                    {LOST_REASONS.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="lost-closure-date">
                    Closure Date *
                  </label>
                  <input
                    id="lost-closure-date"
                    type="date"
                    required
                    value={closureDate}
                    onChange={(e) => setClosureDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm"
                  />
                </div>
              </>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPendingStage(null)}
                className="px-4 py-2 rounded-lg border border-slate-200 text-sm cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-[#079FE0] text-white text-sm font-semibold cursor-pointer"
              >
                Confirm Stage Change
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
