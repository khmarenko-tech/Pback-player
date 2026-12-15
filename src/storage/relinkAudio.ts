// Copyright (c) 2026 khmarenko-tech. All rights reserved. See LICENSE.
import { audioEngine } from '../audio/engine'
import type { SongSettings } from '../audio/types'
import {
  canUseFolderAccess,
  listFolderAudio,
  loadAudioBlobFromUri,
  pickAudioFolder,
} from '../native/folderAccess'
import { matchSongsToFiles, songsNeedingAudio } from './audioMatch'
import { planAudioReplace } from './audioReplace'
import { deleteAudioBlob, loadAllSongs, saveAudioBlob, saveSong } from './db'

export type RelinkProgress = {
  current: number
  total: number
  label: string
}

export type RelinkResult = {
  found: number
  needed: number
  updatedSongs: SongSettings[]
}

/**
 * Ask the user for a folder (SAF), match missing tracks by filename, copy into
 * IndexedDB via cache+fetch (no base64 of whole files through the plugin).
 */
export async function relinkAudioFromFolder(
  onProgress?: (p: RelinkProgress) => void,
): Promise<RelinkResult> {
  if (!canUseFolderAccess()) {
    throw new Error('Выбор папки доступен только в Android-приложении')
  }

  onProgress?.({ current: 0, total: 1, label: 'Выбор папки…' })
  const treeUri = await pickAudioFolder()
  const files = await listFolderAudio(treeUri)
  const songs = await loadAllSongs()
  const needing = songsNeedingAudio(songs)
  const matches = matchSongsToFiles(needing, files)

  const updated: SongSettings[] = []
  let found = 0
  const total = Math.max(matches.length, 1)

  for (let i = 0; i < matches.length; i++) {
    const m = matches[i]!
    onProgress?.({
      current: i + 1,
      total,
      label: `Привязка… ${i + 1}/${matches.length}`,
    })
    const song = songs.find((s) => s.id === m.songId)
    if (!song) continue
    try {
      const loaded = await loadAudioBlobFromUri(m.file.uri, m.file.name)
      // Fresh blob id + drop old decode so playback cannot keep the previous file.
      const { newBlobId, previousBlobId } = planAudioReplace(song.audioBlobId)
      audioEngine.invalidateBuffer(previousBlobId)
      audioEngine.invalidateBuffer(newBlobId)
      await saveAudioBlob(newBlobId, loaded.blob, loaded.fileName, loaded.mimeType)
      if (previousBlobId && previousBlobId !== newBlobId) {
        await deleteAudioBlob(previousBlobId)
      }
      const next: SongSettings = {
        ...song,
        audioBlobId: newBlobId,
        audioFileName: loaded.fileName,
        audioByteSize: loaded.size,
        audioMissing: false,
      }
      await saveSong(next)
      updated.push(next)
      found += 1
    } catch (e) {
      console.warn('relink failed', m.file.name, e)
    }
  }

  return { found, needed: needing.length, updatedSongs: updated }
}
