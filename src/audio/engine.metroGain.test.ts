// Copyright (c) 2026 khmarenko-tech. All rights reserved. See LICENSE.
import { describe, expect, it } from 'vitest'
import { metronomeGainAcrossCountIn } from './engine'
import { resolveMetronomeDuringSong } from './types'
import type { GlobalSettings, SongSettings } from './types'
import { DEFAULT_GLOBAL } from './types'

describe('metronomeGainAcrossCountIn', () => {
  it('keeps the same gain during count-in and after the track starts', () => {
    const vol = 0.72
    expect(metronomeGainAcrossCountIn(vol, 'count-in')).toBe(vol)
    expect(metronomeGainAcrossCountIn(vol, 'during-song')).toBe(vol)
    expect(metronomeGainAcrossCountIn(vol, 'during-song')).toBe(
      metronomeGainAcrossCountIn(vol, 'count-in'),
    )
  })

  it('clamps to 0..1 without changing across phases', () => {
    expect(metronomeGainAcrossCountIn(1.5, 'count-in')).toBe(1)
    expect(metronomeGainAcrossCountIn(1.5, 'during-song')).toBe(1)
  })
})

describe('resolveMetronomeDuringSong', () => {
  const global: GlobalSettings = {
    ...DEFAULT_GLOBAL,
    defaultMetronomeDuringSong: false,
  }

  it('is always on for monoTrackMetronome', () => {
    const song: SongSettings = {
      id: '1',
      name: 'a',
      padIndex: 0,
      channelMode: 'monoTrackMetronome',
      metronomeDuringSong: false,
    }
    expect(resolveMetronomeDuringSong(song, global)).toBe(true)
  })

  it('defaults off for stereoFile unless slot/global enables it', () => {
    const song: SongSettings = { id: '1', name: 'a', padIndex: 0, channelMode: 'stereoFile' }
    expect(resolveMetronomeDuringSong(song, global)).toBe(false)
    expect(
      resolveMetronomeDuringSong(
        { ...song, metronomeDuringSong: true },
        global,
      ),
    ).toBe(true)
    expect(
      resolveMetronomeDuringSong(song, {
        ...global,
        defaultMetronomeDuringSong: true,
      }),
    ).toBe(true)
  })
})
