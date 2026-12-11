// Copyright (c) 2026 khmarenko-tech. All rights reserved. See LICENSE.
import { describe, expect, it } from 'vitest'
import { DISTRIBUTION, UPDATES_ENABLED } from './distribution'

describe('distribution defaults', () => {
  it('defaults to github when VITE_DISTRIBUTION unset', () => {
    expect(DISTRIBUTION).toBe('github')
    expect(UPDATES_ENABLED).toBe(true)
  })
})
