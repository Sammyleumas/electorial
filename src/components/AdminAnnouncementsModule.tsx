import {
  CalendarClock,
  Edit3,
  Megaphone,
  Pin,
  Plus,
  Send,
  Trash2,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { apiFetch, formatDateTime } from '../lib/api.ts';
import {
  ANNOUNCEMENT_CATEGORY_LABELS,
  type Announcement,
  type AnnouncementAudience,
  type AnnouncementCategory,
} from '../shared/types.ts';

interface AdminAnnouncementsModuleProps {
  electionId: string;
}

const AUDIENCE_LABELS: Record<AnnouncementAudience, string> = {
  all_students: 'All Students',
  admins: 'Administrators Only',
  public: 'Public Visitors & Students',
};

export function AdminAnnouncementsModule({ electionId }: AdminAnnouncementsModuleProps) {
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<AnnouncementCategory>('general');
  const [audience, setAudience] = useState<AnnouncementAudience>('all_students');
  const [body, setBody] = useState('');
  const [actionRoute, setActionRoute] = useState('/announcements');
  const [isPinned, setIsPinned] = useState(false);
  const [publishMode, setPublishMode] = useState<'now' | 'schedule' | 'draft'>('now');
  const [scheduledFor, setScheduledFor] = useState('');

  const [withdrawTarget, setWithdrawTarget] = useState<Announcement | null>(null);
  const [withdrawReason, setWithdrawReason] = useState('');

  const loadList = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ announcements: Announcement[] }>('/api/admin/announcements');
      setAnnouncements(res.announcements ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load announcements.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  const resetForm = () => {
    setEditingId(null);
    setTitle('');
    setCategory('general');
    setAudience('all_students');
    setBody('');
    setActionRoute('/announcements');
    setIsPinned(false);
    setPublishMode('now');
    setScheduledFor('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);

    try {
      const isoSchedule =
        publishMode === 'schedule' && scheduledFor ? new Date(scheduledFor).toISOString() : null;
      if (editingId) {
        await apiFetch(`/api/admin/announcements/${encodeURIComponent(editingId)}`, {
          method: 'PATCH',
          body: {
            title,
            category,
            audience,
            body,
            isPinned,
            actionRoute: actionRoute || null,
            publishNow: publishMode === 'now',
            scheduledFor: isoSchedule,
          },
        });
        setNotice('Announcement updated and recorded in the audit trail.');
      } else {
        await apiFetch('/api/admin/announcements', {
          method: 'POST',
          body: {
            electionId,
            title,
            category,
            audience,
            body,
            isPinned,
            publishNow: publishMode === 'now',
            scheduledFor: isoSchedule,
            actionRoute: actionRoute || null,
          },
        });
        setNotice(
          publishMode === 'now'
            ? 'Official announcement published and delivered to in-app notifications.'
            : publishMode === 'schedule'
              ? 'Announcement scheduled for automatic publication.'
              : 'Draft announcement saved.'
        );
      }
      resetForm();
      await loadList();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save announcement.');
    } finally {
      setBusy(false);
    }
  };

  const startEdit = (ann: Announcement) => {
    setEditingId(ann.id);
    setTitle(ann.title);
    setCategory(
      (['general', 'registration', 'voting', 'results', 'important'].includes(ann.category)
        ? ann.category
        : 'general') as AnnouncementCategory
    );
    setAudience((ann.audience ?? 'all_students') as AnnouncementAudience);
    setBody(ann.body);
    setActionRoute(ann.actionRoute ?? '/announcements');
    setIsPinned(Boolean(ann.isPinned));
    setPublishMode(ann.status === 'scheduled' ? 'schedule' : ann.status === 'draft' ? 'draft' : 'now');
    setScheduledFor(ann.scheduledFor ? ann.scheduledFor.slice(0, 16) : '');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const togglePin = async (ann: Announcement) => {
    try {
      await apiFetch(`/api/admin/announcements/${encodeURIComponent(ann.id)}`, {
        method: 'PATCH',
        body: { isPinned: !ann.isPinned },
      });
      await loadList();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update pin status.');
    }
  };

  const handleWithdrawConfirm = async () => {
    if (!withdrawTarget) return;
    setBusy(true);
    setError(null);
    try {
      await apiFetch(`/api/admin/announcements/${encodeURIComponent(withdrawTarget.id)}/withdraw`, {
        method: 'POST',
        body: { reason: withdrawReason },
      });
      setNotice(`Withdrew "${withdrawTarget.title}" with audit trail entry.`);
      setWithdrawTarget(null);
      setWithdrawReason('');
      await loadList();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to withdraw announcement.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <form onSubmit={(e) => void handleSubmit(e)} className="editorial-card p-5 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Megaphone className="w-5 h-5 text-[#E7742B]" />
            <h2 className="text-xl font-bold text-[#242424]">
              {editingId ? 'Edit Official Announcement' : 'Announcements Management'}
            </h2>
          </div>
          {editingId && (
            <button
              type="button"
              onClick={resetForm}
              className="text-xs font-semibold text-[#5C5C58] hover:text-[#242424] cursor-pointer"
            >
              Cancel Editing
            </button>
          )}
        </div>
        <p className="text-xs sm:text-sm text-[#5C5C58]">
          Publish official notices immediately, schedule them for later, pin urgent alerts, and target either students or administrators. Automatic announcements also fire when registration, voting, or official results change state.
        </p>

        {error && (
          <div role="alert" className="p-3.5 text-sm text-[#B91C1C] bg-[#FEF2F2] rounded-xl">
            {error}
          </div>
        )}
        {notice && (
          <div role="status" className="p-3.5 text-sm text-[#1E822C] bg-[#EEF8F0] rounded-xl">
            {notice}
          </div>
        )}

        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="sm:col-span-2 space-y-1.5">
            <label htmlFor="ann-title" className="text-xs font-semibold text-[#242424]">
              Announcement Title
            </label>
            <input
              id="ann-title"
              required
              minLength={4}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g., VOTING HAS COMMENCED!"
              className="w-full min-h-[44px] px-3 rounded-lg text-sm text-[#242424]"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="ann-category" className="text-xs font-semibold text-[#242424]">
              Category
            </label>
            <select
              id="ann-category"
              value={category}
              onChange={(e) => setCategory(e.target.value as AnnouncementCategory)}
              className="w-full min-h-[44px] px-3 rounded-lg text-sm text-[#242424]"
            >
              {(Object.keys(ANNOUNCEMENT_CATEGORY_LABELS) as AnnouncementCategory[]).map((key) => (
                <option key={key} value={key}>
                  {ANNOUNCEMENT_CATEGORY_LABELS[key]}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="ann-audience" className="text-xs font-semibold text-[#242424]">
              Intended Audience
            </label>
            <select
              id="ann-audience"
              value={audience}
              onChange={(e) => setAudience(e.target.value as AnnouncementAudience)}
              className="w-full min-h-[44px] px-3 rounded-lg text-sm text-[#242424]"
            >
              {(Object.keys(AUDIENCE_LABELS) as AnnouncementAudience[]).map((key) => (
                <option key={key} value={key}>
                  {AUDIENCE_LABELS[key]}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="ann-body" className="text-xs font-semibold text-[#242424]">
            Full Official Message
          </label>
          <textarea
            id="ann-body"
            required
            minLength={10}
            rows={4}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder="Write the complete official message for students or committee members..."
            className="w-full p-3 rounded-lg text-sm text-[#242424]"
          />
        </div>

        <div className="grid sm:grid-cols-3 gap-4 items-end">
          <div className="space-y-1.5">
            <label htmlFor="ann-route" className="text-xs font-semibold text-[#242424]">
              Destination Link
            </label>
            <select
              id="ann-route"
              value={actionRoute}
              onChange={(e) => setActionRoute(e.target.value)}
              className="w-full min-h-[44px] px-3 rounded-lg text-sm text-[#242424]"
            >
              <option value="/announcements">Announcements Page</option>
              <option value="/register">Student Registration</option>
              <option value="/voting">Voting Portal</option>
              <option value="/results">Published Results</option>
              <option value="/student">Student Dashboard</option>
              <option value="/admin">Admin Dashboard</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="ann-mode" className="text-xs font-semibold text-[#242424]">
              Publication Mode
            </label>
            <select
              id="ann-mode"
              value={publishMode}
              onChange={(e) => setPublishMode(e.target.value as 'now' | 'schedule' | 'draft')}
              className="w-full min-h-[44px] px-3 rounded-lg text-sm text-[#242424]"
            >
              <option value="now">Publish Immediately</option>
              <option value="schedule">Schedule Publication</option>
              <option value="draft">Save as Draft</option>
            </select>
          </div>

          {publishMode === 'schedule' ? (
            <div className="space-y-1.5">
              <label htmlFor="ann-schedule" className="text-xs font-semibold text-[#242424]">
                Publish Date & Time
              </label>
              <input
                id="ann-schedule"
                type="datetime-local"
                required
                value={scheduledFor}
                onChange={(e) => setScheduledFor(e.target.value)}
                className="w-full min-h-[44px] px-3 rounded-lg text-sm text-[#242424]"
              />
            </div>
          ) : (
            <label className="flex items-center gap-2.5 min-h-[44px] text-sm font-medium text-[#242424] cursor-pointer">
              <input
                type="checkbox"
                checked={isPinned}
                onChange={(e) => setIsPinned(e.target.checked)}
                className="w-4 h-4 accent-[#E7742B]"
              />
              Pin as Important Announcement
            </label>
          )}
        </div>

        <button
          type="submit"
          disabled={busy}
          className="px-5 min-h-[44px] bg-[#E7742B] hover:bg-[#CF621E] text-white text-sm font-semibold rounded-lg inline-flex items-center gap-2 cursor-pointer disabled:opacity-60"
        >
          {publishMode === 'schedule' ? (
            <CalendarClock className="w-4 h-4" />
          ) : editingId ? (
            <Send className="w-4 h-4" />
          ) : (
            <Plus className="w-4 h-4" />
          )}
          {busy
            ? 'Saving…'
            : editingId
              ? 'Save Changes'
              : publishMode === 'schedule'
                ? 'Schedule Announcement'
                : publishMode === 'draft'
                  ? 'Save Draft'
                  : 'Publish Announcement'}
        </button>
      </form>

      {/* Announcements List */}
      <div className="space-y-3">
        <h3 className="text-base font-bold text-[#242424]">
          All Announcements ({announcements.length})
        </h3>
        {loading ? (
          <div className="editorial-card p-6 text-sm text-[#5C5C58] text-center">
            Loading announcements…
          </div>
        ) : announcements.length === 0 ? (
          <div className="editorial-card p-8 text-sm text-[#5C5C58] text-center">
            No announcements published yet.
          </div>
        ) : (
          announcements.map((ann) => {
            const status = ann.status ?? (ann.isPublished ? 'published' : 'draft');
            const catLabel =
              ANNOUNCEMENT_CATEGORY_LABELS[ann.category as AnnouncementCategory] ?? ann.category;
            return (
              <article key={ann.id} className="editorial-card p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    {ann.isPinned && (
                      <span className="text-[11px] font-bold uppercase tracking-wide bg-[#FDF2EA] text-[#E7742B] px-2 py-0.5 rounded-md inline-flex items-center gap-1">
                        <Pin className="w-3 h-3" /> Pinned
                      </span>
                    )}
                    <span className="text-[11px] font-bold uppercase tracking-wide bg-[#F4F4F1] text-[#242424] px-2 py-0.5 rounded-md">
                      {catLabel}
                    </span>
                    <span
                      className={`text-[11px] font-bold uppercase tracking-wide px-2 py-0.5 rounded-md ${
                        status === 'published'
                          ? 'bg-[#EEF8F0] text-[#1E822C]'
                          : status === 'withdrawn'
                            ? 'bg-[#FEF2F2] text-[#B91C1C]'
                            : 'bg-[#FDF2EA] text-[#B45309]'
                      }`}
                    >
                      {status}
                    </span>
                    <span className="text-[11px] text-[#5C5C58]">
                      {AUDIENCE_LABELS[(ann.audience ?? 'all_students') as AnnouncementAudience]}
                    </span>
                  </div>
                  <span className="text-xs font-mono text-[#5C5C58]">
                    {status === 'scheduled' && ann.scheduledFor
                      ? `Scheduled: ${formatDateTime(ann.scheduledFor)}`
                      : formatDateTime(ann.publishedAt)}
                  </span>
                </div>

                <div>
                  <h4 className="text-base font-bold text-[#242424]">{ann.title}</h4>
                  <p className="text-sm text-[#5C5C58] mt-1 whitespace-pre-line">{ann.body}</p>
                  {ann.withdrawnReason && (
                    <p className="text-xs text-[#B91C1C] mt-2">
                      Withdrawal reason: {ann.withdrawnReason}
                    </p>
                  )}
                </div>

                {status !== 'withdrawn' && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => startEdit(ann)}
                      className="px-3 min-h-[34px] text-xs font-semibold text-[#242424] bg-[#F4F4F1] hover:bg-[#EAEAE5] rounded-lg inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Edit3 className="w-3.5 h-3.5" /> Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => void togglePin(ann)}
                      className="px-3 min-h-[34px] text-xs font-semibold text-[#242424] bg-[#F4F4F1] hover:bg-[#EAEAE5] rounded-lg inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Pin className="w-3.5 h-3.5" /> {ann.isPinned ? 'Unpin' : 'Pin'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setWithdrawTarget(ann);
                        setWithdrawReason('');
                      }}
                      className="px-3 min-h-[34px] text-xs font-semibold text-[#B91C1C] bg-[#FEF2F2] hover:bg-[#FEE2E2] rounded-lg inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" /> Withdraw
                    </button>
                  </div>
                )}
              </article>
            );
          })
        )}
      </div>

      {/* Withdraw Confirmation Modal */}
      {withdrawTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md bg-white rounded-2xl p-6 space-y-4 shadow-2xl">
            <h3 className="text-lg font-bold text-[#242424]">Withdraw Announcement</h3>
            <p className="text-xs text-[#5C5C58]">
              Withdraw <strong>{withdrawTarget.title}</strong> from public view. This action is recorded permanently in the audit trail.
            </p>
            <textarea
              rows={3}
              value={withdrawReason}
              onChange={(e) => setWithdrawReason(e.target.value)}
              placeholder="Enter reason for withdrawing this announcement (min 5 characters)..."
              className="w-full p-3 rounded-lg text-sm text-[#242424]"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setWithdrawTarget(null)}
                className="px-4 min-h-[40px] text-xs font-semibold text-[#5C5C58] bg-[#F4F4F1] rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleWithdrawConfirm()}
                disabled={busy || withdrawReason.trim().length < 5}
                className="px-4 min-h-[40px] text-xs font-semibold text-white bg-[#B91C1C] rounded-lg cursor-pointer disabled:opacity-50"
              >
                Confirm Withdraw
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
