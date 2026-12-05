import { useState } from 'react';

export const NUESA_LOGO_URL = '/src/assets/images/nuesa_emblem_logo_1796457054193.jpg';
export const HERO_FACULTY_URL = '/src/assets/images/hero_engineering_faculty_1796457056455.jpg';

export function NuesaLogo({ size = 36, className = '' }: { size?: number; className?: string }) {
  const [failed, setFailed] = useState(false);

  if (failed) {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 40 40"
        aria-label="NUESA Emblem"
        className={`shrink-0 ${className}`}
      >
        <circle cx="20" cy="20" r="18" fill="#FFFFFF" stroke="#242424" strokeWidth="2.5" />
        <circle cx="20" cy="20" r="12" fill="none" stroke="#E7742B" strokeWidth="3" />
        <path d="M13 21 L20 14 L27 21 L20 27 Z" fill="#25A937" />
      </svg>
    );
  }

  return (
    <img
      src={NUESA_LOGO_URL}
      alt="NUESA Official Faculty Emblem"
      width={size}
      height={size}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`object-contain bg-white rounded-full shrink-0 ${className}`}
      style={{ width: size, height: size }}
    />
  );
}

export function CandidatePortrait({
  name,
  departmentCode,
  photoUrl,
  aspect = 'portrait',
  className = '',
}: {
  name: string;
  departmentCode: string;
  photoUrl: string | null;
  aspect?: 'portrait' | 'square';
  className?: string;
}) {
  const [failed, setFailed] = useState(false);
  const initials = name
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('');

  const aspectCls = aspect === 'square' ? 'aspect-square' : 'aspect-[3/4]';

  if (photoUrl && !failed) {
    return (
      <div className={`overflow-hidden bg-[#F7F7F5] ${aspectCls} ${className}`}>
        <img
          src={photoUrl}
          alt={`Official portrait of ${name}`}
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className="h-full w-full object-cover object-top"
        />
      </div>
    );
  }

  return (
    <div
      className={`flex flex-col items-center justify-center bg-[#F7F7F5] border-b border-[#E5E5E2] select-none ${aspectCls} ${className}`}
      aria-label={`Monogram portrait for ${name}`}
    >
      <span className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-[#242424]">
        {initials || 'NV'}
      </span>
      <span className="mt-2 font-mono text-xs text-[#5C5C58] tracking-wider">
        {departmentCode} · NUESA
      </span>
    </div>
  );
}

/** Semantic status label as clean unboxed typography (zero-pill rule, never hue-only). */
export function StatusText({
  tone,
  label,
}: {
  tone: 'success' | 'accent' | 'warning' | 'danger' | 'neutral';
  label: string;
}) {
  const toneClass = {
    success: 'text-[#1E822C]',
    accent: 'text-[#C85A17]',
    warning: 'text-[#92400E]',
    danger: 'text-[#B91C1C]',
    neutral: 'text-[#5C5C58]',
  }[tone];

  return <span className={`font-medium ${toneClass}`}>{label}</span>;
}
