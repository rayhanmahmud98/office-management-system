import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, ExternalLink, RefreshCw, X, XCircle } from 'lucide-react';
import { apiFetch } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { formatDateBD, sanitizeExternalUrl } from '../shared/crmRules';
import { ProofStatusBadge } from '../components/StatusBadge';
import type { ProofSubmission } from '../shared/types';

interface EnrichedSubmission extends ProofSubmission {
  taskPriority?: string;
  taskDueDate?: string | null;
  leadId?: string | null;
  leadTitle?: string | null;
  companyName?: string | null;
}

export function ProoflyReviewsPage() {
  const { user, refreshSession } = useAuth();
  const [submissions, setSubmissions] = useState<EnrichedSubmission[]>([]);
  const [statusTab, setStatusTab] = useState<'PENDING' | 'APPROVED' | 'REJECTED' | 'ALL'>('PENDING');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');

  // Reject Modal state
  const [rejectingSub, setRejectingSub] = useState<EnrichedSubmission | null>(null);
  const [rejectionReason, setRejectionReason] = useState('');
  const [reviewNote, setReviewNote] = useState('');
  const [submittingReview, setSubmittingReview] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = statusTab !== 'ALL' ? `?status=${statusTab}` : '';
      const res = await apiFetch<{ submissions: EnrichedSubmission[] }>(`/proofly/proofs${qs}`);
      setSubmissions(res.submissions);
    } catch (err: any) {
      setError(err.message || 'Failed to load proof submissions.');
    } finally {
      setLoading(false);
    }
  }, [statusTab]);

  useEffect(() => {
    load();
  }, [load]);

  const handleApprove = async (sub: EnrichedSubmission) => {
    setError('');
    setFeedback('');
    setSubmittingReview(true);
    try {
      await apiFetch(`/proofly/proofs/${sub.id}/review`, {
        method: 'POST',
        body: JSON.stringify({
          decision: 'APPROVED',
          reviewNote: 'Approved',
        }),
      });
      setFeedback(`Approved attempt #${sub.attemptNumber} for "${sub.taskTitle}". Task is now COMPLETED.`);
      await load();
      await refreshSession();
    } catch (err: any) {
      setError(err.message || 'Failed to approve submission.');
    } finally {
      setSubmittingReview(false);
    }
  };

  const handleRejectSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectingSub) return;
    setError('');
    setFeedback('');
    setSubmittingReview(true);
    try {
      await apiFetch(`/proofly/proofs/${rejectingSub.id}/review`, {
        method: 'POST',
        body: JSON.stringify({
          decision: 'REJECTED',
          rejectionReason: rejectionReason.trim(),
          reviewNote: reviewNote.trim(),
        }),
      });
      setFeedback(`Rejected attempt #${rejectingSub.attemptNumber} for "${rejectingSub.taskTitle}".`);
      setRejectingSub(null);
      setRejectionReason('');
      setReviewNote('');
      await load();
      await refreshSession();
    } catch (err: any) {
      setError(err.message || 'Failed to reject submission.');
    } finally {
      setSubmittingReview(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-display font-bold text-[#111827]">
            Proof &amp; Completion Reviews
          </h1>
          <p className="text-sm text-slate-600">
            Verify submitted proof URLs and non-proof completion requests. Self-approval is strictly blocked.
          </p>
        </div>

        <button
          type="button"
          onClick={load}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold cursor-pointer self-start sm:self-auto"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Refresh Queue
        </button>
      </div>

      <div className="inline-flex gap-1 p-1 bg-white border border-slate-200 rounded-lg">
        {(
          [
            ['PENDING', 'Pending Review'],
            ['APPROVED', 'Approved'],
            ['REJECTED', 'Rejected'],
            ['ALL', 'All Submissions'],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => setStatusTab(k)}
            className={`px-3.5 py-1.5 rounded-md text-xs font-medium cursor-pointer ${
              statusTab === k ? 'bg-[#079FE0] text-white' : 'text-slate-600 hover:bg-slate-50'
            }`}
          >
            {label}
          </button>
        ))}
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

      {loading ? (
        <div className="h-48 bg-white border border-slate-200 rounded-xl animate-pulse" />
      ) : submissions.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
          No submissions in this queue.
        </div>
      ) : (
        <div className="space-y-3">
          {submissions.map((sub) => {
            const safeUrl = sanitizeExternalUrl(sub.proofUrl);
            const isSelf = sub.submittedBy === user?.id;
            return (
              <div
                key={sub.id}
                className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
              >
                <div className="space-y-1.5 flex-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <ProofStatusBadge status={sub.status} />
                    <span className="px-2 py-0.5 rounded bg-[#F5F2E8] border border-[#B8AD89]/40 text-[11px] font-medium text-[#111827]">
                      {sub.submissionType === 'PROOF_URL'
                        ? 'Proof URL'
                        : 'Non-Proof Completion Request'}
                    </span>
                    <span className="text-xs font-mono-tabular text-slate-500">
                      Attempt #{sub.attemptNumber}
                    </span>
                  </div>

                  <h2 className="text-base font-display font-bold text-[#111827]">
                    {sub.taskTitle}
                  </h2>

                  <p className="text-xs text-slate-600">
                    Submitted by <strong>{sub.submittedByName}</strong> on{' '}
                    <span className="font-mono-tabular">{formatDateBD(sub.submittedAt)}</span>
                    {sub.leadTitle && ` · Lead: ${sub.companyName || ''} — ${sub.leadTitle}`}
                  </p>

                  {safeUrl && (
                    <a
                      href={safeUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#079FE0] hover:underline break-all"
                    >
                      <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                      {safeUrl}
                    </a>
                  )}

                  {sub.submissionNote && (
                    <p className="text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg p-2.5 mt-1">
                      {sub.submissionNote}
                    </p>
                  )}

                  {sub.rejectionReason && (
                    <p className="text-xs text-rose-700 font-medium">
                      Rejection Reason: {sub.rejectionReason}
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {sub.status === 'PENDING' && (
                    isSelf ? (
                      <span className="px-3 py-1.5 rounded-lg bg-slate-100 text-slate-500 text-xs font-medium">
                        Self-approval blocked
                      </span>
                    ) : (
                      <>
                        <button
                          type="button"
                          disabled={submittingReview}
                          onClick={() => {
                            setRejectingSub(sub);
                            setRejectionReason('');
                            setReviewNote('');
                          }}
                          className="inline-flex items-center gap-1 px-3.5 py-2 rounded-lg border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 text-xs font-semibold cursor-pointer"
                        >
                          <XCircle className="w-4 h-4" />
                          Reject
                        </button>
                        <button
                          type="button"
                          disabled={submittingReview}
                          onClick={() => handleApprove(sub)}
                          className="inline-flex items-center gap-1 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                        >
                          <CheckCircle2 className="w-4 h-4" />
                          Approve &amp; Complete
                        </button>
                      </>
                    )
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {rejectingSub && (
        <div
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleRejectSubmit}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-display font-bold text-[#111827]">
                Reject Submission
              </h3>
              <button
                type="button"
                onClick={() => setRejectingSub(null)}
                className="p-1 text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-slate-600">
              Task: <strong>{rejectingSub.taskTitle}</strong> (Attempt #{rejectingSub.attemptNumber})
            </p>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Rejection Reason (Mandatory) *
              </label>
              <textarea
                required
                rows={3}
                value={rejectionReason}
                onChange={(e) => setRejectionReason(e.target.value)}
                placeholder="Explain clearly what needs to be fixed or verified..."
                className="w-full px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm focus:bg-white focus:border-[#079FE0] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Additional Note (Optional)
              </label>
              <input
                value={reviewNote}
                onChange={(e) => setReviewNote(e.target.value)}
                placeholder="Internal review guidance"
                className="w-full px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRejectingSub(null)}
                className="px-4 py-2 rounded-lg border border-slate-200 text-sm cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submittingReview}
                className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-sm font-semibold cursor-pointer disabled:opacity-60"
              >
                Confirm Rejection
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
