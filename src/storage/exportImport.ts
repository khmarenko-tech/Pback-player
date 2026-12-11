// Copyright (c) 2026 khmarenko-tech. All rights reserved. See LICENSE.
import { Capacitor, registerPlugin } from '@capacitor/core'
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem'
import { Share } from '@capacitor/share'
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

export type BackupProgress = {
  phase: 'export' | 'import'
  current: number
  total: number
  label: string
}

type DownloadsSaverPlugin = {
  saveFile: (options: {
    sourcePath: string
    fileName: string
    mimeType?: string
  }) => Promise<{ uri: string; fileName: string }>
}

const DownloadsSaver = registerPlugin<DownloadsSaverPlugin>('DownloadsSaver')

const BACKUP_DIR = Directory.Cache
const APPEND_CHARS = 256 * 1024
/** Soft limit for in-memory JSON.parse of legacy whole-file imports. */
const MAX_IN_MEMORY_IMPORT_BYTES = 48 * 1024 * 1024

export function backupFileName(date = new Date()): string {
  return `playback-player-backup-${date.toISOString().slice(0, 10)}.json`
}

/** Encode blob to base64 and yield chunks so callers never hold the full string if they stream. */
async function* blobToBase64Chunks(
  blob: Blob,
  chunkBytes = APPEND_CHARS,
): AsyncGenerator<string> {
  const buf = await blob.arrayBuffer()
  const bytes = new Uint8Array(buf)
  // btoa needs binary string slices whose length is multiple of 3 for clean concat,
  // except the final chunk.
  const rawChunk = Math.max(3, Math.floor(chunkBytes / 4) * 3)
  for (let i = 0; i < bytes.length; i += rawChunk) {
    const slice = bytes.subarray(i, Math.min(i + rawChunk, bytes.length))
    let binary = ''
    const step = 0x8000
    for (let j = 0; j < slice.length; j += step) {
      binary += String.fromCharCode(...slice.subarray(j, Math.min(j + step, slice.length)))
    }
    yield btoa(binary)
  }
}

function base64ToBlob(base64: string, mimeType: string): Blob {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return new Blob([bytes], { type: mimeType })
}

function jsonStringifySafe(value: unknown): string {
  return JSON.stringify(value)
}

async function collectAudioEntries(
  songs: SongSettings[],
  onProgress?: (p: BackupProgress) => void,
): Promise<Array<{ id: string; fileName: string; mimeType: string; blob: Blob }>> {
  const db = await getDb()
  const entries: Array<{ id: string; fileName: string; mimeType: string; blob: Blob }> = []
  const withAudio = songs.filter((s) => s.audioBlobId)
  let i = 0
  for (const song of withAudio) {
    i += 1
    const id = song.audioBlobId!
    onProgress?.({
      phase: 'export',
      current: i,
      total: Math.max(withAudio.length, 1),
      label: `Экспорт… ${i}/${withAudio.length || 1}`,
    })
    const row = await db.get('audio', id)
    if (!row) continue
    entries.push({ id, fileName: row.fileName, mimeType: row.mimeType, blob: row.blob })
  }
  return entries
}

/** Build a v2 JSON backup as Blob parts (web) — one song base64 at a time. */
export async function exportBundle(
  activeSetlistId: string | null,
  onProgress?: (p: BackupProgress) => void,
): Promise<Blob> {
  const global = await getGlobalSettings()
  const setlists = await loadSetlists()
  const songs = await loadAllSongs()
  const entries = await collectAudioEntries(songs, onProgress)

  const parts: BlobPart[] = []
  parts.push(
    `{"version":2,"exportedAt":${jsonStringifySafe(new Date().toISOString())},` +
      `"global":${jsonStringifySafe(global)},` +
      `"setlists":${jsonStringifySafe(setlists)},` +
      `"songs":${jsonStringifySafe(songs)},` +
      `"activeSetlistId":${jsonStringifySafe(activeSetlistId)},` +
      `"audio":{`,
  )

  for (let i = 0; i < entries.length; i++) {
    const e = entries[i]
    onProgress?.({
      phase: 'export',
      current: i + 1,
      total: Math.max(entries.length, 1),
      label: `Экспорт… ${i + 1}/${entries.length || 1}`,
    })
    if (i > 0) parts.push(',')
    parts.push(
      `${jsonStringifySafe(e.id)}:{"fileName":${jsonStringifySafe(e.fileName)},` +
        `"mimeType":${jsonStringifySafe(e.mimeType)},"base64":"`,
    )
    for await (const chunk of blobToBase64Chunks(e.blob)) {
      parts.push(chunk)
    }
    parts.push('"}')
  }

  parts.push('}}')
  return new Blob(parts, { type: 'application/json' })
}

