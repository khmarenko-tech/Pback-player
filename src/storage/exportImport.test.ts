// Copyright (c) 2026 khmarenko-tech. All rights reserved. See LICENSE.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { backupFileName, exportBundle, importBundle } from './exportImport'

vi.mock('./db', () => {
  const songs = [
    {
      id: 's1',
      name: 'One',
      bpm: 120,
      audioFileName: 'a.mp3',
      audioBlobId: 'a1',
      padIndex: 0,
      durationSec: 1,
    },
    {
      id: 's2',
      name: 'Two',
      bpm: null,
      audioFileName: 'b.mp3',
      audioBlobId: 'a2',
      padIndex: 1,
    },
  ]
  const setlists = [
    { id: 'set1', name: 'Основной', songIds: ['s1', 's2'], padCount: 12 },
  ]
  const audio = new Map<string, { fileName: string; mimeType: string; blob: Blob }>([
    ['a1', { fileName: 'a.mp3', mimeType: 'audio/mpeg', blob: new Blob([Uint8Array.of(1, 2, 3)]) }],
    ['a2', { fileName: 'b.mp3', mimeType: 'audio/mpeg', blob: new Blob([Uint8Array.of(4, 5)]) }],
  ])
  const savedSongs: unknown[] = []
  const savedAudio: unknown[] = []
  return {
    getGlobalSettings: async () => ({
      masterVolume: 0.8,
      swapLR: false,
      confirmPadSwitch: true,
    }),
    loadSetlists: async () => setlists,
    loadAllSongs: async () => songs,
    getDb: async () => ({
      get: async (_store: string, id: string) => {
        const row = audio.get(id)
        if (!row) return undefined
        return { id, ...row }
      },
    }),
    saveGlobalSettings: async () => undefined,
    saveAudioBlob: async (id: string, blob: Blob, fileName: string, mimeType: string) => {
      savedAudio.push({ id, size: blob.size, fileName, mimeType })
    },
    saveSong: async (song: unknown) => {
      savedSongs.push(song)
    },
    saveSetlist: async () => undefined,
    setActiveSetlistId: async () => undefined,
    __savedSongs: savedSongs,
    __savedAudio: savedAudio,
  }
})

describe('backupFileName', () => {
  it('uses ISO date prefix', () => {
    expect(backupFileName(new Date('2026-12-11T12:00:00Z'))).toBe(
      'playback-player-backup-2026-12-11.json',
    )
  })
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

describe('exportBundle / importBundle', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('writes valid v2 JSON with two songs and round-trips import', async () => {
    const labels: string[] = []
    const blob = await exportBundle('set1', (p) => labels.push(p.label))
    expect(labels.some((l) => l.includes('Экспорт'))).toBe(true)
    const text = await blob.text()
    const json = JSON.parse(text) as {
      version: number
      audio: Record<string, { base64: string }>
      songs: unknown[]
    }
    expect(json.version).toBe(2)
    expect(Object.keys(json.audio)).toEqual(['a1', 'a2'])
    expect(json.songs).toHaveLength(2)

    await importBundle(new Blob([text], { type: 'application/json' }), (p) =>
      labels.push(p.label),
    )
    expect(labels.some((l) => l.includes('Импорт'))).toBe(true)
  })

  it('rejects unknown version', async () => {
    const bad = new Blob([JSON.stringify({ version: 99, audio: {}, songs: [], setlists: [] })], {
      type: 'application/json',
    })
    await expect(importBundle(bad)).rejects.toThrow(/версия/)
  })

  it('web exportAndShare triggers download without throwing', async () => {
    const { exportAndShare } = await import('./exportImport')
    const clicked: string[] = []
    const orig = document.createElement.bind(document)
    vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
      const el = orig(tag)
      if (tag === 'a') {
        el.click = () => {
          clicked.push(el.getAttribute('download') ?? '')
        }
      }
      return el
    }) as typeof document.createElement)

    const result = await exportAndShare('set1')
    expect(result.mode).toBe('download')
    expect(result.fileName).toMatch(/^playback-player-backup-\d{4}-\d{2}-\d{2}\.json$/)
    expect(clicked[0]).toBe(result.fileName)
  })
})
