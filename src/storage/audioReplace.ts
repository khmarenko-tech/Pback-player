// Copyright (c) 2026 khmarenko-tech. All rights reserved. See LICENSE.

/**
 * Plan a new storage key when the user picks a replacement audio file.
 * Always allocates a fresh id so IndexedDB overwrite + AudioBuffer cache
 * under the old key cannot keep serving the previous track.
 */
export function planAudioReplace(existingBlobId: string | undefined): {
  newBlobId: string
  previousBlobId: string | undefined
} {
  const previousBlobId = existingBlobId
  // Always new — never reuse the previous key for a different file.
  const newBlobId = crypto.randomUUID()
  return { newBlobId, previousBlobId }
}

/**
 * Whether an async save/detect generation is still the latest for this song.
 * Stale generations must not write BPM or buffers over a newer replace.
 */
export function isCurrentGeneration(
  started: number,
  latest: number,
): boolean {
  return started === latest
}
