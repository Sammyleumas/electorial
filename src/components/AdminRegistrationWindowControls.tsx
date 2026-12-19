import { AlertTriangle, Lock, Play, X } from 'lucide-react';
import { useState } from 'react';
import { apiFetch, formatDateTime } from '../lib/api.ts';
import type { Election } from '../shared/types.ts';

interface AdminRegistrationWindowControlsProps {
  election: Election;
  serverTimeIso: string;
  canControl: boolean;
  onUpdated: (message: string) => Promise<void> | void;
  onError: (message: string) => void;
}

export function AdminRegistrationWindowControls({
  election,
  serverTimeIso,
  canControl,
  onUpdated,
  onError,
}: AdminRegistrationWindowControlsProps) {
  const [confirmMode, setConfirmMode] = useState<'open' | 'close' | null>(null);
  const [busy, setBusy] = useState(false);

  const registrationStatus: 'open' | 'closed' = election.registrationStatus ?? 'open';
  const isOpen = registrationStatus === 'open';
  const canOpen = canControl && !isOpen;
  const canClose = canControl && isOpen;

  const handleConfirm = async () => {
    if (!confirmMode || busy) return;
    setBusy(true);
    try {
      const endpoint =
        confirmMode === 'open'
          ? `/api/admin/elections/${encodeURIComponent(election.id)}/open-registration`
          : `/api/admin/elections/${encodeURIComponent(election.id)}/close-registration`;
      const res = await apiFetch<{ election: Election; message: string }>(endpoint, {
        method: 'POST',
      });
      setConfirmMode(null);
      await onUpdated(res.message);
    } catch (err) {
      setConfirmMode(null);
      onError(err instanceof Error ? err.message : 'Unable to update registration window.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <section className="bg-white border border-[#E5E5E2] rounded-xl p-5 sm:p-6 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5">
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-[#5C5C58]">
              Manual Registration Control · Server Time: {formatDateTime(serverTimeIso)}
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="text-lg font-bold text-[#242424]">Student Registration Window</h2>
              <span
                className={`inline-flex items-center px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wide rounded-full border ${
                  isOpen
                    ? 'bg-[#EEF8F0] border-[#25A937] text-[#1E822C]'
                    : 'bg-[#FEF2F2] border-[#B91C1C]/40 text-[#B91C1C]'
                }`}
              >
                {isOpen ? 'REGISTRATION OPEN' : 'REGISTRATION CLOSED'}
              </span>
            </div>
            <p className="text-xs text-[#5C5C58]">
              Independent from voting status. Closing registration blocks new student sign-ups
              while existing registered accounts remain active and can still sign in.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <button
              type="button"
              disabled={!canOpen || busy}
              onClick={() => setConfirmMode('open')}
              className="inline-flex items-center justify-center gap-2 px-5 min-h-[46px] text-xs font-bold uppercase tracking-wide text-white bg-[#25A937] hover:bg-[#1E822C] disabled:bg-[#E5E5E2] disabled:text-[#5C5C58] disabled:cursor-not-allowed rounded-lg transition-colors cursor-pointer whitespace-nowrap"
            >
              <Play className="w-4 h-4" />
              OPEN REGISTRATION
            </button>
            <button
              type="button"
              disabled={!canClose || busy}
              onClick={() => setConfirmMode('close')}
              className="inline-flex items-center justify-center gap-2 px-5 min-h-[46px] text-xs font-bold uppercase tracking-wide text-white bg-[#242424] hover:bg-black disabled:bg-[#E5E5E2] disabled:text-[#5C5C58] disabled:cursor-not-allowed rounded-lg transition-colors cursor-pointer whitespace-nowrap"
            >
              <Lock className="w-4 h-4" />
              CLOSE REGISTRATION
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-4 border-t border-[#E5E5E2] text-xs">
          <div className="flex flex-col gap-0.5">
            <span className="text-[#5C5C58]">Last Opened</span>
            <span className="font-mono text-[#242424] tabular-nums">
              {election.registrationOpenedAt
                ? `${formatDateTime(election.registrationOpenedAt)}${election.registrationOpenedByName ? ` · ${election.registrationOpenedByName}` : ''}`
                : 'Open by default'}
            </span>
          </div>
          <div className="flex flex-col gap-0.5">
            <span className="text-[#5C5C58]">Last Closed</span>
            <span className="font-mono text-[#242424] tabular-nums">
              {election.registrationClosedAt
                ? `${formatDateTime(election.registrationClosedAt)}${election.registrationClosedByName ? ` · ${election.registrationClosedByName}` : ''}`
                : 'Not yet closed'}
            </span>
          </div>
        </div>

        {!canControl && (
          <p className="text-xs text-[#5C5C58]">
            Only authorized administrators (Super Administrator or Election Chairperson) can open or
            close student registration.
          </p>
        )}
      </section>

      {confirmMode && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50"
          role="dialog"
          aria-modal="true"
          aria-labelledby="registration-control-dialog-title"
        >
          <div className="w-full max-w-md bg-white border border-[#E5E5E2] rounded-2xl p-6 space-y-5 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div
                  className={`h-10 w-10 rounded-full flex items-center justify-center shrink-0 ${
                    confirmMode === 'open'
                      ? 'bg-[#EEF8F0] text-[#25A937]'
                      : 'bg-[#FEF2F2] text-[#B91C1C]'
                  }`}
                >
                  {confirmMode === 'open' ? (
                    <Play className="w-5 h-5" />
                  ) : (
                    <AlertTriangle className="w-5 h-5" />
                  )}
                </div>
                <h3
                  id="registration-control-dialog-title"
                  className="text-base font-bold text-[#242424]"
                >
                  {confirmMode === 'open' ? 'Open Student Registration' : 'Close Student Registration'}
                </h3>
              </div>
              <button
                type="button"
                aria-label="Close dialog"
                disabled={busy}
                onClick={() => setConfirmMode(null)}
                className="p-1 text-[#5C5C58] hover:text-[#242424] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-sm text-[#242424] leading-relaxed">
              {confirmMode === 'open'
                ? 'Are you sure you want to open student registration?'
                : 'Are you sure you want to close student registration?'}
            </p>
            <p className="text-xs text-[#5C5C58]">
              {confirmMode === 'open'
                ? 'Eligible students on the official register who have not yet registered will be able to create accounts. Existing accounts and passwords remain untouched, and duplicate registrations stay blocked.'
                : 'New student account registrations will be rejected immediately. Existing registered students can continue signing in and voting when the voting window is open.'}
            </p>

            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5 pt-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmMode(null)}
                className="px-4 min-h-[44px] text-sm font-medium text-[#242424] bg-white border border-[#E5E5E2] hover:border-[#242424] rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleConfirm()}
                className={`px-5 min-h-[44px] text-sm font-semibold text-white rounded-lg cursor-pointer disabled:opacity-60 ${
                  confirmMode === 'open'
                    ? 'bg-[#25A937] hover:bg-[#1E822C]'
                    : 'bg-[#242424] hover:bg-black'
                }`}
              >
                {busy
                  ? 'Updating…'
                  : confirmMode === 'open'
                    ? 'Confirm & Open Registration'
                    : 'Confirm & Close Registration'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
