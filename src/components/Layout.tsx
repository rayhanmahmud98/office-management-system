import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  Award,
  BarChart3,
  Bell,
  Building2,
  CalendarClock,
  CheckSquare,
  ChevronDown,
  Clock,
  FileCheck2,
  FileSpreadsheet,
  Kanban,
  LayoutDashboard,
  LogOut,
  Menu,
  Plus,
  Search,
  Settings,
  SlidersHorizontal,
  User as UserIcon,
  Users,
  UsersRound,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { BrandLogo } from './BrandLogo';
import { apiFetch } from '../api/client';
import type { Lead, NotificationItem } from '../shared/types';

export type NavKey =
  | 'dashboard'
  | 'companies'
  | 'company-profile'
  | 'leads'
  | 'lead-profile'
  | 'pipeline'
  | 'followups'
  | 'activities'
  | 'team'
  | 'employee-profile'
  | 'reports'
  | 'import-export'
  | 'notifications'
  | 'settings'
  | 'profile'
  | 'proofly-tasks'
  | 'proofly-reviews'
  | 'proofly-attendance'
  | 'proofly-reports'
  | 'proofly-settings';

interface LayoutProps {
  activeNav: NavKey;
  onNavigate: (nav: NavKey, paramId?: string) => void;
  onOpenAddLead: () => void;
  globalSearch: string;
  onGlobalSearchChange: (val: string) => void;
  children: React.ReactNode;
}

interface NavItem {
  key: NavKey;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  badge?: number;
  matchKeys?: NavKey[];
}

