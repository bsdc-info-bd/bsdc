import type { Transition } from 'framer-motion';

/** Shared Spatial Emerald 2.0 spring curves (aligned with Android `BsdcSpatialSprings`). */
export const BSDC_SPRINGS = {
  spatial: { type: 'spring', stiffness: 360, damping: 28, mass: 0.9 } satisfies Transition,
  snappy: { type: 'spring', stiffness: 460, damping: 32, mass: 0.7 } satisfies Transition,
  bouncy: { type: 'spring', stiffness: 420, damping: 18, mass: 0.6 } satisfies Transition,
  gentle: { type: 'spring', stiffness: 220, damping: 26, mass: 1 } satisfies Transition,
} as const;
