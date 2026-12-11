// Copyright (c) 2026 khmarenko-tech. All rights reserved. See LICENSE.
import { gainsForSwap } from './routing'
import type { GlobalSettings } from './types'

export type EngineStatus =
  | { state: 'idle' }
  | {
      state: 'playing'
      songId: string
      /** AudioContext time when the current BufferSource started */
      startedAt: number
      /** Absolute AudioContext end time for the current segment */
      endsAt: number
      /** Offset into the buffer (seconds) at startedAt */
      offset: number
      duration: number
    }
  | { state: 'error'; message: string }

export type EngineListener = (status: EngineStatus) => void

/**
 * Stereo-preserving player: plays the file exactly as stored (L/R intact).
 * No mono sum, no effects, no click generation.
 */
export class AudioEngine {
  private ctx: AudioContext | null = null
  private master: GainNode | null = null
  private splitter: ChannelSplitterNode | null = null
  private merger: ChannelMergerNode | null = null
  private lToL: GainNode | null = null
  private lToR: GainNode | null = null
  private rToL: GainNode | null = null
  private rToR: GainNode | null = null
  /** Bypass path when not swapping — direct stereo to destination */
  private directGain: GainNode | null = null

  private swapLR = false
  private masterVol = 1
  private source: AudioBufferSourceNode | null = null
  private currentBuffer: AudioBuffer | null = null
  private currentSongId: string | null = null
  private endTimer: ReturnType<typeof setTimeout> | null = null
  private status: EngineStatus = { state: 'idle' }
  private listeners = new Set<EngineListener>()
  private bufferCache = new Map<string, AudioBuffer>()

  async ensureRunning(): Promise<AudioContext> {
    if (!this.ctx) {
      this.ctx = new AudioContext({
        latencyHint: 'interactive',
      })
      this.buildGraph(this.ctx)
    }
    if (this.ctx.state === 'suspended') {
      await this.ctx.resume()
    }
    return this.ctx
  }

  private buildGraph(ctx: AudioContext): void {
    this.master = ctx.createGain()
    this.master.gain.value = this.masterVol
    this.master.connect(ctx.destination)

    this.directGain = ctx.createGain()
    this.directGain.gain.value = 1
    this.directGain.connect(this.master)

    this.splitter = ctx.createChannelSplitter(2)
    this.merger = ctx.createChannelMerger(2)
    this.lToL = ctx.createGain()
    this.lToR = ctx.createGain()
    this.rToL = ctx.createGain()
    this.rToR = ctx.createGain()

    this.splitter.connect(this.lToL, 0)
    this.splitter.connect(this.lToR, 0)
    this.splitter.connect(this.rToL, 1)
    this.splitter.connect(this.rToR, 1)

    this.lToL.connect(this.merger, 0, 0)
    this.rToL.connect(this.merger, 0, 0)
    this.lToR.connect(this.merger, 0, 1)
    this.rToR.connect(this.merger, 0, 1)
    this.merger.connect(this.master)

    this.applySwap(this.swapLR)
  }

  applySwap(swap: boolean): void {
    this.swapLR = swap
    if (!this.lToL || !this.lToR || !this.rToL || !this.rToR) return
    const g = gainsForSwap(swap)
    this.lToL.gain.value = g.lToL
    this.lToR.gain.value = g.lToR
    this.rToL.gain.value = g.rToL
    this.rToR.gain.value = g.rToR
  }

  setMasterVolume(v: number): void {
    this.masterVol = Math.max(0, Math.min(1, v))
    if (this.master) this.master.gain.value = this.masterVol
  }

  applyGlobal(settings: GlobalSettings): void {
    this.setMasterVolume(settings.masterVolume)
    this.applySwap(settings.swapLR)
  }

  onStatus(listener: EngineListener): () => void {
    this.listeners.add(listener)
    listener(this.status)
    return () => this.listeners.delete(listener)
  }

  private setStatus(status: EngineStatus): void {
    this.status = status
    for (const l of this.listeners) l(status)
  }

  getStatus(): EngineStatus {
    return this.status
  }

