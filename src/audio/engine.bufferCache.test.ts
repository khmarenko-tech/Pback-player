// Copyright (c) 2026 khmarenko-tech. All rights reserved. See LICENSE.
import { describe, expect, it } from 'vitest'
import { AudioEngine } from './engine'

describe('AudioEngine buffer cache', () => {
  it('invalidateBuffer drops a cached entry so a replace cannot keep the old decode', () => {
    const eng = new AudioEngine()
    const fake = {
      duration: 12,
      length: 1,
      sampleRate: 44100,
      numberOfChannels: 1,
    } as unknown as AudioBuffer
    ;(eng as unknown as { bufferCache: Map<string, AudioBuffer> }).bufferCache.set(
      'song-blob',
      fake,
    )
    expect(eng.hasCachedBuffer('song-blob')).toBe(true)
    expect(eng.getCachedDuration('song-blob')).toBe(12)

    eng.invalidateBuffer('song-blob')
    expect(eng.hasCachedBuffer('song-blob')).toBe(false)
    expect(eng.getCachedDuration('song-blob')).toBeNull()
  })

  it('invalidateBuffer is a no-op for missing / empty keys', () => {
    const eng = new AudioEngine()
    expect(() => eng.invalidateBuffer(undefined)).not.toThrow()
    expect(() => eng.invalidateBuffer(null)).not.toThrow()
    expect(() => eng.invalidateBuffer('missing')).not.toThrow()
  })
})
