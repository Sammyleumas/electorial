import { ArrowRight, Megaphone, Pin, X } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { AppRoute } from '../components/PublicLayout.tsx';
import { apiFetch, formatDateTime } from '../lib/api.ts';
import {
  ANNOUNCEMENT_CATEGORY_LABELS,
  type Announcement,
  type AnnouncementCategory,
} from '../shared/types.ts';

interface AnnouncementsPageProps {
  onNavigate: (next: AppRoute) => void;
  initialAnnouncements?: Announcement[];
}

const FILTER_OPTIONS: Array<{ key: 'all' | AnnouncementCategory; label: string }> = [
  { key: 'all', label: 'All' },
  { key: 'important', label: 'Important Notices' },
  { key: 'voting', label: 'Voting Updates' },
  { key: 'registration', label: 'Registration Updates' },
  { key: 'results', label: 'Election Results' },
  { key: 'general', label: 'General' },
];

function mapActionRouteToAppRoute(actionRoute?: string | null): AppRoute | null {
  switch (actionRoute) {
    case '/voting':
      return { page: 'voting' };
    case '/register':
      return { page: 'register' };
    case '/student':
      return { page: 'portal-student' };
    case '/results':
      return { page: 'results' };
    case '/notifications':
      return { page: 'notifications' };
    default:
      return null;
  }
}

