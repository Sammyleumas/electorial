import { Clock, Play, Save, Vote } from 'lucide-react';
import { useEffect, useState } from 'react';
import { apiFetch } from '../lib/api.ts';
import type { Election } from '../shared/types.ts';
import { RegistrationCountdown } from './RegistrationCountdown.tsx';

interface AdminCountdownControlsProps {
  election: Election;
  serverTimeIso: string;
  canManage: boolean;
  onSaved: (message: string) => Promise<void> | void;
}

function isoToLocalInput(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function localInputToIso(value: string): string | null {
  if (!value) return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString();
}

function clampNonNegativeInt(raw: string, max: number): number {
  const n = Number.parseInt(raw, 10);
  if (Number.isNaN(n) || n < 0) return 0;
  return Math.min(n, max);
}

const REG_PRESETS: Array<{ label: string; days: number; hours: number; minutes: number }> = [
  { label: '3d', days: 3, hours: 0, minutes: 0 },
  { label: '7d', days: 7, hours: 0, minutes: 0 },
  { label: '14d', days: 14, hours: 0, minutes: 0 },
  { label: '20d', days: 20, hours: 0, minutes: 0 },
  { label: '30d', days: 30, hours: 0, minutes: 0 },
];

const VOTE_PRESETS: Array<{ label: string; days: number; hours: number; minutes: number }> = [
  { label: '4h', days: 0, hours: 4, minutes: 0 },
  { label: '8h', days: 0, hours: 8, minutes: 0 },
  { label: '12h', days: 0, hours: 12, minutes: 0 },
  { label: '24h', days: 1, hours: 0, minutes: 0 },
  { label: '48h', days: 2, hours: 0, minutes: 0 },
  { label: '72h', days: 3, hours: 0, minutes: 0 },
];

export function AdminCountdownControls({
  election,
  serverTimeIso,
  canManage,
  onSaved,
}: AdminCountdownControlsProps) {
  // Registration form state
  const [regOpens, setRegOpens] = useState(() => isoToLocalInput(election.accreditationOpensAt));
  const [regCloses, setRegCloses] = useState(() => isoToLocalInput(election.accreditationClosesAt));
  const [syncCandidateReg, setSyncCandidateReg] = useState(true);
  const [regDays, setRegDays] = useState(14);
  const [regHours, setRegHours] = useState(0);
  const [regMinutes, setRegMinutes] = useState(0);
  const [regSaving, setRegSaving] = useState(false);
  const [regError, setRegError] = useState<string | null>(null);
  const [regSuccess, setRegSuccess] = useState<string | null>(null);

  // Voting form state
  const [voteOpens, setVoteOpens] = useState(() => isoToLocalInput(election.votingOpensAt));
  const [voteCloses, setVoteCloses] = useState(() => isoToLocalInput(election.votingClosesAt));
  const [voteDays, setVoteDays] = useState(1);
  const [voteHours, setVoteHours] = useState(0);
  const [voteMinutes, setVoteMinutes] = useState(0);
  const [voteSaving, setVoteSaving] = useState(false);
  const [voteError, setVoteError] = useState<string | null>(null);
  const [voteSuccess, setVoteSuccess] = useState<string | null>(null);

  useEffect(() => {
    setRegOpens(isoToLocalInput(election.accreditationOpensAt));
    setRegCloses(isoToLocalInput(election.accreditationClosesAt));
    setVoteOpens(isoToLocalInput(election.votingOpensAt));
    setVoteCloses(isoToLocalInput(election.votingClosesAt));
  }, [
    election.id,
    election.accreditationOpensAt,
    election.accreditationClosesAt,
    election.votingOpensAt,
    election.votingClosesAt,
  ]);

  const getServerNowMs = () => {
    const parsed = new Date(serverTimeIso).getTime();
    return Number.isNaN(parsed) ? Date.now() : parsed;
  };

  const saveRegistrationPatch = async (opensIso: string, closesIso: string, summary: string) => {
    setRegError(null);
    setRegSuccess(null);
    if (new Date(closesIso).getTime() <= new Date(opensIso).getTime()) {
      setRegError('Registration closing time must be later than its opening time.');
      return;
    }
    setRegSaving(true);
    try {
      const body: Record<string, string> = {
        accreditationOpensAt: opensIso,
        accreditationClosesAt: closesIso,
      };
      if (syncCandidateReg) {
        body.candidateRegOpensAt = opensIso;
        body.candidateRegClosesAt = closesIso;
      }
      await apiFetch(`/api/admin/elections/${encodeURIComponent(election.id)}`, {
        method: 'PATCH',
        body,
      });
      setRegOpens(isoToLocalInput(opensIso));
      setRegCloses(isoToLocalInput(closesIso));
      setRegSuccess(summary);
      await onSaved(summary);
    } catch (err) {
      setRegError(err instanceof Error ? err.message : 'Unable to save registration timer.');
    } finally {
      setRegSaving(false);
    }
  };

  const handleSaveRegistrationDates = async (e: React.FormEvent) => {
    e.preventDefault();
    const opensIso = localInputToIso(regOpens);
    const closesIso = localInputToIso(regCloses);
    if (!opensIso || !closesIso) {
      setRegError('Please provide both opening and closing date/time values.');
      return;
    }
    await saveRegistrationPatch(opensIso, closesIso, 'Registration countdown timer updated.');
  };

  const handleApplyRegistrationDuration = async () => {
    const totalMs = ((regDays * 24 + regHours) * 60 + regMinutes) * 60 * 1000;
    if (totalMs <= 0) {
      setRegError('Duration must be at least 1 minute.');
      return;
    }
    const startMs = getServerNowMs();
    const endMs = startMs + totalMs;
    await saveRegistrationPatch(
      new Date(startMs).toISOString(),
      new Date(endMs).toISOString(),
      `Registration timer started for ${regDays}d ${regHours}h ${regMinutes}m.`
    );
  };

  const saveVotingPatch = async (opensIso: string, closesIso: string, summary: string) => {
    setVoteError(null);
    setVoteSuccess(null);
    if (new Date(closesIso).getTime() <= new Date(opensIso).getTime()) {
      setVoteError('Voting closing time must be later than its opening time.');
      return;
    }
    setVoteSaving(true);
    try {
      await apiFetch(`/api/admin/elections/${encodeURIComponent(election.id)}`, {
        method: 'PATCH',
        body: {
          votingOpensAt: opensIso,
          votingClosesAt: closesIso,
        },
      });
      setVoteOpens(isoToLocalInput(opensIso));
      setVoteCloses(isoToLocalInput(closesIso));
      setVoteSuccess(summary);
      await onSaved(summary);
    } catch (err) {
      setVoteError(err instanceof Error ? err.message : 'Unable to save voting timer.');
    } finally {
      setVoteSaving(false);
    }
  };

  const handleSaveVotingDates = async (e: React.FormEvent) => {
    e.preventDefault();
    const opensIso = localInputToIso(voteOpens);
    const closesIso = localInputToIso(voteCloses);
    if (!opensIso || !closesIso) {
      setVoteError('Please provide both opening and closing date/time values.');
      return;
    }
    await saveVotingPatch(opensIso, closesIso, 'Voting countdown timer updated.');
  };

  const handleApplyVotingDuration = async () => {
    const totalMs = ((voteDays * 24 + voteHours) * 60 + voteMinutes) * 60 * 1000;
    if (totalMs <= 0) {
      setVoteError('Duration must be at least 1 minute.');
      return;
    }
    const startMs = getServerNowMs();
    const endMs = startMs + totalMs;
    await saveVotingPatch(
      new Date(startMs).toISOString(),
      new Date(endMs).toISOString(),
      `Voting timer started for ${voteDays}d ${voteHours}h ${voteMinutes}m.`
    );
  };

  return (
    <div className="space-y-4">
      {!canManage && (
        <div className="p-3.5 text-xs text-[#5C5C58] bg-white border border-[#E5E5E2] rounded-lg">
          Your role has read-only access to countdown timers. Only authorized officers with election management permission can update registration or voting schedules.
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        {/* Registration & Accreditation Timer */}
        <div className="bg-white border border-[#E5E5E2] rounded-lg p-6 space-y-5">
          <div className="space-y-1">
            <h2 className="text-base font-bold text-[#242424] flex items-center gap-2">
              <Clock className="w-4 h-4 text-[#E7742B]" />
              Registration Countdown Timer
            </h2>
            <p className="text-xs text-[#5C5C58]">
              Controls the live student &amp; candidate registration countdown shown on the public portal and login page.
            </p>
          </div>

          <RegistrationCountdown
            kind="registration"
            opensAtIso={election.accreditationOpensAt}
            closesAtIso={election.accreditationClosesAt}
            serverTimeIso={serverTimeIso}
            variant="compact"
          />

          {regError && (
            <div className="p-3 text-xs text-[#B91C1C] bg-[#FEF2F2] border border-[#B91C1C]/30 rounded-md">
              {regError}
            </div>
          )}
          {regSuccess && (
            <div className="p-3 text-xs text-[#1E822C] bg-[#F0FDF4] border border-[#25A937]/40 rounded-md">
              {regSuccess}
            </div>
          )}

          {/* Quick Duration Setter */}
          <div className="border-t border-[#E5E5E2] pt-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-semibold text-[#242424]">Quick Duration (Starts Now)</p>
              <div className="flex flex-wrap gap-1.5">
                {REG_PRESETS.map((p) => (
                  <button
                    key={p.label}
                    type="button"
                    disabled={!canManage || regSaving}
                    onClick={() => {
                      setRegDays(p.days);
                      setRegHours(p.hours);
                      setRegMinutes(p.minutes);
                    }}
                    className={`px-2 py-1 text-[11px] font-mono border rounded transition-colors cursor-pointer disabled:opacity-50 ${
                      regDays === p.days && regHours === p.hours && regMinutes === p.minutes
                        ? 'border-[#E7742B] bg-[#FFF7F2] text-[#242424] font-semibold'
                        : 'border-[#E5E5E2] text-[#5C5C58] hover:border-[#242424]'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2.5">
              <div>
                <label className="block text-[11px] text-[#5C5C58] mb-1">Days</label>
                <input
                  type="number"
                  min={0}
                  max={365}
                  disabled={!canManage || regSaving}
                  value={regDays}
                  onChange={(e) => setRegDays(clampNonNegativeInt(e.target.value, 365))}
                  className="w-full px-2.5 py-2 text-sm font-mono tabular-nums border border-[#E5E5E2] rounded-md disabled:bg-[#F7F7F5]"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#5C5C58] mb-1">Hours</label>
                <input
                  type="number"
                  min={0}
                  max={23}
                  disabled={!canManage || regSaving}
                  value={regHours}
                  onChange={(e) => setRegHours(clampNonNegativeInt(e.target.value, 23))}
                  className="w-full px-2.5 py-2 text-sm font-mono tabular-nums border border-[#E5E5E2] rounded-md disabled:bg-[#F7F7F5]"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#5C5C58] mb-1">Minutes</label>
                <input
                  type="number"
                  min={0}
                  max={59}
                  disabled={!canManage || regSaving}
                  value={regMinutes}
                  onChange={(e) => setRegMinutes(clampNonNegativeInt(e.target.value, 59))}
                  className="w-full px-2.5 py-2 text-sm font-mono tabular-nums border border-[#E5E5E2] rounded-md disabled:bg-[#F7F7F5]"
                />
              </div>
            </div>

            <button
              type="button"
              disabled={!canManage || regSaving}
              onClick={() => void handleApplyRegistrationDuration()}
              className="w-full px-3.5 py-2 text-xs font-semibold text-white bg-[#E7742B] hover:bg-[#CF621E] rounded-md inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Play className="w-3.5 h-3.5" />
              {regSaving ? 'Applying…' : 'Start Now & Apply Registration Timer'}
            </button>
          </div>

          {/* Exact Date & Time Inputs */}
          <form onSubmit={handleSaveRegistrationDates} className="border-t border-[#E5E5E2] pt-4 space-y-3">
            <p className="text-xs font-semibold text-[#242424]">Exact Schedule Window</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-[#5C5C58] mb-1">Opens At</label>
                <input
                  type="datetime-local"
                  required
                  disabled={!canManage || regSaving}
                  value={regOpens}
                  onChange={(e) => setRegOpens(e.target.value)}
                  className="w-full px-2.5 py-2 text-xs font-mono border border-[#E5E5E2] rounded-md disabled:bg-[#F7F7F5]"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#5C5C58] mb-1">Closes At</label>
                <input
                  type="datetime-local"
                  required
                  disabled={!canManage || regSaving}
                  value={regCloses}
                  onChange={(e) => setRegCloses(e.target.value)}
                  className="w-full px-2.5 py-2 text-xs font-mono border border-[#E5E5E2] rounded-md disabled:bg-[#F7F7F5]"
                />
              </div>
            </div>

            <label className="flex items-start gap-2 text-xs text-[#5C5C58] cursor-pointer">
              <input
                type="checkbox"
                disabled={!canManage || regSaving}
                checked={syncCandidateReg}
                onChange={(e) => setSyncCandidateReg(e.target.checked)}
                className="mt-0.5 w-3.5 h-3.5 accent-[#E7742B]"
              />
              <span>Sync candidate registration window with student accreditation</span>
            </label>

            <button
              type="submit"
              disabled={!canManage || regSaving}
              className="w-full px-3.5 py-2 text-xs font-semibold text-[#242424] bg-white border border-[#242424] hover:bg-[#F7F7F5] rounded-md inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              {regSaving ? 'Saving…' : 'Save Registration Timer'}
            </button>
          </form>
        </div>

        {/* Voting Timer */}
        <div className="bg-white border border-[#E5E5E2] rounded-lg p-6 space-y-5">
          <div className="space-y-1">
            <h2 className="text-base font-bold text-[#242424] flex items-center gap-2">
              <Vote className="w-4 h-4 text-[#25A937]" />
              Voting Countdown Timer
            </h2>
            <p className="text-xs text-[#5C5C58]">
              Controls the live voting countdown displayed on the home page, election info page, and student portal.
            </p>
          </div>

          <RegistrationCountdown
            kind="voting"
            opensAtIso={election.votingOpensAt}
            closesAtIso={election.votingClosesAt}
            serverTimeIso={serverTimeIso}
            variant="compact"
          />

          {voteError && (
            <div className="p-3 text-xs text-[#B91C1C] bg-[#FEF2F2] border border-[#B91C1C]/30 rounded-md">
              {voteError}
            </div>
          )}
          {voteSuccess && (
            <div className="p-3 text-xs text-[#1E822C] bg-[#F0FDF4] border border-[#25A937]/40 rounded-md">
              {voteSuccess}
            </div>
          )}

          {/* Quick Duration Setter */}
          <div className="border-t border-[#E5E5E2] pt-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-semibold text-[#242424]">Quick Duration (Starts Now)</p>
              <div className="flex flex-wrap gap-1.5">
                {VOTE_PRESETS.map((p) => (
                  <button
                    key={p.label}
                    type="button"
                    disabled={!canManage || voteSaving}
                    onClick={() => {
                      setVoteDays(p.days);
                      setVoteHours(p.hours);
                      setVoteMinutes(p.minutes);
                    }}
                    className={`px-2 py-1 text-[11px] font-mono border rounded transition-colors cursor-pointer disabled:opacity-50 ${
                      voteDays === p.days && voteHours === p.hours && voteMinutes === p.minutes
                        ? 'border-[#25A937] bg-[#F0FDF4] text-[#1E822C] font-semibold'
                        : 'border-[#E5E5E2] text-[#5C5C58] hover:border-[#242424]'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2.5">
              <div>
                <label className="block text-[11px] text-[#5C5C58] mb-1">Days</label>
                <input
                  type="number"
                  min={0}
                  max={90}
                  disabled={!canManage || voteSaving}
                  value={voteDays}
                  onChange={(e) => setVoteDays(clampNonNegativeInt(e.target.value, 90))}
                  className="w-full px-2.5 py-2 text-sm font-mono tabular-nums border border-[#E5E5E2] rounded-md disabled:bg-[#F7F7F5]"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#5C5C58] mb-1">Hours</label>
                <input
                  type="number"
                  min={0}
                  max={23}
                  disabled={!canManage || voteSaving}
                  value={voteHours}
                  onChange={(e) => setVoteHours(clampNonNegativeInt(e.target.value, 23))}
                  className="w-full px-2.5 py-2 text-sm font-mono tabular-nums border border-[#E5E5E2] rounded-md disabled:bg-[#F7F7F5]"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#5C5C58] mb-1">Minutes</label>
                <input
                  type="number"
                  min={0}
                  max={59}
                  disabled={!canManage || voteSaving}
                  value={voteMinutes}
                  onChange={(e) => setVoteMinutes(clampNonNegativeInt(e.target.value, 59))}
                  className="w-full px-2.5 py-2 text-sm font-mono tabular-nums border border-[#E5E5E2] rounded-md disabled:bg-[#F7F7F5]"
                />
              </div>
            </div>

            <button
              type="button"
              disabled={!canManage || voteSaving}
              onClick={() => void handleApplyVotingDuration()}
              className="w-full px-3.5 py-2 text-xs font-semibold text-white bg-[#25A937] hover:bg-[#1E822C] rounded-md inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Play className="w-3.5 h-3.5" />
              {voteSaving ? 'Applying…' : 'Start Now & Apply Voting Timer'}
            </button>
          </div>

          {/* Exact Date & Time Inputs */}
          <form onSubmit={handleSaveVotingDates} className="border-t border-[#E5E5E2] pt-4 space-y-3">
            <p className="text-xs font-semibold text-[#242424]">Exact Schedule Window</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-[#5C5C58] mb-1">Opens At</label>
                <input
                  type="datetime-local"
                  required
                  disabled={!canManage || voteSaving}
                  value={voteOpens}
                  onChange={(e) => setVoteOpens(e.target.value)}
                  className="w-full px-2.5 py-2 text-xs font-mono border border-[#E5E5E2] rounded-md disabled:bg-[#F7F7F5]"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#5C5C58] mb-1">Closes At</label>
                <input
                  type="datetime-local"
                  required
                  disabled={!canManage || voteSaving}
                  value={voteCloses}
                  onChange={(e) => setVoteCloses(e.target.value)}
                  className="w-full px-2.5 py-2 text-xs font-mono border border-[#E5E5E2] rounded-md disabled:bg-[#F7F7F5]"
                />
              </div>
            </div>

            <p className="text-[11px] text-[#5C5C58] leading-relaxed">
              Ensure the election lifecycle state above is set to <span className="font-medium text-[#242424]">Voting Open</span> when polls should accept ballots.
            </p>

            <button
              type="submit"
              disabled={!canManage || voteSaving}
              className="w-full px-3.5 py-2 text-xs font-semibold text-[#242424] bg-white border border-[#242424] hover:bg-[#F7F7F5] rounded-md inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              {voteSaving ? 'Saving…' : 'Save Voting Timer'}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
