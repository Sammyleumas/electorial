import {
  Bell,
  BellOff,
  BellRing,
  CheckCheck,
  ExternalLink,
  Megaphone,
  Smartphone,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { AppRoute } from '../components/PublicLayout.tsx';
import { apiFetch, formatDateTime } from '../lib/api.ts';
import {
  disableWebPushNotifications,
  enableWebPushNotifications,
  getBrowserNotificationPermission,
  isPushSupported,
} from '../lib/push.ts';
import {
  ANNOUNCEMENT_CATEGORY_LABELS,
  type AnnouncementCategory,
  type AuthSessionUser,
  type PushStatusView,
  type UserNotificationView,
} from '../shared/types.ts';

interface NotificationsPageProps {
  user: AuthSessionUser | null;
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
    default:
      return { page: 'announcements' };
  }
}

export function NotificationsPage({ user, onNavigate }: NotificationsPageProps) {
  const [items, setItems] = useState<UserNotificationView[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [pushStatus, setPushStatus] = useState<PushStatusView | null>(null);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushMessage, setPushMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | 'unread'>('all');

  const pushSupported = isPushSupported();
  const browserPerm = getBrowserNotificationPermission();

  const loadData = useCallback(async () => {
    if (!user) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [notifRes, pushRes] = await Promise.all([
        apiFetch<{ notifications: UserNotificationView[]; unreadCount: number }>(
          '/api/notifications'
        ),
        apiFetch<PushStatusView>('/api/push/status').catch(() => null),
      ]);
      setItems((notifRes.notifications ?? []).filter((n) => n.channel === 'in_app'));
      setUnreadCount(notifRes.unreadCount ?? 0);
      if (pushRes) setPushStatus(pushRes);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load notifications.');
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleMarkRead = async (id: string) => {
    try {
      const res = await apiFetch<{ unreadCount: number }>(
        `/api/notifications/${encodeURIComponent(id)}/read`,
        { method: 'POST' }
      );
      setUnreadCount(res.unreadCount);
      setItems((prev) =>
        prev.map((x) => (x.id === id ? { ...x, read: true, readAt: new Date().toISOString() } : x))
      );
    } catch {
      // Quietly keep state stable
    }
  };

  const handleMarkAllRead = async () => {
    try {
      await apiFetch('/api/notifications/read-all', { method: 'POST' });
      const nowIso = new Date().toISOString();
      setItems((prev) => prev.map((x) => ({ ...x, read: true, readAt: x.readAt ?? nowIso })));
      setUnreadCount(0);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to mark notifications as read.');
    }
  };

  const handleTogglePush = async () => {
    setPushBusy(true);
    setPushMessage(null);
    try {
      if (pushStatus?.subscribed) {
        const res = await disableWebPushNotifications();
        setPushMessage(res.message);
        if (res.status) setPushStatus(res.status);
      } else {
        const res = await enableWebPushNotifications();
        setPushMessage(res.message);
        if (res.status) setPushStatus(res.status);
      }
    } finally {
      setPushBusy(false);
    }
  };

  if (!user) {
    return (
      <div className="max-w-3xl mx-auto px-4 sm:px-6 py-16 text-center space-y-5">
        <div className="editorial-card p-8 sm:p-10 space-y-4">
          <Bell className="w-10 h-10 text-[#E7742B] mx-auto" />
          <h1 className="text-2xl sm:text-3xl font-extrabold text-[#242424]">
            Notifications Centre
          </h1>
          <p className="text-sm text-[#5C5C58] max-w-md mx-auto">
            Sign in with your student or committee account to view your personal notification history and enable phone push alerts. You can still read all public official announcements anytime.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
            <button
              type="button"
              onClick={() => onNavigate({ page: 'login-student' })}
              className="px-6 min-h-[44px] bg-[#E7742B] hover:bg-[#CF621E] text-white text-sm font-semibold rounded-lg cursor-pointer"
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => onNavigate({ page: 'announcements' })}
              className="px-6 min-h-[44px] bg-[#F4F4F1] hover:bg-[#EAEAE5] text-[#242424] text-sm font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Megaphone className="w-4 h-4" />
              View Announcements
            </button>
          </div>
        </div>
      </div>
    );
  }

  const visibleItems = filter === 'unread' ? items.filter((n) => !n.read) : items;

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-10 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1">
          <p className="text-xs font-bold uppercase tracking-[0.14em] text-[#E7742B]">
            DEPT-VOTE · Alert Centre
          </p>
          <h1 className="text-3xl font-extrabold text-[#242424]">Notifications</h1>
          <p className="text-sm text-[#5C5C58]">
            Your complete chronological history of official registration, voting, and election announcements.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {unreadCount > 0 && (
            <button
              type="button"
              onClick={() => void handleMarkAllRead()}
              className="px-4 min-h-[42px] text-xs font-semibold text-white bg-[#242424] hover:bg-[#3A3A36] rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
            >
              <CheckCheck className="w-4 h-4" />
              Mark All as Read ({unreadCount})
            </button>
          )}
          <button
            type="button"
            onClick={() => onNavigate({ page: 'announcements' })}
            className="px-4 min-h-[42px] text-xs font-semibold text-[#242424] bg-[#F4F4F1] hover:bg-[#EAEAE5] rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Megaphone className="w-4 h-4" />
            Announcements
          </button>
        </div>
      </div>

      {/* Phone Push Notification Settings Card */}
      <section className="editorial-card p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#FDF2EA] flex items-center justify-center shrink-0">
              <Smartphone className="w-5 h-5 text-[#E7742B]" />
            </div>
            <div className="space-y-1">
              <h2 className="text-base font-bold text-[#242424]">Phone Push Notifications</h2>
              <p className="text-xs sm:text-sm text-[#5C5C58] max-w-xl">
                Receive instant alerts on your phone when registration opens or closes, voting commences, or official election results are published. You can turn push alerts off anytime without losing your in-app notification history.
              </p>
              <p className="text-xs text-[#5C5C58]">
                {!pushSupported
                  ? 'Push notifications are not supported by this browser — in-app notifications remain active as your reliable fallback.'
                  : browserPerm === 'denied'
                    ? 'Notifications are currently blocked in your browser settings. Enable them there to receive phone alerts.'
                    : pushStatus?.subscribed
                      ? `Active on ${pushStatus.activeDevices} device${pushStatus.activeDevices === 1 ? '' : 's'}.`
                      : pushStatus && !pushStatus.configured
                        ? 'Server push keys are not yet configured. In-app alerts are active and working.'
                        : 'Not enabled on this device yet.'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void handleTogglePush()}
            disabled={pushBusy || !pushSupported || browserPerm === 'denied'}
            className={`px-4 min-h-[42px] text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-1.5 shrink-0 cursor-pointer disabled:opacity-50 ${
              pushStatus?.subscribed
                ? 'bg-[#F4F4F1] hover:bg-[#EAEAE5] text-[#242424]'
                : 'bg-[#25A937] hover:bg-[#1E8C2D] text-white'
            }`}
          >
            {pushStatus?.subscribed ? (
              <>
                <BellOff className="w-4 h-4" />
                {pushBusy ? 'Updating…' : 'Disable Push'}
              </>
            ) : (
              <>
                <BellRing className="w-4 h-4" />
                {pushBusy ? 'Enabling…' : 'Enable Notifications'}
              </>
            )}
          </button>
        </div>

        {pushMessage && (
          <p className="text-xs sm:text-sm bg-[#FAF9F6] text-[#242424] rounded-xl px-4 py-3">
            {pushMessage}
          </p>
        )}
      </section>

      {/* Filter Tabs */}
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => setFilter('all')}
          className={`px-4 min-h-[38px] text-xs font-semibold rounded-lg cursor-pointer ${
            filter === 'all' ? 'bg-[#242424] text-white' : 'bg-[#F4F4F1] text-[#5C5C58]'
          }`}
        >
          All ({items.length})
        </button>
        <button
          type="button"
          onClick={() => setFilter('unread')}
          className={`px-4 min-h-[38px] text-xs font-semibold rounded-lg cursor-pointer ${
            filter === 'unread' ? 'bg-[#E7742B] text-white' : 'bg-[#F4F4F1] text-[#5C5C58]'
          }`}
        >
          Unread ({unreadCount})
        </button>
      </div>

      {error && (
        <div role="alert" className="p-4 text-sm text-[#B91C1C] bg-[#FEF2F2] rounded-xl">
          {error}
        </div>
      )}

      {loading ? (
        <div className="editorial-card p-8 text-center text-sm text-[#5C5C58]">
          Loading notification history…
        </div>
      ) : visibleItems.length === 0 ? (
        <div className="editorial-card p-10 text-center space-y-2">
          <Bell className="w-8 h-8 text-[#5C5C58]/60 mx-auto" />
          <p className="text-sm font-semibold text-[#242424]">
            {filter === 'unread' ? 'You have no unread notifications.' : 'No notifications recorded yet.'}
          </p>
          <p className="text-xs text-[#5C5C58]">
            Official updates will appear here automatically whenever election status changes.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {visibleItems.map((item) => {
            const catLabel =
              ANNOUNCEMENT_CATEGORY_LABELS[item.category as AnnouncementCategory] ?? 'Official Update';
            return (
              <article
                key={item.id}
                className={`editorial-card p-5 space-y-3 ${
                  item.read ? 'bg-white' : 'bg-[#FDF2EA]/65'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    {!item.read && <span className="w-2.5 h-2.5 rounded-full bg-[#E7742B]" />}
                    <span className="text-[11px] font-bold uppercase tracking-wider text-[#E7742B]">
                      {catLabel}
                    </span>
                    <span className="text-[11px] text-[#5C5C58]">
                      {item.read ? 'Read' : 'Unread'}
                    </span>
                  </div>
                  <span className="text-xs font-mono text-[#5C5C58]">
                    {formatDateTime(item.createdAt)}
                  </span>
                </div>

                <div className="space-y-1">
                  <h3 className="text-base font-bold text-[#242424]">{item.title}</h3>
                  <p className="text-sm text-[#5C5C58] leading-relaxed">{item.body}</p>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {item.actionRoute && (
                    <button
                      type="button"
                      onClick={() => {
                        if (!item.read) void handleMarkRead(item.id);
                        onNavigate(mapActionRouteToAppRoute(item.actionRoute));
                      }}
                      className="px-3.5 min-h-[36px] text-xs font-semibold text-white bg-[#E7742B] hover:bg-[#CF621E] rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      Open Page
                      <ExternalLink className="w-3.5 h-3.5" />
                    </button>
                  )}
                  {!item.read && (
                    <button
                      type="button"
                      onClick={() => void handleMarkRead(item.id)}
                      className="px-3.5 min-h-[36px] text-xs font-semibold text-[#242424] bg-[#F4F4F1] hover:bg-[#EAEAE5] rounded-lg cursor-pointer"
                    >
                      Mark as Read
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