export function AnnouncementsPage({
  onNavigate,
  initialAnnouncements = [],
}: AnnouncementsPageProps) {
  const [announcements, setAnnouncements] = useState<Announcement[]>(initialAnnouncements);
  const [category, setCategory] = useState<'all' | AnnouncementCategory>('all');
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<Announcement | null>(null);

  const loadAnnouncements = useCallback(async (cat: 'all' | AnnouncementCategory) => {
    setLoading(true);
    try {
      const qs = cat === 'all' ? '' : `?category=${encodeURIComponent(cat)}`;
      const res = await apiFetch<{ announcements: Announcement[] }>(
        `/api/public/announcements${qs}`
      );
      setAnnouncements(res.announcements ?? []);
    } catch {
      // Fall back to already loaded items
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAnnouncements(category);
  }, [category, loadAnnouncements]);

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-10 space-y-6">
      <header className="space-y-2">
        <p className="text-xs font-bold uppercase tracking-[0.14em] text-[#E7742B]">
          DEPT-VOTE · Official Notices
        </p>
        <h1 className="text-3xl sm:text-4xl font-extrabold text-[#242424]">ANNOUNCEMENTS</h1>
        <p className="text-sm sm:text-base text-[#5C5C58] max-w-2xl">
          All official updates from the NUESA Faculty of Engineering Election Committee. Announcements stay available here anytime even after you mark notifications as read.
        </p>
      </header>

      {/* Category Filters */}
      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Announcement categories">
        {FILTER_OPTIONS.map((opt) => (
          <button
            key={opt.key}
            type="button"
            role="tab"
            aria-selected={category === opt.key}
            onClick={() => setCategory(opt.key)}
            className={`px-4 min-h-[38px] rounded-lg text-xs font-semibold transition cursor-pointer ${
              category === opt.key
                ? 'bg-[#242424] text-white'
                : 'bg-[#F4F4F1] text-[#5C5C58] hover:text-[#242424]'
            }`}
          >
            {opt.label}
          </button>
        ))}
      </div>

      {loading && announcements.length === 0 ? (
        <div className="editorial-card p-10 text-center text-sm text-[#5C5C58]">
          Loading official announcements…
        </div>
      ) : announcements.length === 0 ? (
        <div className="editorial-card p-12 text-center space-y-2">
          <Megaphone className="w-8 h-8 text-[#5C5C58]/60 mx-auto" />
          <p className="text-sm font-semibold text-[#242424]">
            No official announcements in this category yet.
          </p>
          <p className="text-xs text-[#5C5C58]">
            Check back later or enable notifications to stay informed.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {announcements.map((ann) => {
            const catLabel =
              ANNOUNCEMENT_CATEGORY_LABELS[ann.category as AnnouncementCategory] ?? ann.category;
            const dest = mapActionRouteToAppRoute(ann.actionRoute);
            return (
              <article
                key={ann.id}
                className={`editorial-card editorial-card-interactive p-5 sm:p-6 space-y-3 ${
                  ann.isPinned ? 'bg-[#FDF2EA]/55' : 'bg-white'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    {ann.isPinned && (
                      <span className="text-[11px] font-bold uppercase tracking-wide bg-[#E7742B] text-white px-2.5 py-0.5 rounded-md inline-flex items-center gap-1">
                        <Pin className="w-3 h-3" /> Pinned
                      </span>
                    )}
                    <span className="text-[11px] font-bold uppercase tracking-wide bg-[#F4F4F1] text-[#242424] px-2.5 py-0.5 rounded-md">
                      {catLabel}
                    </span>
                  </div>
                  <span className="text-xs font-mono text-[#5C5C58]">
                    {formatDateTime(ann.publishedAt)}
                  </span>
                </div>

                <div className="space-y-1.5">
                  <h2 className="text-lg sm:text-xl font-bold text-[#242424]">{ann.title}</h2>
                  <p className="text-sm text-[#5C5C58] leading-relaxed line-clamp-3">
                    {ann.summary || ann.body}
                  </p>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <span className="text-xs text-[#5C5C58]">Published by {ann.authorLabel}</span>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setSelected(ann)}
                      className="px-4 min-h-[38px] text-xs font-semibold text-[#242424] bg-[#F4F4F1] hover:bg-[#EAEAE5] rounded-lg cursor-pointer"
                    >
                      Read Full Notice
                    </button>
                    {dest && (
                      <button
                        type="button"
                        onClick={() => onNavigate(dest)}
                        className="px-4 min-h-[38px] text-xs font-semibold text-white bg-[#E7742B] hover:bg-[#CF621E] rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        Go to Page
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Full Announcement Detail Modal */}
      {selected && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50"
          role="dialog"
          aria-modal="true"
          aria-labelledby="ann-modal-title"
        >
          <div className="w-full max-w-2xl bg-white rounded-2xl p-6 sm:p-8 space-y-5 shadow-2xl max-h-[85vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-4">
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  {selected.isPinned && (
                    <span className="text-[11px] font-bold uppercase tracking-wide bg-[#E7742B] text-white px-2 py-0.5 rounded-md inline-flex items-center gap-1">
                      <Pin className="w-3 h-3" /> Pinned
                    </span>
                  )}
                  <span className="text-[11px] font-bold uppercase tracking-wide bg-[#F4F4F1] text-[#242424] px-2 py-0.5 rounded-md">
                    {ANNOUNCEMENT_CATEGORY_LABELS[selected.category as AnnouncementCategory] ??
                      selected.category}
                  </span>
                </div>
                <h2 id="ann-modal-title" className="text-2xl font-extrabold text-[#242424]">
                  {selected.title}
                </h2>
                <p className="text-xs text-[#5C5C58]">
                  Published {formatDateTime(selected.publishedAt)} · {selected.authorLabel}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelected(null)}
                aria-label="Close announcement"
                className="p-2 rounded-lg text-[#5C5C58] hover:bg-[#F4F4F1] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="text-sm sm:text-base text-[#242424] leading-relaxed whitespace-pre-line bg-[#FAF9F6] rounded-xl p-5">
              {selected.body}
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2">
              {(() => {
                const dest = mapActionRouteToAppRoute(selected.actionRoute);
                if (!dest) return null;
                return (
                  <button
                    type="button"
                    onClick={() => {
                      setSelected(null);
                      onNavigate(dest);
                    }}
                    className="px-5 min-h-[42px] text-sm font-semibold text-white bg-[#E7742B] hover:bg-[#CF621E] rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    Open Relevant Page
                    <ArrowRight className="w-4 h-4" />
                  </button>
                );
              })()}
              <button
                type="button"
                onClick={() => setSelected(null)}
                className="px-5 min-h-[42px] text-sm font-semibold text-[#242424] bg-[#F4F4F1] hover:bg-[#EAEAE5] rounded-lg cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
