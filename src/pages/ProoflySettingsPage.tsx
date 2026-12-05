import React, { useCallback, useEffect, useState } from 'react';
import { CalendarCheck2, Copy, History, PlusCircle, ShieldAlert } from 'lucide-react';
import { apiFetch } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { formatDateBD, formatTime12h, getDhakaDateString } from '../shared/crmRules';
import { DAY_OF_WEEK_LABELS, DEFAULT_WEEKLY_WORKING_PATTERN } from '../shared/prooflyRules';
import type { OfficeSchedule, OfficeScheduleDay } from '../shared/types';

function createInitialBlankScheduleDays(): OfficeScheduleDay[] {
  // Pre-populates Sat-Thu working / Friday off toggles ONLY; Admin explicitly configures times.
  return DAY_OF_WEEK_LABELS.map((_, dow) => ({
    dayOfWeek: dow,
    isWorkingDay: Boolean(DEFAULT_WEEKLY_WORKING_PATTERN[dow]),
    startTime: '',
    endTime: '',
    lateGraceMinutes: 0,
    halfDayCutoffTime: '',
    minHalfDayMinutes: null,
  }));
}

function getTomorrowDhakaDate(): string {
  const today = getDhakaDateString();
  const [y, m, d] = today.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + 1);
  return dt.toISOString().slice(0, 10);
}

