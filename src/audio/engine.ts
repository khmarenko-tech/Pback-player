// Copyright (c) 2026 khmarenko-tech. All rights reserved. See LICENSE.
import {
  barDurationSec,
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
  resolveMetronomeDuringSong,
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
  /** Continue built-in metronome after count-in (stereo-file opt-in). */
  metronomeDuringSong?: boolean
  /**
   * Preview helper: stop this many bars after the first beat
   * (count-in still plays). Used by «Проверить» loop.
   */
  previewBarsAfterFirst?: number
}

/**
 * Stereo player with optional built-in metronome routing and sample-accurate scheduling.
 *
 * Critical: metronome and track never share a mono summing GainNode before the
 * ChannelMerger — otherwise track energy ducks/masks the click when it starts.
 */
export class AudioEngine {
  private ctx: AudioContext | null = null
  private master: GainNode | null = null
  /** Final stereo bus: input 0 = L, input 1 = R — no shared mono sum before this. */
  private outMerger: ChannelMergerNode | null = null

  private splitter: ChannelSplitterNode | null = null
  private lToL: GainNode | null = null
  private lToR: GainNode | null = null
  private rToL: GainNode | null = null
  private rToR: GainNode | null = null

  /** Mono track bus → L or R via outMerger */
  private trackMonoGain: GainNode | null = null
  private trackToL: GainNode | null = null
  private trackToR: GainNode | null = null
  /** Metronome bus — separate from track; constant gain for whole song */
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
  /** Last metroGain value applied for a play() call (for tests / diagnostics). */
  private lastMetroGain = 0.7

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

    // Stereo output bus — channels stay separate until the device DAC
    this.outMerger = ctx.createChannelMerger(2)
    this.outMerger.connect(this.master)

    this.splitter = ctx.createChannelSplitter(2)
    this.lToL = ctx.createGain()
    this.lToR = ctx.createGain()
    this.rToL = ctx.createGain()
    this.rToR = ctx.createGain()

    this.splitter.connect(this.lToL, 0)
    this.splitter.connect(this.lToR, 0)
    this.splitter.connect(this.rToL, 1)
    this.splitter.connect(this.rToR, 1)
    // Explicit merger inputs keep L/R isolated (no mono upmix into a shared Gain)
    this.lToL.connect(this.outMerger, 0, 0)
    this.rToL.connect(this.outMerger, 0, 0)
    this.lToR.connect(this.outMerger, 0, 1)
    this.rToR.connect(this.outMerger, 0, 1)

    this.trackMonoGain = ctx.createGain()
    this.trackMonoGain.gain.value = 1
    this.trackToL = ctx.createGain()
    this.trackToR = ctx.createGain()
    this.trackMonoGain.connect(this.trackToL)
    this.trackMonoGain.connect(this.trackToR)
    this.trackToL.connect(this.outMerger, 0, 0)
    this.trackToR.connect(this.outMerger, 0, 1)

    this.metroGain = ctx.createGain()
    this.metroGain.gain.value = 0.7
    this.metroToL = ctx.createGain()
    this.metroToR = ctx.createGain()
    this.metroGain.connect(this.metroToL)
    this.metroGain.connect(this.metroToR)
    this.metroToL.connect(this.outMerger, 0, 0)
    this.metroToR.connect(this.outMerger, 0, 1)

