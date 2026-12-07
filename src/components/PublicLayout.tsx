import { Menu, X } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import type { AuthSessionUser } from '../shared/types.ts';
import { NuesaLogo } from './Brand.tsx';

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
  | { page: 'contact' }
  | { page: 'results' }
  | { page: 'turnout' }
  | { page: 'verify-receipt'; initialCode?: string }
  | { page: 'login-student' }
  | { page: 'login-candidate' }
  | { page: 'login-admin' }
  | { page: 'portal-student' }
  | { page: 'student-verification' }
  | { page: 'vote-authenticate' }
  | { page: 'portal-candidate' }
  | { page: 'portal-admin' };

interface PublicLayoutProps {
  route: AppRoute;
  onNavigate: (next: AppRoute) => void;
  sessionUser: AuthSessionUser | null;
  children: ReactNode;
}

const PRIMARY_NAV: Array<{ label: string; target: AppRoute; match: AppRoute['page'][] }> = [
  { label: 'Elections', target: { page: 'election-info' }, match: ['election-info', 'faculty', 'departments'] },
  { label: 'Candidates', target: { page: 'candidates' }, match: ['candidates', 'candidate-detail'] },
  { label: 'Guidelines', target: { page: 'guidelines' }, match: ['guidelines', 'about'] },
  { label: 'Announcements', target: { page: 'announcements' }, match: ['announcements'] },
  { label: 'Results', target: { page: 'results' }, match: ['results', 'turnout', 'verify-receipt'] },
];

