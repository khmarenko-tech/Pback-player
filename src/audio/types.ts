// Copyright (c) 2026 khmarenko-tech. All rights reserved. See LICENSE.
export type SongSettings = {
  id: string
  name: string
  /** Optional label only — not used for playback */
  bpm?: number
  audioFileName?: string
  /** Original file size in bytes (for backup relink matching). */
  audioByteSize?: number
  /** Key into IndexedDB blob store */
  audioBlobId?: string
  /**
   * True after a metadata-only (v3) import until the user relinks or re-picks the file.
   * Cleared when audio is saved again.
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
}

export const DEFAULT_GLOBAL: GlobalSettings = {
  masterVolume: 1,
  swapLR: false,
  confirmPadSwitch: true,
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
