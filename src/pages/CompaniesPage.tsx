import React, { useCallback, useEffect, useState } from 'react';
import { Building2, ExternalLink, MapPin, Phone, Plus, Search, X } from 'lucide-react';
import { apiFetch } from '../api/client';
import { formatDateBD, sanitizeExternalUrl } from '../shared/crmRules';
import type { Company } from '../shared/types';
import type { NavKey } from '../components/Layout';

export function CompaniesPage({ onNavigate }: { onNavigate: (nav: NavKey, paramId?: string) => void }) {
  const [companies, setCompanies] = useState<Company[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [q, setQ] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);

  const [name, setName] = useState('');
  const [businessCategory, setBusinessCategory] = useState('Education & Training');
  const [generalPhone, setGeneralPhone] = useState('');
  const [generalEmail, setGeneralEmail] = useState('');
  const [website, setWebsite] = useState('');
  const [address, setAddress] = useState('');
  const [notes, setNotes] = useState('');
  const [formError, setFormError] = useState('');

  const loadCompanies = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (q) params.set('q', q);
      if (categoryFilter) params.set('category', categoryFilter);
      const [compRes, setRes] = await Promise.all([
        apiFetch<{ companies: Company[] }>(`/companies?${params.toString()}`),
        apiFetch<{ categories: Array<{ name: string }> }>('/settings'),
      ]);
      setCompanies(compRes.companies);
      setCategories(setRes.categories.map((c) => c.name));
    } finally {
      setLoading(false);
    }
  }, [q, categoryFilter]);

  useEffect(() => {
    loadCompanies();
  }, [loadCompanies]);

  const handleCreateCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    if (!name.trim()) {
      setFormError('Company name is required.');
      return;
    }
    try {
      await apiFetch('/companies', {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim(),
          businessCategory,
          generalPhone,
          generalEmail,
          website,
          address,
          notes,
        }),
      });
      setModalOpen(false);
      setName('');
      setGeneralPhone('');
      setGeneralEmail('');
      setWebsite('');
      setAddress('');
      setNotes('');
      loadCompanies();
    } catch (err: any) {
      setFormError(err.message || 'Failed to create company.');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-display font-bold text-[#111827]">Companies</h1>
          <p className="text-sm text-slate-600">
            Manage client organizations. Each company can hold multiple independent service leads.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setModalOpen(true)}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#079FE0] hover:bg-[#0689C2] text-white text-sm font-medium cursor-pointer self-start"
        >
          <Plus className="w-4 h-4" />
          Add Company
        </button>
      </div>

      {/* Filter Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search company name, phone, or address..."
            className="w-full pl-9 pr-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm focus:bg-white focus:border-[#079FE0] focus:outline-none"
          />
        </div>
        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          aria-label="Filter by business category"
          className="px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm"
        >
          <option value="">All Categories</option>
          {categories.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      </div>

      {/* Companies Grid */}
      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-44 bg-white border border-slate-200 rounded-xl animate-pulse" />
          ))}
        </div>
      ) : companies.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center">
          <Building2 className="w-8 h-8 text-slate-400 mx-auto mb-2" />
          <p className="text-sm font-medium text-[#111827]">No companies match your filters.</p>
          <button
            type="button"
            onClick={() => setModalOpen(true)}
            className="mt-3 px-4 py-2 rounded-lg bg-[#079FE0] text-white text-xs font-medium cursor-pointer"
          >
            Create First Company
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {companies.map((c) => {
            const safeSite = sanitizeExternalUrl(c.website);
            return (
              <div
                key={c.id}
                className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between hover:border-[#079FE0] transition-colors"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <button
                        type="button"
                        onClick={() => onNavigate('company-profile', c.id)}
                        className="text-base font-display font-bold text-[#111827] hover:text-[#079FE0] text-left cursor-pointer"
                      >
                        {c.name}
                      </button>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {c.businessCategory} · Added {formatDateBD(c.createdAt)}
                        {c.isDemo ? ' · Sample' : ''}
                      </p>
                    </div>
                    <span className="px-2 py-0.5 rounded bg-[#F5F2E8] border border-[#B8AD89]/40 text-xs font-mono-tabular font-semibold text-[#111827] shrink-0">
                      {c.leadCount ?? 0} {(c.leadCount ?? 0) === 1 ? 'Lead' : 'Leads'}
                    </span>
                  </div>

                  <div className="mt-4 space-y-1.5 text-xs text-slate-600">
                    {c.generalPhone && (
                      <p className="flex items-center gap-2">
                        <Phone className="w-3.5 h-3.5 text-slate-400" />
                        <span>{c.generalPhone}</span>
                      </p>
                    )}
                    {c.address && (
                      <p className="flex items-start gap-2">
                        <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                        <span className="line-clamp-1">{c.address}</span>
                      </p>
                    )}
                    {safeSite && (
                      <a
                        href={safeSite}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 text-[#079FE0] hover:underline"
                      >
                        <ExternalLink className="w-3 h-3" />
                        <span className="truncate">{c.website}</span>
                      </a>
                    )}
                  </div>
                </div>

                <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between text-xs">
                  <span className="text-slate-500 font-mono-tabular">
                    Won Deals: <strong className="text-emerald-700">{c.wonCount ?? 0}</strong>
                  </span>
                  <button
                    type="button"
                    onClick={() => onNavigate('company-profile', c.id)}
                    className="font-semibold text-[#079FE0] hover:underline cursor-pointer"
                  >
                    Open Profile →
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Add Company Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg p-6">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-lg font-display font-bold text-[#111827]">Create Company</h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                aria-label="Close"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            {formError && (
              <div className="mb-3 p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">
                {formError}
              </div>
            )}
            <form onSubmit={handleCreateCompany} className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="comp-name">
                  Company Name *
                </label>
                <input
                  id="comp-name"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="comp-cat">
                    Business Category
                  </label>
                  <select
                    id="comp-cat"
                    value={businessCategory}
                    onChange={(e) => setBusinessCategory(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm"
                  >
                    {categories.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="comp-phone">
                    General Phone
                  </label>
                  <input
                    id="comp-phone"
                    value={generalPhone}
                    onChange={(e) => setGeneralPhone(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="comp-email">
                    General Email
                  </label>
                  <input
                    id="comp-email"
                    type="email"
                    value={generalEmail}
                    onChange={(e) => setGeneralEmail(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="comp-web">
                    Website
                  </label>
                  <input
                    id="comp-web"
                    value={website}
                    onChange={(e) => setWebsite(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="comp-addr">
                  Address
                </label>
                <input
                  id="comp-addr"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="comp-notes">
                  Notes
                </label>
                <textarea
                  id="comp-notes"
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm"
                />
              </div>
              <div className="pt-2 flex justify-end gap-2">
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
                  Save Company
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