export function ProoflySettingsPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'ADMIN';

  const [configured, setConfigured] = useState(false);
  const [activeSchedule, setActiveSchedule] = useState<OfficeSchedule | null>(null);
  const [upcomingSchedules, setUpcomingSchedules] = useState<OfficeSchedule[]>([]);
  const [history, setHistory] = useState<OfficeSchedule[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');

  // Admin Schedule Version Form
  const [effectiveFromDate, setEffectiveFromDate] = useState(getTomorrowDhakaDate());
  const [changeReason, setChangeReason] = useState('');
  const [days, setDays] = useState<OfficeScheduleDay[]>(createInitialBlankScheduleDays());
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const currentRes = await apiFetch<{
        configured: boolean;
        activeSchedule: OfficeSchedule | null;
        upcomingSchedules: OfficeSchedule[];
      }>('/proofly/schedule');
      setConfigured(currentRes.configured);
      setActiveSchedule(currentRes.activeSchedule);
      setUpcomingSchedules(currentRes.upcomingSchedules || []);

      if (currentRes.activeSchedule) {
        setDays(
          DAY_OF_WEEK_LABELS.map((_, dow) => {
            const match = currentRes.activeSchedule!.days.find((d) => d.dayOfWeek === dow);
            return (
              match || {
                dayOfWeek: dow,
                isWorkingDay: false,
                startTime: '',
                endTime: '',
                lateGraceMinutes: 0,
                halfDayCutoffTime: '',
                minHalfDayMinutes: null,
              }
            );
          })
        );
      } else {
        // If unconfigured yet, today is safe for initial setup
        setEffectiveFromDate(getDhakaDateString());
      }

      if (isAdmin) {
        const histRes = await apiFetch<{ schedules: OfficeSchedule[] }>('/proofly/schedule/history');
        setHistory(histRes.schedules || []);
      }
    } catch (err: any) {
      setError(err.message || 'Failed to load office schedule.');
    } finally {
      setLoading(false);
    }
  }, [isAdmin]);

  useEffect(() => {
    load();
  }, [load]);

  const updateDay = (dow: number, patch: Partial<OfficeScheduleDay>) => {
    setDays((prev) =>
      prev.map((d) => (d.dayOfWeek === dow ? { ...d, ...patch } : d))
    );
  };

  const copyFirstWorkingDayTimes = () => {
    const template = days.find(
      (d) => d.isWorkingDay && d.startTime && d.endTime && d.halfDayCutoffTime
    );
    if (!template) {
      setError('Enter Start, End, and Half-Day Cutoff times on at least one working day first.');
      return;
    }
    setError('');
    setDays((prev) =>
      prev.map((d) =>
        d.isWorkingDay
          ? {
              ...d,
              startTime: template.startTime,
              endTime: template.endTime,
              lateGraceMinutes: template.lateGraceMinutes,
              halfDayCutoffTime: template.halfDayCutoffTime,
              minHalfDayMinutes: template.minHalfDayMinutes,
            }
          : d
      )
    );
  };

  const handlePublishSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setFeedback('');
    setSaving(true);
    try {
      const payloadDays = days.map((d) => ({
        dayOfWeek: d.dayOfWeek,
        isWorkingDay: d.isWorkingDay,
        startTime: d.isWorkingDay ? d.startTime || null : null,
        endTime: d.isWorkingDay ? d.endTime || null : null,
        lateGraceMinutes: d.isWorkingDay ? Number(d.lateGraceMinutes || 0) : 0,
        halfDayCutoffTime: d.isWorkingDay ? d.halfDayCutoffTime || null : null,
        minHalfDayMinutes:
          d.isWorkingDay && d.minHalfDayMinutes ? Number(d.minHalfDayMinutes) : null,
      }));

      const res = await apiFetch<{ versionNumber: number; effectiveFromDate: string }>(
        '/proofly/schedule',
        {
          method: 'POST',
          body: JSON.stringify({
            effectiveFromDate,
            changeReason: changeReason.trim(),
            days: payloadDays,
          }),
        }
      );
      setFeedback(
        `Published Office Schedule v${res.versionNumber} effective ${formatDateBD(res.effectiveFromDate)}.`
      );
      setChangeReason('');
      await load();
    } catch (err: any) {
      setError(err.message || 'Failed to publish schedule.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-display font-bold text-[#111827]">
          Office Schedule &amp; Working Hours
        </h1>
        <p className="text-sm text-slate-600">
          Admin-managed versioned office hours in Asia/Dhaka. Changes apply prospectively and never rewrite historical attendance evaluations.
        </p>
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
      ) : (
        <>
          {/* Active Schedule Summary Card */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <CalendarCheck2 className="w-5 h-5 text-[#079FE0]" />
                <h2 className="text-base font-display font-bold text-[#111827]">
                  {activeSchedule
                    ? `Active Schedule v${activeSchedule.versionNumber} (Effective ${formatDateBD(
                        activeSchedule.effectiveFromDate
                      )})`
                    : 'No Office Schedule Configured Yet'}
                </h2>
              </div>
              {activeSchedule && (
                <span className="px-2.5 py-1 rounded bg-[#F5F2E8] border border-[#B8AD89]/40 text-xs font-medium text-[#111827]">
                  {activeSchedule.changeReason}
                </span>
              )}
            </div>

            {!configured ? (
              <div className="p-4 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2">
                <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold">Admin Configuration Required</p>
                  <p className="mt-0.5">
                    Self check-in is disabled until an Admin configures working hours below. Default weekly working pattern is Saturday–Thursday with Friday off.
                  </p>
                </div>
              </div>
            ) : activeSchedule ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
                {activeSchedule.days.map((d) => (
                  <div
                    key={d.dayOfWeek}
                    className={`p-3 rounded-lg border ${
                      d.isWorkingDay
                        ? 'bg-slate-50 border-slate-200'
                        : 'bg-slate-100/60 border-slate-200/70 opacity-75'
                    }`}
                  >
                    <div className="flex items-center justify-between font-semibold text-[#111827]">
                      <span>{DAY_OF_WEEK_LABELS[d.dayOfWeek]}</span>
                      <span
                        className={d.isWorkingDay ? 'text-emerald-700' : 'text-slate-500'}
                      >
                        {d.isWorkingDay ? 'Working' : 'Holiday'}
                      </span>
                    </div>
                    {d.isWorkingDay ? (
                      <div className="mt-1.5 space-y-0.5 text-slate-600 font-mono-tabular">
                        <p>
                          {formatTime12h(d.startTime)} – {formatTime12h(d.endTime)}
                        </p>
                        <p className="text-[11px]">
                          Grace: {d.lateGraceMinutes}m · Half-day after{' '}
                          {formatTime12h(d.halfDayCutoffTime)}
                        </p>
                      </div>
                    ) : (
                      <p className="mt-1.5 text-slate-500">Weekly Off Day</p>
                    )}
                  </div>
                ))}
              </div>
            ) : null}

            {upcomingSchedules.length > 0 && (
              <div className="pt-3 border-t border-slate-100 text-xs text-slate-700">
                <p className="font-semibold text-[#111827] mb-1">Upcoming Scheduled Changes</p>
                {upcomingSchedules.map((s) => (
                  <p key={s.id}>
                    Version v{s.versionNumber} effective{' '}
                    <strong className="font-mono-tabular">
                      {formatDateBD(s.effectiveFromDate)}
                    </strong>
                    : {s.changeReason}
                  </p>
                ))}
              </div>
            )}
          </div>

          {/* Admin Schedule Version Builder */}
          {isAdmin && (
            <form
              onSubmit={handlePublishSchedule}
              className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-display font-bold text-[#111827] flex items-center gap-2">
                    <PlusCircle className="w-4 h-4 text-[#079FE0]" />
                    Publish New Office Schedule Version
                  </h2>
                  <p className="text-xs text-slate-600">
                    Configure per-day start time, closing time, late grace minutes, half-day cutoff, and minimum half-day duration.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={copyFirstWorkingDayTimes}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-medium cursor-pointer shrink-0"
                >
                  <Copy className="w-3.5 h-3.5 text-[#079FE0]" />
                  Copy First Working Day Hours to All Working Days
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Effective From Date (Asia/Dhaka) *
                  </label>
                  <input
                    type="date"
                    required
                    min={getDhakaDateString()}
                    value={effectiveFromDate}
                    onChange={(e) => setEffectiveFromDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Reason for Schedule Version *
                  </label>
                  <input
                    type="text"
                    required
                    value={changeReason}
                    onChange={(e) => setChangeReason(e.target.value)}
                    placeholder="e.g., Standard office hours / Ramadan schedule"
                    className="w-full px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm"
                  />
                </div>
              </div>

              <div className="overflow-x-auto border border-slate-200 rounded-xl">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="px-3 py-2.5 font-semibold">Day</th>
                      <th className="px-3 py-2.5 font-semibold">Working Day</th>
                      <th className="px-3 py-2.5 font-semibold">Start Time</th>
                      <th className="px-3 py-2.5 font-semibold">End Time</th>
                      <th className="px-3 py-2.5 font-semibold">Grace (Min)</th>
                      <th className="px-3 py-2.5 font-semibold">Half-Day Cutoff</th>
                      <th className="px-3 py-2.5 font-semibold">Min Half-Day (Min)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {days.map((d) => (
                      <tr key={d.dayOfWeek} className={!d.isWorkingDay ? 'bg-slate-50/70' : ''}>
                        <td className="px-3 py-2.5 font-semibold text-[#111827]">
                          {DAY_OF_WEEK_LABELS[d.dayOfWeek]}
                        </td>
                        <td className="px-3 py-2.5">
                          <input
                            type="checkbox"
                            checked={d.isWorkingDay}
                            onChange={(e) =>
                              updateDay(d.dayOfWeek, { isWorkingDay: e.target.checked })
                            }
                            aria-label={`${DAY_OF_WEEK_LABELS[d.dayOfWeek]} working day`}
                            className="rounded border-slate-300 text-[#079FE0]"
                          />
                        </td>
                        <td className="px-3 py-2.5">
                          <input
                            type="time"
                            disabled={!d.isWorkingDay}
                            required={d.isWorkingDay}
                            value={d.startTime || ''}
                            onChange={(e) =>
                              updateDay(d.dayOfWeek, { startTime: e.target.value })
                            }
                            className="px-2 py-1 rounded bg-[#F3F4F6] border border-slate-200 disabled:opacity-40"
                          />
                        </td>
                        <td className="px-3 py-2.5">
                          <input
                            type="time"
                            disabled={!d.isWorkingDay}
                            required={d.isWorkingDay}
                            value={d.endTime || ''}
                            onChange={(e) =>
                              updateDay(d.dayOfWeek, { endTime: e.target.value })
                            }
                            className="px-2 py-1 rounded bg-[#F3F4F6] border border-slate-200 disabled:opacity-40"
                          />
                        </td>
                        <td className="px-3 py-2.5">
                          <input
                            type="number"
                            min={0}
                            max={240}
                            disabled={!d.isWorkingDay}
                            value={d.lateGraceMinutes}
                            onChange={(e) =>
                              updateDay(d.dayOfWeek, {
                                lateGraceMinutes: Number(e.target.value || 0),
                              })
                            }
                            className="w-20 px-2 py-1 rounded bg-[#F3F4F6] border border-slate-200 disabled:opacity-40"
                          />
                        </td>
                        <td className="px-3 py-2.5">
                          <input
                            type="time"
                            disabled={!d.isWorkingDay}
                            required={d.isWorkingDay}
                            value={d.halfDayCutoffTime || ''}
                            onChange={(e) =>
                              updateDay(d.dayOfWeek, { halfDayCutoffTime: e.target.value })
                            }
                            className="px-2 py-1 rounded bg-[#F3F4F6] border border-slate-200 disabled:opacity-40"
                          />
                        </td>
                        <td className="px-3 py-2.5">
                          <input
                            type="number"
                            min={1}
                            placeholder="Optional"
                            disabled={!d.isWorkingDay}
                            value={d.minHalfDayMinutes ?? ''}
                            onChange={(e) =>
                              updateDay(d.dayOfWeek, {
                                minHalfDayMinutes: e.target.value ? Number(e.target.value) : null,
                              })
                            }
                            className="w-24 px-2 py-1 rounded bg-[#F3F4F6] border border-slate-200 disabled:opacity-40"
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 rounded-lg bg-[#079FE0] hover:bg-[#0689C2] text-white text-sm font-semibold cursor-pointer disabled:opacity-60"
                >
                  {saving ? 'Publishing...' : 'Publish Schedule Version'}
                </button>
              </div>
            </form>
          )}

          {/* Immutable Schedule Version History (Admin) */}
          {isAdmin && history.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <h2 className="text-base font-display font-bold text-[#111827] flex items-center gap-2">
                <History className="w-4 h-4 text-[#079FE0]" />
                Immutable Office Schedule History ({history.length})
              </h2>
              <div className="space-y-2 text-xs">
                {history.map((s) => (
                  <div
                    key={s.id}
                    className="p-3 rounded-lg bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-2"
                  >
                    <div>
                      <span className="font-bold text-[#111827]">Version v{s.versionNumber}</span> ·{' '}
                      <span className="font-mono-tabular">
                        Effective {formatDateBD(s.effectiveFromDate)}
                      </span>{' '}
                      · <span>{s.changeReason}</span>
                    </div>
                    <span className="text-slate-500">
                      Published by {s.createdByName || 'Admin'} on {formatDateBD(s.createdAt)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
