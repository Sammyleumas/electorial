import { useEffect, useState } from 'react';
import { NuesaLogo } from './Brand.tsx';

export interface HeroSlide {
  id: string;
  src: string;
  fallbackSrc?: string;
  alt: string;
}

const HERO_SLIDES: HeroSlide[] = [
  {
    id: 'campus-gate',
    src: '/src/assets/images/hero_fuw_campus_1796656002650.jpg',
    fallbackSrc: '/assets/aistudio/1796513976972_d7ddfed6.jpg',
    alt: 'Federal University Wukari main campus gate, blue circular fountain, and academic buildings in golden daylight',
  },
  {
    id: 'students-campus',
    src: '/src/assets/images/hero_students_campus_1796656004138.jpg',
    alt: 'Engineering undergraduate students walking and conversing together on the sunlit Federal University Wukari campus',
  },
  {
    id: 'students-voting',
    src: '/src/assets/images/hero_students_voting_1796656005280.jpg',
    alt: 'Engineering students casting verified anonymous electronic votes on smartphones and laptops inside a bright campus hall',
  },
  {
    id: 'engineering-lab',
    src: '/src/assets/images/hero_engineering_lab_1796656007719.jpg',
    alt: 'Engineering students collaborating around a sunlit faculty laboratory workbench with circuit boards, calipers, and samples',
  },
  {
    id: 'manifesto-forum',
    src: '/src/assets/images/hero_student_forum_1796656008209.jpg',
    alt: 'Student candidate presenting a manifesto at a wooden podium before engineering students inside a bright auditorium',
  },
];

const AUTO_ADVANCE_MS = 5000;

interface HeroCarouselProps {
  facultyName: string;
  tagline: string;
  variant?: 'card' | 'background';
  children?: React.ReactNode;
}

export function HeroCarousel({
  facultyName,
  tagline,
  variant = 'card',
  children,
}: HeroCarouselProps) {
  const [activeIndex, setActiveIndex] = useState(0);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [failedIds, setFailedIds] = useState<Record<string, boolean>>({});
  const [usedFallbackIds, setUsedFallbackIds] = useState<Record<string, boolean>>({});

  const count = HERO_SLIDES.length;

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReducedMotion(mq.matches);
    const handler = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, []);

  useEffect(() => {
    if (reducedMotion) return;
    const timer = window.setInterval(() => {
      setActiveIndex((prev) => (prev + 1) % count);
    }, AUTO_ADVANCE_MS);
    return () => window.clearInterval(timer);
  }, [reducedMotion, count]);

  const handleImageError = (slide: HeroSlide) => {
    if (slide.fallbackSrc && !usedFallbackIds[slide.id]) {
      setUsedFallbackIds((prev) => ({ ...prev, [slide.id]: true }));
      return;
    }
    setFailedIds((prev) => ({ ...prev, [slide.id]: true }));
  };

  const slideLayers = (
    <>
      {HERO_SLIDES.map((slide, idx) => {
        const isActive = idx === activeIndex;
        const isFailed = Boolean(failedIds[slide.id]);
        const src =
          slide.fallbackSrc && usedFallbackIds[slide.id] ? slide.fallbackSrc : slide.src;

        return (
          <div
            key={slide.id}
            aria-hidden={!isActive}
            className={`absolute inset-0 ${
              reducedMotion
                ? ''
                : 'transition-[opacity,transform] duration-700 ease-[cubic-bezier(0.16,1,0.3,1)]'
            } ${
              isActive
                ? 'opacity-100 scale-100 z-10'
                : 'opacity-0 scale-[1.035] z-0 pointer-events-none'
            }`}
          >
            {!isFailed ? (
              <img
                src={src}
                alt={slide.alt}
                referrerPolicy="no-referrer"
                loading={idx === 0 ? 'eager' : 'lazy'}
                onError={() => handleImageError(slide)}
                className="h-full w-full object-cover object-center"
              />
            ) : (
              <div
                className={`h-full w-full flex flex-col items-center justify-center p-8 text-center ${
                  variant === 'background'
                    ? 'bg-gradient-to-br from-[#1C1C1A] via-[#242424] to-[#141414]'
                    : 'bg-nuesa-surface'
                }`}
              >
                {variant === 'card' && (
                  <>
                    <NuesaLogo size={72} />
                    <p className="mt-4 font-display text-lg font-semibold text-nuesa-charcoal">
                      {facultyName}
                    </p>
                    <p className="text-sm text-nuesa-muted mt-1">{tagline}</p>
                  </>
                )}
              </div>
            )}
          </div>
        );
      })}
    </>
  );

  if (variant === 'background') {
    return (
      <div
        aria-label="Campus and election highlights"
        className="relative overflow-hidden bg-[#141414] min-h-[460px] sm:min-h-[520px] lg:min-h-[580px] flex items-center"
      >
        {slideLayers}

        {/* Directional dark contrast scrims so overlay write-up remains crisp across every photo */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-10 bg-gradient-to-r from-[#121212]/88 via-[#121212]/65 to-[#121212]/28"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-10 bg-gradient-to-t from-[#121212]/65 via-transparent to-[#121212]/30"
        />

        {/* Hero write-up overlay slot */}
        <div className="relative z-20 max-w-7xl mx-auto w-full px-4 sm:px-6 lg:px-8 py-14 sm:py-20">
          {children}
        </div>
      </div>
    );
  }

  return (
    <div
      aria-label="Campus and election highlights"
      className="relative overflow-hidden rounded-[var(--radius-panel)] border border-nuesa-border/90 bg-nuesa-charcoal shadow-[var(--shadow-media)] h-80 sm:h-[420px] lg:h-full min-h-[380px]"
    >
      {slideLayers}
    </div>
  );
}
