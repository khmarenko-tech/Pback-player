// Copyright (c) 2026 khmarenko-tech. All rights reserved. See LICENSE.

/** Analyze at most this many seconds for onset ticks in the editor. */
export const ONSET_ANALYZE_SEC = 25

/** Default snap radius in milliseconds. */
export const SNAP_THRESHOLD_MS = 40

/**
 * Detect transient onsets (energy flux + peak picking) in the first
 * ONSET_ANALYZE_SEC of a buffer. Returns times in milliseconds from file start.
 */
export function detectOnsetMs(
  buffer: AudioBuffer,
  opts?: { maxSec?: number; minStrength?: number },
): number[] {
  const maxSec = opts?.maxSec ?? ONSET_ANALYZE_SEC
  const minStrength = opts?.minStrength ?? 0.18
  const sr = buffer.sampleRate
  const nCh = buffer.numberOfChannels
  const len = Math.min(buffer.length, Math.floor(maxSec * sr))
  if (len < sr * 0.2) return []

  // ~200 Hz envelope of half-wave rectified energy flux
  const envHz = 200
  const hop = Math.max(1, Math.round(sr / envHz))
  const n = Math.floor((len - 1) / hop)
  const env = new Float32Array(Math.max(1, n))
  let prev = 0
  for (let i = 0; i < n; i++) {
    const idx = i * hop
    let e = 0
    const w = Math.min(hop, len - idx)
    for (let j = 0; j < w; j++) {
      let s = 0
      for (let c = 0; c < nCh; c++) s += buffer.getChannelData(c)[idx + j]! / nCh
      e += s * s
    }
    e = Math.sqrt(e / w)
    env[i] = Math.max(0, e - prev)
    prev = e
  }

  let max = 0
  for (let i = 0; i < env.length; i++) max = Math.max(max, env[i]!)
  if (max <= 0) return []
  for (let i = 0; i < env.length; i++) env[i]! /= max

  // Peak pick with simple refractory period (~40 ms)
  const refractory = Math.max(2, Math.round(0.04 * envHz))
  const peaks: number[] = []
  let last = -refractory
  for (let i = 1; i < env.length - 1; i++) {
    const v = env[i]!
    if (
      v >= minStrength &&
      v >= env[i - 1]! &&
      v >= env[i + 1]! &&
      i - last >= refractory
    ) {
      peaks.push(i)
      last = i
    }
  }

  return peaks.map((i) => Math.round((i / envHz) * 1000))
}

/** Snap a position to the nearest onset within thresholdMs (or leave unchanged). */
export function snapToNearestOnset(
  ms: number,
  onsets: number[],
  thresholdMs: number = SNAP_THRESHOLD_MS,
): number {
  if (!onsets.length) return ms
  let best = ms
  let bestDist = thresholdMs + 1
  for (const o of onsets) {
    const d = Math.abs(o - ms)
    if (d < bestDist) {
      bestDist = d
      best = o
    }
  }
  return bestDist <= thresholdMs ? best : ms
}
