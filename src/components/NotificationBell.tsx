import { Bell, CheckCheck, ChevronRight } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { AppRoute } from './PublicLayout.tsx';
import { apiFetch, formatDateTime } from '../lib/api.ts';
import {
  ANNOUNCEMENT_CATEGORY_LABELS,
  type AnnouncementCategory,
  type UserNotificationView,
} from '../shared/types.ts';

interface NotificationBellProps {
  onNavigate: (next: AppRoute) => void;
}

function mapActionRouteToAppRoute(actionRoute?: string | null): AppRoute {
  switch (actionRoute) {
    case '/voting':
      return { page: 'voting' };
    case '/register':
      return { page: 'register' };
    case '/student':
      return { page: 'portal-student' };
    case '/results':
      return { page: 'results' };
    case '/admin':
      return { page: 'portal-admin' };
    case '/announcements':
      return { page: 'announcements' };
    case '/notifications':
    default:
      return { page: 'notifications' };
  }
}

export function NotificationBell({ onNavigate }: NotificationBellProps) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<UserNotificationView[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [busy, setBusy] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const loadNotifications = useCallback(async () => {
    try {
      const res = await apiFetch<{
        notifications: UserNotificationView[];
        unreadCount: number;
      }>('/api/notifications');
      setItems((res.notifications ?? []).filter((n) => n.channel === 'in_app'));
      setUnreadCount(res.unreadCount ?? 0);
    } catch {
      // Quietly ignore when signed out or offline
    }
  }, []);

  useEffect(() => {
    void loadNotifications();
    const timer = window.setInterval(() => {
      if (!document.hidden) void loadNotifications();
    }, 30000);
    return () => window.clearInterval(timer);
  }, [loadNotifications]);

  useEffect(() => {
    if (!open) return undefined;
    const onOutsideClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onOutsideClick);
    document.addEventListener('keydown', onEscape);
    return () => {
      document.removeEventListener('mousedown', onOutsideClick);
      document.removeEventListener('keydown', onEscape);
    };
  }, [open]);

  const handleOpenItem = async (item: UserNotificationView) => {
    if (!item.read) {
      try {
        const res = await apiFetch<{ unreadCount: number }>(
          `/api/notifications/${encodeURIComponent(item.id)}/read`,
          { method: 'POST' }
        );
        setUnreadCount(res.unreadCount);
        setItems((prev) =>
          prev.map((x) => (x.id === item.id ? { ...x, read: true, readAt: new Date().toISOString() } : x))
        );
      } catch {
        // Proceed to navigate regardless
      }
    }
    setOpen(false);
    onNavigate(mapActionRouteToAppRoute(item.actionRoute));
  };

  const handleMarkAllRead = async () => {
    setBusy(true);
    try {
      await apiFetch('/api/notifications/read-all', { method: 'POST' });
      const nowIso = new Date().toISOString();
      setItems((prev) => prev.map((x) => ({ ...x, read: true, readAt: x.readAt ?? nowIso })));
      setUnreadCount(0);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="relative" ref={containerRef}>
      <button
        type="button"
        onClick={() => {
          setOpen((v) => !v);
          void loadNotifications();
        }}
        aria-label={`Notifications${unreadCount > 0 ? ` (${unreadCount} unread)` : ''}`}
        aria-expanded={open}
        className="relative p-2.5 rounded-lg text-[#242424] hover:bg-[#F4F4F1] transition cursor-pointer"
      >
        <Bell className="w-5 h-5" />
        {unreadCount > 0 && (
          <span className="absolute -top-0.5 -right-0.5 min-w-[19px] h-[19px] px-1 rounded-full bg-[#E7742B] text-white text-[10px] font-bold flex items-center justify-center tabular-nums">
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div
          className="fixed sm:absolute left-3 right-3 sm:left-auto sm:right-0 top-16 sm:top-full sm:mt-2 sm:w-96 bg-white rounded-2xl shadow-2xl z-50 overflow-hidden"
          role="dialog"
          aria-label="Notifications dropdown"
        >
          <div className="px-4 py-3 bg-[#FAF9F6] flex items-center justify-between gap-2">
            <div>
              <p className="text-sm font-bold text-[#242424]">Notifications</p>
              <p className="text-[11px] text-[#5C5C58]">
                {unreadCount > 0 ? `${unreadCount} unread` : 'All caught up'}
              </p>
            </div>
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={() => void handleMarkAllRead()}
                disabled={busy}
                className="text-xs font-semibold text-[#E7742B] hover:text-[#CF621E] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
              >
                <CheckCheck className="w-3.5 h-3.5" />
                Mark all read
              </button>
            )}
          </div>

          <div className="max-h-80 overflow-y-auto">
            {items.length === 0 ? (
              <div className="p-6 text-center text-xs text-[#5C5C58]">
                No notifications yet. Official election updates will appear here.
              </div>
            ) : (
              items.slice(0, 8).map((item) => {
                const catLabel =
                  ANNOUNCEMENT_CATEGORY_LABELS[item.category as AnnouncementCategory] ?? 'Update';
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => void handleOpenItem(item)}
                    className={`w-full text-left px-4 py-3 hover:bg-[#FAF9F6] transition flex items-start gap-3 cursor-pointer ${
                      item.read ? 'bg-white' : 'bg-[#FDF2EA]/55'
                    }`}
                  >
                    <span
                      className={`mt-1.5 w-2 h-2 rounded-full shrink-0 ${
                        item.read ? 'bg-transparent' : 'bg-[#E7742B]'
                      }`}
                    />
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-[#E7742B]">
                          {catLabel}
                        </span>
                        <span className="text-[10px] text-[#5C5C58] shrink-0">
                          {formatDateTime(item.createdAt)}
                        </span>
                      </div>
                      <p className="text-xs font-bold text-[#242424] truncate">{item.title}</p>
                      <p className="text-xs text-[#5C5C58] line-clamp-2">{item.body}</p>
                    </div>
                  </button>
                );
              })
            )}
          </div>

          <button
            type="button"
            onClick={() => {
              setOpen(false);
              onNavigate({ page: 'notifications' });
            }}
            className="w-full px-4 py-3 bg-[#FAF9F6] hover:bg-[#F2F2EE] text-xs font-bold text-[#242424] flex items-center justify-center gap-1 cursor-pointer"
          >
            Open Notification Centre
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}
