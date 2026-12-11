// Copyright (c) 2026 khmarenko-tech. All rights reserved. See LICENSE.
import type { GlobalSettings, Setlist, SongSettings } from '../audio/types'
import {
  getDb,
  getGlobalSettings,
  loadAllSongs,
  loadSetlists,
  saveAudioBlob,
  saveGlobalSettings,
  saveSetlist,
  saveSong,
  setActiveSetlistId,
} from './db'

export type ExportBundle = {
  version: number
  exportedAt: string
  global: GlobalSettings
  setlists: Setlist[]
  songs: SongSettings[]
  activeSetlistId: string | null
  audio: Record<string, { fileName: string; mimeType: string; base64: string }>
}

async function blobToBase64(blob: Blob): Promise<string> {
  const buf = await blob.arrayBuffer()
  const bytes = new Uint8Array(buf)
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}

function base64ToBlob(base64: string, mimeType: string): Blob {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return new Blob([bytes], { type: mimeType })
}

export async function exportBundle(
  activeSetlistId: string | null,
): Promise<Blob> {
  // Does not export IndexedDB meta secrets (none are stored as of 1.2.0).
  const global = await getGlobalSettings()
  const setlists = await loadSetlists()
  const songs = await loadAllSongs()
  const db = await getDb()
  const audio: ExportBundle['audio'] = {}

  for (const song of songs) {
    if (!song.audioBlobId) continue
    const row = await db.get('audio', song.audioBlobId)
    if (!row) continue
    audio[song.audioBlobId] = {
      fileName: row.fileName,
      mimeType: row.mimeType,
      base64: await blobToBase64(row.blob),
    }
  }

  const bundle: ExportBundle = {
    version: 2,
    exportedAt: new Date().toISOString(),
    global,
    setlists,
    songs,
    activeSetlistId,
    audio,
  }

  return new Blob([JSON.stringify(bundle)], { type: 'application/json' })
}

export async function importBundle(file: File | Blob): Promise<void> {
  const text = await file.text()
  const bundle = JSON.parse(text) as ExportBundle
  if (bundle.version !== 1 && bundle.version !== 2) {
    throw new Error('Неизвестная версия файла')
  }

  await saveGlobalSettings({
    masterVolume:
      typeof bundle.global?.masterVolume === 'number'
        ? bundle.global.masterVolume
        : 1,
    swapLR: Boolean(bundle.global?.swapLR),
    confirmPadSwitch:
      bundle.global?.confirmPadSwitch === undefined
        ? true
        : Boolean(bundle.global.confirmPadSwitch),
  })

  for (const [id, a] of Object.entries(bundle.audio ?? {})) {
    await saveAudioBlob(id, base64ToBlob(a.base64, a.mimeType), a.fileName, a.mimeType)
  }

  for (const song of bundle.songs) {
    await saveSong({
      id: song.id,
      name: song.name,
      bpm: song.bpm,
      audioFileName: song.audioFileName,
      audioBlobId: song.audioBlobId,
      durationSec:
        typeof song.durationSec === 'number' ? song.durationSec : undefined,
      padIndex: song.padIndex,
    })
  }
  for (const setlist of bundle.setlists) {
    await saveSetlist(setlist)
  }
  if (bundle.activeSetlistId) {
    await setActiveSetlistId(bundle.activeSetlistId)
  }
}
