// Copyright (c) 2026 khmarenko-tech. All rights reserved. See LICENSE.
/**
 * Channel gains for optional L/R swap.
 * Identity (no swap): L→L, R→R. Never mono-sums or mixes channels together.
 */
export type StereoGains = {
  /** Left input → left output */
  lToL: number
  /** Left input → right output */
  lToR: number
  /** Right input → left output */
  rToL: number
  /** Right input → right output */
  rToR: number
}

export function gainsForSwap(swapLR: boolean): StereoGains {
  if (swapLR) {
    return { lToL: 0, lToR: 1, rToL: 1, rToR: 0 }
  }
  return { lToL: 1, lToR: 0, rToL: 0, rToR: 1 }
}

/** Simulate one L sample and one R sample through the matrix (unit tests). */
export function simulateStereoPeaks(
  swapLR: boolean,
  leftAmp = 1,
  rightAmp = 0.5,
): { outL: number; outR: number; leftOnlyOnL: boolean; rightOnlyOnR: boolean } {
  const g = gainsForSwap(swapLR)
  const outL = leftAmp * g.lToL + rightAmp * g.rToL
  const outR = leftAmp * g.lToR + rightAmp * g.rToR
  return {
    outL,
    outR,
    leftOnlyOnL: !swapLR ? outL === leftAmp && outR === rightAmp : outL === rightAmp && outR === leftAmp,
    rightOnlyOnR: !swapLR ? outR === rightAmp && outL === leftAmp : true,
  }
}
