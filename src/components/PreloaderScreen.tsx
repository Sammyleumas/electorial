import { useEffect, useRef, useState } from 'react';
import boothImg from '../assets/images/preloader_voting_booth.png';
import student1Img from '../assets/images/preloader_student_1.png';
import student2Img from '../assets/images/preloader_student_2.png';
import student3Img from '../assets/images/preloader_student_3.png';
import student4Img from '../assets/images/preloader_student_4.png';

interface PreloaderScreenProps {
  /** True once backend overview & auth session have resolved */
  isReady: boolean;
  /** Called after fade-out completes so App can unmount the overlay */
  onFinished: () => void;
  /** Minimum showcase window (ms) so the walking animation plays smoothly */
  minDurationMs?: number;
}

const QUEUE_ACTORS = [
  {
    id: 'student-1',
    src: student1Img,
    alt: 'Student carrying an orange folder walking toward the voting booth',
    queueClass: 'dv-queue-1',
    bobDelay: '0s',
    leftReduced: '4%',
  },
  {
    id: 'student-2',
    src: student2Img,
    alt: 'Student wearing a black backpack walking toward the voting booth',
    queueClass: 'dv-queue-2',
    bobDelay: '-0.36s',
    leftReduced: '21%',
  },
  {
    id: 'student-3',
    src: student3Img,
    alt: 'Student with a black shoulder bag walking toward the voting booth',
    queueClass: 'dv-queue-3',
    bobDelay: '-0.18s',
    leftReduced: '38%',
  },
] as const;

