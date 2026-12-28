import { Component, type ErrorInfo, type ReactNode, useCallback, useEffect, useState } from 'react';
import { PreloaderScreen } from './components/PreloaderScreen.tsx';
import { PublicLayout, type AppRoute } from './components/PublicLayout.tsx';
import { ThemeProvider } from './lib/theme.tsx';
import { apiFetch, setSessionToken } from './lib/api.ts';
import { AdminPortal } from './pages/AdminPortal.tsx';
import { AdminStudentRegisterImportPage } from './pages/AdminStudentRegisterImportPage.tsx';
import { CandidatePortal } from './pages/CandidatePortal.tsx';
import { CandidateDetailPage, CandidatesDirectoryPage } from './pages/CandidatesDirectory.tsx';
import { AdminLoginPage, StudentOrCandidateLoginPage } from './pages/LoginPages.tsx';
import { AnnouncementsPage } from './pages/AnnouncementsPage.tsx';
import { NotificationsPage } from './pages/NotificationsPage.tsx';
import {
  AboutPage,
  ContactPage,
  DepartmentsPage,
  ElectionInfoPage,
  FacultyPage,
  GuidelinesPage,
  HomePage,
  type PublicOverviewData,
} from './pages/PublicHomeAndInfo.tsx';
import { PublicResultsPage } from './pages/PublicResultsPage.tsx';
import { PublicTurnoutPage } from './pages/PublicTurnoutPage.tsx';
import { StudentPortal } from './pages/StudentPortal.tsx';
import { VotingPortalPage } from './pages/VotingPortalPage.tsx';
import type { AuthSessionUser, PublicCandidateProfile } from './shared/types.ts';

