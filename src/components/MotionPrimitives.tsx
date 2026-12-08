import React from 'react';
import { motion, useReducedMotion, type HTMLMotionProps } from 'motion/react';

/**
 * Shared motion tokens for DEPT-VOTE public & authentication views.
 * Animates compositor-only properties (transform, opacity, filter).
 * All viewport entrances trigger once and strictly respect `prefers-reduced-motion`.
 */
export const EASE_OUT_EXPO: [number, number, number, number] = [0.16, 1, 0.3, 1];
export const EASE_IN_OUT_SMOOTH: [number, number, number, number] = [0.4, 0, 0.2, 1];

export const SPRING_SNAPPY = {
  type: 'spring' as const,
  stiffness: 420,
  damping: 34,
  mass: 0.8,
};

export const TIMINGS = {
  fast: 0.16,
  base: 0.32,
  reveal: 0.52,
  carousel: 0.68,
  stagger: 0.06,
} as const;

export const VIEWPORT_ONCE = {
  once: true,
  amount: 0.12,
} as const;

interface RevealSectionProps extends HTMLMotionProps<'div'> {
  delay?: number;
  y?: number;
  as?: 'div' | 'section' | 'header';
  children: React.ReactNode;
}

export function RevealSection({
  delay = 0,
  y = 18,
  as = 'div',
  className = '',
  children,
  ...rest
}: RevealSectionProps) {
  const prefersReduced = useReducedMotion();
  const Component =
    as === 'section' ? motion.section : as === 'header' ? motion.header : motion.div;

  if (prefersReduced) {
    return (
      <Component className={className} {...rest}>
        {children}
      </Component>
    );
  }

  return (
    <Component
      initial={{ opacity: 0, y }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={VIEWPORT_ONCE}
      transition={{ duration: TIMINGS.reveal, delay, ease: EASE_OUT_EXPO }}
      className={className}
      {...rest}
    >
      {children}
    </Component>
  );
}

interface HeroEntranceProps extends HTMLMotionProps<'div'> {
  delay?: number;
  y?: number;
  children: React.ReactNode;
}

/**
 * Immediate mount entrance for above-the-fold hero elements (never gated by IntersectionObserver).
 */
export function HeroEntrance({
  delay = 0,
  y = 16,
  className = '',
  children,
  ...rest
}: HeroEntranceProps) {
  const prefersReduced = useReducedMotion();

  if (prefersReduced) {
    return (
      <div className={className} {...(rest as React.HTMLAttributes<HTMLDivElement>)}>
        {children}
      </div>
    );
  }

  return (
    <motion.div
      initial={{ opacity: 0, y }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: TIMINGS.reveal, delay, ease: EASE_OUT_EXPO }}
      className={className}
      {...rest}
    >
      {children}
    </motion.div>
  );
}

interface StaggerGroupProps extends HTMLMotionProps<'div'> {
  stagger?: number;
  delayChildren?: number;
  children: React.ReactNode;
}

export function StaggerGroup({
  stagger = TIMINGS.stagger,
  delayChildren = 0.04,
  className = '',
  children,
  ...rest
}: StaggerGroupProps) {
  const prefersReduced = useReducedMotion();

  if (prefersReduced) {
    return (
      <div className={className} {...(rest as React.HTMLAttributes<HTMLDivElement>)}>
        {children}
      </div>
    );
  }

  return (
    <motion.div
      initial="hidden"
      whileInView="visible"
      viewport={VIEWPORT_ONCE}
      variants={{
        hidden: {},
        visible: {
          transition: {
            staggerChildren: stagger,
            delayChildren,
          },
        },
      }}
      className={className}
      {...rest}
    >
      {children}
    </motion.div>
  );
}

interface StaggerItemProps extends HTMLMotionProps<'div'> {
  y?: number;
  children: React.ReactNode;
}

export function StaggerItem({ y = 16, className = '', children, ...rest }: StaggerItemProps) {
  const prefersReduced = useReducedMotion();

  if (prefersReduced) {
    return (
      <div className={className} {...(rest as React.HTMLAttributes<HTMLDivElement>)}>
        {children}
      </div>
    );
  }

  return (
    <motion.div
      variants={{
        hidden: { opacity: 0, y },
        visible: {
          opacity: 1,
          y: 0,
          transition: { duration: TIMINGS.reveal, ease: EASE_OUT_EXPO },
        },
      }}
      className={className}
      {...rest}
    >
      {children}
    </motion.div>
  );
}

interface AnimatedBarProps {
  percent: number;
  className?: string;
  delay?: number;
}

/**
 * Compositor-only progress bar animated via scaleX from the left edge.
 */
export function AnimatedBar({ percent, className = 'bg-nuesa-orange', delay = 0 }: AnimatedBarProps) {
  const prefersReduced = useReducedMotion();
  const clamped = Math.max(0, Math.min(100, percent)) / 100;

  if (prefersReduced) {
    return (
      <div
        className={`h-full w-full origin-left ${className}`}
        style={{ transform: `scaleX(${clamped})` }}
      />
    );
  }

  return (
    <motion.div
      initial={{ scaleX: 0 }}
      whileInView={{ scaleX: clamped }}
      viewport={VIEWPORT_ONCE}
      transition={{ duration: 0.7, delay, ease: EASE_OUT_EXPO }}
      className={`h-full w-full origin-left ${className}`}
    />
  );
}

interface PageTransitionProps {
  routeKey: string;
  children: React.ReactNode;
}

export function PageTransition({ routeKey, children }: PageTransitionProps) {
  const prefersReduced = useReducedMotion();

  if (prefersReduced) {
    return <>{children}</>;
  }

  return (
    <motion.div
      key={routeKey}
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: TIMINGS.base, ease: EASE_OUT_EXPO }}
    >
      {children}
    </motion.div>
  );
}
