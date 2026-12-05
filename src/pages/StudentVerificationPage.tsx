import {
  AlertTriangle,
  ArrowLeft,
  Camera,
  Check,
  CheckCircle2,
  Copy,
  Download,
  KeyRound,
  Lock,
  LogOut,
  Printer,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { NuesaLogo, StatusText } from '../components/Brand.tsx';
import type { AppRoute } from '../components/PublicLayout.tsx';
import { apiFetch, formatDateTime } from '../lib/api.ts';
import {
  ELECTION_STATUS_LABELS,
  type AuthSessionUser,
  type FacialVerificationResultView,
  type StudentPhase5VerificationState,
} from '../shared/types.ts';

function downloadCredentialInstructions(
  studentName: string,
  matricNumber: string,
  electionTitle: string,
  publicCredentialId: string,
  credentialValue: string,
  issuedAt: string
) {
  const text = [
    'DEPT-VOTE — FACULTY OF ENGINEERING (NUESA)',
    'CONFIDENTIAL VOTING ACCESS CREDENTIAL INSTRUCTIONS',
    '==================================================',
    '',
    `Election:              ${electionTitle}`,
    `Student:               ${studentName}`,
    `Matriculation Number:  ${matricNumber}`,
    `Credential Reference:  ${publicCredentialId}`,
    `Issued At:             ${issuedAt}`,
    '',
    `SECRET CREDENTIAL:     ${credentialValue}`,
    '',
    'SECURITY WARNINGS:',
    '1. Do NOT share this credential with anyone, including election officers.',
    '2. DEPT-VOTE stores only a salted cryptographic hash of this credential.',
    '3. Keep this sheet offline or in a secure password manager until voting day.',
    '4. On election day, visit /vote/authenticate with this credential and complete',
    '   a fresh live facial verification check.',
    '5. If lost or suspected compromised, sign in to /student-portal/verification',
    '   to revoke this credential and issue a replacement.',
    '',
  ].join('\n');

  const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `dept-vote-credential-${publicCredentialId}.txt`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function StudentVerificationPage({
  user,
  onLogout,
  onNavigate,
}: {
  user: AuthSessionUser;
  onLogout: () => void;
  onNavigate: (next: AppRoute) => void;
}) {
  const [state, setState] = useState<StudentPhase5VerificationState | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Step 2: Privacy notice acknowledgement
  const [privacyAck, setPrivacyAck] = useState(false);

  // Step 3: Camera access & session
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [sessionRef, setSessionRef] = useState<string | null>(null);
  const [sessionPurpose, setSessionPurpose] = useState<'enrollment' | 'credential_recovery'>('enrollment');
  const [sessionBusy, setSessionBusy] = useState(false);
  const [latestOutcome, setLatestOutcome] = useState<FacialVerificationResultView | null>(null);

  // One-time displayed voting credential (held ONLY in ephemeral component memory)
  const [issuedSecret, setIssuedSecret] = useState<{
    publicId: string;
    secret: string;
    issuedAt: string;
    replacedPublicId?: string | null;
  } | null>(null);
  const [copied, setCopied] = useState(false);
  const [issuingCred, setIssuingCred] = useState(false);

  // Credential Recovery
  const [showRecovery, setShowRecovery] = useState(false);
  const [recoveryVerifiedSessionId, setRecoveryVerifiedSessionId] = useState<string | null>(null);
  const [recoveryReason, setRecoveryReason] = useState('');
  const [confirmRevokeOld, setConfirmRevokeOld] = useState(false);
  const [recovering, setRecovering] = useState(false);

  // Manual Review Fallback
  const [showManualForm, setShowManualForm] = useState(false);
  const [manualReason, setManualReason] = useState('');
  const [submittingManual, setSubmittingManual] = useState(false);

  // Biometric deletion (NDPA erasure)
  const [showDeleteBio, setShowDeleteBio] = useState(false);
  const [deleteReason, setDeleteReason] = useState('');
  const [deletingBio, setDeletingBio] = useState(false);

  // Register-only accreditation helper (if student hasn't completed accreditation yet)
  const [registeringAcc, setRegisteringAcc] = useState(false);

  const stopCamera = useCallback(() => {
    const stream = videoRef.current?.srcObject as MediaStream | null;
    stream?.getTracks().forEach((t) => t.stop());
    if (videoRef.current) videoRef.current.srcObject = null;
    setCameraActive(false);
  }, []);

  useEffect(() => stopCamera, [stopCamera]);

  const loadState = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiFetch<StudentPhase5VerificationState>('/api/student/verification/state');
      setState(data);
      if (data.verification.activeSessionId && !sessionId) {
        setSessionId(data.verification.activeSessionId);
        setSessionRef(data.verification.activeSessionReference);
      }
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load verification state.');
    } finally {
      setLoading(false);
    }
  }, [sessionId]);

  useEffect(() => {
    loadState();
  }, [loadState]);

  const startCamera = async () => {
    setCameraError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError(
        'Camera API is unavailable in this browser. Use a modern Android Chrome or iOS Safari browser, or request Manual Verification Review below.'
      );
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      });
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
      }
      setCameraActive(true);
    } catch (err) {
      const name = err instanceof Error ? err.name : '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        setCameraError(
          'Camera permission was denied. Enable camera access in your browser site settings and try again, or submit a Manual Verification Review request.'
        );
      } else if (name === 'NotFoundError') {
        setCameraError(
          'No front-facing camera was detected on this device. Switch to a smartphone with a camera or request Manual Verification Review.'
        );
      } else {
        setCameraError(
          'Unable to start camera preview. Close other apps using your camera and retry, or request Manual Verification Review.'
        );
      }
    }
  };

  const handleRegisterAccreditation = async () => {
    if (!state) return;
    setError(null);
    setNotice(null);
    setRegisteringAcc(true);
    try {
      const res = await apiFetch<{ message: string }>('/api/student/accreditation/register-only', {
        method: 'POST',
        body: { electionId: state.election.id },
      });
      setNotice(res.message);
      await loadState();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to complete accreditation.');
    } finally {
      setRegisteringAcc(false);
    }
  };

  const handleStartSession = async (purpose: 'enrollment' | 'credential_recovery') => {
    if (!state || sessionBusy) return;
    setError(null);
    setNotice(null);
    setLatestOutcome(null);
    setSessionBusy(true);
    try {
      const res = await apiFetch<{
        sessionId: string;
        sessionReference: string;
        status: string;
        message: string;
      }>('/api/student/verification/sessions', {
        method: 'POST',
        body: {
          electionId: state.election.id,
          purpose,
          privacyNoticeAcknowledged: true,
        },
      });
      setSessionId(res.sessionId);
      setSessionRef(res.sessionReference);
      setSessionPurpose(purpose);
      setNotice(`Session ${res.sessionReference} ready. Complete capture before expiry.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start verification session.');
    } finally {
      setSessionBusy(false);
    }
  };

  const handleSubmitCapture = async (captureToken: string) => {
    if (!sessionId || sessionBusy) return;
    setError(null);
    setNotice(null);
    setSessionBusy(true);
    try {
      const res = await apiFetch<{ result: FacialVerificationResultView }>(
        '/api/student/verification/submit',
        {
          method: 'POST',
          body: { sessionId, captureToken },
        }
      );
      stopCamera();
      setLatestOutcome(res.result);
      if (res.result.overallStatus === 'verified') {
        setNotice(res.result.message);
        if (sessionPurpose === 'credential_recovery') {
          setRecoveryVerifiedSessionId(res.result.sessionId);
        }
      } else {
        setError(res.result.message);
      }
      setSessionId(null);
      setSessionRef(null);
      await loadState();
    } catch (err) {
      stopCamera();
      setError(err instanceof Error ? err.message : 'Verification submission failed.');
      await loadState();
    } finally {
      setSessionBusy(false);
    }
  };

  const handleIssueCredential = async () => {
    if (!state || issuingCred) return;
    setError(null);
    setNotice(null);
    setIssuingCred(true);
    try {
      const res = await apiFetch<{
        credential: { publicCredentialId: string; issuedAt: string };
        votingAccessCredential: string;
        displayedOnceWarning: string;
      }>('/api/student/credentials/issue', {
        method: 'POST',
        body: {
          electionId: state.election.id,
          idempotencyKey: `cred_${crypto.randomUUID()}`,
          deviceLabel: navigator.platform || 'Web Browser',
        },
      });
      setIssuedSecret({
        publicId: res.credential.publicCredentialId,
        secret: res.votingAccessCredential,
        issuedAt: res.credential.issuedAt,
      });
      setNotice(res.displayedOnceWarning);
      await loadState();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to issue voting credential.');
    } finally {
      setIssuingCred(false);
    }
  };

  const handleRecoverCredential = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!state || recovering) return;
    setError(null);
    setNotice(null);
    setRecovering(true);
    try {
      const res = await apiFetch<{
        previousPublicCredentialId: string | null;
        credential: { publicCredentialId: string; issuedAt: string };
        votingAccessCredential: string;
        message: string;
      }>('/api/student/credentials/recover', {
        method: 'POST',
        body: {
          electionId: state.election.id,
          verificationSessionId: recoveryVerifiedSessionId ?? undefined,
          confirmRevokePrevious: confirmRevokeOld,
          reason: recoveryReason,
          idempotencyKey: `rec_${crypto.randomUUID()}`,
        },
      });
      setIssuedSecret({
        publicId: res.credential.publicCredentialId,
        secret: res.votingAccessCredential,
        issuedAt: res.credential.issuedAt,
        replacedPublicId: res.previousPublicCredentialId,
      });
      setNotice(res.message);
      setShowRecovery(false);
      setRecoveryVerifiedSessionId(null);
      setRecoveryReason('');
      setConfirmRevokeOld(false);
      await loadState();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Credential recovery failed.');
    } finally {
      setRecovering(false);
    }
  };

  const handleManualReviewSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!state || submittingManual) return;
    setError(null);
    setSubmittingManual(true);
    try {
      await apiFetch('/api/student/verification/manual-review', {
        method: 'POST',
        body: { electionId: state.election.id, reason: manualReason },
      });
      setNotice('Manual verification review request submitted to the Election Committee.');
      setShowManualForm(false);
      setManualReason('');
      await loadState();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit review request.');
    } finally {
      setSubmittingManual(false);
    }
  };

  const handleDeleteBiometric = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!state || deletingBio) return;
    setError(null);
    setDeletingBio(true);
    try {
      const res = await apiFetch<{ message: string }>('/api/student/verification/delete-biometric', {
        method: 'POST',
        body: { electionId: state.election.id, reason: deleteReason },
      });
      setNotice(res.message);
      setShowDeleteBio(false);
      setDeleteReason('');
      await loadState();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete biometric reference.');
    } finally {
      setDeletingBio(false);
    }
  };

  const copySecret = async (val: string) => {
    try {
      await navigator.clipboard.writeText(val);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      // Clipboard blocked in sandboxed iframe
    }
  };

  const outcomeTone = (status: string) => {
    if (status === 'verified') return 'success' as const;
    if (status === 'failed' || status === 'expired') return 'danger' as const;
    if (status === 'requires_manual_review' || status === 'provider_unavailable' || status === 'pending')
      return 'warning' as const;
    return 'neutral' as const;
  };

  return (
    <div className="min-h-screen bg-[#F7F7F5] text-[#242424]">
      <header className="bg-white border-b border-[#E5E5E2] no-print">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => onNavigate({ page: 'home' })}
              className="flex items-center gap-2 shrink-0 cursor-pointer"
            >
              <NuesaLogo size={30} />
              <span className="font-display font-bold text-base text-[#242424]">DEPT-VOTE</span>
            </button>
            <span className="text-[#E5E5E2] hidden sm:inline">/</span>
            <span className="text-xs sm:text-sm font-medium text-[#5C5C58] truncate hidden sm:inline">
              Identity Verification & Voting Credential
            </span>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => onNavigate({ page: 'portal-student' })}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#5C5C58] hover:text-[#242424] cursor-pointer whitespace-nowrap"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Student Portal
            </button>
            <button
              type="button"
              onClick={() => onNavigate({ page: 'vote-authenticate' })}
              className="text-xs font-medium text-[#E7742B] hover:text-[#CF621E] hidden md:inline cursor-pointer whitespace-nowrap"
            >
              Election-Day Auth
            </button>
            <span className="font-mono text-xs text-[#242424] hidden sm:inline">{user.matricNumber}</span>
            <button
              type="button"
              onClick={onLogout}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-[#E5E5E2] rounded-md hover:border-[#242424] cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign Out
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-4 sm:px-6 py-8 space-y-6">
        {loading || !state ? (
          <div className="bg-white border border-[#E5E5E2] rounded-lg p-8 text-sm text-[#5C5C58]">
            Checking official register, accreditation, and verification status…
          </div>
        ) : (
          <>
            {/* Page Heading & Verified Student Identity */}
            <section className="bg-white border border-[#E5E5E2] rounded-lg p-6 sm:p-7">
              <p className="text-xs text-[#5C5C58]">
                {state.election.title} · {state.election.academicSession} ·{' '}
                <StatusText tone="accent" label={ELECTION_STATUS_LABELS[state.election.status]} />
              </p>
              <h1 className="mt-1.5 text-2xl sm:text-3xl font-bold text-[#242424] [text-wrap:balance]">
                Facial Verification & Voting Credential
              </h1>
              <p className="mt-1 text-sm text-[#5C5C58]">
                {state.student.fullName} · <span className="font-mono">{state.student.matricNumber}</span> ·{' '}
                {state.student.departmentName} · <span className="font-mono">{state.student.academicLevel}L</span>
              </p>

              {/* Honest Provider Configuration Banner */}
              <div
                className={`mt-5 p-4 rounded-md border text-xs leading-relaxed flex items-start gap-3 ${
                  state.provider.mode === 'live_configured'
                    ? 'bg-[#F0FDF4] border-[#25A937]/40 text-[#1E822C]'
                    : state.provider.mode === 'unavailable'
                      ? 'bg-[#FEF2F2] border-[#B91C1C]/30 text-[#991B1B]'
                      : 'bg-[#FFF7F2] border-[#E7742B]/40 text-[#9A3412]'
                }`}
              >
                {state.provider.mode === 'live_configured' ? (
                  <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5" />
                ) : (
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                )}
                <div>
                  <p className="font-semibold">
                    Provider Status: {state.provider.displayName}
                  </p>
                  <p className="mt-0.5 opacity-90">
                    {state.provider.mode === 'live_configured'
                      ? `Live specialist verification active · Region: ${state.provider.processingRegion}.`
                      : state.provider.mode === 'unavailable'
                        ? 'No live specialist facial verification provider is configured. Production verification is fail-closed and will not substitute mock approvals.'
                        : 'Non-production development sandbox active. No external vendor (Smile ID / AWS Rekognition / Azure) is live-configured yet. Configure HTTPS provider credentials + DPA/DPIA before production.'}
                  </p>
                </div>
              </div>

              {/* Stage Summary Strip */}
              <div className="mt-5 pt-5 border-t border-[#E5E5E2] grid grid-cols-1 sm:grid-cols-3 gap-4 text-sm">
                <div>
                  <p className="text-xs text-[#5C5C58]">1. Student Accreditation</p>
                  <p className="mt-1">
                    <StatusText
                      tone={state.eligibilityGate.accreditationStatus === 'accredited' ? 'success' : 'warning'}
                      label={state.eligibilityGate.accreditationStatus.replace(/_/g, ' ')}
                    />
                  </p>
                </div>
                <div>
                  <p className="text-xs text-[#5C5C58]">2. Facial Verification</p>
                  <p className="mt-1">
                    <StatusText
                      tone={outcomeTone(state.verification.status)}
                      label={state.verification.status.replace(/_/g, ' ')}
                    />
                  </p>
                </div>
                <div>
                  <p className="text-xs text-[#5C5C58]">3. Voting Credential</p>
                  <p className="mt-1">
                    {state.credential.hasActive && state.credential.active ? (
                      <StatusText
                        tone="success"
                        label={`Active (${state.credential.active.publicCredentialId})`}
                      />
                    ) : (
                      <StatusText tone="neutral" label="Not Yet Issued" />
                    )}
                  </p>
                </div>
              </div>
            </section>

            {error && (
              <div className="p-4 text-sm text-[#B91C1C] bg-[#FEF2F2] border border-[#B91C1C]/30 rounded-lg no-print">
                {error}
              </div>
            )}
            {notice && (
              <div className="p-4 text-sm text-[#1E822C] bg-[#F0FDF4] border border-[#25A937]/30 rounded-lg no-print">
                {notice}
              </div>
            )}

            {/* ONE-TIME PLAINTEXT CREDENTIAL DISPLAY */}
            {issuedSecret && (
              <section className="bg-white border-2 border-[#25A937] rounded-lg p-6 sm:p-8 space-y-4">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2 text-[#1E822C] font-bold text-base">
                    <KeyRound className="w-5 h-5" />
                    Your Unique Voting Access Credential (Displayed Once)
                  </div>
                  <span className="font-mono text-xs text-[#5C5C58]">{issuedSecret.publicId}</span>
                </div>
                <p className="text-xs text-[#242424] leading-relaxed">
                  <strong>Important:</strong> Copy, download, or print this credential now. It is stored strictly as a salted, peppered cryptographic hash, is <strong>never</strong> emailed or sent by SMS, and <strong>cannot</strong> be viewed by administrators or displayed again after you leave this page.
                </p>
                {issuedSecret.replacedPublicId && (
                  <p className="text-xs text-[#92400E]">
                    Previous credential <span className="font-mono">{issuedSecret.replacedPublicId}</span> has been permanently revoked and will no longer authenticate.
                  </p>
                )}
                <div className="p-4 bg-[#F7F7F5] border border-[#E5E5E2] rounded-md text-center">
                  <code className="font-mono text-xl sm:text-2xl font-bold tracking-[0.18em] text-[#242424] select-all">
                    {issuedSecret.secret}
                  </code>
                </div>
                <div className="flex flex-wrap gap-2.5 no-print">
                  <button
                    type="button"
                    onClick={() => copySecret(issuedSecret.secret)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#242424] hover:bg-black rounded-md cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    {copied ? 'Copied to Clipboard' : 'Copy Credential'}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      downloadCredentialInstructions(
                        state.student.fullName,
                        state.student.matricNumber,
                        state.election.title,
                        issuedSecret.publicId,
                        issuedSecret.secret,
                        formatDateTime(issuedSecret.issuedAt)
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold border border-[#E5E5E2] bg-white hover:border-[#242424] rounded-md cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Download Instructions (.txt)
                  </button>
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium border border-[#E5E5E2] bg-white hover:border-[#242424] rounded-md cursor-pointer"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    Print Sheet
                  </button>
                  <button
                    type="button"
                    onClick={() => setIssuedSecret(null)}
                    className="ml-auto px-3 py-2 text-xs text-[#5C5C58] hover:text-[#242424] underline cursor-pointer"
                  >
                    I Have Saved It — Hide Now
                  </button>
                </div>
              </section>
            )}

            {/* STEP 1: ELIGIBILITY GATE */}
            {!state.eligibilityGate.allowed ? (
              <section className="bg-white border border-[#E5E5E2] rounded-lg p-6 sm:p-8 space-y-4">
                <div className="flex items-start gap-3">
                  <Lock className="w-5 h-5 text-[#5C5C58] shrink-0 mt-0.5" />
                  <div>
                    <h2 className="text-lg font-bold text-[#242424]">
                      Eligibility Gate Not Yet Met
                    </h2>
                    <ul className="mt-2 space-y-1 text-sm text-[#5C5C58] list-disc pl-5">
                      {state.eligibilityGate.reasons.map((r, i) => (
                        <li key={i}>{r}</li>
                      ))}
                    </ul>
                  </div>
                </div>
                {state.eligibilityGate.accreditationStatus === 'not_accredited' &&
                  state.student.isEligible &&
                  state.election.status === 'accreditation_open' && (
                    <div className="pt-2">
                      <button
                        type="button"
                        disabled={registeringAcc}
                        onClick={handleRegisterAccreditation}
                        className="px-5 py-2.5 text-sm font-semibold text-white bg-[#E7742B] hover:bg-[#CF621E] disabled:opacity-50 rounded-md cursor-pointer"
                      >
                        {registeringAcc
                          ? 'Verifying Against Official Register…'
                          : 'Complete Student Register Accreditation First'}
                      </button>
                      <p className="mt-1.5 text-xs text-[#5C5C58]">
                        Completing candidate registration alone never grants accreditation or a voting credential.
                      </p>
                    </div>
                  )}
              </section>
            ) : (
              <>
                {/* STEP 2: NDPA 2023 BIOMETRIC PRIVACY NOTICE */}
                <section className="bg-white border border-[#E5E5E2] rounded-lg p-6 sm:p-7 space-y-4">
                  <div className="flex items-baseline justify-between gap-2 border-b border-[#E5E5E2] pb-3">
                    <h2 className="text-base font-bold text-[#242424]">
                      Biometric Privacy Notice & Data Protection ({state.privacyNotice.version})
                    </h2>
                    <span className="font-mono text-[11px] text-[#5C5C58] tabular-nums">
                      Retention: {state.privacyNotice.retentionDays} days
                    </span>
                  </div>
                  <dl className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-3 text-xs">
                    <div>
                      <dt className="font-semibold text-[#242424]">Why facial verification is required</dt>
                      <dd className="text-[#5C5C58] mt-0.5 leading-relaxed">{state.privacyNotice.purpose}</dd>
                    </div>
                    <div>
                      <dt className="font-semibold text-[#242424]">What biometric information is processed</dt>
                      <dd className="text-[#5C5C58] mt-0.5 leading-relaxed">{state.privacyNotice.dataProcessed}</dd>
                    </div>
                    <div>
                      <dt className="font-semibold text-[#242424]">Processing provider & location</dt>
                      <dd className="text-[#5C5C58] mt-0.5 leading-relaxed">
                        {state.privacyNotice.providerDisplayName} · {state.privacyNotice.processingRegion}
                      </dd>
                    </div>
                    <div>
                      <dt className="font-semibold text-[#242424]">Template retention & storage</dt>
                      <dd className="text-[#5C5C58] mt-0.5 leading-relaxed">{state.privacyNotice.retentionPolicy}</dd>
                    </div>
                    <div>
                      <dt className="font-semibold text-[#242424]">Who can access verification records</dt>
                      <dd className="text-[#5C5C58] mt-0.5 leading-relaxed">{state.privacyNotice.accessControl}</dd>
                    </div>
                    <div>
                      <dt className="font-semibold text-[#242424]">Deletion & alternative process</dt>
                      <dd className="text-[#5C5C58] mt-0.5 leading-relaxed">{state.privacyNotice.alternativeProcess}</dd>
                    </div>
                  </dl>
                  <p className="text-[11px] text-[#5C5C58] bg-[#F7F7F5] border border-[#E5E5E2] rounded-md p-3">
                    {state.privacyNotice.legalAuthorizationNote}
                  </p>
                  <label className="flex items-start gap-2.5 text-xs text-[#242424] cursor-pointer pt-1">
                    <input
                      type="checkbox"
                      checked={privacyAck}
                      onChange={(e) => setPrivacyAck(e.target.checked)}
                      className="mt-0.5 accent-[#E7742B]"
                    />
                    <span>
                      I have read the biometric privacy notice, understand why live facial verification is used, how references are retained and deleted, and know that manual review is available if verification fails.
                    </span>
                  </label>
                </section>

                {/* STEP 3–6: FACIAL ENROLLMENT / RE-VERIFICATION */}
                <section className="bg-white border border-[#E5E5E2] rounded-lg p-6 sm:p-7 space-y-5">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-[#E5E5E2] pb-3">
                    <div>
                      <h2 className="text-base font-bold text-[#242424]">
                        {state.verification.enrolled
                          ? 'Facial Identity Verification — Enrolled'
                          : 'Step 2: Facial Enrollment & Liveness Check'}
                      </h2>
                      <p className="text-xs text-[#5C5C58] mt-0.5">
                        One-to-one verification only · Never searches across other students · Camera stops automatically when complete.
                      </p>
                    </div>
                    <StatusText
                      tone={outcomeTone(state.verification.status)}
                      label={state.verification.status.replace(/_/g, ' ')}
                    />
                  </div>

                  {state.verification.cooldownUntilIso && (
                    <div className="p-4 rounded-md bg-[#FEF2F2] border border-[#B91C1C]/30 text-xs text-[#991B1B]">
                      Temporary cooldown active until{' '}
                      <span className="font-mono">{formatDateTime(state.verification.cooldownUntilIso)}</span>{' '}
                      after repeated failed attempts. You are not permanently locked out — wait for the cooldown or submit a Manual Verification Review below.
                    </div>
                  )}

                  {state.verification.enrolled && !showRecovery ? (
                    <div className="p-4 bg-[#F0FDF4] border border-[#25A937]/30 rounded-md text-xs text-[#1E822C] space-y-1.5">
                      <p className="font-semibold flex items-center gap-1.5">
                        <CheckCircle2 className="w-4 h-4" />
                        Biometric Reference Enrolled (AES-256-GCM Encrypted Opaque Token)
                      </p>
                      <p>
                        Enrolled: <span className="font-mono">{formatDateTime(state.verification.enrolledAt)}</span> · Scheduled deletion:{' '}
                        <span className="font-mono">{formatDateTime(state.verification.retentionExpiresAt)}</span>
                      </p>
                      <div className="pt-1 flex flex-wrap gap-4">
                        <button
                          type="button"
                          onClick={() => setShowDeleteBio((v) => !v)}
                          className="inline-flex items-center gap-1 text-[#991B1B] underline cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Request Biometric Reference Deletion
                        </button>
                      </div>
                    </div>
                  ) : state.verification.manualReviewApproved ? (
                    <div className="p-4 bg-[#F0FDF4] border border-[#25A937]/30 rounded-md text-xs text-[#1E822C]">
                      <strong>Manual Verification Review Approved:</strong> An authorized Election Officer approved your fallback verification. You may now issue your voting credential below.
                    </div>
                  ) : null}

                  {/* Active Capture Console (for enrollment OR credential recovery re-verification) */}
                  {(!state.verification.enrolled || showRecovery) && !state.verification.manualReviewApproved && (
                    <div className="space-y-4">
                      {!sessionId ? (
                        <div className="space-y-3">
                          <div className="p-4 bg-[#F7F7F5] border border-[#E5E5E2] rounded-md text-xs text-[#5C5C58] space-y-1">
                            <p className="font-semibold text-[#242424]">Before requesting camera access:</p>
                            <p>• Stand in even, well-lit conditions facing the light source (avoid backlight).</p>
                            <p>• Remove sunglasses or face coverings that obscure facial geometry.</p>
                            <p>• Printed photos, phone screens, and prerecorded video replays are rejected by specialist liveness checks.</p>
                            <p>• Only one capture session can run at a time; your camera stops automatically after submission.</p>
                          </div>
                          <button
                            type="button"
                            disabled={!privacyAck || sessionBusy || Boolean(state.verification.cooldownUntilIso)}
                            onClick={() =>
                              handleStartSession(showRecovery ? 'credential_recovery' : 'enrollment')
                            }
                            className="px-5 py-2.5 text-sm font-semibold text-white bg-[#E7742B] hover:bg-[#CF621E] disabled:opacity-50 rounded-md cursor-pointer"
                          >
                            {sessionBusy
                              ? 'Initializing Verification Session…'
                              : showRecovery
                                ? 'Start Fresh 1:1 Facial Re-Verification'
                                : 'Start Facial Verification Session'}
                          </button>
                        </div>
                      ) : (
                        <div className="p-5 bg-[#F7F7F5] border border-[#E5E5E2] rounded-lg space-y-4">
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="font-semibold text-[#242424]">
                              Active Session: <span className="font-mono">{sessionRef}</span>
                            </span>
                            <span className="text-[#5C5C58]">
                              Purpose: {sessionPurpose.replace(/_/g, ' ')}
                            </span>
                          </div>

                          {cameraActive && (
                            <div className="overflow-hidden rounded-md border border-[#E5E5E2] bg-black max-w-xs aspect-[4/3]">
                              <video
                                ref={videoRef}
                                autoPlay
                                playsInline
                                muted
                                className="w-full h-full object-cover"
                              />
                            </div>
                          )}

                          {cameraError && (
                            <p className="text-xs text-[#B91C1C] bg-[#FEF2F2] border border-[#B91C1C]/30 rounded p-3">
                              {cameraError}
                            </p>
                          )}

                          <div className="flex flex-wrap items-center gap-2.5">
                            {!cameraActive ? (
                              <button
                                type="button"
                                onClick={startCamera}
                                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-white border border-[#E5E5E2] hover:border-[#242424] rounded-md cursor-pointer"
                              >
                                <Camera className="w-3.5 h-3.5" />
                                Allow Camera & Preview
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={sessionBusy}
                                onClick={() => handleSubmitCapture(`LIVE_CAM_${Date.now()}`)}
                                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#25A937] hover:bg-[#1E8A2D] disabled:opacity-50 rounded-md cursor-pointer"
                              >
                                <Check className="w-3.5 h-3.5" />
                                Submit Live Camera Check
                              </button>
                            )}

                            {state.provider.mode === 'sandbox_dev_only' && (
                              <>
                                <button
                                  type="button"
                                  disabled={sessionBusy}
                                  onClick={() => handleSubmitCapture(`LIVE_SANDBOX_${Date.now()}`)}
                                  className="px-3.5 py-2 text-xs font-semibold text-white bg-[#242424] hover:bg-black disabled:opacity-50 rounded-md cursor-pointer"
                                >
                                  Sandbox Pass (Dev Only)
                                </button>
                                <button
                                  type="button"
                                  disabled={sessionBusy}
                                  onClick={() => handleSubmitCapture('FAIL_LIVENESS_SPOOF')}
                                  className="px-2.5 py-2 text-xs text-[#5C5C58] hover:text-[#B91C1C] underline cursor-pointer"
                                >
                                  Test Liveness Fail
                                </button>
                                {sessionPurpose === 'credential_recovery' && (
                                  <button
                                    type="button"
                                    disabled={sessionBusy}
                                    onClick={() => handleSubmitCapture('FAIL_MISMATCH_1TO1')}
                                    className="px-2.5 py-2 text-xs text-[#5C5C58] hover:text-[#B91C1C] underline cursor-pointer"
                                  >
                                    Test Face Mismatch
                                  </button>
                                )}
                                <button
                                  type="button"
                                  disabled={sessionBusy}
                                  onClick={() => handleSubmitCapture('FAIL_UNAVAILABLE_503')}
                                  className="px-2.5 py-2 text-xs text-[#5C5C58] hover:text-[#92400E] underline cursor-pointer"
                                >
                                  Test Provider Unavailable
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {latestOutcome && (
                    <div className="p-3.5 bg-[#F7F7F5] border border-[#E5E5E2] rounded-md text-xs flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-mono text-[#242424]">{latestOutcome.sessionReference}</span> · Liveness:{' '}
                        <strong>{latestOutcome.livenessOutcome}</strong> · Match:{' '}
                        <strong>{latestOutcome.matchOutcome}</strong>
                        {latestOutcome.failureCategory ? ` · Category: ${latestOutcome.failureCategory}` : ''}
                      </div>
                      <StatusText
                        tone={outcomeTone(latestOutcome.overallStatus)}
                        label={latestOutcome.overallStatus.replace(/_/g, ' ')}
                      />
                    </div>
                  )}

                  {/* Delete Biometric Form */}
                  {showDeleteBio && (
                    <form
                      onSubmit={handleDeleteBiometric}
                      className="p-4 bg-[#FEF2F2] border border-[#B91C1C]/30 rounded-md space-y-3"
                    >
                      <p className="text-xs font-semibold text-[#991B1B]">
                        Confirm Biometric Reference Deletion (NDPA 2023)
                      </p>
                      <textarea
                        required
                        minLength={8}
                        rows={2}
                        value={deleteReason}
                        onChange={(e) => setDeleteReason(e.target.value)}
                        placeholder="State reason for deleting your enrolled biometric reference token…"
                        className="w-full px-3 py-2 text-xs bg-white border border-[#E5E5E2] rounded-md"
                      />
                      <div className="flex gap-2">
                        <button
                          type="submit"
                          disabled={deletingBio}
                          className="px-3.5 py-1.5 text-xs font-semibold text-white bg-[#B91C1C] rounded-md cursor-pointer"
                        >
                          {deletingBio ? 'Deleting…' : 'Delete My Reference'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowDeleteBio(false)}
                          className="px-3 py-1.5 text-xs border border-[#E5E5E2] bg-white rounded-md cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    </form>
                  )}

                  {/* Manual Verification Review Fallback */}
                  <div className="pt-2 border-t border-[#E5E5E2] flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="text-[#5C5C58]">
                      Failed attempts: <span className="font-mono tabular-nums">{state.verification.failedAttempts} / {state.verification.maxAttempts}</span>
                      {' · '}Unable to complete camera verification?
                    </span>
                    {state.verification.pendingManualReview ? (
                      <StatusText tone="warning" label={`Manual Review Pending (${state.verification.pendingManualReview.id})`} />
                    ) : (
                      <button
                        type="button"
                        onClick={() => setShowManualForm((v) => !v)}
                        className="font-medium text-[#E7742B] hover:underline cursor-pointer"
                      >
                        Request Manual Verification Review
                      </button>
                    )}
                  </div>

                  {showManualForm && (
                    <form
                      onSubmit={handleManualReviewSubmit}
                      className="p-4 bg-[#F7F7F5] border border-[#E5E5E2] rounded-md space-y-3"
                    >
                      <p className="text-xs font-semibold text-[#242424]">
                        Manual Identity Verification Assistance Request
                      </p>
                      <textarea
                        required
                        minLength={12}
                        rows={3}
                        value={manualReason}
                        onChange={(e) => setManualReason(e.target.value)}
                        placeholder="Explain your camera, lighting, accessibility, or verification issue (min 12 characters)…"
                        className="w-full px-3 py-2 text-xs bg-white border border-[#E5E5E2] rounded-md"
                      />
                      <div className="flex gap-2">
                        <button
                          type="submit"
                          disabled={submittingManual}
                          className="px-4 py-2 text-xs font-semibold text-white bg-[#242424] rounded-md cursor-pointer"
                        >
                          {submittingManual ? 'Submitting…' : 'Submit Review Request'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowManualForm(false)}
                          className="px-3 py-2 text-xs border border-[#E5E5E2] bg-white rounded-md cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    </form>
                  )}
                </section>

                {/* SECURE VOTING CREDENTIAL ISSUANCE & RECOVERY */}
                <section className="bg-white border border-[#E5E5E2] rounded-lg p-6 sm:p-7 space-y-5">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-[#E5E5E2] pb-3">
                    <div>
                      <h2 className="text-base font-bold text-[#242424]">
                        Step 3: Voting Credential & Secure Recovery
                      </h2>
                      <p className="text-xs text-[#5C5C58] mt-0.5">
                        CSPRNG 80-bit entropy · Salted scrypt hash only · Strictly one active credential per election.
                      </p>
                    </div>
                    {state.credential.active && (
                      <span className="font-mono text-xs text-[#242424]">
                        {state.credential.active.publicCredentialId}
                      </span>
                    )}
                  </div>

                  {!state.credential.serviceConfigured && (
                    <div className="flex items-start gap-2.5 p-4 border border-[#E7742B] bg-[#FFF7F2] rounded-md text-xs text-[#242424]">
                      <ShieldAlert className="w-4 h-4 text-[#C85A17] shrink-0 mt-0.5" />
                      <div>
                        <p className="font-semibold">Voting Credential Issuance Temporarily Disabled</p>
                        <p className="text-[#5C5C58] mt-0.5">
                          The server administrator has not yet configured the required <code className="font-mono text-[#242424]">VOTING_CODE_PEPPER</code> cryptographic secret. Public election pages, candidate profiles, and accreditation checks remain active, while credential generation and recovery fail closed until configured.
                        </p>
                      </div>
                    </div>
                  )}

                  {state.credential.canIssue ? (
                    <div className="space-y-3">
                      <p className="text-sm text-[#5C5C58]">
                        Your identity verification requirements are complete. Generate your unique voting access credential now. It will be shown <strong>once</strong>.
                      </p>
                      <button
                        type="button"
                        disabled={issuingCred || !state.credential.serviceConfigured}
                        onClick={handleIssueCredential}
                        className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-[#25A937] hover:bg-[#1E8A2D] disabled:opacity-50 rounded-md cursor-pointer"
                      >
                        <KeyRound className="w-4 h-4" />
                        {issuingCred ? 'Generating Cryptographic Credential…' : 'Generate My Voting Credential'}
                      </button>
                    </div>
                  ) : state.credential.active ? (
                    <div className="space-y-4">
                      <dl className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs p-4 bg-[#F7F7F5] border border-[#E5E5E2] rounded-md">
                        <div>
                          <dt className="text-[#5C5C58]">Public Reference</dt>
                          <dd className="font-mono font-semibold text-[#242424] mt-0.5">
                            {state.credential.active.publicCredentialId}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[#5C5C58]">Status</dt>
                          <dd className="mt-0.5">
                            <StatusText tone="success" label={state.credential.active.status} />
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[#5C5C58]">Issued At</dt>
                          <dd className="font-mono text-[#242424] mt-0.5">
                            {formatDateTime(state.credential.active.issuedAt)}
                          </dd>
                        </div>
                      </dl>

                      <div className="flex flex-wrap items-center gap-3">
                        <button
                          type="button"
                          onClick={() => onNavigate({ page: 'vote-authenticate' })}
                          className="px-4 py-2 text-xs font-semibold text-white bg-[#E7742B] hover:bg-[#CF621E] rounded-md cursor-pointer"
                        >
                          Proceed to Election-Day Auth (/vote/authenticate)
                        </button>
                        <button
                          type="button"
                          disabled={!state.credential.serviceConfigured}
                          onClick={() => setShowRecovery((v) => !v)}
                          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium border border-[#E5E5E2] hover:border-[#242424] disabled:opacity-50 disabled:cursor-not-allowed rounded-md cursor-pointer"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                          {showRecovery ? 'Close Recovery Flow' : 'Lost Credential? Recover & Rotate'}
                        </button>
                      </div>

                      {showRecovery && (
                        <form
                          onSubmit={handleRecoverCredential}
                          className="p-5 border border-[#E7742B]/40 bg-[#FFF7F2] rounded-lg space-y-4"
                        >
                          <div className="flex items-start gap-2.5">
                            <ShieldAlert className="w-4 h-4 text-[#C85A17] shrink-0 mt-0.5" />
                            <div className="text-xs text-[#242424]">
                              <p className="font-bold">Secure Credential Recovery & Old Credential Revocation</p>
                              <p className="text-[#5C5C58] mt-0.5">
                                Matriculation number alone is never sufficient. Complete a fresh 1:1 facial re-verification above (or obtain Election Officer recovery authorization), then confirm permanent revocation of{' '}
                                <span className="font-mono">{state.credential.active.publicCredentialId}</span>.
                              </p>
                            </div>
                          </div>

                          <div className="text-xs">
                            Identity re-verification status:{' '}
                            {recoveryVerifiedSessionId ? (
                              <StatusText tone="success" label="Fresh 1:1 Facial Check Passed" />
                            ) : state.verification.recoveryAuthorizedByOfficer ? (
                              <StatusText tone="success" label="Officer Recovery Authorization Active" />
                            ) : (
                              <StatusText tone="warning" label="Start Fresh 1:1 Check in Step 2 Above" />
                            )}
                          </div>

                          <div>
                            <label className="block text-xs font-medium text-[#242424] mb-1">
                              Reason for credential recovery
                            </label>
                            <input
                              required
                              minLength={8}
                              value={recoveryReason}
                              onChange={(e) => setRecoveryReason(e.target.value)}
                              placeholder="e.g., Lost saved copy after switching phone"
                              className="w-full px-3 py-2 text-xs bg-white border border-[#E5E5E2] rounded-md"
                            />
                          </div>

                          <label className="flex items-start gap-2 text-xs text-[#242424] cursor-pointer">
                            <input
                              type="checkbox"
                              checked={confirmRevokeOld}
                              onChange={(e) => setConfirmRevokeOld(e.target.checked)}
                              className="mt-0.5 accent-[#E7742B]"
                            />
                            <span>
                              I confirm that my previous voting credential should be permanently revoked and replaced with a new one.
                            </span>
                          </label>

                          <button
                            type="submit"
                            disabled={
                              !state.credential.serviceConfigured ||
                              recovering ||
                              !confirmRevokeOld ||
                              recoveryReason.trim().length < 8 ||
                              (!recoveryVerifiedSessionId && !state.verification.recoveryAuthorizedByOfficer)
                            }
                            className="px-4 py-2 text-xs font-semibold text-white bg-[#242424] hover:bg-black disabled:opacity-50 rounded-md cursor-pointer"
                          >
                            {recovering ? 'Revoking & Issuing Replacement…' : 'Revoke Old & Issue Replacement Credential'}
                          </button>
                        </form>
                      )}
                    </div>
                  ) : (
                    <p className="text-xs text-[#5C5C58]">
                      Complete facial identity verification above (or receive manual review approval) to unlock voting credential generation.
                    </p>
                  )}

                  {state.credential.history.length > 0 && (
                    <div className="pt-4 border-t border-[#E5E5E2]">
                      <h3 className="text-xs font-semibold text-[#242424] mb-2">Credential Lifecycle History</h3>
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs border-collapse">
                          <thead>
                            <tr className="border-b border-[#E5E5E2] text-[#5C5C58]">
                              <th className="py-2 pr-4 font-medium">Reference</th>
                              <th className="py-2 pr-4 font-medium">Status</th>
                              <th className="py-2 pr-4 font-medium">Issued</th>
                              <th className="py-2 font-medium">Notes</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#E5E5E2]">
                            {state.credential.history.map((c) => (
                              <tr key={c.publicCredentialId}>
                                <td className="py-2 pr-4 font-mono">{c.publicCredentialId}</td>
                                <td className="py-2 pr-4">
                                  <StatusText
                                    tone={c.status === 'active' ? 'success' : c.status === 'revoked' ? 'danger' : 'warning'}
                                    label={c.status}
                                  />
                                </td>
                                <td className="py-2 pr-4 font-mono tabular-nums">{formatDateTime(c.issuedAt)}</td>
                                <td className="py-2 text-[#5C5C58]">
                                  {c.revokedReason || c.suspendedReason || (c.replacesPublicCredentialId ? `Replaced ${c.replacesPublicCredentialId}` : 'Active — unredeemed')}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </section>
              </>
            )}
          </>
        )}
      </main>
    </div>
  );
}
