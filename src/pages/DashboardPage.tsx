import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Award,
  CalendarCheck,
  CheckCircle2,
  Clock,
  FileText,
  Flame,
  MessageCircle,
  Phone,
  Sparkles,
  TrendingUp,
  Users,
  XCircle,
} from 'lucide-react';
import {
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { apiFetch } from '../api/client';
import { buildWhatsAppUrl, formatDateBD, formatTime12h } from '../shared/crmRules';
import type { NavKey } from '../components/Layout';
import type { WhatsAppAvailability } from '../shared/types';

interface DashboardData {
  kpis: {
    totalLeads: number;
    newLeads: number;
    interested: number;
    followupsToday: number;
    overdueFollowups: number;
    proposalsSent: number;
    wonClients: number;
    lostLeads: number;
  };
  leadGenerationTrend: Array<{ date: string; newLeads: number; wonLeads: number }>;
  salesPipeline: Array<{ stage: string; count: number; percentage: number }>;
  serviceDistribution: Array<{ name: string; value: number }>;
  todaysFollowups: Array<{
    id: string;
    leadId: string;
    companyName: string;
    services: string[];
    scheduledTime: string;
    phoneNumber: string;
    whatsappNumber: string;
    whatsappAvailability: WhatsAppAvailability;
    purpose: string;
  }>;
  recentActivities: Array<{
    id: string;
    leadId: string;
    companyName: string;
    employeeName: string;
    activityType: string;
    occurredAt: string;
    summary: string;
  }>;
  topPerformers: Array<{
    id: string;
    name: string;
    avatarColor: string;
    assignedLeads: number;
    wonDeals: number;
    conversionRate: number;
  }>;
}

const DONUT_COLORS = ['#079FE0', '#111827', '#10B981', '#F59E0B', '#6366F1', '#B8AD89'];
const FUNNEL_COLORS = [
  '#079FE0',
  '#0EA5E9',
  '#0284C7',
  '#6366F1',
  '#8B5CF6',
  '#D97706',
  '#16A34A',
];

export function DashboardPage({
  onNavigate,
  onFilterLeadsStatus,
}: {
  onNavigate: (nav: NavKey, paramId?: string) => void;
  onFilterLeadsStatus: (status: string) => void;
}) {
  const [range, setRange] = useState<'today' | 'this_week' | 'this_month' | 'last_month' | 'all' | 'custom'>('all');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ range });
      if (range === 'custom' && customFrom && customTo) {
        params.set('from', customFrom);
        params.set('to', customTo);
      }
      const res = await apiFetch<DashboardData>(`/dashboard?${params.toString()}`);
      setData(res);
    } catch (err: any) {
      setError(err.message || 'Failed to load dashboard metrics.');
    } finally {
      setLoading(false);
    }
  }, [range, customFrom, customTo]);

  useEffect(() => {
    if (range === 'custom' && (!customFrom || !customTo)) return;
    loadDashboard();
  }, [loadDashboard, range, customFrom, customTo]);

  const kpiCards = data
    ? [
        {
          label: 'Total Leads',
          value: data.kpis.totalLeads,
          icon: Users,
          accent: 'text-[#111827] bg-slate-100',
          sub: 'Active records',
          onClick: () => {
            onFilterLeadsStatus('');
            onNavigate('leads');
          },
        },
        {
          label: 'New Leads',
          value: data.kpis.newLeads,
          icon: Sparkles,
          accent: 'text-[#079FE0] bg-sky-50',
          sub: 'Needs contact',
          onClick: () => {
            onFilterLeadsStatus('New');
            onNavigate('leads');
          },
        },
        {
          label: 'Interested',
          value: data.kpis.interested,
          icon: Flame,
          accent: 'text-cyan-700 bg-cyan-50',
          sub: 'Qualified',
          onClick: () => {
            onFilterLeadsStatus('Interested');
            onNavigate('leads');
          },
        },
        {
          label: 'Today Follow-ups',
          value: data.kpis.followupsToday,
          icon: CalendarCheck,
          accent: 'text-amber-700 bg-amber-50',
          sub: 'Due today',
          onClick: () => onNavigate('followups'),
        },
        {
          label: 'Overdue Alerts',
          value: data.kpis.overdueFollowups,
          icon: AlertTriangle,
          accent: 'text-rose-700 bg-rose-50',
          sub: 'Action needed',
          onClick: () => onNavigate('followups'),
        },
        {
          label: 'Proposals Sent',
          value: data.kpis.proposalsSent,
          icon: FileText,
          accent: 'text-violet-700 bg-violet-50',
          sub: 'Pending reply',
          onClick: () => {
            onFilterLeadsStatus('Proposal Sent');
            onNavigate('leads');
          },
        },
        {
          label: 'Won Clients',
          value: data.kpis.wonClients,
          icon: CheckCircle2,
          accent: 'text-emerald-700 bg-emerald-50',
          sub: 'Closed won',
          onClick: () => {
            onFilterLeadsStatus('Won');
            onNavigate('leads');
          },
        },
        {
          label: 'Lost Leads',
          value: data.kpis.lostLeads,
          icon: XCircle,
          accent: 'text-slate-600 bg-slate-100',
          sub: 'Closed lost',
          onClick: () => {
            onFilterLeadsStatus('Lost');
            onNavigate('leads');
          },
        },
      ]
    : [];

  return (
    <div className="space-y-6">
      {/* Dashboard Header */}
      <div className="flex flex-col xl:flex-row xl:items-center xl:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-display font-bold text-[#111827] tracking-tight">
            Lead Overview
          </h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Track leads, follow-ups, pipeline and team performance at a glance.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-white border border-slate-200 rounded-lg">
            {(
              [
                ['today', 'Today'],
                ['this_week', 'This Week'],
                ['this_month', 'This Month'],
                ['last_month', 'Last Month'],
                ['all', 'All Time'],
                ['custom', 'Custom Range'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setRange(key)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  range === key
                    ? 'bg-[#079FE0] text-white'
                    : 'text-slate-600 hover:text-[#111827] hover:bg-slate-50'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {range === 'custom' && (
            <div className="flex items-center gap-2 bg-white border border-slate-200 rounded-lg px-2.5 py-1">
              <input
                type="date"
                value={customFrom}
                onChange={(e) => setCustomFrom(e.target.value)}
                aria-label="Custom start date"
                className="text-xs border-none focus:outline-none"
              />
              <span className="text-xs text-slate-400">to</span>
              <input
                type="date"
                value={customTo}
                onChange={(e) => setCustomTo(e.target.value)}
                aria-label="Custom end date"
                className="text-xs border-none focus:outline-none"
              />
            </div>
          )}
        </div>
      </div>

      {error && (
        <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-sm text-rose-700">
          {error}
        </div>
      )}

      {loading && !data ? (
        <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-8 gap-3">
          {Array.from({ length: 8 }).map((_, i) => (
            <div
              key={i}
              className="h-28 bg-white border border-slate-200 rounded-xl animate-pulse"
            />
          ))}
        </div>
      ) : (
        data && (
          <>
            {/* 8 KPI Cards in One Horizontal Row on Large Desktop */}
            <section aria-label="Key Performance Indicators" className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-8 gap-3">
              {kpiCards.map((card) => {
                const Icon = card.icon;
                return (
                  <button
                    key={card.label}
                    type="button"
                    onClick={card.onClick}
                    className="bg-white border border-slate-200 rounded-xl p-3.5 text-left hover:border-[#079FE0] transition-colors flex flex-col justify-between cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${card.accent}`}>
                        <Icon className="w-4 h-4" />
                      </span>
                    </div>
                    <div className="mt-3">
                      <p className="text-2xl font-display font-bold text-[#111827] tabular-nums leading-none">
                        {card.value}
                      </p>
                      <p className="mt-1.5 text-xs font-semibold text-slate-700 leading-snug">
                        {card.label}
                      </p>
                      <p className="text-[11px] text-slate-400 mt-0.5 leading-snug">{card.sub}</p>
                    </div>
                  </button>
                );
              })}
            </section>

            {/* Analytics Row: 3 Main Panels */}
            <section className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              {/* Panel 1: Lead Generation Trend */}
              <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 flex flex-col">
                <div className="flex items-center justify-between mb-4">
                  <div>
                    <h2 className="text-base font-display font-semibold text-[#111827]">
                      Lead Generation Trend
                    </h2>
                    <p className="text-xs text-slate-500">New leads vs won conversions</p>
                  </div>
                  <TrendingUp className="w-4 h-4 text-[#079FE0]" />
                </div>
                <div className="h-64 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={data.leadGenerationTrend} margin={{ top: 5, right: 10, left: -20, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
                      <XAxis
                        dataKey="date"
                        tick={{ fontSize: 11, fill: '#6B7280' }}
                        tickFormatter={(v) => formatDateBD(v).slice(0, 6)}
                      />
                      <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#6B7280' }} />
                      <Tooltip
                        labelFormatter={(v) => formatDateBD(String(v))}
                        contentStyle={{
                          borderRadius: '8px',
                          borderColor: '#E5E7EB',
                          fontSize: '12px',
                        }}
                      />
                      <Legend wrapperStyle={{ fontSize: '12px' }} />
                      <Line
                        type="monotone"
                        dataKey="newLeads"
                        name="New Leads"
                        stroke="#079FE0"
                        strokeWidth={2.5}
                        dot={{ r: 3 }}
                      />
                      <Line
                        type="monotone"
                        dataKey="wonLeads"
                        name="Won Leads"
                        stroke="#16A34A"
                        strokeWidth={2.5}
                        dot={{ r: 3 }}
                      />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </div>

              {/* Panel 2: Sales Pipeline Funnel */}
              <div className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-5 flex flex-col">
                <div className="flex items-center justify-between mb-4">
                  <div>
                    <h2 className="text-base font-display font-semibold text-[#111827]">
                      Sales Pipeline
                    </h2>
                    <p className="text-xs text-slate-500">Stage distribution from live records</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigate('pipeline')}
                    className="text-xs font-medium text-[#079FE0] hover:underline cursor-pointer"
                  >
                    Open Board
                  </button>
                </div>
                <div className="space-y-2.5 flex-1 flex flex-col justify-center">
                  {data.salesPipeline.map((stage, idx) => {
                    const maxCount = Math.max(...data.salesPipeline.map((s) => s.count), 1);
                    const widthPct = Math.max(12, Math.round((stage.count / maxCount) * 100));
                    return (
                      <div key={stage.stage} className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-medium text-slate-700">{stage.stage}</span>
                          <span className="font-mono-tabular text-slate-600">
                            {stage.count} ({stage.percentage}%)
                          </span>
                        </div>
                        <div className="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden">
                          <div
                            className="h-full rounded-full transition-all"
                            style={{
                              width: stage.count === 0 ? '0%' : `${widthPct}%`,
                              backgroundColor: FUNNEL_COLORS[idx % FUNNEL_COLORS.length],
                            }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Panel 3: Service-wise Leads Donut */}
              <div className="lg:col-span-3 bg-white border border-slate-200 rounded-xl p-5 flex flex-col">
                <div className="mb-3">
                  <h2 className="text-base font-display font-semibold text-[#111827]">
                    Service-wise Leads
                  </h2>
                  <p className="text-xs text-slate-500">Interested services breakdown</p>
                </div>
                {data.serviceDistribution.length === 0 ? (
                  <div className="flex-1 flex items-center justify-center text-xs text-slate-500">
                    No service data for selected range.
                  </div>
                ) : (
                  <div className="h-64 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie
                          data={data.serviceDistribution}
                          dataKey="value"
                          nameKey="name"
                          cx="50%"
                          cy="45%"
                          innerRadius={48}
                          outerRadius={76}
                          paddingAngle={2}
                        >
                          {data.serviceDistribution.map((_, idx) => (
                            <Cell key={idx} fill={DONUT_COLORS[idx % DONUT_COLORS.length]} />
                          ))}
                        </Pie>
                        <Tooltip contentStyle={{ fontSize: '12px', borderRadius: '8px' }} />
                        <Legend wrapperStyle={{ fontSize: '11px' }} />
                      </PieChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </div>
            </section>

            {/* Bottom Dashboard Row: 3 Panels */}
            <section className="grid grid-cols-1 lg:grid-cols-3 gap-5">
              {/* Panel 1: Today's Follow-ups */}
              <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col">
                <div className="flex items-center justify-between mb-4">
                  <div>
                    <h2 className="text-base font-display font-semibold text-[#111827]">
                      Today&apos;s Follow-ups
                    </h2>
                    <p className="text-xs text-slate-500">Scheduled calls &amp; WhatsApp outreach</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigate('followups')}
                    className="text-xs font-medium text-[#079FE0] hover:underline cursor-pointer"
                  >
                    View all
                  </button>
                </div>

                {data.todaysFollowups.length === 0 ? (
                  <div className="py-8 text-center text-xs text-slate-500">
                    No follow-ups scheduled for today.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {data.todaysFollowups.map((item) => {
                      const waUrl = buildWhatsAppUrl(
                        item.whatsappNumber || item.phoneNumber,
                        item.whatsappAvailability
                      );
                      return (
                        <div key={item.id} className="py-3 flex items-center justify-between gap-3">
                          <button
                            type="button"
                            onClick={() => onNavigate('lead-profile', item.leadId)}
                            className="min-w-0 text-left hover:text-[#079FE0] cursor-pointer"
                          >
                            <p className="text-sm font-semibold text-[#111827] truncate">
                              {item.companyName}
                            </p>
                            <p className="text-xs text-slate-500 truncate">
                              {item.services.join(', ') || 'General'} ·{' '}
                              <span className="font-mono-tabular">
                                {formatTime12h(item.scheduledTime)}
                              </span>
                            </p>
                          </button>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {waUrl && (
                              <a
                                href={waUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                title="Open WhatsApp Chat"
                                className="p-2 rounded-lg bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border border-emerald-200"
                              >
                                <MessageCircle className="w-3.5 h-3.5" />
                              </a>
                            )}
                            <a
                              href={`tel:${item.phoneNumber.replace(/\s+/g, '')}`}
                              title={`Call ${item.phoneNumber}`}
                              className="p-2 rounded-lg bg-sky-50 text-[#079FE0] hover:bg-sky-100 border border-sky-200"
                            >
                              <Phone className="w-3.5 h-3.5" />
                            </a>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Panel 2: Recent Activities */}
              <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col">
                <div className="flex items-center justify-between mb-4">
                  <div>
                    <h2 className="text-base font-display font-semibold text-[#111827]">
                      Recent Activities
                    </h2>
                    <p className="text-xs text-slate-500">Immutable interaction log</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigate('activities')}
                    className="text-xs font-medium text-[#079FE0] hover:underline cursor-pointer"
                  >
                    Activity log
                  </button>
                </div>

                {data.recentActivities.length === 0 ? (
                  <div className="py-8 text-center text-xs text-slate-500">
                    No recorded activities yet.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {data.recentActivities.map((act) => (
                      <button
                        key={act.id}
                        type="button"
                        onClick={() => onNavigate('lead-profile', act.leadId)}
                        className="w-full py-2.5 text-left hover:bg-slate-50/70 rounded px-1 transition-colors cursor-pointer"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-[#079FE0]">
                            {act.activityType}
                          </span>
                          <span className="text-[11px] font-mono-tabular text-slate-400 flex items-center gap-1">
                            <Clock className="w-3 h-3" />
                            {formatDateBD(act.occurredAt)}
                          </span>
                        </div>
                        <p className="text-xs font-medium text-[#111827] mt-0.5">
                          {act.companyName} · <span className="text-slate-500">{act.employeeName}</span>
                        </p>
                        <p className="text-xs text-slate-600 line-clamp-1 mt-0.5">{act.summary}</p>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Panel 3: Top Performing Employees */}
              <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col">
                <div className="flex items-center justify-between mb-4">
                  <div>
                    <h2 className="text-base font-display font-semibold text-[#111827]">
                      Top Performing Employees
                    </h2>
                    <p className="text-xs text-slate-500">Calculated from database deals</p>
                  </div>
                  <Award className="w-4 h-4 text-[#B8AD89]" />
                </div>

                {data.topPerformers.length === 0 ? (
                  <div className="py-8 text-center text-xs text-slate-500">
                    No team performance records yet.
                  </div>
                ) : (
                  <div className="space-y-3.5">
                    {data.topPerformers.map((emp) => (
                      <button
                        key={emp.id}
                        type="button"
                        onClick={() => onNavigate('employee-profile', emp.id)}
                        className="w-full text-left group cursor-pointer"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div
                              className="w-8 h-8 rounded-full flex items-center justify-center text-white text-xs font-semibold shrink-0"
                              style={{ backgroundColor: emp.avatarColor }}
                            >
                              {emp.name.slice(0, 2).toUpperCase()}
                            </div>
                            <div className="min-w-0">
                              <p className="text-sm font-semibold text-[#111827] group-hover:text-[#079FE0] truncate">
                                {emp.name}
                              </p>
                              <p className="text-[11px] text-slate-500 font-mono-tabular">
                                {emp.assignedLeads} assigned · {emp.wonDeals} won
                              </p>
                            </div>
                          </div>
                          <span className="text-xs font-mono-tabular font-semibold text-[#111827]">
                            {emp.conversionRate}%
                          </span>
                        </div>
                        <div className="mt-1.5 w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                          <div
                            className="h-full bg-[#079FE0] rounded-full"
                            style={{ width: `${Math.min(100, Math.max(4, emp.conversionRate))}%` }}
                          />
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </section>
          </>
        )
      )}
    </div>
  );
}
