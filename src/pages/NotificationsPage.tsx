import { useCallback, useEffect, useState } from 'react';
import { Bell, CheckCheck } from 'lucide-react';
import { apiFetch } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { formatDateBD } from '../shared/crmRules';
import type { NotificationItem } from '../shared/types';
import type { NavKey } from '../components/Layout';

export function NotificationsPage({ onNavigate }: { onNavigate: (nav: NavKey, paramId?: string) => void }) {
  const { user, refreshSession } = useAuth();
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ notifications: NotificationItem[] }>('/notifications');
      setNotifications(res.notifications);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const markRead = async (n: NotificationItem) => {
    if (!n.isRead) {
      await apiFetch(`/notifications/${n.id}/read`, { method: 'PATCH' });
      await load();
      await refreshSession();
    }
    if (n.taskId) {
      if (n.type === 'Proof Submitted' && user?.role !== 'EMPLOYEE') {
        onNavigate('proofly-reviews');
      } else {
        onNavigate('proofly-tasks', n.taskId);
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
    if (n.leadId) onNavigate('lead-profile', n.leadId);
  };

  const markAllRead = async () => {
    await apiFetch('/notifications/read-all', { method: 'POST' });
    await load();
    await refreshSession();
  };

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-display font-bold text-[#111827]">Notifications</h1>
          <p className="text-sm text-slate-600">
            In-app alerts for lead assignments, due follow-ups, overdue tasks, and stage updates.
          </p>
        </div>
        <button
          type="button"
          onClick={markAllRead}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold cursor-pointer"
        >
          <CheckCheck className="w-4 h-4 text-[#079FE0]" />
          Mark All Read
        </button>
      </div>

      {loading ? (
        <div className="h-48 bg-white border border-slate-200 rounded-xl animate-pulse" />
      ) : notifications.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
          <Bell className="w-8 h-8 text-slate-300 mx-auto mb-2" />
          No notifications yet.
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
          {notifications.map((n) => (
            <button
              key={n.id}
              type="button"
              onClick={() => markRead(n)}
              className={`w-full p-4 text-left hover:bg-slate-50 flex items-start justify-between gap-4 cursor-pointer ${
                !n.isRead ? 'bg-sky-50/50' : ''
              }`}
            >
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-[11px] font-semibold text-[#079FE0] uppercase">
                    {n.type}
                  </span>
                  {!n.isRead && (
                    <span className="px-1.5 py-0.5 rounded bg-[#079FE0] text-white text-[10px] font-semibold">
                      Unread
                    </span>
                  )}
                </div>
                <p className="text-sm font-bold text-[#111827] mt-1">{n.title}</p>
                <p className="text-xs text-slate-600 mt-0.5">{n.message}</p>
              </div>
              <span className="text-xs font-mono-tabular text-slate-400 shrink-0">
                {formatDateBD(n.createdAt)}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
