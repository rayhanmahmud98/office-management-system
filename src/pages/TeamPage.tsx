import React, { useCallback, useEffect, useState } from 'react';
import { ArrowRightLeft, Pencil, Plus, Shield, UserCheck, UserX } from 'lucide-react';
import { apiFetch } from '../api/client';
import { useAuth } from '../context/AuthContext';
import type { User, UserRole } from '../shared/types';
import type { NavKey } from '../components/Layout';

interface TeamMember extends User {
  performance: {
    assignedLeads: number;
    createdLeads: number;
    completedFollowups: number;
    overdueFollowups: number;
    wonDeals: number;
    lostDeals: number;
    qualifiedConversionRate: number;
    overallConversionRate: number;
  };
}

export function TeamPage({ onNavigate }: { onNavigate: (nav: NavKey, paramId?: string) => void }) {
  const { user } = useAuth();
  const [team, setTeam] = useState<TeamMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');

  // Add / Edit Employee modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<TeamMember | null>(null);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [role, setRole] = useState<UserRole>('EMPLOYEE');
  const [designation, setDesignation] = useState('');
  const [password, setPassword] = useState('');

  // Reassign modal
  const [reassignFrom, setReassignFrom] = useState<TeamMember | null>(null);
  const [reassignToId, setReassignToId] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ team: TeamMember[] }>('/team');
      setTeam(res.team);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const openAdd = () => {
    setEditing(null);
    setName('');
    setEmail('');
    setPhone('');
    setRole('EMPLOYEE');
    setDesignation('Business Development Executive');
    setPassword('');
    setError('');
    setModalOpen(true);
  };

  const openEdit = (m: TeamMember) => {
    setEditing(m);
    setName(m.name);
    setEmail(m.email);
    setPhone(m.phone);
    setRole(m.role);
    setDesignation(m.designation);
    setPassword('');
    setError('');
    setModalOpen(true);
  };

  const handleSaveEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      if (editing) {
        await apiFetch(`/team/${editing.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            name,
            phone,
            role,
            designation,
            password: password || undefined,
          }),
        });
        setFeedback(`Updated employee ${name}.`);
      } else {
        await apiFetch('/team', {
          method: 'POST',
          body: JSON.stringify({ name, email, phone, role, designation, password }),
        });
        setFeedback(`Created employee account for ${name} (${role}).`);
      }
      setModalOpen(false);
      load();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const toggleActive = async (m: TeamMember) => {
    setError('');
    try {
      await apiFetch(`/team/${m.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !m.isActive }),
      });
      setFeedback(
        m.isActive
          ? `${m.name} deactivated. All historical activity records remain preserved.`
          : `${m.name} reactivated.`
      );
      load();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleReassign = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reassignFrom || !reassignToId) return;
    try {
      const res = await apiFetch<{ reassignedCount: number }>(`/team/${reassignFrom.id}/reassign`, {
        method: 'POST',
        body: JSON.stringify({ toEmployeeId: reassignToId }),
      });
      setReassignFrom(null);
      setFeedback(`Reassigned ${res.reassignedCount} open lead(s).`);
      load();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const isAdmin = user?.role === 'ADMIN';
  const canReassign = user?.role === 'ADMIN' || user?.role === 'MANAGER';

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-display font-bold text-[#111827]">Team Members</h1>
          <p className="text-sm text-slate-600">
            Manage employee accounts, role permissions, lead reassignments, and conversion metrics.
          </p>
        </div>
        {isAdmin && (
          <button
            type="button"
            onClick={openAdd}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#079FE0] hover:bg-[#0689C2] text-white text-sm font-medium cursor-pointer self-start"
          >
            <Plus className="w-4 h-4" />
            Add Employee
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

      {loading ? (
        <div className="h-64 bg-white border border-slate-200 rounded-xl animate-pulse" />
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600 uppercase tracking-wider">
                  <th className="py-3 px-4">Employee</th>
                  <th className="py-3 px-3">Role</th>
                  <th className="py-3 px-3">Status</th>
                  <th className="py-3 px-3 text-right">Assigned</th>
                  <th className="py-3 px-3 text-right">Created</th>
                  <th className="py-3 px-3 text-right">Follow-ups Done</th>
                  <th className="py-3 px-3 text-right">Overdue</th>
                  <th className="py-3 px-3 text-right">Won / Lost</th>
                  <th className="py-3 px-3 text-right">Conv. Rate</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {team.map((m) => (
                  <tr key={m.id} className="hover:bg-slate-50/80">
                    <td className="py-3 px-4">
                      <button
                        type="button"
                        onClick={() => onNavigate('employee-profile', m.id)}
                        className="flex items-center gap-2.5 text-left group cursor-pointer"
                      >
                        <div
                          className="w-8 h-8 rounded-full flex items-center justify-center text-white text-xs font-semibold shrink-0"
                          style={{ backgroundColor: m.avatarColor }}
                        >
                          {m.name.slice(0, 2).toUpperCase()}
                        </div>
                        <div>
                          <p className="font-semibold text-[#111827] group-hover:text-[#079FE0]">
                            {m.name}
                          </p>
                          <p className="text-[11px] text-slate-500">
                            {m.designation} · {m.email}
                          </p>
                        </div>
                      </button>
                    </td>
                    <td className="py-3 px-3">
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-semibold">
                        <Shield className="w-3 h-3 text-[#079FE0]" />
                        {m.role}
                      </span>
                    </td>
                    <td className="py-3 px-3">
                      {m.isActive ? (
                        <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 font-medium">
                          Active
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-500 border border-slate-200 font-medium">
                          Deactivated
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-3 text-right font-mono-tabular font-semibold">
                      {m.performance.assignedLeads}
                    </td>
                    <td className="py-3 px-3 text-right font-mono-tabular">
                      {m.performance.createdLeads}
                    </td>
                    <td className="py-3 px-3 text-right font-mono-tabular text-emerald-700">
                      {m.performance.completedFollowups}
                    </td>
                    <td className="py-3 px-3 text-right font-mono-tabular text-rose-700">
                      {m.performance.overdueFollowups}
                    </td>
                    <td className="py-3 px-3 text-right font-mono-tabular">
                      <span className="text-emerald-700 font-semibold">
                        {m.performance.wonDeals}
                      </span>{' '}
                      / <span className="text-slate-500">{m.performance.lostDeals}</span>
                    </td>
                    <td className="py-3 px-3 text-right font-mono-tabular font-semibold">
                      {m.performance.overallConversionRate}%
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        {canReassign && (
                          <button
                            type="button"
                            onClick={() => {
                              setReassignFrom(m);
                              const other = team.find((t) => t.id !== m.id && t.isActive);
                              setReassignToId(other?.id || '');
                            }}
                            title="Reassign Open Leads"
                            className="p-1.5 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
                          >
                            <ArrowRightLeft className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {isAdmin && (
                          <>
                            <button
                              type="button"
                              onClick={() => openEdit(m)}
                              title="Edit Employee"
                              className="p-1.5 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => toggleActive(m)}
                              title={m.isActive ? 'Deactivate' : 'Reactivate'}
                              className="p-1.5 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
                            >
                              {m.isActive ? (
                                <UserX className="w-3.5 h-3.5 text-rose-600" />
                              ) : (
                                <UserCheck className="w-3.5 h-3.5 text-emerald-600" />
                              )}
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Add/Edit Employee Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4" role="dialog" aria-modal="true">
          <form
            onSubmit={handleSaveEmployee}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-3"
          >
            <h3 className="text-lg font-display font-bold text-[#111827]">
              {editing ? `Edit ${editing.name}` : 'Add New Employee'}
            </h3>
            {error && (
              <div className="p-2.5 rounded bg-rose-50 border border-rose-200 text-xs text-rose-700">
                {error}
              </div>
            )}
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="emp-name">
                Full Name *
              </label>
              <input
                id="emp-name"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm"
              />
            </div>
            {!editing && (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="emp-email">
                  Email *
                </label>
                <input
                  id="emp-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm"
                />
              </div>
            )}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="emp-role">
                  Role *
                </label>
                <select
                  id="emp-role"
                  value={role}
                  onChange={(e) => setRole(e.target.value as UserRole)}
                  className="w-full px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm"
                >
                  <option value="ADMIN">ADMIN</option>
                  <option value="MANAGER">MANAGER</option>
                  <option value="EMPLOYEE">EMPLOYEE</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="emp-phone">
                  Phone
                </label>
                <input
                  id="emp-phone"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="emp-desig">
                Designation
              </label>
              <input
                id="emp-desig"
                value={designation}
                onChange={(e) => setDesignation(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="emp-pass">
                {editing ? 'Reset Password (optional, min 8 chars)' : 'Initial Password (min 8 chars) *'}
              </label>
              <input
                id="emp-pass"
                type="password"
                required={!editing}
                minLength={editing ? undefined : 8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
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
                {editing ? 'Save Changes' : 'Create Employee'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Reassign Leads Modal */}
      {reassignFrom && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4" role="dialog" aria-modal="true">
          <form
            onSubmit={handleReassign}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4"
          >
            <h3 className="text-lg font-display font-bold text-[#111827]">
              Reassign Open Leads from {reassignFrom.name}
            </h3>
            <select
              value={reassignToId}
              onChange={(e) => setReassignToId(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm"
            >
              {team
                .filter((t) => t.id !== reassignFrom.id && t.isActive)
                .map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} ({t.role})
                  </option>
                ))}
            </select>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReassignFrom(null)}
                className="px-4 py-2 rounded-lg border border-slate-200 text-sm cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-[#079FE0] text-white text-sm font-semibold cursor-pointer"
              >
                Reassign Leads
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
