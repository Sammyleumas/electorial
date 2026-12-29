import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Bell,
  Check,
  CheckCircle2,
  Clock,
  FileText,
  History,
  LayoutDashboard,
  LogOut,
  Menu,
  Plus,
  Save,
  Settings,
  Upload,
  User,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CandidatePortrait, NuesaLogo, StatusText } from '../components/Brand.tsx';
import { ThemeToggle } from '../components/ThemeToggle.tsx';
import type { AppRoute } from '../components/PublicLayout.tsx';
import { apiFetch, formatDateTime } from '../lib/api.ts';
import {
  ELECTION_STATUS_LABELS,
  type Announcement,
  type AuthSessionUser,
  type CandidateApplication,
  type CandidateApplicationStatus,
  type CandidateEligibilityCheck,
  type Election,
  type ManifestoSections,
  type NotificationItem,
  type PhotoPosition,
  type Position,
} from '../shared/types.ts';

type PortalTab =
  | 'overview'
  | 'apply'
  | 'applications'
  | 'detail'
  | 'profile'
  | 'notifications'
  | 'settings';

const WIZARD_STEPS = [
  { num: 1, short: 'Position & Contact', title: 'Position & Contact' },
  { num: 2, short: 'Photo', title: 'Passport Photograph' },
  { num: 3, short: 'Manifesto', title: 'Profile & Manifesto' },
  { num: 4, short: 'Submit', title: 'Review & Submit' },
];

const EMPTY_SECTIONS: ManifestoSections = {
  vision: '',
  mission: '',
  mainObjectives: '',
  proposedInitiatives: '',
  welfare: '',
  academics: '',
  departmentalDevelopment: '',
  accountability: '',
  implementationStrategy: '',
};

function statusTone(status: CandidateApplicationStatus): 'success' | 'accent' | 'warning' | 'danger' | 'neutral' {
  switch (status) {
    case 'approved':
      return 'success';
    case 'submitted':
    case 'pending_review':
      return 'warning';
    case 'rejected':
    case 'disqualified':
      return 'danger';
    default:
      return 'neutral';
  }
}