async function writeUtf8(path: string, data: string, append: boolean): Promise<void> {
  if (append) {
    await Filesystem.appendFile({
      path,
      directory: BACKUP_DIR,
      data,
      encoding: Encoding.UTF8,
    })
  } else {
    await Filesystem.writeFile({
      path,
      directory: BACKUP_DIR,
      data,
      encoding: Encoding.UTF8,
    })
  }
}

async function appendUtf8InPieces(path: string, data: string): Promise<void> {
  for (let i = 0; i < data.length; i += APPEND_CHARS) {
    await writeUtf8(path, data.slice(i, i + APPEND_CHARS), true)
  }
}

/** Native: write backup to Cache in chunks, return file URI for Share / Downloads. */
export async function writeBackupFileNative(
  activeSetlistId: string | null,
  onProgress?: (p: BackupProgress) => void,
): Promise<{ fileName: string; path: string; uri: string }> {
  const fileName = backupFileName()
  const path = `backups/${fileName}`

  try {
    await Filesystem.mkdir({ path: 'backups', directory: BACKUP_DIR, recursive: true })
  } catch {
    // already exists
  }

  const global = await getGlobalSettings()
  const setlists = await loadSetlists()
  const songs = await loadAllSongs()
  const entries = await collectAudioEntries(songs, onProgress)

  const header =
    `{"version":2,"exportedAt":${jsonStringifySafe(new Date().toISOString())},` +
    `"global":${jsonStringifySafe(global)},` +
    `"setlists":${jsonStringifySafe(setlists)},` +
    `"songs":${jsonStringifySafe(songs)},` +
    `"activeSetlistId":${jsonStringifySafe(activeSetlistId)},` +
    `"audio":{`

  await writeUtf8(path, header, false)

  for (let i = 0; i < entries.length; i++) {
    const e = entries[i]
    onProgress?.({
      phase: 'export',
      current: i + 1,
      total: Math.max(entries.length, 1),
      label: `Экспорт… ${i + 1}/${entries.length || 1}`,
    })
    let piece = i > 0 ? ',' : ''
    piece +=
      `${jsonStringifySafe(e.id)}:{"fileName":${jsonStringifySafe(e.fileName)},` +
      `"mimeType":${jsonStringifySafe(e.mimeType)},"base64":"`
    await appendUtf8InPieces(path, piece)
    for await (const chunk of blobToBase64Chunks(e.blob)) {
      await appendUtf8InPieces(path, chunk)
    }
    await appendUtf8InPieces(path, '"}')
  }

  await appendUtf8InPieces(path, '}}')

  const { uri } = await Filesystem.getUri({ path, directory: BACKUP_DIR })
  return { fileName, path, uri }
}

export async function shareBackupFile(uri: string, fileName: string): Promise<void> {
  try {
    await Share.share({
      title: 'Резервная копия Playback-player',
      text: fileName,
      dialogTitle: 'Резервная копия Playback-player',
      files: [uri],
    })
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    // User dismissed the sheet — file is already written to cache.
    if (/cancel|dismiss|abort|отмен/i.test(msg)) {
      return
    }
    throw e
  }
}

export async function saveBackupToDownloads(
  sourceUriOrPath: string,
  fileName: string,
): Promise<string> {
  const result = await DownloadsSaver.saveFile({
    sourcePath: sourceUriOrPath,
    fileName,
    mimeType: 'application/json',
  })
  return result.uri
}

/** Trigger browser download (PWA / desktop). */
export function downloadBlobInBrowser(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = fileName
  a.rel = 'noopener'
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}

export async function exportAndShare(
  activeSetlistId: string | null,
  onProgress?: (p: BackupProgress) => void,
): Promise<{ mode: 'share' | 'download'; fileName: string }> {
  const fileName = backupFileName()
  if (Capacitor.isNativePlatform()) {
    const written = await writeBackupFileNative(activeSetlistId, onProgress)
    await shareBackupFile(written.uri, written.fileName)
    return { mode: 'share', fileName: written.fileName }
  }
  const blob = await exportBundle(activeSetlistId, onProgress)
  downloadBlobInBrowser(blob, fileName)
  return { mode: 'download', fileName }
}

