import { ChevronLeft, ChevronRight, Pause, Play } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { NuesaLogo } from './Brand.tsx';

export interface HeroSlide {
  id: string;
  src: string;
  fallbackSrc?: string;
  alt: string;
  kicker: string;
  caption: string;
}

const HERO_SLIDES: HeroSlide[] = [
  {
    id: 'campus-gate',
    src: '/src/assets/images/hero_fuw_campus_1796656002650.jpg',
    fallbackSrc: '/assets/aistudio/1796513976972_d7ddfed6.jpg',
    alt: 'Federal University Wukari main campus gate, blue circular fountain, and academic buildings in golden daylight',
    kicker: 'Federal University Wukari',
    caption: 'Faculty of Engineering — Official NUESA Electronic Election Portal',
  },
  {
    id: 'students-campus',
    src: '/src/assets/images/hero_students_campus_1796656004138.jpg',
    alt: 'Engineering undergraduate students walking and conversing together on the sunlit Federal University Wukari campus',
    kicker: 'Campus Community',
    caption: 'Connecting students across Civil, Mechanical, Electrical, Computer, Chemical, and Agricultural Engineering',
  },
  {
    id: 'students-voting',
    src: '/src/assets/images/hero_students_voting_1796656005280.jpg',
    alt: 'Engineering students casting verified anonymous electronic votes on smartphones and laptops inside a bright campus hall',
    kicker: 'Electronic Voting',
    caption: 'Verified, anonymous single-use balloting from smartphones, tablets, or campus terminals',
  },
  {
    id: 'engineering-lab',
    src: '/src/assets/images/hero_engineering_lab_1796656007719.jpg',
    alt: 'Engineering students collaborating around a sunlit faculty laboratory workbench with circuit boards, calipers, and samples',
    kicker: 'Six Departments',
    caption: 'Student leadership built on academic rigor, collaboration, and practical engineering innovation',
  },
  {
    id: 'manifesto-forum',
    src: '/src/assets/images/hero_student_forum_1796656008209.jpg',
    alt: 'Student candidate presenting a manifesto at a wooden podium before engineering students inside a bright auditorium',
    kicker: 'Manifesto Forum',
    caption: 'Open candidate screening, published manifestos, and transparent faculty governance',
  },
];

const AUTO_ADVANCE_MS = 5000;

interface HeroCarouselProps {
  facultyName: string;
  tagline: string;
}

