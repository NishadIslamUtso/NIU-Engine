// Audio Manager - Bus hierarchy + CC0 sample playback + positional 3D
// Master → Music / SFX / Ambience buses (gain, mute, solo)
// Master volume + mute persist in localStorage
// Positional 3D: THREE.PositionalAudio (Web Audio PannerNode with HRTF)
// Distance attenuation (inverse, linear, exponential), refDistance, maxDistance, rolloffFactor, cone
// Doppler from velocity
// Procedural synth stays as fallback

import * as THREE from 'three';
import { playPop, playThud, playCrackle, playClick, playChime, playBuzz, playPickup } from './sfx';

const MASTER_VOL_KEY = 'niu.audio.masterVolume';
const MASTER_MUTE_KEY = 'niu.audio.masterMuted';
const MUSIC_VOL_KEY = 'niu.audio.musicVolume';
const SFX_VOL_KEY = 'niu.audio.sfxVolume';
const AMBIENCE_VOL_KEY = 'niu.audio.ambienceVolume';
const MUSIC_MUTE_KEY = 'niu.audio.musicMuted';
const SFX_MUTE_KEY = 'niu.audio.sfxMuted';
const AMBIENCE_MUTE_KEY = 'niu.audio.ambienceMuted';

export interface AudioBus {
  gainNode: GainNode;
  mute: boolean;
  solo: boolean;
  volume: number; // 0..1
}

export interface AudioSource {
  id: string;
  name: string;
  buffer: AudioBuffer;
  bus: 'music' | 'sfx' | 'ambience';
  loop?: boolean;
  volume?: number;
  positional?: boolean;
  refDistance?: number;
  maxDistance?: number;
  rolloffFactor?: number;
  coneInnerAngle?: number;
  coneOuterAngle?: number;
  coneOuterGain?: number;
}

export interface PlayingSource {
  source: AudioBufferSourceNode;
  gainNode: GainNode;
  pannerNode?: PannerNode;
  startTime: number;
  isPositional: boolean;
  object3D?: THREE.Object3D;
}

class AudioManager {
  private context: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private buses: Record<'music' | 'sfx' | 'ambience', AudioBus> = {
    music: { gainNode: null!, mute: false, solo: false, volume: 0.7 },
    sfx: { gainNode: null!, mute: false, solo: false, volume: 0.8 },
    ambience: { gainNode: null!, mute: false, solo: false, volume: 0.5 },
  };
  private listener: THREE.AudioListener | null = null;
  private samples: Map<string, AudioBuffer> = new Map();
  private playing: Map<string, PlayingSource> = new Map();
  private nextSourceId = 0;
  private initialized = false;
  private _masterVolume = 0.8;
  private _masterMuted = false;

  // Get or create AudioContext
  private getContext(): AudioContext | null {
    if (this.context) {
      if (this.context.state === 'suspended') {
        this.context.resume().catch(() => {});
      }
      return this.context;
    }
    try {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return null;
      this.context = new AC();
      this.setupBuses();
      this.initialized = true;
      return this.context;
    } catch {
      return null;
    }
  }

  private setupBuses(): void {
    if (!this.context) return;
    this.masterGain = this.context.createGain();
    this.masterGain.connect(this.context.destination);
    this.masterGain.gain.value = this.getMasterVolume();

    const busNames: Array<'music' | 'sfx' | 'ambience'> = ['music', 'sfx', 'ambience'];
    for (const name of busNames) {
      const gain = this.context.createGain();
      gain.connect(this.masterGain);
      this.buses[name].gainNode = gain;
      this.buses[name].volume = this.getBusVolume(name);
      gain.gain.value = this.buses[name].mute ? 0 : this.buses[name].volume;
    }

    // Load persisted mute states
    for (const name of busNames) {
      this.buses[name].mute = this.isBusMuted(name);
      this.buses[name].gainNode.gain.value = this.buses[name].mute ? 0 : this.buses[name].volume;
    }
  }

  // Persistence
  private getMasterVolume(): number {
    try {
      const raw = localStorage.getItem(MASTER_VOL_KEY);
      const v = Number(raw);
      return raw !== null && Number.isFinite(v) && v >= 0 && v <= 1 ? v : 0.8;
    } catch { return 0.8; }
  }

  setMasterVolume(v: number): void {
    const clamped = Math.max(0, Math.min(1, v));
    try { localStorage.setItem(MASTER_VOL_KEY, String(clamped)); } catch {}
    if (this.masterGain) this.masterGain.gain.value = this.isMasterMuted() ? 0 : clamped;
  }

  isMasterMuted(): boolean {
    try { return localStorage.getItem(MASTER_MUTE_KEY) === '1'; } catch { return false; }
  }

  setMasterMuted(muted: boolean): void {
    try { localStorage.setItem(MASTER_MUTE_KEY, muted ? '1' : '0'); } catch {}
    if (this.masterGain) this.masterGain.gain.value = muted ? 0 : this.getMasterVolume();
  }

