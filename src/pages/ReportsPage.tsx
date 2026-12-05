import { useCallback, useEffect, useState } from 'react';
import { Download, Printer } from 'lucide-react';
import * as XLSX from 'xlsx';
import { apiFetch } from '../api/client';
import { formatBDT } from '../shared/crmRules';

interface ReportsResponse {
  conversionSummary: {
    totalLeads: number;
    qualifiedLeads: number;
    wonLeads: number;
    qualifiedConversionRate: number;
    overallConversionRate: number;
    totalRevenueBdt: number;
  };
  monthlyReport: Array<{
    month: string;
    created: number;
    qualified: number;
    won: number;
    lost: number;
    revenueBdt: number;
  }>;
  employeePerformance: Array<{
    employeeName: string;
    totalLeads: number;
    qualifiedLeads: number;
    wonLeads: number;
    lostLeads: number;
    qualifiedConversionRate: number;
    overallConversionRate: number;
    revenueBdt: number;
  }>;
  serviceWiseLeads: Array<{ service: string; total: number; won: number; revenueBdt: number }>;
  businessCategoryReport: Array<{ category: string; total: number; won: number; revenueBdt: number }>;
  followupPerformance: {
    totalScheduled: number;
    completed: number;
    overdue: number;
    pendingOnTime: number;
  };
  lostLeadAnalysis: Array<{ reason: string; count: number }>;
  leadSourceReport: Array<{ source: string; total: number; won: number }>;
}

