// Copyright (c) 2026 khmarenko-tech. All rights reserved. See LICENSE.

/** How the slot BPM / first-beat was set. Manual values are never overwritten by auto-detect. */
export type BpmSource = 'auto' | 'manual'
export type FirstBeatSource = 'auto' | 'manual'

/**
 * `stereoFile` — play the stereo file as-is (click L / backing R from the file).
 * `monoTrackMetronome` — sum track to mono on one channel, built-in metronome on the other.
 */
export type ChannelMode = 'stereoFile' | 'monoTrackMetronome'

export type TimeSignature = {
  /** Beats per bar (numerator), e.g. 4 in 4/4 */
  numerator: number
  /** Note value (denominator), e.g. 4 in 4/4, 8 in 6/8 */
  denominator: number
}

export const DEFAULT_TIME_SIGNATURE: TimeSignature = { numerator: 4, denominator: 4 }

export const TIME_SIGNATURE_PRESETS: TimeSignature[] = [
  { numerator: 4, denominator: 4 },
  { numerator: 3, denominator: 4 },
  { numerator: 6, denominator: 8 },
  { numerator: 2, denominator: 4 },
]

export type SongSettings = {
  id: string
  name: string
  /** Tempo for metronome / display */
  bpm?: number
  /** auto = detector; manual = user typed / ×2÷2 after edit — never auto-overwrite */
  bpmSource?: BpmSource
  /**
   * Position of the first musical downbeat in the audio file (milliseconds).
   * Count-in ends on this hit; metronome grid aligns to it.
   */
  firstBeatMs?: number
  /** auto = detector; manual = user edit / tap / nudge — never auto-overwrite */
  firstBeatSource?: FirstBeatSource
  /**
   * @deprecated Prefer firstBeatMs. Kept so older backups / in-memory drafts still work.
   */
  beatOffsetMs?: number
  /** Bars of metronome before the track starts (0 = none). */
  countInBars?: number
  timeSignature?: TimeSignature
  /** Playback routing mode for this slot (falls back to global default). */
  channelMode?: ChannelMode
  /** Built-in metronome level 0..1 (falls back to global). */
  metronomeVolume?: number
  /**
   * Continue built-in metronome after count-in in stereo-file mode.
   * Ignored (always on) for monoTrackMetronome. Default: off / global.
   */
  metronomeDuringSong?: boolean
  audioFileName?: string
  /** Original file size in bytes (for backup relink matching). */
  audioByteSize?: number
  /** Key into IndexedDB blob store */
  audioBlobId?: string
  /**
   * True after a metadata-only import until the user relinks or re-picks the file.
   */
  audioMissing?: boolean
  /** Decoded duration in seconds, if known */
  durationSec?: number
  padIndex: number
}

export type Setlist = {
  id: string
  name: string
  songIds: string[]
  padCount: number
}

export type GlobalSettings = {
  /** Master volume 0..1 */
  masterVolume: number
  /** Swap L/R outputs (phone jack → desk) */
  swapLR: boolean
  /** Confirm before cutting a playing track with another pad */
  confirmPadSwitch: boolean
  /** Default count-in bars for new/unspecified slots */
  defaultCountInBars: number
  /** Default channel mode when a slot does not override */
  defaultChannelMode: ChannelMode
  /** Default metronome volume 0..1 */
  defaultMetronomeVolume: number
  /** Default time signature */
  defaultTimeSignature: TimeSignature
  /**
   * Default for stereo-file slots: keep built-in metronome after count-in.
   * (mono+metronome mode always continues regardless.)
   */
  defaultMetronomeDuringSong: boolean
}

export const DEFAULT_GLOBAL: GlobalSettings = {
  masterVolume: 1,
  swapLR: false,
  confirmPadSwitch: true,
  defaultCountInBars: 1,
  defaultChannelMode: 'stereoFile',
  defaultMetronomeVolume: 0.7,
  defaultTimeSignature: { ...DEFAULT_TIME_SIGNATURE },
  defaultMetronomeDuringSong: false,
}

export function createEmptySong(
  padIndex: number,
  partial?: Partial<SongSettings>,
): SongSettings {
  return {
    id: crypto.randomUUID(),
    name: '',
    padIndex,
    ...partial,
  }
}

export function resolveTimeSignature(
  song: SongSettings,
  global: GlobalSettings,
): TimeSignature {
  return song.timeSignature ?? global.defaultTimeSignature ?? DEFAULT_TIME_SIGNATURE
}

export function resolveChannelMode(
  song: SongSettings,
  global: GlobalSettings,
): ChannelMode {
  return song.channelMode ?? global.defaultChannelMode ?? 'stereoFile'
}

export function resolveCountInBars(song: SongSettings, global: GlobalSettings): number {
  const n = song.countInBars ?? global.defaultCountInBars ?? 0
  return Math.max(0, Math.min(16, Math.floor(n)))
}

export function resolveMetronomeVolume(
  song: SongSettings,
  global: GlobalSettings,
): number {
  const v = song.metronomeVolume ?? global.defaultMetronomeVolume ?? 0.7
  return Math.max(0, Math.min(1, v))
}

/**
 * Whether the built-in metronome continues after count-in.
 * Always true for monoTrackMetronome; otherwise song → global → false.
 */
export function resolveMetronomeDuringSong(
  song: SongSettings,
  global: GlobalSettings,
  channelMode?: ChannelMode,
): boolean {
  const mode = channelMode ?? resolveChannelMode(song, global)
  if (mode === 'monoTrackMetronome') return true
  if (typeof song.metronomeDuringSong === 'boolean') return song.metronomeDuringSong
  return Boolean(global.defaultMetronomeDuringSong)
}

export function formatTimeSignature(ts: TimeSignature): string {
  return `${ts.numerator}/${ts.denominator}`
}

/** Resolve first-beat position, migrating legacy beatOffsetMs when needed. */
export function resolveFirstBeatMs(song: SongSettings): number {
  if (typeof song.firstBeatMs === 'number' && Number.isFinite(song.firstBeatMs)) {
    return Math.max(0, song.firstBeatMs)
  }
  if (typeof song.beatOffsetMs === 'number' && Number.isFinite(song.beatOffsetMs)) {
    return Math.max(0, song.beatOffsetMs)
  }
  return 0
}