export function PreloaderScreen({
  isReady,
  onFinished,
  minDurationMs = 10000,
}: PreloaderScreenProps) {
  const [minElapsed, setMinElapsed] = useState(false);
  const [skipped, setSkipped] = useState(false);
  const [progress, setProgress] = useState(14);
  const [fadingOut, setFadingOut] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(() =>
    typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );

  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const isReadyRef = useRef(isReady);
  isReadyRef.current = isReady;

  // Guarantee the animated sequence plays cleanly for one beat (unless user skips or prefers reduced motion)
  useEffect(() => {
    if (reducedMotion) {
      setMinElapsed(true);
      return undefined;
    }
    const start = performance.now();
    const timer = window.setTimeout(() => setMinElapsed(true), minDurationMs);
    const tick = window.setInterval(() => {
      const ratio = Math.min(1, (performance.now() - start) / minDurationMs);
      setProgress((prev) => {
        const target = isReadyRef.current
          ? Math.round(14 + ratio * 86)
          : Math.min(88, Math.round(14 + ratio * 74));
        return target > prev ? target : prev;
      });
    }, 60);
    return () => {
      window.clearTimeout(timer);
      window.clearInterval(tick);
    };
  }, [minDurationMs, reducedMotion]);

  // Smooth fade-out once both data is ready and showcase window finishes (or user taps Skip)
  useEffect(() => {
    if (!((isReady && minElapsed) || skipped)) return undefined;
    setProgress(100);
    setFadingOut(true);
    const doneTimer = window.setTimeout(onFinished, reducedMotion ? 160 : 520);
    return () => window.clearTimeout(doneTimer);
  }, [isReady, minElapsed, skipped, onFinished, reducedMotion]);

  const statusText =
    progress >= 100
      ? 'Ready — opening DEPT-VOTE'
      : progress >= 65
        ? 'Preparing ballot portal'
        : 'Loading NUESA election portal';

  return (
    <div
      role="status"
      aria-live="polite"
      aria-label="Loading DEPT-VOTE Faculty Election Platform"
      className={`fixed inset-0 z-50 flex flex-col justify-between bg-white text-[#242424] transition-opacity duration-500 ease-out ${
        fadingOut ? 'opacity-0 pointer-events-none' : 'opacity-100'
      }`}
    >
      {/* Top quiet header */}
      <div className="w-full max-w-[1160px] mx-auto px-5 sm:px-8 pt-6 sm:pt-8 flex items-center justify-between gap-4">
        <div className="flex items-baseline gap-2.5 min-w-0">
          <span className="font-display text-base sm:text-lg font-bold tracking-tight text-[#242424] whitespace-nowrap shrink-0">
            DEPT-VOTE
          </span>
          <span className="text-xs text-[#5C5C58] truncate hidden sm:inline">
            NUESA Faculty Election
          </span>
        </div>

        <button
          type="button"
          onClick={() => setSkipped(true)}
          className="px-4 min-h-[40px] text-xs font-semibold text-[#5C5C58] hover:text-[#242424] border border-[#E5E5E2] hover:border-[#242424] rounded-lg bg-white transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer"
        >
          Skip
        </button>
      </div>

      {/* Main video-style animated voting stage */}
      <main className="flex-1 flex flex-col items-center justify-center px-3 sm:px-8 py-4 min-h-0">
        <div className="dv-stage relative w-full max-w-[920px] aspect-[16/10] sm:aspect-[16/9] overflow-hidden bg-white select-none">
          {/* Very soft organic backdrop shape matching reference (kept light so white shirts stay crisp under multiply) */}
          <svg
            aria-hidden="true"
            viewBox="0 0 920 518"
            className="absolute inset-0 w-full h-full pointer-events-none"
            preserveAspectRatio="xMidYMid slice"
          >
            <path
              d="M300,365 C210,330 220,165 340,108 C450,55 565,98 552,225 C540,340 420,410 300,365 Z"
              fill="#F3F3F1"
              opacity="0.65"
            />
            <ellipse cx="485" cy="458" rx="410" ry="20" fill="#F4F4F2" opacity="0.85" />
          </svg>

          {/* Subtle floating orange dot accent from reference */}
          <span
            aria-hidden="true"
            className="dv-accent-dot absolute left-[3%] bottom-[29%] w-3 h-3 sm:w-4 sm:h-4 rounded-full bg-[#E7742B] pointer-events-none"
          />

          {/* Subtle scrolling walkway line reinforcing forward motion toward the booth */}
          <div
            aria-hidden="true"
            className="absolute left-0 right-[42%] bottom-[8.2%] h-[2px] overflow-hidden opacity-45 pointer-events-none"
          >
            <div className="dv-ground-dash w-[140%] h-full border-b-2 border-dashed border-[#D6D6D1]" />
          </div>

          {/* Walking student queue (Students 1, 2, 3 moving continuously left → right) */}
          <div className="absolute inset-0 overflow-hidden">
            {QUEUE_ACTORS.map((actor) => (
              <div
                key={actor.id}
                className={`absolute bottom-[7.2%] h-[74%] aspect-[2/3] pointer-events-none ${
                  reducedMotion ? '' : actor.queueClass
                }`}
                style={{ left: reducedMotion ? actor.leftReduced : '0%' }}
              >
                {/* Ground contact shadow synchronized to walking stride */}
                <div
                  aria-hidden="true"
                  className="dv-actor-shadow absolute bottom-[1.2%] left-[20%] right-[20%] h-[3.2%] rounded-full bg-[#242424]"
                  style={{ animationDelay: actor.bobDelay }}
                />
                {/* Walking character sprite blended cleanly on pure white */}
                <div
                  className="dv-actor-bob relative w-full h-full"
                  style={{ animationDelay: actor.bobDelay }}
                >
                  <img
                    src={actor.src}
                    alt={actor.alt}
                    referrerPolicy="no-referrer"
                    draggable={false}
                    className="w-full h-full object-contain object-bottom"
                  />
                </div>
              </div>
            ))}
          </div>

          {/* Hero casting voter (Student 4 approaches the box, leans in, and drops the ballot) */}
          <div
            className={`absolute bottom-[7.2%] left-[55.6%] h-[75.5%] aspect-[2/3] z-20 pointer-events-none ${
              reducedMotion ? '' : 'dv-cast-hero'
            }`}
          >
            <div
              aria-hidden="true"
              className="absolute bottom-[1.5%] left-[18%] right-[22%] h-[3%] rounded-full bg-[#242424] opacity-15"
            />
            <img
              src={student4Img}
              alt="Student leaning toward the ballot box to cast a vote"
              referrerPolicy="no-referrer"
              draggable={false}
              className="w-full h-full object-contain object-bottom"
            />
          </div>

          {/* Animated white ballot slip dropping directly into the ballot box slot */}
          <div
            aria-hidden="true"
            className="absolute z-[15] pointer-events-none overflow-hidden"
            style={{
              left: '74.2%',
              top: '44%',
              width: '7%',
              height: '11.4%',
            }}
          >
            <div
              className={`mx-auto mt-1 w-[62%] h-[72%] bg-white border border-[#242424]/70 rounded-[2px] shadow-xs flex flex-col items-center justify-center gap-0.5 ${
                reducedMotion ? 'opacity-0' : 'dv-ballot-slip'
              }`}
            >
              <span className="w-2.5 h-[2px] bg-[#25A937] rounded-full" />
              <span className="w-3 h-[2px] bg-[#E7742B] rounded-full" />
            </div>
          </div>

          {/* Static, rock-steady DEPT-VOTE voting booth & ballot box (zero flicker) */}
          <div
            className="absolute right-[2%] bottom-[3.6%] h-[94%] aspect-[3/4] z-10 pointer-events-none"
          >
            <img
              src={boothImg}
              alt="DEPT-VOTE NUESA Faculty Election voting booth and ballot box"
              referrerPolicy="no-referrer"
              draggable={false}
              className="w-full h-full object-contain object-bottom"
            />
          </div>

          {/* Subtle green confirmation checkmark rising from the slot when the ballot drops */}
          {!reducedMotion && (
            <div
              aria-hidden="true"
              className="dv-slot-check absolute z-30 pointer-events-none flex items-center justify-center w-6 h-6 sm:w-7 sm:h-7 rounded-full bg-[#25A937] text-white shadow-sm"
              style={{ left: '76.1%', top: '46.5%' }}
            >
              <svg viewBox="0 0 16 16" className="w-3.5 h-3.5 sm:w-4 sm:h-4 fill-none stroke-current" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                <path d="M3.5 8.5L6.5 11.5L12.5 4.8" />
              </svg>
            </div>
          )}

          {/* Orange celebration burst rays above the voting booth (matching reference image) */}
          {!reducedMotion && (
            <svg
              aria-hidden="true"
              viewBox="0 0 72 44"
              className="dv-burst-rays absolute z-30 w-[7.5%] max-w-[68px] pointer-events-none"
              style={{ left: '70.5%', top: '4.5%' }}
            >
              <path d="M12 4 L29 4 L26 38 L20 38 Z" fill="#E7742B" transform="rotate(-14 22 38)" />
              <path d="M40 4 L58 4 L47 38 L41 38 Z" fill="#E7742B" transform="rotate(14 44 38)" />
            </svg>
          )}
        </div>

        {/* Clean caption & editorial progress line */}
        <div className="w-full max-w-[420px] mt-5 sm:mt-6 px-4 space-y-2.5 text-center">
          <div className="space-y-1">
            <h1 className="font-display text-lg sm:text-xl font-bold tracking-tight text-[#242424]">
              Your Vote. <span className="text-[#25A937]">Your Voice.</span>
            </h1>
            <p className="text-xs sm:text-[13px] text-[#5C5C58]">
              {statusText}
              <span aria-hidden="true"> · </span>
              <span className="font-mono tabular-nums text-[#242424]">{progress}%</span>
            </p>
          </div>

          <div
            role="progressbar"
            aria-valuenow={progress}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="Election portal loading progress"
            className="w-full h-1.5 bg-[#ECECE8] rounded-full overflow-hidden"
          >
            <div
              className="h-full rounded-full transition-transform duration-150 ease-out origin-left"
              style={{
                background: 'linear-gradient(90deg, #E7742B 0%, #25A937 100%)',
                transform: `scaleX(${Math.max(0.06, progress / 100)})`,
              }}
            />
          </div>
        </div>
      </main>

      {/* Quiet institutional footer line */}
      <footer className="w-full max-w-[1160px] mx-auto px-5 sm:px-8 pb-5 sm:pb-7 text-center text-xs text-[#5C5C58]">
        Faculty of Engineering <span aria-hidden="true">·</span> Electronic Voting System
      </footer>
    </div>
  );
}
