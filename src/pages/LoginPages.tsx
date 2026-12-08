import { CheckCircle2, KeyRound, Lock, Mail, Search, ShieldCheck, UserPlus } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useState } from 'react';
import { NuesaLogo } from '../components/Brand.tsx';
import {
  EASE_OUT_EXPO,
  HeroEntrance,
  SPRING_SNAPPY,
  TIMINGS,
} from '../components/MotionPrimitives.tsx';
import type { AppRoute } from '../components/PublicLayout.tsx';
import { RegistrationCountdown } from '../components/RegistrationCountdown.tsx';
import { apiFetch, setSessionToken } from '../lib/api.ts';
import type { AuthSessionUser, Department, Election } from '../shared/types.ts';

interface LoginProps {
  onSuccess: (user: AuthSessionUser) => void;
  onNavigate: (next: AppRoute) => void;
}

interface RegisterLookupResult {
  found: boolean;
  alreadyRegistered: boolean;
  official: {
    fullName: string;
    matricNumber: string;
    departmentId: string;
    departmentCode: string;
    departmentName: string;
    academicLevel: number;
    academicSession: string;
    studentStatus: string;
  } | null;
}

const REMEMBERED_STUDENT_KEY = 'deptvote_remembered_student_id_v1';
const REMEMBERED_ADMIN_KEY = 'deptvote_remembered_admin_email_v1';

