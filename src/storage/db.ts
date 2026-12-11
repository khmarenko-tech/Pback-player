// Copyright (c) 2026 khmarenko-tech. All rights reserved. See LICENSE.
import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import {
  DEFAULT_GLOBAL,
  type GlobalSettings,
  type Setlist,
  type SongSettings,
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

export async function loadAllSongs(): Promise<SongSettings[]> {
  const db = await getDb()
  return db.getAll('songs')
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

export async function loadSetlists(): Promise<Setlist[]> {
  const db = await getDb()
  return db.getAll('setlists')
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

export async function getGlobalSettings(): Promise<GlobalSettings> {
  const db = await getDb()
  const stored = (await db.get('meta', 'global')) as Partial<GlobalSettings> | undefined
  // Migrate away from old click/track volume fields if present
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
