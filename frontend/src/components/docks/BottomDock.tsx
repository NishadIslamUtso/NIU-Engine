import React, { useEffect, useRef, useState } from 'react';
import { useNiuEngine } from '../../state/useNiuEngine';
import { playPop, playThud, playCrackle, playClick, playChime, playBuzz, playPickup, getSfxVolume, setSfxVolume, isSfxMuted, setSfxMuted } from '../../utils/sfx';

type BottomTab = 'output' | 'debugger' | 'audio' | 'anim' | 'bridge';

export const BottomDock: React.FC<{
  collapsed: boolean;
  onToggleCollapse: () => void;
}> = ({ collapsed, onToggleCollapse }) => {
  const {
    outputLogs,
    causalEvents,
    bridgeStatus,
    probeLocalBridge,
    pullBridgeSnapshot,
    deterministicHash,
    simTick,
    settings,
    runtimeMetrics,
    audioWeather,
    setAudioWeather,
    applyWeatherScrub,
    setActiveWorkspace,
    appendLog,
    ualPreview,
    setUalPreview,
    displayFlags,
    setDisplayFlags,
  } = useNiuEngine();

  const [tab, setTab] = useState<BottomTab>('output');
  const [audioActive, setAudioActive] = useState(false);
  const [masterGain, setMasterGain] = useState(85);
  const [surfGain, setSurfGain] = useState(62);
  const [windGain, setWindGain] = useState(48);
  const [weatherYearsDelta, setWeatherYearsDelta] = useState(1.0);
  const [sfxVolume, setSfxVolumeState] = useState(() => Math.round(getSfxVolume() * 100));
  const [sfxMuted, setSfxMutedState] = useState(() => isSfxMuted());

  const audioCtxRef = useRef<AudioContext | null>(null);
  const surfGainRef = useRef<GainNode | null>(null);
  const windGainRef = useRef<GainNode | null>(null);
  const pannerRef = useRef<StereoPannerNode | null>(null);

  const toggleCoastalAudio = async () => {
    if (audioActive) {
      if (audioCtxRef.current) {
        await audioCtxRef.current.close();
        audioCtxRef.current = null;
      }
      setAudioActive(false);
      appendLog('Audio', 'Stopped procedural Web Audio coastal surf & wind synth', 'info');
      return;
    }

    try {
      const ctx = new window.AudioContext();
      const bufferSize = ctx.sampleRate * 2;
      const noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
      const data = noiseBuffer.getChannelData(0);
      for (let i = 0; i < bufferSize; i++) {
        data[i] = Math.random() * 2 - 1;
      }

      const panner = ctx.createStereoPanner();
      panner.pan.value = audioWeather.listenerPan;
      panner.connect(ctx.destination);

      const surfSrc = ctx.createBufferSource();
      surfSrc.buffer = noiseBuffer;
      surfSrc.loop = true;
      const surfFilter = ctx.createBiquadFilter();
      surfFilter.type = 'lowpass';
      surfFilter.frequency.value = 340;
      const sGain = ctx.createGain();
      sGain.gain.value = (surfGain / 100) * (masterGain / 100) * 0.45;
      surfSrc.connect(surfFilter).connect(sGain).connect(panner);
      surfSrc.start();

      const windSrc = ctx.createBufferSource();
      windSrc.buffer = noiseBuffer;
      windSrc.loop = true;
      const windFilter = ctx.createBiquadFilter();
      windFilter.type = 'bandpass';
      windFilter.frequency.value = 620;
      windFilter.Q.value = 1.6;
      const wGain = ctx.createGain();
      wGain.gain.value = (windGain / 100) * (masterGain / 100) * 0.35;
      windSrc.connect(windFilter).connect(wGain).connect(panner);
      windSrc.start();

      audioCtxRef.current = ctx;
      surfGainRef.current = sGain;
      windGainRef.current = wGain;
      pannerRef.current = panner;
      setAudioActive(true);
      appendLog('Audio', 'Started procedural Web Audio coastal surf & wind synthesis', 'success');
    } catch {
      appendLog('Audio', 'Web Audio initialization blocked by browser autoplay policy', 'warn');
    }
  };

  useEffect(() => {
    if (surfGainRef.current) {
      surfGainRef.current.gain.value = (surfGain / 100) * (masterGain / 100) * 0.45;
    }
    if (windGainRef.current) {
      windGainRef.current.gain.value = (windGain / 100) * (masterGain / 100) * 0.35;
    }
    if (pannerRef.current) {
      pannerRef.current.pan.value = audioWeather.listenerPan;
    }
  }, [masterGain, surfGain, windGain, audioWeather.listenerPan]);

  useEffect(() => {
    return () => {
      if (audioCtxRef.current) {
        audioCtxRef.current.close().catch(() => {});
      }
    };
  }, []);

  return (
    <footer className="flex h-full select-none flex-col border-t border-outline-variant bg-surface-container-low">
      {/* Console Body ABOVE the Godot-4 bottom tab bar */}
      {!collapsed && (
        <div className="flex flex-1 flex-col gap-gutter-2xs overflow-y-auto bg-surface-container-lowest p-gutter-sm font-mono text-mono-sm">
          {tab === 'output' &&
            outputLogs.slice(-30).map((log) => (
              <p
                key={log.id}
                className={
                  log.level === 'error'
                    ? 'text-error'
                    : log.level === 'warn'
                      ? 'text-warning'
                      : log.level === 'success'
                        ? 'text-primary'
                        : 'text-on-surface-variant'
                }
              >
                [{log.time}] [{log.source}] {log.message}
              </p>
            ))}

          {tab === 'debugger' && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-gutter-sm text-on-surface">
                <div className="flex flex-wrap items-center gap-x-gutter-md gap-y-1">
                  <span>Frame: {runtimeMetrics.frameMs.toFixed(1)} ms</span>
                  <span className="text-success">Core: {runtimeMetrics.simTickMs.toFixed(2)} ms</span>
                  <span className="text-primary">Render: {runtimeMetrics.renderMs.toFixed(2)} ms</span>
                  <span className="text-tertiary">
                    Terrain Vol: {runtimeMetrics.terrainVolumeM3.toFixed(0)} m³
                  </span>
                  <span className="text-success">
                    Conservation: {runtimeMetrics.conservationDeltaKg.toFixed(6)} kg
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveWorkspace('debugger')}
                  className="rounded-xs bg-primary-container px-gutter-sm py-0.5 font-label text-label-sm text-on-primary-container"
                >
                  Open Debugger
                </button>
              </div>
              {causalEvents.slice(0, 4).map((ev, idx) => (
                <div
                  key={idx}
                  className={
                    ev.severity === 'warn'
                      ? 'text-warning'
                      : ev.severity === 'success'
                        ? 'text-success'
                        : 'text-primary'
                  }
                >
                  [Tick {ev.tick}] {ev.type} @ {ev.target} &lt;- {ev.cause}
                </div>
              ))}
            </>
          )}

          {tab === 'audio' && (
            <div className="flex flex-col gap-gutter-xs">
              <div className="flex flex-wrap items-center justify-between gap-gutter-md">
                <div className="flex flex-wrap items-center gap-gutter-md">
                  <span className="text-primary">Audio Buses (Spatial Preview)</span>
                  <label className="flex items-center gap-1 text-on-surface-variant">
                    Master{' '}
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={masterGain}
                      onChange={(e) => setMasterGain(Number(e.target.value))}
                      className="w-16 accent-primary"
                    />
                  </label>
                  <label className="flex items-center gap-1 text-on-surface-variant">
                    Surf{' '}
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={surfGain}
                      onChange={(e) => setSurfGain(Number(e.target.value))}
                      className="w-16 accent-primary"
                    />
                  </label>
                  <label className="flex items-center gap-1 text-on-surface-variant">
                    Wind{' '}
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={windGain}
                      onChange={(e) => setWindGain(Number(e.target.value))}
                      className="w-16 accent-primary"
                    />
                  </label>
                  <label className="flex items-center gap-1 text-on-surface-variant">
                    Pan ({audioWeather.listenerPan.toFixed(2)}){' '}
                    <input
                      type="range"
                      min={-1}
                      max={1}
                      step={0.05}
                      value={audioWeather.listenerPan}
                      onChange={(e) =>
                        setAudioWeather((a: any) => ({ ...a, listenerPan: Number(e.target.value) }))
                      }
                      className="w-16 accent-primary"
                    />
                  </label>
                </div>
                <div className="flex items-center gap-gutter-sm">
                  <button
                    type="button"
                    onClick={toggleCoastalAudio}
                    className={`rounded-xs px-gutter-sm py-0.5 font-label text-label-sm ${
                      audioActive
                        ? 'bg-error-container text-on-error-container'
                        : 'bg-primary-container text-on-primary-container'
                    }`}
                  >
                    {audioActive ? 'Mute Synth' : 'Play Surf Audio'}
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-gutter-md border-t border-outline-variant pt-gutter-2xs">
                <span className="text-on-surface-variant">Event SFX (procedural synth):</span>
                <button type="button" onClick={() => playPop()} className="rounded-xs border border-outline-variant bg-surface-container-high px-gutter-xs py-0.5 font-label text-label-sm text-on-surface hover:border-primary">Pop</button>
                <button type="button" onClick={() => playThud()} className="rounded-xs border border-outline-variant bg-surface-container-high px-gutter-xs py-0.5 font-label text-label-sm text-on-surface hover:border-primary">Thud</button>
                <button type="button" onClick={() => playCrackle()} className="rounded-xs border border-outline-variant bg-surface-container-high px-gutter-xs py-0.5 font-label text-label-sm text-on-surface hover:border-primary">Crackle</button>
                <button type="button" onClick={() => playClick()} className="rounded-xs border border-outline-variant bg-surface-container-high px-gutter-xs py-0.5 font-label text-label-sm text-on-surface hover:border-primary">Click</button>
                <button type="button" onClick={() => playChime()} className="rounded-xs border border-outline-variant bg-surface-container-high px-gutter-xs py-0.5 font-label text-label-sm text-on-surface hover:border-primary">Chime</button>
                <button type="button" onClick={() => playBuzz()} className="rounded-xs border border-outline-variant bg-surface-container-high px-gutter-xs py-0.5 font-label text-label-sm text-on-surface hover:border-primary">Buzz</button>
                <button type="button" onClick={() => playPickup()} className="rounded-xs border border-outline-variant bg-surface-container-high px-gutter-xs py-0.5 font-label text-label-sm text-on-surface hover:border-primary">Pickup</button>
                <label className="flex items-center gap-1 text-on-surface-variant">
                  SFX volume{' '}
                  <input
                    aria-label="SFX volume"
                    type="range" min={0} max={100} value={sfxVolume}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      setSfxVolumeState(v);
                      setSfxVolume(v / 100);
                    }}
                    className="w-20 accent-primary"
                  />
                  <span className="tabular-nums">{sfxVolume}%</span>
                </label>
                <label className="flex items-center gap-1 text-on-surface-variant">
                  <input
                    aria-label="Mute SFX"
                    type="checkbox" checked={sfxMuted}
                    onChange={(e) => {
                      setSfxMutedState(e.target.checked);
                      setSfxMuted(e.target.checked);
                    }}
                    className="accent-primary"
                  />
                  Mute SFX
                </label>
                <span className="text-on-surface-variant">Spawn/delete play these automatically.</span>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-gutter-sm border-t border-outline-variant pt-gutter-2xs">
                <div className="flex flex-wrap items-center gap-gutter-md">
                  <span className="text-tertiary">Coastal Weather &amp; Aging Scrubber</span>
                  <label className="flex items-center gap-1 text-on-surface-variant">
                    Tide ({audioWeather.tideOffsetM >= 0 ? '+' : ''}
                    {audioWeather.tideOffsetM.toFixed(2)}m)
                    <input
                      type="range"
                      min={-0.6}
                      max={0.8}
                      step={0.05}
                      value={audioWeather.tideOffsetM}
                      onChange={(e) =>
                        setAudioWeather((a: any) => ({ ...a, tideOffsetM: Number(e.target.value) }))
                      }
                      className="w-20 accent-primary"
                    />
                  </label>
                  <label className="flex items-center gap-1 text-on-surface-variant">
                    +Years ({weatherYearsDelta.toFixed(1)}y)
                    <input
                      type="range"
                      min={0}
                      max={5}
                      step={0.5}
                      value={weatherYearsDelta}
                      onChange={(e) => setWeatherYearsDelta(Number(e.target.value))}
                      className="w-20 accent-primary"
                    />
                  </label>
                </div>
                <button
                  type="button"
                  onClick={() => applyWeatherScrub(weatherYearsDelta, audioWeather.tideOffsetM)}
                  className="rounded-xs border border-primary/50 bg-surface-container-high px-gutter-sm py-0.5 font-label text-label-sm text-primary hover:bg-secondary-container"
                >
                  Apply Tide &amp; Exposure
                </button>
              </div>
            </div>
          )}

          {tab === 'anim' && (
            <div className="flex flex-wrap items-center justify-between gap-gutter-sm text-on-surface">
              <div className="flex flex-wrap items-center gap-gutter-sm">
                <span className="text-primary">Live Skeletons:</span>
                <span className="text-on-surface-variant">
                  Humans {displayFlags.skelHumans !== false ? 'ON' : 'OFF'} · Livestock {displayFlags.skelLivestock !== false ? 'ON' : 'OFF'} · Wildlife {displayFlags.skelWildlife !== false ? 'ON' : 'OFF'} · Small {displayFlags.skelSmallAnimals ? 'ON' : 'OFF'}
                </span>
                <button
                  type="button"
                  onClick={() => setDisplayFlags((f) => ({ ...f, skelHumans: true, skelLivestock: true, skelWildlife: true, skelSelectedOnly: false }))}
                  className="rounded-xs border border-outline-variant bg-surface-container-high px-gutter-xs py-0.5 font-label text-label-sm hover:border-primary"
                >
                  All On
                </button>
                <button
                  type="button"
                  onClick={() => setDisplayFlags((f) => ({ ...f, skelHumans: false, skelLivestock: false, skelWildlife: false, skelSmallAnimals: false }))}
                  className="rounded-xs border border-outline-variant bg-surface-container-high px-gutter-xs py-0.5 font-label text-label-sm text-error hover:border-error"
                >
                  All Off
                </button>
                <span className="text-on-surface-variant">
                  UAL Preview: <strong className="text-primary">{ualPreview.clip ?? 'Auto AI'}</strong>
                </span>
                {ualPreview.clip && (
                  <button
                    type="button"
                    onClick={() => setUalPreview((p) => ({ ...p, clip: null, scrub: null }))}
                    className="rounded-xs border border-outline-variant bg-surface-container-high px-gutter-xs py-0.5 font-label text-label-sm hover:border-primary"
                  >
                    Restore Auto AI
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() => setActiveWorkspace('animate')}
                className="rounded-xs bg-primary-container px-gutter-sm py-0.5 font-label text-label-sm text-on-primary-container"
              >
                Open Animate Lab →
              </button>
            </div>
          )}

          {tab === 'bridge' && (
            <>
              <div className="flex items-center justify-between gap-gutter-sm border-b border-outline-variant pb-gutter-2xs">
                <div className="flex items-center gap-gutter-sm">
                  <span
                    className={`rounded-xs px-1.5 py-0.5 ${
                      bridgeStatus.mode === 'Embedded Core'
                        ? 'bg-success-container text-on-success-container'
                        : 'bg-surface-container-high text-on-surface-variant'
                    }`}
                  >
                    {bridgeStatus.mode}
                  </span>
                  <span className="text-on-surface-variant">
                    Target: <span className="text-on-surface">{bridgeStatus.endpoint}</span>
                  </span>
                </div>
                <div className="flex items-center gap-gutter-xs">
                  <button
                    type="button"
                    onClick={() => probeLocalBridge()}
                    className="rounded-xs bg-primary-container px-gutter-sm py-0.5 font-label text-label-sm text-on-primary-container"
                  >
                    Connect Rust Bridge
                  </button>
                  <button
                    type="button"
                    onClick={() => pullBridgeSnapshot()}
                    className="rounded-xs border border-outline-variant bg-surface-container-high px-gutter-sm py-0.5 font-label text-label-sm text-on-surface hover:border-primary"
                  >
                    Pull Snapshot
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveWorkspace('agent')}
                    className="rounded-xs border border-outline-variant bg-surface-container px-gutter-xs py-0.5 font-label text-label-sm text-primary hover:border-primary"
                  >
                    Agent Bridge
                  </button>
                </div>
              </div>
              <div className="text-success">
                [bridge] Ready · Scene hash: {deterministicHash} · Tick {simTick} · Seed:{' '}
                {settings.splitMixSeed} (SplitMix)
              </div>
              {bridgeStatus.lastError && (
                <div className="text-tertiary">{bridgeStatus.lastError}</div>
              )}
            </>
          )}
        </div>
      )}

      {/* Godot-4 Bottom Tab Bar */}
      <div className="flex h-7 shrink-0 items-center justify-between border-t border-outline-variant bg-surface-container-low px-gutter-sm">
        <div className="toolbar-scroll flex min-w-0 items-center gap-gutter-xs overflow-x-auto">
          {(
            [
              ['output', 'Output'],
              ['debugger', 'Debugger'],
              ['audio', 'Audio'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                setTab(id);
                if (collapsed) onToggleCollapse();
              }}
              className={`shrink-0 whitespace-nowrap px-gutter-sm py-gutter-2xs font-label text-label-sm ${
                tab === id && !collapsed
                  ? 'bg-surface-container-high text-primary'
                  : 'text-on-surface-variant hover:text-on-surface'
              }`}
            >
              {label}
            </button>
          ))}
          <button
            type="button"
            onClick={() => {
              setTab('anim');
              if (collapsed) onToggleCollapse();
            }}
            className={`shrink-0 whitespace-nowrap px-gutter-sm py-gutter-2xs font-label text-label-sm ${
              tab === 'anim' && !collapsed
                ? 'bg-surface-container-high text-primary'
                : 'text-on-surface-variant hover:text-on-surface'
            }`}
          >
            Animation
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('bridge');
              if (collapsed) onToggleCollapse();
            }}
            className={`px-gutter-sm py-gutter-2xs font-label text-label-sm ${
              tab === 'bridge' && !collapsed
                ? 'bg-surface-container-high text-primary'
                : 'text-on-surface-variant hover:text-on-surface'
            }`}
          >
            Engine ({bridgeStatus.mode === 'Embedded Core' ? 'Live' : 'Local'})
          </button>
        </div>

        <button
          type="button"
          onClick={onToggleCollapse}
          aria-label="Toggle bottom console"
          className="text-on-surface-variant hover:text-on-surface"
        >
          <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
            {collapsed ? 'keyboard_arrow_up' : 'keyboard_arrow_down'}
          </span>
        </button>
      </div>
    </footer>
  );
};