class AppErrorBoundary extends Component<
  { children: ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error) {
    return {
      hasError: true,
      message: error?.message || 'An unexpected rendering error occurred.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[DEPT-VOTE UI ErrorBoundary]', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center p-6 bg-white text-[#242424]">
          <div className="max-w-md border border-[#E5E5E2] rounded-xl p-6 text-center space-y-3">
            <h1 className="text-lg font-bold">Something went wrong</h1>
            <p className="text-sm text-[#5C5C58]">{this.state.message}</p>
            <div className="flex items-center justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => window.location.assign('/')}
                className="px-4 py-2 text-xs font-semibold text-white bg-[#E7742B] rounded-md cursor-pointer"
              >
                Return Home
              </button>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="px-4 py-2 text-xs font-medium border border-[#E5E5E2] rounded-md cursor-pointer"
              >
                Reload Page
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

function parseAppRoute(): {
  route: AppRoute;
  adminInitialSection?: 'overview' | 'candidates' | 'verification';
} {
  const pathClean = window.location.pathname.replace(/^\/+|\/+$/g, '');
  const hasExplicitHash = window.location.hash.startsWith('#');
  const hashClean = window.location.hash.replace(/^#\/?/, '').replace(/\/+$/, '');
  const raw = hasExplicitHash ? hashClean : pathClean;
  if (!raw || raw === 'home') return { route: { page: 'home' } };
  if (raw === 'candidate-portal') return { route: { page: 'portal-candidate' } };
  if (raw === 'student-portal') return { route: { page: 'portal-student' } };
  if (raw === 'student-portal/verification') return { route: { page: 'student-verification' } };
  if (raw === 'voting' || raw === 'vote' || raw === 'vote/authenticate') {
    return { route: { page: 'voting' } };
  }
  if (raw === 'admin') {
    return { route: { page: 'portal-admin' } };
  }
  if (raw === 'admin/candidates') {
    return { route: { page: 'portal-admin' }, adminInitialSection: 'candidates' };
  }
  if (raw === 'admin/student-verification' || raw === 'admin/verification') {
    return { route: { page: 'portal-admin' }, adminInitialSection: 'verification' };
  }
  if (raw === 'admin/student-register/import') {
    return { route: { page: 'admin-student-register-import' } };
  }
  if (raw.startsWith('candidates/')) {
    const id = decodeURIComponent(raw.slice('candidates/'.length));
    if (id) return { route: { page: 'candidate-detail', candidateId: id } };
  }
  const simplePages: AppRoute['page'][] = [
    'about',
    'election-info',
    'faculty',
    'departments',
    'candidates',
    'guidelines',
    'announcements',
    'notifications',
    'register',
    'contact',
    'results',
    'turnout',
    'login-student',
    'login-candidate',
    'login-admin',
    'portal-student',
    'voting',
    'vote',
    'student-verification',
    'vote-authenticate',
    'portal-candidate',
    'portal-admin',
  ];
  if (simplePages.includes(raw as AppRoute['page'])) {
    return { route: { page: raw } as AppRoute };
  }
  return { route: { page: 'home' } };
}

function toHash(route: AppRoute): string {
  if (route.page === 'home') return '#/';
  if (route.page === 'student-verification') return '#/student-portal/verification';
  if (route.page === 'admin-student-register-import') return '#/admin/student-register/import';
  if (route.page === 'voting' || route.page === 'vote' || route.page === 'vote-authenticate') {
    return '#/voting';
  }
  if (route.page === 'candidate-detail') {
    return `#/candidates/${encodeURIComponent(route.candidateId)}`;
  }
  return `#/${route.page}`;
}

export default function App() {
  return (
    <ThemeProvider>
      <AppErrorBoundary>
        <AppInner />
      </AppErrorBoundary>
    </ThemeProvider>
  );
}

function AppInner() {
  const [initialParsed] = useState(() => parseAppRoute());
  const [route, setRoute] = useState<AppRoute>(initialParsed.route);
  const [adminInitialSection, setAdminInitialSection] = useState<
    'overview' | 'candidates' | 'verification'
  >(initialParsed.adminInitialSection ?? 'overview');
  const [sessionUser, setSessionUser] = useState<AuthSessionUser | null>(null);
  const [sessionChecked, setSessionChecked] = useState(false);
  const [overview, setOverview] = useState<PublicOverviewData | null>(null);
  const [featuredCandidates, setFeaturedCandidates] = useState<PublicCandidateProfile[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [preloaderDone, setPreloaderDone] = useState(false);

  const handlePreloaderFinished = useCallback(() => {
    setPreloaderDone(true);
  }, []);

  const navigate = useCallback((next: AppRoute) => {
    setRoute(next);
    window.history.pushState(null, '', toHash(next));
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, []);

  useEffect(() => {
    const onRouteChange = () => {
      const parsed = parseAppRoute();
      setRoute(parsed.route);
      if (parsed.adminInitialSection) setAdminInitialSection(parsed.adminInitialSection);
    };
    window.addEventListener('hashchange', onRouteChange);
    window.addEventListener('popstate', onRouteChange);
    return () => {
      window.removeEventListener('hashchange', onRouteChange);
      window.removeEventListener('popstate', onRouteChange);
    };
  }, []);

  const loadPublicData = useCallback(async () => {
    try {
      const [ov, cands] = await Promise.all([
        apiFetch<PublicOverviewData>('/api/public/overview'),
        apiFetch<{ candidates: PublicCandidateProfile[] }>('/api/public/candidates'),
      ]);
      setOverview(ov);
      setFeaturedCandidates(cands.candidates);
      setLoadError(null);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to reach DEPT-VOTE server.');
    }
  }, []);

  useEffect(() => {
    loadPublicData();
  }, [loadPublicData]);

  useEffect(() => {
    if (
      route.page === 'candidates' ||
      route.page === 'home' ||
      route.page === 'candidate-detail' ||
      route.page === 'election-info'
    ) {
      void loadPublicData();
    }
    if (route.page === 'home' || route.page === 'election-info') {
      const timer = window.setInterval(() => {
        if (!document.hidden) void loadPublicData();
      }, 15_000);
      return () => window.clearInterval(timer);
    }
    return undefined;
  }, [route.page, loadPublicData]);

  // Restore existing HttpOnly cookie session on page reload so users stay signed in
  useEffect(() => {
    let active = true;
    apiFetch<{ user: AuthSessionUser }>('/api/auth/me')
      .then((res) => {
        if (active && res?.user) {
          setSessionUser(res.user);
        }
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) setSessionChecked(true);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleLogout = () => {
    void apiFetch('/api/auth/logout', { method: 'POST' }).catch(() => undefined);
    setSessionToken(null);
    setSessionUser(null);
    navigate({ page: 'home' });
  };

  const appReady = Boolean(overview && sessionChecked);

  if (loadError && !overview) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6 bg-white text-[#242424]">
        <div className="max-w-md border border-[#E5E5E2] rounded-lg p-6 text-center space-y-3">
          <h1 className="text-lg font-bold">DEPT-VOTE Service Unavailable</h1>
          <p className="text-sm text-[#5C5C58]">{loadError}</p>
          <button
            type="button"
            onClick={loadPublicData}
            className="px-4 py-2 text-xs font-semibold text-white bg-[#E7742B] rounded-md cursor-pointer"
          >
            Retry Connection
          </button>
        </div>
      </div>
    );
  }

  const renderActiveView = (): ReactNode => {
    if (!overview || !sessionChecked) return null;

    // Authenticated full-screen portals
    if (route.page === 'portal-student') {
    if (!sessionUser || sessionUser.kind !== 'student') {
      return (
        <PublicLayout
          route={{ page: 'login-student' }}
          onNavigate={navigate}
          sessionUser={sessionUser}
          onLogout={handleLogout}
        >
          <StudentOrCandidateLoginPage
            mode="student"
            onNavigate={navigate}
            onSuccess={(u) => {
              setSessionUser(u);
              navigate({ page: 'portal-student' });
            }}
          />
        </PublicLayout>
      );
    }
    return <StudentPortal user={sessionUser} onLogout={handleLogout} onNavigate={navigate} />;
  }

  if (route.page === 'voting' || route.page === 'vote' || route.page === 'vote-authenticate') {
    if (!sessionUser || sessionUser.kind !== 'student') {
      return (
        <PublicLayout
          route={{ page: 'login-student' }}
          onNavigate={navigate}
          sessionUser={sessionUser}
          onLogout={handleLogout}
        >
          <StudentOrCandidateLoginPage
            mode="student"
            onNavigate={navigate}
            onSuccess={(u) => {
              setSessionUser(u);
              navigate({ page: 'voting' });
            }}
          />
        </PublicLayout>
      );
    }
    return <VotingPortalPage user={sessionUser} onLogout={handleLogout} onNavigate={navigate} />;
  }

  if (route.page === 'student-verification') {
    if (!sessionUser || sessionUser.kind !== 'student') {
      return (
        <PublicLayout
          route={{ page: 'login-student' }}
          onNavigate={navigate}
          sessionUser={sessionUser}
          onLogout={handleLogout}
        >
          <StudentOrCandidateLoginPage
            mode="student"
            onNavigate={navigate}
            onSuccess={(u) => {
              setSessionUser(u);
              navigate({ page: 'portal-student' });
            }}
          />
        </PublicLayout>
      );
    }
    return <StudentPortal user={sessionUser} onLogout={handleLogout} onNavigate={navigate} />;
  }

  if (route.page === 'portal-candidate') {
    if (!sessionUser || sessionUser.kind !== 'candidate') {
      return (
        <PublicLayout
          route={{ page: 'login-candidate' }}
          onNavigate={navigate}
          sessionUser={sessionUser}
          onLogout={handleLogout}
        >
          <StudentOrCandidateLoginPage
            mode="candidate"
            onNavigate={navigate}
            onSuccess={(u) => {
              setSessionUser(u);
              navigate({ page: 'portal-candidate' });
            }}
          />
        </PublicLayout>
      );
    }
    const activeForCandidate = overview.activeElection ?? overview.elections[0];
    if (!activeForCandidate) {
      return (
        <PublicLayout
          route={{ page: 'home' }}
          onNavigate={navigate}
          sessionUser={sessionUser}
          onLogout={handleLogout}
        >
          <div className="max-w-xl mx-auto px-4 py-16 text-center space-y-3">
            <h1 className="text-xl font-bold text-[#242424]">No Active Election Configured</h1>
            <p className="text-sm text-[#5C5C58]">
              There is currently no active election window open for candidate nominations.
            </p>
          </div>
        </PublicLayout>
      );
    }
    return (
      <CandidatePortal
        user={sessionUser}
        activeElection={activeForCandidate}
        positions={overview.positions}
        announcements={overview.announcements}
        onLogout={handleLogout}
        onNavigate={navigate}
      />
    );
  }

  if (route.page === 'portal-admin') {
    if (!sessionUser || sessionUser.kind !== 'admin') {
      return (
        <PublicLayout
          route={{ page: 'login-admin' }}
          onNavigate={navigate}
          sessionUser={sessionUser}
          onLogout={handleLogout}
        >
          <AdminLoginPage
            onNavigate={navigate}
            onSuccess={(u) => {
              setSessionUser(u);
              navigate({ page: 'portal-admin' });
            }}
          />
        </PublicLayout>
      );
    }
    return (
      <AdminPortal
        user={sessionUser}
        initialSection={adminInitialSection}
        onLogout={handleLogout}
        onNavigate={navigate}
        onDataChanged={loadPublicData}
      />
    );
  }

  if (route.page === 'admin-student-register-import') {
    if (!sessionUser || sessionUser.kind !== 'admin') {
      return (
        <PublicLayout
          route={{ page: 'login-admin' }}
          onNavigate={navigate}
          sessionUser={sessionUser}
          onLogout={handleLogout}
        >
          <AdminLoginPage
            onNavigate={navigate}
            onSuccess={(u) => {
              setSessionUser(u);
              navigate({ page: 'admin-student-register-import' });
            }}
          />
        </PublicLayout>
      );
    }
    return (
      <AdminStudentRegisterImportPage
        user={sessionUser}
        onLogout={handleLogout}
        onNavigate={navigate}
        onDataChanged={loadPublicData}
      />
    );
  }

  const activeElection = overview.activeElection ?? overview.elections[0];

  // If already signed in, prevent rendering login screens again and open their active portal
  if (
    sessionUser &&
    (route.page === 'login-student' ||
      route.page === 'login-candidate' ||
      route.page === 'login-admin')
  ) {
    if (sessionUser.kind === 'student') {
      return <StudentPortal user={sessionUser} onLogout={handleLogout} onNavigate={navigate} />;
    }
    if (sessionUser.kind === 'candidate') {
      return (
        <CandidatePortal
          user={sessionUser}
          activeElection={activeElection}
          positions={overview.positions}
          announcements={overview.announcements}
          onLogout={handleLogout}
          onNavigate={navigate}
        />
      );
    }
    return (
      <AdminPortal
        user={sessionUser}
        initialSection={adminInitialSection}
        onLogout={handleLogout}
        onNavigate={navigate}
        onDataChanged={loadPublicData}
      />
    );
  }

  // Public website (all unauthenticated / public views)
  return (
    <PublicLayout
      route={route}
      onNavigate={navigate}
      sessionUser={sessionUser}
      onLogout={handleLogout}
    >
      {route.page === 'home' && (
        <HomePage
          overview={overview}
          featuredCandidates={featuredCandidates}
          sessionUser={sessionUser}
          onNavigate={navigate}
        />
      )}
      {route.page === 'about' && <AboutPage onNavigate={navigate} />}
      {route.page === 'election-info' && (
        <ElectionInfoPage
          overview={overview}
          sessionUser={sessionUser}
          onNavigate={navigate}
        />
      )}
      {route.page === 'faculty' && <FacultyPage overview={overview} onNavigate={navigate} />}
      {route.page === 'departments' && <DepartmentsPage overview={overview} />}
      {route.page === 'candidates' &&
        (activeElection ? (
          <CandidatesDirectoryPage
            positions={overview.positions}
            departments={overview.departments}
            electionId={activeElection.id}
            electionTitle={activeElection.title}
            onNavigate={navigate}
          />
        ) : (
          <div className="max-w-xl mx-auto px-4 py-16 text-center space-y-3">
            <h1 className="text-2xl font-bold text-nuesa-charcoal">Candidates Directory</h1>
            <p className="text-sm text-nuesa-muted">
              No active election is configured yet. Check back once the Electoral Committee opens
              the next session.
            </p>
          </div>
        ))}
      {route.page === 'candidate-detail' && (
        <CandidateDetailPage candidateId={route.candidateId} onNavigate={navigate} />
      )}
      {route.page === 'guidelines' && <GuidelinesPage overview={overview} />}
      {route.page === 'announcements' && (
        <AnnouncementsPage onNavigate={navigate} initialAnnouncements={overview.announcements} />
      )}
      {route.page === 'notifications' && (
        <NotificationsPage user={sessionUser} onNavigate={navigate} />
      )}
      {route.page === 'contact' && <ContactPage />}
      {route.page === 'results' && <PublicResultsPage elections={overview.elections} />}
      {route.page === 'turnout' && (
        <PublicTurnoutPage
          elections={overview.elections}
          sessionUser={sessionUser}
          onNavigate={navigate}
        />
      )}
      {(route.page === 'login-student' || route.page === 'register') && (
        <StudentOrCandidateLoginPage
          mode="student"
          onNavigate={navigate}
          onSuccess={(u) => {
            setSessionUser(u);
            navigate({ page: 'portal-student' });
          }}
        />
      )}
      {route.page === 'login-candidate' && (
        <StudentOrCandidateLoginPage
          mode="candidate"
          onNavigate={navigate}
          onSuccess={(u) => {
            setSessionUser(u);
            navigate({ page: 'portal-candidate' });
          }}
        />
      )}
      {route.page === 'login-admin' && (
        <AdminLoginPage
          onNavigate={navigate}
          onSuccess={(u) => {
            setSessionUser(u);
            navigate({ page: 'portal-admin' });
          }}
        />
      )}
    </PublicLayout>
  );
  };

  return (
    <>
      {renderActiveView()}
      {!preloaderDone && (
        <PreloaderScreen
          isReady={appReady}
          onFinished={handlePreloaderFinished}
        />
      )}
    </>
  );
}