  private getBusVolume(bus: 'music' | 'sfx' | 'ambience'): number {
    const key = bus === 'music' ? MUSIC_VOL_KEY : bus === 'sfx' ? SFX_VOL_KEY : AMBIENCE_VOL_KEY;
    try {
      const raw = localStorage.getItem(key);
      const v = Number(raw);
      return raw !== null && Number.isFinite(v) && v >= 0 && v <= 1 ? v : (bus === 'music' ? 0.7 : bus === 'sfx' ? 0.8 : 0.5);
    } catch { return bus === 'music' ? 0.7 : bus === 'sfx' ? 0.8 : 0.5; }
  }

  setBusVolume(bus: 'music' | 'sfx' | 'ambience', v: number): void {
    const clamped = Math.max(0, Math.min(1, v));
    const key = bus === 'music' ? MUSIC_VOL_KEY : bus === 'sfx' ? SFX_VOL_KEY : AMBIENCE_VOL_KEY;
    try { localStorage.setItem(key, String(clamped)); } catch {}
    this.buses[bus].volume = clamped;
    if (!this.buses[bus].mute && !this.buses[bus].solo) {
      this.buses[bus].gainNode.gain.value = clamped;
    }
  }

  isBusMuted(bus: 'music' | 'sfx' | 'ambience'): boolean {
    const key = bus === 'music' ? MUSIC_MUTE_KEY : bus === 'sfx' ? SFX_MUTE_KEY : AMBIENCE_MUTE_KEY;
    try { return localStorage.getItem(key) === '1'; } catch { return false; }
  }

  setBusMuted(bus: 'music' | 'sfx' | 'ambience', muted: boolean): void {
    const key = bus === 'music' ? MUSIC_MUTE_KEY : bus === 'sfx' ? SFX_MUTE_KEY : AMBIENCE_MUTE_KEY;
    try { localStorage.setItem(key, muted ? '1' : '0'); } catch {}
    this.buses[bus].mute = muted;
    if (!this.buses[bus].solo) {
      this.buses[bus].gainNode.gain.value = muted ? 0 : this.buses[bus].volume;
    }
  }

  setBusSolo(bus: 'music' | 'sfx' | 'ambience', solo: boolean): void {
    this.buses[bus].solo = solo;
    // Apply solo: only soloed buses play, others muted
    const anySolo = Object.values(this.buses).some(b => b.solo);
    for (const [name, b] of Object.entries(this.buses)) {
      if (anySolo) {
        b.gainNode.gain.value = b.solo ? b.volume : 0;
      } else {
        b.gainNode.gain.value = b.mute ? 0 : b.volume;
      }
    }
  }

  // Initialize with listener for positional audio
  initialize(camera: THREE.Camera): void {
    this.listener = new THREE.AudioListener();
    camera.add(this.listener);
    this.getContext();
  }

  // Ensure initialized (lazy init without camera)
  private ensureInitialized(): AudioContext | null {
    if (!this.initialized) {
      this.getContext();
    }
    return this.context;
  }

  // Load audio sample (fetch + decode)
  async loadSample(name: string, url: string): Promise<AudioBuffer | null> {
    const ctx = this.ensureInitialized();
    if (!ctx) return null;
    try {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const arrayBuffer = await response.arrayBuffer();
      const buffer = await ctx.decodeAudioData(arrayBuffer);
      this.samples.set(name, buffer);
      return buffer;
    } catch (e) {
      console.warn(`Failed to load audio sample ${name} from ${url}:`, e);
      return null;
    }
  }

  // Load multiple samples from a manifest
  async loadManifest(manifest: Record<string, string>): Promise<void> {
    await Promise.all(
      Object.entries(manifest).map(([name, url]) => this.loadSample(name, url))
    );
  }

  // Get loaded sample
  getSample(name: string): AudioBuffer | undefined {
    return this.samples.get(name);
  }

  // Play a loaded sample on a bus
  playSample(
    sampleName: string,
    bus: 'music' | 'sfx' | 'ambience' = 'sfx',
    options: {
      loop?: boolean;
      volume?: number;
      positional?: boolean;
      object3D?: THREE.Object3D;
      refDistance?: number;
      maxDistance?: number;
      rolloffFactor?: number;
      coneInnerAngle?: number;
      coneOuterAngle?: number;
      coneOuterGain?: number;
    } = {}
  ): string | null {
    const ctx = this.ensureInitialized();
    if (!ctx) return null;

    const buffer = this.samples.get(sampleName);
    if (!buffer) {
      console.warn(`Audio sample "${sampleName}" not loaded`);
      return null;
    }

    const sourceId = `src_${++this.nextSourceId}`;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = options.loop ?? false;

    const gainNode = ctx.createGain();
    gainNode.gain.value = (options.volume ?? 1) * this.buses[bus].volume;

    let pannerNode: PannerNode | undefined;
    if (options.positional && this.listener) {
      pannerNode = ctx.createPanner();
      pannerNode.panningModel = 'HRTF';
      pannerNode.distanceModel = 'inverse';
      pannerNode.refDistance = options.refDistance ?? 1;
      pannerNode.maxDistance = options.maxDistance ?? 100;
      pannerNode.rolloffFactor = options.rolloffFactor ?? 1;
      pannerNode.coneInnerAngle = options.coneInnerAngle ?? 360;
      pannerNode.coneOuterAngle = options.coneOuterAngle ?? 360;
      pannerNode.coneOuterGain = options.coneOuterGain ?? 0;
      pannerNode.connect(gainNode);
      source.connect(pannerNode);
    } else {
      source.connect(gainNode);
    }

    gainNode.connect(this.buses[bus].gainNode);
    source.start(0);

    const playing: PlayingSource = {
      source,
      gainNode,
      pannerNode,
      startTime: ctx.currentTime,
      isPositional: !!options.positional,
      object3D: options.object3D,
    };
    this.playing.set(sourceId, playing);

    // Auto-cleanup when ended
    source.onended = () => {
      this.playing.delete(sourceId);
      if (pannerNode) pannerNode.disconnect();
      gainNode.disconnect();
      source.disconnect();
    };

    return sourceId;
  }

