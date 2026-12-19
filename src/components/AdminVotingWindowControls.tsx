import { AlertTriangle, Lock, Play, X } from 'lucide-react';
import { useState } from 'react';
import { apiFetch, formatDateTime } from '../lib/api.ts';
import { ELECTION_STATUS_LABELS, type Election } from '../shared/types.ts';

interface AdminVotingWindowControlsProps {
  election: Election;
  serverTimeIso: string;
  canControl: boolean;
  onUpdated: (message: string) => Promise<void> | void;
  onError: (message: string) => void;
}

function getVotingStatusLabel(status: Election['status']): string {
  if (status === 'voting_open') return 'VOTING OPEN';
  if (
    status === 'voting_closed' ||
    status === 'results_under_review' ||
    status === 'results_verified' ||
    status === 'published'
  ) {
    return 'VOTING CLOSED';
  }
  if (status === 'accreditation_closed' || status === 'ready_for_voting') {
    return 'VOTING CLOSED';
  }
  return 'VOTING CLOSED';
}

export function AdminVotingWindowControls({
  election,
  serverTimeIso,
  canControl,
  onUpdated,
  onError,
}: AdminVotingWindowControlsProps) {
  const [confirmMode, setConfirmMode] = useState<'open' | 'close' | null>(null);
  const [busy, setBusy] = useState(false);

  const isOpen = election.status === 'voting_open';
  const wasPreviouslyClosed =
    election.status === 'voting_closed' ||
    election.status === 'results_under_review' ||
    election.status === 'results_verified' ||
    election.status === 'published';

  // Manual control: authorized admins can open or reopen voting whenever it is not already open
  const canOpen = canControl && !isOpen;
  const canClose = canControl && isOpen;

  const handleConfirm = async () => {
    if (!confirmMode || busy) return;
    setBusy(true);
    try {
      const endpoint =
        confirmMode === 'open'
          ? `/api/admin/elections/${encodeURIComponent(election.id)}/open-voting`
          : `/api/admin/elections/${encodeURIComponent(election.id)}/close-voting`;
      const res = await apiFetch<{ election: Election; message: string }>(endpoint, {
        method: 'POST',
      });
      setConfirmMode(null);
      await onUpdated(res.message);
    } catch (err) {
      setConfirmMode(null);
      onError(err instanceof Error ? err.message : 'Unable to update voting window.');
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
              Manual Voting Control · Server Time: {formatDateTime(serverTimeIso)}
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="text-lg font-bold text-[#242424]">Voting Window Management</h2>
              <span
                className={`inline-flex items-center px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wide rounded-full border ${
                  isOpen
                    ? 'bg-[#EEF8F0] border-[#25A937] text-[#1E822C]'
                    : 'bg-[#F7F7F5] border-[#D4D4D0] text-[#242424]'
                }`}
              >
                {getVotingStatusLabel(election.status)}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#5C5C58] pt-0.5">
              <span>
                Lifecycle:{' '}
                <strong className="text-[#242424]">{ELECTION_STATUS_LABELS[election.status]}</strong>
              </span>
              <span aria-hidden="true">·</span>
              <span>
                Registration:{' '}
                <strong className="text-[#242424]">
                  {(election.registrationStatus ?? 'open') === 'open' ? 'Open' : 'Closed'}
                </strong>
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <button
              type="button"
              disabled={!canOpen || busy}
              onClick={() => setConfirmMode('open')}
              className="inline-flex items-center justify-center gap-2 px-5 min-h-[46px] text-xs font-bold uppercase tracking-wide text-white bg-[#25A937] hover:bg-[#1E822C] disabled:bg-[#E5E5E2] disabled:text-[#5C5C58] disabled:cursor-not-allowed rounded-lg transition-colors cursor-pointer whitespace-nowrap"
            >
              <Play className="w-4 h-4" />
              {wasPreviouslyClosed ? 'REOPEN VOTING WINDOW' : 'OPEN VOTING WINDOW'}
            </button>
            <button
              type="button"
              disabled={!canClose || busy}
              onClick={() => setConfirmMode('close')}
              className="inline-flex items-center justify-center gap-2 px-5 min-h-[46px] text-xs font-bold uppercase tracking-wide text-white bg-[#242424] hover:bg-black disabled:bg-[#E5E5E2] disabled:text-[#5C5C58] disabled:cursor-not-allowed rounded-lg transition-colors cursor-pointer whitespace-nowrap"
            >
              <Lock className="w-4 h-4" />
              CLOSE VOTING WINDOW
            </button>
          </div>
        </div>

        {/* Opening / Closing timestamps + guidance */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-4 border-t border-[#E5E5E2] text-xs">
          <div className="flex flex-col gap-0.5">
            <span className="text-[#5C5C58]">Voting Opened</span>
            <span className="font-mono text-[#242424] tabular-nums">
              {election.votingOpenedAt
                ? `${formatDateTime(election.votingOpenedAt)}${election.votingOpenedByName ? ` · ${election.votingOpenedByName}` : ''}`
                : 'Not yet opened'}
            </span>
          </div>
          <div className="flex flex-col gap-0.5">
            <span className="text-[#5C5C58]">Voting Closed</span>
            <span className="font-mono text-[#242424] tabular-nums">
              {election.votingClosedAt
                ? `${formatDateTime(election.votingClosedAt)}${election.votingClosedByName ? ` · ${election.votingClosedByName}` : ''}`
                : 'Not yet closed'}
            </span>
          </div>
        </div>

        {!canControl && (
          <p className="text-xs text-[#5C5C58]">
            Only authorized administrators (Super Administrator or Election Chairperson) can open or
            close the voting window.
          </p>
        )}
        {canControl && wasPreviouslyClosed && (
          <p className="text-xs text-[#5C5C58]">
            Voting is currently closed and new ballots are rejected. If you reopen the voting
            window, all submitted votes are preserved, counts are never reset, and students who
            already voted cannot vote again.
          </p>
        )}
      </section>

      {/* Confirmation Dialog */}
      {confirmMode && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50"
          role="dialog"
          aria-modal="true"
          aria-labelledby="voting-control-dialog-title"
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
                  id="voting-control-dialog-title"
                  className="text-base font-bold text-[#242424]"
                >
                  {confirmMode === 'open'
                    ? wasPreviouslyClosed
                      ? 'Reopen Voting Window'
                      : 'Open Voting Window'
                    : 'Close Voting Window'}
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
                ? 'Are you sure you want to commence voting?'
                : 'Are you sure you want to close the voting window?'}
            </p>
            <p className="text-xs text-[#5C5C58]">
              {confirmMode === 'open'
                ? wasPreviouslyClosed
                  ? 'All previously submitted ballots and counts are preserved. Students who already voted remain blocked from voting a second time. This action is recorded in the audit log.'
                  : 'The public election page will immediately display "VOTING HAS COMMENCED!" and eligible students will be able to cast their ballots. This action is recorded in the audit log.'
                : 'All subsequent ballot submissions will be rejected immediately. Existing votes are preserved and you may reopen voting later if required. This action is recorded in the audit log.'}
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
                    ? wasPreviouslyClosed
                      ? 'Confirm & Reopen Voting'
                      : 'Confirm & Open Voting'
                    : 'Confirm & Close Voting'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
