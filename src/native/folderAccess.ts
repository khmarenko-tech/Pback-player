// Copyright (c) 2026 khmarenko-tech. All rights reserved. See LICENSE.
import { Capacitor, registerPlugin } from '@capacitor/core'
import type { AudioCandidate } from '../storage/audioMatch'

type FolderAccessPlugin = {
  openTree: () => Promise<{ treeUri: string }>
  listAudio: (options: { treeUri: string }) => Promise<{ files: AudioCandidate[] }>
  copyToCache: (options: {
    uri: string
    fileName?: string
  }) => Promise<{ path: string; nativeUrl: string; fileName: string; size: number }>
}

const FolderAccess = registerPlugin<FolderAccessPlugin>('FolderAccess')

export function canUseFolderAccess(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android'
}

export async function pickAudioFolder(): Promise<string> {
  const { treeUri } = await FolderAccess.openTree()
  return treeUri
}

export async function listFolderAudio(treeUri: string): Promise<AudioCandidate[]> {
  const { files } = await FolderAccess.listAudio({ treeUri })
  return files ?? []
}

/**
 * Stream-copy a SAF document into app cache, then fetch as Blob via Capacitor HTTP
 * bridge (avoids base64 of 60–130 MB files through the plugin channel).
 */
export async function loadAudioBlobFromUri(
  uri: string,
  fileName: string,
): Promise<{ blob: Blob; fileName: string; size: number; mimeType: string }> {
  const copied = await FolderAccess.copyToCache({ uri, fileName })
  const webUrl = Capacitor.convertFileSrc(copied.nativeUrl)
  const res = await fetch(webUrl)
  if (!res.ok) {
    throw new Error(`Не удалось прочитать файл (${res.status})`)
  }
  const blob = await res.blob()
  const mimeType =
    blob.type && blob.type !== 'application/octet-stream'
      ? blob.type
      : guessMime(copied.fileName)
  return { blob, fileName: copied.fileName, size: copied.size || blob.size, mimeType }
}

function guessMime(name: string): string {
  const ext = name.split('.').pop()?.toLowerCase()
  switch (ext) {
    case 'mp3':
      return 'audio/mpeg'
    case 'wav':
      return 'audio/wav'
    case 'flac':
      return 'audio/flac'
    case 'm4a':
      return 'audio/mp4'
    case 'ogg':
      return 'audio/ogg'
    case 'aac':
      return 'audio/aac'
    default:
      return 'audio/mpeg'
  }
}
