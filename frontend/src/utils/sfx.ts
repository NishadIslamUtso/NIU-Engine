// Procedural UI/event SFX synthesized with WebAudio — no sample files.
// Safe to call anywhere: failures (autoplay policy, no audio device)
// are swallowed silently. Master volume + mute persist in localStorage
// and scale every sound below.
let ctx: AudioContext | null = null;

const VOL_KEY = 'niu.sfx.volume';
const MUTE_KEY = 'niu.sfx.muted';

export function getSfxVolume(): number {
  try {
    const raw = localStorage.getItem(VOL_KEY);
    const v = Number(raw);
    return raw !== null && Number.isFinite(v) && v >= 0 && v <= 1 ? v : 0.8;
  } catch {
    return 0.8;
  }
}

export function setSfxVolume(v: number): void {
  try {
    localStorage.setItem(VOL_KEY, String(Math.max(0, Math.min(1, v))));
  } catch {
    /* storage unavailable */
  }
}

export function isSfxMuted(): boolean {
  try {
    return localStorage.getItem(MUTE_KEY) === '1';
  } catch {
    return false;
  }
}

export function setSfxMuted(muted: boolean): void {
  try {
    localStorage.setItem(MUTE_KEY, muted ? '1' : '0');
  } catch {
    /* storage unavailable */
  }
}

/** Effective gain multiplier (0 when muted). */
function vol(): number {
  return isSfxMuted() ? 0 : getSfxVolume();
}

function tone(
  c: AudioContext,
  freqFrom: number,
  freqTo: number,
  peak: number,
  startAt: number,
  dur: number,
  type: OscillatorType = 'sine',
): void {
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freqFrom, startAt);
  o.frequency.exponentialRampToValueAtTime(Math.max(1, freqTo), startAt + dur);
  g.gain.setValueAtTime(peak, startAt);
  g.gain.exponentialRampToValueAtTime(0.001, startAt + dur);
  o.connect(g).connect(c.destination);
  o.start(startAt);
  o.stop(startAt + dur + 0.02);
}

function ac(): AudioContext | null {
  try {
    if (!ctx) {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
    }
    if (ctx.state === 'suspended') void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

function noiseBuffer(c: AudioContext, seconds: number): AudioBuffer {
  const len = Math.max(1, Math.floor(c.sampleRate * seconds));
  const buf = c.createBuffer(1, len, c.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  return buf;
}

/** Short rising blip — entity spawned / success. */
export function playPop(): void {
  const c = ac();
  if (!c || vol() === 0) return;
  try {
    const t = c.currentTime;
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(620, t);
    o.frequency.exponentialRampToValueAtTime(180, t + 0.09);
    g.gain.setValueAtTime(0.12 * vol(), t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.1);
    o.connect(g).connect(c.destination);
    o.start(t);
    o.stop(t + 0.11);
  } catch {
    /* silent */
  }
}

/** Low filtered thud — entity deleted / refusal. */
export function playThud(): void {
  const c = ac();
  if (!c || vol() === 0) return;
  try {
    const t = c.currentTime;
    const src = c.createBufferSource();
    src.buffer = noiseBuffer(c, 0.16);
    const f = c.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 220;
    const g = c.createGain();
    g.gain.setValueAtTime(0.22 * vol(), t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
    src.connect(f).connect(g).connect(c.destination);
    src.start(t);
  } catch {
    /* silent */
  }
}

/** Crackling burst — fire/ignite feedback. */
export function playCrackle(): void {
  const c = ac();
  if (!c || vol() === 0) return;
  try {
    const t = c.currentTime;
    for (let i = 0; i < 3; i++) {
      const src = c.createBufferSource();
      src.buffer = noiseBuffer(c, 0.05);
      const f = c.createBiquadFilter();
      f.type = 'bandpass';
      f.frequency.value = 1800 + Math.random() * 1600;
      f.Q.value = 2;
      const g = c.createGain();
      const start = t + i * 0.07;
      g.gain.setValueAtTime(0.14 * vol(), start);
      g.gain.exponentialRampToValueAtTime(0.001, start + 0.05);
      src.connect(f).connect(g).connect(c.destination);
      src.start(start);
    }
  } catch {
    /* silent */
  }
}

/** Tiny UI click — buttons, toggles, menu picks. */
export function playClick(): void {
  const c = ac();
  if (!c || vol() === 0) return;
  try {
    tone(c, 1400, 900, 0.05 * vol(), c.currentTime, 0.045, 'triangle');
  } catch {
    /* silent */
  }
}

/** Two-note chime — saved / exported / succeeded. */
export function playChime(): void {
  const c = ac();
  if (!c || vol() === 0) return;
  try {
    const t = c.currentTime;
    tone(c, 660, 660, 0.1 * vol(), t, 0.12, 'triangle');
    tone(c, 990, 990, 0.1 * vol(), t + 0.09, 0.18, 'triangle');
  } catch {
    /* silent */
  }
}

/** Low square buzz — refused / error. */
export function playBuzz(): void {
  const c = ac();
  if (!c || vol() === 0) return;
  try {
    tone(c, 160, 120, 0.09 * vol(), c.currentTime, 0.16, 'square');
  } catch {
    /* silent */
  }
}

/** Bright pickup arpeggio — collected / granted item feedback. */
export function playPickup(): void {
  const c = ac();
  if (!c || vol() === 0) return;
  try {
    const t = c.currentTime;
    tone(c, 523, 523, 0.09 * vol(), t, 0.08, 'triangle');
    tone(c, 659, 659, 0.09 * vol(), t + 0.06, 0.08, 'triangle');
    tone(c, 784, 784, 0.1 * vol(), t + 0.12, 0.14, 'triangle');
  } catch {
    /* silent */
  }
}
