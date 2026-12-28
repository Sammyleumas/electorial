import { ArrowUpRight, LogOut, Menu, User, X } from 'lucide-react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { useState, type ReactNode } from 'react';
import type { AuthSessionUser } from '../shared/types.ts';
import { NuesaLogo } from './Brand.tsx';
import { EASE_OUT_EXPO, PageTransition, SPRING_SNAPPY, TIMINGS } from './MotionPrimitives.tsx';
import { NotificationBell } from './NotificationBell.tsx';
import { PWAInstallButton } from './PWAInstallButton.tsx';
import { ThemeToggle } from './ThemeToggle.tsx';

export type AppRoute =
  | { page: 'home' }
  | { page: 'about' }
  | { page: 'election-info' }
  | { page: 'faculty' }
  | { page: 'departments' }
  | { page: 'candidates' }
  | { page: 'candidate-detail'; candidateId: string }
  | { page: 'guidelines' }
  | { page: 'announcements' }
  | { page: 'notifications' }
  | { page: 'register' }
  | { page: 'contact' }
  | { page: 'results' }
  | { page: 'turnout' }
  | { page: 'login-student' }
  | { page: 'login-candidate' }
  | { page: 'login-admin' }
  | { page: 'portal-student' }
  | { page: 'voting' }
  | { page: 'vote' }
  | { page: 'student-verification' }
  | { page: 'vote-authenticate' }
  | { page: 'portal-candidate' }
  | { page: 'portal-admin' }
  | { page: 'admin-student-register-import' };

interface PublicLayoutProps {
  route: AppRoute;
  onNavigate: (next: AppRoute) => void;
  sessionUser: AuthSessionUser | null;
  onLogout?: () => void;
  children: ReactNode;
}

const PRIMARY_NAV: Array<{ label: string; target: AppRoute; match: AppRoute['page'][] }> = [
  { label: 'Elections', target: { page: 'election-info' }, match: ['election-info', 'faculty', 'departments'] },
  { label: 'Candidates', target: { page: 'candidates' }, match: ['candidates', 'candidate-detail'] },
  { label: 'Guidelines', target: { page: 'guidelines' }, match: ['guidelines', 'about'] },
  { label: 'Announcements', target: { page: 'announcements' }, match: ['announcements'] },
  { label: 'Results', target: { page: 'results' }, match: ['results', 'turnout'] },
];

