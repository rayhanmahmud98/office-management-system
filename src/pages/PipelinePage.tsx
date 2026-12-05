import React, { useCallback, useEffect, useState } from 'react';
import { Calendar, GripVertical } from 'lucide-react';
import { apiFetch } from '../api/client';
import { formatBDT, formatDateBD, getDhakaDateString } from '../shared/crmRules';
import { PriorityBadge } from '../components/StatusBadge';
import { LOST_REASONS, PIPELINE_STAGES, type Lead, type LeadStatus } from '../shared/types';
import type { NavKey } from '../components/Layout';

export function PipelinePage({ onNavigate }: { onNavigate: (nav: NavKey, paramId?: string) => void }) {
  const [leads, setLeads] = useState<Lead[]>([]);
  const [loading, setLoading] = useState(true);
  const [draggedLeadId, setDraggedLeadId] = useState<string | null>(null);

  const [pendingMove, setPendingMove] = useState<{ lead: Lead; targetStage: LeadStatus } | null>(null);
  const [conversionDate, setConversionDate] = useState(getDhakaDateString());
  const [dealValue, setDealValue] = useState('');
  const [lostReason, setLostReason] = useState('Price');
  const [closureDate, setClosureDate] = useState(getDhakaDateString());
  const [error, setError] = useState('');

  const loadLeads = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ leads: Lead[] }>('/leads');
      setLeads(res.leads);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadLeads();
  }, [loadLeads]);

  const moveLeadToStage = async (lead: Lead, targetStage: LeadStatus) => {
    if (lead.status === targetStage) return;
    setError('');

    if (targetStage === 'Won' || targetStage === 'Lost') {
      setDealValue(lead.dealValue !== null ? String(lead.dealValue) : '');
      setConversionDate(getDhakaDateString());
      setClosureDate(getDhakaDateString());
      setPendingMove({ lead, targetStage });
      return;
    }

    try {
      await apiFetch(`/leads/${lead.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: targetStage }),
      });
      setLeads((prev) =>
        prev.map((l) => (l.id === lead.id ? { ...l, status: targetStage } : l))
      );
    } catch (err: any) {
      setError(err.message || 'Failed to update stage.');
    }
  };

  const confirmModalMove = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingMove) return;
    const { lead, targetStage } = pendingMove;
    try {
      await apiFetch(`/leads/${lead.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          status: targetStage,
          conversionDate: targetStage === 'Won' ? conversionDate : null,
          dealValue:
            targetStage === 'Won' && dealValue.trim() !== '' ? Number(dealValue) : lead.dealValue,
          lostReason: targetStage === 'Lost' ? lostReason : null,
          closureDate: targetStage === 'Lost' ? closureDate : null,
        }),
      });
      setPendingMove(null);
      loadLeads();
    } catch (err: any) {
      setError(err.message);
    }
  };

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-display font-bold text-[#111827]">Lead Pipeline</h1>
        <p className="text-sm text-slate-600">
          Drag cards across stages or use the stage selector. Moving to Won or Lost enforces
          required closure records.
        </p>
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">
          {error}
        </div>
      )}

      {loading ? (
        <div className="h-96 bg-white border border-slate-200 rounded-xl animate-pulse" />
      ) : (
        <div className="flex gap-3.5 overflow-x-auto pb-4">
          {PIPELINE_STAGES.map((stage) => {
            const stageLeads = leads.filter((l) => l.status === stage);
            const stageTotal = stageLeads.reduce((acc, l) => acc + (l.dealValue || 0), 0);
            return (
              <div
                key={stage}
                onDragOver={(e) => e.preventDefault()}
                onDrop={() => {
                  if (!draggedLeadId) return;
                  const targetLead = leads.find((l) => l.id === draggedLeadId);
                  setDraggedLeadId(null);
                  if (targetLead) moveLeadToStage(targetLead, stage);
                }}
                className="w-[290px] shrink-0 bg-white border border-slate-200 rounded-xl flex flex-col max-h-[75vh]"
              >
                <div className="px-3.5 py-3 border-b border-slate-200 bg-slate-50 rounded-t-xl">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-xs font-display font-bold text-[#111827] uppercase tracking-wide">
                      {stage}
                    </h2>
                    <span className="px-2 py-0.5 rounded bg-white border border-slate-200 text-[11px] font-mono-tabular font-semibold text-[#111827]">
                      {stageLeads.length}
                    </span>
                  </div>
                  {stageTotal > 0 && (
                    <p className="text-[11px] font-mono-tabular text-slate-500 mt-0.5">
                      {formatBDT(stageTotal)}
                    </p>
                  )}
                </div>

                <div className="p-2.5 space-y-2.5 overflow-y-auto flex-1">
                  {stageLeads.length === 0 ? (
                    <p className="text-xs text-slate-400 text-center py-6">Drop lead here</p>
                  ) : (
                    stageLeads.map((l) => (
                      <div
                        key={l.id}
                        draggable
                        onDragStart={() => setDraggedLeadId(l.id)}
                        className="p-3 rounded-lg bg-[#F3F4F6]/60 border border-slate-200 hover:border-[#079FE0] space-y-2 transition-colors"
                      >
                        <div className="flex items-start justify-between gap-1.5">
                          <div className="min-w-0">
                            <p className="text-[11px] font-semibold text-[#079FE0] truncate">
                              {l.companyName}
                            </p>
                            <button
                              type="button"
                              onClick={() => onNavigate('lead-profile', l.id)}
                              className="text-xs font-bold text-[#111827] hover:text-[#079FE0] text-left line-clamp-2 cursor-pointer"
                            >
                              {l.title}
                            </button>
                          </div>
                          <GripVertical className="w-4 h-4 text-slate-400 shrink-0 cursor-grab" />
                        </div>

                        <p className="text-[11px] text-slate-600 truncate">
                          {l.services.join(', ')}
                        </p>

                        <div className="flex items-center justify-between gap-2">
                          <PriorityBadge priority={l.priority} />
                          <span className="text-[11px] font-mono-tabular font-semibold text-[#111827]">
                            {l.dealValue !== null ? formatBDT(l.dealValue) : '—'}
                          </span>
                        </div>

                        <div className="pt-2 border-t border-slate-200/80 flex items-center justify-between text-[11px] text-slate-500">
                          <span className="truncate">{l.assignedEmployeeName}</span>
                          {l.nextFollowupDate && (
                            <span className="inline-flex items-center gap-1 font-mono-tabular shrink-0">
                              <Calendar className="w-3 h-3" />
                              {formatDateBD(l.nextFollowupDate)}
                            </span>
                          )}
                        </div>

                        <select
                          aria-label={`Move ${l.title} to stage`}
                          value={l.status}
                          onChange={(e) => moveLeadToStage(l, e.target.value as LeadStatus)}
                          className="w-full px-2 py-1 rounded bg-white border border-slate-200 text-[11px] text-slate-700"
                        >
                          {PIPELINE_STAGES.map((st) => (
                            <option key={st} value={st}>
                              Stage: {st}
                            </option>
                          ))}
                        </select>
                      </div>
                    ))
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {pendingMove && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4" role="dialog" aria-modal="true">
          <form
            onSubmit={confirmModalMove}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4"
          >
            <h3 className="text-lg font-display font-bold text-[#111827]">
              Move &ldquo;{pendingMove.lead.companyName}&rdquo; to {pendingMove.targetStage}
            </h3>
            {pendingMove.targetStage === 'Won' ? (
              <>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="pipe-conv-date">
                    Conversion Date *
                  </label>
                  <input
                    id="pipe-conv-date"
                    type="date"
                    required
                    value={conversionDate}
                    onChange={(e) => setConversionDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="pipe-deal-val">
                    Deal Value (BDT ৳)
                  </label>
                  <input
                    id="pipe-deal-val"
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
                  <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="pipe-lost-reason">
                    Lost Reason *
                  </label>
                  <select
                    id="pipe-lost-reason"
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
                  <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="pipe-closure-date">
                    Closure Date *
                  </label>
                  <input
                    id="pipe-closure-date"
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
                onClick={() => setPendingMove(null)}
                className="px-4 py-2 rounded-lg border border-slate-200 text-sm cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-[#079FE0] text-white text-sm font-semibold cursor-pointer"
              >
                Save Stage
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
