import { Lock, ShieldCheck, UserCheck, UserPlus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { NuesaLogo } from '../components/Brand.tsx';
import type { AppRoute } from '../components/PublicLayout.tsx';
import { apiFetch, setSessionToken } from '../lib/api.ts';
import type { AuthSessionUser, Department } from '../shared/types.ts';

interface LoginProps {
  onSuccess: (user: AuthSessionUser) => void;
  onNavigate: (next: AppRoute) => void;
}

export function StudentOrCandidateLoginPage({
  mode,
  onSuccess,
  onNavigate,
}: LoginProps & { mode: 'student' | 'candidate' }) {
  const [authTab, setAuthTab] = useState<'login' | 'signup'>('login');
  const [fullName, setFullName] = useState('');
  const [matricNumber, setMatricNumber] = useState('');
  const [email, setEmail] = useState('');
  const [departmentId, setDepartmentId] = useState('dept_cpe');
  const [academicLevel, setAcademicLevel] = useState('300');
  const [phone, setPhone] = useState('');
  const [departments, setDepartments] = useState<Department[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isStudent = mode === 'student';

  useEffect(() => {
    apiFetch<{ departments: Department[] }>('/api/public/overview')
      .then((res) => {
        if (res.departments?.length) {
          setDepartments(res.departments);
          setDepartmentId((prev) =>
            res.departments.some((d) => d.id === prev) ? prev : res.departments[0].id
          );
        }
      })
      .catch(() => {
        // Department dropdown will fall back to default engineering codes if offline
      });
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      if (authTab === 'signup') {
        const endpoint = isStudent ? '/api/auth/student/signup' : '/api/auth/candidate/signup';
        const res = await apiFetch<{ token: string; user: AuthSessionUser }>(endpoint, {
          method: 'POST',
          body: {
            fullName,
            matricNumber,
            email,
            departmentId,
            academicLevel: Number(academicLevel),
            phone: phone.trim() || undefined,
          },
        });
        setSessionToken(res.token);
        onSuccess(res.user);
      } else {
        const endpoint = isStudent ? '/api/auth/student/login' : '/api/auth/candidate/login';
        const res = await apiFetch<{ token: string; user: AuthSessionUser }>(endpoint, {
          method: 'POST',
          body: { matricNumber, email },
        });
        setSessionToken(res.token);
        onSuccess(res.user);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : authTab === 'signup' ? 'Unable to sign up.' : 'Unable to sign in.');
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
          <h1 className="text-2xl font-bold text-[#242424]">
            {authTab === 'signup'
              ? isStudent
                ? 'Student / Voter Sign Up'
                : 'Candidate Portal Sign Up'
              : isStudent
                ? 'Student / Voter Login'
                : 'Candidate Portal Login'}
          </h1>
          <p className="text-xs text-[#5C5C58] leading-relaxed">
            {authTab === 'signup'
              ? 'Create your account using any valid email address (Gmail, Yahoo, Outlook, or school email) and your matriculation details.'
              : isStudent
                ? 'Sign in with your matriculation number and email address to complete accreditation or enter the ballot booth.'
                : 'Candidate registration is independent of voter accreditation. Sign in with your student details to submit or track a nomination.'}
          </p>
        </div>

        <div className="grid grid-cols-2 border border-[#E5E5E2] rounded-md p-1 bg-[#F7F7F5]">
          <button
            type="button"
            onClick={() => {
              setAuthTab('login');
              setError(null);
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
              setError(null);
            }}
            className={`py-2 text-xs font-semibold rounded transition-colors cursor-pointer inline-flex items-center justify-center gap-1.5 ${
              authTab === 'signup'
                ? 'bg-white text-[#242424] border border-[#E5E5E2]'
                : 'text-[#5C5C58] hover:text-[#242424]'
            }`}
          >
            <UserPlus className="w-3.5 h-3.5" />
            Sign Up
          </button>
        </div>

        {error && (
          <div className="p-3 text-xs text-[#B91C1C] bg-[#FEF2F2] border border-[#B91C1C]/30 rounded-md">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {authTab === 'signup' && (
            <div>
              <label className="block text-xs font-medium text-[#242424] mb-1.5">
                Full Name
              </label>
              <input
                required
                minLength={3}
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="e.g. Amina Yusuf"
                className="w-full px-3 py-2.5 text-sm border border-[#E5E5E2] rounded-md focus:border-[#E7742B]"
              />
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-[#242424] mb-1.5">
              Matriculation Number
            </label>
            <input
              required
              value={matricNumber}
              onChange={(e) => setMatricNumber(e.target.value)}
              placeholder={authTab === 'signup' ? 'e.g. ENG/2025/CPE/105' : 'ENG/2023/CVE/009'}
              className="w-full px-3 py-2.5 text-sm font-mono uppercase border border-[#E5E5E2] rounded-md focus:border-[#E7742B]"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[#242424] mb-1.5">
              Email Address
            </label>
            <input
              required
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              className="w-full px-3 py-2.5 text-sm border border-[#E5E5E2] rounded-md focus:border-[#E7742B]"
            />
            {authTab === 'signup' && (
              <p className="text-[11px] text-[#5C5C58] mt-1">
                Any valid email provider is accepted.
              </p>
            )}
          </div>

          {authTab === 'signup' && (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#242424] mb-1.5">
                    Department
                  </label>
                  <select
                    required
                    value={departmentId}
                    onChange={(e) => setDepartmentId(e.target.value)}
                    className="w-full px-3 py-2.5 text-sm border border-[#E5E5E2] rounded-md bg-white focus:border-[#E7742B]"
                  >
                    {departments.length > 0 ? (
                      departments.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.code} — {d.name}
                        </option>
                      ))
                    ) : (
                      <>
                        <option value="dept_cpe">CPE — Computer Engineering</option>
                        <option value="dept_eee">EEE — Electrical & Electronics</option>
                        <option value="dept_cve">CVE — Civil Engineering</option>
                        <option value="dept_mee">MEE — Mechanical Engineering</option>
                        <option value="dept_che">CHE — Chemical Engineering</option>
                      </>
                    )}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#242424] mb-1.5">
                    Academic Level
                  </label>
                  <select
                    required
                    value={academicLevel}
                    onChange={(e) => setAcademicLevel(e.target.value)}
                    className="w-full px-3 py-2.5 text-sm border border-[#E5E5E2] rounded-md bg-white focus:border-[#E7742B]"
                  >
                    {[100, 200, 300, 400, 500].map((lvl) => (
                      <option key={lvl} value={lvl}>
                        {lvl} Level
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#242424] mb-1.5">
                  Phone Number <span className="text-[#5C5C58] font-normal">(optional)</span>
                </label>
                <input
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+2348012345678"
                  className="w-full px-3 py-2.5 text-sm border border-[#E5E5E2] rounded-md focus:border-[#E7742B]"
                />
              </div>
            </>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-[#E7742B] hover:bg-[#CF621E] disabled:opacity-60 rounded-md transition-colors cursor-pointer"
          >
            {loading
              ? authTab === 'signup'
                ? 'Creating Account…'
                : 'Verifying Register…'
              : authTab === 'signup'
                ? isStudent
                  ? 'Create Account & Enter Voter Portal'
                  : 'Create Account & Enter Candidate Portal'
                : isStudent
                  ? 'Continue to Voter Portal'
                  : 'Continue to Candidate Portal'}
          </button>
        </form>

        {authTab === 'login' && (
          <div className="pt-4 border-t border-[#E5E5E2] space-y-2 text-xs text-[#5C5C58]">
            <p className="font-semibold text-[#242424] flex items-center gap-1.5">
              <UserCheck className="w-3.5 h-3.5 text-[#25A937]" />
              Sample seeded register records (for testing):
            </p>
            <div className="grid grid-cols-1 gap-1.5">
              {[
                ['ENG/2023/CVE/009', 'zainab.lawal@nuesa.edu.ng', 'Unaccredited 300L (CVE)'],
                ['ENG/2023/CPE/011', 'grace.oladipo@nuesa.edu.ng', 'Pending Candidate 300L (CPE)'],
                ['ENG/2021/CPE/001', 'amina.yusuf@nuesa.edu.ng', 'Approved Candidate 500L (CPE)'],
              ].map(([mat, em, note]) => (
                <button
                  key={mat}
                  type="button"
                  onClick={() => {
                    setMatricNumber(mat);
                    setEmail(em);
                  }}
                  className="text-left px-2.5 py-1.5 rounded bg-[#F7F7F5] hover:bg-[#EFEFED] flex items-center justify-between gap-2 cursor-pointer"
                >
                  <span className="font-mono text-[11px] text-[#242424]">{mat}</span>
                  <span className="text-[11px] text-[#5C5C58] truncate">{note}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="flex items-center justify-between text-xs text-[#5C5C58] pt-2">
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
  const [email, setEmail] = useState('chairperson@nuesa.edu.ng');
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
                Officer Role / Email
              </label>
              <select
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full px-3 py-2.5 text-sm border border-[#E5E5E2] rounded-md bg-white focus:border-[#E7742B]"
              >
                <option value="chairperson@nuesa.edu.ng">Election Chairperson (chairperson@nuesa.edu.ng)</option>
                <option value="superadmin@nuesa.edu.ng">Super Administrator (superadmin@nuesa.edu.ng)</option>
                <option value="registration@nuesa.edu.ng">Registration Officer — CPE (registration@nuesa.edu.ng)</option>
                <option value="candidates@nuesa.edu.ng">Candidate Officer (candidates@nuesa.edu.ng)</option>
                <option value="technical@nuesa.edu.ng">Technical Officer (technical@nuesa.edu.ng)</option>
                <option value="results@nuesa.edu.ng">Results Officer (results@nuesa.edu.ng)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#242424] mb-1.5">
                Committee Passcode
              </label>
              <input
                required
                type="password"
                value={passcode}
                onChange={(e) => setPasscode(e.target.value)}
                placeholder="Enter committee passcode"
                className="w-full px-3 py-2.5 text-sm border border-[#E5E5E2] rounded-md focus:border-[#E7742B]"
              />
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
