import { AlertTriangle, Plus, RotateCcw, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import { apiFetch } from '../lib/api.ts';
import type { Election } from '../shared/types.ts';

type ModalMode = 'create' | 'reset' | 'delete' | null;

export function AdminElectionLifecycleControls({
  election,
  allElections,
  canManage,
  onElectionChanged,
}: {
  election: Election;
  allElections: Election[];
  canManage: boolean;
  onElectionChanged: (msg: string, nextElectionId?: string) => Promise<void>;
}) {
  const [modal, setModal] = useState<ModalMode>(null);
  const [busy, setBusy] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  // Create election fields
  const [newTitle, setNewTitle] = useState('');
  const [newSession, setNewSession] = useState('');
  const [newDescription, setNewDescription] = useState('');
  const [copyPositions, setCopyPositions] = useState(true);

  // Reason field for reset / delete
  const [reason, setReason] = useState('');

  if (!canManage) return null;

  const openModal = (mode: ModalMode) => {
    setModalError(null);
    setReason('');
    if (mode === 'create') {
      const year = new Date().getFullYear();
      setNewSession(`${year}/${year + 1}`);
      setNewTitle(`${year}/${year + 1} NUESA Faculty General Election`);
      setNewDescription('');
      setCopyPositions(true);
    }
    setModal(mode);
  };

  const closeModal = () => {
    if (busy) return;
    setModal(null);
    setModalError(null);
    setReason('');
  };

  const handleCreateElection = async (e: React.FormEvent) => {
    e.preventDefault();
    setModalError(null);
    if (newTitle.trim().length < 4) {
      setModalError('Election title must be at least 4 characters.');
      return;
    }
    if (newSession.trim().length < 4) {
      setModalError('Academic session is required (e.g. 2026/2027).');
      return;
    }
    setBusy(true);
    try {
      const res = await apiFetch<{ election: Election; positions: Array<{ id: string }> }>(
        '/api/admin/elections',
        {
          method: 'POST',
          body: JSON.stringify({
            title: newTitle.trim(),
            academicSession: newSession.trim(),
            description: newDescription.trim() || undefined,
            copyPositionsFromElectionId: copyPositions ? election.id : undefined,
          }),
        }
      );
      setModal(null);
      await onElectionChanged(
        `Created new election "${res.election.title}" with ${res.positions.length} position(s) and open registration.`,
        res.election.id
      );
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Unable to create election.');
    } finally {
      setBusy(false);
    }
  };

  const handleResetVotes = async (e: React.FormEvent) => {
    e.preventDefault();
    setModalError(null);
    if (reason.trim().length < 6) {
      setModalError('Please enter a written reason (at least 6 characters).');
      return;
    }
    setBusy(true);
    try {
      const res = await apiFetch<{
        clearedParticipations: number;
        clearedBallots: number;
        deletedRemoteAuths: number;
        remoteImmutableBallotsCount: number;
      }>(`/api/admin/elections/${encodeURIComponent(election.id)}/reset-votes`, {
        method: 'POST',
        body: JSON.stringify({ reason: reason.trim() }),
      });
      setModal(null);
      const remoteNote =
        res.remoteImmutableBallotsCount > 0
          ? ` Note: ${res.remoteImmutableBallotsCount} immutable historical ballot(s) remain archived in the cloud database; use "Create New Election" for a completely blank cloud slate.`
          : '';
      await onElectionChanged(
        `Voting records reset for "${election.title}" (cleared ${res.clearedParticipations} vote participation(s), ${res.clearedBallots} ballot(s), and ${res.deletedRemoteAuths} ballot authorization(s)). Registration and candidate applications are now open.${remoteNote}`,
        election.id
      );
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Unable to reset voting records.');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteElection = async (e: React.FormEvent) => {
    e.preventDefault();
    setModalError(null);
    if (reason.trim().length < 6) {
      setModalError('Please enter a written reason (at least 6 characters).');
      return;
    }
    setBusy(true);
    try {
      const res = await apiFetch<{
        deletedTitle: string;
        nextActiveElectionId: string;
        autoCreatedNewElection: boolean;
        remoteImmutableBallotsCount: number;
      }>(`/api/admin/elections/${encodeURIComponent(election.id)}`, {
        method: 'DELETE',
        body: JSON.stringify({ reason: reason.trim() }),
      });
      setModal(null);
      const autoNote = res.autoCreatedNewElection
        ? ' A fresh election with open registration has been created automatically so the app is ready to reuse.'
        : '';
      const remoteNote =
        res.remoteImmutableBallotsCount > 0
          ? ` (${res.remoteImmutableBallotsCount} immutable cloud ballot record(s) from the old election remain archived in the database under the old ID.)`
          : '';
      await onElectionChanged(
        `Deleted previous election "${res.deletedTitle}". Student register records and login accounts were preserved.${autoNote}${remoteNote}`,
        res.nextActiveElectionId
      );
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Unable to delete election.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="bg-white border border-[#E5E5E2] rounded-lg p-6 space-y-4">
      <div className="space-y-1">
        <h2 className="text-base font-bold text-[#242424]">Reuse App for Another Election</h2>
        <p className="text-xs text-[#5C5C58] leading-relaxed">
          Start a fresh election cycle, clear voting records for a re-run, or delete a previous election while keeping the official student register and all student login accounts intact.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <div className="border border-[#E5E5E2] rounded-md p-4 flex flex-col justify-between gap-3 bg-[#FAFAF8]">
          <div className="space-y-1">
            <h3 className="text-sm font-semibold text-[#242424]">Create New Election</h3>
            <p className="text-xs text-[#5C5C58] leading-relaxed">
              Starts a brand-new election with zero previous votes and open registration. Recommended when reusing the app for a new session.
            </p>
          </div>
          <button
            type="button"
            onClick={() => openModal('create')}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#25A937] hover:bg-[#1E822C] rounded-md cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Create New Election
          </button>
        </div>

        <div className="border border-[#D97706]/35 rounded-md p-4 flex flex-col justify-between gap-3 bg-[#FFFBEB]">
          <div className="space-y-1">
            <h3 className="text-sm font-semibold text-[#92400E]">Reset Voting Records</h3>
            <p className="text-xs text-[#92400E]/90 leading-relaxed">
              Clears cast ballots, participation receipts, and published results for <strong>{election.title}</strong>, unlocking re-voting and candidate applications.
            </p>
          </div>
          <button
            type="button"
            onClick={() => openModal('reset')}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#D97706] hover:bg-[#B45309] rounded-md cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Delete Voting Records
          </button>
        </div>

        <div className="border border-[#B91C1C]/35 rounded-md p-4 flex flex-col justify-between gap-3 bg-[#FEF2F2]">
          <div className="space-y-1">
            <h3 className="text-sm font-semibold text-[#991B1B]">Delete Previous Election</h3>
            <p className="text-xs text-[#7F1D1D] leading-relaxed">
              Removes <strong>{election.title}</strong> along with its positions, candidates, applications, and voting records ({allElections.length} election{allElections.length === 1 ? '' : 's'} stored).
            </p>
          </div>
          <button
            type="button"
            onClick={() => openModal('delete')}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#B91C1C] hover:bg-[#991B1B] rounded-md cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Delete This Election
          </button>
        </div>
      </div>

      {/* Modal Overlay */}
      {modal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-lg bg-white border border-[#E5E5E2] rounded-lg shadow-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-[#E5E5E2] flex items-center justify-between gap-3">
              <h3 className="text-base font-bold text-[#242424]">
                {modal === 'create'
                  ? 'Create New Election'
                  : modal === 'reset'
                    ? 'Delete Voting Records & Reset Election'
                    : 'Delete Previous Election'}
              </h3>
              <button
                type="button"
                disabled={busy}
                onClick={closeModal}
                aria-label="Close modal"
                className="p-1 text-[#5C5C58] hover:text-[#242424] rounded cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {modal === 'create' && (
              <form onSubmit={handleCreateElection} className="p-5 space-y-4 text-xs">
                {modalError && (
                  <div role="alert" className="p-3 text-[#B91C1C] bg-[#FEF2F2] border border-[#B91C1C]/30 rounded-md">
                    {modalError}
                  </div>
                )}
                <div className="space-y-1">
                  <label className="font-semibold text-[#242424]">Election Title</label>
                  <input
                    type="text"
                    required
                    value={newTitle}
                    onChange={(e) => setNewTitle(e.target.value)}
                    placeholder="e.g. 2026/2027 NUESA Faculty General Election"
                    className="w-full px-3 py-2 bg-white border border-[#D4D4D0] rounded-md text-xs text-[#242424]"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-semibold text-[#242424]">Academic Session</label>
                  <input
                    type="text"
                    required
                    value={newSession}
                    onChange={(e) => setNewSession(e.target.value)}
                    placeholder="e.g. 2026/2027"
                    className="w-full px-3 py-2 bg-white border border-[#D4D4D0] rounded-md text-xs text-[#242424]"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-semibold text-[#242424]">Description (optional)</label>
                  <textarea
                    rows={3}
                    value={newDescription}
                    onChange={(e) => setNewDescription(e.target.value)}
                    placeholder="Brief description for students and candidates…"
                    className="w-full px-3 py-2 bg-white border border-[#D4D4D0] rounded-md text-xs text-[#242424]"
                  />
                </div>
                <label className="flex items-start gap-2 cursor-pointer text-[#242424]">
                  <input
                    type="checkbox"
                    checked={copyPositions}
                    onChange={(e) => setCopyPositions(e.target.checked)}
                    className="mt-0.5 accent-[#25A937]"
                  />
                  <span>
                    Copy executive positions from <strong>{election.title}</strong> (uncheck to start with the 7 standard NUESA positions).
                  </span>
                </label>
                <p className="text-[#5C5C58] leading-relaxed">
                  The new election starts with registration open, candidate applications unlocked, and zero previous ballots. Your existing student register and accounts stay available immediately.
                </p>
                <div className="pt-2 flex items-center justify-end gap-2 border-t border-[#E5E5E2]">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={closeModal}
                    className="px-3.5 py-2 font-medium text-[#242424] bg-white border border-[#D4D4D0] rounded-md cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={busy}
                    className="px-4 py-2 font-semibold text-white bg-[#25A937] hover:bg-[#1E822C] disabled:opacity-60 rounded-md cursor-pointer"
                  >
                    {busy ? 'Creating…' : 'Create Election'}
                  </button>
                </div>
              </form>
            )}

            {modal === 'reset' && (
              <form onSubmit={handleResetVotes} className="p-5 space-y-4 text-xs">
                <div className="p-3 bg-[#FFFBEB] border border-[#D97706]/35 rounded-md text-[#92400E] flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <p className="leading-relaxed">
                    This clears all local voting records, receipts, ballot authorizations, and published results for <strong>{election.title}</strong>. Accredited voters can vote again, and candidate applications reopen. Student accounts, passwords, and candidates are preserved.
                  </p>
                </div>
                {modalError && (
                  <div role="alert" className="p-3 text-[#B91C1C] bg-[#FEF2F2] border border-[#B91C1C]/30 rounded-md">
                    {modalError}
                  </div>
                )}
                <div className="space-y-1">
                  <label className="font-semibold text-[#242424]">Audit Reason (required, min 6 characters)</label>
                  <textarea
                    rows={3}
                    required
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder="e.g. Clearing test election votes before official voting starts"
                    className="w-full px-3 py-2 bg-white border border-[#D4D4D0] rounded-md text-xs text-[#242424]"
                  />
                </div>
                <div className="pt-2 flex items-center justify-end gap-2 border-t border-[#E5E5E2]">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={closeModal}
                    className="px-3.5 py-2 font-medium text-[#242424] bg-white border border-[#D4D4D0] rounded-md cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={busy}
                    className="px-4 py-2 font-semibold text-white bg-[#D97706] hover:bg-[#B45309] disabled:opacity-60 rounded-md cursor-pointer"
                  >
                    {busy ? 'Resetting…' : 'Confirm Reset Voting Records'}
                  </button>
                </div>
              </form>
            )}

            {modal === 'delete' && (
              <form onSubmit={handleDeleteElection} className="p-5 space-y-4 text-xs">
                <div className="p-3 bg-[#FEF2F2] border border-[#B91C1C]/35 rounded-md text-[#7F1D1D] flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#B91C1C]" />
                  <p className="leading-relaxed">
                    This permanently deletes <strong>{election.title}</strong> ({election.academicSession}), including its positions, candidates, applications, voting records, and election announcements.
                    {allElections.length === 1
                      ? ' Because this is the only election, a fresh election with open registration will be created automatically so the app stays ready to use.'
                      : ''}
                    {' '}Official student register records and student login accounts are NOT deleted.
                  </p>
                </div>
                {modalError && (
                  <div role="alert" className="p-3 text-[#B91C1C] bg-[#FEF2F2] border border-[#B91C1C]/30 rounded-md">
                    {modalError}
                  </div>
                )}
                <div className="space-y-1">
                  <label className="font-semibold text-[#242424]">Audit Reason (required, min 6 characters)</label>
                  <textarea
                    rows={3}
                    required
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder="e.g. Previous election completed; removing to prepare app for new session"
                    className="w-full px-3 py-2 bg-white border border-[#D4D4D0] rounded-md text-xs text-[#242424]"
                  />
                </div>
                <div className="pt-2 flex items-center justify-end gap-2 border-t border-[#E5E5E2]">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={closeModal}
                    className="px-3.5 py-2 font-medium text-[#242424] bg-white border border-[#D4D4D0] rounded-md cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={busy}
                    className="px-4 py-2 font-semibold text-white bg-[#B91C1C] hover:bg-[#991B1B] disabled:opacity-60 rounded-md cursor-pointer"
                  >
                    {busy ? 'Deleting…' : 'Confirm Delete Election'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
