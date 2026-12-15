// Copyright (c) 2026 khmarenko-tech. All rights reserved. See LICENSE.
import { describe, expect, it } from 'vitest'
import { isCurrentGeneration, planAudioReplace } from './audioReplace'

describe('planAudioReplace', () => {
  it('always allocates a new blob id, even when a previous id exists', () => {
    const a = planAudioReplace('old-id')
    expect(a.previousBlobId).toBe('old-id')
    expect(a.newBlobId).not.toBe('old-id')
    expect(a.newBlobId.length).toBeGreaterThan(8)

    const b = planAudioReplace(undefined)
    expect(b.previousBlobId).toBeUndefined()
    expect(b.newBlobId).not.toBe(a.newBlobId)
  })

  it('never reuses the same key across two replaces', () => {
    const first = planAudioReplace('slot-blob')
    const second = planAudioReplace(first.newBlobId)
    expect(second.newBlobId).not.toBe(first.newBlobId)
    expect(second.previousBlobId).toBe(first.newBlobId)
  })
})

describe('isCurrentGeneration', () => {
  it('accepts only the matching generation', () => {
    expect(isCurrentGeneration(3, 3)).toBe(true)
    expect(isCurrentGeneration(2, 3)).toBe(false)
    expect(isCurrentGeneration(4, 3)).toBe(false)
  })
})