  /** Current playback position in seconds (0 when idle). Safe to poll often. */
  getPosition(): number {
    if (this.status.state !== 'playing' || !this.ctx) return 0
    const elapsed = this.ctx.currentTime - this.status.startedAt
    return Math.min(this.status.duration, Math.max(0, this.status.offset + elapsed))
  }

  getDuration(): number {
    return this.status.state === 'playing' ? this.status.duration : 0
  }

  stop(): void {
    this.clearEndTimer()
    this.tearDownSource()
    this.currentBuffer = null
    this.currentSongId = null
    this.setStatus({ state: 'idle' })
  }

  async decodeFile(data: ArrayBuffer): Promise<AudioBuffer> {
    const ctx = await this.ensureRunning()
    return ctx.decodeAudioData(data.slice(0))
  }

  async getBuffer(cacheKey: string, data: ArrayBuffer): Promise<AudioBuffer> {
    const cached = this.bufferCache.get(cacheKey)
    if (cached) return cached
    const buf = await this.decodeFile(data)
    this.bufferCache.set(cacheKey, buf)
    if (this.bufferCache.size > 32) {
      const first = this.bufferCache.keys().next().value
      if (first) this.bufferCache.delete(first)
    }
    return buf
  }

  /** Duration from the decode cache, if the blob was already warmed. */
  getCachedDuration(cacheKey: string): number | null {
    const buf = this.bufferCache.get(cacheKey)
    return buf ? buf.duration : null
  }

  /**
   * Start playback ASAP after a user gesture.
   * Uses direct stereo path when not swapping; matrix only when swap is on.
   */
  async play(songId: string, buffer: AudioBuffer, offsetSec = 0): Promise<void> {
    const ctx = await this.ensureRunning()
    this.clearEndTimer()
    this.tearDownSource()

    if (!this.directGain || !this.splitter || !this.master) {
      throw new Error('Audio graph not ready')
    }

    if (buffer.numberOfChannels < 2) {
      console.warn(
        'Трек моно: клик и минус должны быть в одном стерео-файле (L/R).',
      )
    }

    const duration = buffer.duration
    const offset = Math.min(Math.max(0, offsetSec), Math.max(0, duration - 0.01))
    const remaining = Math.max(0.01, duration - offset)

    const src = ctx.createBufferSource()
    src.buffer = buffer
    src.channelCount = Math.min(2, Math.max(1, buffer.numberOfChannels))
    src.channelCountMode = 'explicit'
    src.channelInterpretation = 'speakers'

    if (this.swapLR) {
      src.connect(this.splitter)
    } else {
      src.connect(this.directGain)
    }

    const startAt = ctx.currentTime + 0.02
    src.start(startAt, offset)
    this.source = src
    this.currentBuffer = buffer
    this.currentSongId = songId

    const endsAt = startAt + remaining
    this.setStatus({
      state: 'playing',
      songId,
      startedAt: startAt,
      endsAt,
      offset,
      duration,
    })

    this.endTimer = setTimeout(() => {
      this.source = null
      this.currentBuffer = null
      this.currentSongId = null
      this.setStatus({ state: 'idle' })
    }, Math.max(0, (endsAt - ctx.currentTime) * 1000) + 40)

    src.onended = () => {
      if (this.status.state === 'playing' && this.status.songId === songId) {
        this.clearEndTimer()
        this.source = null
        this.currentBuffer = null
        this.currentSongId = null
        this.setStatus({ state: 'idle' })
      }
    }
  }

  /** Seek within the current track. No-op when idle. Does not interrupt gesture chain for audio. */
  async seek(seconds: number): Promise<void> {
    if (!this.currentBuffer || !this.currentSongId) return
    const songId = this.currentSongId
    const buffer = this.currentBuffer
    await this.play(songId, buffer, seconds)
  }

  private clearEndTimer(): void {
    if (this.endTimer) {
      clearTimeout(this.endTimer)
      this.endTimer = null
    }
  }

  private tearDownSource(): void {
    if (!this.source) return
    try {
      this.source.onended = null
      this.source.stop()
    } catch {
      /* already stopped */
    }
    try {
      this.source.disconnect()
    } catch {
      /* */
    }
    this.source = null
  }
}

export const audioEngine = new AudioEngine()
