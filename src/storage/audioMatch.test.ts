// Copyright (c) 2026 khmarenko-tech. All rights reserved. See LICENSE.
import { describe, expect, it } from 'vitest'
import { matchSongsToFiles, songsNeedingAudio } from './audioMatch'

describe('matchSongsToFiles', () => {
  it('matches exact filename case-insensitively', () => {
    const matches = matchSongsToFiles(
      [
        { id: '1', audioFileName: 'Track A.WAV', audioByteSize: 100 },
        { id: '2', audioFileName: 'other.mp3', audioByteSize: 50 },
      ],
      [
        { name: 'track a.wav', size: 100, uri: 'u1' },
        { name: 'OTHER.MP3', size: 50, uri: 'u2' },
      ],
    )
    expect(matches).toEqual([
      { songId: '1', file: { name: 'track a.wav', size: 100, uri: 'u1' }, how: 'name' },
      { songId: '2', file: { name: 'OTHER.MP3', size: 50, uri: 'u2' }, how: 'name' },
    ])
  })

  it('falls back to stem and prefers size', () => {
    const matches = matchSongsToFiles(
      [{ id: '1', audioFileName: 'song.wav', audioByteSize: 200 }],
      [
        { name: 'song.mp3', size: 99, uri: 'wrong' },
        { name: 'song.flac', size: 200, uri: 'right' },
      ],
    )
    expect(matches).toHaveLength(1)
    expect(matches[0]!.file.uri).toBe('right')
    expect(matches[0]!.how).toBe('stem+size')
  })

  it('does not reuse the same file twice', () => {
    const matches = matchSongsToFiles(
      [
        { id: '1', audioFileName: 'dup.wav' },
        { id: '2', audioFileName: 'dup.wav' },
      ],
      [{ name: 'dup.wav', size: 1, uri: 'only' }],
    )
    expect(matches).toHaveLength(1)
    expect(matches[0]!.songId).toBe('1')
  })
})

describe('songsNeedingAudio', () => {
  it('detects missing and flagged songs', () => {
    const needing = songsNeedingAudio([
      { id: 'a', name: 'A', padIndex: 0, audioFileName: 'a.wav', audioMissing: true },
      { id: 'b', name: 'B', padIndex: 1, audioFileName: 'b.wav' },
      { id: 'c', name: 'C', padIndex: 2, audioBlobId: 'x', audioFileName: 'c.wav' },
      { id: 'd', name: 'D', padIndex: 3 },
    ])
    expect(needing.map((s) => s.id)).toEqual(['a', 'b'])
  })
})
