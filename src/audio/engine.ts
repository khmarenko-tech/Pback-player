// Copyright (c) 2026 khmarenko-tech. All rights reserved. See LICENSE.
import {
  createClickBuffers,
  planMetronomeClicks,
  planPlaybackSchedule,
} from './metronome'
import { gainsForSwap } from './routing'
import type {
  ChannelMode,
  GlobalSettings,
  SongSettings,
  TimeSignature,
} from './types'
import {
  DEFAULT_TIME_SIGNATURE,
  resolveChannelMode,
  resolveCountInBars,
  resolveFirstBeatMs,
  resolveMetronomeVolume,
  resolveTimeSignature,
} from './types'

export type EngineStatus =
  | { state: 'idle' }
  | {
      state: 'playing'
      songId: string
      /** AudioContext time when count-in / earliest transport started */
      transportStartedAt: number
      /** Absolute time of the first musical downbeat */
      firstBeatAt: number
      /** AudioContext time when the audio buffer actually starts */
      trackStartedAt: number
      /** Absolute AudioContext end time for the audio */
      endsAt: number
      /** Offset into the buffer (seconds) at trackStartedAt */
      offset: number
      /** Audio buffer duration (not including count-in) */
      duration: number
      countInSec: number
    }
  | { state: 'error'; message: string }

export type EngineListener = (status: EngineStatus) => void

export type PlayOptions = {
  offsetSec?: number
  bpm?: number
  /** First musical downbeat position in the file (ms). */
  firstBeatMs?: number
  /** @deprecated use firstBeatMs */
  beatOffsetMs?: number
  countInBars?: number
  timeSignature?: TimeSignature
  channelMode?: ChannelMode
  metronomeVolume?: number
}

/**
 * Stereo player with optional built-in metronome routing and sample-accurate scheduling.
 */
export class AudioEngine {
  private ctx: AudioContext | null = null
  private master: GainNode | null = null
  /** Stereo-file path (no mono sum) */
  private directGain: GainNode | null = null
  private splitter: ChannelSplitterNode | null = null
  private merger: ChannelMergerNode | null = null
  private lToL: GainNode | null = null
  private lToR: GainNode | null = null
  private rToL: GainNode | null = null
  private rToR: GainNode | null = null

  /** Mono track bus → L or R depending on swap */
  private trackMonoGain: GainNode | null = null
  private trackToL: GainNode | null = null
  private trackToR: GainNode | null = null
  /** Metronome bus */
  private metroGain: GainNode | null = null
  private metroToL: GainNode | null = null
  private metroToR: GainNode | null = null

  private swapLR = false
  private masterVol = 1
  private source: AudioBufferSourceNode | null = null
  private metroSources: AudioBufferSourceNode[] = []
  private currentBuffer: AudioBuffer | null = null
  private currentSongId: string | null = null
  private endTimer: ReturnType<typeof setTimeout> | null = null
  private status: EngineStatus = { state: 'idle' }
  private listeners = new Set<EngineListener>()
  private bufferCache = new Map<string, AudioBuffer>()
  private clickBuffers: { accent: AudioBuffer; normal: AudioBuffer } | null = null
  private lastPlayOptions: PlayOptions = {}

