import { useCallback, useEffect, useState } from 'react';
import { PublicLayout, type AppRoute } from './components/PublicLayout.tsx';
import { apiFetch, setSessionToken } from './lib/api.ts';
import { AdminPortal } from './pages/AdminPortal.tsx';
import { CandidatePortal } from './pages/CandidatePortal.tsx';
import { CandidateDetailPage, CandidatesDirectoryPage } from './pages/CandidatesDirectory.tsx';
import { AdminLoginPage, StudentOrCandidateLoginPage } from './pages/LoginPages.tsx';
import {
  AboutPage,
  AnnouncementsPage,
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
import { ReceiptVerifierPage } from './pages/ReceiptVerifierPage.tsx';
import { StudentPortal } from './pages/StudentPortal.tsx';
import type { AuthSessionUser, PublicCandidateProfile } from './shared/types.ts';

function parseAppRoute(): {
  route: AppRoute;
  adminInitialSection?: 'overview' | 'candidates' | 'verification';
} {
  const pathClean = window.location.pathname.replace(/^\/+|\/+$/g, '');
  const hashClean = window.location.hash.replace(/^#\/?/, '').replace(/\/+$/, '');
  const raw = hashClean || pathClean;
  if (!raw || raw === 'home') return { route: { page: 'home' } };
  if (raw === 'candidate-portal') return { route: { page: 'portal-candidate' } };
  if (raw === 'student-portal') return { route: { page: 'portal-student' } };
  if (raw === 'student-portal/verification') return { route: { page: 'student-verification' } };
  if (raw === 'vote/authenticate') return { route: { page: 'vote-authenticate' } };
  if (raw === 'admin') {
    return { route: { page: 'portal-admin' } };
  }
  if (raw === 'admin/candidates') {
    return { route: { page: 'portal-admin' }, adminInitialSection: 'candidates' };
  }
  if (raw === 'admin/student-verification' || raw === 'admin/verification') {
    return { route: { page: 'portal-admin' }, adminInitialSection: 'verification' };
  }
  if (raw.startsWith('candidates/')) {
    const id = decodeURIComponent(raw.slice('candidates/'.length));
    if (id) return { route: { page: 'candidate-detail', candidateId: id } };
  }
  if (raw === 'verify-receipt') {
    return { route: { page: 'verify-receipt' } };
  }
  if (raw.startsWith('verify-receipt/')) {
    const initialCode = decodeURIComponent(raw.slice('verify-receipt/'.length));
    return { route: { page: 'verify-receipt', initialCode: initialCode || undefined } };
  }
  const simplePages: AppRoute['page'][] = [
    'about',
    'election-info',
    'faculty',
    'departments',
    'candidates',
    'guidelines',
    'announcements',
    'contact',
    'results',
    'turnout',
    'verify-receipt',
    'login-student',
    'login-candidate',
    'login-admin',
    'portal-student',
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
  if (route.page === 'vote-authenticate') return '#/vote/authenticate';
  if (route.page === 'candidate-detail') {
    return `#/candidates/${encodeURIComponent(route.candidateId)}`;
  }
  if (route.page === 'verify-receipt') {
    return route.initialCode
      ? `#/verify-receipt/${encodeURIComponent(route.initialCode)}`
      : '#/verify-receipt';
  }
  return `#/${route.page}`;
}

export default function App() {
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

  if (!overview || !sessionChecked) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-white text-sm text-[#5C5C58]">
        Loading DEPT-VOTE…
      </div>
    );
  }

  // Authenticated full-screen portals
  if (route.page === 'portal-student') {
    if (!sessionUser || sessionUser.kind !== 'student') {
      return (
        <PublicLayout route={{ page: 'login-student' }} onNavigate={navigate} sessionUser={sessionUser}>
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

  if (route.page === 'student-verification' || route.page === 'vote-authenticate') {
    if (!sessionUser || sessionUser.kind !== 'student') {
      return (
        <PublicLayout route={{ page: 'login-student' }} onNavigate={navigate} sessionUser={sessionUser}>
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
        <PublicLayout route={{ page: 'login-candidate' }} onNavigate={navigate} sessionUser={sessionUser}>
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
    return (
      <CandidatePortal
        user={sessionUser}
        activeElection={overview.activeElection ?? overview.elections[0]}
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
        <PublicLayout route={{ page: 'login-admin' }} onNavigate={navigate} sessionUser={sessionUser}>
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

  // Public website (all 14 unauthenticated views)
  const activeElection = overview.activeElection ?? overview.elections[0];
  return (
    <PublicLayout route={route} onNavigate={navigate} sessionUser={sessionUser}>
      {route.page === 'home' && (
        <HomePage
          overview={overview}
          featuredCandidates={featuredCandidates}
          onNavigate={navigate}
        />
      )}
      {route.page === 'about' && <AboutPage onNavigate={navigate} />}
      {route.page === 'election-info' && (
        <ElectionInfoPage overview={overview} onNavigate={navigate} />
      )}
      {route.page === 'faculty' && <FacultyPage overview={overview} onNavigate={navigate} />}
      {route.page === 'departments' && <DepartmentsPage overview={overview} />}
      {route.page === 'candidates' && activeElection && (
        <CandidatesDirectoryPage
          positions={overview.positions}
          departments={overview.departments}
          electionId={activeElection.id}
          electionTitle={activeElection.title}
          onNavigate={navigate}
        />
      )}
      {route.page === 'candidate-detail' && (
        <CandidateDetailPage candidateId={route.candidateId} onNavigate={navigate} />
      )}
      {route.page === 'guidelines' && <GuidelinesPage overview={overview} />}
      {route.page === 'announcements' && <AnnouncementsPage overview={overview} />}
      {route.page === 'contact' && <ContactPage />}
      {route.page === 'results' && <PublicResultsPage elections={overview.elections} />}
      {route.page === 'turnout' && (
        <PublicTurnoutPage elections={overview.elections} onNavigate={navigate} />
      )}
      {route.page === 'verify-receipt' && (
        <ReceiptVerifierPage
          elections={overview.elections}
          initialCode={route.initialCode}
        />
      )}
      {route.page === 'login-student' && (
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
}
