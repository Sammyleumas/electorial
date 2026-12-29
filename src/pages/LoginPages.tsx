import {
  ArrowLeft,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  Lock,
  ShieldCheck,
  UserCheck,
  UserPlus,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { NuesaLogo } from '../components/Brand.tsx';
import type { AppRoute } from '../components/PublicLayout.tsx';
import { ApiError, apiFetch, setSessionToken } from '../lib/api.ts';
import type { AuthSessionUser } from '../shared/types.ts';

interface LoginProps {
  onSuccess: (user: AuthSessionUser) => void;
  onNavigate: (next: AppRoute) => void;
}

interface VerifyStudentResult {
  verified: boolean;
  alreadyRegistered?: boolean;
  registrationToken?: string;
  message?: string;
  student: {
    matricNumber: string;
    fullName: string;
    departmentId: string;
    departmentCode: string;
    departmentName: string;
    academicLevel: number;
  };
}

const REMEMBERED_STUDENT_MATRIC_KEY = 'deptvote_remembered_matric_v2';
const REMEMBERED_ADMIN_KEY = 'deptvote_remembered_admin_email_v1';

function readRememberedMatric(): string {
  try {
    return window.localStorage.getItem(REMEMBERED_STUDENT_MATRIC_KEY) ?? '';
  } catch {
    return '';
  }
}

function formatCountdown(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function extractRetrySeconds(err: unknown): number | null {
  if (err instanceof ApiError) {
    if (err.retryAfterSeconds && err.retryAfterSeconds > 0) {
      return Math.ceil(err.retryAfterSeconds);
    }
    if (err.status === 429) {
      const secMatch = err.message.match(/(\d+)\s*s\b/i);
      if (secMatch) return Math.max(1, Number.parseInt(secMatch[1], 10));
      const minMatch = err.message.match(/(\d+)\s*minute/i);
      if (minMatch) return Math.max(1, Number.parseInt(minMatch[1], 10) * 60);
      return 5 * 60;
    }
  }
  return null;
}

function useCooldownTimer(onExpired?: () => void) {
  const [endsAtMs, setEndsAtMs] = useState<number | null>(null);
  const [totalSeconds, setTotalSeconds] = useState(0);
  const [secondsLeft, setSecondsLeft] = useState(0);

  useEffect(() => {
    if (!endsAtMs) {
      setSecondsLeft(0);
      return;
    }
    const tick = () => {
      const remaining = Math.max(0, Math.ceil((endsAtMs - Date.now()) / 1000));
      setSecondsLeft(remaining);
      if (remaining === 0) {
        setEndsAtMs(null);
        setTotalSeconds(0);
        onExpired?.();
      }
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [endsAtMs, onExpired]);

  const start = (seconds: number) => {
    const clamped = Math.max(1, Math.ceil(seconds));
    setTotalSeconds(clamped);
    setSecondsLeft(clamped);
    setEndsAtMs(Date.now() + clamped * 1000);
  };

  const clear = () => {
    setEndsAtMs(null);
    setTotalSeconds(0);
    setSecondsLeft(0);
  };

  return { secondsLeft, totalSeconds, start, clear };
}

function CooldownBanner({
  secondsLeft,
  totalSeconds,
  message,
}: {
  secondsLeft: number;
  totalSeconds: number;
  message: string;
}) {
  const pct = totalSeconds > 0 ? Math.min(100, Math.max(0, (secondsLeft / totalSeconds) * 100)) : 0;
  return (
    <div
      role="alert"
      className="p-3.5 text-sm text-[#B91C1C] bg-[#FEF2F2] border border-[#B91C1C]/30 rounded-lg space-y-2.5"
    >
      <div className="flex items-start justify-between gap-3">
        <p className="leading-snug">{message}</p>
        <span className="shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#B91C1C] text-white font-mono text-sm font-bold tabular-nums">
          <Clock className="w-3.5 h-3.5" />
          {formatCountdown(secondsLeft)}
        </span>
      </div>
      <div className="h-1.5 w-full rounded-full bg-[#B91C1C]/15 overflow-hidden">
        <div
          className="h-full bg-[#B91C1C] transition-[width] duration-1000 ease-linear"
          style={{ width: `${pct}%` }}
        />
      </div>
      <p className="text-xs text-[#991B1B]">
        You can try again automatically when the countdown reaches <span className="font-mono font-semibold">00:00</span>.
      </p>
    </div>
  );
}

interface PasswordInputProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type'> {}

function PasswordInput({ className = '', ...props }: PasswordInputProps) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="relative">
      <input
        {...props}
        type={visible ? 'text' : 'password'}
        className={`${className} pr-12`}
      />
      <button
        type="button"
        onClick={() => setVisible((prev) => !prev)}
        aria-label={visible ? 'Hide password' : 'Show password'}
        title={visible ? 'Hide password' : 'Show password'}
        className="absolute inset-y-0 right-0 w-11 flex items-center justify-center text-[#5C5C58] hover:text-[#242424] rounded-r-lg cursor-pointer transition-colors"
      >
        {visible ? <EyeOff className="w-[18px] h-[18px]" /> : <Eye className="w-[18px] h-[18px]" />}
      </button>
    </div>
  );
}

export function StudentOrCandidateLoginPage({
  mode,
  onSuccess,
  onNavigate,
}: LoginProps & { mode: 'student' | 'candidate' }) {
  const [authTab, setAuthTab] = useState<'login' | 'signup' | 'recovery'>('login');

  // Shared fields
  const [matricNumber, setMatricNumber] = useState(() => readRememberedMatric());
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  // Step 1 verification field (single name from official database record)
  const [verificationName, setVerificationName] = useState('');

  // Step 2 registration fields (student-entered profile name, locked department, memorable recovery word)
  const [fullName, setFullName] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [recoveryWord, setRecoveryWord] = useState('');
  const [registrationToken, setRegistrationToken] = useState<string | null>(null);
  const [verifiedStudent, setVerifiedStudent] = useState<VerifyStudentResult['student'] | null>(
    null
  );
  const [alreadyRegisteredMsg, setAlreadyRegisteredMsg] = useState<string | null>(null);
  const [recoveryEmail, setRecoveryEmail] = useState('');

  // Registration window status
  const [registrationStatus, setRegistrationStatus] = useState<'open' | 'closed'>('open');

  // Recovery fields
  const [recoveryMethod, setRecoveryMethod] = useState<'word' | 'email'>('word');
  const [emailAvailable, setEmailAvailable] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [otpRequested, setOtpRequested] = useState(false);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const cooldown = useCooldownTimer(() => {
    setError(null);
  });

  const handleRequestError = (err: unknown, fallback: string) => {
    const msg = err instanceof Error ? err.message : fallback;
    const retrySec = extractRetrySeconds(err);
    if (retrySec) {
      cooldown.start(retrySec);
    }
    setError(msg);
  };

  const isStudent = mode === 'student';

  const refreshOverviewStatus = () => {
    apiFetch<{
      notificationChannels?: { emailAvailable: boolean };
      registrationStatus?: 'open' | 'closed';
    }>('/api/public/overview')
      .then((res) => {
        setEmailAvailable(Boolean(res.notificationChannels?.emailAvailable));
        setRegistrationStatus(res.registrationStatus === 'closed' ? 'closed' : 'open');
      })
      .catch(() => undefined);
  };

  useEffect(() => {
    refreshOverviewStatus();
  }, []);

  const resetMessages = () => {
    setError(null);
    setNotice(null);
    setAlreadyRegisteredMsg(null);
  };

  const switchTab = (next: 'login' | 'signup' | 'recovery') => {
    setAuthTab(next);
    resetMessages();
    setPassword('');
    setConfirmPassword('');
    setOtpCode('');
    setOtpRequested(false);
    setRecoveryWord('');
    if (next !== 'signup') {
      setVerifiedStudent(null);
      setRegistrationToken(null);
      setDepartmentId('');
      setVerificationName('');
    } else {
      refreshOverviewStatus();
    }
  };

  const handleVerifyStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();

    const cleanedMatric = matricNumber.trim().toUpperCase().replace(/\s+/g, '');
    const cleanedName = verificationName.trim();
    if (cleanedMatric.length < 3) {
      setError(
        'Your matriculation number and name could not be verified against the official student register.'
      );
      return;
    }
    if (cleanedName.length < 2) {
      setError(
        'Enter one name (first name, middle name, or surname) from your official student profile.'
      );
      return;
    }
    if (/\s/.test(cleanedName)) {
      setError(
        'Enter only one name (first name, middle name, or surname) from your official student profile.'
      );
      return;
    }

    setLoading(true);
    try {
      const res = await apiFetch<VerifyStudentResult>('/api/auth/register/verify-student', {
        method: 'POST',
        body: {
          matricNumber: cleanedMatric,
          verificationName: cleanedName,
        },
      });

      if (res.alreadyRegistered) {
        setVerifiedStudent(null);
        setRegistrationToken(null);
        setAlreadyRegisteredMsg(
          res.message ||
            'An account already exists for this matriculation number. Please sign in to access your dashboard.'
        );
        return;
      }

      if (!res.verified || !res.student || !res.registrationToken) {
        setError(
          'Your matriculation number and name could not be verified against the official student register.'
        );
        return;
      }

      setVerifiedStudent(res.student);
      setRegistrationToken(res.registrationToken);
      setMatricNumber(res.student.matricNumber);
      setDepartmentId(res.student.departmentId);
      setFullName(res.student.fullName);
      setNotice('Identity verified. Review your official profile details below and set your password to create your account.');
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Your matriculation number and name could not be verified against the official student register.';
      setVerifiedStudent(null);
      setRegistrationToken(null);
      if (/already exists/i.test(msg)) {
        setAlreadyRegisteredMsg(msg);
      } else {
        handleRequestError(
          err,
          'Your matriculation number and name could not be verified against the official student register.'
        );
      }
    } finally {
      setLoading(false);
    }
  };

  const handleCreateAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();
    if (!verifiedStudent || !registrationToken) {
      setError('Please verify your matriculation number first.');
      return;
    }

    const officialFullName = verifiedStudent.fullName.trim();
    if (departmentId !== verifiedStudent.departmentId) {
      setError('Selected department does not match your official student register record.');
      return;
    }
    if (password.length < 10) {
      setError('Password must be at least 10 characters long.');
      return;
    }
    if (!/[A-Z]/.test(password) || !/[a-z]/.test(password) || !/[\d\W_]/.test(password)) {
      setError('Password must include uppercase letters, lowercase letters, and a number or symbol.');
      return;
    }
    const cleanedRecoveryWord = recoveryWord.trim().replace(/\s+/g, ' ');
    if (cleanedRecoveryWord.length < 3) {
      setError('Enter a recovery word or name you can easily remember (at least 3 characters).');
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
          registrationToken,
          matricNumber: verifiedStudent.matricNumber,
          fullName: officialFullName,
          departmentId: verifiedStudent.departmentId,
          password,
          confirmPassword,
          recoveryWord: cleanedRecoveryWord,
        },
      });
      try {
        window.localStorage.setItem(REMEMBERED_STUDENT_MATRIC_KEY, verifiedStudent.matricNumber);
      } catch {
        // ignore storage errors
      }
      setSessionToken(res.token);
      onSuccess(res.user);
    } catch (err) {
      handleRequestError(err, 'Unable to create account.');
    } finally {
      setLoading(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();
    const cleanedMatric = matricNumber.trim().toUpperCase().replace(/\s+/g, '');
    if (!cleanedMatric || !password) {
      setError('Invalid matriculation number or password.');
      return;
    }

    setLoading(true);
    try {
      const endpoint = isStudent ? '/api/auth/student/login' : '/api/auth/candidate/login';
      const res = await apiFetch<{ token: string; user: AuthSessionUser }>(endpoint, {
        method: 'POST',
        body: {
          matricNumber: cleanedMatric,
          password,
        },
      });
      try {
        window.localStorage.setItem(REMEMBERED_STUDENT_MATRIC_KEY, cleanedMatric);
      } catch {
        // ignore storage errors
      }
      setSessionToken(res.token);
      onSuccess(res.user);
    } catch (err) {
      handleRequestError(err, 'Invalid matriculation number or password.');
    } finally {
      setLoading(false);
    }
  };

  const handleRequestRecoveryOtp = async () => {
    resetMessages();
    if (!recoveryEmail.trim()) {
      setError('Enter the recovery email linked to your account.');
      return;
    }
    setLoading(true);
    try {
      const res = await apiFetch<{ sent: boolean; message: string }>('/api/auth/student/otp/request', {
        method: 'POST',
        body: {
          email: recoveryEmail.trim(),
          channel: 'email',
          purpose: 'password_recovery',
        },
      });
      if (!res.sent) {
        setError(res.message || 'Unable to send reset code.');
        return;
      }
      setOtpRequested(true);
      setNotice(res.message);
    } catch (err) {
      handleRequestError(err, 'Unable to send reset code.');
    } finally {
      setLoading(false);
    }
  };

  const handleRecoverByWord = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();
    const cleanedMatric = matricNumber.trim().toUpperCase().replace(/\s+/g, '');
    const cleanedWord = recoveryWord.trim().replace(/\s+/g, ' ');
    if (cleanedMatric.length < 3 || cleanedWord.length < 3) {
      setError('Enter your matriculation number and the recovery word or name you saved.');
      return;
    }
    if (password.length < 6) {
      setError('New password must be at least 6 characters long.');
      return;
    }
    if (password !== confirmPassword) {
      setError('New passwords do not match.');
      return;
    }
    setLoading(true);
    try {
      const res = await apiFetch<{ recovered: boolean; message: string }>(
        '/api/auth/student/recover-by-word',
        {
          method: 'POST',
          body: {
            matricNumber: cleanedMatric,
            recoveryWord: cleanedWord,
            newPassword: password,
            confirmPassword,
            kind: mode,
          },
        }
      );
      switchTab('login');
      setNotice(
        res.message || 'Your password has been reset. You can now sign in with your new password.'
      );
    } catch (err) {
      handleRequestError(err, 'Invalid matriculation number or recovery word.');
    } finally {
      setLoading(false);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();
    if (password.length < 6) {
      setError('New password must be at least 6 characters long.');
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
            email: recoveryEmail.trim(),
            purpose: 'password_recovery',
            otpCode: otpCode.trim(),
            newPassword: password,
            kind: mode,
          },
        }
      );
      switchTab('login');
      setNotice(res.message || 'Password updated. Sign in with your matriculation number and new password.');
    } catch (err) {
      handleRequestError(err, 'Unable to reset password.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="bg-[#F7F7F5] min-h-[calc(100vh-140px)] py-10 sm:py-16">
      <div className="max-w-md mx-auto px-4">
        <div className="bg-white border border-[#E5E5E2] rounded-xl p-6 sm:p-8 space-y-5 shadow-xs">
          {/* Header */}
          <div className="space-y-2 text-center">
            <div className="flex justify-center">
              <NuesaLogo size={46} />
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-[#242424]">
              {authTab === 'signup'
                ? isStudent
                  ? 'Student Registration'
                  : 'Candidate Registration'
                : authTab === 'recovery'
                  ? 'Password Recovery'
                  : isStudent
                    ? 'Student Login'
                    : 'Candidate Login'}
            </h1>
            <p className="text-sm text-[#5C5C58]">
              {authTab === 'signup'
                ? verifiedStudent
                  ? 'Step 2 of 2 — Create your account'
                  : 'Step 1 of 2 — Verify your matriculation number and one name from your profile'
                : authTab === 'recovery'
                  ? 'Reset your account password'
                  : 'Enter your matriculation number and password'}
            </p>
          </div>

          {/* Tabs */}
          {authTab !== 'recovery' && (
            <div className="grid grid-cols-2 border border-[#E5E5E2] rounded-lg p-1 bg-[#F7F7F5]">
              <button
                type="button"
                onClick={() => switchTab('login')}
                className={`min-h-[42px] text-sm font-semibold rounded-md transition-colors cursor-pointer ${
                  authTab === 'login'
                    ? 'bg-white text-[#242424] shadow-xs border border-[#E5E5E2]'
                    : 'text-[#5C5C58] hover:text-[#242424]'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => switchTab('signup')}
                className={`min-h-[42px] text-sm font-semibold rounded-md transition-colors cursor-pointer inline-flex items-center justify-center gap-1.5 ${
                  authTab === 'signup'
                    ? 'bg-white text-[#242424] shadow-xs border border-[#E5E5E2]'
                    : 'text-[#5C5C58] hover:text-[#242424]'
                }`}
              >
                <UserPlus className="w-4 h-4" />
                Register
              </button>
            </div>
          )}

          {/* Alerts */}
          {cooldown.secondsLeft > 0 ? (
            <CooldownBanner
              secondsLeft={cooldown.secondsLeft}
              totalSeconds={cooldown.totalSeconds}
              message={error || 'Too many requests. Please wait before trying again.'}
            />
          ) : error ? (
            <div
              role="alert"
              className="p-3.5 text-sm text-[#B91C1C] bg-[#FEF2F2] border border-[#B91C1C]/30 rounded-lg"
            >
              {error}
            </div>
          ) : null}
          {alreadyRegisteredMsg && (
            <div
              role="status"
              className="p-4 text-sm text-[#242424] bg-[#FFF7ED] border border-[#E7742B]/50 rounded-lg space-y-2"
            >
              <p>{alreadyRegisteredMsg}</p>
              <div className="flex flex-wrap gap-3 text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => switchTab('login')}
                  className="text-[#E7742B] underline cursor-pointer"
                >
                  Go to Sign In
                </button>
                <button
                  type="button"
                  onClick={() => switchTab('recovery')}
                  className="text-[#242424] underline cursor-pointer"
                >
                  Reset Password
                </button>
              </div>
            </div>
          )}
          {notice && (
            <div
              role="status"
              className="p-3.5 text-sm text-[#1E822C] bg-[#F0FDF4] border border-[#25A937]/40 rounded-lg"
            >
              {notice}
            </div>
          )}

          {/* LOGIN FORM */}
          {authTab === 'login' && (
            <form onSubmit={handleLogin} className="space-y-4">
              <div>
                <label
                  htmlFor="login-matric"
                  className="block text-sm font-medium text-[#242424] mb-1.5"
                >
                  Matriculation Number
                </label>
                <input
                  id="login-matric"
                  required
                  autoComplete="username"
                  value={matricNumber}
                  onChange={(e) => setMatricNumber(e.target.value)}
                  placeholder="e.g. ENG/COE/2023/001"
                  className="w-full px-4 min-h-[48px] text-base font-mono uppercase border border-[#D4D4D0] rounded-lg focus:outline-none focus:border-[#E7742B]"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label
                    htmlFor="login-password"
                    className="block text-sm font-medium text-[#242424]"
                  >
                    Password
                  </label>
                  <button
                    type="button"
                    onClick={() => switchTab('recovery')}
                    className="text-xs font-medium text-[#E7742B] hover:underline cursor-pointer"
                  >
                    Forgot password?
                  </button>
                </div>
                <PasswordInput
                  id="login-password"
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter your password"
                  className="w-full px-4 min-h-[48px] text-base border border-[#D4D4D0] rounded-lg focus:outline-none focus:border-[#E7742B]"
                />
              </div>

              <button
                type="submit"
                disabled={loading || cooldown.secondsLeft > 0}
                className="w-full min-h-[50px] px-4 text-base font-semibold text-white bg-[#E7742B] hover:bg-[#CF621E] disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
              >
                {cooldown.secondsLeft > 0
                  ? `Try Again in ${formatCountdown(cooldown.secondsLeft)}`
                  : loading
                  ? 'Signing In…'
                  : 'Sign In'}
              </button>

              <p className="text-center text-sm text-[#5C5C58]">
                First time here?{' '}
                <button
                  type="button"
                  onClick={() => switchTab('signup')}
                  className="font-semibold text-[#25A937] hover:underline cursor-pointer"
                >
                  Register your account
                </button>
              </p>
            </form>
          )}

          {/* REGISTRATION CLOSED BANNER */}
          {authTab === 'signup' && registrationStatus === 'closed' && (
            <div
              role="alert"
              className="p-4 bg-[#FEF2F2] border border-[#B91C1C]/30 rounded-lg space-y-2 text-sm"
            >
              <p className="font-bold uppercase tracking-wide text-[#B91C1C]">
                Registration Closed
              </p>
              <p className="text-xs text-[#242424] leading-relaxed">
                Student registration is currently closed by the Electoral Committee. Existing
                registered accounts remain active and can still sign in using the Sign In tab.
              </p>
              <button
                type="button"
                onClick={() => switchTab('login')}
                className="inline-flex items-center px-3.5 min-h-[38px] text-xs font-semibold text-white bg-[#242424] hover:bg-black rounded-md cursor-pointer"
              >
                Go to Sign In
              </button>
            </div>
          )}

          {/* REGISTRATION STEP 1 — MATRICULATION NUMBER + ONE PROFILE NAME VERIFICATION */}
          {authTab === 'signup' && !verifiedStudent && registrationStatus === 'open' && (
            <form onSubmit={handleVerifyStudent} className="space-y-4">
              <div>
                <label
                  htmlFor="reg-matric"
                  className="block text-sm font-medium text-[#242424] mb-1.5"
                >
                  Matriculation Number
                </label>
                <input
                  id="reg-matric"
                  required
                  autoComplete="username"
                  value={matricNumber}
                  onChange={(e) => setMatricNumber(e.target.value)}
                  placeholder="e.g. ENG/COE/2023/001"
                  className="w-full px-4 min-h-[48px] text-base font-mono uppercase border border-[#D4D4D0] rounded-lg focus:outline-none focus:border-[#E7742B]"
                />
              </div>

              <div>
                <label
                  htmlFor="reg-verification-name"
                  className="block text-sm font-medium text-[#242424] mb-1.5"
                >
                  One Name from Your Profile
                </label>
                <input
                  id="reg-verification-name"
                  required
                  autoComplete="given-name"
                  value={verificationName}
                  onChange={(e) => setVerificationName(e.target.value)}
                  placeholder="e.g. First name, middle name, or surname"
                  className="w-full px-4 min-h-[48px] text-base border border-[#D4D4D0] rounded-lg focus:outline-none focus:border-[#E7742B]"
                />
                <p className="text-xs text-[#5C5C58] mt-1.5 leading-relaxed">
                  Enter any single name exactly as it appears in your official student record (first name, middle name, or surname).
                </p>
              </div>

              <button
                type="submit"
                disabled={loading || cooldown.secondsLeft > 0}
                className="w-full min-h-[50px] px-4 text-base font-semibold text-white bg-[#E7742B] hover:bg-[#CF621E] disabled:opacity-60 rounded-lg inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <UserCheck className="w-4 h-4" />
                {cooldown.secondsLeft > 0
                  ? `Try Again in ${formatCountdown(cooldown.secondsLeft)}`
                  : loading
                  ? 'Verifying…'
                  : 'Verify Identity'}
              </button>
            </form>
          )}

          {/* REGISTRATION STEP 2 — ACCOUNT CREATION */}
          {authTab === 'signup' && verifiedStudent && (
            <form onSubmit={handleCreateAccount} className="space-y-4">
              <div className="p-4 bg-[#F0FDF4] border border-[#25A937]/40 rounded-lg flex items-start gap-2.5 text-sm">
                <CheckCircle2 className="w-5 h-5 text-[#25A937] shrink-0 mt-0.5" />
                <div className="min-w-0 space-y-0.5">
                  <p className="font-bold text-[#242424] text-base leading-snug">
                    {verifiedStudent.fullName}
                  </p>
                  <p className="font-mono font-semibold text-xs text-[#242424]">
                    {verifiedStudent.matricNumber}
                  </p>
                  <p className="text-xs text-[#1E822C]">
                    Verified · {verifiedStudent.departmentName} ({verifiedStudent.academicLevel} Level)
                  </p>
                </div>
              </div>

              <div>
                <label
                  htmlFor="reg-fullname"
                  className="block text-sm font-medium text-[#242424] mb-1.5"
                >
                  Full Name (from Official Register)
                </label>
                <input
                  id="reg-fullname"
                  readOnly
                  value={verifiedStudent.fullName}
                  className="w-full px-4 min-h-[48px] text-base font-semibold bg-[#F7F7F5] text-[#242424] border border-[#D4D4D0] rounded-lg focus:outline-none"
                />
                <p className="text-xs text-[#5C5C58] mt-1">
                  Loaded automatically from your official student database record. Each student can only create one account.
                </p>
              </div>

              <div>
                <label
                  htmlFor="reg-department"
                  className="block text-sm font-medium text-[#242424] mb-1.5"
                >
                  Department
                </label>
                <select
                  id="reg-department"
                  required
                  value={departmentId}
                  onChange={() => setDepartmentId(verifiedStudent.departmentId)}
                  className="w-full px-4 min-h-[48px] text-base border border-[#D4D4D0] rounded-lg bg-[#F7F7F5] text-[#242424] focus:outline-none focus:border-[#E7742B]"
                >
                  <option value={verifiedStudent.departmentId}>
                    {verifiedStudent.departmentCode} — {verifiedStudent.departmentName}
                  </option>
                </select>
                <p className="text-xs text-[#5C5C58] mt-1">
                  Locked to your official student register record.
                </p>
              </div>

              <div>
                <label
                  htmlFor="reg-password"
                  className="block text-sm font-medium text-[#242424] mb-1.5"
                >
                  Password
                </label>
                <PasswordInput
                  id="reg-password"
                  required
                  minLength={10}
                  autoComplete="new-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="At least 10 characters (upper, lower, number/symbol)"
                  className="w-full px-4 min-h-[48px] text-base border border-[#D4D4D0] rounded-lg focus:outline-none focus:border-[#E7742B]"
                />
              </div>

              <div>
                <label
                  htmlFor="reg-confirm-password"
                  className="block text-sm font-medium text-[#242424] mb-1.5"
                >
                  Confirm Password
                </label>
                <PasswordInput
                  id="reg-confirm-password"
                  required
                  minLength={10}
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter your password"
                  className="w-full px-4 min-h-[48px] text-base border border-[#D4D4D0] rounded-lg focus:outline-none focus:border-[#E7742B]"
                />
              </div>

              <div>
                <label
                  htmlFor="reg-recovery-word"
                  className="block text-sm font-medium text-[#242424] mb-1.5"
                >
                  Password Recovery Word or Name
                </label>
                <input
                  id="reg-recovery-word"
                  required
                  minLength={3}
                  maxLength={48}
                  value={recoveryWord}
                  onChange={(e) => setRecoveryWord(e.target.value)}
                  placeholder="e.g. A memorable name, nickname, or word"
                  className="w-full px-4 min-h-[48px] text-base border border-[#D4D4D0] rounded-lg focus:outline-none focus:border-[#E7742B]"
                />
                <p className="text-xs text-[#5C5C58] mt-1 leading-relaxed">
                  If you ever forget your password, enter this word/name to reset it securely. It is encrypted and never shown to anyone.
                </p>
              </div>

              <button
                type="submit"
                disabled={loading || cooldown.secondsLeft > 0}
                className="w-full min-h-[50px] px-4 text-base font-semibold text-white bg-[#25A937] hover:bg-[#1E822C] disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
              >
                {cooldown.secondsLeft > 0
                  ? `Try Again in ${formatCountdown(cooldown.secondsLeft)}`
                  : loading
                  ? 'Creating Account…'
                  : 'Create Account'}
              </button>

              <button
                type="button"
                onClick={() => {
                  setVerifiedStudent(null);
                  setRegistrationToken(null);
                  setDepartmentId('');
                  setVerificationName('');
                  setFullName('');
                  setPassword('');
                  setConfirmPassword('');
                  resetMessages();
                }}
                className="w-full text-center text-xs text-[#5C5C58] hover:text-[#242424] hover:underline cursor-pointer inline-flex items-center justify-center gap-1"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Use a different matriculation number
              </button>
            </form>
          )}

          {/* PASSWORD RECOVERY */}
          {authTab === 'recovery' && (
            <div className="space-y-4">
              {emailAvailable && (
                <div className="grid grid-cols-2 p-1 bg-[#F4F4F1] rounded-lg">
                  <button
                    type="button"
                    onClick={() => {
                      setRecoveryMethod('word');
                      resetMessages();
                    }}
                    className={`min-h-[38px] text-xs font-semibold rounded-md cursor-pointer transition-colors ${
                      recoveryMethod === 'word'
                        ? 'bg-white text-[#242424] shadow-xs'
                        : 'text-[#5C5C58] hover:text-[#242424]'
                    }`}
                  >
                    Recovery Word
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setRecoveryMethod('email');
                      resetMessages();
                    }}
                    className={`min-h-[38px] text-xs font-semibold rounded-md cursor-pointer transition-colors ${
                      recoveryMethod === 'email'
                        ? 'bg-white text-[#242424] shadow-xs'
                        : 'text-[#5C5C58] hover:text-[#242424]'
                    }`}
                  >
                    Email Code
                  </button>
                </div>
              )}

              {recoveryMethod === 'word' || !emailAvailable ? (
                <form onSubmit={handleRecoverByWord} className="space-y-4">
                  <p className="text-xs text-[#5C5C58] leading-relaxed">
                    Enter your matriculation number and the recovery word or name you chose when registering to set a new password.
                  </p>
                  <div>
                    <label
                      htmlFor="rec-matric"
                      className="block text-sm font-medium text-[#242424] mb-1.5"
                    >
                      Matriculation Number
                    </label>
                    <input
                      id="rec-matric"
                      required
                      autoComplete="username"
                      value={matricNumber}
                      onChange={(e) => setMatricNumber(e.target.value)}
                      placeholder="e.g. ENG/COE/2023/001"
                      className="w-full px-4 min-h-[48px] text-base font-mono uppercase border border-[#D4D4D0] rounded-lg focus:outline-none focus:border-[#E7742B]"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="rec-word"
                      className="block text-sm font-medium text-[#242424] mb-1.5"
                    >
                      Recovery Word or Name
                    </label>
                    <input
                      id="rec-word"
                      required
                      minLength={3}
                      maxLength={48}
                      value={recoveryWord}
                      onChange={(e) => setRecoveryWord(e.target.value)}
                      placeholder="Enter your saved recovery word or name"
                      className="w-full px-4 min-h-[48px] text-base border border-[#D4D4D0] rounded-lg focus:outline-none focus:border-[#E7742B]"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="rec-word-pass"
                      className="block text-sm font-medium text-[#242424] mb-1.5"
                    >
                      New Password
                    </label>
                    <PasswordInput
                      id="rec-word-pass"
                      required
                      minLength={6}
                      autoComplete="new-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="At least 6 characters"
                      className="w-full px-4 min-h-[48px] text-base border border-[#D4D4D0] rounded-lg focus:outline-none focus:border-[#E7742B]"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="rec-word-confirm"
                      className="block text-sm font-medium text-[#242424] mb-1.5"
                    >
                      Confirm New Password
                    </label>
                    <PasswordInput
                      id="rec-word-confirm"
                      required
                      minLength={6}
                      autoComplete="new-password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Re-enter your new password"
                      className="w-full px-4 min-h-[48px] text-base border border-[#D4D4D0] rounded-lg focus:outline-none focus:border-[#E7742B]"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={loading || cooldown.secondsLeft > 0}
                    className="w-full min-h-[50px] text-base font-semibold text-white bg-[#E7742B] hover:bg-[#CF621E] disabled:opacity-60 rounded-lg cursor-pointer"
                  >
                    {cooldown.secondsLeft > 0
                      ? `Try Again in ${formatCountdown(cooldown.secondsLeft)}`
                      : loading
                      ? 'Resetting Password…'
                      : 'Reset My Password'}
                  </button>
                </form>
              ) : (
                <form onSubmit={handleResetPassword} className="space-y-4">
                  <div>
                    <label
                      htmlFor="rec-email"
                      className="block text-sm font-medium text-[#242424] mb-1.5"
                    >
                      Recovery Email Address
                    </label>
                    <div className="flex gap-2">
                      <input
                        id="rec-email"
                        required
                        type="email"
                        value={recoveryEmail}
                        onChange={(e) => setRecoveryEmail(e.target.value)}
                        placeholder="you@example.com"
                        className="flex-1 px-3.5 min-h-[46px] text-sm border border-[#D4D4D0] rounded-lg focus:outline-none focus:border-[#E7742B]"
                      />
                      <button
                        type="button"
                        disabled={loading || cooldown.secondsLeft > 0}
                        onClick={() => void handleRequestRecoveryOtp()}
                        className="px-4 min-h-[46px] text-xs font-semibold text-white bg-[#242424] hover:bg-black disabled:opacity-60 rounded-lg shrink-0 cursor-pointer"
                      >
                        {cooldown.secondsLeft > 0
                          ? formatCountdown(cooldown.secondsLeft)
                          : otpRequested
                          ? 'Resend'
                          : 'Send Code'}
                      </button>
                    </div>
                  </div>
                  <div>
                    <label
                      htmlFor="rec-otp"
                      className="block text-sm font-medium text-[#242424] mb-1.5"
                    >
                      6-Digit Reset Code
                    </label>
                    <input
                      id="rec-otp"
                      required
                      maxLength={6}
                      pattern="\d{6}"
                      value={otpCode}
                      onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      placeholder="000000"
                      className="w-full px-4 min-h-[46px] text-base font-mono tracking-widest border border-[#D4D4D0] rounded-lg focus:outline-none focus:border-[#E7742B]"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="rec-pass"
                      className="block text-sm font-medium text-[#242424] mb-1.5"
                    >
                      New Password (min 6 characters)
                    </label>
                    <PasswordInput
                      id="rec-pass"
                      required
                      minLength={6}
                      autoComplete="new-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="At least 6 characters"
                      className="w-full px-4 min-h-[46px] text-base border border-[#D4D4D0] rounded-lg focus:outline-none focus:border-[#E7742B]"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="rec-confirm"
                      className="block text-sm font-medium text-[#242424] mb-1.5"
                    >
                      Confirm New Password
                    </label>
                    <PasswordInput
                      id="rec-confirm"
                      required
                      minLength={6}
                      autoComplete="new-password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Re-enter your new password"
                      className="w-full px-4 min-h-[46px] text-base border border-[#D4D4D0] rounded-lg focus:outline-none focus:border-[#E7742B]"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={loading || cooldown.secondsLeft > 0}
                    className="w-full min-h-[48px] text-sm font-semibold text-white bg-[#E7742B] hover:bg-[#CF621E] disabled:opacity-60 rounded-lg cursor-pointer"
                  >
                    {cooldown.secondsLeft > 0
                      ? `Try Again in ${formatCountdown(cooldown.secondsLeft)}`
                      : loading
                      ? 'Updating…'
                      : 'Reset Password'}
                  </button>
                </form>
              )}

              <button
                type="button"
                onClick={() => switchTab('login')}
                className="w-full text-center text-sm text-[#5C5C58] hover:text-[#242424] hover:underline cursor-pointer"
              >
                ← Back to Sign In
              </button>
            </div>
          )}

          {/* Footer links */}
          <div className="flex items-center justify-between text-xs text-[#5C5C58] pt-4 border-t border-[#E5E5E2]">
            <button
              type="button"
              onClick={() =>
                onNavigate({ page: isStudent ? 'login-candidate' : 'login-student' })
              }
              className="hover:text-[#242424] hover:underline cursor-pointer min-h-[36px]"
            >
              {isStudent ? 'Candidate Login →' : 'Student Login →'}
            </button>
            <button
              type="button"
              onClick={() => onNavigate({ page: 'login-admin' })}
              className="hover:text-[#242424] hover:underline cursor-pointer min-h-[36px]"
            >
              Officer Login
            </button>
          </div>
        </div>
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
  const cooldown = useCooldownTimer(() => {
    setError(null);
  });

  const handleAdminError = (err: unknown, fallback: string) => {
    const msg = err instanceof Error ? err.message : fallback;
    const retrySec = extractRetrySeconds(err);
    if (retrySec) {
      cooldown.start(retrySec);
    }
    setError(msg);
  };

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
      handleAdminError(err, 'Unable to claim passcode.');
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
      handleAdminError(err, 'Invalid officer credentials.');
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

        {cooldown.secondsLeft > 0 ? (
          <CooldownBanner
            secondsLeft={cooldown.secondsLeft}
            totalSeconds={cooldown.totalSeconds}
            message={error || 'Too many failed sign-in attempts. Please wait before trying again.'}
          />
        ) : error ? (
          <div className="p-3 text-xs text-[#B91C1C] bg-[#FEF2F2] border border-[#B91C1C]/30 rounded-md">
            {error}
          </div>
        ) : null}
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
              <PasswordInput
                required
                minLength={8}
                value={passcode}
                onChange={(e) => setPasscode(e.target.value)}
                className="w-full px-3 py-2.5 text-sm border border-[#E5E5E2] rounded-md focus:border-[#E7742B]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#242424] mb-1.5">
                Confirm Passcode
              </label>
              <PasswordInput
                required
                minLength={8}
                value={confirmPasscode}
                onChange={(e) => setConfirmPasscode(e.target.value)}
                className="w-full px-3 py-2.5 text-sm border border-[#E5E5E2] rounded-md focus:border-[#E7742B]"
              />
            </div>
            <button
              type="submit"
              disabled={loading || cooldown.secondsLeft > 0}
              className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-[#242424] hover:bg-black disabled:opacity-60 rounded-md cursor-pointer"
            >
              {cooldown.secondsLeft > 0
                ? `Try Again in ${formatCountdown(cooldown.secondsLeft)}`
                : loading
                ? 'Securing…'
                : 'Set Initial Admin Passcode'}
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
              <PasswordInput
                required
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
              disabled={loading || cooldown.secondsLeft > 0}
              className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-[#242424] hover:bg-black disabled:opacity-60 rounded-md inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <Lock className="w-4 h-4" />
              {cooldown.secondsLeft > 0
                ? `Try Again in ${formatCountdown(cooldown.secondsLeft)}`
                : loading
                ? 'Signing In…'
                : 'Sign In to Admin Console'}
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
