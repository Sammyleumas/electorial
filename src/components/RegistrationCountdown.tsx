import { Clock, Vote } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';

export type CountdownKind = 'registration' | 'voting';

interface RegistrationCountdownProps {
  closesAtIso: string;
  opensAtIso?: string;
  serverTimeIso?: string;
  kind?: CountdownKind;
  label?: string;
  variant?: 'banner' | 'card' | 'compact';
  ctaLabel?: string;
  onRegisterClick?: () => void;
  onActionClick?: () => void;
}

interface RemainingTime {
  totalMs: number;
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
}

type WindowPhase = 'upcoming' | 'open' | 'closed';

function computeRemaining(targetMs: number, currentMs: number): RemainingTime {
  const diff = Math.max(0, targetMs - currentMs);
  const totalSeconds = Math.floor(diff / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return { totalMs: diff, days, hours, minutes, seconds };
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function formatDeadline(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function computeWindowDurationLabel(opensMs: number | null, closesMs: number): string | null {
  if (opensMs === null || Number.isNaN(opensMs) || closesMs <= opensMs) return null;
  const totalMinutes = Math.round((closesMs - opensMs) / 60000);
  if (totalMinutes < 60) return `${totalMinutes}-Min Window`;
  const totalHours = Math.round(totalMinutes / 60);
  if (totalHours < 48 && totalMinutes % 60 === 0) return `${totalHours}-Hour Window`;
  const days = Math.floor(totalHours / 24);
  const remHours = totalHours % 24;
  if (days >= 1 && remHours === 0) return `${days}-Day Window`;
  if (days >= 1) return `${days}d ${remHours}h Window`;
  return `${totalHours}-Hour Window`;
}

export function RegistrationCountdown({
  closesAtIso,
  opensAtIso,
  serverTimeIso,
  kind = 'registration',
  label,
  variant = 'banner',
  ctaLabel,
  onRegisterClick,
  onActionClick,
}: RegistrationCountdownProps) {
  const opensMs = useMemo(() => {
    if (!opensAtIso) return null;
    const ms = new Date(opensAtIso).getTime();
    return Number.isNaN(ms) ? null : ms;
  }, [opensAtIso]);

  const closesMs = useMemo(() => new Date(closesAtIso).getTime(), [closesAtIso]);

  const clockOffsetMs = useMemo(() => {
    if (!serverTimeIso) return 0;
    const srv = new Date(serverTimeIso).getTime();
    return Number.isNaN(srv) ? 0 : srv - Date.now();
  }, [serverTimeIso]);

  const [nowMs, setNowMs] = useState<number>(() => Date.now() + clockOffsetMs);

  useEffect(() => {
    const update = () => setNowMs(Date.now() + clockOffsetMs);
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [clockOffsetMs, opensMs, closesMs]);

  if (Number.isNaN(closesMs)) return null;

  const phase: WindowPhase =
    opensMs !== null && nowMs < opensMs
      ? 'upcoming'
      : nowMs < closesMs
        ? 'open'
        : 'closed';

  const activeTargetMs = phase === 'upcoming' && opensMs !== null ? opensMs : closesMs;
  const remaining = computeRemaining(activeTargetMs, nowMs);
  const isVoting = kind === 'voting';
  const Icon = isVoting ? Vote : Clock;

  const defaultLabel = isVoting
    ? 'Electronic Voting Window'
    : 'Student & Candidate Registration Window';
  const heading = label ?? defaultLabel;

  const actionHandler = onActionClick ?? onRegisterClick;
  const resolvedCta = ctaLabel ?? (isVoting ? 'Go to Voting' : 'Register Now');

  const durationLabel = computeWindowDurationLabel(opensMs, closesMs);

  const eyebrow = isVoting
    ? phase === 'upcoming'
      ? 'Voting Opens In'
      : phase === 'open'
        ? 'Voting Live · Closes In'
        : 'Voting Window Closed'
    : phase === 'upcoming'
      ? 'Registration Opens In'
      : phase === 'open'
        ? 'Registration Open · Closes In'
        : 'Registration Window Closed';

  const compactTitle = isVoting
    ? phase === 'upcoming'
      ? 'Voting Opens In'
      : phase === 'open'
        ? 'Voting Countdown'
        : 'Voting Closed'
    : phase === 'upcoming'
      ? 'Registration Opens In'
      : phase === 'open'
        ? 'Registration Countdown'
        : 'Registration Closed';

  const accentTextClass =
    phase === 'closed'
      ? 'text-[#B91C1C]'
      : isVoting
        ? phase === 'open'
          ? 'text-[#1E822C]'
          : 'text-[#242424]'
        : 'text-[#E7742B]';

  const iconColorClass =
    phase === 'closed'
      ? 'text-[#B91C1C]'
      : isVoting
        ? 'text-[#25A937]'
        : 'text-[#E7742B]';

  const subtext =
    phase === 'upcoming' && opensAtIso
      ? `Opens ${formatDeadline(opensAtIso)} · Closes ${formatDeadline(closesAtIso)}`
      : phase === 'open'
        ? isVoting
          ? `Closes ${formatDeadline(closesAtIso)} · Accredited students may cast one anonymous ballot.`
          : `Closes ${formatDeadline(closesAtIso)} · Register and await committee approval before the deadline.`
        : `${isVoting ? 'Voting' : 'Registration'} closed on ${formatDeadline(closesAtIso)} (server time).`;

  const units = [
    { value: pad2(remaining.days), unit: 'Days' },
    { value: pad2(remaining.hours), unit: 'Hours' },
    { value: pad2(remaining.minutes), unit: 'Minutes' },
    { value: pad2(remaining.seconds), unit: 'Seconds' },
  ];

  if (variant === 'compact') {
    return (
      <div className="border border-[#E5E5E2] rounded-md bg-[#F7F7F5] p-3.5 space-y-2.5">
        <div className="flex items-center justify-between gap-2 text-[11px]">
          <span className="font-semibold text-[#242424] inline-flex items-center gap-1.5">
            <Icon className={`w-3.5 h-3.5 ${iconColorClass}`} />
            {compactTitle}
          </span>
          {durationLabel && (
            <span className="text-[#5C5C58] font-mono">{durationLabel}</span>
          )}
        </div>
        {phase === 'closed' ? (
          <p className="text-xs text-[#B91C1C] font-medium">
            The {isVoting ? 'voting' : 'registration'} deadline ({formatDeadline(closesAtIso)}) has passed.
          </p>
        ) : (
          <>
            <div className="grid grid-cols-4 gap-2 text-center">
              {units.map((u) => (
                <div
                  key={u.unit}
                  className="bg-white border border-[#E5E5E2] rounded py-1.5 px-1"
                >
                  <p className="font-mono text-base font-bold text-[#242424] tabular-nums leading-none">
                    {u.value}
                  </p>
                  <p className="text-[10px] text-[#5C5C58] uppercase mt-1 tracking-wide">
                    {u.unit.slice(0, 3)}
                  </p>
                </div>
              ))}
            </div>
            <p className="text-[11px] text-[#5C5C58] text-center">
              {phase === 'upcoming' && opensAtIso ? (
                <>
                  Opens <span className="font-medium text-[#242424]">{formatDeadline(opensAtIso)}</span>
                </>
              ) : (
                <>
                  Closes <span className="font-medium text-[#242424]">{formatDeadline(closesAtIso)}</span>
                </>
              )}
            </p>
          </>
        )}
      </div>
    );
  }

  if (variant === 'card') {
    return (
      <div className="border border-[#E5E5E2] rounded-lg bg-[#F7F7F5] p-5 flex flex-col justify-between gap-4 h-full">
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            <p className={`text-xs font-semibold uppercase tracking-wide inline-flex items-center gap-1.5 ${accentTextClass}`}>
              <Icon className="w-3.5 h-3.5" />
              {eyebrow}
            </p>
            {durationLabel && (
              <span className="text-[11px] font-mono text-[#5C5C58]">{durationLabel}</span>
            )}
          </div>
          <h2 className="text-base font-bold text-[#242424]">{heading}</h2>
          <p className="text-xs text-[#5C5C58] leading-relaxed">{subtext}</p>
        </div>

        <div className="space-y-3">
          <div className="grid grid-cols-4 gap-2">
            {units.map((u) => (
              <div
                key={u.unit}
                className="bg-white border border-[#E5E5E2] rounded-md px-2 py-2.5 text-center"
              >
                <p
                  className={`font-mono text-lg sm:text-xl font-bold tabular-nums leading-none ${
                    phase === 'closed' ? 'text-[#5C5C58]' : 'text-[#242424]'
                  }`}
                >
                  {u.value}
                </p>
                <p className="text-[10px] text-[#5C5C58] uppercase mt-1.5 tracking-wide">
                  {u.unit}
                </p>
              </div>
            ))}
          </div>

          {actionHandler && phase !== 'closed' && (
            <button
              type="button"
              onClick={actionHandler}
              className={`w-full px-4 py-2.5 text-xs font-semibold text-white rounded-md transition-colors cursor-pointer ${
                isVoting && phase === 'open'
                  ? 'bg-[#25A937] hover:bg-[#1E822C]'
                  : 'bg-[#242424] hover:bg-black'
              }`}
            >
              {resolvedCta}
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="border border-[#E5E5E2] rounded-lg bg-[#F7F7F5] p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-5">
      <div className="space-y-1">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <p className={`text-xs font-semibold uppercase tracking-wide inline-flex items-center gap-1.5 ${accentTextClass}`}>
            <Icon className="w-3.5 h-3.5" />
            {eyebrow}
          </p>
          {durationLabel && (
            <span className="text-[11px] font-mono text-[#5C5C58]">{durationLabel}</span>
          )}
        </div>
        <h2 className="text-base sm:text-lg font-bold text-[#242424]">{heading}</h2>
        <p className="text-xs text-[#5C5C58]">{subtext}</p>
      </div>

      <div className="flex flex-col sm:flex-row sm:items-center gap-4">
        <div className="grid grid-cols-4 gap-2.5 sm:gap-3">
          {units.map((u) => (
            <div
              key={u.unit}
              className="bg-white border border-[#E5E5E2] rounded-md px-3 py-2.5 sm:px-4 sm:py-3 text-center min-w-[66px] sm:min-w-[78px]"
            >
              <p
                className={`font-mono text-xl sm:text-2xl font-bold tabular-nums leading-none ${
                  phase === 'closed' ? 'text-[#5C5C58]' : 'text-[#242424]'
                }`}
              >
                {u.value}
              </p>
              <p className="text-[10px] sm:text-[11px] text-[#5C5C58] uppercase mt-1.5 tracking-wide">
                {u.unit}
              </p>
            </div>
          ))}
        </div>

        {actionHandler && phase !== 'closed' && (
          <button
            type="button"
            onClick={actionHandler}
            className={`px-4 py-3 text-xs sm:text-sm font-semibold text-white rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              isVoting && phase === 'open'
                ? 'bg-[#25A937] hover:bg-[#1E822C]'
                : 'bg-[#242424] hover:bg-black'
            }`}
          >
            {resolvedCta}
          </button>
        )}
      </div>
    </div>
  );
}
