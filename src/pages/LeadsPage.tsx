import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Download,
  Eye,
  MessageCircle,
  Pencil,
  Phone,
  Plus,
  Search,
} from 'lucide-react';
import * as XLSX from 'xlsx';
import { apiFetch } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { buildWhatsAppUrl, formatBDT, formatDateBD } from '../shared/crmRules';
import { LeadStatusBadge, PriorityBadge, WhatsAppBadge } from '../components/StatusBadge';
import {
  PIPELINE_STAGES,
  PRIORITY_OPTIONS,
  WHATSAPP_OPTIONS,
  type Lead,
  type LeadStatus,
} from '../shared/types';
import type { NavKey } from '../components/Layout';

export function LeadsPage({
  globalSearch,
  initialStatusFilter,
  onNavigate,
  onOpenAddLead,
  onEditLead,
}: {
  globalSearch: string;
  initialStatusFilter: string;
  onNavigate: (nav: NavKey, paramId?: string) => void;
  onOpenAddLead: () => void;
  onEditLead: (lead: Lead) => void;
}) {
  const { user } = useAuth();
  const [leads, setLeads] = useState<Lead[]>([]);
  const [team, setTeam] = useState<Array<{ id: string; name: string }>>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [servicesList, setServicesList] = useState<string[]>([]);

  const [localSearch, setLocalSearch] = useState('');
  const [category, setCategory] = useState('');
  const [service, setService] = useState('');
  const [status, setStatus] = useState(initialStatusFilter || '');
  const [employeeId, setEmployeeId] = useState('');
  const [whatsappAvailability, setWhatsappAvailability] = useState('');
  const [priority, setPriority] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [needsReviewOnly, setNeedsReviewOnly] = useState(false);

  const [sortKey, setSortKey] = useState<'companyName' | 'contactDate' | 'status' | 'priority'>('contactDate');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(1);
  const pageSize = 10;

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkAssignee, setBulkAssignee] = useState('');
  const [bulkStatus, setBulkStatus] = useState<LeadStatus>('Contacted');
  const [feedback, setFeedback] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setStatus(initialStatusFilter || '');
  }, [initialStatusFilter]);

  const effectiveSearch = localSearch || globalSearch;

  const loadLeads = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (effectiveSearch) params.set('q', effectiveSearch);
      if (category) params.set('category', category);
      if (service) params.set('service', service);
      if (status) params.set('status', status);
      if (employeeId) params.set('employeeId', employeeId);
      if (whatsappAvailability) params.set('whatsappAvailability', whatsappAvailability);
      if (priority) params.set('priority', priority);
      if (dateFrom) params.set('dateFrom', dateFrom);
      if (dateTo) params.set('dateTo', dateTo);
      if (needsReviewOnly) params.set('needsReview', 'true');

      const [leadsRes, teamRes, setRes] = await Promise.all([
        apiFetch<{ leads: Lead[] }>(`/leads?${params.toString()}`),
        apiFetch<{ team: Array<{ id: string; name: string }> }>('/team'),
        apiFetch<{ categories: Array<{ name: string }>; services: Array<{ name: string }> }>('/settings'),
      ]);
      setLeads(leadsRes.leads);
      setTeam(teamRes.team);
      setCategories(setRes.categories.map((c) => c.name));
      setServicesList(setRes.services.map((s) => s.name));
      setPage(1);
    } finally {
      setLoading(false);
    }
  }, [
    effectiveSearch,
    category,
    service,
    status,
    employeeId,
    whatsappAvailability,
    priority,
    dateFrom,
    dateTo,
    needsReviewOnly,
  ]);

  useEffect(() => {
    loadLeads();
  }, [loadLeads]);

  const sortedLeads = useMemo(() => {
    const copy = [...leads];
    copy.sort((a, b) => {
      const valA = String(a[sortKey] || '').toLowerCase();
      const valB = String(b[sortKey] || '').toLowerCase();
      if (valA < valB) return sortDir === 'asc' ? -1 : 1;
      if (valA > valB) return sortDir === 'asc' ? 1 : -1;
      return 0;
    });
    return copy;
  }, [leads, sortKey, sortDir]);

  const totalPages = Math.max(1, Math.ceil(sortedLeads.length / pageSize));
  const pagedLeads = sortedLeads.slice((page - 1) * pageSize, page * pageSize);

  const toggleSort = (key: typeof sortKey) => {
    if (sortKey === key) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSortKey(key);
      setSortDir('asc');
    }
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const toggleSelectAllPage = () => {
    const pageIds = pagedLeads.map((l) => l.id);
    const allSelected = pageIds.every((id) => selectedIds.includes(id));
    if (allSelected) {
      setSelectedIds((prev) => prev.filter((id) => !pageIds.includes(id)));
    } else {
      setSelectedIds((prev) => Array.from(new Set([...prev, ...pageIds])));
    }
  };

  const handleBulkAssign = async () => {
    if (!bulkAssignee || selectedIds.length === 0) return;
    setFeedback('');
    try {
      await apiFetch('/leads/bulk', {
        method: 'POST',
        body: JSON.stringify({ action: 'assign', leadIds: selectedIds, assignedTo: bulkAssignee }),
      });
      setFeedback(`Assigned ${selectedIds.length} lead(s) successfully.`);
      setSelectedIds([]);
      loadLeads();
    } catch (err: any) {
      setFeedback(err.message || 'Bulk assign failed.');
    }
  };

  const handleBulkStatus = async () => {
    if (selectedIds.length === 0) return;
    setFeedback('');
    try {
      await apiFetch('/leads/bulk', {
        method: 'POST',
        body: JSON.stringify({ action: 'status', leadIds: selectedIds, status: bulkStatus }),
      });
      setFeedback(`Updated status for ${selectedIds.length} lead(s).`);
      setSelectedIds([]);
      loadLeads();
    } catch (err: any) {
      setFeedback(err.message || 'Bulk status update failed.');
    }
  };

  const exportExcel = () => {
    const rows = sortedLeads.map((l) => ({
      'Company Name': l.companyName,
      'Business Category': l.businessCategory,
      'Lead Title': l.title,
      'Contact Person': l.contactPerson,
      'Phone Number': l.phoneNumber,
      'WhatsApp Availability': l.whatsappAvailability,
      'Interested Services': l.services.join(', '),
      'Contact Date': formatDateBD(l.contactDate),
      'Lead Status': l.status,
      'Last Follow-up': formatDateBD(l.lastFollowupAt),
      'Next Follow-up': formatDateBD(l.nextFollowupDate),
      'Assigned Employee': l.assignedEmployeeName,
      Priority: l.priority,
      'Deal Value (BDT)': l.dealValue ?? '',
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Leads');
    XLSX.writeFile(wb, `leadflow-leads-${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  const canBulkManage = user?.role === 'ADMIN' || user?.role === 'MANAGER';

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-display font-bold text-[#111827]">All Leads</h1>
          <p className="text-sm text-slate-600">
            {user?.role === 'EMPLOYEE'
              ? 'Showing leads assigned to you.'
              : 'Showing all company lead opportunities across IT Solution & Service.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={exportExcel}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-[#111827] cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Export Excel
          </button>
          <button
            type="button"
            onClick={onOpenAddLead}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#079FE0] hover:bg-[#0689C2] text-white text-sm font-medium cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Add Lead
          </button>
        </div>
      </div>

      {/* Filters Panel */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
          <div className="relative lg:col-span-2">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={localSearch}
              onChange={(e) => setLocalSearch(e.target.value)}
              placeholder="Search company, phone, contact..."
              className="w-full pl-9 pr-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-xs focus:bg-white focus:border-[#079FE0] focus:outline-none"
            />
          </div>
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            aria-label="Filter by category"
            className="px-2.5 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-xs"
          >
            <option value="">All Categories</option>
            {categories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <select
            value={service}
            onChange={(e) => setService(e.target.value)}
            aria-label="Filter by service"
            className="px-2.5 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-xs"
          >
            <option value="">All Services</option>
            {servicesList.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
          <select
            value={status}
            onChange={(e) => setStatus(e.target.value)}
            aria-label="Filter by status"
            className="px-2.5 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-xs"
          >
            <option value="">All Statuses</option>
            {PIPELINE_STAGES.map((st) => (
              <option key={st} value={st}>
                {st}
              </option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 items-center">
          <select
            value={whatsappAvailability}
            onChange={(e) => setWhatsappAvailability(e.target.value)}
            aria-label="Filter by WhatsApp availability"
            className="px-2.5 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-xs"
          >
            <option value="">All WhatsApp States</option>
            {WHATSAPP_OPTIONS.map((w) => (
              <option key={w} value={w}>
                WA: {w}
              </option>
            ))}
          </select>

          <select
            value={priority}
            onChange={(e) => setPriority(e.target.value)}
            aria-label="Filter by priority"
            className="px-2.5 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-xs"
          >
            <option value="">All Priorities</option>
            {PRIORITY_OPTIONS.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>

          {user?.role !== 'EMPLOYEE' && (
            <select
              value={employeeId}
              onChange={(e) => setEmployeeId(e.target.value)}
              aria-label="Filter by employee"
              className="px-2.5 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-xs"
            >
              <option value="">All Employees</option>
              {team.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          )}

          <input
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            aria-label="Contact date from"
            className="px-2.5 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-xs"
          />
          <input
            type="date"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            aria-label="Contact date to"
            className="px-2.5 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-xs"
          />

          <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={needsReviewOnly}
              onChange={(e) => setNeedsReviewOnly(e.target.checked)}
              className="rounded border-slate-300"
            />
            <span>Flagged Review Only</span>
          </label>
        </div>
      </div>

      {/* Bulk Actions Bar */}
      {canBulkManage && selectedIds.length > 0 && (
        <div className="bg-[#111827] text-white rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <span className="text-xs font-semibold">
            {selectedIds.length} lead(s) selected
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={bulkAssignee}
              onChange={(e) => setBulkAssignee(e.target.value)}
              aria-label="Bulk assign employee"
              className="px-2.5 py-1.5 rounded bg-white text-[#111827] text-xs"
            >
              <option value="">Assign to employee...</option>
              {team.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={handleBulkAssign}
              className="px-3 py-1.5 rounded bg-[#079FE0] text-white text-xs font-medium cursor-pointer"
            >
              Apply Assign
            </button>
            <select
              value={bulkStatus}
              onChange={(e) => setBulkStatus(e.target.value as LeadStatus)}
              aria-label="Bulk update status"
              className="px-2.5 py-1.5 rounded bg-white text-[#111827] text-xs"
            >
              {PIPELINE_STAGES.filter((s) => s !== 'Won' && s !== 'Lost').map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={handleBulkStatus}
              className="px-3 py-1.5 rounded bg-white/15 hover:bg-white/25 text-white text-xs font-medium cursor-pointer"
            >
              Update Stage
            </button>
          </div>
        </div>
      )}

      {feedback && (
        <div className="p-3 rounded-lg bg-sky-50 border border-sky-200 text-xs font-medium text-sky-800">
          {feedback}
        </div>
      )}

      {/* Desktop Data Table */}
      <div className="hidden md:block bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600 uppercase tracking-wider">
                {canBulkManage && (
                  <th className="py-3 px-3 w-9">
                    <input
                      type="checkbox"
                      aria-label="Select all on page"
                      checked={
                        pagedLeads.length > 0 &&
                        pagedLeads.every((l) => selectedIds.includes(l.id))
                      }
                      onChange={toggleSelectAllPage}
                    />
                  </th>
                )}
                <th className="py-3 px-3">
                  <button
                    type="button"
                    onClick={() => toggleSort('companyName')}
                    className="hover:text-[#111827] cursor-pointer"
                  >
                    Company / Lead
                  </button>
                </th>
                <th className="py-3 px-3">Category</th>
                <th className="py-3 px-3">Contact Person</th>
                <th className="py-3 px-3">Phone</th>
                <th className="py-3 px-3">WhatsApp</th>
                <th className="py-3 px-3">Interested Service</th>
                <th className="py-3 px-3">
                  <button
                    type="button"
                    onClick={() => toggleSort('contactDate')}
                    className="hover:text-[#111827] cursor-pointer"
                  >
                    Contact Date
                  </button>
                </th>
                <th className="py-3 px-3">
                  <button
                    type="button"
                    onClick={() => toggleSort('status')}
                    className="hover:text-[#111827] cursor-pointer"
                  >
                    Status
                  </button>
                </th>
                <th className="py-3 px-3">Last / Next Follow-up</th>
                <th className="py-3 px-3">Assigned</th>
                <th className="py-3 px-3">Priority</th>
                <th className="py-3 px-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {loading ? (
                <tr>
                  <td colSpan={13} className="py-10 text-center text-slate-500">
                    Loading leads...
                  </td>
                </tr>
              ) : pagedLeads.length === 0 ? (
                <tr>
                  <td colSpan={13} className="py-10 text-center text-slate-500">
                    No leads match your current filters.
                  </td>
                </tr>
              ) : (
                pagedLeads.map((l) => {
                  const waUrl = buildWhatsAppUrl(
                    l.whatsappNumber || l.phoneNumber,
                    l.whatsappAvailability
                  );
                  return (
                    <tr key={l.id} className="hover:bg-slate-50/80 transition-colors">
                      {canBulkManage && (
                        <td className="py-3 px-3">
                          <input
                            type="checkbox"
                            aria-label={`Select ${l.title}`}
                            checked={selectedIds.includes(l.id)}
                            onChange={() => toggleSelect(l.id)}
                          />
                        </td>
                      )}
                      <td className="py-3 px-3">
                        <button
                          type="button"
                          onClick={() => onNavigate('lead-profile', l.id)}
                          className="font-semibold text-[#111827] hover:text-[#079FE0] text-left block cursor-pointer"
                        >
                          {l.companyName}
                        </button>
                        <span className="text-[11px] text-slate-500 line-clamp-1">
                          {l.title}
                          {l.needsReview ? ' · Review Flagged' : ''}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-slate-600">{l.businessCategory}</td>
                      <td className="py-3 px-3 text-[#111827] font-medium">{l.contactPerson}</td>
                      <td className="py-3 px-3 font-mono-tabular text-slate-700 whitespace-nowrap">
                        {l.phoneNumber}
                      </td>
                      <td className="py-3 px-3">
                        <WhatsAppBadge availability={l.whatsappAvailability} />
                      </td>
                      <td className="py-3 px-3 text-slate-700 max-w-[180px]">
                        <span className="line-clamp-2">{l.services.join(', ')}</span>
                      </td>
                      <td className="py-3 px-3 font-mono-tabular text-slate-600 whitespace-nowrap">
                        {formatDateBD(l.contactDate)}
                      </td>
                      <td className="py-3 px-3">
                        <LeadStatusBadge status={l.status} />
                      </td>
                      <td className="py-3 px-3 font-mono-tabular text-slate-600 whitespace-nowrap">
                        <div>Last: {formatDateBD(l.lastFollowupAt)}</div>
                        <div className="text-[#079FE0]">Next: {formatDateBD(l.nextFollowupDate)}</div>
                      </td>
                      <td className="py-3 px-3 text-slate-700">{l.assignedEmployeeName}</td>
                      <td className="py-3 px-3">
                        <PriorityBadge priority={l.priority} />
                      </td>
                      <td className="py-3 px-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          {waUrl ? (
                            <a
                              href={waUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              title="WhatsApp Chat"
                              className="p-1.5 rounded bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                            >
                              <MessageCircle className="w-3.5 h-3.5" />
                            </a>
                          ) : (
                            <a
                              href={`tel:${l.phoneNumber.replace(/\s+/g, '')}`}
                              title="Call Number"
                              className="p-1.5 rounded bg-sky-50 text-[#079FE0] hover:bg-sky-100"
                            >
                              <Phone className="w-3.5 h-3.5" />
                            </a>
                          )}
                          <button
                            type="button"
                            onClick={() => onEditLead(l)}
                            title="Edit Lead"
                            className="p-1.5 rounded bg-slate-100 text-slate-700 hover:bg-slate-200 cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onNavigate('lead-profile', l.id)}
                            title="Open Lead Profile"
                            className="p-1.5 rounded bg-slate-100 text-slate-700 hover:bg-slate-200 cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <div className="px-4 py-3 border-t border-slate-200 flex items-center justify-between text-xs text-slate-600">
          <span className="font-mono-tabular">
            Showing {pagedLeads.length} of {sortedLeads.length} leads
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => p - 1)}
              className="px-2.5 py-1 rounded border border-slate-200 disabled:opacity-40 cursor-pointer"
            >
              Prev
            </button>
            <span className="font-mono-tabular">
              Page {page} of {totalPages}
            </span>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => p + 1)}
              className="px-2.5 py-1 rounded border border-slate-200 disabled:opacity-40 cursor-pointer"
            >
              Next
            </button>
          </div>
        </div>
      </div>

      {/* Mobile Responsive Lead Cards */}
      <div className="md:hidden space-y-3">
        {pagedLeads.map((l) => {
          const waUrl = buildWhatsAppUrl(l.whatsappNumber || l.phoneNumber, l.whatsappAvailability);
          return (
            <div key={l.id} className="bg-white border border-slate-200 rounded-xl p-4 space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <button
                    type="button"
                    onClick={() => onNavigate('lead-profile', l.id)}
                    className="text-sm font-bold text-[#111827] text-left"
                  >
                    {l.companyName}
                  </button>
                  <p className="text-xs text-slate-500">{l.title}</p>
                </div>
                <LeadStatusBadge status={l.status} />
              </div>
              <div className="text-xs text-slate-600 space-y-1">
                <p>
                  <strong>Contact:</strong> {l.contactPerson} · {l.phoneNumber}
                </p>
                <p>
                  <strong>Services:</strong> {l.services.join(', ')}
                </p>
                <p>
                  <strong>Assigned:</strong> {l.assignedEmployeeName} ·{' '}
                  {l.dealValue !== null ? formatBDT(l.dealValue) : 'No quote'}
                </p>
              </div>
              <div className="flex items-center justify-between pt-2 border-t border-slate-100">
                <WhatsAppBadge availability={l.whatsappAvailability} />
                <div className="flex items-center gap-2">
                  {waUrl ? (
                    <a
                      href={waUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-2.5 py-1.5 rounded-lg bg-emerald-50 text-emerald-700 text-xs font-medium"
                    >
                      WhatsApp
                    </a>
                  ) : (
                    <a
                      href={`tel:${l.phoneNumber.replace(/\s+/g, '')}`}
                      className="px-2.5 py-1.5 rounded-lg bg-sky-50 text-[#079FE0] text-xs font-medium"
                    >
                      Call
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => onNavigate('lead-profile', l.id)}
                    className="px-2.5 py-1.5 rounded-lg bg-[#111827] text-white text-xs font-medium"
                  >
                    Open
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
