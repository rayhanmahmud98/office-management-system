import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, ExternalLink, Mail, MapPin, Phone, Plus } from 'lucide-react';
import { apiFetch } from '../api/client';
import { formatBDT, formatDateBD, sanitizeExternalUrl } from '../shared/crmRules';
import { LeadStatusBadge, PriorityBadge, WhatsAppBadge } from '../components/StatusBadge';
import type { Activity, Company, Lead } from '../shared/types';
import type { NavKey } from '../components/Layout';

export function CompanyProfilePage({
  companyId,
  onNavigate,
  onAddLeadForCompany,
}: {
  companyId: string;
  onNavigate: (nav: NavKey, paramId?: string) => void;
  onAddLeadForCompany: (companyId: string) => void;
}) {
  const [company, setCompany] = useState<Company | null>(null);
  const [leads, setLeads] = useState<Lead[]>([]);
  const [contacts, setContacts] = useState<
    Array<{ contactPerson: string; phoneNumber: string; whatsappAvailability: string; email: string }>
  >([]);
  const [activities, setActivities] = useState<Activity[]>([]);
  const [tab, setTab] = useState<'overview' | 'leads' | 'contacts' | 'activities'>('leads');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<{
        company: Company;
        leads: Lead[];
        contacts: any[];
        activities: Activity[];
      }>(`/companies/${companyId}`);
      setCompany(res.company);
      setLeads(res.leads);
      setContacts(res.contacts);
      setActivities(res.activities);
    } catch (err: any) {
      setError(err.message || 'Failed to load company profile.');
    } finally {
      setLoading(false);
    }
  }, [companyId]);

  useEffect(() => {
    load();
  }, [load]);

  if (loading) {
    return <div className="h-64 bg-white border border-slate-200 rounded-xl animate-pulse" />;
  }
  if (error || !company) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-6 text-sm text-rose-700">
        {error || 'Company not found.'}
      </div>
    );
  }

  const safeWebsite = sanitizeExternalUrl(company.website);

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <button
            type="button"
            onClick={() => onNavigate('companies')}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-[#111827] mb-2 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to Companies
          </button>
          <h1 className="text-2xl font-display font-bold text-[#111827]">{company.name}</h1>
          <p className="text-sm text-slate-600">
            {company.businessCategory} · Created {formatDateBD(company.createdAt)}
          </p>
        </div>

        <button
          type="button"
          onClick={() => onAddLeadForCompany(company.id)}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#079FE0] hover:bg-[#0689C2] text-white text-sm font-medium cursor-pointer self-start"
        >
          <Plus className="w-4 h-4" />
          Add New Lead for Company
        </button>
      </div>

      {/* Tabs */}
      <div className="inline-flex p-1 bg-white border border-slate-200 rounded-lg">
        {(
          [
            ['overview', 'Overview'],
            ['leads', `Leads (${leads.length})`],
            ['contacts', `Contacts (${contacts.length})`],
            ['activities', `Activities (${activities.length})`],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`px-3.5 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
              tab === key ? 'bg-[#079FE0] text-white' : 'text-slate-600 hover:text-[#111827]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'overview' && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="space-y-3 text-sm">
            <h2 className="font-display font-semibold text-[#111827]">Organization Details</h2>
            <p className="flex items-center gap-2 text-slate-700">
              <Phone className="w-4 h-4 text-[#079FE0]" />
              <span>{company.generalPhone || '—'}</span>
            </p>
            <p className="flex items-center gap-2 text-slate-700">
              <Mail className="w-4 h-4 text-[#079FE0]" />
              <span>{company.generalEmail || '—'}</span>
            </p>
            <p className="flex items-start gap-2 text-slate-700">
              <MapPin className="w-4 h-4 text-[#079FE0] shrink-0 mt-0.5" />
              <span>{company.address || '—'}</span>
            </p>
            {safeWebsite && (
              <a
                href={safeWebsite}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-[#079FE0] hover:underline"
              >
                <ExternalLink className="w-4 h-4" />
                {company.website}
              </a>
            )}
          </div>
          <div>
            <h2 className="font-display font-semibold text-[#111827] mb-2">Company Notes</h2>
            <p className="text-sm text-slate-600 whitespace-pre-line">
              {company.notes || 'No company-level notes recorded yet.'}
            </p>
          </div>
        </div>
      )}

      {tab === 'leads' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          {leads.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              No sales opportunities recorded under {company.name} yet.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {leads.map((l) => (
                <div
                  key={l.id}
                  className="p-4 hover:bg-slate-50 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
                >
                  <div>
                    <button
                      type="button"
                      onClick={() => onNavigate('lead-profile', l.id)}
                      className="text-sm font-semibold text-[#111827] hover:text-[#079FE0] text-left cursor-pointer"
                    >
                      {l.title}
                    </button>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Services: {l.services.join(', ')} · Assigned: {l.assignedEmployeeName} · Contact:{' '}
                      {l.contactPerson}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-mono-tabular font-semibold text-[#111827]">
                      {formatBDT(l.dealValue)}
                    </span>
                    <WhatsAppBadge availability={l.whatsappAvailability} />
                    <PriorityBadge priority={l.priority} />
                    <LeadStatusBadge status={l.status} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'contacts' && (
        <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
          {contacts.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">No contacts found.</div>
          ) : (
            contacts.map((ct, idx) => (
              <div key={idx} className="p-4 flex flex-wrap items-center justify-between gap-3 text-sm">
                <div>
                  <p className="font-semibold text-[#111827]">{ct.contactPerson}</p>
                  <p className="text-xs text-slate-500">
                    {ct.phoneNumber} {ct.email ? `· ${ct.email}` : ''}
                  </p>
                </div>
                <WhatsAppBadge availability={ct.whatsappAvailability as any} />
              </div>
            ))
          )}
        </div>
      )}

      {tab === 'activities' && (
        <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
          {activities.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">No activities recorded yet.</div>
          ) : (
            activities.map((a) => (
              <div key={a.id} className="p-4">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-[#079FE0]">
                    {a.activityType} · {a.leadTitle}
                  </span>
                  <span className="font-mono-tabular text-slate-400">
                    {formatDateBD(a.occurredAt)}
                  </span>
                </div>
                <p className="text-sm text-slate-700 mt-1">{a.summary}</p>
                <p className="text-xs text-slate-500 mt-0.5">Logged by {a.employeeName}</p>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
