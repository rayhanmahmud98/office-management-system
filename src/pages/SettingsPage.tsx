import React, { useCallback, useEffect, useState } from 'react';
import { Download, Plus, ShieldCheck } from 'lucide-react';
import { apiFetch } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { BrandLogo } from '../components/BrandLogo';
import { formatDateBD } from '../shared/crmRules';
import { LOST_REASONS, PIPELINE_STAGES, type AuditLog } from '../shared/types';

export function SettingsPage() {
  const { user, refreshSession } = useAuth();
  const [tab, setTab] = useState<'org' | 'roles' | 'crm' | 'notifications' | 'data'>('org');
  const [orgName, setOrgName] = useState('');
  const [tagline, setTagline] = useState('');
  const [email, setEmail] = useState('');
  const [phonePrimary, setPhonePrimary] = useState('');
  const [phoneSecondary, setPhoneSecondary] = useState('');
  const [website, setWebsite] = useState('');
  const [address, setAddress] = useState('');
  const [logoPath, setLogoPath] = useState('');
  const [notifPrefs, setNotifPrefs] = useState<Record<string, boolean>>({});

  const [categories, setCategories] = useState<Array<{ id: string; name: string }>>([]);
  const [services, setServices] = useState<Array<{ id: string; name: string }>>([]);
  const [sources, setSources] = useState<Array<{ id: string; name: string }>>([]);
  const [roles, setRoles] = useState<
    Array<{ id: string; name: string; description: string; permissions: Array<{ key: string; allowed: boolean }> }>
  >([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);

  const [newOptionType, setNewOptionType] = useState<'category' | 'service' | 'source' | 'lostReason'>('service');
  const [newOptionName, setNewOptionName] = useState('');
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    const res = await apiFetch<any>('/settings');
    if (res.tenant) {
      setOrgName(res.tenant.name);
      setTagline(res.tenant.tagline);
      setEmail(res.tenant.email);
      setPhonePrimary(res.tenant.phonePrimary);
      setPhoneSecondary(res.tenant.phoneSecondary);
      setWebsite(res.tenant.website);
      setAddress(res.tenant.address);
      setLogoPath(res.tenant.logoPath);
      setNotifPrefs(res.tenant.notificationPrefs || {});
    }
    setCategories(res.categories || []);
    setServices(res.services || []);
    setSources(res.sources || []);
    setRoles(res.roles || []);

    if (user?.role === 'ADMIN') {
      try {
        const logsRes = await apiFetch<{ logs: AuditLog[] }>('/audit-logs');
        setAuditLogs(logsRes.logs);
      } catch {
        // ignore
      }
    }
  }, [user?.role]);

  useEffect(() => {
    load();
  }, [load]);

  const isAdmin = user?.role === 'ADMIN';

  const handleSaveOrg = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setFeedback('');
    try {
      await apiFetch('/settings/organization', {
        method: 'PATCH',
        body: JSON.stringify({
          name: orgName,
          tagline,
          email,
          phonePrimary,
          phoneSecondary,
          website,
          address,
          notificationPrefs: notifPrefs,
        }),
      });
      setFeedback('Organization settings saved.');
      await refreshSession();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleAddMaster = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newOptionName.trim()) return;
    setError('');
    try {
      await apiFetch('/settings/master', {
        method: 'POST',
        body: JSON.stringify({ type: newOptionType, name: newOptionName.trim() }),
      });
      setNewOptionName('');
      setFeedback('CRM option added.');
      load();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleBackupDownload = async () => {
    const payload = await apiFetch('/backup/export');
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `leadflow-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-display font-bold text-[#111827]">Settings</h1>
        <p className="text-sm text-slate-600">
          Manage organization profile, RBAC permissions, CRM master lists, integrations, and audit
          logs.
        </p>
      </div>

      <div className="inline-flex flex-wrap gap-1 p-1 bg-white border border-slate-200 rounded-lg">
        {(
          [
            ['org', 'Organization'],
            ['roles', 'Roles & Permissions'],
            ['crm', 'CRM Master Data'],
            ['notifications', 'Notifications & Integrations'],
            ['data', 'Data, Backup & Audit Logs'],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => setTab(k)}
            className={`px-3.5 py-1.5 rounded-md text-xs font-medium cursor-pointer ${
              tab === k ? 'bg-[#079FE0] text-white' : 'text-slate-600 hover:bg-slate-50'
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

      {tab === 'org' && (
        <form
          onSubmit={handleSaveOrg}
          className="bg-white border border-slate-200 rounded-xl p-6 space-y-5 max-w-3xl"
        >
          <div className="flex items-center gap-4 pb-4 border-b border-slate-100">
            <BrandLogo logoPath={logoPath} size="lg" />
            <div className="text-xs text-slate-600">
              <p className="font-semibold text-[#111827] text-sm">{orgName}</p>
              <p>
                Official logo rendered from uploaded business card reference. For production
                deployment, provide a clean transparent SVG/PNG asset.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Company Name</label>
              <input
                disabled={!isAdmin}
                value={orgName}
                onChange={(e) => setOrgName(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 disabled:opacity-60"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Tagline</label>
              <input
                disabled={!isAdmin}
                value={tagline}
                onChange={(e) => setTagline(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 disabled:opacity-60"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Email</label>
              <input
                disabled={!isAdmin}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 disabled:opacity-60"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Website</label>
              <input
                disabled={!isAdmin}
                value={website}
                onChange={(e) => setWebsite(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 disabled:opacity-60"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Primary Phone</label>
              <input
                disabled={!isAdmin}
                value={phonePrimary}
                onChange={(e) => setPhonePrimary(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 disabled:opacity-60"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Secondary Phone</label>
              <input
                disabled={!isAdmin}
                value={phoneSecondary}
                onChange={(e) => setPhoneSecondary(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 disabled:opacity-60"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">Office Address</label>
              <input
                disabled={!isAdmin}
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 disabled:opacity-60"
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3 pt-2 text-xs">
            <div className="p-3 rounded-lg bg-[#F5F2E8]/60 border border-[#B8AD89]/30">
              <span className="text-slate-500 block">Currency</span>
              <strong className="text-[#111827]">BDT (৳)</strong>
            </div>
            <div className="p-3 rounded-lg bg-[#F5F2E8]/60 border border-[#B8AD89]/30">
              <span className="text-slate-500 block">Timezone</span>
              <strong className="text-[#111827]">Asia/Dhaka</strong>
            </div>
            <div className="p-3 rounded-lg bg-[#F5F2E8]/60 border border-[#B8AD89]/30">
              <span className="text-slate-500 block">Date Format</span>
              <strong className="text-[#111827]">DD MMM YYYY</strong>
            </div>
          </div>

          {isAdmin && (
            <div className="flex justify-end">
              <button
                type="submit"
                className="px-5 py-2 rounded-lg bg-[#079FE0] text-white text-sm font-semibold cursor-pointer"
              >
                Save Organization Settings
              </button>
            </div>
          )}
        </form>
      )}

      {tab === 'roles' && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {roles.map((r) => (
            <div key={r.id} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-[#079FE0]" />
                <h2 className="font-display font-bold text-[#111827]">{r.name}</h2>
              </div>
              <p className="text-xs text-slate-600">{r.description}</p>
              <div className="pt-2 border-t border-slate-100 space-y-1.5 text-xs">
                {r.permissions.map((p) => (
                  <div key={p.key} className="flex justify-between">
                    <span className="font-mono-tabular text-slate-600">{p.key}</span>
                    <span className={p.allowed ? 'text-emerald-700 font-semibold' : 'text-slate-400'}>
                      {p.allowed ? 'Allowed' : 'Restricted'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {tab === 'crm' && (
        <div className="space-y-5">
          {isAdmin && (
            <form
              onSubmit={handleAddMaster}
              className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap gap-3 items-center"
            >
              <select
                value={newOptionType}
                onChange={(e) => setNewOptionType(e.target.value as any)}
                className="px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-xs"
              >
                <option value="service">Service</option>
                <option value="category">Business Category</option>
                <option value="source">Lead Source</option>
                <option value="lostReason">Lost Reason</option>
              </select>
              <input
                type="text"
                required
                value={newOptionName}
                onChange={(e) => setNewOptionName(e.target.value)}
                placeholder="New option name..."
                className="flex-1 min-w-[200px] px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-xs"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1 px-4 py-2 rounded-lg bg-[#079FE0] text-white text-xs font-semibold cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Option
              </button>
            </form>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2">
              <h3 className="font-display font-bold text-sm text-[#111827]">Services</h3>
              <ul className="space-y-1 text-slate-700">
                {services.map((s) => (
                  <li key={s.id}>• {s.name}</li>
                ))}
              </ul>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2">
              <h3 className="font-display font-bold text-sm text-[#111827]">Business Categories</h3>
              <ul className="space-y-1 text-slate-700">
                {categories.map((c) => (
                  <li key={c.id}>• {c.name}</li>
                ))}
              </ul>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2">
              <h3 className="font-display font-bold text-sm text-[#111827]">Lead Sources</h3>
              <ul className="space-y-1 text-slate-700">
                {sources.map((s) => (
                  <li key={s.id}>• {s.name}</li>
                ))}
              </ul>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2">
              <h3 className="font-display font-bold text-sm text-[#111827]">
                Pipeline &amp; Lost Reasons
              </h3>
              <p className="font-semibold text-slate-500">Stages:</p>
              <p className="text-slate-700">{PIPELINE_STAGES.join(' → ')}</p>
              <p className="font-semibold text-slate-500 pt-2">Lost Reasons:</p>
              <p className="text-slate-700">{LOST_REASONS.join(', ')}</p>
            </div>
          </div>
        </div>
      )}

      {tab === 'notifications' && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 max-w-2xl space-y-4">
          <h2 className="font-display font-bold text-base text-[#111827]">
            Notification Channels &amp; Future Integrations
          </h2>
          <div className="space-y-2 text-xs">
            <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 flex justify-between items-center">
              <span>In-App Notifications (Assignments, Due &amp; Overdue Follow-ups)</span>
              <strong className="text-emerald-700">Active</strong>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 flex justify-between items-center">
              <span>WhatsApp Business API (Automated Messaging)</span>
              <span className="text-slate-500">Not Connected (using click-to-chat wa.me links)</span>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 flex justify-between items-center">
              <span>SMTP Email &amp; Google Calendar Sync</span>
              <span className="text-slate-500">Not Connected (credentials required)</span>
            </div>
          </div>
        </div>
      )}

      {tab === 'data' && (
        <div className="space-y-5">
          <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h2 className="font-display font-bold text-base text-[#111827]">
                PostgreSQL Database &amp; Tenant Backup
              </h2>
              <p className="text-xs text-slate-600 mt-0.5">
                Current runtime persists to PostgreSQL (configured via DATABASE_URL) with a UUID
                multi-tenant schema covering LeadFlow CRM and the Proofly module.
              </p>
            </div>
            {isAdmin && (
              <button
                type="button"
                onClick={handleBackupDownload}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#111827] text-white text-xs font-semibold cursor-pointer shrink-0"
              >
                <Download className="w-4 h-4" />
                Download JSON Backup
              </button>
            )}
          </div>

          {isAdmin && (
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <h2 className="font-display font-bold text-base text-[#111827] mb-3">
                Immutable Audit Log ({auditLogs.length})
              </h2>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-2">Date</th>
                      <th className="py-2">Actor</th>
                      <th className="py-2">Action</th>
                      <th className="py-2">Entity</th>
                      <th className="py-2">Details</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {auditLogs.map((log) => (
                      <tr key={log.id}>
                        <td className="py-2 font-mono-tabular whitespace-nowrap">
                          {formatDateBD(log.createdAt)}
                        </td>
                        <td className="py-2 font-medium">{log.actorName}</td>
                        <td className="py-2 font-mono-tabular text-[#079FE0]">{log.action}</td>
                        <td className="py-2">{log.entityType}</td>
                        <td className="py-2 text-slate-600">{log.details}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
