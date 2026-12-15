// Copyright (c) 2026 khmarenko-tech. All rights reserved. See LICENSE.
import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import {
  DEFAULT_GLOBAL,
  DEFAULT_TIME_SIGNATURE,
  type ChannelMode,
  type GlobalSettings,
  type Setlist,
  type SongSettings,
  type TimeSignature,
} from '../audio/types'

interface PlaybackPlayerDB extends DBSchema {
  songs: {
    key: string
    value: SongSettings
  }
  setlists: {
    key: string
    value: Setlist
  }
  audio: {
    key: string
    value: {
      id: string
      mimeType: string
      fileName: string
      blob: Blob
    }
  }
  meta: {
    key: string
    value: unknown
  }
}

const DB_NAME = 'playback-player'
const DB_VERSION = 2

let dbPromise: Promise<IDBPDatabase<PlaybackPlayerDB>> | null = null

export function getDb(): Promise<IDBPDatabase<PlaybackPlayerDB>> {
  if (!dbPromise) {
    dbPromise = openDB<PlaybackPlayerDB>(DB_NAME, DB_VERSION, {
      upgrade(db, oldVersion) {
        if (!db.objectStoreNames.contains('songs')) {
          db.createObjectStore('songs', { keyPath: 'id' })
        } else if (oldVersion < 2) {
          // Drop legacy pad index if present — no migration needed for keys
        }
        if (!db.objectStoreNames.contains('setlists')) {
          db.createObjectStore('setlists', { keyPath: 'id' })
        }
        if (!db.objectStoreNames.contains('audio')) {
          db.createObjectStore('audio', { keyPath: 'id' })
        }
        if (!db.objectStoreNames.contains('meta')) {
          db.createObjectStore('meta')
        }
      },
    })
  }
  return dbPromise
}

export function loadAllSongs(): Promise<SongSettings[]> {
  return getDb().then((db) => db.getAll('songs'))
}

export async function saveSong(song: SongSettings): Promise<void> {
  const db = await getDb()
  await db.put('songs', song)
}

export async function deleteSong(id: string): Promise<void> {
  const db = await getDb()
  const song = await db.get('songs', id)
  await db.delete('songs', id)
  if (song?.audioBlobId) {
    await db.delete('audio', song.audioBlobId)
  }
}

export function loadSetlists(): Promise<Setlist[]> {
  return getDb().then((db) => db.getAll('setlists'))
}

export async function saveSetlist(setlist: Setlist): Promise<void> {
  const db = await getDb()
  await db.put('setlists', setlist)
}

export async function deleteSetlist(id: string): Promise<void> {
  const db = await getDb()
  await db.delete('setlists', id)
}

export async function saveAudioBlob(
  id: string,
  blob: Blob,
  fileName: string,
  mimeType: string,
): Promise<void> {
  const db = await getDb()
  await db.put('audio', { id, blob, fileName, mimeType })
}

export async function loadAudioBlob(id: string): Promise<Blob | undefined> {
  const db = await getDb()
  const row = await db.get('audio', id)
  return row?.blob
}

/** Drop a blob row (e.g. after replacing a track with a new audioBlobId). */
export async function deleteAudioBlob(id: string): Promise<void> {
  const db = await getDb()
  await db.delete('audio', id)
}

function normalizeTimeSignature(raw: unknown): TimeSignature {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_TIME_SIGNATURE }
  const o = raw as { numerator?: unknown; denominator?: unknown }
  const numerator = typeof o.numerator === 'number' && o.numerator > 0 ? o.numerator : 4
  const denominator =
    typeof o.denominator === 'number' && o.denominator > 0 ? o.denominator : 4
  return { numerator, denominator }
}

function normalizeChannelMode(raw: unknown): ChannelMode {
  return raw === 'monoTrackMetronome' ? 'monoTrackMetronome' : 'stereoFile'
}

export async function getGlobalSettings(): Promise<GlobalSettings> {
  const db = await getDb()
  const stored = (await db.get('meta', 'global')) as Partial<GlobalSettings> | undefined
  return {
    ...DEFAULT_GLOBAL,
    masterVolume:
      typeof stored?.masterVolume === 'number'
        ? stored.masterVolume
        : DEFAULT_GLOBAL.masterVolume,
    swapLR: Boolean(stored?.swapLR),
    confirmPadSwitch:
      stored?.confirmPadSwitch === undefined
        ? DEFAULT_GLOBAL.confirmPadSwitch
        : Boolean(stored.confirmPadSwitch),
    defaultCountInBars:
      typeof stored?.defaultCountInBars === 'number'
        ? Math.max(0, Math.min(16, Math.floor(stored.defaultCountInBars)))
        : DEFAULT_GLOBAL.defaultCountInBars,
    defaultChannelMode: normalizeChannelMode(stored?.defaultChannelMode),
    defaultMetronomeVolume:
      typeof stored?.defaultMetronomeVolume === 'number'
        ? Math.max(0, Math.min(1, stored.defaultMetronomeVolume))
        : DEFAULT_GLOBAL.defaultMetronomeVolume,
    defaultTimeSignature: normalizeTimeSignature(stored?.defaultTimeSignature),
    defaultMetronomeDuringSong:
      stored?.defaultMetronomeDuringSong === undefined
        ? DEFAULT_GLOBAL.defaultMetronomeDuringSong
        : Boolean(stored.defaultMetronomeDuringSong),
  }
}

export async function saveGlobalSettings(settings: GlobalSettings): Promise<void> {
  const db = await getDb()
  await db.put('meta', settings, 'global')
}

export async function getActiveSetlistId(): Promise<string | null> {
  const db = await getDb()
  return ((await db.get('meta', 'activeSetlistId')) as string | undefined) ?? null
}

export async function setActiveSetlistId(id: string): Promise<void> {
  const db = await getDb()
  await db.put('meta', id, 'activeSetlistId')
}

export async function ensureDefaultData(): Promise<{
  setlists: Setlist[]
  songs: SongSettings[]
  activeSetlistId: string
  global: GlobalSettings
}> {
  let setlists = await loadSetlists()
  const songs = await loadAllSongs()
  let activeId = await getActiveSetlistId()
  const global = await getGlobalSettings()

  if (setlists.length === 0) {
    const setlist: Setlist = {
      id: crypto.randomUUID(),
      name: 'Основной сет',
      songIds: [],
      padCount: 12,
    }
    await saveSetlist(setlist)
    setlists = [setlist]
    activeId = setlist.id
    await setActiveSetlistId(setlist.id)
  }

  if (!activeId || !setlists.some((s) => s.id === activeId)) {
    activeId = setlists[0]!.id
    await setActiveSetlistId(activeId)
  }

  return { setlists, songs, activeSetlistId: activeId, global }
}