export async function exportAndSaveToDownloads(
  activeSetlistId: string | null,
  onProgress?: (p: BackupProgress) => void,
): Promise<{ fileName: string; uri: string }> {
  if (!Capacitor.isNativePlatform()) {
    const fileName = backupFileName()
    const blob = await exportBundle(activeSetlistId, onProgress)
    downloadBlobInBrowser(blob, fileName)
    return { fileName, uri: fileName }
  }
  const written = await writeBackupFileNative(activeSetlistId, onProgress)
  const uri = await saveBackupToDownloads(written.uri, written.fileName)
  return { fileName: written.fileName, uri }
}

function normalizeGlobal(global: ExportBundle['global'] | undefined): GlobalSettings {
  return {
    masterVolume: typeof global?.masterVolume === 'number' ? global.masterVolume : 1,
    swapLR: Boolean(global?.swapLR),
    confirmPadSwitch:
      global?.confirmPadSwitch === undefined ? true : Boolean(global.confirmPadSwitch),
  }
}

async function applyBundle(
  bundle: ExportBundle,
  onProgress?: (p: BackupProgress) => void,
): Promise<void> {
  if (bundle.version !== 1 && bundle.version !== 2) {
    throw new Error('Неизвестная версия файла')
  }

  await saveGlobalSettings(normalizeGlobal(bundle.global))

  const audioEntries = Object.entries(bundle.audio ?? {})
  const total = Math.max(audioEntries.length + (bundle.songs?.length ?? 0), 1)
  let step = 0

  for (const [id, a] of audioEntries) {
    step += 1
    onProgress?.({
      phase: 'import',
      current: step,
      total,
      label: `Импорт… ${step}/${total}`,
    })
    await saveAudioBlob(id, base64ToBlob(a.base64, a.mimeType), a.fileName, a.mimeType)
  }

  for (const song of bundle.songs ?? []) {
    step += 1
    onProgress?.({
      phase: 'import',
      current: step,
      total,
      label: `Импорт… ${step}/${total}`,
    })
    await saveSong({
      id: song.id,
      name: song.name,
      bpm: song.bpm,
      audioFileName: song.audioFileName,
      audioBlobId: song.audioBlobId,
      durationSec: typeof song.durationSec === 'number' ? song.durationSec : undefined,
      padIndex: song.padIndex,
    })
  }
  for (const setlist of bundle.setlists ?? []) {
    await saveSetlist(setlist)
  }
  if (bundle.activeSetlistId) {
    await setActiveSetlistId(bundle.activeSetlistId)
  }
}

/**
 * Import a v1/v2 JSON backup. Large files: prefer streaming read via File.stream()
 * into a growing string only up to MAX_IN_MEMORY_IMPORT_BYTES; otherwise error with
 * a clear Russian message (chunked export still produces standard JSON).
 */
export async function importBundle(
  file: File | Blob,
  onProgress?: (p: BackupProgress) => void,
): Promise<void> {
  onProgress?.({ phase: 'import', current: 0, total: 1, label: 'Импорт… чтение файла' })

  const size = 'size' in file ? file.size : undefined
  if (typeof size === 'number' && size > MAX_IN_MEMORY_IMPORT_BYTES) {
    throw new Error(
      `Файл слишком большой для импорта (${Math.round(size / (1024 * 1024))} МБ). ` +
        `Максимум ~${Math.round(MAX_IN_MEMORY_IMPORT_BYTES / (1024 * 1024))} МБ за раз.`,
    )
  }

  let text: string
  if (typeof (file as Blob).stream === 'function') {
    const reader = (file as Blob).stream().getReader()
    const chunks: Uint8Array[] = []
    let total = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value) continue
      total += value.byteLength
      if (total > MAX_IN_MEMORY_IMPORT_BYTES) {
        throw new Error(
          `Файл слишком большой для импорта (больше ${Math.round(MAX_IN_MEMORY_IMPORT_BYTES / (1024 * 1024))} МБ).`,
        )
      }
      chunks.push(value)
    }
    const merged = new Uint8Array(total)
    let offset = 0
    for (const c of chunks) {
      merged.set(c, offset)
      offset += c.byteLength
    }
    text = new TextDecoder('utf-8').decode(merged)
  } else {
    text = await file.text()
  }

  let bundle: ExportBundle
  try {
    bundle = JSON.parse(text) as ExportBundle
  } catch {
    throw new Error('Файл повреждён или это не резервная копия Playback-player')
  }

  // Drop raw text ASAP
  text = ''
  await applyBundle(bundle, onProgress)
}