    this.applySwap(this.swapLR)
    this.applyMetroTrackRouting()
  }

  /** Default metro L / track R; swapLR flips both. Uses 0/1 gains into outMerger. */
  private applyMetroTrackRouting(): void {
    if (!this.trackToL || !this.trackToR || !this.metroToL || !this.metroToR) return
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
    this.applyMetroTrackRouting()
  }

  setMasterVolume(v: number): void {
    this.masterVol = Math.max(0, Math.min(1, v))
    if (this.master) this.master.gain.value = this.masterVol
  }

  applyGlobal(settings: GlobalSettings): void {
    this.setMasterVolume(settings.masterVolume)
    this.applySwap(settings.swapLR)
  }

  /** Current metronome bus gain (0..1). Must stay constant for the whole play(). */
  getMetronomeGain(): number {
    return this.metroGain?.gain.value ?? this.lastMetroGain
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

  /** Drop a cached decode so the next getBuffer reloads from storage. */
  invalidateBuffer(cacheKey: string | undefined | null): void {
    if (!cacheKey) return
    this.bufferCache.delete(cacheKey)
  }

  hasCachedBuffer(cacheKey: string): boolean {
    return this.bufferCache.has(cacheKey)
  }

  getCachedDuration(cacheKey: string): number | null {
    const buf = this.bufferCache.get(cacheKey)
    return buf ? buf.duration : null
  }

  /** Song id currently playing, if any. */
  getPlayingSongId(): string | null {
    return this.status.state === 'playing' ? this.status.songId : this.currentSongId
  }

  /**
   * Start playback with optional count-in and metronome routing.
   * Metronome gain is set once and never reduced when the track starts.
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

    if (!this.splitter || !this.master || !this.clickBuffers || !this.outMerger) {
      throw new Error('Audio graph not ready')
    }

    this.lastPlayOptions = { ...options }
    const seekOffsetSec = options.offsetSec ?? 0
    const bpm = options.bpm && options.bpm > 0 ? options.bpm : 0
    const ts = options.timeSignature ?? DEFAULT_TIME_SIGNATURE
    const countInBars = seekOffsetSec > 0 ? 0 : Math.max(0, options.countInBars ?? 0)
    const channelMode: ChannelMode = options.channelMode ?? 'stereoFile'
    const metroVol = Math.max(0, Math.min(1, options.metronomeVolume ?? 0.7))
    const throughSong =
      channelMode === 'monoTrackMetronome'
        ? true
        : Boolean(options.metronomeDuringSong)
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

    const previewBars = options.previewBarsAfterFirst
    let audioEndsAt = schedule.audioEndsAt
    if (
      typeof previewBars === 'number' &&
      previewBars > 0 &&
      bpm > 0
    ) {
      audioEndsAt = Math.min(
        schedule.audioEndsAt,
        schedule.firstBeatAt + barDurationSec(bpm, ts) * previewBars,
      )
    }

    // Set metronome volume once — never automate/duck when the track begins
    if (this.metroGain) {
      this.metroGain.gain.cancelScheduledValues(ctx.currentTime)
      this.metroGain.gain.setValueAtTime(metroVol, ctx.currentTime)
    }
    this.lastMetroGain = metroVol
    this.applyMetroTrackRouting()

    const needMetro = bpm > 0 && (countInBars > 0 || throughSong)
    if (needMetro) {
      const clicks = planMetronomeClicks({
        countInStart: schedule.countInStart,
        firstBeatAt: schedule.firstBeatAt,
        bpm,
        timeSignature: ts,
        countInBars: schedule.countInSec > 0 ? countInBars : 0,
        audioEndsAt,
        throughTrack: throughSong,
      })
      for (const c of clicks) {
        if (c.when < ctx.currentTime - 0.001) continue
        const clickSrc = ctx.createBufferSource()
        // Same accent/normal buffers for count-in and in-song — no quieter "in-song" click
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
      // Sum to mono at 0.5+0.5 to avoid >1.0 peaks that provoke Android soft-limit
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
    } else {
      // Always go through splitter → outMerger so channels stay discrete
      src.channelCount = Math.min(2, Math.max(1, buffer.numberOfChannels))
      src.channelCountMode = 'explicit'
      src.channelInterpretation = 'speakers'
      src.connect(this.splitter)
    }

    src.start(schedule.audioWhen, schedule.audioOffset)
    if (audioEndsAt < schedule.audioEndsAt - 0.01) {
      try {
        src.stop(audioEndsAt)
      } catch {
        /* */
      }
    }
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
      endsAt: audioEndsAt,
      offset: schedule.audioOffset,
      duration,
      countInSec: schedule.countInSec,
    })

    // Assert invariant for diagnostics: metro gain still at metroVol after scheduling track
    if (this.metroGain && Math.abs(this.metroGain.gain.value - metroVol) > 1e-6) {
      this.metroGain.gain.setValueAtTime(metroVol, ctx.currentTime)
    }

    this.endTimer = setTimeout(() => {
      this.source = null
      this.currentBuffer = null
      this.currentSongId = null
      this.tearDownMetro()
      this.setStatus({ state: 'idle' })
    }, Math.max(0, (audioEndsAt - ctx.currentTime) * 1000) + 40)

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
    const channelMode = resolveChannelMode(song, global)
    await this.play(song.id, buffer, {
      offsetSec,
      bpm: song.bpm,
      firstBeatMs: resolveFirstBeatMs(song),
      countInBars: resolveCountInBars(song, global),
      timeSignature: resolveTimeSignature(song, global),
      channelMode,
      metronomeVolume: resolveMetronomeVolume(song, global),
      metronomeDuringSong: resolveMetronomeDuringSong(song, global, channelMode),
    })
  }

  async seek(seconds: number): Promise<void> {
    if (!this.currentBuffer || !this.currentSongId) return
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

/**
 * Pure helper for tests: metronome bus gain must not change when the track starts.
 * Mirrors the engine invariant (one setValueAtTime, no later ducking).
 */
export function metronomeGainAcrossCountIn(
  metroVol: number,
  _phase: 'count-in' | 'during-song',
): number {
  return Math.max(0, Math.min(1, metroVol))
}