export function PublicLayout({ route, onNavigate, sessionUser, children }: PublicLayoutProps) {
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

  return (
    <div className="min-h-screen flex flex-col bg-white text-[#242424]">
      {/* Strict 3-zone, single-row Top Bar Contract */}
      <header className="sticky top-0 z-40 bg-white/95 backdrop-blur-xs border-b border-[#E5E5E2] no-print">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Single-line Brand Wordmark + Official Emblem */}
          <button
            type="button"
            onClick={() => {
              setMobileMenuOpen(false);
              onNavigate({ page: 'home' });
            }}
            className="flex items-center gap-2.5 text-left whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-4"
          >
            <NuesaLogo size={32} />
            <span className="font-display text-lg font-bold tracking-tight text-[#242424] whitespace-nowrap">
              DEPT-VOTE
            </span>
          </button>

          {/* Zone 2: 5 concise single-line text links */}
          <nav
            aria-label="Primary navigation"
            className="hidden md:flex items-center gap-7 text-sm font-medium text-[#5C5C58]"
          >
            {PRIMARY_NAV.map((item) => {
              const active = item.match.includes(route.page);
              return (
                <button
                  key={item.label}
                  type="button"
                  onClick={() => onNavigate(item.target)}
                  className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'border-[#E7742B] text-[#242424] font-semibold'
                      : 'border-transparent hover:text-[#242424] hover:border-[#E5E5E2]'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: 1 Primary CTA button */}
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={handlePortalCta}
              className="hidden sm:inline-flex items-center justify-center px-4 py-2 text-sm font-semibold text-white bg-[#E7742B] hover:bg-[#CF621E] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {sessionUser ? 'Open Portal' : 'Voter Login'}
            </button>
            <button
              type="button"
              aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
              onClick={() => setMobileMenuOpen((v) => !v)}
              className="md:hidden p-2 text-[#242424] hover:bg-[#F7F7F5] rounded-md cursor-pointer"
            >
              {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>

        {/* Mobile drawer */}
        {mobileMenuOpen && (
          <div className="md:hidden border-t border-[#E5E5E2] bg-white px-4 py-4 space-y-1">
            {PRIMARY_NAV.map((item) => (
              <button
                key={item.label}
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  onNavigate(item.target);
                }}
                className="block w-full text-left px-3 py-2.5 text-sm font-medium text-[#242424] hover:bg-[#F7F7F5] rounded-md"
              >
                {item.label}
              </button>
            ))}
            <div className="pt-3 mt-2 border-t border-[#E5E5E2] grid grid-cols-1 gap-2">
              <button
                type="button"
                onClick={handlePortalCta}
                className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-[#E7742B] rounded-md"
              >
                {sessionUser ? 'Open Portal' : 'Student / Voter Login'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  onNavigate({ page: 'login-candidate' });
                }}
                className="w-full py-2 px-4 text-sm font-medium text-[#242424] border border-[#E5E5E2] rounded-md"
              >
                Candidate Portal Login
              </button>
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  onNavigate({ page: 'login-admin' });
                }}
                className="w-full py-2 px-4 text-sm font-medium text-[#5C5C58] border border-[#E5E5E2] rounded-md"
              >
                Election Officer Login
              </button>
            </div>
          </div>
        )}
      </header>

      <main className="flex-1">{children}</main>

      {/* Clean institutional footer exposing all 14 public pages */}
      <footer className="border-t border-[#E5E5E2] bg-[#F7F7F5] no-print">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 grid grid-cols-1 md:grid-cols-4 gap-10">
          <div className="space-y-3">
            <div className="flex items-center gap-2.5">
              <NuesaLogo size={34} />
              <span className="font-display text-base font-bold text-[#242424]">DEPT-VOTE</span>
            </div>
            <p className="text-sm text-[#5C5C58] leading-relaxed">
              Official electronic student election platform for the Faculty of Engineering (NUESA).
            </p>
            <p className="text-xs font-medium text-[#242424] italic">
              “Towards Indigenous Technological Advancement.”
            </p>
          </div>

          <div>
            <h3 className="text-sm font-semibold text-[#242424] mb-3">Public Information</h3>
            <ul className="space-y-2 text-sm text-[#5C5C58]">
              {[
                ['Home', { page: 'home' }],
                ['About DEPT-VOTE', { page: 'about' }],
                ['Election Information', { page: 'election-info' }],
                ['Faculty Information', { page: 'faculty' }],
                ['Participating Departments', { page: 'departments' }],
              ].map(([label, target]) => (
                <li key={label as string}>
                  <button
                    type="button"
                    onClick={() => onNavigate(target as AppRoute)}
                    className="hover:text-[#242424] hover:underline cursor-pointer"
                  >
                    {label as string}
                  </button>
                </li>
              ))}
            </ul>
          </div>

          <div>
            <h3 className="text-sm font-semibold text-[#242424] mb-3">Transparency & Support</h3>
            <ul className="space-y-2 text-sm text-[#5C5C58]">
              {[
                ['Candidates Directory', { page: 'candidates' }],
                ['Election Guidelines', { page: 'guidelines' }],
                ['Announcements', { page: 'announcements' }],
                ['Live Voter Turnout', { page: 'turnout' }],
                ['Published Results', { page: 'results' }],
                ['Verify Ballot Receipt', { page: 'verify-receipt' }],
                ['Contact & Help Desk', { page: 'contact' }],
              ].map(([label, target]) => (
                <li key={label as string}>
                  <button
                    type="button"
                    onClick={() => onNavigate(target as AppRoute)}
                    className="hover:text-[#242424] hover:underline cursor-pointer"
                  >
                    {label as string}
                  </button>
                </li>
              ))}
            </ul>
          </div>

          <div>
            <h3 className="text-sm font-semibold text-[#242424] mb-3">User Portals</h3>
            <ul className="space-y-2 text-sm text-[#5C5C58]">
              <li>
                <button
                  type="button"
                  onClick={() => onNavigate({ page: 'login-student' })}
                  className="hover:text-[#242424] hover:underline cursor-pointer"
                >
                  Student / Voter Login
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => onNavigate({ page: 'login-candidate' })}
                  className="hover:text-[#242424] hover:underline cursor-pointer"
                >
                  Candidate Registration Login
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => onNavigate({ page: 'login-admin' })}
                  className="hover:text-[#242424] hover:underline cursor-pointer"
                >
                  Election Officer Login
                </button>
              </li>
            </ul>
          </div>
        </div>

        <div className="border-t border-[#E5E5E2] py-5 px-4 sm:px-6 lg:px-8 max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-[#5C5C58]">
          <span>© {new Date().getFullYear()} NUESA Independent Electoral Committee · DEPT-VOTE</span>
          <span>NDPA Privacy Notice · Voter Identity Separated from Ballot Storage</span>
        </div>
      </footer>
    </div>
  );
}
