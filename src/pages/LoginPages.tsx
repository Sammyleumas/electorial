import { CheckCircle2, KeyRound, Lock, Mail, Search, ShieldCheck, UserPlus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { NuesaLogo } from '../components/Brand.tsx';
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
    <div className="max-w-md mx-auto px-4 py-12 sm:py-16">
      <div className="border border-[#E5E5E2] rounded-lg bg-white p-6 sm:p-8 space-y-5">
        <div className="space-y-2 text-center">
          <div className="flex justify-center">
            <NuesaLogo size={48} />
          </div>
          <h1 className="text-2xl font-bold text-[#242424]">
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
          <p className="text-xs text-[#5C5C58] leading-relaxed">
            {authTab === 'signup'
              ? 'Register with your official matriculation number, any valid email address, and a secure password. Accounts require Election Committee approval before voting.'
              : authTab === 'recovery'
                ? 'Request a 6-digit one-time verification code to reset your account password securely.'
                : isStudent
                  ? 'Sign in with your matriculation number (e.g. ENG/COE/2023/001) or registered email and password.'
                  : 'Candidate nomination is separate from voter approval. Sign in with your registered student account.'}
          </p>
        </div>

        <div className="grid grid-cols-2 border border-[#E5E5E2] rounded-md p-1 bg-[#F7F7F5]">
          <button
            type="button"
            onClick={() => {
              setAuthTab('login');
              resetMessages();
            }}
            className={`py-2 text-xs font-semibold rounded transition-colors cursor-pointer ${
              authTab === 'login'
                ? 'bg-white text-[#242424] border border-[#E5E5E2]'
                : 'text-[#5C5C58] hover:text-[#242424]'
            }`}
          >
            Sign In
          </button>
          <button
            type="button"
            onClick={() => {
              setAuthTab('signup');
              resetMessages();
            }}
            className={`py-2 text-xs font-semibold rounded transition-colors cursor-pointer inline-flex items-center justify-center gap-1.5 ${
              authTab === 'signup'
                ? 'bg-white text-[#242424] border border-[#E5E5E2]'
                : 'text-[#5C5C58] hover:text-[#242424]'
            }`}
          >
            <UserPlus className="w-3.5 h-3.5" />
            Register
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

        {error && (
          <div className="p-3 text-xs text-[#B91C1C] bg-[#FEF2F2] border border-[#B91C1C]/30 rounded-md">
            {error}
          </div>
        )}
        {notice && (
          <div className="p-3 text-xs text-[#1E822C] bg-[#F0FDF4] border border-[#25A937]/40 rounded-md">
            <p>{notice}</p>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {authTab === 'signup' && (
            <>
              <div>
                <label className="block text-xs font-medium text-[#242424] mb-1.5">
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
                        const matchedDept = departments.find((d) => d.code.toUpperCase() === codeMatch[1]);
                        if (matchedDept) setSelfDepartmentId(matchedDept.id);
                      }
                    }}
                    placeholder="e.g. ENG/COE/2023/001"
                    pattern="^[Ee][Nn][Gg]/([Cc][Oo][Ee]|[Cc][Hh][Ee]|[Aa][Gg][Ee]|[Cc][Ii][Ee]|[Mm][Ee][Ee]|[Ee][Ee][Ee])/\d{4}/\d{2,6}$"
                    className="flex-1 px-3 py-2.5 text-sm font-mono uppercase border border-[#E5E5E2] rounded-md focus:border-[#E7742B]"
                  />
                  <button
                    type="button"
                    onClick={handleLookupRegister}
                    disabled={lookupLoading}
                    className="px-3 py-2 text-xs font-semibold border border-[#E5E5E2] bg-[#F7F7F5] hover:bg-[#EFEFED] text-[#242424] rounded-md inline-flex items-center gap-1 cursor-pointer shrink-0"
                  >
                    <Search className="w-3.5 h-3.5" />
                    {lookupLoading ? 'Checking…' : 'Check'}
                  </button>
                </div>
                <p className="text-[11px] text-[#5C5C58] mt-1.5 font-mono leading-relaxed">
                  Patterns: ENG/COE/Year/No • ENG/CHE/Year/No • ENG/AGE/Year/No • ENG/CIE/Year/No • ENG/MEE/Year/No
                </p>
              </div>

              {lookupResult?.found && lookupResult.official && (
                <div className="p-3 bg-[#F7F7F5] border border-[#E5E5E2] rounded-md text-xs space-y-1">
                  <p className="font-semibold text-[#242424] flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 text-[#25A937]" />
                    Official Register Record (Read-Only)
                  </p>
                  <p className="text-[#242424] font-medium">{lookupResult.official.fullName}</p>
                  <p className="text-[#5C5C58]">
                    {lookupResult.official.departmentCode} — {lookupResult.official.departmentName} •{' '}
                    {lookupResult.official.academicLevel} Level • {lookupResult.official.academicSession}
                  </p>
                  <p className="text-[11px] text-[#5C5C58]">
                    Standing: <span className="uppercase font-semibold">{lookupResult.official.studentStatus}</span>. Students cannot edit official register fields directly.
                  </p>
                </div>
              )}
            </>
          )}

          {authTab === 'login' && loginMethod === 'password' && loginIdType === 'matric' ? (
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="block text-xs font-medium text-[#242424]">
                  Matriculation Number
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setLoginIdType('email');
                    resetMessages();
                  }}
                  className="text-[11px] text-[#5C5C58] hover:text-[#242424] underline cursor-pointer"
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
                className="w-full px-3 py-2.5 text-sm font-mono uppercase border border-[#E5E5E2] rounded-md focus:border-[#E7742B]"
              />
              <p className="text-[11px] text-[#5C5C58] mt-1 font-mono leading-relaxed">
                COE (Computer) • CHE (Chemical) • AGE (Agric) • CIE (Civil) • MEE (Mechanical)
              </p>
            </div>
          ) : (
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="block text-xs font-medium text-[#242424]">
                  Email Address
                </label>
                {authTab === 'login' && loginMethod === 'password' && (
                  <button
                    type="button"
                    onClick={() => {
                      setLoginIdType('matric');
                      resetMessages();
                    }}
                    className="text-[11px] text-[#5C5C58] hover:text-[#242424] underline cursor-pointer"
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
                className="w-full px-3 py-2.5 text-sm border border-[#E5E5E2] rounded-md focus:border-[#E7742B]"
              />
              {authTab === 'signup' && (
                <p className="text-[11px] text-[#5C5C58] mt-1">
                  Any valid email address is accepted (Gmail, Yahoo, Outlook, or university email).
                </p>
              )}
            </div>
          )}

          {authTab === 'login' && (
            <div className="flex items-center justify-between text-xs">
              <button
                type="button"
                onClick={() => {
                  setLoginMethod(loginMethod === 'password' ? 'otp' : 'password');
                  setOtpRequested(false);
                  setOtpCode('');
                  resetMessages();
                }}
                className="text-[#E7742B] font-medium hover:underline inline-flex items-center gap-1 cursor-pointer"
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
                className="text-[#5C5C58] hover:text-[#242424] hover:underline cursor-pointer"
              >
                Forgot password?
              </button>
            </div>
          )}

          {(authTab === 'signup' || (authTab === 'login' && loginMethod === 'password')) && (
            <div>
              <label className="block text-xs font-medium text-[#242424] mb-1.5">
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
                placeholder={authTab === 'signup' ? 'Minimum 8 characters' : 'Enter your password'}
                className="w-full px-3 py-2.5 text-sm border border-[#E5E5E2] rounded-md focus:border-[#E7742B]"
              />
              {authTab === 'login' && (
                <label className="mt-2.5 inline-flex items-center gap-2 text-xs text-[#5C5C58] cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={rememberId}
                    onChange={(e) => setRememberId(e.target.checked)}
                    className="w-3.5 h-3.5 accent-[#E7742B]"
                  />
                  Remember my matric / email on this device
                </label>
              )}
            </div>
          )}

          {authTab === 'signup' && (
            <>
              <div>
                <label className="block text-xs font-medium text-[#242424] mb-1.5">
                  Confirm Password
                </label>
                <input
                  required
                  minLength={8}
                  type="password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter password"
                  className="w-full px-3 py-2.5 text-sm border border-[#E5E5E2] rounded-md focus:border-[#E7742B]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#242424] mb-1.5">
                  Phone Number{' '}
                  <span className="text-[#5C5C58] font-normal">
                    {smsAvailable ? '(optional, for SMS OTP)' : '(optional — SMS alerts not configured)'}
                  </span>
                </label>
                <input
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+2348012345678"
                  className="w-full px-3 py-2.5 text-sm border border-[#E5E5E2] rounded-md focus:border-[#E7742B]"
                />
              </div>

              <div className="space-y-3 pt-1">
                <div>
                  <label className="block text-xs font-medium text-[#242424] mb-1.5">
                    Full Name
                  </label>
                  <input
                    required={!lookupResult?.found}
                    value={selfFullName}
                    onChange={(e) => setSelfFullName(e.target.value)}
                    placeholder={lookupResult?.official?.fullName || 'Enter your full name'}
                    className="w-full px-3 py-2.5 text-sm bg-white border border-[#E5E5E2] rounded-md focus:border-[#E7742B]"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-xs font-medium text-[#242424] mb-1.5">
                      Department
                    </label>
                    <select
                      value={selfDepartmentId}
                      onChange={(e) => setSelfDepartmentId(e.target.value)}
                      className="w-full px-2.5 py-2.5 text-xs bg-white border border-[#E5E5E2] rounded-md focus:border-[#E7742B]"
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
                    <label className="block text-xs font-medium text-[#242424] mb-1.5">
                      Academic Level
                    </label>
                    <select
                      value={selfAcademicLevel}
                      onChange={(e) => setSelfAcademicLevel(e.target.value)}
                      className="w-full px-2.5 py-2.5 text-xs bg-white border border-[#E5E5E2] rounded-md focus:border-[#E7742B]"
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

              <div className="p-3 bg-[#F7F7F5] border border-[#E5E5E2] rounded-md text-[11px] text-[#5C5C58]">
                You can register right away. After submitting, your account status will be <strong>Pending Admin Approval</strong> until an Election Committee officer reviews and approves it for voting.
              </div>
            </>
          )}

          {(authTab === 'recovery' || (authTab === 'login' && loginMethod === 'otp')) && (
            <div className="space-y-3 p-3.5 bg-[#F7F7F5] border border-[#E5E5E2] rounded-md">
              <div className="flex items-center justify-between gap-2">
                <select
                  value={otpChannel}
                  onChange={(e) => setOtpChannel(e.target.value as 'email' | 'sms')}
                  className="px-2.5 py-2 text-xs bg-white border border-[#E5E5E2] rounded-md"
                >
                  <option value="email">Send OTP via Email</option>
                  <option value="sms">
                    {smsAvailable ? 'Send OTP via SMS' : 'Send OTP via SMS (Not Configured)'}
                  </option>
                </select>
                <button
                  type="button"
                  disabled={loading || (otpChannel === 'sms' && !smsAvailable)}
                  onClick={() =>
                    handleRequestOtp(authTab === 'recovery' ? 'password_recovery' : 'login')
                  }
                  className="px-3 py-2 text-xs font-semibold text-white bg-[#242424] hover:bg-black disabled:opacity-50 disabled:cursor-not-allowed rounded-md cursor-pointer"
                >
                  {otpRequested ? 'Resend Code' : 'Send 6-Digit OTP'}
                </button>
              </div>
              {otpChannel === 'sms' && !smsAvailable && (
                <p className="text-[11px] text-[#92400E] bg-[#FEF3C7] border border-[#F59E0B]/40 rounded px-2.5 py-2">
                  SMS delivery is not configured on this server. Switch to <strong>Send OTP via Email</strong> to receive your 6-digit verification code.
                </p>
              )}
              <div>
                <label className="block text-xs font-medium text-[#242424] mb-1">
                  6-Digit Verification Code
                </label>
                <input
                  required
                  maxLength={6}
                  pattern="\d{6}"
                  value={otpCode}
                  onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="000000"
                  className="w-full px-3 py-2.5 text-sm font-mono tracking-widest bg-white border border-[#E5E5E2] rounded-md focus:border-[#E7742B]"
                />
              </div>
              {authTab === 'recovery' && (
                <>
                  <div>
                    <label className="block text-xs font-medium text-[#242424] mb-1">
                      New Password (min 8 chars)
                    </label>
                    <input
                      required
                      minLength={8}
                      type="password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-white border border-[#E5E5E2] rounded-md"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#242424] mb-1">
                      Confirm New Password
                    </label>
                    <input
                      required
                      minLength={8}
                      type="password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-white border border-[#E5E5E2] rounded-md"
                    />
                  </div>
                </>
              )}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-[#E7742B] hover:bg-[#CF621E] disabled:opacity-60 rounded-md transition-colors cursor-pointer"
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
            className="w-full text-center text-xs text-[#5C5C58] hover:text-[#242424] hover:underline cursor-pointer"
          >
            ← Back to Sign In
          </button>
        )}

        <div className="flex items-center justify-between text-xs text-[#5C5C58] pt-3 border-t border-[#E5E5E2]">
          <button
            type="button"
            onClick={() => onNavigate({ page: isStudent ? 'login-candidate' : 'login-student' })}
            className="hover:text-[#242424] hover:underline cursor-pointer"
          >
            {isStudent ? 'Candidate Login →' : 'Voter Login →'}
          </button>
          <button
            type="button"
            onClick={() => onNavigate({ page: 'login-admin' })}
            className="hover:text-[#242424] hover:underline cursor-pointer"
          >
            Election Officer Login
          </button>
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
