// Copyright (c) 2026 khmarenko-tech. All rights reserved. See LICENSE.
import { gainsForSwap } from './routing'
import type { GlobalSettings } from './types'

export type EngineStatus =
  | { state: 'idle' }
  | { state: 'playing'; songId: string; startedAt: number; endsAt: number }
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
  private endTimer: ReturnType<typeof setTimeout> | null = null
  private status: EngineStatus = { state: 'idle' }
  private listeners = new Set<EngineListener>()
  private bufferCache = new Map<string, AudioBuffer>()

  async ensureRunning(): Promise<AudioContext> {
    if (!this.ctx) {
      this.ctx = new AudioContext({
        latencyHint: 'interactive',
        // Prefer native device rate; do not force mono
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

    // Direct path: buffer → directGain → master (preserves interleaved stereo)
    this.directGain = ctx.createGain()
    this.directGain.gain.value = 1
    this.directGain.connect(this.master)

    // Swap matrix path: splitter → 4 gains → merger → master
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

  stop(): void {
    if (this.endTimer) {
      clearTimeout(this.endTimer)
      this.endTimer = null
    }
    if (this.source) {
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
    this.setStatus({ state: 'idle' })
  }

  async decodeFile(data: ArrayBuffer): Promise<AudioBuffer> {
    const ctx = await this.ensureRunning()
    // slice() so decodeAudioData can detach the copy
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

  /**
   * Start playback ASAP after a user gesture.
   * Uses direct stereo path when not swapping; matrix only when swap is on.
   */
  async play(songId: string, buffer: AudioBuffer): Promise<void> {
    const ctx = await this.ensureRunning()
    this.stop()

    if (!this.directGain || !this.splitter || !this.master) {
      throw new Error('Audio graph not ready')
    }

    // Guard: we need stereo (or dual-mono); never downmix ourselves.
    // Mono files are duplicated to both channels by the browser when
    // connected to a stereo destination — warn via console only.
    if (buffer.numberOfChannels < 2) {
      console.warn(
        'Трек моно: клик и минус должны быть в одном стерео-файле (L/R).',
      )
    }

    const src = ctx.createBufferSource()
    src.buffer = buffer
    src.channelCount = Math.min(2, Math.max(1, buffer.numberOfChannels))
    src.channelCountMode = 'explicit'
    src.channelInterpretation = 'speakers'

    if (this.swapLR) {
      src.connect(this.splitter)
    } else {
      // Straight stereo path — no splitter/merger in the chain
      src.connect(this.directGain)
    }

    // Tiny look-ahead so the first buffer is ready; keep minimal for stage feel
    const startAt = ctx.currentTime + 0.02
    src.start(startAt)
    this.source = src

    const endsAt = startAt + buffer.duration
    this.setStatus({
      state: 'playing',
      songId,
      startedAt: startAt,
      endsAt,
    })

    const ms = Math.max(0, (endsAt - ctx.currentTime) * 1000) + 40
    this.endTimer = setTimeout(() => {
      this.source = null
      this.setStatus({ state: 'idle' })
    }, ms)

    src.onended = () => {
      if (this.status.state === 'playing' && this.status.songId === songId) {
        if (this.endTimer) clearTimeout(this.endTimer)
        this.source = null
        this.setStatus({ state: 'idle' })
      }
    }
  }
}

export const audioEngine = new AudioEngine()
