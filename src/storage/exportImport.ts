// Copyright (c) 2026 khmarenko-tech. All rights reserved. See LICENSE.
import { Capacitor, registerPlugin } from '@capacitor/core'
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem'
import { Share } from '@capacitor/share'
import {
  DEFAULT_GLOBAL,
  type GlobalSettings,
  type Setlist,
  type SongSettings,
} from '../audio/types'
import {
  getGlobalSettings,
  loadAllSongs,
  loadSetlists,
  saveAudioBlob,
  saveGlobalSettings,
  saveSetlist,
  saveSong,
  setActiveSetlistId,
} from './db'

/** Legacy backups (v1/v2) may embed base64 audio. v3/v4 never do. */
export type ExportBundle = {
  version: number
  exportedAt: string
  global: GlobalSettings
  setlists: Setlist[]
  songs: SongSettings[]
  activeSetlistId: string | null
  /** Only present on legacy v1/v2 backups. */
  audio?: Record<string, { fileName: string; mimeType: string; base64: string }>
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

/**
 * Soft limit only for legacy v1/v2 backups that embed audio as base64.
 * This is what produced the «максимальный размер файла 48 МБ» toast in 1.6.2 —
 * it never applied to normal track picking (File → IndexedDB Blob).
 */
export const MAX_LEGACY_AUDIO_BACKUP_BYTES = 48 * 1024 * 1024

export function backupFileName(date = new Date()): string {
  return `playback-player-backup-${date.toISOString().slice(0, 10)}.json`
}

function jsonStringifySafe(value: unknown): string {
  return JSON.stringify(value)
}

function songMetaForExport(song: SongSettings): SongSettings {
  const firstBeatMs =
    typeof song.firstBeatMs === 'number'
      ? song.firstBeatMs
      : typeof song.beatOffsetMs === 'number'
        ? song.beatOffsetMs
        : undefined
  return {
    id: song.id,
    name: song.name,
    bpm: song.bpm,
    bpmSource: song.bpmSource,
    firstBeatMs,
    firstBeatSource: song.firstBeatSource,
    beatOffsetMs: firstBeatMs,
    countInBars: song.countInBars,
    timeSignature: song.timeSignature,
    channelMode: song.channelMode,
    metronomeVolume: song.metronomeVolume,
    metronomeDuringSong: song.metronomeDuringSong,
    padIndex: song.padIndex,
    durationSec: song.durationSec,
    audioFileName: song.audioFileName,
    audioByteSize: song.audioByteSize,
    audioBlobId: undefined,
    audioMissing: Boolean(song.audioFileName),
  }
}

/** Build a small v6 metadata-only backup (metronome-during-song + prior fields). */
export async function exportBundle(
  activeSetlistId: string | null,
  onProgress?: (p: BackupProgress) => void,
): Promise<Blob> {
  onProgress?.({ phase: 'export', current: 0, total: 1, label: 'Экспорт…' })
  const global = await getGlobalSettings()
  const setlists = await loadSetlists()
  const songs = await loadAllSongs()
  const bundle: ExportBundle = {
    version: 6,
    exportedAt: new Date().toISOString(),
    global,
    setlists,
    songs: songs.map(songMetaForExport),
    activeSetlistId,
  }
  onProgress?.({ phase: 'export', current: 1, total: 1, label: 'Экспорт… готово' })
  return new Blob([jsonStringifySafe(bundle)], { type: 'application/json' })
}

async function writeUtf8(path: string, data: string): Promise<void> {
  await Filesystem.writeFile({
    path,
    directory: BACKUP_DIR,
    data,
    encoding: Encoding.UTF8,
  })
}

/** Native: write tiny metadata JSON to Cache for Share / Downloads. */
export async function writeBackupFileNative(
  activeSetlistId: string | null,
  onProgress?: (p: BackupProgress) => void,
): Promise<{ fileName: string; path: string; uri: string }> {
  const fileName = backupFileName()
  const path = `backups/${fileName}`
  try {
    await Filesystem.mkdir({ path: 'backups', directory: BACKUP_DIR, recursive: true })
  } catch {
    /* exists */
  }
  const blob = await exportBundle(activeSetlistId, onProgress)
  const text = await blob.text()
  await writeUtf8(path, text)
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
    if (/cancel|dismiss|abort|отмен/i.test(msg)) return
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

function base64ToBlob(base64: string, mimeType: string): Blob {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return new Blob([bytes], { type: mimeType })
}

function normalizeGlobal(global: ExportBundle['global'] | undefined): GlobalSettings {
  return {
    ...DEFAULT_GLOBAL,
    masterVolume:
      typeof global?.masterVolume === 'number' ? global.masterVolume : DEFAULT_GLOBAL.masterVolume,
    swapLR: Boolean(global?.swapLR),
    confirmPadSwitch:
      global?.confirmPadSwitch === undefined
        ? DEFAULT_GLOBAL.confirmPadSwitch
        : Boolean(global.confirmPadSwitch),
    defaultCountInBars:
      typeof global?.defaultCountInBars === 'number'
        ? Math.max(0, Math.min(16, Math.floor(global.defaultCountInBars)))
        : DEFAULT_GLOBAL.defaultCountInBars,
    defaultChannelMode:
      global?.defaultChannelMode === 'monoTrackMetronome'
        ? 'monoTrackMetronome'
        : 'stereoFile',
    defaultMetronomeVolume:
      typeof global?.defaultMetronomeVolume === 'number'
        ? Math.max(0, Math.min(1, global.defaultMetronomeVolume))
        : DEFAULT_GLOBAL.defaultMetronomeVolume,
    defaultTimeSignature: global?.defaultTimeSignature ?? {
      ...DEFAULT_GLOBAL.defaultTimeSignature,
    },
    defaultMetronomeDuringSong:
      global?.defaultMetronomeDuringSong === undefined
        ? DEFAULT_GLOBAL.defaultMetronomeDuringSong
        : Boolean(global.defaultMetronomeDuringSong),
  }
}

export type ImportResult = {
  version: number
  needsRelink: boolean
  songCount: number
  missingAudioCount: number
}

async function applyBundle(
  bundle: ExportBundle,
  onProgress?: (p: BackupProgress) => void,
): Promise<ImportResult> {
  if (
    bundle.version !== 1 &&
    bundle.version !== 2 &&
    bundle.version !== 3 &&
    bundle.version !== 4 &&
    bundle.version !== 5 &&
    bundle.version !== 6
  ) {
    throw new Error('Неизвестная версия файла')
  }

  await saveGlobalSettings(normalizeGlobal(bundle.global))

  const legacyAudio = bundle.version < 3 ? bundle.audio ?? {} : {}
  const audioEntries = Object.entries(legacyAudio)
  const songs = bundle.songs ?? []
  const total = Math.max(audioEntries.length + songs.length, 1)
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

  let missingAudioCount = 0
  for (const song of songs) {
    step += 1
    onProgress?.({
      phase: 'import',
      current: step,
      total,
      label: `Импорт… ${step}/${total}`,
    })

    const hasLegacyBlob =
      Boolean(song.audioBlobId) && Boolean(legacyAudio[song.audioBlobId!])
    const audioFileName = song.audioFileName
    const needsFile = Boolean(audioFileName) && !hasLegacyBlob
    if (needsFile) missingAudioCount += 1

    const migratedFirst =
      typeof song.firstBeatMs === 'number'
        ? song.firstBeatMs
        : typeof song.beatOffsetMs === 'number'
          ? song.beatOffsetMs
          : undefined
    await saveSong({
      id: song.id,
      name: song.name,
      bpm: song.bpm,
      bpmSource: song.bpmSource === 'manual' || song.bpmSource === 'auto' ? song.bpmSource : undefined,
      firstBeatMs: migratedFirst,
      firstBeatSource:
        song.firstBeatSource === 'manual' || song.firstBeatSource === 'auto'
          ? song.firstBeatSource
          : migratedFirst != null
            ? 'auto'
            : undefined,
      beatOffsetMs: migratedFirst,
      countInBars: typeof song.countInBars === 'number' ? song.countInBars : undefined,
      timeSignature: song.timeSignature,
      channelMode:
        song.channelMode === 'monoTrackMetronome' || song.channelMode === 'stereoFile'
          ? song.channelMode
          : undefined,
      metronomeVolume:
        typeof song.metronomeVolume === 'number' ? song.metronomeVolume : undefined,
      metronomeDuringSong:
        typeof song.metronomeDuringSong === 'boolean'
          ? song.metronomeDuringSong
          : undefined,
      audioFileName,
      audioByteSize: typeof song.audioByteSize === 'number' ? song.audioByteSize : undefined,
      audioBlobId: hasLegacyBlob ? song.audioBlobId : undefined,
      audioMissing: needsFile,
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

  return {
    version: bundle.version,
    needsRelink: missingAudioCount > 0,
    songCount: songs.length,
    missingAudioCount,
  }
}

async function peekBackupVersion(file: Blob): Promise<number | null> {
  const head = await file.slice(0, 4096).text()
  const m = head.match(/"version"\s*:\s*(\d+)/)
  return m ? Number(m[1]) : null
}

async function readAllText(file: Blob): Promise<string> {
  if (typeof file.stream === 'function') {
    const reader = file.stream().getReader()
    const chunks: Uint8Array[] = []
    let total = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value) continue
      total += value.byteLength
      chunks.push(value)
    }
    const merged = new Uint8Array(total)
    let offset = 0
    for (const c of chunks) {
      merged.set(c, offset)
      offset += c.byteLength
    }
    return new TextDecoder('utf-8').decode(merged)
  }
  return file.text()
}

/**
 * Import v6…v3 (metadata) or legacy v1/v2 (may include embedded audio).
 * The 48 MB cap applies only when the JSON embeds audio (v1/v2).
 * Older beatOffsetMs is migrated to firstBeatMs on import.
 */
export async function importBundle(
  file: File | Blob,
  onProgress?: (p: BackupProgress) => void,
): Promise<ImportResult> {
  onProgress?.({ phase: 'import', current: 0, total: 1, label: 'Импорт… чтение файла' })

  const size = 'size' in file ? file.size : 0
  const peeked = await peekBackupVersion(file)

  if (peeked === 1 || peeked === 2) {
    if (size > MAX_LEGACY_AUDIO_BACKUP_BYTES) {
      throw new Error(
        `Старый бэкап с встроенным аудио слишком большой (${Math.round(size / (1024 * 1024))} МБ). ` +
          `Лимит ~${Math.round(MAX_LEGACY_AUDIO_BACKUP_BYTES / (1024 * 1024))} МБ. ` +
          `Сделайте новый экспорт в 1.6.3+ (только настройки) и привяжите файлы папкой.`,
      )
    }
  }

  let text: string
  try {
    text = await readAllText(file)
  } catch (e) {
    throw new Error(
      e instanceof Error ? e.message : 'Не удалось прочитать файл резервной копии',
    )
  }

  let bundle: ExportBundle
  try {
    bundle = JSON.parse(text) as ExportBundle
  } catch {
    throw new Error('Файл повреждён или это не резервная копия Playback-player')
  }
  text = ''

  return applyBundle(bundle, onProgress)
}
