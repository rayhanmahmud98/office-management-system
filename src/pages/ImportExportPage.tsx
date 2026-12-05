import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Upload,
} from 'lucide-react';
import * as XLSX from 'xlsx';
import { apiFetch } from '../api/client';
import { formatDateBD } from '../shared/crmRules';
import type { ImportArchiveRecord, Lead } from '../shared/types';

const TARGET_FIELDS: Array<{ key: string; label: string; defaultMatch: string[] }> = [
  { key: 'companyName', label: 'Company Name', defaultMatch: ['company name', 'company'] },
  { key: 'businessCategory', label: 'Business Category', defaultMatch: ['business category', 'category'] },
  { key: 'phoneNumber', label: 'Phone Number', defaultMatch: ['phone number', 'phone', 'mobile'] },
  { key: 'address', label: 'Address', defaultMatch: ['address', 'location'] },
  { key: 'interestedService', label: 'Interested Service', defaultMatch: ['interested service', 'service'] },
  { key: 'date', label: 'Date (Contact Date)', defaultMatch: ['date', 'contact date'] },
  { key: 'discussionSummary', label: 'Discussion Summary', defaultMatch: ['discussion summary', 'discussion', 'notes'] },
  { key: 'status', label: 'Status', defaultMatch: ['status'] },
  { key: 'lastFollowup', label: 'Last Follow-up', defaultMatch: ['last follow-up', 'last followup'] },
  { key: 'nextFollowup', label: 'Next Follow-up', defaultMatch: ['next follow-up', 'next followup'] },
  { key: 'contactedBy', label: 'Contacted By', defaultMatch: ['contacted by', 'employee', 'assigned'] },
];

const SAMPLE_SHEET_ROWS: Array<Record<string, string>> = [
  {
    'Company Name': 'Beacon Academy',
    'Business Category': 'Education & Training',
    'Phone Number': '+880 1812-900101',
    Address: 'Panchlaish, Chattogram',
    'Interested Service': 'Website Development, SEO',
    Date: '2026-11-28',
    'Discussion Summary': 'Spoke with director, WP Nai on office landline',
    Status: 'WP Nai',
    'Last Follow-up': '2026-11-29',
    'Next Follow-up': '2026-12-04',
    'Contacted By': 'Asif',
  },
  {
    'Company Name': 'Chattogram MedTech',
    'Business Category': 'Healthcare',
    'Phone Number': '+880 1711-880022',
    Address: 'Mehedibag, Chattogram',
    'Interested Service': 'Digital Marketing',
    Date: '2026-11-29',
    'Discussion Summary': 'Meet confirmed at clinic office',
    Status: 'Meet',
    'Last Follow-up': '2026-11-30',
    'Next Follow-up': '2026-12-03',
    'Contacted By': 'Rahim',
  },
  {
    'Company Name': 'Horizon Builders',
    'Business Category': 'Real Estate',
    'Phone Number': '+880 1911-770033',
    Address: 'Nasirabad, Chattogram',
    'Interested Service': 'Branding',
    Date: '2026-11-30',
    'Discussion Summary': 'Initial call finished',
    Status: 'Done',
    'Last Follow-up': '2026-11-30',
    'Next Follow-up': '2026-12-05',
    'Contacted By': 'Asif',
  },
];

