// Copyright (c) 2026 khmarenko-tech. All rights reserved. See LICENSE.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  backupFileName,
  exportBundle,
  importBundle,
  MAX_LEGACY_AUDIO_BACKUP_BYTES,
} from './exportImport'

const savedSongs: unknown[] = []
const savedAudio: unknown[] = []

vi.mock('./db', () => {
  const songs = [
    {
      id: 's1',
      name: 'One',
      bpm: 120,
      audioFileName: 'a.wav',
      audioByteSize: 130_000_000,
      audioBlobId: 'a1',
      padIndex: 0,
      durationSec: 1,
    },
    {
      id: 's2',
      name: 'Two',
      bpm: null,
      audioFileName: 'b.wav',
      audioByteSize: 90_000_000,
      audioBlobId: 'a2',
      padIndex: 1,
    },
  ]
  const setlists = [
    { id: 'set1', name: 'Основной', songIds: ['s1', 's2'], padCount: 12 },
  ]
  return {
    getGlobalSettings: async () => ({
      masterVolume: 0.8,
      swapLR: false,
      confirmPadSwitch: true,
      defaultCountInBars: 1,
      defaultChannelMode: 'stereoFile',
      defaultMetronomeVolume: 0.7,
      defaultTimeSignature: { numerator: 4, denominator: 4 },
      defaultMetronomeDuringSong: false,
    }),
    loadSetlists: async () => setlists,
    loadAllSongs: async () => songs,
    saveGlobalSettings: async () => undefined,
    saveAudioBlob: async (id: string, blob: Blob, fileName: string, mimeType: string) => {
      savedAudio.push({ id, size: blob.size, fileName, mimeType })
    },
    saveSong: async (song: unknown) => {
      savedSongs.push(song)
    },
    saveSetlist: async () => undefined,
    setActiveSetlistId: async () => undefined,
  }
})

vi.mock('@capacitor/core', async () => {
  const actual = await vi.importActual<typeof import('@capacitor/core')>('@capacitor/core')
  return {
    ...actual,
    Capacitor: {
      ...actual.Capacitor,
      isNativePlatform: () => false,
      getPlatform: () => 'web',
    },
  }
})

describe('backupFileName', () => {
  it('uses ISO date prefix', () => {
    expect(backupFileName(new Date('2026-12-11T12:00:00Z'))).toBe(
      'playback-player-backup-2026-12-11.json',
    )
  })
})

describe('exportBundle v6 / importBundle', () => {
  beforeEach(() => {
    savedSongs.length = 0
    savedAudio.length = 0
  })

  it('exports tiny v6 JSON without embedded audio', async () => {
    const blob = await exportBundle('set1')
    expect(blob.size).toBeLessThan(8_000)
    const json = JSON.parse(await blob.text()) as {
      version: number
      audio?: unknown
      global: { defaultCountInBars?: number; defaultChannelMode?: string }
      songs: Array<{ audioFileName?: string; audioBlobId?: string; audioMissing?: boolean }>
    }
    expect(json.version).toBe(6)
    expect(json.audio).toBeUndefined()
    expect(json.global.defaultCountInBars).toBe(1)
    expect(json.global.defaultChannelMode).toBe('stereoFile')
    expect(json.songs).toHaveLength(2)
    expect(json.songs[0]!.audioFileName).toBe('a.wav')
    expect(json.songs[0]!.audioBlobId).toBeUndefined()
    expect(json.songs[0]!.audioMissing).toBe(true)
  })

  it('imports v6 and marks songs as needing relink', async () => {
    const blob = await exportBundle('set1')
    const result = await importBundle(blob)
    expect(result.version).toBe(6)
    expect(result.needsRelink).toBe(true)
    expect(result.missingAudioCount).toBe(2)
    expect(savedAudio).toHaveLength(0)
    expect(savedSongs).toHaveLength(2)
    expect((savedSongs[0] as { audioMissing?: boolean }).audioMissing).toBe(true)
  })

  it('migrates v4 beatOffsetMs to firstBeatMs', async () => {
    const v4 = {
      version: 4,
      exportedAt: new Date().toISOString(),
      global: {
        masterVolume: 1,
        swapLR: false,
        confirmPadSwitch: true,
        defaultCountInBars: 1,
        defaultChannelMode: 'stereoFile',
        defaultMetronomeVolume: 0.7,
        defaultTimeSignature: { numerator: 4, denominator: 4 },
      },
      setlists: [{ id: 'set1', name: 'Основной', songIds: ['s1'], padCount: 12 }],
      songs: [
        {
          id: 's1',
          name: 'One',
          padIndex: 0,
          bpm: 120,
          beatOffsetMs: 1300,
          audioFileName: 'a.wav',
          audioByteSize: 1000,
        },
      ],
      activeSetlistId: 'set1',
    }
    const result = await importBundle(
      new Blob([JSON.stringify(v4)], { type: 'application/json' }),
    )
    expect(result.version).toBe(4)
    expect((savedSongs[0] as { firstBeatMs?: number }).firstBeatMs).toBe(1300)
  })

  it('still imports v3 metadata backups', async () => {
    const v3 = {
      version: 3,
      exportedAt: new Date().toISOString(),
      global: { masterVolume: 1, swapLR: false, confirmPadSwitch: true },
      setlists: [{ id: 'set1', name: 'Основной', songIds: ['s1'], padCount: 12 }],
      songs: [
        {
          id: 's1',
          name: 'One',
          padIndex: 0,
          audioFileName: 'a.wav',
          audioByteSize: 1000,
        },
      ],
      activeSetlistId: 'set1',
    }
    const result = await importBundle(
      new Blob([JSON.stringify(v3)], { type: 'application/json' }),
    )
    expect(result.version).toBe(3)
    expect(result.needsRelink).toBe(true)
    expect(savedSongs).toHaveLength(1)
  })

  it('imports small legacy v2 with embedded audio', async () => {
    const legacy = {
      version: 2,
      exportedAt: new Date().toISOString(),
      global: { masterVolume: 1, swapLR: false, confirmPadSwitch: true },
      setlists: [{ id: 'set1', name: 'Основной', songIds: ['s1'], padCount: 12 }],
      songs: [
        {
          id: 's1',
          name: 'One',
          padIndex: 0,
          audioFileName: 'a.mp3',
          audioBlobId: 'a1',
        },
      ],
      activeSetlistId: 'set1',
      audio: {
        a1: { fileName: 'a.mp3', mimeType: 'audio/mpeg', base64: btoa('abc') },
      },
    }
    const result = await importBundle(
      new Blob([JSON.stringify(legacy)], { type: 'application/json' }),
    )
    expect(result.version).toBe(2)
    expect(result.needsRelink).toBe(false)
    expect(savedAudio).toHaveLength(1)
  })

  it('rejects huge legacy v1/v2 before reading body', async () => {
    const head = '{"version":2,"audio":{'
    const huge = new Blob([head, 'x'.repeat(MAX_LEGACY_AUDIO_BACKUP_BYTES + 10)], {
      type: 'application/json',
    })
    await expect(importBundle(huge)).rejects.toThrow(/встроенным аудио/)
  })

  it('rejects unknown version', async () => {
    const bad = new Blob(
      [JSON.stringify({ version: 99, audio: {}, songs: [], setlists: [] })],
      { type: 'application/json' },
    )
    await expect(importBundle(bad)).rejects.toThrow(/версия/)
  })
})
