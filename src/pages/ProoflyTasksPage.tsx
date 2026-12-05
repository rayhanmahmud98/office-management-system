import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  History,
  Link2,
  Plus,
  RefreshCw,
  Send,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import { apiFetch } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { formatDateBD, sanitizeExternalUrl } from '../shared/crmRules';
import {
  PriorityBadge,
  ProofStatusBadge,
  TaskStatusBadge,
} from '../components/StatusBadge';
import {
  PRIORITY_OPTIONS,
  type Lead,
  type LeadPriority,
  type ProofSubmission,
  type TaskAssignment,
  type TaskItem,
  type TaskStatus,
  type User,
} from '../shared/types';
import type { NavKey } from '../components/Layout';

export function ProoflyTasksPage({
  onNavigate,
  initialTaskId,
}: {
  onNavigate: (nav: NavKey, paramId?: string) => void;
  initialTaskId?: string;
}) {
  const { user, refreshSession } = useAuth();
  const isManagerOrAdmin = user?.role === 'ADMIN' || user?.role === 'MANAGER';
  const isAdmin = user?.role === 'ADMIN';

  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [team, setTeam] = useState<User[]>([]);
  const [leads, setLeads] = useState<Lead[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');

  // Filters
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [assignedToFilter, setAssignedToFilter] = useState<string>('');
  const [overdueOnly, setOverdueOnly] = useState(false);
  const [search, setSearch] = useState('');

  // Create Task Modal
  const [createOpen, setCreateOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [assignedTo, setAssignedTo] = useState('');
  const [leadId, setLeadId] = useState('');
  const [priority, setPriority] = useState<LeadPriority>('Medium');
  const [dueDate, setDueDate] = useState('');
  const [requiresProof, setRequiresProof] = useState(true);
  const [creating, setCreating] = useState(false);

  // Task Detail & Proof Submission Modal
  const [selectedTask, setSelectedTask] = useState<TaskItem | null>(null);
  const [taskAssignments, setTaskAssignments] = useState<TaskAssignment[]>([]);
  const [taskSubmissions, setTaskSubmissions] = useState<ProofSubmission[]>([]);
  const [detailLoading, setDetailLoading] = useState(false);

  // Submit Proof / Completion Request Form
  const [proofUrl, setProofUrl] = useState('');
  const [submissionNote, setSubmissionNote] = useState('');
  const [submittingProof, setSubmittingProof] = useState(false);

  // Reassign Form
  const [reassignTo, setReassignTo] = useState('');
  const [reassignReason, setReassignReason] = useState('');

  const loadTasks = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams();
      if (statusFilter) qs.set('status', statusFilter);
      if (assignedToFilter) qs.set('assignedTo', assignedToFilter);
      if (overdueOnly) qs.set('overdue', 'true');
      if (search.trim()) qs.set('q', search.trim());

      const res = await apiFetch<{ tasks: TaskItem[] }>(`/proofly/tasks?${qs.toString()}`);
      setTasks(res.tasks);
    } catch (err: any) {
      setError(err.message || 'Failed to load tasks.');
    } finally {
      setLoading(false);
    }
  }, [statusFilter, assignedToFilter, overdueOnly, search]);

  useEffect(() => {
    loadTasks();
  }, [loadTasks]);

  useEffect(() => {
    if (!isManagerOrAdmin) return;
    Promise.all([
      apiFetch<{ team: User[] }>('/team').catch(() => ({ team: [] })),
      apiFetch<{ leads: Lead[] }>('/leads').catch(() => ({ leads: [] })),
    ]).then(([teamRes, leadsRes]) => {
      const activeStaff = (teamRes.team || []).filter((u) => u.isActive);
      setTeam(activeStaff);
      setLeads(leadsRes.leads || []);
      if (activeStaff.length > 0 && !assignedTo) {
        const defaultEmp = activeStaff.find((u) => u.role === 'EMPLOYEE') || activeStaff[0];
        setAssignedTo(defaultEmp.id);
      }
    });
  }, [isManagerOrAdmin, assignedTo]);

  const openTaskDetail = useCallback(async (taskId: string) => {
    setDetailLoading(true);
    setProofUrl('');
    setSubmissionNote('');
    setReassignReason('');
    try {
      const res = await apiFetch<{
        task: TaskItem;
        assignments: TaskAssignment[];
        submissions: ProofSubmission[];
      }>(`/proofly/tasks/${taskId}`);
      setSelectedTask(res.task);
      setTaskAssignments(res.assignments);
      setTaskSubmissions(res.submissions);
      setReassignTo(res.task.assignedTo);
    } catch (err: any) {
      setError(err.message || 'Failed to open task details.');
    } finally {
      setDetailLoading(false);
    }
  }, []);

  useEffect(() => {
    if (initialTaskId) {
      openTaskDetail(initialTaskId);
    }
  }, [initialTaskId, openTaskDetail]);

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setFeedback('');
    setCreating(true);
    try {
      await apiFetch('/proofly/tasks', {
        method: 'POST',
        body: JSON.stringify({
          title: title.trim(),
          description: description.trim(),
          assignedTo,
          leadId: leadId || null,
          priority,
          dueDate: dueDate || null,
          requiresProof,
        }),
      });
      setCreateOpen(false);
      setTitle('');
      setDescription('');
      setLeadId('');
      setDueDate('');
      setPriority('Medium');
      setRequiresProof(true);
      setFeedback('Task created and assigned successfully.');
      await loadTasks();
      await refreshSession();
    } catch (err: any) {
      setError(err.message || 'Failed to create task.');
    } finally {
      setCreating(false);
    }
  };

  const handleStartTask = async (taskId: string) => {
    setError('');
    try {
      await apiFetch(`/proofly/tasks/${taskId}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'IN_PROGRESS' as TaskStatus }),
      });
      setFeedback('Task marked In Progress.');
      await loadTasks();
      if (selectedTask?.id === taskId) {
        await openTaskDetail(taskId);
      }
      await refreshSession();
    } catch (err: any) {
      setError(err.message || 'Failed to update task status.');
    }
  };

  const handleCancelTask = async (taskId: string) => {
    setError('');
    try {
      await apiFetch(`/proofly/tasks/${taskId}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'CANCELLED' as TaskStatus }),
      });
      setFeedback('Task cancelled.');
      setSelectedTask(null);
      await loadTasks();
      await refreshSession();
    } catch (err: any) {
      setError(err.message || 'Failed to cancel task.');
    }
  };

  const handleDeleteTask = async (taskId: string) => {
    setError('');
    try {
      await apiFetch(`/proofly/tasks/${taskId}`, { method: 'DELETE' });
      setFeedback('Task removed.');
      setSelectedTask(null);
      await loadTasks();
      await refreshSession();
    } catch (err: any) {
      setError(err.message || 'Failed to delete task.');
    }
  };

  const handleReassignTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTask || !reassignTo || reassignTo === selectedTask.assignedTo) return;
    setError('');
    try {
      await apiFetch(`/proofly/tasks/${selectedTask.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          assignedTo: reassignTo,
          reassignmentReason: reassignReason.trim() || 'Reassigned by manager/admin',
        }),
      });
      setFeedback('Task reassigned and historical assignment recorded.');
      await loadTasks();
      await openTaskDetail(selectedTask.id);
      await refreshSession();
    } catch (err: any) {
      setError(err.message || 'Failed to reassign task.');
    }
  };

  const handleSubmitProof = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTask) return;
    setError('');
    setSubmittingProof(true);
    try {
      await apiFetch(`/proofly/tasks/${selectedTask.id}/proofs`, {
        method: 'POST',
        body: JSON.stringify({
          proofUrl: selectedTask.requiresProof ? proofUrl.trim() : null,
          submissionNote: submissionNote.trim(),
        }),
      });
      setFeedback(
        selectedTask.requiresProof
          ? 'Proof URL submitted for Admin/Manager verification.'
          : 'Completion request submitted for Admin/Manager approval.'
      );
      setProofUrl('');
      setSubmissionNote('');
      await loadTasks();
      await openTaskDetail(selectedTask.id);
      await refreshSession();
    } catch (err: any) {
      setError(err.message || 'Failed to submit.');
    } finally {
      setSubmittingProof(false);
    }
  };

  const isAssignee = selectedTask && selectedTask.assignedTo === user?.id;
  const canSubmitSelected =
    Boolean(selectedTask) &&
    Boolean(isAssignee) &&
    ['PENDING', 'IN_PROGRESS', 'REJECTED'].includes(selectedTask!.status);

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-display font-bold text-[#111827]">
            Proofly · Tasks &amp; Proof Verification
          </h1>
          <p className="text-sm text-slate-600">
            Tasks require proof submission or an approved completion request before becoming Completed.
          </p>
        </div>

        {isManagerOrAdmin && (
          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#079FE0] hover:bg-[#0689C2] text-white text-sm font-semibold cursor-pointer shrink-0"
          >
            <Plus className="w-4 h-4" />
            Create Task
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

      {/* Filter Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center gap-3">
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search task title, employee, or lead..."
          className="flex-1 min-w-[200px] px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-xs focus:bg-white focus:border-[#079FE0] focus:outline-none"
        />
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          aria-label="Filter by task status"
          className="px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-xs"
        >
          <option value="">All Statuses</option>
          <option value="PENDING">Pending</option>
          <option value="IN_PROGRESS">In Progress</option>
          <option value="SUBMITTED">Pending Review</option>
          <option value="REJECTED">Rejected</option>
          <option value="COMPLETED">Completed</option>
          <option value="CANCELLED">Cancelled</option>
        </select>

        {isManagerOrAdmin && (
          <select
            value={assignedToFilter}
            onChange={(e) => setAssignedToFilter(e.target.value)}
            aria-label="Filter by assignee"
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

        <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 cursor-pointer">
          <input
            type="checkbox"
            checked={overdueOnly}
            onChange={(e) => setOverdueOnly(e.target.checked)}
            className="rounded border-slate-300 text-[#079FE0]"
          />
          Overdue Only
        </label>

        <button
          type="button"
          onClick={loadTasks}
          className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-slate-200 text-xs font-medium hover:bg-slate-50 cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Refresh
        </button>
      </div>

      {/* Tasks Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {loading ? (
          <div className="h-48 animate-pulse bg-slate-50" />
        ) : tasks.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            No tasks match your current filters.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-4 py-3 font-semibold">Task</th>
                  <th className="px-4 py-3 font-semibold">Assigned To</th>
                  <th className="px-4 py-3 font-semibold">Verification Mode</th>
                  <th className="px-4 py-3 font-semibold">Priority</th>
                  <th className="px-4 py-3 font-semibold">Due Date</th>
                  <th className="px-4 py-3 font-semibold">Status</th>
                  <th className="px-4 py-3 font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {tasks.map((t) => (
                  <tr key={t.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        onClick={() => openTaskDetail(t.id)}
                        className="text-left font-semibold text-[#111827] hover:text-[#079FE0] cursor-pointer"
                      >
                        {t.title}
                      </button>
                      {t.leadTitle && (
                        <p className="text-[11px] text-slate-500 mt-0.5">
                          Lead: {t.companyName ? `${t.companyName} · ` : ''}
                          {t.leadTitle}
                        </p>
                      )}
                      {t.status === 'REJECTED' && t.latestSubmission?.rejectionReason && (
                        <p className="text-[11px] text-rose-700 mt-0.5 flex items-center gap-1">
                          <AlertCircle className="w-3 h-3 shrink-0" />
                          Rejected: {t.latestSubmission.rejectionReason}
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-3 font-medium text-slate-700">
                      {t.assignedEmployeeName}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex items-center px-2 py-0.5 rounded border text-[11px] font-medium ${
                          t.requiresProof
                            ? 'bg-[#F5F2E8] text-[#111827] border-[#B8AD89]/50'
                            : 'bg-slate-100 text-slate-700 border-slate-200'
                        }`}
                      >
                        {t.requiresProof ? 'Proof URL Required' : 'Completion Note Approval'}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <PriorityBadge priority={t.priority} />
                    </td>
                    <td className="px-4 py-3 font-mono-tabular whitespace-nowrap">
                      {t.dueDate ? (
                        <span className={t.isOverdue ? 'text-rose-700 font-semibold' : 'text-slate-700'}>
                          {formatDateBD(t.dueDate)}
                          {t.isOverdue && ' (Overdue)'}
                        </span>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <TaskStatusBadge status={t.status} />
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap space-x-2">
                      {t.assignedTo === user?.id && t.status === 'PENDING' && (
                        <button
                          type="button"
                          onClick={() => handleStartTask(t.id)}
                          className="px-2.5 py-1 rounded bg-sky-50 text-sky-700 border border-sky-200 hover:bg-sky-100 font-medium cursor-pointer"
                        >
                          Start
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => openTaskDetail(t.id)}
                        className="px-2.5 py-1 rounded bg-[#111827] text-white hover:bg-slate-800 font-medium cursor-pointer"
                      >
                        {t.assignedTo === user?.id && ['PENDING', 'IN_PROGRESS', 'REJECTED'].includes(t.status)
                          ? t.requiresProof
                            ? 'Submit Proof'
                            : 'Request Completion'
                          : 'Details'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Create Task Modal */}
      {createOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleCreateTask}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-lg p-6 space-y-4 max-h-[92vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-display font-bold text-[#111827]">Create Proofly Task</h2>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Task Title *</label>
              <input
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g., Prepare proposal deck and send client link"
                className="w-full px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm focus:bg-white focus:border-[#079FE0] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Description</label>
              <textarea
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Clear deliverables and proof expectations..."
                className="w-full px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm focus:bg-white focus:border-[#079FE0] focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Assign To *</label>
                <select
                  required
                  value={assignedTo}
                  onChange={(e) => setAssignedTo(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm"
                >
                  {team.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name} ({u.role})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Priority</label>
                <select
                  value={priority}
                  onChange={(e) => setPriority(e.target.value as LeadPriority)}
                  className="w-full px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm"
                >
                  {PRIORITY_OPTIONS.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Due Date</label>
                <input
                  type="date"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Linked CRM Lead (Optional)
                </label>
                <select
                  value={leadId}
                  onChange={(e) => setLeadId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm"
                >
                  <option value="">None (Internal Ops Task)</option>
                  {leads.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.companyName} — {l.title}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="p-3 rounded-lg bg-[#F5F2E8]/70 border border-[#B8AD89]/40">
              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={requiresProof}
                  onChange={(e) => setRequiresProof(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300 text-[#079FE0]"
                />
                <div className="text-xs">
                  <p className="font-semibold text-[#111827]">Require Proof URL for Verification</p>
                  <p className="text-slate-600 mt-0.5">
                    When unchecked, the assignee must still submit a Completion Request with a mandatory note for Manager/Admin approval before completion.
                  </p>
                </div>
              </label>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="px-4 py-2 rounded-lg border border-slate-200 text-sm cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={creating}
                className="px-4 py-2 rounded-lg bg-[#079FE0] hover:bg-[#0689C2] text-white text-sm font-semibold cursor-pointer disabled:opacity-60"
              >
                {creating ? 'Creating...' : 'Assign Task'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Task Detail Drawer / Modal */}
      {selectedTask && (
        <div
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl p-6 space-y-5 max-h-[92vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <TaskStatusBadge status={selectedTask.status} />
                  <PriorityBadge priority={selectedTask.priority} />
                  <span className="px-2 py-0.5 rounded border text-[11px] bg-[#F5F2E8] border-[#B8AD89]/40 font-medium">
                    {selectedTask.requiresProof ? 'Proof URL Required' : 'Completion Request Approval'}
                  </span>
                </div>
                <h2 className="text-xl font-display font-bold text-[#111827] mt-2">
                  {selectedTask.title}
                </h2>
                <p className="text-xs text-slate-600 mt-1">
                  Assigned to <strong>{selectedTask.assignedEmployeeName}</strong>
                  {selectedTask.dueDate && ` · Due ${formatDateBD(selectedTask.dueDate)}`}
                  {selectedTask.leadId && selectedTask.leadTitle && (
                    <>
                      {' · Lead: '}
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedTask(null);
                          onNavigate('lead-profile', selectedTask.leadId!);
                        }}
                        className="text-[#079FE0] font-semibold hover:underline cursor-pointer"
                      >
                        {selectedTask.leadTitle}
                      </button>
                    </>
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedTask(null)}
                className="p-1 text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {detailLoading ? (
              <div className="h-32 animate-pulse bg-slate-50 rounded-lg" />
            ) : (
              <>
                {selectedTask.description && (
                  <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-700 whitespace-pre-line">
                    {selectedTask.description}
                  </div>
                )}

                {/* Employee Proof / Completion Submission Form */}
                {canSubmitSelected && (
                  <form
                    onSubmit={handleSubmitProof}
                    className="p-4 rounded-xl bg-sky-50/50 border border-sky-200 space-y-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-sm font-display font-bold text-[#111827] flex items-center gap-1.5">
                        {selectedTask.requiresProof ? (
                          <>
                            <Link2 className="w-4 h-4 text-[#079FE0]" />
                            Submit Proof for Verification
                          </>
                        ) : (
                          <>
                            <CheckCircle2 className="w-4 h-4 text-[#079FE0]" />
                            Submit Completion Request
                          </>
                        )}
                      </h3>
                      {selectedTask.status === 'PENDING' && (
                        <button
                          type="button"
                          onClick={() => handleStartTask(selectedTask.id)}
                          className="text-xs font-semibold text-[#079FE0] hover:underline cursor-pointer"
                        >
                          Mark In Progress First
                        </button>
                      )}
                    </div>

                    {selectedTask.requiresProof && (
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          Proof URL (Google Drive, Figma, Live Link, Screenshot URL) *
                        </label>
                        <input
                          type="url"
                          required
                          value={proofUrl}
                          onChange={(e) => setProofUrl(e.target.value)}
                          placeholder="https://..."
                          className="w-full px-3 py-2 rounded-lg bg-white border border-slate-200 text-sm focus:border-[#079FE0] focus:outline-none"
                        />
                      </div>
                    )}

                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        {selectedTask.requiresProof
                          ? 'Submission Note (Optional)'
                          : 'Completion Note (Mandatory for Non-Proof Tasks) *'}
                      </label>
                      <textarea
                        rows={2}
                        required={!selectedTask.requiresProof}
                        value={submissionNote}
                        onChange={(e) => setSubmissionNote(e.target.value)}
                        placeholder={
                          selectedTask.requiresProof
                            ? 'Summarize what was completed...'
                            : 'Describe the completed work so Manager/Admin can approve...'
                        }
                        className="w-full px-3 py-2 rounded-lg bg-white border border-slate-200 text-sm focus:border-[#079FE0] focus:outline-none"
                      />
                    </div>

                    <div className="flex justify-end">
                      <button
                        type="submit"
                        disabled={submittingProof}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#079FE0] hover:bg-[#0689C2] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                      >
                        <Send className="w-3.5 h-3.5" />
                        {submittingProof
                          ? 'Submitting...'
                          : selectedTask.requiresProof
                          ? 'Submit Proof'
                          : 'Request Completion'}
                      </button>
                    </div>
                  </form>
                )}

                {/* Pending Review Notice */}
                {selectedTask.status === 'SUBMITTED' && (
                  <div className="p-3.5 rounded-lg bg-amber-50 border border-amber-200 flex items-center justify-between gap-3 text-xs text-amber-900">
                    <span>
                      Submission is currently <strong>Pending Review</strong> by Admin or Manager.
                    </span>
                    {isManagerOrAdmin && selectedTask.latestSubmission?.submittedBy !== user?.id && (
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedTask(null);
                          onNavigate('proofly-reviews');
                        }}
                        className="px-3 py-1.5 rounded-lg bg-[#111827] text-white font-semibold cursor-pointer shrink-0"
                      >
                        Go to Proof Reviews
                      </button>
                    )}
                  </div>
                )}

                {/* Manager / Admin Controls: Reassign, Cancel, Delete */}
                {isManagerOrAdmin &&
                  selectedTask.status !== 'COMPLETED' &&
                  selectedTask.status !== 'CANCELLED' && (
                    <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
                      {selectedTask.status !== 'SUBMITTED' && (
                        <form onSubmit={handleReassignTask} className="flex flex-wrap items-end gap-2">
                          <div className="flex-1 min-w-[160px]">
                            <label className="block text-[11px] font-medium text-slate-600 mb-1">
                              Reassign Employee
                            </label>
                            <select
                              value={reassignTo}
                              onChange={(e) => setReassignTo(e.target.value)}
                              className="w-full px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 text-xs"
                            >
                              {team.map((u) => (
                                <option key={u.id} value={u.id}>
                                  {u.name} ({u.role})
                                </option>
                              ))}
                            </select>
                          </div>
                          <div className="flex-1 min-w-[160px]">
                            <label className="block text-[11px] font-medium text-slate-600 mb-1">
                              Reason
                            </label>
                            <input
                              value={reassignReason}
                              onChange={(e) => setReassignReason(e.target.value)}
                              placeholder="Reason for reassignment"
                              className="w-full px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 text-xs"
                            />
                          </div>
                          <button
                            type="submit"
                            disabled={reassignTo === selectedTask.assignedTo}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#111827] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                          >
                            <UserCheck className="w-3.5 h-3.5" />
                            Reassign
                          </button>
                        </form>
                      )}

                      <div className="flex items-center justify-end gap-2 pt-1">
                        {selectedTask.status !== 'SUBMITTED' && (
                          <button
                            type="button"
                            onClick={() => handleCancelTask(selectedTask.id)}
                            className="px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                          >
                            Cancel Task
                          </button>
                        )}
                        {isAdmin && (
                          <button
                            type="button"
                            onClick={() => handleDeleteTask(selectedTask.id)}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-rose-50 border border-rose-200 text-xs font-medium text-rose-700 hover:bg-rose-100 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            Delete Task
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                {/* Submission History */}
                <div>
                  <h3 className="text-xs font-semibold text-slate-600 uppercase tracking-wider mb-2">
                    Submission &amp; Review History ({taskSubmissions.length})
                  </h3>
                  {taskSubmissions.length === 0 ? (
                    <p className="text-xs text-slate-500">No submissions recorded yet.</p>
                  ) : (
                    <div className="space-y-2.5">
                      {taskSubmissions.map((sub) => {
                        const safeUrl = sanitizeExternalUrl(sub.proofUrl);
                        return (
                          <div
                            key={sub.id}
                            className="p-3 rounded-lg border border-slate-200 bg-white text-xs space-y-1.5"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-[#111827]">
                                Attempt #{sub.attemptNumber} ·{' '}
                                {sub.submissionType === 'PROOF_URL'
                                  ? 'Proof URL'
                                  : 'Completion Request'}{' '}
                                by {sub.submittedByName || 'Employee'}
                              </span>
                              <ProofStatusBadge status={sub.status} />
                            </div>
                            {safeUrl && (
                              <a
                                href={safeUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-[#079FE0] hover:underline break-all"
                              >
                                <ExternalLink className="w-3 h-3 shrink-0" />
                                {safeUrl}
                              </a>
                            )}
                            {sub.submissionNote && (
                              <p className="text-slate-700">{sub.submissionNote}</p>
                            )}
                            {sub.rejectionReason && (
                              <p className="text-rose-700 font-medium">
                                Rejection Reason: {sub.rejectionReason}
                              </p>
                            )}
                            {sub.reviewNote && (
                              <p className="text-slate-600">Review Note: {sub.reviewNote}</p>
                            )}
                            <p className="text-[11px] text-slate-400 font-mono-tabular">
                              Submitted {formatDateBD(sub.submittedAt)}
                              {sub.reviewedAt &&
                                ` · Reviewed ${formatDateBD(sub.reviewedAt)} by ${sub.reviewedByName || 'Reviewer'}`}
                            </p>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Assignment History */}
                <div>
                  <h3 className="text-xs font-semibold text-slate-600 uppercase tracking-wider mb-2 flex items-center gap-1">
                    <History className="w-3.5 h-3.5" />
                    Assignment History ({taskAssignments.length})
                  </h3>
                  <div className="space-y-1.5 text-xs">
                    {taskAssignments.map((a) => (
                      <div
                        key={a.id}
                        className="px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 flex flex-wrap justify-between gap-2"
                      >
                        <span>
                          <strong>{a.assignedToName}</strong> (assigned by {a.assignedByName})
                          {a.reassignmentReason && ` — ${a.reassignmentReason}`}
                        </span>
                        <span className="font-mono-tabular text-slate-500">
                          {formatDateBD(a.assignedAt)}
                          {a.unassignedAt ? ` → ${formatDateBD(a.unassignedAt)}` : ' (Current)'}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