export function ImportExportPage() {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [fileName, setFileName] = useState('');
  const [workbook, setWorkbook] = useState<XLSX.WorkBook | null>(null);
  const [sheetNames, setSheetNames] = useState<string[]>([]);
  const [selectedSheet, setSelectedSheet] = useState('');
  const [headers, setHeaders] = useState<string[]>([]);
  const [rawRows, setRawRows] = useState<Array<Record<string, string>>>([]);
  const [columnMap, setColumnMap] = useState<Record<string, string>>({});

  const [previewData, setPreviewData] = useState<{
    preview: Array<{
      rowIndex: number;
      normalized: any;
      errors: string[];
      duplicateWarning: string | null;
    }>;
    summary: {
      totalRows: number;
      validRows: number;
      errorRows: number;
      duplicateWarnings: number;
      flaggedForReview: number;
    };
  } | null>(null);

  const [importResult, setImportResult] = useState<{
    batchId: string;
    importedCount: number;
    skippedCount: number;
    flaggedForReviewCount: number;
    duplicateWarningsCount: number;
  } | null>(null);

  const [archives, setArchives] = useState<ImportArchiveRecord[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const loadArchives = async () => {
    try {
      const res = await apiFetch<{ archives: ImportArchiveRecord[] }>('/import/archives');
      setArchives(res.archives);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    loadArchives();
  }, []);

  const autoMapColumns = (cols: string[]) => {
    const map: Record<string, string> = {};
    for (const tf of TARGET_FIELDS) {
      const found = cols.find((c) => tf.defaultMatch.includes(c.trim().toLowerCase()));
      if (found) map[tf.key] = found;
    }
    setColumnMap(map);
  };

  const loadSheetRows = (wb: XLSX.WorkBook, sheetName: string) => {
    const sheet = wb.Sheets[sheetName];
    const json = XLSX.utils.sheet_to_json<Record<string, any>>(sheet, { defval: '' });
    const stringRows = json.map((r) => {
      const obj: Record<string, string> = {};
      for (const [k, v] of Object.entries(r)) {
        obj[k] = String(v ?? '').trim();
      }
      return obj;
    });
    const cols = stringRows.length > 0 ? Object.keys(stringRows[0]) : [];
    setSelectedSheet(sheetName);
    setHeaders(cols);
    setRawRows(stringRows);
    autoMapColumns(cols);
    setStep(2);
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');
    setImportResult(null);
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array' });
      if (wb.SheetNames.length === 0) {
        setError('No worksheets found in the uploaded file.');
        return;
      }
      setFileName(file.name);
      setWorkbook(wb);
      setSheetNames(wb.SheetNames);
      loadSheetRows(wb, wb.SheetNames[0]);
    } catch {
      setError('Could not parse file. Please upload a valid .xlsx, .xls, or .csv file.');
    }
  };

  const handleLoadSampleSheet = () => {
    setError('');
    setImportResult(null);
    setFileName('sample-google-sheet-export.csv');
    setWorkbook(null);
    setSheetNames(['Sheet1']);
    setSelectedSheet('Sheet1');
    const cols = Object.keys(SAMPLE_SHEET_ROWS[0]);
    setHeaders(cols);
    setRawRows(SAMPLE_SHEET_ROWS);
    autoMapColumns(cols);
    setStep(2);
  };

  const handlePreview = async () => {
    setError('');
    setBusy(true);
    try {
      const res = await apiFetch('/import/preview', {
        method: 'POST',
        body: JSON.stringify({ rows: rawRows, columnMap }),
      });
      setPreviewData(res);
      setStep(3);
    } catch (err: any) {
      setError(err.message || 'Preview failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmImport = async () => {
    setError('');
    setBusy(true);
    try {
      const res = await apiFetch('/import/confirm', {
        method: 'POST',
        body: JSON.stringify({ fileName, rows: rawRows, columnMap }),
      });
      setImportResult(res);
      setStep(1);
      setPreviewData(null);
      loadArchives();
    } catch (err: any) {
      setError(err.message || 'Import failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleExportAll = async (format: 'xlsx' | 'csv') => {
    const res = await apiFetch<{ leads: Lead[] }>('/leads');
    const rows = res.leads.map((l) => ({
      'Company Name': l.companyName,
      'Business Category': l.businessCategory,
      'Contact Person': l.contactPerson,
      'Phone Number': l.phoneNumber,
      'WhatsApp Availability': l.whatsappAvailability,
      'Interested Service': l.services.join(', '),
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
    XLSX.utils.book_append_sheet(wb, ws, 'LeadFlow Export');
    if (format === 'csv') {
      const csv = XLSX.utils.sheet_to_csv(ws);
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `leadflow-export-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } else {
      XLSX.writeFile(wb, `leadflow-export-${new Date().toISOString().slice(0, 10)}.xlsx`);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-display font-bold text-[#111827]">
            Import / Export Spreadsheets
          </h1>
          <p className="text-sm text-slate-600">
            Migrate Google Sheets / Excel files with WP Nai normalization, duplicate detection,
            and full raw import archiving.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => handleExportAll('xlsx')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Export Excel
          </button>
          <button
            type="button"
            onClick={() => handleExportAll('csv')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs font-medium text-rose-700">
          {error}
        </div>
      )}

      {importResult && (
        <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 space-y-1 text-xs text-emerald-900">
          <p className="font-bold flex items-center gap-1.5 text-sm">
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
            Import Completed (Batch {importResult.batchId.slice(0, 8)})
          </p>
          <p>
            Imported: <strong>{importResult.importedCount}</strong> · Skipped:{' '}
            <strong>{importResult.skippedCount}</strong> · Flagged for Review:{' '}
            <strong>{importResult.flaggedForReviewCount}</strong> · Duplicate Warnings:{' '}
            <strong>{importResult.duplicateWarningsCount}</strong>
          </p>
        </div>
      )}

      {/* Import Wizard */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <div className="flex flex-wrap items-center gap-3 text-xs font-semibold border-b border-slate-100 pb-4">
          <span className={step === 1 ? 'text-[#079FE0]' : 'text-slate-400'}>
            1. Upload File / Select Sheet
          </span>
          <span className="text-slate-300">→</span>
          <span className={step === 2 ? 'text-[#079FE0]' : 'text-slate-400'}>
            2. Map Columns
          </span>
          <span className="text-slate-300">→</span>
          <span className={step === 3 ? 'text-[#079FE0]' : 'text-slate-400'}>
            3. Validate, Detect Duplicates &amp; Confirm
          </span>
        </div>

        {step === 1 && (
          <div className="space-y-4">
            <div className="border-2 border-dashed border-slate-300 rounded-xl p-8 text-center space-y-3 bg-[#F3F4F6]/50">
              <FileSpreadsheet className="w-10 h-10 text-[#079FE0] mx-auto" />
              <div>
                <p className="text-sm font-semibold text-[#111827]">
                  Upload Excel (.xlsx, .xls) or CSV Spreadsheet
                </p>
                <p className="text-xs text-slate-500 mt-0.5">
                  Automatically maps WP Nai → WhatsApp Not Available, Meet → Meeting, and flags
                  ambiguous statuses like &ldquo;Done&rdquo; or &ldquo;Pending&rdquo;.
                </p>
              </div>
              <div className="flex flex-wrap justify-center gap-3 pt-2">
                <label className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#079FE0] hover:bg-[#0689C2] text-white text-xs font-semibold cursor-pointer">
                  <Upload className="w-4 h-4" />
                  Choose Spreadsheet File
                  <input
                    type="file"
                    accept=".xlsx,.xls,.csv"
                    onChange={handleFileUpload}
                    className="sr-only"
                  />
                </label>
                <button
                  type="button"
                  onClick={handleLoadSampleSheet}
                  className="px-4 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-[#111827] cursor-pointer"
                >
                  Load Sample Spreadsheet (with WP Nai &amp; Done)
                </button>
              </div>
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-slate-600">
                File: <strong>{fileName}</strong> · Rows detected:{' '}
                <strong className="font-mono-tabular">{rawRows.length}</strong>
              </p>
              {sheetNames.length > 1 && workbook && (
                <select
                  value={selectedSheet}
                  onChange={(e) => loadSheetRows(workbook, e.target.value)}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs"
                >
                  {sheetNames.map((s) => (
                    <option key={s} value={s}>
                      Worksheet: {s}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {TARGET_FIELDS.map((tf) => (
                <div key={tf.key}>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    {tf.label}
                  </label>
                  <select
                    value={columnMap[tf.key] || ''}
                    onChange={(e) =>
                      setColumnMap((prev) => ({ ...prev, [tf.key]: e.target.value }))
                    }
                    className="w-full px-2.5 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-xs"
                  >
                    <option value="">-- Not Mapped --</option>
                    {headers.map((h) => (
                      <option key={h} value={h}>
                        {h}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setStep(1)}
                className="px-4 py-2 rounded-lg border border-slate-200 text-xs font-medium cursor-pointer"
              >
                Back
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handlePreview}
                className="px-4 py-2 rounded-lg bg-[#079FE0] text-white text-xs font-semibold cursor-pointer"
              >
                {busy ? 'Validating...' : 'Validate & Preview Records'}
              </button>
            </div>
          </div>
        )}

        {step === 3 && previewData && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs">
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                <span className="text-slate-500 block">Total Rows</span>
                <strong className="text-base font-mono-tabular">
                  {previewData.summary.totalRows}
                </strong>
              </div>
              <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200">
                <span className="text-emerald-700 block">Valid</span>
                <strong className="text-base font-mono-tabular text-emerald-800">
                  {previewData.summary.validRows}
                </strong>
              </div>
              <div className="p-3 rounded-lg bg-rose-50 border border-rose-200">
                <span className="text-rose-700 block">Errors</span>
                <strong className="text-base font-mono-tabular text-rose-800">
                  {previewData.summary.errorRows}
                </strong>
              </div>
              <div className="p-3 rounded-lg bg-amber-50 border border-amber-200">
                <span className="text-amber-700 block">Flagged for Review</span>
                <strong className="text-base font-mono-tabular text-amber-800">
                  {previewData.summary.flaggedForReview}
                </strong>
              </div>
              <div className="p-3 rounded-lg bg-sky-50 border border-sky-200">
                <span className="text-sky-700 block">Duplicate Warnings</span>
                <strong className="text-base font-mono-tabular text-sky-800">
                  {previewData.summary.duplicateWarnings}
                </strong>
              </div>
            </div>

            <div className="overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="py-2 px-3">#</th>
                    <th className="py-2 px-3">Company</th>
                    <th className="py-2 px-3">Phone</th>
                    <th className="py-2 px-3">Services</th>
                    <th className="py-2 px-3">WhatsApp Availability</th>
                    <th className="py-2 px-3">Normalized Status</th>
                    <th className="py-2 px-3">Warnings / Flags</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {previewData.preview.map((row) => (
                    <tr key={row.rowIndex}>
                      <td className="py-2 px-3 font-mono-tabular">{row.rowIndex}</td>
                      <td className="py-2 px-3 font-semibold">{row.normalized.companyName || '—'}</td>
                      <td className="py-2 px-3 font-mono-tabular">{row.normalized.phoneNumber || '—'}</td>
                      <td className="py-2 px-3">{row.normalized.services.join(', ') || 'Default'}</td>
                      <td className="py-2 px-3 font-medium">
                        {row.normalized.whatsappAvailability}
                      </td>
                      <td className="py-2 px-3">{row.normalized.leadStatus}</td>
                      <td className="py-2 px-3 space-y-1">
                        {row.errors.map((err, idx) => (
                          <p key={idx} className="text-rose-700 font-medium">
                            {err}
                          </p>
                        ))}
                        {row.duplicateWarning && (
                          <p className="text-amber-700 flex items-center gap-1">
                            <AlertTriangle className="w-3 h-3 shrink-0" />
                            {row.duplicateWarning}
                          </p>
                        )}
                        {row.normalized.needsReview && (
                          <p className="text-sky-700">{row.normalized.reviewReason}</p>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setStep(2)}
                className="px-4 py-2 rounded-lg border border-slate-200 text-xs font-medium cursor-pointer"
              >
                Back to Mapping
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleConfirmImport}
                className="px-5 py-2 rounded-lg bg-[#079FE0] text-white text-xs font-semibold cursor-pointer"
              >
                {busy ? 'Importing...' : 'Confirm & Import Records'}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Preserved Import Archive */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
        <h2 className="text-base font-display font-bold text-[#111827] flex items-center gap-2">
          <Archive className="w-4 h-4 text-[#B8AD89]" />
          Preserved Import Archive ({archives.length})
        </h2>
        {archives.length === 0 ? (
          <p className="text-xs text-slate-500">
            No spreadsheet imports archived yet. Original raw rows are preserved here after import.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 px-2">File</th>
                  <th className="py-2 px-2">Row</th>
                  <th className="py-2 px-2">WhatsApp</th>
                  <th className="py-2 px-2">Status</th>
                  <th className="py-2 px-2">Review Flag</th>
                  <th className="py-2 px-2">Raw Source JSON</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {archives.slice(0, 20).map((a) => (
                  <tr key={a.id}>
                    <td className="py-2 px-2 font-medium">{a.fileName}</td>
                    <td className="py-2 px-2 font-mono-tabular">{a.rowIndex}</td>
                    <td className="py-2 px-2">{a.whatsappAvailability}</td>
                    <td className="py-2 px-2">{a.normalizedStatus}</td>
                    <td className="py-2 px-2">
                      {a.needsReview ? (
                        <span className="text-amber-700 font-medium">Review</span>
                      ) : (
                        'Clear'
                      )}
                    </td>
                    <td className="py-2 px-2 font-mono-tabular text-[11px] text-slate-500 max-w-md truncate">
                      {a.rawDataJson}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
