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
import { apiFetch, setSessionToken } from '../lib/api.ts';
import type { AuthSessionUser, Department } from '../shared/types.ts';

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

  const [email, setEmail] = useState(remembered?.email ?? '');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [otpChannel, setOtpChannel] = useState<'email' | 'sms'>('email');
  const [otpCode, setOtpCode] = useState('');
  const [otpRequested, setOtpRequested] = useState(false);

  const [matricNumber, setMatricNumber] = useState(remembered?.matric ?? '');
  const [phone, setPhone] = useState('');
  const [lookupResult, setLookupResult] = useState<RegisterLookupResult | null>(null);
  const [lookupLoading, setLookupLoading] = useState(false);
  const [selfFullName, setSelfFullName] = useState('');
  const [selfDepartmentId, setSelfDepartmentId] = useState('');
  const [selfAcademicLevel, setSelfAcademicLevel] = useState('');
  const [departments, setDepartments] = useState<Department[]>([]);
  const [emailAvailable, setEmailAvailable] = useState<boolean>(true);
  const [smsAvailable, setSmsAvailable] = useState<boolean>(false);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const isStudent = mode === 'student';

  useEffect(() => {
    apiFetch<{
      departments: Department[];
      notificationChannels?: { emailAvailable: boolean; smsAvailable: boolean };
    }>('/api/public/overview')
      .then((res) => {
        if (res.departments?.length) {
          setDepartments(res.departments);
        }
        const nextEmailAvail =
          typeof res.notificationChannels?.emailAvailable === 'boolean'
            ? res.notificationChannels.emailAvailable
            : true;
        const nextSmsAvail =
          typeof res.notificationChannels?.smsAvailable === 'boolean'
            ? res.notificationChannels.smsAvailable
            : false;
        setEmailAvailable(nextEmailAvail);
        setSmsAvailable(nextSmsAvail);
        if (!nextEmailAvail && nextSmsAvail) {
          setOtpChannel('sms');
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
      setError('Enter a valid matriculation number (e.g. ENG/COE/2023/001).');
      return;
    }
    resetMessages();
    setLookupLoading(true);
    try {
      const res = await apiFetch<RegisterLookupResult>(
        `/api/auth/register/lookup?matricNumber=${encodeURIComponent(cleaned)}`
      );
      setLookupResult(res);
      if (res.found && res.official) {
        setSelfFullName(res.official.fullName);
        setSelfDepartmentId(res.official.departmentId);
        setSelfAcademicLevel(String(res.official.academicLevel));
      }
      if (!res.found) {
        setNotice('Not found on the pre-loaded list. Fill in your details below to register.');
      } else if (res.alreadyRegistered) {
        setNotice('An account already exists for this matric number. Please sign in.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to check matriculation number.');
    } finally {
      setLookupLoading(false);
    }
  };

  const handleRequestOtp = async (purpose: 'login' | 'password_recovery') => {
    if (otpChannel === 'email' && !emailAvailable) {
      setError('Email verification codes are unavailable right now. Please sign in with your password.');
      return;
    }
    if (otpChannel === 'sms' && !smsAvailable) {
      setError('Please choose Email to receive your verification code.');
      return;
    }
    if (!email.trim()) {
      setError('Enter your email address first.');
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
        setError(res.message || 'Could not send verification code. Please try again.');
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
          // ignore storage quota errors
        }
        setSessionToken(res.token);
        onSuccess(res.user);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to create account.');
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
      setError(err instanceof Error ? err.message : 'Invalid login details.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="bg-editorial-auth min-h-[calc(100vh-140px)] py-10 sm:py-16">
      <div className="max-w-md mx-auto px-4">
        <HeroEntrance delay={0} y={14}>
          <div className="editorial-card rounded-[var(--radius-panel)] p-6 sm:p-8 space-y-5">
            <div className="space-y-2 text-center">
              <div className="flex justify-center">
                <NuesaLogo size={46} />
              </div>
              <h1 className="text-2xl font-bold tracking-[-0.025em] text-nuesa-charcoal">
                {authTab === 'signup'
                  ? isStudent
                    ? 'Create Voter Account'
                    : 'Create Candidate Account'
                  : authTab === 'recovery'
                    ? 'Reset Password'
                    : isStudent
                      ? 'Voter Sign In'
                      : 'Candidate Sign In'}
              </h1>
              <p className="text-xs sm:text-[13px] text-nuesa-muted leading-relaxed">
                {authTab === 'signup'
                  ? 'Enter your matriculation number and email to register.'
                  : authTab === 'recovery'
                    ? 'Enter your email to receive a 6-digit reset code.'
                    : isStudent
                      ? 'Sign in with your matric number or email to vote.'
                      : 'Sign in with your matric number or email to submit your nomination.'}
              </p>
            </div>

            {/* Sign In / Register Tabs */}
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
                      Matriculation Number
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
                        {lookupLoading ? 'Checking…' : 'Verify'}
                      </button>
                    </div>
                  </div>

                  {lookupResult?.found && lookupResult.official && (
                    <div className="p-3 bg-nuesa-cream border border-nuesa-border rounded-xl text-xs flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4 text-nuesa-green shrink-0" />
                      <div className="min-w-0">
                        <p className="font-semibold text-nuesa-charcoal truncate">
                          {lookupResult.official.fullName}
                        </p>
                        <p className="text-nuesa-muted">
                          {lookupResult.official.departmentCode} · {lookupResult.official.academicLevel}L
                        </p>
                      </div>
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
                    title="Example: ENG/COE/2023/001"
                    className="w-full px-3.5 min-h-[46px] text-sm font-mono uppercase border border-nuesa-border rounded-[var(--radius-control)] focus:border-nuesa-orange transition-colors"
                  />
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
                </div>
              )}

              {authTab === 'login' && (
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  {emailAvailable || smsAvailable ? (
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
                          Sign in with email code
                        </>
                      ) : (
                        <>
                          <KeyRound className="w-3.5 h-3.5" />
                          Sign in with password
                        </>
                      )}
                    </button>
                  ) : (
                    <span />
                  )}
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
                      authTab === 'signup' ? 'At least 8 characters' : 'Enter your password'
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
                      Remember me on this device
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

                  {!lookupResult?.found && (
                    <div className="space-y-3 pt-1">
                      <div>
                        <label className="block text-xs font-medium text-nuesa-charcoal mb-1.5">
                          Full Name
                        </label>
                        <input
                          required
                          value={selfFullName}
                          onChange={(e) => setSelfFullName(e.target.value)}
                          placeholder="Enter your full name"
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
                            <option value="">Select department</option>
                            {departments.map((d) => (
                              <option key={d.id} value={d.id}>
                                {d.code} — {d.name}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-nuesa-charcoal mb-1.5">
                            Level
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
                  )}

                  <div>
                    <label className="block text-xs font-medium text-nuesa-charcoal mb-1.5">
                      Phone Number <span className="text-nuesa-muted font-normal">(optional)</span>
                    </label>
                    <input
                      type="tel"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="+2348012345678"
                      className="w-full px-3.5 min-h-[44px] text-sm border border-nuesa-border rounded-[var(--radius-control)] focus:border-nuesa-orange transition-colors"
                    />
                  </div>
                </>
              )}

              {(authTab === 'recovery' || (authTab === 'login' && loginMethod === 'otp')) && (
                <div className="space-y-3 p-4 bg-nuesa-cream border border-nuesa-border rounded-xl">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    {smsAvailable && emailAvailable ? (
                      <select
                        value={otpChannel}
                        onChange={(e) => setOtpChannel(e.target.value as 'email' | 'sms')}
                        className="px-3 min-h-[42px] text-xs bg-white border border-nuesa-border rounded-[var(--radius-control)]"
                      >
                        <option value="email">Send code via Email</option>
                        <option value="sms">Send code via SMS</option>
                      </select>
                    ) : smsAvailable ? (
                      <span className="text-xs text-nuesa-muted">Code will be sent via SMS</span>
                    ) : emailAvailable ? (
                      <span className="text-xs text-nuesa-muted">Code will be sent to your email</span>
                    ) : (
                      <span className="text-xs text-[#92400E]">
                        Verification codes are temporarily unavailable. Use password sign-in.
                      </span>
                    )}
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
                      className="px-4 min-h-[42px] text-xs font-semibold text-white bg-nuesa-charcoal hover:bg-black disabled:opacity-50 disabled:cursor-not-allowed rounded-[var(--radius-control)] transition-colors cursor-pointer shrink-0"
                    >
                      {otpRequested ? 'Resend Code' : 'Send Code'}
                    </button>
                  </div>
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
                    ? 'Create Account'
                    : authTab === 'recovery'
                      ? 'Reset Password'
                      : loginMethod === 'otp'
                        ? 'Verify & Sign In'
                        : 'Sign In'}
              </button>

              {authTab === 'signup' && (
                <p className="text-[11px] text-center text-nuesa-muted">
                  New accounts are verified by the Electoral Committee before voting opens.
                </p>
              )}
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
                Officer Login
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
    if (passcode.length < 8) {
      setError('Committee passcode must be at least 8 characters long.');
      return;
    }
    if (passcode !== confirmPasscode) {
      setError('Passcodes do not match.');
      return;
    }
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