export function HeroCarousel({ facultyName, tagline }: HeroCarouselProps) {
  const [activeIndex, setActiveIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [hoverPaused, setHoverPaused] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [failedIds, setFailedIds] = useState<Record<string, boolean>>({});
  const [usedFallbackIds, setUsedFallbackIds] = useState<Record<string, boolean>>({});
  const touchStartX = useRef<number | null>(null);

  const count = HERO_SLIDES.length;

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReducedMotion(mq.matches);
    const handler = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, []);

  const goNext = useCallback(() => {
    setActiveIndex((prev) => (prev + 1) % count);
  }, [count]);

  const goPrev = useCallback(() => {
    setActiveIndex((prev) => (prev - 1 + count) % count);
  }, [count]);

  useEffect(() => {
    if (paused || hoverPaused || reducedMotion) return;
    const timer = window.setInterval(goNext, AUTO_ADVANCE_MS);
    return () => window.clearInterval(timer);
  }, [paused, hoverPaused, reducedMotion, goNext]);

  const handleImageError = (slide: HeroSlide) => {
    if (slide.fallbackSrc && !usedFallbackIds[slide.id]) {
      setUsedFallbackIds((prev) => ({ ...prev, [slide.id]: true }));
      return;
    }
    setFailedIds((prev) => ({ ...prev, [slide.id]: true }));
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      goNext();
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      goPrev();
    }
  };

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    touchStartX.current = e.touches[0]?.clientX ?? null;
  };

  const handleTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    if (touchStartX.current === null) return;
    const endX = e.changedTouches[0]?.clientX ?? touchStartX.current;
    const delta = endX - touchStartX.current;
    touchStartX.current = null;
    if (Math.abs(delta) >= 40) {
      if (delta < 0) goNext();
      else goPrev();
    }
  };

  const current = HERO_SLIDES[activeIndex];
  const slideNumber = String(activeIndex + 1).padStart(2, '0');
  const totalNumber = String(count).padStart(2, '0');

  return (
    <div
      role="region"
      aria-roledescription="carousel"
      aria-label="Campus and election highlights"
      tabIndex={0}
      onKeyDown={handleKeyDown}
      onMouseEnter={() => setHoverPaused(true)}
      onMouseLeave={() => setHoverPaused(false)}
      onFocus={() => setHoverPaused(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setHoverPaused(false);
        }
      }}
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
      className="relative overflow-hidden rounded-[var(--radius-panel)] border border-nuesa-border/90 bg-nuesa-charcoal shadow-[var(--shadow-media)] h-80 sm:h-[420px] lg:h-full min-h-[380px] select-none group"
    >
      {/* Crossfading slides with gentle depth scale */}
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
              <div className="h-full w-full bg-nuesa-surface flex flex-col items-center justify-center p-8 text-center">
                <NuesaLogo size={72} />
                <p className="mt-4 font-display text-lg font-semibold text-nuesa-charcoal">
                  {facultyName}
                </p>
                <p className="text-sm text-nuesa-muted mt-1">{tagline}</p>
              </div>
            )}
          </div>
        );
      })}

      {/* Measured contrast scrim for crisp bottom legibility */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-1/2 z-20 bg-gradient-to-t from-black/85 via-black/40 to-transparent"
      />

      {/* Previous / Next controls (44x44 touch targets) */}
      <div className="absolute inset-x-3 top-1/2 -translate-y-1/2 z-30 flex items-center justify-between pointer-events-none">
        <button
          type="button"
          onClick={goPrev}
          aria-label="Previous slide"
          className="pointer-events-auto h-11 w-11 flex items-center justify-center rounded-xl bg-black/45 backdrop-blur-sm hover:bg-black/75 active:scale-95 text-white border border-white/20 transition-[background-color,opacity,transform] duration-150 cursor-pointer opacity-85 sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100"
        >
          <ChevronLeft className="w-5 h-5" />
        </button>
        <button
          type="button"
          onClick={goNext}
          aria-label="Next slide"
          className="pointer-events-auto h-11 w-11 flex items-center justify-center rounded-xl bg-black/45 backdrop-blur-sm hover:bg-black/75 active:scale-95 text-white border border-white/20 transition-[background-color,opacity,transform] duration-150 cursor-pointer opacity-85 sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100"
        >
          <ChevronRight className="w-5 h-5" />
        </button>
      </div>

      {/* Editorial caption, counter, pause/play, and animated progress slide indicators */}
      <div className="absolute inset-x-0 bottom-0 z-30 p-5 sm:p-6 space-y-3.5">
        <div className="flex items-end justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-[11px] font-medium text-white/85">
              <span className="font-mono tabular-nums text-[#F49A5E]">
                {slideNumber} / {totalNumber}
              </span>
              <span aria-hidden="true">·</span>
              <span className="truncate">{current.kicker}</span>
            </div>
            <p className="mt-1 text-xs sm:text-sm font-medium text-white leading-snug line-clamp-2">
              {current.caption}
            </p>
          </div>

          <button
            type="button"
            onClick={() => setPaused((p) => !p)}
            aria-label={paused ? 'Resume slideshow' : 'Pause slideshow'}
            title={paused ? 'Resume slideshow' : 'Pause slideshow'}
            className="shrink-0 h-10 w-10 flex items-center justify-center rounded-lg bg-black/45 backdrop-blur-sm hover:bg-black/75 active:scale-95 text-white border border-white/20 transition-[background-color,transform] duration-150 cursor-pointer"
          >
            {paused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
          </button>
        </div>

        {/* Segmented slide bars with compositor-only linear fill */}
        <div className="grid grid-cols-5 gap-2" role="tablist" aria-label="Choose slide">
          {HERO_SLIDES.map((slide, idx) => {
            const isActive = idx === activeIndex;
            const isPast = idx < activeIndex;
            const animateFill = isActive && !paused && !hoverPaused && !reducedMotion;
            return (
              <button
                key={slide.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                aria-label={`Slide ${idx + 1}: ${slide.kicker}`}
                onClick={() => setActiveIndex(idx)}
                className="py-2 cursor-pointer group/bar"
              >
                <span className="relative block h-[3px] w-full overflow-hidden rounded-full bg-white/30 group-hover/bar:bg-white/55 transition-colors duration-150">
                  {animateFill ? (
                    <span
                      key={`${slide.id}-${activeIndex}`}
                      className="block h-full w-full origin-left bg-nuesa-orange rounded-full"
                      style={{
                        animation: `hero-bar-fill ${AUTO_ADVANCE_MS}ms linear forwards`,
                      }}
                    />
                  ) : (
                    <span
                      className={`block h-full w-full origin-left rounded-full transition-transform duration-300 ${
                        isActive
                          ? 'bg-nuesa-orange scale-x-100'
                          : isPast
                            ? 'bg-white/75 scale-x-100'
                            : 'scale-x-0'
                      }`}
                    />
                  )}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <style>{`
        @keyframes hero-bar-fill {
          from { transform: scaleX(0); }
          to { transform: scaleX(1); }
        }
      `}</style>
    </div>
  );
}