export function ReportsPage() {
  const [data, setData] = useState<ReportsResponse | null>(null);
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [employeeId, setEmployeeId] = useState('');
  const [service, setService] = useState('');
  const [category, setCategory] = useState('');
  const [team, setTeam] = useState<Array<{ id: string; name: string }>>([]);
  const [servicesList, setServicesList] = useState<string[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);

  const loadReports = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (dateFrom) params.set('dateFrom', dateFrom);
      if (dateTo) params.set('dateTo', dateTo);
      if (employeeId) params.set('employeeId', employeeId);
      if (service) params.set('service', service);
      if (category) params.set('category', category);

      const [repRes, teamRes, setRes] = await Promise.all([
        apiFetch<ReportsResponse>(`/reports?${params.toString()}`),
        apiFetch<{ team: Array<{ id: string; name: string }> }>('/team'),
        apiFetch<{ categories: Array<{ name: string }>; services: Array<{ name: string }> }>('/settings'),
      ]);
      setData(repRes);
      setTeam(teamRes.team);
      setCategories(setRes.categories.map((c) => c.name));
      setServicesList(setRes.services.map((s) => s.name));
    } finally {
      setLoading(false);
    }
  }, [dateFrom, dateTo, employeeId, service, category]);

  useEffect(() => {
    loadReports();
  }, [loadReports]);

  const exportWorkbook = (format: 'xlsx' | 'csv') => {
    if (!data) return;
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet(data.monthlyReport),
      'Monthly Lead & Sales'
    );
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet(data.employeePerformance),
      'Employee Performance'
    );
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet(data.serviceWiseLeads),
      'Service-wise Leads'
    );
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet(data.businessCategoryReport),
      'Business Categories'
    );
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet(data.lostLeadAnalysis),
      'Lost Lead Analysis'
    );
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet(data.leadSourceReport),
      'Lead Sources'
    );

    if (format === 'csv') {
      const csv = XLSX.utils.sheet_to_csv(wb.Sheets['Monthly Lead & Sales']);
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `leadflow-report-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } else {
      XLSX.writeFile(wb, `leadflow-reports-${new Date().toISOString().slice(0, 10)}.xlsx`);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-display font-bold text-[#111827]">Reports &amp; Analytics</h1>
          <p className="text-sm text-slate-600">
            Nine operational reports computed from live CRM records with BDT (৳) revenue formatting.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 no-print">
          <button
            type="button"
            onClick={() => exportWorkbook('xlsx')}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Excel (.xlsx)
          </button>
          <button
            type="button"
            onClick={() => exportWorkbook('csv')}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            CSV
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#111827] text-white text-xs font-medium cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            Print / PDF
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 no-print">
        <input
          type="date"
          value={dateFrom}
          onChange={(e) => setDateFrom(e.target.value)}
          aria-label="Report start date"
          className="px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-xs"
        />
        <input
          type="date"
          value={dateTo}
          onChange={(e) => setDateTo(e.target.value)}
          aria-label="Report end date"
          className="px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-xs"
        />
        <select
          value={employeeId}
          onChange={(e) => setEmployeeId(e.target.value)}
          aria-label="Filter by employee"
          className="px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-xs"
        >
          <option value="">All Employees</option>
          {team.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
        <select
          value={service}
          onChange={(e) => setService(e.target.value)}
          aria-label="Filter by service"
          className="px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-xs"
        >
          <option value="">All Services</option>
          {servicesList.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        <select
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          aria-label="Filter by category"
          className="px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-xs"
        >
          <option value="">All Categories</option>
          {categories.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      </div>

      {loading || !data ? (
        <div className="h-64 bg-white border border-slate-200 rounded-xl animate-pulse" />
      ) : (
        <>
          {/* Conversion Report (Both Formulas Clearly Labeled) & Follow-up Performance */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <p className="text-xs font-semibold text-slate-500">
                Conversion Rate (Won / Qualified Leads × 100)
              </p>
              <p className="text-3xl font-display font-bold font-mono-tabular text-[#079FE0] mt-2">
                {data.conversionSummary.qualifiedConversionRate}%
              </p>
              <p className="text-xs text-slate-500 mt-1 font-mono-tabular">
                {data.conversionSummary.wonLeads} Won of {data.conversionSummary.qualifiedLeads}{' '}
                Qualified
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <p className="text-xs font-semibold text-slate-500">
                Overall Conversion Rate (Won / Total Created Leads × 100)
              </p>
              <p className="text-3xl font-display font-bold font-mono-tabular text-[#111827] mt-2">
                {data.conversionSummary.overallConversionRate}%
              </p>
              <p className="text-xs text-slate-500 mt-1 font-mono-tabular">
                {data.conversionSummary.wonLeads} Won of {data.conversionSummary.totalLeads} Total
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <p className="text-xs font-semibold text-slate-500">Won Sales Revenue (BDT)</p>
              <p className="text-2xl font-display font-bold font-mono-tabular text-emerald-700 mt-2">
                {formatBDT(data.conversionSummary.totalRevenueBdt)}
              </p>
              <p className="text-xs text-slate-500 mt-1">Sum of quoted Won deals only</p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <p className="text-xs font-semibold text-slate-500">Follow-up Performance</p>
              <div className="mt-2 grid grid-cols-3 gap-2 text-xs font-mono-tabular">
                <div>
                  <span className="text-slate-400 block">Done</span>
                  <strong className="text-emerald-700 text-base">
                    {data.followupPerformance.completed}
                  </strong>
                </div>
                <div>
                  <span className="text-slate-400 block">On Time</span>
                  <strong className="text-[#079FE0] text-base">
                    {data.followupPerformance.pendingOnTime}
                  </strong>
                </div>
                <div>
                  <span className="text-slate-400 block">Overdue</span>
                  <strong className="text-rose-700 text-base">
                    {data.followupPerformance.overdue}
                  </strong>
                </div>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Monthly Lead & Monthly Sales Report */}
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <h2 className="text-base font-display font-bold text-[#111827] mb-3">
                Monthly Lead &amp; Sales Report
              </h2>
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2">Month</th>
                    <th className="py-2 text-right">Created</th>
                    <th className="py-2 text-right">Qualified</th>
                    <th className="py-2 text-right">Won</th>
                    <th className="py-2 text-right">Lost</th>
                    <th className="py-2 text-right">Sales (BDT)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-mono-tabular">
                  {data.monthlyReport.map((m) => (
                    <tr key={m.month}>
                      <td className="py-2 font-sans font-medium">{m.month}</td>
                      <td className="py-2 text-right">{m.created}</td>
                      <td className="py-2 text-right">{m.qualified}</td>
                      <td className="py-2 text-right text-emerald-700 font-semibold">{m.won}</td>
                      <td className="py-2 text-right text-rose-700">{m.lost}</td>
                      <td className="py-2 text-right font-semibold">{formatBDT(m.revenueBdt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Employee Performance */}
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <h2 className="text-base font-display font-bold text-[#111827] mb-3">
                Employee Performance Report
              </h2>
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2">Employee</th>
                    <th className="py-2 text-right">Total</th>
                    <th className="py-2 text-right">Won</th>
                    <th className="py-2 text-right">Qual %</th>
                    <th className="py-2 text-right">Overall %</th>
                    <th className="py-2 text-right">Revenue</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-mono-tabular">
                  {data.employeePerformance.map((e) => (
                    <tr key={e.employeeName}>
                      <td className="py-2 font-sans font-medium">{e.employeeName}</td>
                      <td className="py-2 text-right">{e.totalLeads}</td>
                      <td className="py-2 text-right text-emerald-700 font-semibold">{e.wonLeads}</td>
                      <td className="py-2 text-right">{e.qualifiedConversionRate}%</td>
                      <td className="py-2 text-right">{e.overallConversionRate}%</td>
                      <td className="py-2 text-right font-semibold">{formatBDT(e.revenueBdt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Service-wise Leads */}
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <h2 className="text-base font-display font-bold text-[#111827] mb-3">
                Service-wise Leads Report
              </h2>
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2">Service</th>
                    <th className="py-2 text-right">Leads</th>
                    <th className="py-2 text-right">Won</th>
                    <th className="py-2 text-right">Sales (BDT)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-mono-tabular">
                  {data.serviceWiseLeads.map((s) => (
                    <tr key={s.service}>
                      <td className="py-2 font-sans font-medium">{s.service}</td>
                      <td className="py-2 text-right">{s.total}</td>
                      <td className="py-2 text-right text-emerald-700 font-semibold">{s.won}</td>
                      <td className="py-2 text-right">{formatBDT(s.revenueBdt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Business Category Report */}
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <h2 className="text-base font-display font-bold text-[#111827] mb-3">
                Business Category Report
              </h2>
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2">Category</th>
                    <th className="py-2 text-right">Leads</th>
                    <th className="py-2 text-right">Won</th>
                    <th className="py-2 text-right">Sales (BDT)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-mono-tabular">
                  {data.businessCategoryReport.map((c) => (
                    <tr key={c.category}>
                      <td className="py-2 font-sans font-medium">{c.category}</td>
                      <td className="py-2 text-right">{c.total}</td>
                      <td className="py-2 text-right text-emerald-700 font-semibold">{c.won}</td>
                      <td className="py-2 text-right">{formatBDT(c.revenueBdt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Lead Source Report */}
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <h2 className="text-base font-display font-bold text-[#111827] mb-3">
                Lead Source Report
              </h2>
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2">Source</th>
                    <th className="py-2 text-right">Total Leads</th>
                    <th className="py-2 text-right">Won Deals</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-mono-tabular">
                  {data.leadSourceReport.map((src) => (
                    <tr key={src.source}>
                      <td className="py-2 font-sans font-medium">{src.source}</td>
                      <td className="py-2 text-right">{src.total}</td>
                      <td className="py-2 text-right text-emerald-700 font-semibold">{src.won}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Lost Lead Analysis */}
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <h2 className="text-base font-display font-bold text-[#111827] mb-3">
                Lost Lead Analysis
              </h2>
              {data.lostLeadAnalysis.length === 0 ? (
                <p className="text-xs text-slate-500 py-4">No lost leads in the selected range.</p>
              ) : (
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-2">Lost Reason</th>
                      <th className="py-2 text-right">Count</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-mono-tabular">
                    {data.lostLeadAnalysis.map((r) => (
                      <tr key={r.reason}>
                        <td className="py-2 font-sans font-medium">{r.reason}</td>
                        <td className="py-2 text-right text-rose-700 font-semibold">{r.count}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