  async ensureRunning(): Promise<AudioContext> {
    if (!this.ctx) {
      this.ctx = new AudioContext({ latencyHint: 'interactive' })
      this.buildGraph(this.ctx)
      this.clickBuffers = createClickBuffers(this.ctx)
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

    this.trackMonoGain = ctx.createGain()
    this.trackMonoGain.gain.value = 1
    this.trackToL = ctx.createGain()
    this.trackToR = ctx.createGain()
    this.trackMonoGain.connect(this.trackToL)
    this.trackMonoGain.connect(this.trackToR)
    this.trackToL.connect(this.master)
    this.trackToR.connect(this.master)

    this.metroGain = ctx.createGain()
    this.metroGain.gain.value = 0.7
    this.metroToL = ctx.createGain()
    this.metroToR = ctx.createGain()
    this.metroGain.connect(this.metroToL)
    this.metroGain.connect(this.metroToR)
    this.metroToL.connect(this.master)
    this.metroToR.connect(this.master)

    this.applySwap(this.swapLR)
    this.applyMetroTrackRouting(false)
  }

  /** Default metro L / track R; swapLR flips both. */
  private applyMetroTrackRouting(_metroMode: boolean): void {
    if (!this.trackToL || !this.trackToR || !this.metroToL || !this.metroToR) return
    // Track on right, metronome on left (before swap)
    if (!this.swapLR) {
      this.trackToL.gain.value = 0
      this.trackToR.gain.value = 1
      this.metroToL.gain.value = 1
      this.metroToR.gain.value = 0
    } else {
      this.trackToL.gain.value = 1
      this.trackToR.gain.value = 0
      this.metroToL.gain.value = 0
      this.metroToR.gain.value = 1
    }
  }

  applySwap(swap: boolean): void {
    this.swapLR = swap
    if (!this.lToL || !this.lToR || !this.rToL || !this.rToR) return
    const g = gainsForSwap(swap)
    this.lToL.gain.value = g.lToL
    this.lToR.gain.value = g.lToR
    this.rToL.gain.value = g.rToL
    this.rToR.gain.value = g.rToR
    this.applyMetroTrackRouting(true)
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

  /** Position inside the audio file (holds at offset until audio actually starts). */
  getPosition(): number {
    if (this.status.state !== 'playing' || !this.ctx) return 0
    const now = this.ctx.currentTime
    if (now < this.status.trackStartedAt) return this.status.offset
    const elapsed = now - this.status.trackStartedAt
    return Math.min(
      this.status.duration,
      Math.max(0, this.status.offset + elapsed),
    )
  }

  getDuration(): number {
    return this.status.state === 'playing' ? this.status.duration : 0
  }

  stop(): void {
    this.clearEndTimer()
    this.tearDownSource()
    this.tearDownMetro()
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

  getCachedDuration(cacheKey: string): number | null {
    const buf = this.bufferCache.get(cacheKey)
    return buf ? buf.duration : null
  }

  /**
   * Start playback with optional count-in and metronome routing.
   * All clicks and the buffer start are scheduled with AudioContext times (no setInterval drift).
   */
  async play(
    songId: string,
    buffer: AudioBuffer,
    options: PlayOptions = {},
  ): Promise<void> {
    const ctx = await this.ensureRunning()
    this.clearEndTimer()
    this.tearDownSource()
    this.tearDownMetro()

    if (!this.directGain || !this.splitter || !this.master || !this.clickBuffers) {
      throw new Error('Audio graph not ready')
    }

    this.lastPlayOptions = { ...options }
    const seekOffsetSec = options.offsetSec ?? 0
    const bpm = options.bpm && options.bpm > 0 ? options.bpm : 0
    const ts = options.timeSignature ?? DEFAULT_TIME_SIGNATURE
    const countInBars = seekOffsetSec > 0 ? 0 : Math.max(0, options.countInBars ?? 0)
    const channelMode: ChannelMode = options.channelMode ?? 'stereoFile'
    const metroVol = Math.max(0, Math.min(1, options.metronomeVolume ?? 0.7))
    const firstBeatMs = Math.max(
      0,
      options.firstBeatMs ?? options.beatOffsetMs ?? 0,
    )

    const duration = buffer.duration
    const schedule = planPlaybackSchedule({
      now: ctx.currentTime,
      bpm,
      timeSignature: ts,
      countInBars,
      firstBeatSec: firstBeatMs / 1000,
      bufferDurationSec: duration,
      seekOffsetSec: seekOffsetSec > 0 ? seekOffsetSec : undefined,
    })

    // Metronome volume / routing
    if (this.metroGain) this.metroGain.gain.value = metroVol
    this.applyMetroTrackRouting(channelMode === 'monoTrackMetronome')

    const needMetro =
      bpm > 0 && (countInBars > 0 || channelMode === 'monoTrackMetronome')
    if (needMetro) {
      const clicks = planMetronomeClicks({
        countInStart: schedule.countInStart,
        firstBeatAt: schedule.firstBeatAt,
        bpm,
        timeSignature: ts,
        countInBars: schedule.countInSec > 0 ? countInBars : 0,
        audioEndsAt: schedule.audioEndsAt,
        throughTrack: channelMode === 'monoTrackMetronome',
      })
      for (const c of clicks) {
        if (c.when < ctx.currentTime - 0.001) continue
        const clickSrc = ctx.createBufferSource()
        clickSrc.buffer = c.accent ? this.clickBuffers.accent : this.clickBuffers.normal
        clickSrc.connect(this.metroGain!)
        clickSrc.start(c.when)
        this.metroSources.push(clickSrc)
      }
    }

    // Track source
    const src = ctx.createBufferSource()
    src.buffer = buffer

    if (channelMode === 'monoTrackMetronome') {
      if (buffer.numberOfChannels >= 2) {
        const split = ctx.createChannelSplitter(2)
        const g0 = ctx.createGain()
        const g1 = ctx.createGain()
        g0.gain.value = 0.5
        g1.gain.value = 0.5
        src.connect(split)
        split.connect(g0, 0)
        split.connect(g1, 1)
        g0.connect(this.trackMonoGain!)
        g1.connect(this.trackMonoGain!)
      } else {
        src.connect(this.trackMonoGain!)
      }
    } else if (this.swapLR) {
      src.channelCount = Math.min(2, Math.max(1, buffer.numberOfChannels))
      src.channelCountMode = 'explicit'
      src.channelInterpretation = 'speakers'
      src.connect(this.splitter)
    } else {
      src.channelCount = Math.min(2, Math.max(1, buffer.numberOfChannels))
      src.channelCountMode = 'explicit'
      src.channelInterpretation = 'speakers'
      src.connect(this.directGain)
    }

    src.start(schedule.audioWhen, schedule.audioOffset)
    this.source = src
    this.currentBuffer = buffer
    this.currentSongId = songId

    const transportStartedAt = Math.min(schedule.countInStart, schedule.audioWhen)
    this.setStatus({
      state: 'playing',
      songId,
      transportStartedAt,
      firstBeatAt: schedule.firstBeatAt,
      trackStartedAt: schedule.audioWhen,
      endsAt: schedule.audioEndsAt,
      offset: schedule.audioOffset,
      duration,
      countInSec: schedule.countInSec,
    })

    this.endTimer = setTimeout(() => {
      this.source = null
      this.currentBuffer = null
      this.currentSongId = null
      this.tearDownMetro()
      this.setStatus({ state: 'idle' })
    }, Math.max(0, (schedule.audioEndsAt - ctx.currentTime) * 1000) + 40)

    src.onended = () => {
      if (this.status.state === 'playing' && this.status.songId === songId) {
        this.clearEndTimer()
        this.source = null
        this.currentBuffer = null
        this.currentSongId = null
        this.tearDownMetro()
        this.setStatus({ state: 'idle' })
      }
    }
  }

  /** Convenience: play using resolved song + global settings. */
  async playSong(
    song: SongSettings,
    buffer: AudioBuffer,
    global: GlobalSettings,
    offsetSec = 0,
  ): Promise<void> {
    await this.play(song.id, buffer, {
      offsetSec,
      bpm: song.bpm,
      firstBeatMs: resolveFirstBeatMs(song),
      countInBars: resolveCountInBars(song, global),
      timeSignature: resolveTimeSignature(song, global),
      channelMode: resolveChannelMode(song, global),
      metronomeVolume: resolveMetronomeVolume(song, global),
    })
  }

  async seek(seconds: number): Promise<void> {
    if (!this.currentBuffer || !this.currentSongId) return
    // Seek keeps routing/BPM but skips count-in
    const songId = this.currentSongId
    const buffer = this.currentBuffer
    await this.play(songId, buffer, {
      ...this.lastPlayOptions,
      offsetSec: seconds,
      countInBars: 0,
    })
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
      /* */
    }
    try {
      this.source.disconnect()
    } catch {
      /* */
    }
    this.source = null
  }

  private tearDownMetro(): void {
    for (const s of this.metroSources) {
      try {
        s.stop()
      } catch {
        /* */
      }
      try {
        s.disconnect()
      } catch {
        /* */
      }
    }
    this.metroSources = []
  }
}

export const audioEngine = new AudioEngine()