function readRememberedStudent(): {
  idType: 'matric' | 'email';
  matric: string;
  email: string;
} | null {
  try {
    const raw = window.localStorage.getItem(REMEMBERED_STUDENT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { idType?: string; matric?: string; email?: string };
    return {
      idType: parsed.idType === 'email' ? 'email' : 'matric',
      matric: typeof parsed.matric === 'string' ? parsed.matric : '',
      email: typeof parsed.email === 'string' ? parsed.email : '',
    };
  } catch {
    return null;
  }
}

export function StudentOrCandidateLoginPage({
  mode,
  onSuccess,
  onNavigate,
}: LoginProps & { mode: 'student' | 'candidate' }) {
  const [remembered] = useState(() => readRememberedStudent());
  const [authTab, setAuthTab] = useState<'login' | 'signup' | 'recovery'>('login');
  const [loginMethod, setLoginMethod] = useState<'password' | 'otp'>('password');
  const [loginIdType, setLoginIdType] = useState<'matric' | 'email'>(
    remembered?.idType ?? 'matric'
  );
  const [rememberId, setRememberId] = useState(true);

  // Shared / Login state
  const [email, setEmail] = useState(remembered?.email ?? '');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [otpChannel, setOtpChannel] = useState<'email' | 'sms'>('email');
  const [otpCode, setOtpCode] = useState('');
  const [otpRequested, setOtpRequested] = useState(false);

  // Registration state
  const [matricNumber, setMatricNumber] = useState(remembered?.matric ?? '');
  const [phone, setPhone] = useState('');
  const [lookupResult, setLookupResult] = useState<RegisterLookupResult | null>(null);
  const [lookupLoading, setLookupLoading] = useState(false);
  const [selfFullName, setSelfFullName] = useState('');
  const [selfDepartmentId, setSelfDepartmentId] = useState('');
  const [selfAcademicLevel, setSelfAcademicLevel] = useState('');
  const [departments, setDepartments] = useState<Department[]>([]);
  const [regOpensAt, setRegOpensAt] = useState<string | null>(null);
  const [regClosesAt, setRegClosesAt] = useState<string | null>(null);
  const [serverTimeIso, setServerTimeIso] = useState<string | undefined>(undefined);
  const [emailAvailable, setEmailAvailable] = useState<boolean>(true);
  const [smsAvailable, setSmsAvailable] = useState<boolean>(true);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const isStudent = mode === 'student';

  useEffect(() => {
    apiFetch<{
      departments: Department[];
      activeElection?: Election | null;
      serverTimeIso?: string;
      notificationChannels?: { emailAvailable: boolean; smsAvailable: boolean };
    }>('/api/public/overview')
      .then((res) => {
        if (res.departments?.length) {
          setDepartments(res.departments);
        }
        const opens =
          mode === 'candidate'
            ? res.activeElection?.candidateRegOpensAt
            : res.activeElection?.accreditationOpensAt ||
              res.activeElection?.candidateRegOpensAt;
        const closes =
          mode === 'candidate'
            ? res.activeElection?.candidateRegClosesAt
            : res.activeElection?.accreditationClosesAt ||
              res.activeElection?.candidateRegClosesAt;
        if (opens) setRegOpensAt(opens);
        if (closes) setRegClosesAt(closes);
        if (res.serverTimeIso) setServerTimeIso(res.serverTimeIso);
        if (typeof res.notificationChannels?.emailAvailable === 'boolean') {
          setEmailAvailable(res.notificationChannels.emailAvailable);
        }
        if (typeof res.notificationChannels?.smsAvailable === 'boolean') {
          setSmsAvailable(res.notificationChannels.smsAvailable);
        }
      })
      .catch(() => undefined);
  }, [mode]);

  const resetMessages = () => {
    setError(null);
    setNotice(null);
  };

  const handleLookupRegister = async () => {
    const cleaned = matricNumber.trim().toUpperCase();
    if (!/^ENG\/(COE|CHE|AGE|CIE|MEE|EEE)\/\d{4}\/\d{2,6}$/.test(cleaned)) {
      setError(
        'Invalid matric number format. Use ENG/COE/YEAR/NUMBER, ENG/CHE/YEAR/NUMBER, ENG/AGE/YEAR/NUMBER, ENG/CIE/YEAR/NUMBER, or ENG/MEE/YEAR/NUMBER.'
      );
      return;
    }
    resetMessages();
    setLookupLoading(true);
    try {
      const res = await apiFetch<RegisterLookupResult>(
        `/api/auth/register/lookup?matricNumber=${encodeURIComponent(cleaned)}`
      );
      setLookupResult(res);
      if (!res.found) {
        setNotice(
          'Not yet pre-loaded on the register. Complete your registration below and the Election Committee will verify and approve your account.'
        );
      } else if (res.alreadyRegistered) {
        setNotice('An account already exists for this matriculation number. Switch to Sign In or Account Recovery.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to check official register.');
    } finally {
      setLookupLoading(false);
    }
  };

  const handleRequestOtp = async (purpose: 'login' | 'password_recovery') => {
    if (otpChannel === 'email' && !emailAvailable) {
      setError(
        'Email OTP delivery is not configured on this server yet. Please sign in with your password or contact the Election Committee for assistance.'
      );
      return;
    }
    if (otpChannel === 'sms' && !smsAvailable) {
      setError('SMS delivery is not configured on this server. Please select Email OTP instead.');
      return;
    }
    if (!email.trim()) {
      setError('Enter your registered email address first.');
      return;
    }
    resetMessages();
    setLoading(true);
    try {
      const res = await apiFetch<{
        sent: boolean;
        message: string;
      }>('/api/auth/student/otp/request', {
        method: 'POST',
        body: { email: email.trim(), channel: otpChannel, purpose },
      });
      if (!res.sent) {
        setError(res.message || 'Email delivery was not confirmed by the email provider.');
        return;
      }
      setOtpRequested(true);
      setNotice(res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send verification code.');
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();

    if (authTab === 'signup') {
      if (password.length < 8) {
        setError('Password must be at least 8 characters.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match.');
        return;
      }
      setLoading(true);
      try {
        const endpoint = isStudent ? '/api/auth/student/register' : '/api/auth/candidate/register';
        const res = await apiFetch<{ token: string; user: AuthSessionUser }>(endpoint, {
          method: 'POST',
          body: {
            matricNumber: matricNumber.trim(),
            email: email.trim(),
            password,
            phone: phone.trim() || undefined,
            fullName: selfFullName.trim() || undefined,
            departmentId: selfDepartmentId || undefined,
            academicLevel: selfAcademicLevel ? Number(selfAcademicLevel) : undefined,
          },
        });
        try {
          if (rememberId) {
            window.localStorage.setItem(
              REMEMBERED_STUDENT_KEY,
              JSON.stringify({
                idType: 'matric',
                matric: matricNumber.trim().toUpperCase(),
                email: email.trim(),
              })
            );
          }
        } catch {
          // ignore storage quota/privacy mode errors
        }
        setSessionToken(res.token);
        onSuccess(res.user);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to register student account.');
      } finally {
        setLoading(false);
      }
      return;
    }

    if (authTab === 'recovery') {
      if (password.length < 8) {
        setError('New password must be at least 8 characters.');
        return;
      }
      if (password !== confirmPassword) {
        setError('New passwords do not match.');
        return;
      }
      setLoading(true);
      try {
        const res = await apiFetch<{ verified: boolean; message: string }>(
          '/api/auth/student/otp/verify',
          {
            method: 'POST',
            body: {
              email: email.trim(),
              purpose: 'password_recovery',
              otpCode: otpCode.trim(),
              newPassword: password,
              kind: mode,
            },
          }
        );
        setAuthTab('login');
        setLoginMethod('password');
        setOtpCode('');
        setOtpRequested(false);
        setPassword('');
        setConfirmPassword('');
        setNotice(res.message || 'Password updated. Sign in with your new password.');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to reset password.');
      } finally {
        setLoading(false);
      }
      return;
    }

    // Login tab
    setLoading(true);
    try {
      if (loginMethod === 'otp') {
        const res = await apiFetch<{ token?: string; user?: AuthSessionUser; message: string }>(
          '/api/auth/student/otp/verify',
          {
            method: 'POST',
            body: {
              email: email.trim(),
              purpose: 'login',
              otpCode: otpCode.trim(),
              kind: mode,
            },
          }
        );
        if (!res.token || !res.user) {
          throw new Error(res.message || 'Verification failed.');
        }
        try {
          if (rememberId) {
            window.localStorage.setItem(
              REMEMBERED_STUDENT_KEY,
              JSON.stringify({
                idType: 'email',
                matric: matricNumber.trim().toUpperCase(),
                email: email.trim(),
              })
            );
          } else {
            window.localStorage.removeItem(REMEMBERED_STUDENT_KEY);
          }
        } catch {
          // ignore storage errors
        }
        setSessionToken(res.token);
        onSuccess(res.user);
      } else {
        const endpoint = isStudent ? '/api/auth/student/login' : '/api/auth/candidate/login';
        const loginPayload =
          loginIdType === 'matric'
            ? {
                matricNumber: matricNumber.trim().toUpperCase(),
                password,
                otpCode: otpCode.trim() || undefined,
              }
            : {
                email: email.trim(),
                password,
                otpCode: otpCode.trim() || undefined,
              };
        const res = await apiFetch<{ token: string; user: AuthSessionUser }>(endpoint, {
          method: 'POST',
          body: loginPayload,
        });
        try {
          if (rememberId) {
            window.localStorage.setItem(
              REMEMBERED_STUDENT_KEY,
              JSON.stringify({
                idType: loginIdType,
                matric: matricNumber.trim().toUpperCase(),
                email: email.trim(),
              })
            );
          } else {
            window.localStorage.removeItem(REMEMBERED_STUDENT_KEY);
          }
        } catch {
          // ignore storage errors
        }
        setSessionToken(res.token);
        onSuccess(res.user);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid email address or password.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="bg-editorial-auth min-h-[calc(100vh-140px)] py-10 sm:py-16">
      <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-start">
        {/* Desktop Editorial Institutional Panel */}
        <HeroEntrance
          delay={0}
          y={16}
          className="hidden lg:flex lg:col-span-5 flex-col justify-between space-y-8 pt-6"
        >
          <div className="space-y-5">
            <div className="flex items-center gap-3">
              <NuesaLogo size={44} />
              <div>
                <p className="font-display text-sm font-bold text-nuesa-charcoal">DEPT-VOTE</p>
                <p className="text-xs text-nuesa-muted">NUESA · Federal University Wukari</p>
              </div>
            </div>

            <p className="text-xs font-mono uppercase tracking-[0.12em] text-nuesa-orange font-semibold pt-2">
              {isStudent ? 'Verified Voter Access' : 'Candidate Nomination Portal'}
            </p>
            <h2 className="font-display text-3xl font-bold tracking-[-0.03em] text-nuesa-charcoal leading-[1.12]">
              {isStudent
                ? 'One verified student. One secret ballot.'
                : 'Submit your nomination and manifesto.'}
            </h2>
            <p className="text-sm text-nuesa-muted leading-relaxed">
              {isStudent
                ? 'Authenticate with your matriculation number or registered email to check committee approval status, verify your contact channel, and cast your anonymous ballot when voting opens.'
                : 'Candidate registration and screening are managed independently from voter accreditation. Submit your official portrait, biography, and manifesto before the nomination deadline.'}
            </p>
          </div>

          <div className="space-y-3 border-t border-nuesa-border pt-6 text-xs text-nuesa-muted">
            <div className="flex items-start gap-2.5">
              <CheckCircle2 className="w-4 h-4 text-nuesa-green shrink-0 mt-0.5" />
              <span>Official faculty register verification and officer review</span>
            </div>
            <div className="flex items-start gap-2.5">
              <ShieldCheck className="w-4 h-4 text-nuesa-green shrink-0 mt-0.5" />
              <span>Student identity strictly detached from anonymous ballot storage</span>
            </div>
            <div className="flex items-start gap-2.5">
              <Lock className="w-4 h-4 text-nuesa-orange shrink-0 mt-0.5" />
              <span>Passwords and OTP codes stored only as salted cryptographic hashes</span>
            </div>
          </div>
        </HeroEntrance>

        {/* Auth Card */}
        <HeroEntrance delay={0.06} y={18} className="lg:col-span-7 w-full max-w-lg mx-auto lg:max-w-none">
          <div className="editorial-card rounded-[var(--radius-panel)] p-6 sm:p-8 space-y-5">
            <div className="space-y-2 text-center lg:text-left">
              <div className="flex justify-center lg:hidden">
                <NuesaLogo size={48} />
              </div>
              <h1 className="text-2xl sm:text-[1.75rem] font-bold tracking-[-0.025em] text-nuesa-charcoal">
                {authTab === 'signup'
                  ? isStudent
                    ? 'Student Account Registration'
                    : 'Candidate Account Registration'
                  : authTab === 'recovery'
                    ? 'Account Recovery'
                    : isStudent
                      ? 'Student / Voter Sign In'
                      : 'Candidate Portal Sign In'}
              </h1>
              <p className="text-xs sm:text-[13px] text-nuesa-muted leading-relaxed">
                {authTab === 'signup'
                  ? 'Register with your official matriculation number, any valid email address, and a secure password. Accounts require Election Committee approval before voting.'
                  : authTab === 'recovery'
                    ? 'Request a 6-digit one-time verification code to reset your account password securely.'
                    : isStudent
                      ? 'Sign in with your matriculation number (e.g. ENG/COE/2023/001) or registered email and password.'
                      : 'Candidate nomination is separate from voter approval. Sign in with your registered student account.'}
              </p>
            </div>

            {/* Segmented Sign In / Register Tabs with animated layoutId pill */}
            <div className="grid grid-cols-2 border border-nuesa-border rounded-xl p-1 bg-nuesa-surface">
              <button
                type="button"
                onClick={() => {
                  setAuthTab('login');
                  resetMessages();
                }}
                className={`relative min-h-[40px] text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                  authTab === 'login'
                    ? 'text-nuesa-charcoal'
                    : 'text-nuesa-muted hover:text-nuesa-charcoal'
                }`}
              >
                {authTab === 'login' && (
                  <motion.span
                    layoutId={`auth-tab-${mode}`}
                    transition={SPRING_SNAPPY}
                    className="absolute inset-0 bg-white rounded-lg shadow-xs border border-nuesa-border/70"
                  />
                )}
                <span className="relative z-10">Sign In</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setAuthTab('signup');
                  resetMessages();
                }}
                className={`relative min-h-[40px] text-xs font-semibold rounded-lg transition-colors cursor-pointer inline-flex items-center justify-center gap-1.5 ${
                  authTab === 'signup'
                    ? 'text-nuesa-charcoal'
                    : 'text-nuesa-muted hover:text-nuesa-charcoal'
                }`}
              >
                {authTab === 'signup' && (
                  <motion.span
                    layoutId={`auth-tab-${mode}`}
                    transition={SPRING_SNAPPY}
                    className="absolute inset-0 bg-white rounded-lg shadow-xs border border-nuesa-border/70"
                  />
                )}
                <span className="relative z-10 inline-flex items-center gap-1.5">
                  <UserPlus className="w-3.5 h-3.5" />
                  Register
                </span>
              </button>
            </div>

            {regClosesAt && (
              <RegistrationCountdown
                kind="registration"
                opensAtIso={regOpensAt ?? undefined}
                closesAtIso={regClosesAt}
                serverTimeIso={serverTimeIso}
                variant="compact"
              />
            )}

            <AnimatePresence initial={false}>
              {error && (
                <motion.div
                  key="auth-error"
                  initial={{ opacity: 0, y: -6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={{ duration: TIMINGS.fast, ease: EASE_OUT_EXPO }}
                  className="p-3.5 text-xs text-[#B91C1C] bg-[#FEF2F2] border border-[#B91C1C]/30 rounded-xl"
                >
                  {error}
                </motion.div>
              )}
              {notice && (
                <motion.div
                  key="auth-notice"
                  initial={{ opacity: 0, y: -6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={{ duration: TIMINGS.fast, ease: EASE_OUT_EXPO }}
                  className="p-3.5 text-xs text-[#1E822C] bg-nuesa-green-tint border border-nuesa-green/40 rounded-xl"
                >
                  <p>{notice}</p>
                </motion.div>
              )}
            </AnimatePresence>

            <form onSubmit={handleSubmit} className="space-y-4">
              {authTab === 'signup' && (
                <>
                  <div>
                    <label className="block text-xs font-medium text-nuesa-charcoal mb-1.5">
                      Official Matriculation Number
                    </label>
                    <div className="flex gap-2">
                      <input
                        required
                        value={matricNumber}
                        onChange={(e) => {
                          const val = e.target.value;
                          setMatricNumber(val);
                          setLookupResult(null);
                          const codeMatch = val.trim().toUpperCase().match(/^ENG\/([A-Z]{3})\//);
                          if (codeMatch && !selfDepartmentId) {
                            const matchedDept = departments.find(
                              (d) => d.code.toUpperCase() === codeMatch[1]
                            );
                            if (matchedDept) setSelfDepartmentId(matchedDept.id);
                          }
                        }}
                        placeholder="e.g. ENG/COE/2023/001"
                        pattern="^[Ee][Nn][Gg]/([Cc][Oo][Ee]|[Cc][Hh][Ee]|[Aa][Gg][Ee]|[Cc][Ii][Ee]|[Mm][Ee][Ee]|[Ee][Ee][Ee])/\d{4}/\d{2,6}$"
                        className="flex-1 px-3.5 min-h-[44px] text-sm font-mono uppercase border border-nuesa-border rounded-[var(--radius-control)] focus:border-nuesa-orange transition-colors"
                      />
                      <button
                        type="button"
                        onClick={handleLookupRegister}
                        disabled={lookupLoading}
                        className="px-3.5 min-h-[44px] text-xs font-semibold border border-nuesa-border bg-nuesa-surface hover:bg-[#EFEFED] text-nuesa-charcoal rounded-[var(--radius-control)] inline-flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
                      >
                        <Search className="w-3.5 h-3.5" />
                        {lookupLoading ? 'Checking…' : 'Check'}
                      </button>
                    </div>
                    <p className="text-[11px] text-nuesa-muted mt-1.5 font-mono leading-relaxed">
                      Patterns: ENG/COE/Year/No • ENG/CHE/Year/No • ENG/AGE/Year/No •
                      ENG/CIE/Year/No • ENG/MEE/Year/No
                    </p>
                  </div>

                  {lookupResult?.found && lookupResult.official && (
                    <div className="p-3.5 bg-nuesa-cream border border-nuesa-border rounded-xl text-xs space-y-1">
                      <p className="font-semibold text-nuesa-charcoal flex items-center gap-1.5">
                        <CheckCircle2 className="w-3.5 h-3.5 text-nuesa-green" />
                        Official Register Record (Read-Only)
                      </p>
                      <p className="text-nuesa-charcoal font-medium">
                        {lookupResult.official.fullName}
                      </p>
                      <p className="text-nuesa-muted">
                        {lookupResult.official.departmentCode} —{' '}
                        {lookupResult.official.departmentName} •{' '}
                        {lookupResult.official.academicLevel} Level •{' '}
                        {lookupResult.official.academicSession}
                      </p>
                      <p className="text-[11px] text-nuesa-muted">
                        Standing:{' '}
                        <span className="uppercase font-semibold">
                          {lookupResult.official.studentStatus}
                        </span>
                        . Students cannot edit official register fields directly.
                      </p>
                    </div>
                  )}
                </>
              )}

              {authTab === 'login' && loginMethod === 'password' && loginIdType === 'matric' ? (
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="block text-xs font-medium text-nuesa-charcoal">
                      Matriculation Number
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setLoginIdType('email');
                        resetMessages();
                      }}
                      className="text-[11px] text-nuesa-muted hover:text-nuesa-charcoal underline cursor-pointer"
                    >
                      Use email instead
                    </button>
                  </div>
                  <input
                    required
                    value={matricNumber}
                    onChange={(e) => setMatricNumber(e.target.value)}
                    placeholder="ENG/COE/2023/001"
                    pattern="^[Ee][Nn][Gg]/([Cc][Oo][Ee]|[Cc][Hh][Ee]|[Aa][Gg][Ee]|[Cc][Ii][Ee]|[Mm][Ee][Ee]|[Ee][Ee][Ee])/\d{4}/\d{2,6}$"
                    title="Use ENG/COE/YEAR/NUMBER, ENG/CHE/YEAR/NUMBER, ENG/AGE/YEAR/NUMBER, ENG/CIE/YEAR/NUMBER, or ENG/MEE/YEAR/NUMBER"
                    className="w-full px-3.5 min-h-[46px] text-sm font-mono uppercase border border-nuesa-border rounded-[var(--radius-control)] focus:border-nuesa-orange transition-colors"
                  />
                  <p className="text-[11px] text-nuesa-muted mt-1.5 font-mono leading-relaxed">
                    COE (Computer) • CHE (Chemical) • AGE (Agric) • CIE (Civil) • MEE (Mechanical)
                  </p>
                </div>
              ) : (
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="block text-xs font-medium text-nuesa-charcoal">
                      Email Address
                    </label>
                    {authTab === 'login' && loginMethod === 'password' && (
                      <button
                        type="button"
                        onClick={() => {
                          setLoginIdType('matric');
                          resetMessages();
                        }}
                        className="text-[11px] text-nuesa-muted hover:text-nuesa-charcoal underline cursor-pointer"
                      >
                        Use matric number instead
                      </button>
                    )}
                  </div>
                  <input
                    required
                    type="email"
                    name="email"
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="w-full px-3.5 min-h-[46px] text-sm border border-nuesa-border rounded-[var(--radius-control)] focus:border-nuesa-orange transition-colors"
                  />
                  {authTab === 'signup' && (
                    <p className="text-[11px] text-nuesa-muted mt-1">
                      Any valid email address is accepted (Gmail, Yahoo, Outlook, or university
                      email).
                    </p>
                  )}
                </div>
              )}

              {authTab === 'login' && (
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      setLoginMethod(loginMethod === 'password' ? 'otp' : 'password');
                      setOtpRequested(false);
                      setOtpCode('');
                      resetMessages();
                    }}
                    className="text-nuesa-orange font-medium hover:underline inline-flex items-center gap-1 cursor-pointer py-1"
                  >
                    {loginMethod === 'password' ? (
                      <>
                        <Mail className="w-3.5 h-3.5" />
                        Sign in with 6-digit OTP instead
                      </>
                    ) : (
                      <>
                        <KeyRound className="w-3.5 h-3.5" />
                        Sign in with password instead
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAuthTab('recovery');
                      setOtpRequested(false);
                      setOtpCode('');
                      setPassword('');
                      setConfirmPassword('');
                      resetMessages();
                    }}
                    className="text-nuesa-muted hover:text-nuesa-charcoal hover:underline cursor-pointer py-1"
                  >
                    Forgot password?
                  </button>
                </div>
              )}

              {(authTab === 'signup' || (authTab === 'login' && loginMethod === 'password')) && (
                <div>
                  <label className="block text-xs font-medium text-nuesa-charcoal mb-1.5">
                    Password
                  </label>
                  <input
                    required
                    minLength={authTab === 'signup' ? 8 : 1}
                    type="password"
                    name="password"
                    autoComplete={authTab === 'signup' ? 'new-password' : 'current-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={
                      authTab === 'signup' ? 'Minimum 8 characters' : 'Enter your password'
                    }
                    className="w-full px-3.5 min-h-[46px] text-sm border border-nuesa-border rounded-[var(--radius-control)] focus:border-nuesa-orange transition-colors"
                  />
                  {authTab === 'login' && (
                    <label className="mt-2.5 inline-flex items-center gap-2 text-xs text-nuesa-muted cursor-pointer select-none min-h-[36px]">
                      <input
                        type="checkbox"
                        checked={rememberId}
                        onChange={(e) => setRememberId(e.target.checked)}
                        className="w-4 h-4 accent-nuesa-orange"
                      />
                      Remember my matric / email on this device
                    </label>
                  )}
                </div>
              )}

              {authTab === 'signup' && (
                <>
                  <div>
                    <label className="block text-xs font-medium text-nuesa-charcoal mb-1.5">
                      Confirm Password
                    </label>
                    <input
                      required
                      minLength={8}
                      type="password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Re-enter password"
                      className="w-full px-3.5 min-h-[44px] text-sm border border-nuesa-border rounded-[var(--radius-control)] focus:border-nuesa-orange transition-colors"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-nuesa-charcoal mb-1.5">
                      Phone Number{' '}
                      <span className="text-nuesa-muted font-normal">
                        {smsAvailable
                          ? '(optional, for SMS OTP)'
                          : '(optional — SMS alerts not configured)'}
                      </span>
                    </label>
                    <input
                      type="tel"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="+2348012345678"
                      className="w-full px-3.5 min-h-[44px] text-sm border border-nuesa-border rounded-[var(--radius-control)] focus:border-nuesa-orange transition-colors"
                    />
                  </div>

                  <div className="space-y-3 pt-1">
                    <div>
                      <label className="block text-xs font-medium text-nuesa-charcoal mb-1.5">
                        Full Name
                      </label>
                      <input
                        required={!lookupResult?.found}
                        value={selfFullName}
                        onChange={(e) => setSelfFullName(e.target.value)}
                        placeholder={lookupResult?.official?.fullName || 'Enter your full name'}
                        className="w-full px-3.5 min-h-[44px] text-sm bg-white border border-nuesa-border rounded-[var(--radius-control)] focus:border-nuesa-orange transition-colors"
                      />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-nuesa-charcoal mb-1.5">
                          Department
                        </label>
                        <select
                          value={selfDepartmentId}
                          onChange={(e) => setSelfDepartmentId(e.target.value)}
                          className="w-full px-3 min-h-[44px] text-xs bg-white border border-nuesa-border rounded-[var(--radius-control)] focus:border-nuesa-orange transition-colors"
                        >
                          <option value="">Auto / Select dept</option>
                          {departments.map((d) => (
                            <option key={d.id} value={d.id}>
                              {d.code} — {d.name}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-nuesa-charcoal mb-1.5">
                          Academic Level
                        </label>
                        <select
                          value={selfAcademicLevel}
                          onChange={(e) => setSelfAcademicLevel(e.target.value)}
                          className="w-full px-3 min-h-[44px] text-xs bg-white border border-nuesa-border rounded-[var(--radius-control)] focus:border-nuesa-orange transition-colors"
                        >
                          <option value="">Select level</option>
                          {[100, 200, 300, 400, 500].map((lvl) => (
                            <option key={lvl} value={lvl}>
                              {lvl} Level
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  </div>

                  <div className="p-3.5 bg-nuesa-cream border border-nuesa-border rounded-xl text-[11px] text-nuesa-muted leading-relaxed">
                    You can register right away. After submitting, your account status will be{' '}
                    <strong className="text-nuesa-charcoal">Pending Admin Approval</strong> until an
                    Election Committee officer reviews and approves it for voting.
                  </div>
                </>
              )}

              {(authTab === 'recovery' || (authTab === 'login' && loginMethod === 'otp')) && (
                <div className="space-y-3 p-4 bg-nuesa-cream border border-nuesa-border rounded-xl">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <select
                      value={otpChannel}
                      onChange={(e) => setOtpChannel(e.target.value as 'email' | 'sms')}
                      className="px-3 min-h-[42px] text-xs bg-white border border-nuesa-border rounded-[var(--radius-control)]"
                    >
                      <option value="email">
                        {emailAvailable ? 'Send OTP via Email' : 'Send OTP via Email (Not Configured)'}
                      </option>
                      <option value="sms">
                        {smsAvailable ? 'Send OTP via SMS' : 'Send OTP via SMS (Not Configured)'}
                      </option>
                    </select>
                    <button
                      type="button"
                      disabled={
                        loading ||
                        (otpChannel === 'email' && !emailAvailable) ||
                        (otpChannel === 'sms' && !smsAvailable)
                      }
                      onClick={() =>
                        handleRequestOtp(authTab === 'recovery' ? 'password_recovery' : 'login')
                      }
                      className="px-4 min-h-[42px] text-xs font-semibold text-white bg-nuesa-charcoal hover:bg-black disabled:opacity-50 disabled:cursor-not-allowed rounded-[var(--radius-control)] transition-colors cursor-pointer"
                    >
                      {otpRequested ? 'Resend Code' : 'Send 6-Digit OTP'}
                    </button>
                  </div>
                  {otpChannel === 'email' && !emailAvailable && (
                    <p className="text-[11px] text-[#92400E] bg-[#FEF3C7] border border-[#F59E0B]/40 rounded-lg px-3 py-2">
                      Email OTP delivery is not configured on this server yet. Please sign in with
                      your <strong>Email &amp; Password</strong>, or contact the Election Committee
                      for account recovery.
                    </p>
                  )}
                  {otpChannel === 'sms' && !smsAvailable && (
                    <p className="text-[11px] text-[#92400E] bg-[#FEF3C7] border border-[#F59E0B]/40 rounded-lg px-3 py-2">
                      SMS delivery is not configured on this server. Switch to{' '}
                      <strong>Send OTP via Email</strong> to receive your 6-digit verification code.
                    </p>
                  )}
                  <div>
                    <label className="block text-xs font-medium text-nuesa-charcoal mb-1">
                      6-Digit Verification Code
                    </label>
                    <input
                      required
                      maxLength={6}
                      pattern="\d{6}"
                      value={otpCode}
                      onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      placeholder="000000"
                      className="w-full px-3.5 min-h-[46px] text-sm font-mono tracking-widest bg-white border border-nuesa-border rounded-[var(--radius-control)] focus:border-nuesa-orange"
                    />
                  </div>
                  {authTab === 'recovery' && (
                    <>
                      <div>
                        <label className="block text-xs font-medium text-nuesa-charcoal mb-1">
                          New Password (min 8 chars)
                        </label>
                        <input
                          required
                          minLength={8}
                          type="password"
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          className="w-full px-3.5 min-h-[44px] text-sm bg-white border border-nuesa-border rounded-[var(--radius-control)]"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-nuesa-charcoal mb-1">
                          Confirm New Password
                        </label>
                        <input
                          required
                          minLength={8}
                          type="password"
                          value={confirmPassword}
                          onChange={(e) => setConfirmPassword(e.target.value)}
                          className="w-full px-3.5 min-h-[44px] text-sm bg-white border border-nuesa-border rounded-[var(--radius-control)]"
                        />
                      </div>
                    </>
                  )}
                </div>
              )}

              <button
                type="submit"
                disabled={loading}
                className="w-full min-h-[48px] px-4 text-sm font-semibold text-white bg-nuesa-orange hover:bg-nuesa-orange-hover active:scale-[0.99] disabled:opacity-60 rounded-[var(--radius-control)] shadow-xs transition-[background-color,transform] duration-150 cursor-pointer"
              >
                {loading
                  ? 'Please wait…'
                  : authTab === 'signup'
                    ? 'Submit Account for Approval'
                    : authTab === 'recovery'
                      ? 'Verify OTP & Reset Password'
                      : loginMethod === 'otp'
                        ? 'Verify OTP & Sign In'
                        : isStudent
                          ? 'Sign In to Student Portal'
                          : 'Sign In to Candidate Portal'}
              </button>
            </form>

            {authTab === 'recovery' && (
              <button
                type="button"
                onClick={() => {
                  setAuthTab('login');
                  resetMessages();
                }}
                className="w-full text-center text-xs text-nuesa-muted hover:text-nuesa-charcoal hover:underline cursor-pointer py-1"
              >
                ← Back to Sign In
              </button>
            )}

            <div className="flex items-center justify-between text-xs text-nuesa-muted pt-4 border-t border-nuesa-border">
              <button
                type="button"
                onClick={() =>
                  onNavigate({ page: isStudent ? 'login-candidate' : 'login-student' })
                }
                className="hover:text-nuesa-charcoal hover:underline cursor-pointer min-h-[36px]"
              >
                {isStudent ? 'Candidate Login →' : 'Voter Login →'}
              </button>
              <button
                type="button"
                onClick={() => onNavigate({ page: 'login-admin' })}
                className="hover:text-nuesa-charcoal hover:underline cursor-pointer min-h-[36px]"
              >
                Election Officer Login
              </button>
            </div>
          </div>
        </HeroEntrance>
      </div>
    </div>
  );
}

export function AdminLoginPage({ onSuccess, onNavigate }: LoginProps) {
  const [requiresClaim, setRequiresClaim] = useState<boolean | null>(null);
  const [email, setEmail] = useState(() => {
    try {
      return window.localStorage.getItem(REMEMBERED_ADMIN_KEY) ?? '';
    } catch {
      return '';
    }
  });
  const [passcode, setPasscode] = useState('');
  const [confirmPasscode, setConfirmPasscode] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<{ requiresInitialClaim: boolean }>('/api/auth/admin/status')
      .then((res) => setRequiresClaim(res.requiresInitialClaim))
      .catch(() => setRequiresClaim(false));
  }, []);

  const handleClaim = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await apiFetch('/api/auth/admin/claim', {
        method: 'POST',
        body: { passcode, confirmPasscode },
      });
      setRequiresClaim(false);
      setConfirmPasscode('');
      setNotice('Committee passcode saved securely (scrypt-hashed). Sign in with your officer email below.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to claim passcode.');
    } finally {
      setLoading(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await apiFetch<{ token: string; user: AuthSessionUser }>('/api/auth/admin/login', {
        method: 'POST',
        body: { email, passcode },
      });
      try {
        window.localStorage.setItem(REMEMBERED_ADMIN_KEY, email.trim());
      } catch {
        // ignore storage errors
      }
      setSessionToken(res.token);
      onSuccess(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid officer credentials.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="max-w-md mx-auto px-4 py-16">
      <div className="border border-[#E5E5E2] rounded-lg bg-white p-7 sm:p-8 space-y-6">
        <div className="space-y-2 text-center">
          <div className="flex justify-center">
            <NuesaLogo size={48} />
          </div>
          <h1 className="text-2xl font-bold text-[#242424]">Election Officer Login</h1>
          <p className="text-xs text-[#5C5C58]">
            Least-privilege role-based access for authorized NUESA Electoral Committee officers.
          </p>
        </div>

        {error && (
          <div className="p-3 text-xs text-[#B91C1C] bg-[#FEF2F2] border border-[#B91C1C]/30 rounded-md">
            {error}
          </div>
        )}
        {notice && (
          <div className="p-3 text-xs text-[#1E822C] bg-[#F0FDF4] border border-[#25A937]/40 rounded-md">
            {notice}
          </div>
        )}

        {requiresClaim === true ? (
          <form onSubmit={handleClaim} className="space-y-4">
            <div className="p-3.5 bg-[#F7F7F5] border border-[#E5E5E2] rounded-md text-xs text-[#5C5C58] space-y-1">
              <p className="font-semibold text-[#242424] flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-[#E7742B]" />
                First-Run Committee Passcode Setup
              </p>
              <p>
                No <code className="font-mono">ADMIN_BOOTSTRAP_PASSCODE</code> secret is configured yet. Choose a strong initial passcode once to lock admin access for this server session.
              </p>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#242424] mb-1.5">
                Choose Committee Passcode (min 8 chars)
              </label>
              <input
                required
                minLength={8}
                type="password"
                value={passcode}
                onChange={(e) => setPasscode(e.target.value)}
                className="w-full px-3 py-2.5 text-sm border border-[#E5E5E2] rounded-md focus:border-[#E7742B]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#242424] mb-1.5">
                Confirm Passcode
              </label>
              <input
                required
                minLength={8}
                type="password"
                value={confirmPasscode}
                onChange={(e) => setConfirmPasscode(e.target.value)}
                className="w-full px-3 py-2.5 text-sm border border-[#E5E5E2] rounded-md focus:border-[#E7742B]"
              />
            </div>
            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-[#242424] hover:bg-black rounded-md cursor-pointer"
            >
              {loading ? 'Securing…' : 'Set Initial Admin Passcode'}
            </button>
          </form>
        ) : (
          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-[#242424] mb-1.5">
                Officer Email Address
              </label>
              <input
                required
                type="email"
                autoComplete="username"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Enter your official officer email"
                className="w-full px-3 py-2.5 text-sm border border-[#E5E5E2] rounded-md bg-white focus:border-[#E7742B]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#242424] mb-1.5">
                Officer Password
              </label>
              <input
                required
                type="password"
                autoComplete="current-password"
                value={passcode}
                onChange={(e) => setPasscode(e.target.value)}
                placeholder="Enter your password or initial passcode"
                className="w-full px-3 py-2.5 text-sm border border-[#E5E5E2] rounded-md focus:border-[#E7742B]"
              />
              <p className="text-[11px] text-[#5C5C58] mt-1.5">
                Forgot your password? Contact the Super Administrator for a manual password reset.
              </p>
            </div>
            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-[#242424] hover:bg-black disabled:opacity-60 rounded-md inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <Lock className="w-4 h-4" />
              {loading ? 'Signing In…' : 'Sign In to Admin Console'}
            </button>
          </form>
        )}

        <div className="pt-2 border-t border-[#E5E5E2] text-center">
          <button
            type="button"
            onClick={() => onNavigate({ page: 'home' })}
            className="text-xs text-[#5C5C58] hover:text-[#242424] hover:underline cursor-pointer"
          >
            ← Return to Public Website
          </button>
        </div>
      </div>
    </div>
  );
}