function formatStatus(status: CandidateApplicationStatus): string {
  return status.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

export function CandidatePortal({
  user,
  activeElection,
  positions,
  announcements = [],
  onLogout,
  onNavigate,
}: {
  user: AuthSessionUser;
  activeElection: Election;
  positions: Position[];
  announcements?: Announcement[];
  onLogout: () => void;
  onNavigate: (next: AppRoute) => void;
}) {
  const [tab, setTab] = useState<PortalTab>('overview');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [applications, setApplications] = useState<CandidateApplication[]>([]);
  const [selectedApp, setSelectedApp] = useState<CandidateApplication | null>(null);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  // Candidates can register & submit applications whenever student registration or voting is open.
  const applicationsOpen =
    activeElection.registrationStatus === 'open' ||
    activeElection.status === 'voting_open' ||
    activeElection.status === 'candidate_registration_open' ||
    activeElection.status === 'accreditation_open' ||
    !activeElection.candidateListLocked;

  // Withdraw modal
  const [withdrawTarget, setWithdrawTarget] = useState<CandidateApplication | null>(null);
  const [withdrawReason, setWithdrawReason] = useState('');

  // Wizard state (7 steps)
  const [step, setStep] = useState(1);
  const [editingAppId, setEditingAppId] = useState<string | undefined>(undefined);
  const [isRevisionMode, setIsRevisionMode] = useState(false);
  const [revisionBanner, setRevisionBanner] = useState<string | null>(null);
  const [revisionSummary, setRevisionSummary] = useState('');
  const [matricInput, setMatricInput] = useState(user.matricNumber ?? '');
  const [eligibility, setEligibility] = useState<CandidateEligibilityCheck | null>(null);
  const [verifying, setVerifying] = useState(false);

  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState(user.email);
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [photoPosition, setPhotoPosition] = useState<PhotoPosition>({ x: 50, y: 30, zoom: 1 });
  const [uploadingPhoto, setUploadingPhoto] = useState(false);

  const [positionId, setPositionId] = useState(positions[0]?.id ?? '');
  const [biography, setBiography] = useState('');
  const [educationalBackground, setEducationalBackground] = useState(
    `B.Eng. ${user.departmentName ?? 'Engineering'} (${user.academicLevel ?? ''} Level)`
  );
  const [leadershipExperience, setLeadershipExperience] = useState('');
  const [previousResponsibilities, setPreviousResponsibilities] = useState('');
  const [achievements, setAchievements] = useState<string[]>(['']);

  const [manifestoSummary, setManifestoSummary] = useState('');
  const [manifestoFull, setManifestoFull] = useState('');
  const [manifestoSections, setManifestoSections] = useState<ManifestoSections>({ ...EMPTY_SECTIONS });
  const [plans, setPlans] = useState<string[]>(['']);

  const [declAccepted, setDeclAccepted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [lastAutosavedAt, setLastAutosavedAt] = useState<string | null>(null);
  const [submittedConfirmation, setSubmittedConfirmation] = useState<CandidateApplication | null>(null);
  const autosaveDirtyRef = useRef(false);

  const loadPortalData = useCallback(async () => {
    setLoading(true);
    try {
      const [appsRes, notifRes] = await Promise.all([
        apiFetch<{ applications: CandidateApplication[] }>('/api/candidate/applications'),
        apiFetch<{ notifications: NotificationItem[] }>('/api/notifications').catch(() => ({
          notifications: [],
        })),
      ]);
      setApplications(appsRes.applications);
      setNotifications(notifRes.notifications);
      setSelectedApp((prev) =>
        prev ? appsRes.applications.find((a) => a.id === prev.id) ?? prev : null
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load candidate portal data.');
    } finally {
      setLoading(false);
    }
  }, []);

  const verifyEligibility = useCallback(
    async (matricOverride?: string, posOverride?: string) => {
      setVerifying(true);
      setError(null);
      try {
        const res = await apiFetch<CandidateEligibilityCheck>('/api/candidate/eligibility', {
          method: 'POST',
          body: {
            electionId: activeElection.id,
            matricNumber: (matricOverride ?? matricInput).trim() || undefined,
            positionId: posOverride || undefined,
          },
        });
        setEligibility(res);
        if (res.student?.verifiedPhone && !phone) {
          setPhone(res.student.verifiedPhone);
        }
        if (res.student?.verifiedEmail && !email) {
          setEmail(res.student.verifiedEmail);
        }
        if (!posOverride && res.availablePositionIds.length > 0 && !res.availablePositionIds.includes(positionId)) {
          setPositionId(res.availablePositionIds[0]);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Eligibility verification failed.');
      } finally {
        setVerifying(false);
      }
    },
    [activeElection.id, matricInput, phone, email, positionId]
  );

  useEffect(() => {
    loadPortalData();
  }, [loadPortalData]);

  useEffect(() => {
    if (tab === 'apply' && !eligibility) {
      verifyEligibility(user.matricNumber);
    }
  }, [tab, eligibility, user.matricNumber, verifyEligibility]);

  const counts = useMemo(() => {
    return {
      total: applications.length,
      pending: applications.filter((a) => a.status === 'submitted' || a.status === 'pending_review').length,
      approved: applications.filter((a) => a.status === 'approved').length,
      rejected: applications.filter((a) => a.status === 'rejected' || a.status === 'disqualified').length,
      drafts: applications.filter((a) => a.status === 'draft').length,
      corrections: applications.filter((a) => Boolean(a.correctionRequested)).length,
    };
  }, [applications]);

  const resetWizardForNew = () => {
    setEditingAppId(undefined);
    setIsRevisionMode(false);
    setRevisionBanner(null);
    setRevisionSummary('');
    setStep(1);
    setMatricInput(user.matricNumber ?? '');
    setPhone(eligibility?.student?.verifiedPhone ?? '');
    setEmail(user.email);
    setPhotoUrl(null);
    setPhotoPosition({ x: 50, y: 30, zoom: 1 });
    setPositionId(positions[0]?.id ?? '');
    setBiography('');
    setEducationalBackground(`B.Eng. ${user.departmentName ?? 'Engineering'} (${user.academicLevel ?? ''} Level)`);
    setLeadershipExperience('');
    setPreviousResponsibilities('');
    setAchievements(['']);
    setManifestoSummary('');
    setManifestoFull('');
    setManifestoSections({ ...EMPTY_SECTIONS });
    setPlans(['']);
    setDeclAccepted(false);
    setSubmittedConfirmation(null);
    setLastAutosavedAt(null);
    setError(null);
    setSuccess(null);
    autosaveDirtyRef.current = false;
    setTab('apply');
  };

  const loadApplicationIntoWizard = (app: CandidateApplication) => {
    setEditingAppId(app.id);
    const revMode = Boolean(app.correctionRequested) && app.status !== 'draft';
    setIsRevisionMode(revMode);
    setRevisionBanner(revMode ? app.correctionFeedback ?? 'Committee requested corrections.' : null);
    setRevisionSummary('');
    setMatricInput(app.matricNumber);
    setPhone(app.phone);
    setEmail(app.email);
    setPhotoUrl(app.photoUrl);
    setPhotoPosition(app.photoPosition ?? { x: 50, y: 30, zoom: 1 });
    setPositionId(app.positionId);
    setBiography(app.biography);
    setEducationalBackground(app.educationalBackground ?? '');
    setLeadershipExperience(app.leadershipExperience);
    setPreviousResponsibilities(app.previousResponsibilities ?? '');
    setAchievements(app.achievements && app.achievements.length > 0 ? [...app.achievements] : ['']);
    setManifestoSummary(app.manifestoSummary);
    setManifestoFull(app.manifestoFull);
    setManifestoSections({ ...EMPTY_SECTIONS, ...(app.manifestoSections ?? {}) });
    setPlans(app.proposedPlans.length > 0 ? [...app.proposedPlans] : ['']);
    setDeclAccepted(false);
    setSubmittedConfirmation(null);
    setError(null);
    setSuccess(null);
    setStep(revMode ? 3 : 1);
    autosaveDirtyRef.current = false;
    setTab('apply');
  };

  const buildPayload = (submitNow: boolean) => ({
    applicationId: editingAppId,
    electionId: activeElection.id,
    positionId,
    matricNumber: (matricInput || user.matricNumber || '').replace(/\s+/g, '').toUpperCase(),
    phone,
    email,
    photoUrl,
    photoPosition,
    biography,
    educationalBackground,
    previousResponsibilities,
    achievements: achievements.map((a) => a.trim()).filter(Boolean),
    campaignStatement: '',
    manifestoSummary,
    manifestoFull,
    manifestoSections,
    proposedPlans: plans.map((p) => p.trim()).filter(Boolean),
    leadershipExperience,
    declarationAccepted: declAccepted,
    revisionSummary,
    submitNow,
  });

  // Mark dirty when editing draft fields
  const markDirty = () => {
    autosaveDirtyRef.current = true;
  };

  // Gentle debounced autosave for drafts only (never auto-submits!)
  useEffect(() => {
    if (
      tab !== 'apply' ||
      isRevisionMode ||
      submittedConfirmation ||
      !positionId ||
      !eligibility?.registrationOpen ||
      !autosaveDirtyRef.current
    ) {
      return;
    }
    const timer = window.setTimeout(async () => {
      if (!autosaveDirtyRef.current || saving) return;
      try {
        const res = await apiFetch<{ application: CandidateApplication }>('/api/candidate/applications', {
          method: 'POST',
          body: buildPayload(false),
        });
        setEditingAppId(res.application.id);
        setLastAutosavedAt(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
        autosaveDirtyRef.current = false;
      } catch {
        // Silent autosave failure; explicit Save Draft surfaces errors
      }
    }, 4500);
    return () => window.clearTimeout(timer);
  }, [
    tab,
    isRevisionMode,
    submittedConfirmation,
    positionId,
    eligibility?.registrationOpen,
    saving,
    editingAppId,
    matricInput,
    phone,
    email,
    photoUrl,
    photoPosition,
    biography,
    educationalBackground,
    previousResponsibilities,
    achievements,
    manifestoSummary,
    manifestoFull,
    manifestoSections,
    plans,
    leadershipExperience,
    declAccepted,
    revisionSummary,
  ]);

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const inputEl = e.target;
    const file = inputEl.files?.[0];
    inputEl.value = '';
    if (!file) return;
    setError(null);
    setSuccess(null);

    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setError('Invalid file type. Only JPG, JPEG, PNG, or WebP passport photographs are allowed.');
      return;
    }
    const maxKb = Math.max(activeElection.settings.maxCandidatePhotoKb ?? 10240, 10240);
    if (file.size > maxKb * 1024) {
      setError(`Photograph exceeds maximum allowed size of ${(maxKb / 1024).toFixed(1)} MB.`);
      return;
    }

    const uploadViaDataUri = () =>
      new Promise<{ photoUrl: string; storageMode: string }>((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error('Unable to read the selected photograph file.'));
        reader.onload = async () => {
          if (typeof reader.result !== 'string') {
            reject(new Error('Unable to read the selected photograph file.'));
            return;
          }
          try {
            const uploaded = await apiFetch<{ photoUrl: string; storageMode: string }>(
              '/api/candidate/photo-upload',
              {
                method: 'POST',
                body: { dataUri: reader.result, fileName: file.name },
              }
            );
            resolve(uploaded);
          } catch (err) {
            reject(err);
          }
        };
        reader.readAsDataURL(file);
      });

    setUploadingPhoto(true);
    try {
      let uploaded: { photoUrl: string; storageMode: string };
      const target = await apiFetch<
        | { mode: 'signed_upload'; signedUrl: string; storagePath: string }
        | { mode: 'direct_data_uri' }
      >('/api/candidate/photo-upload-url', {
        method: 'POST',
        body: {
          fileName: file.name,
          mimeType: file.type,
          sizeBytes: file.size,
        },
      });

      if (target.mode === 'signed_upload') {
        try {
          const putRes = await fetch(target.signedUrl, {
            method: 'PUT',
            headers: {
              'Content-Type': file.type,
              'x-upsert': 'false',
            },
            body: file,
          });
          if (!putRes.ok) {
            const errBody = await putRes.text().catch(() => '');
            throw new Error(
              errBody
                ? `Storage rejected upload (${putRes.status}): ${errBody.slice(0, 160)}`
                : `Storage rejected upload (HTTP ${putRes.status}).`
            );
          }
          uploaded = await apiFetch<{ photoUrl: string; storageMode: string }>(
            '/api/candidate/photo-upload/confirm',
            {
              method: 'POST',
              body: { storagePath: target.storagePath },
            }
          );
        } catch (signedErr) {
          // If direct PUT fails (e.g. restrictive network) and file fits base64 serverless payload, try server upload fallback
          if (file.size <= 2_800_000) {
            uploaded = await uploadViaDataUri();
          } else {
            throw signedErr;
          }
        }
      } else {
        uploaded = await uploadViaDataUri();
      }

      setPhotoUrl(uploaded.photoUrl);
      markDirty();
      setSuccess(
        uploaded.storageMode === 'supabase_storage'
          ? 'Passport photograph validated and uploaded to secure private storage.'
          : 'Passport photograph validated (MIME + binary header verified).'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to upload photograph.');
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleSave = async (submitNow: boolean) => {
    setError(null);
    setSuccess(null);
    if (submitNow && !declAccepted) {
      setError('Please confirm the declaration checkbox before submitting.');
      return;
    }
    setSaving(true);
    try {
      const res = await apiFetch<{ application: CandidateApplication }>('/api/candidate/applications', {
        method: 'POST',
        body: buildPayload(submitNow),
      });
      autosaveDirtyRef.current = false;
      setEditingAppId(res.application.id);
      await loadPortalData();
      if (submitNow) {
        setSubmittedConfirmation(res.application);
        setSuccess(
          `Application ${res.application.applicationReference} submitted successfully for Election Committee review.`
        );
      } else {
        setLastAutosavedAt(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
        setSuccess(`Draft saved (${res.application.applicationReference}).`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save application.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmWithdraw = async () => {
    if (!withdrawTarget) return;
    setError(null);
    try {
      await apiFetch(`/api/candidate/applications/${encodeURIComponent(withdrawTarget.id)}/withdraw`, {
        method: 'POST',
        body: { reason: withdrawReason.trim() || 'Withdrawn by candidate.' },
      });
      setSuccess(`Application ${withdrawTarget.applicationReference} withdrawn.`);
      setWithdrawTarget(null);
      setWithdrawReason('');
      await loadPortalData();
      if (tab === 'detail') setTab('applications');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to withdraw application.');
    }
  };

  const selectedPosition = positions.find((p) => p.id === positionId) ?? null;

  const navItems: Array<{ id: PortalTab; label: string; icon: typeof LayoutDashboard; badge?: number }> = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'apply', label: isRevisionMode ? 'Revise Application' : 'New Application', icon: Plus },
    { id: 'applications', label: 'My Applications', icon: FileText, badge: counts.total || undefined },
    { id: 'profile', label: 'Profile & Manifesto', icon: User },
    { id: 'notifications', label: 'Notifications', icon: Bell, badge: notifications.length || undefined },
    { id: 'settings', label: 'Account Settings', icon: Settings },
  ];

  const allDeclarationsAccepted = declAccepted;

  return (
    <div className="min-h-screen flex bg-[#F7F7F5] text-[#242424]">
      {/* Desktop Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 w-64 bg-white border-r border-[#E5E5E2] flex flex-col transition-transform lg:static lg:translate-x-0 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="h-16 px-5 border-b border-[#E5E5E2] flex items-center justify-between">
          <button
            type="button"
            onClick={() => onNavigate({ page: 'home' })}
            className="flex items-center gap-2.5 cursor-pointer"
          >
            <NuesaLogo size={30} />
            <span className="font-display font-bold text-base text-[#242424]">DEPT-VOTE</span>
          </button>
          <button
            type="button"
            aria-label="Close sidebar"
            onClick={() => setSidebarOpen(false)}
            className="lg:hidden p-1 text-[#5C5C58]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-4 py-3 border-b border-[#E5E5E2] text-xs space-y-0.5">
          <p className="font-semibold text-[#242424] truncate">{user.fullName}</p>
          <p className="font-mono text-[11px] text-[#C85A17]">{user.matricNumber}</p>
          <p className="text-[#5C5C58] truncate">
            {user.departmentCode} · {user.academicLevel}L · Candidate Portal
          </p>
        </div>

        <nav className="flex-1 overflow-y-auto p-3 space-y-0.5">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id || (tab === 'detail' && item.id === 'applications');
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setTab(item.id);
                  setSidebarOpen(false);
                  setError(null);
                  setSuccess(null);
                }}
                className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#242424] text-white font-semibold'
                    : 'text-[#5C5C58] hover:bg-[#F7F7F5] hover:text-[#242424]'
                }`}
              >
                <span className="flex items-center gap-2.5 truncate">
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </span>
                {item.badge !== undefined && (
                  <span className={`font-mono text-[11px] tabular-nums ${active ? 'text-white/80' : 'text-[#5C5C58]'}`}>
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t border-[#E5E5E2] space-y-2">
          <button
            type="button"
            onClick={() => onNavigate({ page: 'candidates' })}
            className="w-full px-3 py-2 text-xs font-medium text-[#5C5C58] hover:text-[#242424] border border-[#E5E5E2] rounded-md cursor-pointer"
          >
            View Public Directory
          </button>
          <button
            type="button"
            onClick={onLogout}
            className="w-full flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium border border-[#E5E5E2] rounded-md hover:border-[#242424] cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-16 bg-white border-b border-[#E5E5E2] px-4 sm:px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              aria-label="Open menu"
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden p-1.5 text-[#242424] hover:bg-[#F7F7F5] rounded"
            >
              <Menu className="w-5 h-5" />
            </button>
            <span className="text-xs sm:text-sm text-[#5C5C58] truncate">
              Candidate Portal /{' '}
              <strong className="text-[#242424]">
                {tab === 'detail' ? 'Application Details' : navItems.find((i) => i.id === tab)?.label}
              </strong>
            </span>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <ThemeToggle />
            <span className="hidden md:inline text-xs text-[#5C5C58]">
              {activeElection.academicSession} ·{' '}
              <StatusText
                tone={applicationsOpen ? 'success' : 'danger'}
                label={
                  applicationsOpen
                    ? 'Applications Open'
                    : 'List Locked'
                }
              />
            </span>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-5xl w-full mx-auto space-y-6">
          {error && (
            <div
              role="alert"
              className="p-3.5 text-xs sm:text-sm text-[#B91C1C] bg-[#FEF2F2] border border-[#B91C1C]/30 rounded-md flex items-start justify-between gap-3"
            >
              <div className="space-y-2">
                <p>{error}</p>
                {/no longer active|session expired|authentication required/i.test(error) && (
                  <button
                    type="button"
                    onClick={onLogout}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#B91C1C] hover:bg-[#991B1B] rounded-md cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    Sign Out &amp; Sign In Again
                  </button>
                )}
              </div>
              <button type="button" onClick={() => setError(null)} className="shrink-0 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
          )}
          {success && (
            <div className="p-3.5 text-xs sm:text-sm text-[#1E822C] bg-[#F0FDF4] border border-[#25A937]/40 rounded-md flex items-start justify-between gap-3">
              <span>{success}</span>
              <button type="button" onClick={() => setSuccess(null)} className="shrink-0 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* OVERVIEW */}
          {tab === 'overview' && (
            <div className="space-y-6">
              <div className="bg-white border border-[#E5E5E2] rounded-lg p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <p className="text-xs text-[#5C5C58]">
                    {activeElection.title} · Faculty of Engineering (NUESA)
                  </p>
                  <h1 className="mt-1 text-2xl font-bold text-[#242424] text-balance">
                    Welcome, {user.fullName}
                  </h1>
                  <p className="mt-1.5 text-xs text-[#5C5C58] max-w-2xl leading-relaxed">
                    Submit and track your nomination applications here. Candidate registration is strictly separate from voter accreditation, and only committee-approved and officially published profiles appear publicly.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={!applicationsOpen}
                  onClick={resetWizardForNew}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-xs sm:text-sm font-semibold text-white bg-[#E7742B] hover:bg-[#CF621E] disabled:opacity-50 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  New Application
                </button>
              </div>

              {counts.corrections > 0 && (
                <div className="p-4 bg-[#FFFBEB] border border-[#D97706]/40 rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-start gap-2.5 text-xs text-[#92400E]">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-semibold">Committee Correction Requested</p>
                      <p className="mt-0.5">
                        You have {counts.corrections} application(s) awaiting revisions before the registration deadline.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setTab('applications')}
                    className="px-3 py-1.5 text-xs font-semibold text-[#92400E] border border-[#D97706]/50 rounded-md whitespace-nowrap cursor-pointer"
                  >
                    Review Feedback
                  </button>
                </div>
              )}

              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                {[
                  ['Total Applications', counts.total, `${counts.drafts} draft(s)`],
                  ['Pending Review', counts.pending, `${counts.corrections} need revision`],
                  ['Approved', counts.approved, 'Verified by committee'],
                  ['Rejected / Disq.', counts.rejected, 'Preserved for audit'],
                ].map(([label, val, sub]) => (
                  <div key={label as string} className="bg-white border border-[#E5E5E2] rounded-lg p-5">
                    <p className="text-xs text-[#5C5C58]">{label as string}</p>
                    <p className="mt-1.5 font-mono text-2xl font-bold text-[#242424] tabular-nums">
                      {val as number}
                    </p>
                    <p className="mt-1 text-[11px] text-[#5C5C58]">{sub as string}</p>
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="bg-white border border-[#E5E5E2] rounded-lg p-5 space-y-3">
                  <h2 className="text-sm font-bold text-[#242424] flex items-center gap-2">
                    <Clock className="w-4 h-4 text-[#E7742B]" />
                    Upcoming Deadlines
                  </h2>
                  <dl className="divide-y divide-[#E5E5E2] text-xs">
                    {[
                      ['Candidate Registration Closes', formatDateTime(activeElection.candidateRegClosesAt)],
                      ['Committee Screening Deadline', formatDateTime(activeElection.candidateApprovalDeadlineAt)],
                      ['Voter Accreditation Closes', formatDateTime(activeElection.accreditationClosesAt)],
                      ['Election Day Opens', formatDateTime(activeElection.votingOpensAt)],
                    ].map(([k, v]) => (
                      <div key={k} className="py-2.5 flex items-center justify-between gap-2">
                        <dt className="text-[#5C5C58]">{k}</dt>
                        <dd className="font-mono text-[#242424] tabular-nums text-right">{v}</dd>
                      </div>
                    ))}
                  </dl>
                </div>

                <div className="bg-white border border-[#E5E5E2] rounded-lg p-5 space-y-3">
                  <h2 className="text-sm font-bold text-[#242424]">Latest Election Announcements</h2>
                  {announcements.length === 0 ? (
                    <p className="text-xs text-[#5C5C58]">No recent announcements available.</p>
                  ) : (
                    <div className="divide-y divide-[#E5E5E2]">
                      {announcements.slice(0, 3).map((a) => (
                        <div key={a.id} className="py-2.5 space-y-1">
                          <p className="text-xs font-semibold text-[#242424]">{a.title}</p>
                          <p className="text-[11px] text-[#5C5C58]">
                            {a.category} · {formatDateTime(a.publishedAt)}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* 7-STEP APPLICATION WIZARD */}
          {tab === 'apply' && (
            <div className="space-y-6">
              {submittedConfirmation ? (
                <div className="bg-white border border-[#25A937]/40 rounded-lg p-8 text-center space-y-4">
                  <CheckCircle2 className="w-10 h-10 text-[#25A937] mx-auto" />
                  <h1 className="text-2xl font-bold text-[#242424]">Application Submitted</h1>
                  <p className="text-sm text-[#5C5C58] max-w-lg mx-auto">
                    Your nomination for <strong className="text-[#242424]">{submittedConfirmation.positionTitle}</strong> has been recorded and forwarded to the NUESA Independent Electoral Committee for screening.
                  </p>
                  <div className="inline-block border border-[#E5E5E2] bg-[#F7F7F5] rounded-md px-5 py-3 text-left text-xs space-y-1">
                    <p>
                      Reference:{' '}
                      <span className="font-mono font-bold text-[#242424]">
                        {submittedConfirmation.applicationReference}
                      </span>
                    </p>
                    <p>
                      Submitted:{' '}
                      <span className="font-mono tabular-nums">
                        {formatDateTime(submittedConfirmation.submittedAt ?? submittedConfirmation.updatedAt)}
                      </span>
                    </p>
                    <p>
                      Status: <StatusText tone="warning" label={formatStatus(submittedConfirmation.status)} />
                    </p>
                  </div>
                  <p className="text-xs text-[#5C5C58]">
                    Note: Submission does not guarantee approval. Only approved and officially published candidates appear publicly.
                  </p>
                  <div className="pt-2 flex flex-wrap items-center justify-center gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedApp(submittedConfirmation);
                        setTab('detail');
                      }}
                      className="px-4 py-2 text-xs font-semibold text-white bg-[#242424] rounded-md cursor-pointer"
                    >
                      View Application Details
                    </button>
                    <button
                      type="button"
                      onClick={() => setTab('applications')}
                      className="px-4 py-2 text-xs font-medium border border-[#E5E5E2] rounded-md cursor-pointer"
                    >
                      Go to My Applications
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  {/* Header + Autosave status */}
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <h1 className="text-xl font-bold text-[#242424]">
                        {isRevisionMode
                          ? 'Revise Application'
                          : editingAppId
                            ? 'Continue Draft Application'
                            : 'Candidate Nomination'}
                      </h1>
                      <p className="text-xs text-[#5C5C58]">
                        Step {step} of 4 · {WIZARD_STEPS[step - 1].title}
                      </p>
                    </div>
                    <div className="text-xs text-[#5C5C58] font-mono tabular-nums">
                      {lastAutosavedAt ? `Saved at ${lastAutosavedAt}` : isRevisionMode ? 'Revision mode' : 'Draft'}
                    </div>
                  </div>

                  {revisionBanner && (
                    <div className="p-4 bg-[#FFFBEB] border border-[#D97706]/40 rounded-lg text-xs text-[#92400E] space-y-1">
                      <p className="font-semibold">Committee Revision Request:</p>
                      <p>{revisionBanner}</p>
                    </div>
                  )}

                  {/* Progress Stepper */}
                  <div className="bg-white border border-[#E5E5E2] rounded-lg p-3 overflow-x-auto">
                    <ol className="flex items-center justify-between gap-2 min-w-[460px]">
                      {WIZARD_STEPS.map((s) => {
                        const isActive = s.num === step;
                        const isDone = s.num < step;
                        return (
                          <li key={s.num} className="flex-1">
                            <button
                              type="button"
                              onClick={() => setStep(s.num)}
                              className={`w-full flex items-center gap-2 px-2.5 py-2 rounded-md text-left text-xs transition-colors cursor-pointer ${
                                isActive
                                  ? 'bg-[#242424] text-white font-semibold'
                                  : isDone
                                    ? 'bg-[#F0FDF4] text-[#1E822C] font-medium'
                                    : 'text-[#5C5C58] hover:bg-[#F7F7F5]'
                              }`}
                            >
                              <span
                                className={`w-5 h-5 rounded-full flex items-center justify-center text-[11px] font-mono shrink-0 ${
                                  isActive
                                    ? 'bg-[#E7742B] text-white'
                                    : isDone
                                      ? 'bg-[#25A937] text-white'
                                      : 'border border-[#E5E5E2] text-[#5C5C58]'
                                }`}
                              >
                                {isDone ? <Check className="w-3 h-3" /> : s.num}
                              </span>
                              <span className="truncate">{s.short}</span>
                            </button>
                          </li>
                        );
                      })}
                    </ol>
                  </div>

                  {/* Step Content */}
                  <div className="bg-white border border-[#E5E5E2] rounded-lg p-5 sm:p-8 space-y-6">
                    {/* STEP 1: Position & Contact */}
                    {step === 1 && (
                      <div className="space-y-6">
                        <div className="p-4 bg-[#F7F7F5] border border-[#E5E5E2] rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                          <div>
                            <p className="font-semibold text-sm text-[#242424]">
                              {eligibility?.student?.fullName ?? user.fullName}
                            </p>
                            <p className="font-mono text-[#5C5C58] mt-0.5">
                              {matricInput} · {eligibility?.student?.departmentName ?? user.departmentName} ·{' '}
                              {eligibility?.student?.academicLevel ?? user.academicLevel} Level
                            </p>
                          </div>
                          {verifying ? (
                            <span className="text-[#5C5C58]">Checking eligibility…</span>
                          ) : eligibility?.eligible ? (
                            <StatusText tone="success" label="Eligible to Apply" />
                          ) : eligibility ? (
                            <StatusText tone="danger" label="Action Needed" />
                          ) : null}
                        </div>

                        {eligibility && !eligibility.eligible && (
                          <ul className="divide-y divide-[#E5E5E2] border border-[#E5E5E2] rounded-md">
                            {eligibility.checks
                              .filter((c) => !c.passed)
                              .map((c) => (
                                <li key={c.key} className="px-3.5 py-2.5 flex items-start justify-between gap-3 text-xs">
                                  <div>
                                    <p className="font-medium text-[#242424]">{c.label}</p>
                                    <p className="text-[#5C5C58] mt-0.5">{c.message}</p>
                                  </div>
                                  <StatusText tone="danger" label="Blocked" />
                                </li>
                              ))}
                          </ul>
                        )}

                        <div className="space-y-3">
                          <h2 className="text-base font-bold text-[#242424]">1. Choose Position</h2>
                          {isRevisionMode && (
                            <p className="text-xs text-[#92400E] bg-[#FFFBEB] border border-[#D97706]/30 rounded-md p-3">
                              Position cannot be changed while revising a submitted application.
                            </p>
                          )}
                          <div className="grid grid-cols-1 gap-2.5">
                            {positions.map((pos) => {
                              const selected = positionId === pos.id;
                              const levelEligible = (user.academicLevel ?? 0) >= pos.minLevel;
                              const existingDup = applications.find(
                                (a) =>
                                  a.electionId === activeElection.id &&
                                  a.positionId === pos.id &&
                                  a.id !== editingAppId &&
                                  a.status !== 'withdrawn' &&
                                  a.status !== 'draft'
                              );
                              const disabled = isRevisionMode || !levelEligible || Boolean(existingDup);
                              return (
                                <button
                                  key={pos.id}
                                  type="button"
                                  disabled={disabled}
                                  onClick={() => {
                                    setPositionId(pos.id);
                                    markDirty();
                                    verifyEligibility(matricInput, pos.id);
                                  }}
                                  className={`text-left p-3.5 border rounded-lg transition-colors ${
                                    selected
                                      ? 'border-[#E7742B] bg-[#FFF8F4]'
                                      : disabled
                                        ? 'border-[#E5E5E2] bg-[#F7F7F5] opacity-60 cursor-not-allowed'
                                        : 'border-[#E5E5E2] hover:border-[#242424] cursor-pointer'
                                  }`}
                                >
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <span className="font-bold text-sm text-[#242424]">{pos.title}</span>
                                    <span className="text-xs font-mono tabular-nums text-[#5C5C58]">
                                      Min {pos.minLevel}L ·{' '}
                                      {existingDup ? (
                                        <StatusText tone="danger" label={`Applied (${existingDup.applicationReference})`} />
                                      ) : levelEligible ? (
                                        <StatusText tone="success" label="Eligible" />
                                      ) : (
                                        <StatusText tone="danger" label="Level requirement not met" />
                                      )}
                                    </span>
                                  </div>
                                  {pos.description && (
                                    <p className="mt-1 text-xs text-[#5C5C58]">{pos.description}</p>
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        <div className="space-y-3 pt-2 border-t border-[#E5E5E2]">
                          <h2 className="text-base font-bold text-[#242424]">2. Contact Details</h2>
                          <p className="text-xs text-[#5C5C58]">
                            Kept private for screening updates and never shown publicly.
                          </p>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                            <div>
                              <label className="block text-xs font-medium text-[#242424] mb-1">
                                Phone Number <span className="text-[#B91C1C]">*</span>
                              </label>
                              <input
                                type="tel"
                                value={phone}
                                onChange={(e) => {
                                  setPhone(e.target.value);
                                  markDirty();
                                }}
                                placeholder="+2348030000000"
                                className="w-full px-3 py-2 text-sm font-mono border border-[#E5E5E2] rounded-md"
                              />
                            </div>
                            <div>
                              <label className="block text-xs font-medium text-[#242424] mb-1">
                                Email Address <span className="text-[#B91C1C]">*</span>
                              </label>
                              <input
                                type="email"
                                value={email}
                                onChange={(e) => {
                                  setEmail(e.target.value);
                                  markDirty();
                                }}
                                placeholder="you@example.com"
                                className="w-full px-3 py-2 text-sm border border-[#E5E5E2] rounded-md"
                              />
                            </div>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* STEP 2: Passport Photograph */}
                    {step === 2 && (
                      <div className="space-y-5">
                        <div>
                          <h2 className="text-lg font-bold text-[#242424]">Passport Photograph</h2>
                          <p className="text-xs text-[#5C5C58] mt-1">
                            Upload a clear, recent passport photo (JPG, PNG, or WebP; max{' '}
                            {(Math.max(activeElection.settings.maxCandidatePhotoKb ?? 10240, 10240) / 1024).toFixed(0)} MB).
                          </p>
                        </div>

                        <div className="flex flex-col sm:flex-row items-start gap-6">
                          <div className="w-48 aspect-square border border-[#E5E5E2] rounded-lg overflow-hidden bg-[#F7F7F5] shrink-0">
                            {photoUrl ? (
                              <img
                                src={photoUrl}
                                alt="Passport preview"
                                referrerPolicy="no-referrer"
                                className="w-full h-full object-cover object-top"
                              />
                            ) : (
                              <CandidatePortrait
                                name={user.fullName}
                                departmentCode={user.departmentCode ?? 'ENG'}
                                photoUrl={null}
                                aspect="square"
                                size="lg"
                              />
                            )}
                          </div>

                          <div className="space-y-3">
                            <div className="flex flex-wrap gap-2">
                              <label className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold text-white bg-[#242424] hover:bg-black rounded-md cursor-pointer">
                                <Upload className="w-3.5 h-3.5" />
                                {uploadingPhoto ? 'Uploading…' : photoUrl ? 'Replace Photo' : 'Upload Photograph'}
                                <input
                                  type="file"
                                  accept="image/jpeg,image/png,image/webp"
                                  onChange={handlePhotoUpload}
                                  disabled={uploadingPhoto}
                                  className="hidden"
                                />
                              </label>
                              {photoUrl && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setPhotoUrl(null);
                                    markDirty();
                                  }}
                                  className="px-3.5 py-2.5 text-xs font-medium text-[#B91C1C] border border-[#B91C1C]/30 rounded-md cursor-pointer"
                                >
                                  Remove
                                </button>
                              )}
                            </div>
                            <p className="text-xs text-[#5C5C58] max-w-sm leading-relaxed">
                              Your photo stays private until the Electoral Committee approves and publishes your profile.
                            </p>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* STEP 3: Profile & Manifesto */}
                    {step === 3 && (
                      <div className="space-y-4">
                        <div>
                          <h2 className="text-lg font-bold text-[#242424]">Profile &amp; Manifesto</h2>
                          <p className="text-xs text-[#5C5C58] mt-1">
                            Tell voters who you are and what you plan to do if elected.
                          </p>
                        </div>

                        <div>
                          <div className="flex justify-between text-xs mb-1">
                            <label className="font-medium text-[#242424]">
                              Short Biography <span className="text-[#B91C1C]">*</span> (min 30 chars)
                            </label>
                            <span className="font-mono text-[11px] text-[#5C5C58] tabular-nums">
                              {biography.length}/1500
                            </span>
                          </div>
                          <textarea
                            rows={3}
                            maxLength={1500}
                            value={biography}
                            onChange={(e) => {
                              setBiography(e.target.value);
                              markDirty();
                            }}
                            placeholder="Introduce yourself and your academic background."
                            className="w-full px-3 py-2 text-sm border border-[#E5E5E2] rounded-md"
                          />
                        </div>

                        <div>
                          <div className="flex justify-between text-xs mb-1">
                            <label className="font-medium text-[#242424]">
                              Leadership Experience <span className="text-[#5C5C58] font-normal">(optional)</span>
                            </label>
                            <span className="font-mono text-[11px] text-[#5C5C58] tabular-nums">
                              {leadershipExperience.length}/2500
                            </span>
                          </div>
                          <textarea
                            rows={2}
                            maxLength={2500}
                            value={leadershipExperience}
                            onChange={(e) => {
                              setLeadershipExperience(e.target.value);
                              markDirty();
                            }}
                            placeholder="Any roles held in NUESA, departmental societies, or student groups."
                            className="w-full px-3 py-2 text-sm border border-[#E5E5E2] rounded-md"
                          />
                        </div>

                        <div>
                          <div className="flex justify-between text-xs mb-1">
                            <label className="font-medium text-[#242424]">
                              Short Manifesto Summary <span className="text-[#B91C1C]">*</span> (min 20 chars)
                            </label>
                            <span className="font-mono text-[11px] text-[#5C5C58] tabular-nums">
                              {manifestoSummary.length}/450
                            </span>
                          </div>
                          <textarea
                            rows={2}
                            maxLength={450}
                            value={manifestoSummary}
                            onChange={(e) => {
                              setManifestoSummary(e.target.value);
                              markDirty();
                            }}
                            placeholder="One short summary shown on your candidate card."
                            className="w-full px-3 py-2 text-sm border border-[#E5E5E2] rounded-md"
                          />
                        </div>

                        <div>
                          <div className="flex justify-between text-xs mb-1">
                            <label className="font-medium text-[#242424]">
                              Full Manifesto <span className="text-[#B91C1C]">*</span> (min 80 chars)
                            </label>
                            <span className="font-mono text-[11px] text-[#5C5C58] tabular-nums">
                              {manifestoFull.length}/10000
                            </span>
                          </div>
                          <textarea
                            rows={5}
                            maxLength={10000}
                            value={manifestoFull}
                            onChange={(e) => {
                              setManifestoFull(e.target.value);
                              markDirty();
                            }}
                            placeholder="Write your main goals and plans for Engineering students."
                            className="w-full px-3 py-2 text-sm border border-[#E5E5E2] rounded-md"
                          />
                        </div>
                      </div>
                    )}

                    {/* STEP 4: Review & Submit */}
                    {step === 4 && (
                      <div className="space-y-6">
                        <div>
                          <h2 className="text-lg font-bold text-[#242424]">Review &amp; Submit</h2>
                          <p className="text-xs text-[#5C5C58] mt-1">
                            Check your details before submitting to the Electoral Committee.
                          </p>
                        </div>

                        <div className="border border-[#E5E5E2] rounded-lg p-5 bg-[#F7F7F5] space-y-4 text-xs">
                          <div className="flex flex-col sm:flex-row items-start gap-4">
                            <div className="w-20 h-20 rounded-md overflow-hidden border border-[#E5E5E2] shrink-0 bg-white">
                              {photoUrl ? (
                                <img
                                  src={photoUrl}
                                  alt={user.fullName}
                                  referrerPolicy="no-referrer"
                                  className="w-full h-full object-cover object-top"
                                />
                              ) : (
                                <CandidatePortrait
                                  name={user.fullName}
                                  departmentCode={user.departmentCode ?? 'ENG'}
                                  photoUrl={null}
                                  aspect="square"
                                  size="sm"
                                />
                              )}
                            </div>
                            <div className="space-y-1">
                              <p className="text-sm font-bold text-[#242424]">{user.fullName}</p>
                              <p className="font-mono text-[#5C5C58]">
                                {matricInput} · {user.departmentName} · {user.academicLevel}L
                              </p>
                              <p className="text-[#C85A17] font-semibold">
                                Position: {selectedPosition?.title ?? 'Not selected'}
                              </p>
                              <p className="text-[#5C5C58]">
                                Contact (private): {email} · {phone}
                              </p>
                            </div>
                          </div>
                          <div className="border-t border-[#E5E5E2] pt-3 space-y-2">
                            <p>
                              <strong className="text-[#242424]">Biography:</strong>{' '}
                              <span className="text-[#5C5C58]">{biography || 'Missing'}</span>
                            </p>
                            <p>
                              <strong className="text-[#242424]">Manifesto Summary:</strong>{' '}
                              <span className="text-[#5C5C58]">{manifestoSummary || 'Missing'}</span>
                            </p>
                          </div>
                        </div>

                        {isRevisionMode && (
                          <div>
                            <label className="block text-xs font-medium text-[#242424] mb-1">
                              Revision Change Summary <span className="text-[#B91C1C]">*</span>
                            </label>
                            <input
                              value={revisionSummary}
                              onChange={(e) => setRevisionSummary(e.target.value)}
                              placeholder="Briefly summarize the updates you made."
                              className="w-full px-3 py-2 text-sm border border-[#E5E5E2] rounded-md"
                            />
                          </div>
                        )}

                        <label className="flex items-start gap-2.5 p-4 border border-[#E5E5E2] rounded-lg text-xs text-[#242424] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={declAccepted}
                            onChange={(e) => setDeclAccepted(e.target.checked)}
                            className="mt-0.5 accent-[#E7742B]"
                          />
                          <span>
                            I confirm that all information provided is accurate and agree to follow the NUESA Election Guidelines and Electoral Committee screening process.
                          </span>
                        </label>
                        {!applicationsOpen && (
                          <div className="p-3.5 bg-[#FFFBEB] border border-[#D97706]/40 rounded-md text-xs text-[#92400E]">
                            <strong>Candidate applications are currently closed.</strong> New applications and edits are paused until the Election Committee opens registration or voting.
                          </div>
                        )}

                        {error && (
                          <div
                            role="alert"
                            className="p-3 text-xs font-medium text-[#B91C1C] bg-[#FEF2F2] border border-[#B91C1C]/30 rounded-md space-y-2"
                          >
                            <p>{error}</p>
                            {/no longer active|session expired|authentication required/i.test(error) && (
                              <button
                                type="button"
                                onClick={onLogout}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#B91C1C] hover:bg-[#991B1B] rounded-md cursor-pointer"
                              >
                                <LogOut className="w-3.5 h-3.5" />
                                Sign Out &amp; Sign In Again
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Wizard Footer Navigation */}
                    <div className="pt-4 border-t border-[#E5E5E2] flex flex-wrap items-center justify-between gap-3">
                      <button
                        type="button"
                        disabled={step === 1}
                        onClick={() => setStep((s) => Math.max(1, s - 1))}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium border border-[#E5E5E2] rounded-md hover:border-[#242424] disabled:opacity-40 cursor-pointer"
                      >
                        <ArrowLeft className="w-3.5 h-3.5" />
                        Previous
                      </button>

                      <div className="flex flex-wrap items-center gap-2">
                        {!isRevisionMode && (
                          <button
                            type="button"
                            disabled={saving || !applicationsOpen}
                            onClick={() => handleSave(false)}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium border border-[#E5E5E2] rounded-md hover:border-[#242424] disabled:opacity-50 cursor-pointer"
                          >
                            <Save className="w-3.5 h-3.5" />
                            Save Draft
                          </button>
                        )}
                        {step < 4 ? (
                          <button
                            type="button"
                            onClick={() => setStep((s) => Math.min(4, s + 1))}
                            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#242424] hover:bg-black rounded-md cursor-pointer"
                          >
                            Next Step
                            <ArrowRight className="w-3.5 h-3.5" />
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={saving || !allDeclarationsAccepted || !applicationsOpen}
                            onClick={() => handleSave(true)}
                            className="px-5 py-2 text-xs sm:text-sm font-semibold text-white bg-[#E7742B] hover:bg-[#CF621E] disabled:opacity-50 rounded-md cursor-pointer"
                          >
                            {saving
                              ? 'Submitting…'
                              : isRevisionMode
                                ? 'Submit Revised Application'
                                : 'Submit Application'}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}

          {/* MY APPLICATIONS */}
          {tab === 'applications' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h1 className="text-xl font-bold text-[#242424]">My Applications</h1>
                  <p className="text-xs text-[#5C5C58]">
                    Track status, committee feedback, revision history, and official publication status.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={!applicationsOpen}
                  onClick={resetWizardForNew}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#E7742B] rounded-md disabled:opacity-50 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  New Application
                </button>
              </div>

              {loading ? (
                <p className="text-xs text-[#5C5C58]">Loading your applications…</p>
              ) : applications.length === 0 ? (
                <div className="bg-white border border-[#E5E5E2] rounded-lg p-10 text-center space-y-3">
                  <p className="text-sm font-medium text-[#242424]">No applications yet</p>
                  <p className="text-xs text-[#5C5C58]">
                    Start a new nomination for {activeElection.title} while candidate registration is open.
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  {applications.map((app) => (
                    <div key={app.id} className="bg-white border border-[#E5E5E2] rounded-lg p-5 space-y-3">
                      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span className="font-bold text-base text-[#242424]">{app.positionTitle}</span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono text-[#5C5C58]">{app.applicationReference}</span>
                            <span aria-hidden="true">·</span>
                            <StatusText tone={statusTone(app.status)} label={formatStatus(app.status)} />
                            {app.status === 'approved' && (
                              <>
                                <span aria-hidden="true">·</span>
                                <StatusText
                                  tone={app.isPublished ? 'success' : 'neutral'}
                                  label={app.isPublished ? 'Published Publicly' : 'Awaiting Publication'}
                                />
                              </>
                            )}
                          </div>
                          <p className="text-xs text-[#5C5C58] font-mono tabular-nums">
                            {app.submittedAt
                              ? `Submitted ${formatDateTime(app.submittedAt)}`
                              : `Draft updated ${formatDateTime(app.updatedAt)}`}
                            {app.revisionCount ? ` · Rev v${app.revisionCount}` : ''}
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedApp(app);
                              setTab('detail');
                            }}
                            className="px-3 py-1.5 text-xs font-medium border border-[#E5E5E2] rounded-md hover:border-[#242424] cursor-pointer"
                          >
                            View Details
                          </button>
                          {(app.status === 'draft' || app.correctionRequested) && applicationsOpen && (
                            <button
                              type="button"
                              onClick={() => loadApplicationIntoWizard(app)}
                              className="px-3 py-1.5 text-xs font-semibold text-white bg-[#E7742B] rounded-md cursor-pointer"
                            >
                              {app.correctionRequested ? 'Submit Revision' : 'Edit Draft'}
                            </button>
                          )}
                          {app.status !== 'withdrawn' && applicationsOpen && (
                            <button
                              type="button"
                              onClick={() => setWithdrawTarget(app)}
                              className="px-2.5 py-1.5 text-xs font-medium text-[#B91C1C] hover:underline cursor-pointer"
                            >
                              Withdraw
                            </button>
                          )}
                        </div>
                      </div>

                      {app.correctionRequested && app.correctionFeedback && (
                        <div className="p-3 bg-[#FFFBEB] border border-[#D97706]/35 rounded-md text-xs text-[#92400E]">
                          <strong>Action Required:</strong> {app.correctionFeedback}
                        </div>
                      )}
                      {app.reviewReason && !app.correctionRequested && (
                        <p className="text-xs text-[#5C5C58] border-t border-[#E5E5E2] pt-2">
                          <strong className="text-[#242424]">Committee feedback:</strong> {app.reviewReason}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* APPLICATION DETAIL VIEW */}
          {tab === 'detail' && selectedApp && (
            <div className="space-y-6">
              <button
                type="button"
                onClick={() => setTab('applications')}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[#5C5C58] hover:text-[#242424] cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back to My Applications
              </button>

              <div className="bg-white border border-[#E5E5E2] rounded-lg p-6 space-y-5">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 border-b border-[#E5E5E2] pb-4">
                  <div className="flex items-start gap-4">
                    <div className="w-20 h-20 rounded-md overflow-hidden border border-[#E5E5E2] shrink-0">
                      <CandidatePortrait
                        name={selectedApp.fullName}
                        departmentCode={selectedApp.departmentCode}
                        photoUrl={selectedApp.photoUrl}
                      />
                    </div>
                    <div>
                      <p className="font-mono text-xs text-[#5C5C58]">{selectedApp.applicationReference}</p>
                      <h1 className="text-xl font-bold text-[#242424]">{selectedApp.positionTitle}</h1>
                      <p className="text-xs text-[#5C5C58] mt-0.5">
                        {selectedApp.fullName} · {selectedApp.departmentName} · {selectedApp.academicLevel}L
                      </p>
                      <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                        <StatusText tone={statusTone(selectedApp.status)} label={formatStatus(selectedApp.status)} />
                        {selectedApp.status === 'approved' && (
                          <>
                            <span>·</span>
                            <StatusText
                              tone={selectedApp.isPublished ? 'success' : 'neutral'}
                              label={selectedApp.isPublished ? 'Published Publicly' : 'Approved (Not Yet Published)'}
                            />
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                  {(selectedApp.status === 'draft' || selectedApp.correctionRequested) &&
                    applicationsOpen && (
                      <button
                        type="button"
                        onClick={() => loadApplicationIntoWizard(selectedApp)}
                        className="px-4 py-2 text-xs font-semibold text-white bg-[#E7742B] rounded-md cursor-pointer"
                      >
                        {selectedApp.correctionRequested ? 'Revise & Resubmit' : 'Continue Draft'}
                      </button>
                    )}
                </div>

                {selectedApp.reviewReason && (
                  <div className="p-3.5 bg-[#F7F7F5] border border-[#E5E5E2] rounded-md text-xs">
                    <p className="font-semibold text-[#242424]">Official Committee Feedback</p>
                    <p className="text-[#5C5C58] mt-1">{selectedApp.reviewReason}</p>
                  </div>
                )}

                <div className="grid grid-cols-1 md:grid-cols-2 gap-5 text-xs">
                  <div className="space-y-2">
                    <h2 className="font-bold text-[#242424] uppercase tracking-wide">Biography</h2>
                    <p className="text-[#5C5C58] whitespace-pre-line leading-relaxed">{selectedApp.biography}</p>
                  </div>
                  <div className="space-y-2">
                    <h2 className="font-bold text-[#242424] uppercase tracking-wide">Leadership Experience</h2>
                    <p className="text-[#5C5C58] whitespace-pre-line leading-relaxed">
                      {selectedApp.leadershipExperience || '—'}
                    </p>
                  </div>
                </div>

                <div className="space-y-2 text-xs border-t border-[#E5E5E2] pt-4">
                  <h2 className="font-bold text-[#242424] uppercase tracking-wide">Manifesto</h2>
                  {selectedApp.campaignStatement && (
                    <p className="italic text-[#242424]">“{selectedApp.campaignStatement}”</p>
                  )}
                  <p className="text-[#5C5C58] whitespace-pre-line leading-relaxed">{selectedApp.manifestoFull}</p>
                </div>

                {/* Review History (strictly candidate-visible events only; internal notes never sent by server) */}
                <div className="border-t border-[#E5E5E2] pt-4 space-y-3">
                  <h2 className="text-xs font-bold text-[#242424] uppercase tracking-wide flex items-center gap-1.5">
                    <History className="w-3.5 h-3.5 text-[#E7742B]" />
                    Application History ({selectedApp.reviewHistory?.length ?? 0})
                  </h2>
                  {!selectedApp.reviewHistory || selectedApp.reviewHistory.length === 0 ? (
                    <p className="text-xs text-[#5C5C58]">No review events recorded yet.</p>
                  ) : (
                    <ul className="divide-y divide-[#E5E5E2] border border-[#E5E5E2] rounded-md text-xs">
                      {selectedApp.reviewHistory.map((ev) => (
                        <li key={ev.id} className="px-3.5 py-2.5 space-y-0.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-[#242424]">
                              {ev.action.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())}
                            </span>
                            <span className="font-mono text-[11px] text-[#5C5C58] tabular-nums">
                              {formatDateTime(ev.createdAt)}
                            </span>
                          </div>
                          {ev.candidateFeedback && <p className="text-[#5C5C58]">{ev.candidateFeedback}</p>}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* PROFILE & MANIFESTO */}
          {tab === 'profile' && (
            <div className="bg-white border border-[#E5E5E2] rounded-lg p-6 space-y-4 text-xs">
              <h1 className="text-xl font-bold text-[#242424]">Candidate Profile & Manifesto Policy</h1>
              <p className="text-[#5C5C58] leading-relaxed">
                Your official academic identity below is synchronized from the Engineering Faculty student register and is read-only. Approved candidate profiles are locked against direct edits to preserve ballot integrity.
              </p>
              <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-[#E5E5E2]">
                <div>
                  <dt className="text-[#5C5C58]">Full Name</dt>
                  <dd className="font-semibold text-sm text-[#242424]">{user.fullName}</dd>
                </div>
                <div>
                  <dt className="text-[#5C5C58]">Matriculation Number</dt>
                  <dd className="font-mono text-sm text-[#242424]">{user.matricNumber}</dd>
                </div>
                <div>
                  <dt className="text-[#5C5C58]">Department</dt>
                  <dd className="font-semibold text-sm text-[#242424]">{user.departmentName}</dd>
                </div>
                <div>
                  <dt className="text-[#5C5C58]">Academic Level</dt>
                  <dd className="font-mono text-sm text-[#242424] tabular-nums">{user.academicLevel} Level</dd>
                </div>
              </dl>
            </div>
          )}

          {/* NOTIFICATIONS */}
          {tab === 'notifications' && (
            <div className="bg-white border border-[#E5E5E2] rounded-lg p-6 space-y-4">
              <h1 className="text-xl font-bold text-[#242424]">Notifications</h1>
              {notifications.length === 0 ? (
                <p className="text-xs text-[#5C5C58]">No notifications recorded for your account yet.</p>
              ) : (
                <div className="divide-y divide-[#E5E5E2] border-y border-[#E5E5E2]">
                  {notifications.map((n) => (
                    <div key={n.id} className="py-3 space-y-1 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-[#242424]">{n.title}</span>
                        <span className="font-mono text-[11px] text-[#5C5C58] tabular-nums">
                          {n.channel.toUpperCase()} · {formatDateTime(n.createdAt)}
                        </span>
                      </div>
                      <p className="text-[#5C5C58]">{n.body}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* ACCOUNT SETTINGS */}
          {tab === 'settings' && (
            <div className="bg-white border border-[#E5E5E2] rounded-lg p-6 space-y-4 text-xs">
              <h1 className="text-xl font-bold text-[#242424]">Account Settings & Election Notice</h1>
              <p className="text-[#5C5C58] leading-relaxed">
                Signed in as <strong className="text-[#242424]">{user.email}</strong>. Sessions are stored in memory only and cleared automatically when you sign out or refresh.
              </p>
              <div className="p-4 bg-[#F7F7F5] border border-[#E5E5E2] rounded-md space-y-1.5">
                <p className="font-semibold text-[#242424]">Separation of Duties Notice</p>
                <p className="text-[#5C5C58]">
                  Registering as a candidate does not accredit you to vote. To cast a ballot during voting, sign into the Student / Voter Portal during the scheduled accreditation window.
                </p>
              </div>
              <button
                type="button"
                onClick={onLogout}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-[#B91C1C] border border-[#B91C1C]/30 rounded-md cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                Sign Out of Candidate Portal
              </button>
            </div>
          )}
        </main>
      </div>

      {/* Withdraw Confirmation Modal */}
      {withdrawTarget && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <div className="bg-white border border-[#E5E5E2] rounded-lg max-w-md w-full p-6 space-y-4">
            <h2 className="text-base font-bold text-[#242424]">Withdraw Application?</h2>
            <p className="text-xs text-[#5C5C58]">
              This will withdraw <strong>{withdrawTarget.applicationReference}</strong> ({withdrawTarget.positionTitle}) and remove it from screening and any public publication. This action is recorded in the audit log.
            </p>
            <div>
              <label className="block text-xs font-medium text-[#242424] mb-1">Reason (optional)</label>
              <input
                value={withdrawReason}
                onChange={(e) => setWithdrawReason(e.target.value)}
                placeholder="Reason for withdrawal"
                className="w-full px-3 py-2 text-xs border border-[#E5E5E2] rounded-md"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setWithdrawTarget(null)}
                className="px-3.5 py-2 text-xs font-medium border border-[#E5E5E2] rounded-md cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmWithdraw}
                className="px-4 py-2 text-xs font-semibold text-white bg-[#B91C1C] rounded-md cursor-pointer"
              >
                Confirm Withdrawal
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
