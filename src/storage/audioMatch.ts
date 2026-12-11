// Copyright (c) 2026 khmarenko-tech. All rights reserved. See LICENSE.
import type { SongSettings } from '../audio/types'

export type AudioCandidate = {
  name: string
  size: number
  mime?: string
  uri: string
}

export type SongAudioRef = Pick<SongSettings, 'id' | 'audioFileName' | 'audioByteSize'> & {
  name?: string
}

function normalizeName(name: string): string {
  return name.trim().toLowerCase()
}

function stripExt(name: string): string {
  const n = normalizeName(name)
  const dot = n.lastIndexOf('.')
  return dot > 0 ? n.slice(0, dot) : n
}

/**
 * Match songs that need audio to files from a folder listing.
 * 1) exact filename (case-insensitive)
 * 2) basename without extension + optional size match
 * Each candidate is used at most once.
 */
export function matchSongsToFiles(
  songs: SongAudioRef[],
  files: AudioCandidate[],
): { songId: string; file: AudioCandidate; how: 'name' | 'stem' | 'stem+size' }[] {
  const pool = [...files]
  const used = new Set<number>()
  const results: { songId: string; file: AudioCandidate; how: 'name' | 'stem' | 'stem+size' }[] =
    []

  const take = (
    songId: string,
    pred: (f: AudioCandidate, idx: number) => 'name' | 'stem' | 'stem+size' | null,
  ) => {
    for (let i = 0; i < pool.length; i++) {
      if (used.has(i)) continue
      const how = pred(pool[i]!, i)
      if (!how) continue
      used.add(i)
      results.push({ songId, file: pool[i]!, how })
      return true
    }
    return false
  }

  // Pass 1: exact name
  for (const song of songs) {
    const want = song.audioFileName
    if (!want) continue
    const target = normalizeName(want)
    take(song.id, (f) => (normalizeName(f.name) === target ? 'name' : null))
  }

  // Pass 2: stem (+ size when known)
  for (const song of songs) {
    if (results.some((r) => r.songId === song.id)) continue
    const want = song.audioFileName || song.name
    if (!want) continue
    const stem = stripExt(want)
    if (!stem) continue
    const size = song.audioByteSize

    if (typeof size === 'number' && size > 0) {
      const ok = take(song.id, (f) =>
        stripExt(f.name) === stem && f.size === size ? 'stem+size' : null,
      )
      if (ok) continue
    }
    take(song.id, (f) => (stripExt(f.name) === stem ? 'stem' : null))
  }

  return results
}

export function songsNeedingAudio(songs: SongSettings[]): SongSettings[] {
  return songs.filter((s) => {
    if (s.audioMissing) return true
    if (s.audioFileName && !s.audioBlobId) return true
    return false
  })
}
