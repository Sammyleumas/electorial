import { Clock } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';

interface RegistrationCountdownProps {
  closesAtIso: string;
  serverTimeIso?: string;
  label?: string;
  variant?: 'banner' | 'compact';
  onRegisterClick?: () => void;
}

interface RemainingTime {
  totalMs: number;
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
}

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

export function RegistrationCountdown({
  closesAtIso,
  serverTimeIso,
  label = 'Student & Candidate Registration Window',
  variant = 'banner',
  onRegisterClick,
}: RegistrationCountdownProps) {
  const targetMs = useMemo(() => new Date(closesAtIso).getTime(), [closesAtIso]);
  const clockOffsetMs = useMemo(() => {
    if (!serverTimeIso) return 0;
    const srv = new Date(serverTimeIso).getTime();
    return Number.isNaN(srv) ? 0 : srv - Date.now();
  }, [serverTimeIso]);

  const [remaining, setRemaining] = useState<RemainingTime>(() =>
    computeRemaining(targetMs, Date.now() + clockOffsetMs)
  );

  useEffect(() => {
    const update = () => {
      setRemaining(computeRemaining(targetMs, Date.now() + clockOffsetMs));
    };
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [targetMs, clockOffsetMs]);

  if (Number.isNaN(targetMs)) return null;

  const isClosed = remaining.totalMs <= 0;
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
            <Clock className="w-3.5 h-3.5 text-[#E7742B]" />
            {isClosed ? 'Registration Closed' : 'Registration Countdown'}
          </span>
          <span className="text-[#5C5C58] font-mono">20-Day Window</span>
        </div>
        {isClosed ? (
          <p className="text-xs text-[#B91C1C] font-medium">
            The registration deadline ({formatDeadline(closesAtIso)}) has passed.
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
              Closes <span className="font-medium text-[#242424]">{formatDeadline(closesAtIso)}</span>
            </p>
          </>
        )}
      </div>
    );
  }

  return (
    <div className="border border-[#E5E5E2] rounded-lg bg-[#F7F7F5] p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-5">
      <div className="space-y-1">
        <p className="text-xs font-semibold uppercase tracking-wide text-[#E7742B] inline-flex items-center gap-1.5">
          <Clock className="w-3.5 h-3.5" />
          {isClosed ? 'Registration Window Closed' : '20-Day Registration Countdown'}
        </p>
        <h2 className="text-base sm:text-lg font-bold text-[#242424]">{label}</h2>
        <p className="text-xs text-[#5C5C58]">
          {isClosed
            ? `Registration closed on ${formatDeadline(closesAtIso)} (server time).`
            : `Closes ${formatDeadline(closesAtIso)} · Register and await committee approval before the deadline.`}
        </p>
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
                  isClosed ? 'text-[#5C5C58]' : 'text-[#242424]'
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

        {onRegisterClick && !isClosed && (
          <button
            type="button"
            onClick={onRegisterClick}
            className="px-4 py-3 text-xs sm:text-sm font-semibold text-white bg-[#242424] hover:bg-black rounded-md transition-colors cursor-pointer whitespace-nowrap"
          >
            Register Now
          </button>
        )}
      </div>
    </div>
  );
}