export function PublicLayout({
  route,
  onNavigate,
  sessionUser,
  onLogout,
  children,
}: PublicLayoutProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const handlePortalCta = () => {
    setMobileMenuOpen(false);
    if (!sessionUser) {
      onNavigate({ page: 'login-student' });
      return;
    }
    if (sessionUser.kind === 'student') onNavigate({ page: 'portal-student' });
    else if (sessionUser.kind === 'candidate') onNavigate({ page: 'portal-candidate' });
    else onNavigate({ page: 'portal-admin' });
  };

  const routeKey =
    route.page === 'candidate-detail' ? `${route.page}-${route.candidateId}` : route.page;

  return (
    <MotionConfig reducedMotion="user">
      <div className="min-h-screen flex flex-col bg-white text-nuesa-charcoal">
        {/* Strict 3-zone, single-row Top Bar Contract */}
        <header className="sticky top-0 z-40 bg-white/85 backdrop-blur-md border-b border-nuesa-border/80 shadow-[var(--shadow-nav)] no-print">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 sm:h-[68px] flex items-center justify-between gap-6">
            {/* Zone 1: Single-line Brand Wordmark + Official Emblem */}
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                onNavigate({ page: 'home' });
              }}
              className="group flex items-center gap-2.5 text-left whitespace-nowrap shrink-0 cursor-pointer min-h-[44px] rounded-lg pr-1"
            >
              <span className="transition-transform duration-200 ease-out group-hover:scale-[1.04]">
                <NuesaLogo size={32} />
              </span>
              <span className="font-display text-lg font-bold tracking-[-0.025em] text-nuesa-charcoal whitespace-nowrap">
                DEPT-VOTE
              </span>
            </button>

            {/* Zone 2: 5 concise single-line text links with animated active underline */}
            <nav
              aria-label="Primary navigation"
              className="hidden md:flex items-center gap-1 lg:gap-2 text-sm font-medium text-nuesa-muted"
            >
              {PRIMARY_NAV.map((item) => {
                const active = item.match.includes(route.page);
                return (
                  <button
                    key={item.label}
                    type="button"
                    onClick={() => onNavigate(item.target)}
                    aria-current={active ? 'page' : undefined}
                    className={`relative px-3.5 py-2 min-h-[44px] inline-flex items-center transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer rounded-lg ${
                      active
                        ? 'text-nuesa-charcoal font-semibold'
                        : 'hover:text-nuesa-charcoal hover:bg-nuesa-surface/70'
                    }`}
                  >
                    {item.label}
                    {active && (
                      <motion.span
                        layoutId="public-nav-indicator"
                        transition={SPRING_SNAPPY}
                        className="absolute inset-x-3.5 bottom-1.5 h-[2px] rounded-full bg-nuesa-orange"
                      />
                    )}
                  </button>
                );
              })}
              {sessionUser && (sessionUser.kind === 'student' || sessionUser.kind === 'candidate') && (() => {
                const active = route.page === 'voting' || route.page === 'vote';
                return (
                  <button
                    type="button"
                    onClick={() => onNavigate({ page: 'voting' })}
                    aria-current={active ? 'page' : undefined}
                    className={`relative px-3.5 py-2 min-h-[44px] inline-flex items-center transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer rounded-lg ${
                      active
                        ? 'text-[#1E822C] font-semibold'
                        : 'text-[#1E822C] font-semibold hover:bg-[#EEF8F0]'
                    }`}
                  >
                    Voting
                    {active && (
                      <motion.span
                        layoutId="public-nav-indicator"
                        transition={SPRING_SNAPPY}
                        className="absolute inset-x-3.5 bottom-1.5 h-[2px] rounded-full bg-[#25A937]"
                      />
                    )}
                  </button>
                );
              })()}
            </nav>

            {/* Zone 3: Install App, Notification Bell, Signed-in user indicator or Voter Login CTA */}
            <div className="flex items-center gap-2 shrink-0">
              <div className="hidden lg:block">
                <PWAInstallButton />
              </div>
              <ThemeToggle />
              {sessionUser && <NotificationBell onNavigate={onNavigate} />}
              {sessionUser ? (
                <button
                  type="button"
                  onClick={handlePortalCta}
                  title={`Signed in as ${sessionUser.fullName} — Open My Portal`}
                  className="hidden sm:inline-flex items-center gap-2 px-3.5 min-h-[40px] text-sm font-semibold text-nuesa-charcoal bg-nuesa-surface hover:bg-white border border-nuesa-border hover:border-nuesa-charcoal active:scale-[0.98] rounded-[var(--radius-control)] transition-[background-color,border-color,transform] duration-150 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <User className="w-4 h-4 text-nuesa-orange shrink-0" />
                  <span className="truncate max-w-[180px]">{sessionUser.fullName}</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handlePortalCta}
                  className="hidden sm:inline-flex items-center justify-center px-4.5 min-h-[40px] text-sm font-semibold text-white bg-nuesa-orange hover:bg-nuesa-orange-hover active:scale-[0.98] rounded-[var(--radius-control)] transition-[background-color,transform,box-shadow] duration-150 shadow-xs hover:shadow-sm whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Voter Login
                </button>
              )}
              <button
                type="button"
                aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
                aria-expanded={mobileMenuOpen}
                onClick={() => setMobileMenuOpen((v) => !v)}
                className="md:hidden h-11 w-11 inline-flex items-center justify-center text-nuesa-charcoal hover:bg-nuesa-surface rounded-[var(--radius-control)] transition-colors cursor-pointer"
              >
                {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
              </button>
            </div>
          </div>

          {/* Mobile drawer */}
          <AnimatePresence initial={false}>
            {mobileMenuOpen && (
              <motion.div
                key="mobile-nav-drawer"
                initial={{ opacity: 0, y: -8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: TIMINGS.fast + 0.06, ease: EASE_OUT_EXPO }}
                className="md:hidden border-t border-nuesa-border bg-white/95 backdrop-blur-md px-4 py-4 space-y-1 shadow-lg"
              >
                {PRIMARY_NAV.map((item) => {
                  const active = item.match.includes(route.page);
                  return (
                    <button
                      key={item.label}
                      type="button"
                      onClick={() => {
                        setMobileMenuOpen(false);
                        onNavigate(item.target);
                      }}
                      className={`flex items-center justify-between w-full text-left px-3.5 min-h-[44px] text-sm rounded-[var(--radius-control)] transition-colors cursor-pointer ${
                        active
                          ? 'bg-nuesa-orange-tint text-nuesa-charcoal font-semibold'
                          : 'font-medium text-nuesa-charcoal hover:bg-nuesa-surface'
                      }`}
                    >
                      <span>{item.label}</span>
                      {active && <span className="h-1.5 w-1.5 rounded-full bg-nuesa-orange" />}
                    </button>
                  );
                })}
                {sessionUser && (sessionUser.kind === 'student' || sessionUser.kind === 'candidate') && (
                  <button
                    type="button"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      onNavigate({ page: 'voting' });
                    }}
                    className={`flex items-center justify-between w-full text-left px-3.5 min-h-[44px] text-sm rounded-[var(--radius-control)] transition-colors cursor-pointer ${
                      route.page === 'voting' || route.page === 'vote'
                        ? 'bg-[#EEF8F0] text-[#1E822C] font-bold'
                        : 'font-semibold text-[#1E822C] hover:bg-[#EEF8F0]'
                    }`}
                  >
                    <span>Voting</span>
                    {(route.page === 'voting' || route.page === 'vote') && (
                      <span className="h-1.5 w-1.5 rounded-full bg-[#25A937]" />
                    )}
                  </button>
                )}
                <div className="pt-3 mt-3 border-t border-nuesa-border space-y-2">
                  <ThemeToggle showLabel />
                  {sessionUser ? (
                    <>
                      <button
                        type="button"
                        onClick={handlePortalCta}
                        className="w-full min-h-[44px] px-4 text-sm font-semibold text-nuesa-charcoal bg-nuesa-surface hover:bg-nuesa-cream border border-nuesa-border rounded-[var(--radius-control)] transition-colors cursor-pointer inline-flex items-center justify-between gap-2"
                      >
                        <span className="inline-flex items-center gap-2 min-w-0">
                          <User className="w-4 h-4 text-nuesa-orange shrink-0" />
                          <span className="truncate">{sessionUser.fullName}</span>
                        </span>
                        <span className="text-xs text-nuesa-orange shrink-0">My Portal</span>
                      </button>
                      {onLogout && (
                        <button
                          type="button"
                          onClick={() => {
                            setMobileMenuOpen(false);
                            onLogout();
                          }}
                          className="w-full min-h-[44px] px-4 text-xs font-medium text-nuesa-muted hover:text-nuesa-charcoal inline-flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <LogOut className="w-3.5 h-3.5" />
                          Sign Out
                        </button>
                      )}
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={handlePortalCta}
                        className="w-full min-h-[44px] px-4 text-sm font-semibold text-white bg-nuesa-orange hover:bg-nuesa-orange-hover rounded-[var(--radius-control)] transition-colors cursor-pointer"
                      >
                        Voter Login
                      </button>
                      <div className="flex items-center justify-between px-1 pt-1 text-xs text-nuesa-muted">
                        <button
                          type="button"
                          onClick={() => {
                            setMobileMenuOpen(false);
                            onNavigate({ page: 'login-candidate' });
                          }}
                          className="py-2 hover:text-nuesa-charcoal transition-colors cursor-pointer"
                        >
                          Candidate Login
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setMobileMenuOpen(false);
                            onNavigate({ page: 'login-admin' });
                          }}
                          className="py-2 hover:text-nuesa-charcoal transition-colors cursor-pointer"
                        >
                          Officer Login
                        </button>
                      </div>
                    </>
                  )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </header>

        <main className="flex-1">
          <PageTransition routeKey={routeKey}>{children}</PageTransition>
        </main>

        {/* Streamlined institutional footer */}
        <footer className="relative border-t border-nuesa-border bg-editorial-soft no-print">
          <div
            aria-hidden="true"
            className="h-[2px] w-full bg-gradient-to-r from-transparent via-nuesa-orange/35 to-transparent"
          />
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 sm:py-14 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-10">
            <div className="lg:col-span-5 space-y-4">
              <div className="flex items-center gap-2.5">
                <NuesaLogo size={36} />
                <div>
                  <span className="block font-display text-base font-bold tracking-[-0.02em] text-nuesa-charcoal">
                    DEPT-VOTE
                  </span>
                  <span className="block text-xs text-nuesa-muted">
                    NUESA · Federal University Wukari
                  </span>
                </div>
              </div>
              <p className="text-sm text-nuesa-muted leading-relaxed max-w-sm">
                Official electronic student election platform for the Faculty of Engineering (NUESA).
                Verified student eligibility with anonymous ballot storage.
              </p>
              <p className="text-xs font-medium text-nuesa-charcoal italic">
                “Towards Indigenous Technological Advancement.”
              </p>
            </div>

            <div className="lg:col-span-3 lg:col-start-7">
              <h3 className="font-display text-xs font-semibold uppercase tracking-[0.08em] text-nuesa-charcoal mb-4">
                Explore
              </h3>
              <ul className="space-y-2.5 text-sm text-nuesa-muted">
                {[
                  ['Election Information', { page: 'election-info' }],
                  ['Candidates Directory', { page: 'candidates' }],
                  ['Election Guidelines', { page: 'guidelines' }],
                  ['Announcements', { page: 'announcements' }],
                  ['Live Voter Turnout', { page: 'turnout' }],
                  ['Published Results', { page: 'results' }],
                ].map(([label, target]) => (
                  <li key={label as string}>
                    <button
                      type="button"
                      onClick={() => onNavigate(target as AppRoute)}
                      className="hover:text-nuesa-charcoal transition-colors cursor-pointer py-0.5 text-left"
                    >
                      {label as string}
                    </button>
                  </li>
                ))}
              </ul>
            </div>

            <div className="lg:col-span-3">
              <h3 className="font-display text-xs font-semibold uppercase tracking-[0.08em] text-nuesa-charcoal mb-4">
                Portals &amp; Support
              </h3>
              <ul className="space-y-2.5 text-sm text-nuesa-muted">
                {[
                  ['Contact & Help Desk', { page: 'contact' }],
                ].map(([label, target]) => (
                  <li key={label as string}>
                    <button
                      type="button"
                      onClick={() => onNavigate(target as AppRoute)}
                      className="hover:text-nuesa-charcoal transition-colors cursor-pointer py-0.5 text-left"
                    >
                      {label as string}
                    </button>
                  </li>
                ))}
                {sessionUser ? (
                  <>
                    <li>
                      <button
                        type="button"
                        onClick={handlePortalCta}
                        className="group inline-flex items-center gap-1.5 text-nuesa-charcoal font-medium hover:text-nuesa-orange transition-colors cursor-pointer py-0.5 text-left"
                      >
                        <User className="w-3.5 h-3.5 text-nuesa-orange shrink-0" />
                        <span className="truncate max-w-[200px]">{sessionUser.fullName}</span>
                      </button>
                    </li>
                    {onLogout && (
                      <li>
                        <button
                          type="button"
                          onClick={onLogout}
                          className="inline-flex items-center gap-1.5 hover:text-nuesa-charcoal transition-colors cursor-pointer py-0.5 text-left"
                        >
                          <LogOut className="w-3.5 h-3.5" />
                          <span>Sign Out</span>
                        </button>
                      </li>
                    )}
                  </>
                ) : (
                  [
                    ['Voter Login', { page: 'login-student' }],
                    ['Candidate Login', { page: 'login-candidate' }],
                    ['Officer Login', { page: 'login-admin' }],
                  ].map(([label, target]) => (
                    <li key={label as string}>
                      <button
                        type="button"
                        onClick={() => onNavigate(target as AppRoute)}
                        className="group inline-flex items-center gap-1 hover:text-nuesa-orange transition-colors cursor-pointer py-0.5 text-left"
                      >
                        <span>{label as string}</span>
                        <ArrowUpRight className="w-3.5 h-3.5 opacity-50 transition-transform duration-150 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:opacity-100" />
                      </button>
                    </li>
                  ))
                )}
              </ul>
            </div>
          </div>

          <div className="border-t border-nuesa-border/80">
            <div className="max-w-7xl mx-auto py-5 px-4 sm:px-6 lg:px-8 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-nuesa-muted">
              <span>© {new Date().getFullYear()} NUESA Independent Electoral Committee · DEPT-VOTE</span>
              <span>NDPA Privacy Notice · Voter Identity Separated from Ballot Storage</span>
            </div>
          </div>
        </footer>
      </div>
    </MotionConfig>
  );
}