export function Layout({
  activeNav,
  onNavigate,
  onOpenAddLead,
  globalSearch,
  onGlobalSearchChange,
  children,
}: LayoutProps) {
  const { user, tenant, counters, logout } = useAuth();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [recentNotifs, setRecentNotifs] = useState<NotificationItem[]>([]);
  const [searchResults, setSearchResults] = useState<Lead[]>([]);
  const [searchOpen, setSearchOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
      if (e.key === 'Escape') {
        setSearchOpen(false);
        setProfileOpen(false);
        setNotifOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    const q = globalSearch.trim();
    if (!q) {
      setSearchResults([]);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const res = await apiFetch<{ leads: Lead[] }>(`/leads?q=${encodeURIComponent(q)}`);
        setSearchResults(res.leads.slice(0, 6));
      } catch {
        setSearchResults([]);
      }
    }, 180);
    return () => clearTimeout(timer);
  }, [globalSearch]);

  const toggleNotifications = async () => {
    const next = !notifOpen;
    setNotifOpen(next);
    setProfileOpen(false);
    if (next) {
      try {
        const res = await apiFetch<{ notifications: NotificationItem[] }>('/notifications');
        setRecentNotifs(res.notifications.slice(0, 5));
      } catch {
        setRecentNotifs([]);
      }
    }
  };

  const isEmployee = user?.role === 'EMPLOYEE';

  const crmNavItems: NavItem[] = [
    { key: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { key: 'companies', label: 'Companies', icon: Building2, matchKeys: ['companies', 'company-profile'] },
    { key: 'leads', label: 'All Leads', icon: Users, matchKeys: ['leads', 'lead-profile'] },
    { key: 'pipeline', label: 'Pipeline', icon: Kanban },
    {
      key: 'followups',
      label: 'Follow-ups',
      icon: CalendarClock,
      badge: counters.actionableFollowups,
    },
    { key: 'activities', label: 'Activities', icon: Activity },
    ...(!isEmployee
      ? [
          {
            key: 'team' as NavKey,
            label: 'Team Members',
            icon: UsersRound,
            matchKeys: ['team', 'employee-profile'] as NavKey[],
          },
        ]
      : []),
    { key: 'reports', label: 'Sales Reports', icon: BarChart3 },
    { key: 'import-export', label: 'Import / Export', icon: FileSpreadsheet },
    {
      key: 'notifications',
      label: 'Notifications',
      icon: Bell,
      badge: counters.unreadNotifications,
    },
    ...(!isEmployee ? [{ key: 'settings' as NavKey, label: 'Settings', icon: Settings }] : []),
  ];

  const prooflyNavItems: NavItem[] = [
    {
      key: 'proofly-tasks',
      label: 'Tasks & Proof',
      icon: CheckSquare,
      badge: counters.pendingTasks,
    },
    ...(!isEmployee
      ? [
          {
            key: 'proofly-reviews' as NavKey,
            label: 'Proof Reviews',
            icon: FileCheck2,
            badge: counters.pendingProofReviews,
          },
        ]
      : []),
    { key: 'proofly-attendance', label: 'Attendance', icon: Clock },
    { key: 'proofly-reports', label: 'Team Performance', icon: Award },
    { key: 'proofly-settings', label: 'Office Schedule', icon: SlidersHorizontal },
  ];

  const isActive = (item: NavItem) =>
    item.matchKeys ? item.matchKeys.includes(activeNav) : activeNav === item.key;

  const initials = (user?.name || 'U')
    .split(' ')
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  const handleNotificationClick = (n: NotificationItem) => {
    setNotifOpen(false);
    if (n.taskId) {
      if (n.type === 'Proof Submitted' && !isEmployee) {
        onNavigate('proofly-reviews');
      } else {
        onNavigate('proofly-tasks');
      }
      return;
    }
    if (n.type === 'Attendance Corrected') {
      onNavigate('proofly-attendance');
      return;
    }
    if (n.type === 'Office Schedule Updated') {
      onNavigate('proofly-settings');
      return;
    }
    if (n.leadId) {
      onNavigate('lead-profile', n.leadId);
      return;
    }
    onNavigate('notifications');
  };

  return (
    <div className="min-h-screen flex bg-[#F3F4F6] text-[#111827]">
      {/* Mobile Sidebar Backdrop */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 bg-black/50 z-30 lg:hidden"
          onClick={() => setSidebarOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Left Deep Navy Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 w-[252px] bg-[#111827] text-white flex flex-col transition-transform duration-200 lg:static lg:translate-x-0 shrink-0 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="px-5 pt-5 pb-4 border-b border-white/10">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-3 min-w-0">
              <BrandLogo logoPath={tenant?.logoPath} size="md" />
              <div className="min-w-0">
                <p className="text-[11px] font-semibold tracking-wider text-[#B8AD89] truncate uppercase">
                  {tenant?.name || 'IT SOLUTION & SERVICE'}
                </p>
                <p className="text-base font-display font-bold tracking-tight text-white truncate">
                  LEADFLOW CRM
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setSidebarOpen(false)}
              className="lg:hidden p-1.5 rounded-md text-slate-300 hover:text-white hover:bg-white/10"
              aria-label="Close navigation"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
          <div className="mt-3 pt-2.5 border-t border-white/10">
            <p className="text-[10px] tracking-[0.14em] text-[#F5F2E8]/80 font-medium uppercase">
              {tenant?.tagline || 'YOUR GROWTH, OUR MISSION'}
            </p>
          </div>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5" aria-label="Main navigation">
          <div className="space-y-1">
            <p className="px-3.5 pb-1 text-[10px] font-semibold tracking-widest text-slate-400 uppercase">
              CRM Operations
            </p>
            {crmNavItems.map((item) => {
              const Icon = item.icon;
              const active = isActive(item);
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => {
                    onNavigate(item.key);
                    setSidebarOpen(false);
                  }}
                  className={`w-full flex items-center justify-between px-3.5 py-2 rounded-lg text-sm font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    active
                      ? 'bg-[#079FE0] text-white shadow-xs'
                      : 'text-slate-200 hover:bg-white/8 hover:text-white'
                  }`}
                >
                  <span className="flex items-center gap-3 min-w-0">
                    <Icon className="w-4 h-4 shrink-0 text-white" />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {typeof item.badge === 'number' && item.badge > 0 && (
                    <span
                      className={`ml-2 px-1.5 py-0.5 text-[11px] font-mono-tabular font-semibold rounded ${
                        active ? 'bg-white/20 text-white' : 'bg-[#079FE0]/25 text-[#7DD3FC]'
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <div className="space-y-1 pt-3 border-t border-white/10">
            <p className="px-3.5 pb-1 text-[10px] font-semibold tracking-widest text-[#B8AD89] uppercase">
              Proofly · Execution
            </p>
            {prooflyNavItems.map((item) => {
              const Icon = item.icon;
              const active = isActive(item);
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => {
                    onNavigate(item.key);
                    setSidebarOpen(false);
                  }}
                  className={`w-full flex items-center justify-between px-3.5 py-2 rounded-lg text-sm font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    active
                      ? 'bg-[#079FE0] text-white shadow-xs'
                      : 'text-slate-200 hover:bg-white/8 hover:text-white'
                  }`}
                >
                  <span className="flex items-center gap-3 min-w-0">
                    <Icon className="w-4 h-4 shrink-0 text-white" />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {typeof item.badge === 'number' && item.badge > 0 && (
                    <span
                      className={`ml-2 px-1.5 py-0.5 text-[11px] font-mono-tabular font-semibold rounded ${
                        active ? 'bg-white/20 text-white' : 'bg-[#079FE0]/25 text-[#7DD3FC]'
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </nav>

        <div className="px-4 py-3 border-t border-white/10 text-[11px] text-slate-400 flex items-center justify-between">
          <span>Asia/Dhaka</span>
          <span className="text-[#B8AD89] font-mono-tabular">BDT (৳)</span>
        </div>
      </aside>

      {/* Main Content Shell */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Navigation Bar */}
        <header className="sticky top-0 z-20 bg-white border-b border-slate-200 px-3 sm:px-6 h-16 flex items-center justify-between gap-2 sm:gap-4">
          <div className="flex items-center gap-2 sm:gap-3 flex-1 min-w-0 max-w-xl">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden p-2 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 shrink-0"
              aria-label="Open navigation menu"
            >
              <Menu className="w-5 h-5" />
            </button>

            <div className="relative flex-1 min-w-0">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                ref={searchInputRef}
                type="search"
                value={globalSearch}
                onFocus={() => setSearchOpen(true)}
                onChange={(e) => {
                  onGlobalSearchChange(e.target.value);
                  setSearchOpen(true);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && globalSearch.trim()) {
                    setSearchOpen(false);
                    onNavigate('leads');
                  }
                }}
                placeholder="Search company, lead, phone..."
                aria-label="Global lead search"
                className="w-full bg-[#F3F4F6] border border-slate-200 rounded-lg pl-9 pr-3 sm:pr-14 py-2 text-sm text-[#111827] placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-[#079FE0] transition-colors"
              />
              <kbd className="hidden sm:inline-flex items-center px-1.5 py-0.5 text-[10px] font-mono-tabular font-medium text-slate-500 bg-white border border-slate-200 rounded absolute right-2.5 top-1/2 -translate-y-1/2">
                ⌘K
              </kbd>

              {searchOpen && globalSearch.trim().length > 0 && (
                <div className="absolute left-0 right-0 mt-1.5 bg-white border border-slate-200 rounded-xl shadow-lg overflow-hidden z-30">
                  {searchResults.length === 0 ? (
                    <div className="px-4 py-3 text-xs text-slate-500">
                      No matching leads found. Press Enter to filter All Leads.
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100">
                      {searchResults.map((lead) => (
                        <button
                          key={lead.id}
                          type="button"
                          onClick={() => {
                            setSearchOpen(false);
                            onNavigate('lead-profile', lead.id);
                          }}
                          className="w-full px-4 py-2.5 text-left hover:bg-slate-50 flex items-center justify-between gap-3"
                        >
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-[#111827] truncate">
                              {lead.companyName} · {lead.contactPerson}
                            </p>
                            <p className="text-xs text-slate-500 truncate">
                              {lead.phoneNumber} · {lead.services.join(', ')}
                            </p>
                          </div>
                          <span className="text-xs font-medium text-[#079FE0] shrink-0">
                            {lead.status}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-3 shrink-0">
            <button
              type="button"
              onClick={onOpenAddLead}
              aria-label="Add Lead"
              className="inline-flex items-center gap-1.5 px-2.5 sm:px-3.5 py-2 rounded-lg bg-[#079FE0] hover:bg-[#0689C2] text-white text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span className="hidden sm:inline">Add Lead</span>
              <span className="sm:hidden">Lead</span>
            </button>

            <div className="relative">
              <button
                type="button"
                onClick={toggleNotifications}
                aria-label="Notifications"
                className="relative p-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 cursor-pointer"
              >
                <Bell className="w-4 h-4" />
                {counters.unreadNotifications > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-mono-tabular font-semibold flex items-center justify-center">
                    {counters.unreadNotifications}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="absolute right-0 mt-2 w-80 bg-white border border-slate-200 rounded-xl shadow-lg z-30 overflow-hidden">
                  <div className="px-4 py-2.5 border-b border-slate-100 flex items-center justify-between">
                    <span className="text-xs font-semibold text-[#111827]">Notifications</span>
                    <button
                      type="button"
                      onClick={() => {
                        setNotifOpen(false);
                        onNavigate('notifications');
                      }}
                      className="text-xs text-[#079FE0] hover:underline"
                    >
                      View all
                    </button>
                  </div>
                  <div className="divide-y divide-slate-100 max-h-72 overflow-y-auto">
                    {recentNotifs.length === 0 ? (
                      <p className="px-4 py-6 text-center text-xs text-slate-500">
                        No notifications yet.
                      </p>
                    ) : (
                      recentNotifs.map((n) => (
                        <button
                          key={n.id}
                          type="button"
                          onClick={() => handleNotificationClick(n)}
                          className={`w-full text-left px-4 py-2.5 hover:bg-slate-50 ${
                            !n.isRead ? 'bg-sky-50/40' : ''
                          }`}
                        >
                          <p className="text-xs font-semibold text-[#111827]">{n.title}</p>
                          <p className="text-xs text-slate-600 mt-0.5 line-clamp-2">{n.message}</p>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setProfileOpen(!profileOpen);
                  setNotifOpen(false);
                }}
                aria-label="User profile menu"
                className="flex items-center gap-2.5 pl-1.5 pr-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 cursor-pointer"
              >
                <div
                  className="w-8 h-8 rounded-full flex items-center justify-center text-white text-xs font-semibold shrink-0"
                  style={{ backgroundColor: user?.avatarColor || '#111827' }}
                >
                  {initials}
                </div>
                <div className="hidden md:block text-left leading-tight">
                  <p className="text-xs font-semibold text-[#111827] whitespace-nowrap">
                    {user?.name}
                  </p>
                  <p className="text-[11px] text-slate-500 whitespace-nowrap">{user?.role}</p>
                </div>
                <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
              </button>

              {profileOpen && (
                <div className="absolute right-0 mt-2 w-56 bg-white border border-slate-200 rounded-xl shadow-lg z-30 py-1.5">
                  <div className="px-4 py-2 border-b border-slate-100">
                    <p className="text-xs font-semibold text-[#111827]">{user?.name}</p>
                    <p className="text-[11px] text-slate-500 truncate">{user?.email}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setProfileOpen(false);
                      onNavigate('profile');
                    }}
                    className="w-full px-4 py-2 text-left text-xs text-slate-700 hover:bg-slate-50 flex items-center gap-2"
                  >
                    <UserIcon className="w-3.5 h-3.5" />
                    My Profile
                  </button>
                  {!isEmployee && (
                    <button
                      type="button"
                      onClick={() => {
                        setProfileOpen(false);
                        onNavigate('settings');
                      }}
                      className="w-full px-4 py-2 text-left text-xs text-slate-700 hover:bg-slate-50 flex items-center gap-2"
                    >
                      <Settings className="w-3.5 h-3.5" />
                      CRM Settings
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setProfileOpen(false);
                      logout();
                    }}
                    className="w-full px-4 py-2 text-left text-xs text-rose-600 hover:bg-rose-50 flex items-center gap-2"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    Sign Out
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Main Workspace Canvas */}
        <main className="flex-1 p-4 sm:p-6 max-w-[1600px] w-full mx-auto">{children}</main>
      </div>
    </div>
  );
}
