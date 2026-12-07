import { CheckCircle2, KeyRound, Lock, ShieldAlert, X } from 'lucide-react';
import { useState } from 'react';
import { apiFetch, formatDateTime, setSessionToken } from '../lib/api.ts';
import {
  ADMIN_ROLE_LABELS,
  type AdminUserAccount,
  type AuthSessionUser,
} from '../shared/types.ts';

interface AdminPasswordChangeCardProps {
  user: AuthSessionUser;
  mustChangeNotice?: boolean;
  onPasswordChanged: (updatedUser: AuthSessionUser, message: string) => void;
}

export function AdminPasswordChangeCard({
  user,
  mustChangeNotice,
  onPasswordChanged,
}: AdminPasswordChangeCardProps) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    if (newPassword.length < 8) {
      setError('New password must be at least 8 characters long.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('New passwords do not match.');
      return;
    }
    if (currentPassword === newPassword) {
      setError('New password must be different from your current password.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiFetch<{
        ok: boolean;
        token: string;
        user: AuthSessionUser;
        updatedAt: string;
      }>('/api/admin/password/change', {
        method: 'POST',
        body: { currentPassword, newPassword, confirmPassword },
      });
      setSessionToken(res.token);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      const msg =
        'Your personal officer password has been updated. All older sessions were signed out.';
      setSuccess(msg);
      onPasswordChanged(res.user, msg);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update password.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      id="officer-password-panel"
      className="bg-white border border-[#E5E5E2] rounded-lg overflow-hidden"
    >
      <div className="px-5 py-3.5 border-b border-[#E5E5E2] flex items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-[#242424] flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-[#E7742B]" />
            My Official Role Password
          </h2>
          <p className="text-[11px] text-[#5C5C58] mt-0.5">
            Signed in as <span className="font-mono text-[#242424]">{user.email}</span>. Setting a
            personal password disables the shared initial passcode for your account.
          </p>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="p-5 space-y-4">
        {mustChangeNotice && (
          <div className="p-3 bg-[#FFF7ED] border border-[#E7742B]/40 rounded-md text-xs text-[#9A3412] flex items-start gap-2">
            <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-[#E7742B]" />
            <span>
              Your password was manually reset by the Super Administrator. Choose a new personal
              password below to clear this notice.
            </span>
          </div>
        )}

        {error && (
          <div className="p-3 text-xs text-[#B91C1C] bg-[#FEF2F2] border border-[#B91C1C]/30 rounded-md">
            {error}
          </div>
        )}
        {success && (
          <div className="p-3 text-xs text-[#1E822C] bg-[#F0FDF4] border border-[#25A937]/40 rounded-md flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{success}</span>
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-medium text-[#242424] mb-1.5">
              Current Password
            </label>
            <input
              required
              type="password"
              autoComplete="current-password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              placeholder="Current or initial passcode"
              className="w-full px-3 py-2 text-xs border border-[#E5E5E2] rounded-md focus:border-[#E7742B]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#242424] mb-1.5">
              New Password (min 8 chars)
            </label>
            <input
              required
              minLength={8}
              type="password"
              autoComplete="new-password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="Enter strong new password"
              className="w-full px-3 py-2 text-xs border border-[#E5E5E2] rounded-md focus:border-[#E7742B]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#242424] mb-1.5">
              Confirm New Password
            </label>
            <input
              required
              minLength={8}
              type="password"
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Re-enter new password"
              className="w-full px-3 py-2 text-xs border border-[#E5E5E2] rounded-md focus:border-[#E7742B]"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <p className="text-[11px] text-[#5C5C58]">
            Forgotten officer passwords can only be recovered via manual Super Admin reset.
          </p>
          <button
            type="submit"
            disabled={submitting}
            className="px-4 py-2 text-xs font-semibold text-white bg-[#E7742B] hover:bg-[#CF621E] disabled:opacity-60 rounded-md inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Lock className="w-3.5 h-3.5" />
            {submitting ? 'Updating…' : 'Update My Password'}
          </button>
        </div>
      </form>
    </div>
  );
}

interface AdminRolesTableProps {
  roles: AdminUserAccount[];
  currentUser: AuthSessionUser;
  onRolesUpdated: (message: string, selfUser?: AuthSessionUser) => void;
}

export function AdminRolesTable({
  roles,
  currentUser,
  onRolesUpdated,
}: AdminRolesTableProps) {
  const isSuperAdmin = currentUser.role === 'super_admin';
  const [target, setTarget] = useState<AdminUserAccount | null>(null);
  const [adminPassword, setAdminPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [reason, setReason] = useState('');
  const [requireChangeOnNextLogin, setRequireChangeOnNextLogin] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const openModal = (officer: AdminUserAccount) => {
    setTarget(officer);
    setAdminPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setReason('');
    setRequireChangeOnNextLogin(officer.id !== currentUser.id);
    setError(null);
  };

  const closeModal = () => {
    if (submitting) return;
    setTarget(null);
    setError(null);
  };

  const handleResetSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!target) return;
    setError(null);

    if (newPassword.length < 8) {
      setError('New password must be at least 8 characters long.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('New passwords do not match.');
      return;
    }
    if (reason.trim().length < 6) {
      setError('Provide a documented audit reason (at least 6 characters).');
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiFetch<{
        ok: boolean;
        officer: AdminUserAccount;
        updatedAt: string;
        token?: string;
        user?: AuthSessionUser;
      }>(`/api/admin/roles/${encodeURIComponent(target.id)}/reset-password`, {
        method: 'POST',
        body: {
          adminPassword,
          newPassword,
          confirmPassword,
          reason: reason.trim(),
          requireChangeOnNextLogin:
            target.id === currentUser.id ? false : requireChangeOnNextLogin,
        },
      });
      if (res.token) {
        setSessionToken(res.token);
      }
      const officerLabel = `${target.fullName} (${ADMIN_ROLE_LABELS[target.role]})`;
      setTarget(null);
      onRolesUpdated(
        `Password manually reset for ${officerLabel}. Previous sessions invalidated and logged.`,
        res.user
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reset officer password.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <div className="bg-white border border-[#E5E5E2] rounded-lg overflow-hidden">
        <div className="px-5 py-3 border-b border-[#E5E5E2] flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-[#242424]">Least-Privilege Admin Roles</h2>
            <p className="text-[11px] text-[#5C5C58] mt-0.5">
              Each officer maintains an individual password.{' '}
              {isSuperAdmin
                ? 'As Super Admin, you may manually reset any officer account with an audit reason.'
                : 'Contact the Super Administrator for forgotten-password recovery.'}
            </p>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-[#F7F7F5] border-b border-[#E5E5E2] text-[#5C5C58]">
              <tr>
                <th className="py-2.5 px-4">Officer</th>
                <th className="py-2.5 px-4">Email</th>
                <th className="py-2.5 px-4">Role</th>
                <th className="py-2.5 px-4">Department Scope</th>
                <th className="py-2.5 px-4">Password Status</th>
                {isSuperAdmin && <th className="py-2.5 px-4 text-right">Recovery Action</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E5E2]">
              {roles.map((r) => (
                <tr key={r.id}>
                  <td className="py-2.5 px-4 font-medium text-[#242424]">{r.fullName}</td>
                  <td className="py-2.5 px-4 font-mono text-[#5C5C58]">{r.email}</td>
                  <td className="py-2.5 px-4 text-[#C85A17] font-medium">
                    {ADMIN_ROLE_LABELS[r.role]}
                  </td>
                  <td className="py-2.5 px-4 text-[#5C5C58]">{r.departmentName}</td>
                  <td className="py-2.5 px-4">
                    {r.hasPersonalPassword ? (
                      <div className="space-y-0.5">
                        <span
                          className={`font-mono text-[11px] font-semibold uppercase ${
                            r.mustChangePassword ? 'text-[#C85A17]' : 'text-[#1E822C]'
                          }`}
                        >
                          {r.mustChangePassword ? 'Reset Required' : 'Personal Password Set'}
                        </span>
                        {r.passwordUpdatedAt && (
                          <p className="text-[10px] font-mono tabular-nums text-[#5C5C58]">
                            {formatDateTime(r.passwordUpdatedAt)}
                          </p>
                        )}
                      </div>
                    ) : (
                      <span className="font-mono text-[11px] uppercase text-[#5C5C58]">
                        Initial Passcode
                      </span>
                    )}
                  </td>
                  {isSuperAdmin && (
                    <td className="py-2.5 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => openModal(r)}
                        className="px-2.5 py-1.5 text-[11px] font-semibold text-[#242424] bg-[#F7F7F5] hover:bg-[#EFEFED] border border-[#E5E5E2] rounded cursor-pointer whitespace-nowrap"
                      >
                        Reset Password
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {target && (
        <div
          className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="reset-officer-password-title"
        >
          <div className="bg-white border border-[#E5E5E2] rounded-lg max-w-md w-full overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#E5E5E2] flex items-center justify-between">
              <div>
                <h3
                  id="reset-officer-password-title"
                  className="text-sm font-bold text-[#242424]"
                >
                  Manual Officer Password Reset
                </h3>
                <p className="text-[11px] text-[#5C5C58] mt-0.5">
                  {target.fullName} — {ADMIN_ROLE_LABELS[target.role]}
                </p>
              </div>
              <button
                type="button"
                aria-label="Close modal"
                onClick={closeModal}
                className="p-1 text-[#5C5C58] hover:text-[#242424] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleResetSubmit} className="p-5 space-y-3.5">
              {error && (
                <div className="p-3 text-xs text-[#B91C1C] bg-[#FEF2F2] border border-[#B91C1C]/30 rounded-md">
                  {error}
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-[#242424] mb-1">
                  New Temporary Password (min 8 chars)
                </label>
                <input
                  required
                  minLength={8}
                  type="password"
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Enter new password for officer"
                  className="w-full px-3 py-2 text-xs border border-[#E5E5E2] rounded-md focus:border-[#E7742B]"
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
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter new password"
                  className="w-full px-3 py-2 text-xs border border-[#E5E5E2] rounded-md focus:border-[#E7742B]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#242424] mb-1">
                  Mandatory Audit Reason
                </label>
                <textarea
                  required
                  minLength={6}
                  rows={2}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="e.g. Officer forgot password and requested reset in person"
                  className="w-full px-3 py-2 text-xs border border-[#E5E5E2] rounded-md focus:border-[#E7742B]"
                />
              </div>

              {target.id !== currentUser.id && (
                <label className="flex items-center gap-2 text-xs text-[#242424] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={requireChangeOnNextLogin}
                    onChange={(e) => setRequireChangeOnNextLogin(e.target.checked)}
                    className="accent-[#E7742B]"
                  />
                  Prompt officer to choose a personal password on next sign-in
                </label>
              )}

              <div className="pt-2 border-t border-[#E5E5E2]">
                <label className="block text-xs font-medium text-[#242424] mb-1">
                  Confirm Your Super Admin Password
                </label>
                <input
                  required
                  type="password"
                  autoComplete="current-password"
                  value={adminPassword}
                  onChange={(e) => setAdminPassword(e.target.value)}
                  placeholder="Re-enter your current password"
                  className="w-full px-3 py-2 text-xs border border-[#E5E5E2] rounded-md focus:border-[#E7742B]"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={closeModal}
                  className="px-3.5 py-2 text-xs font-medium text-[#5C5C58] hover:text-[#242424] border border-[#E5E5E2] rounded-md cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 text-xs font-semibold text-white bg-[#242424] hover:bg-black disabled:opacity-60 rounded-md cursor-pointer"
                >
                  {submitting ? 'Resetting…' : 'Confirm Password Reset'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