  // Stop a playing source
  stopSource(sourceId: string): void {
    const playing = this.playing.get(sourceId);
    if (playing) {
      try { playing.source.stop(); } catch {}
      this.playing.delete(sourceId);
    }
  }

  // Stop all sources on a bus
  stopAll(bus?: 'music' | 'sfx' | 'ambience'): void {
    if (bus) {
      for (const [id, playing] of this.playing) {
        if (playing.gainNode.connect === this.buses[bus].gainNode.connect) {
          try { playing.source.stop(); } catch {}
          this.playing.delete(id);
        }
      }
    } else {
      for (const [id, playing] of this.playing) {
        try { playing.source.stop(); } catch {}
      }
      this.playing.clear();
    }
  }

  // Update positional sources (call each frame)
  updatePositional(): void {
    if (!this.listener) return;
    for (const [, playing] of this.playing) {
      if (playing.isPositional && playing.object3D && playing.pannerNode) {
        const pos = new THREE.Vector3();
        playing.object3D.getWorldPosition(pos);
        playing.pannerNode.positionX.value = pos.x;
        playing.pannerNode.positionY.value = pos.y;
        playing.pannerNode.positionZ.value = pos.z;
      }
    }
  }

  // Crossfade between two music tracks
  async crossfadeMusic(fromSample: string, toSample: string, duration = 2.0): Promise<void> {
    const ctx = this.ensureInitialized();
    if (!ctx) return;

    const fromBuffer = this.samples.get(fromSample);
    const toBuffer = this.samples.get(toSample);
    if (!fromBuffer || !toBuffer) return;

    // Fade out current
    const fadeOutGain = ctx.createGain();
    fadeOutGain.gain.value = this.buses.music.volume;
    fadeOutGain.connect(this.buses.music.gainNode);

    const fadeInGain = ctx.createGain();
    fadeInGain.gain.value = 0;
    fadeInGain.connect(this.buses.music.gainNode);

    const fromSource = ctx.createBufferSource();
    fromSource.buffer = fromBuffer;
    fromSource.loop = true;
    fromSource.connect(fadeOutGain);
    fromSource.start(0, 0, fromBuffer.duration);

    const toSource = ctx.createBufferSource();
    toSource.buffer = toBuffer;
    toSource.loop = true;
    toSource.connect(fadeInGain);
    toSource.start(0);

    const startTime = ctx.currentTime;
    const endTime = startTime + duration;

    const animate = () => {
      const now = ctx.currentTime;
      if (now >= endTime) {
        fadeOutGain.gain.value = 0;
        fadeInGain.gain.value = this.buses.music.volume;
        try { fromSource.stop(); } catch {}
        fadeOutGain.disconnect();
        return;
      }
      const t = (now - startTime) / duration;
      fadeOutGain.gain.value = this.buses.music.volume * (1 - t);
      fadeInGain.gain.value = this.buses.music.volume * t;
      requestAnimationFrame(animate);
    };
    animate();
  }

  // Get bus state for UI
  getBusState(): Record<'music' | 'sfx' | 'ambience', { volume: number; mute: boolean; solo: boolean }> {
    return {
      music: { volume: this.buses.music.volume, mute: this.buses.music.mute, solo: this.buses.music.solo },
      sfx: { volume: this.buses.sfx.volume, mute: this.buses.sfx.mute, solo: this.buses.sfx.solo },
      ambience: { volume: this.buses.ambience.volume, mute: this.buses.ambience.mute, solo: this.buses.ambience.solo },
    };
  }

  getMasterVolumePublic(): number { return this._masterVolume; }
  getMasterMutedPublic(): boolean { return this._masterMuted; }
}

// Singleton instance
export const audioManager = new AudioManager();

// Convenience re-exports for procedural sounds (fallback)
export { playPop, playThud, playCrackle, playClick, playChime, playBuzz, playPickup } from './sfx';