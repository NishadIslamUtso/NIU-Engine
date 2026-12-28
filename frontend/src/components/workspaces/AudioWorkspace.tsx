import React, { useEffect, useState } from 'react';
import { useNiuEngine } from '../../state/useNiuEngine';
import { PanelResizeRail } from '../ui/PanelResizeRail';
import { audioManager } from '../../utils/audioManager';
import { KENNEY_ESSENTIAL_MANIFEST } from '../../data/kenneyAudioManifest';
import { SubLabNav } from './SubLabNav';

export const AudioWorkspace: React.FC = () => {
  const { notify, selectedEntity, addEntityComponent } = useNiuEngine();
  const [sidebarWidth, setSidebarWidth] = useState(280);
  const [initialized, setInitialized] = useState(false);
  const [loading, setLoading] = useState(false);
  const [activeTab, setActiveTab] = useState<'mixer' | 'samples' | 'positional'>('samples');
  const [posSample, setPosSample] = useState('kenney_rpg_crackle');
  const [, forceTick] = useState(0);
  const syncAudioUi = () => forceTick((n) => n + 1);

  const busState = audioManager.getBusState();
  const masterVolume = audioManager.getMasterVolumePublic();
  const masterMuted = audioManager.getMasterMutedPublic();

  useEffect(() => {
    if (!initialized) {
      // Initialize audio manager lazily - it will create AudioContext on first use
      setInitialized(true);
      // Load essential Kenney samples
      loadEssentialSamples();
    }
  }, [initialized]);

  const loadEssentialSamples = async () => {
    setLoading(true);
    try {
      await audioManager.loadManifest(KENNEY_ESSENTIAL_MANIFEST);
      notify('Loaded Kenney CC0 audio samples', 'success');
    } catch (e) {
      notify('Failed to load some audio samples', 'warn');
    }
    setLoading(false);
  };

  const handleMasterVolumeChange = (v: number) => {
    audioManager.setMasterVolume(v);
    syncAudioUi();
  };

  const handleMasterMuteToggle = () => {
    audioManager.setMasterMuted(!masterMuted);
    syncAudioUi();
  };

  const handleBusVolumeChange = (bus: 'music' | 'sfx' | 'ambience', v: number) => {
    audioManager.setBusVolume(bus, v);
    syncAudioUi();
  };

  const handleBusMuteToggle = (bus: 'music' | 'sfx' | 'ambience') => {
    const state = busState[bus];
    audioManager.setBusMuted(bus, !state.mute);
    syncAudioUi();
  };

  const handleBusSoloToggle = (bus: 'music' | 'sfx' | 'ambience') => {
    const state = busState[bus];
    audioManager.setBusSolo(bus, !state.solo);
    syncAudioUi();
  };

  const playTestSound = (sampleName: string, bus: 'music' | 'sfx' | 'ambience') => {
    audioManager.playSample(sampleName, bus, { volume: busState[bus].volume });
  };

  const playProceduralSound = (sound: 'pop' | 'thud' | 'crackle' | 'click' | 'chime' | 'buzz' | 'pickup') => {
    // These are from sfx.ts - procedural fallback
    const fn = {
      pop: () => import('../../utils/sfx').then(m => m.playPop()),
      thud: () => import('../../utils/sfx').then(m => m.playThud()),
      crackle: () => import('../../utils/sfx').then(m => m.playCrackle()),
      click: () => import('../../utils/sfx').then(m => m.playClick()),
      chime: () => import('../../utils/sfx').then(m => m.playChime()),
      buzz: () => import('../../utils/sfx').then(m => m.playBuzz()),
      pickup: () => import('../../utils/sfx').then(m => m.playPickup()),
    }[sound];
    if (fn) fn();
  };

  const sampleCategories = {
    'UI Sounds': ['kenney_ui_button', 'kenney_ui_hover', 'kenney_ui_select', 'kenney_ui_confirm', 'kenney_ui_cancel', 'kenney_ui_error', 'kenney_ui_success', 'kenney_ui_notification'],
    'RPG Sounds': ['kenney_rpg_pop', 'kenney_rpg_thud', 'kenney_rpg_crackle', 'kenney_rpg_click', 'kenney_rpg_chime', 'kenney_rpg_buzz', 'kenney_rpg_pickup', 'kenney_rpg_sword_swing', 'kenney_rpg_sword_hit', 'kenney_rpg_magic_cast', 'kenney_rpg_heal', 'kenney_rpg_level_up', 'kenney_rpg_coin'],
    'Footsteps': ['kenney_rpg_footstep_grass', 'kenney_rpg_footstep_stone'],
    'Music Jingles': ['kenney_music_peaceful', 'kenney_music_exploration', 'kenney_music_ambient_forest'],
    'Impacts': ['kenney_impact_wood_light', 'kenney_impact_stone_light'],
    'Sci-Fi': ['kenney_scifi_laser', 'kenney_scifi_beep'],
  };

  return (
    <div className="flex h-full w-full min-h-0 flex-col bg-surface-dim select-none">
      <SubLabNav />
      <div className="min-h-0 flex-1 overflow-hidden" style={{ display: 'grid', gridTemplateColumns: `${sidebarWidth}px 8px 1fr` }}>
      {/* Left Sidebar: Sample Library */}
      <aside className="bg-surface-container-low border-r border-outline-variant flex flex-col min-h-0 overflow-hidden">
        <div className="px-gutter-sm py-gutter-xs bg-surface-container-lowest border-b border-outline-variant flex items-center justify-between">
          <span className="font-title text-title-sm text-on-surface">Audio Samples</span>
          <span className="font-mono text-mono-xs text-on-surface-variant">Kenney CC0</span>
        </div>
        <div className="flex-1 overflow-y-auto p-gutter-xs">
          <div className="mb-gutter-sm flex gap-gutter-xs">
            {(['mixer', 'samples', 'positional'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setActiveTab(tab)}
                className={`flex-1 px-gutter-sm py-gutter-xs rounded-xs font-label text-label-sm ${
                  activeTab === tab
                    ? 'bg-secondary-container text-on-secondary-container'
                    : 'text-on-surface-variant hover:bg-surface-container-high'
                }`}
              >
                {tab.charAt(0).toUpperCase() + tab.slice(1)}
              </button>
            ))}
          </div>

          {activeTab === 'mixer' && (
            <div className="space-y-gutter-xs font-mono text-mono-xs text-on-surface-variant">
              <div className="px-gutter-xs">Active Output: <span className={masterMuted ? 'text-error' : 'text-success'}>{masterMuted ? 'MUTED' : 'LIVE'}</span></div>
              <div className="px-gutter-xs">Master Gain: <span className="text-on-surface tabular-nums">{Math.round(masterVolume * 100)}%</span></div>
              {(['music', 'sfx', 'ambience'] as const).map((b) => (
                <div key={b} className="flex items-center justify-between rounded-xs border border-outline-variant bg-surface-container-lowest px-gutter-xs py-1">
                  <span className="capitalize text-on-surface">{b}</span>
                  <span className="tabular-nums text-primary">{Math.round(busState[b].volume * 100)}%{busState[b].mute ? ' [M]' : ''}{busState[b].solo ? ' [S]' : ''}</span>
                </div>
              ))}
            </div>
          )}

          {activeTab === 'samples' && (
            <>
              {loading && (
                <div className="mb-gutter-sm px-gutter-xs py-gutter-2xs bg-tertiary-container text-on-tertiary-container font-mono text-mono-xs">
                  Loading samples...
                </div>
              )}
              {Object.entries(sampleCategories).map(([category, samples]) => (
                <div key={category} className="mb-gutter-sm">
                  <div className="px-gutter-xs py-gutter-2xs font-mono text-mono-xs text-on-surface-variant uppercase tracking-wider">
                    {category}
                  </div>
                  <div className="grid grid-cols-2 gap-gutter-2xs">
                    {samples.map((sample) => (
                      <button
                        key={sample}
                        type="button"
                        onClick={() => playTestSound(sample, 'sfx')}
                        className="text-left px-gutter-xs py-gutter-xs rounded-xs font-mono text-mono-xs text-on-surface hover:bg-surface-container-high truncate"
                        title={sample}
                      >
                        {sample.replace('kenney_', '')}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
              <div className="mt-gutter-sm pt-gutter-sm border-t border-outline-variant">
                <div className="px-gutter-xs py-gutter-2xs font-mono text-mono-xs text-on-surface-variant uppercase tracking-wider">
                  Procedural Fallback
                </div>
                <div className="grid grid-cols-3 gap-gutter-2xs">
                  {(['pop', 'thud', 'crackle', 'click', 'chime', 'buzz', 'pickup'] as const).map((sound) => (
                    <button
                      key={sound}
                      type="button"
                      onClick={() => playProceduralSound(sound)}
                      className="px-gutter-xs py-gutter-xs rounded-xs font-mono text-mono-xs text-on-surface hover:bg-surface-container-high"
                    >
                      {sound}
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}

          {activeTab === 'positional' && (
            <div className="space-y-gutter-sm font-mono text-mono-sm">
              <div className="px-gutter-xs text-on-surface-variant">Positional 3D Audio</div>
              <div className="px-gutter-xs py-gutter-xs bg-surface-container-lowest rounded-xs border border-outline-variant">
                <div className="text-on-surface-variant mb-gutter-xs">Attach audio to entities:</div>
                <div className="flex gap-gutter-xs">
                  <select
                    value={posSample}
                    onChange={(e) => setPosSample(e.target.value)}
                    className="flex-1 bg-surface-container border border-outline-variant rounded-xs px-gutter-xs py-0.5 text-on-surface"
                  >
                    <option value="">Select sample...</option>
                    {Object.values(sampleCategories).flat().map((s) => (
                      <option key={s} value={s}>{s.replace('kenney_', '')}</option>
                    ))}
                  </select>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    if (!selectedEntity || !posSample) {
                      notify('Select an entity and audio sample first', 'warn');
                      return;
                    }
                    addEntityComponent(selectedEntity.id, `audio:${posSample}`);
                    playTestSound(posSample, 'ambience');
                    notify(`Attached ${posSample} to ${selectedEntity.name}`, 'success');
                  }}
                  className="mt-gutter-xs w-full rounded-xs bg-primary-container py-1 font-label text-label-sm text-on-primary-container"
                >
                  Attach to {selectedEntity?.name ?? 'Selected'}
                </button>
                <div className="mt-gutter-xs flex gap-gutter-xs">
                  <button className="flex-1 px-gutter-sm py-gutter-xs rounded-xs bg-primary-container text-on-primary-container">Attach to Selected</button>
                </div>
              </div>
              <div className="px-gutter-xs py-gutter-xs bg-surface-container-lowest rounded-xs border border-outline-variant text-on-surface-variant text-center text-mono-xs">
                Listener follows camera. Panner: HRTF, inverse distance.
              </div>
            </div>
          )}
        </div>
      </aside>

      {/* Sidebar Resize Rail */}
      <PanelResizeRail
        width={sidebarWidth}
        onWidthChange={setSidebarWidth}
        minWidth={200}
        maxWidth={450}
        variant="chevron"
      />

      {/* Main Content: Mixer */}
      <main className="bg-surface-container-lowest p-gutter-lg overflow-y-auto">
        <div className="max-w-4xl">
          <div className="mb-gutter-md">
            <h1 className="font-headline text-headline-md text-on-surface">Audio Mixer</h1>
            <p className="font-body text-body-sm text-on-surface-variant">
              Master bus → Music / SFX / Ambience. Kenney CC0 samples + procedural fallback.
            </p>
          </div>

          {/* Master Bus */}
          <section className="bg-surface-container border border-outline-variant rounded-xs p-gutter-md mb-gutter-md">
            <div className="flex items-center justify-between mb-gutter-sm">
              <span className="font-title text-title-md text-on-surface">Master</span>
              <span className="font-mono text-mono-sm text-primary">OUT</span>
            </div>
            <div className="flex items-center gap-gutter-md">
              <button
                type="button"
                onClick={handleMasterMuteToggle}
                className={`px-gutter-sm py-gutter-xs rounded-xs font-label text-label-sm ${
                  masterMuted
                    ? 'bg-error-container text-on-error-container'
                    : 'bg-surface-container-high text-on-surface'
                }`}
              >
                {masterMuted ? 'MUTED' : 'LIVE'}
              </button>
              <div className="flex-1 flex items-center gap-gutter-sm">
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={masterVolume}
                  onChange={(e) => handleMasterVolumeChange(Number(e.target.value))}
                  className="flex-1 accent-primary"
                />
                <span className="font-mono text-mono-sm text-on-surface-variant w-12 text-right">
                  {Math.round(masterVolume * 100)}%
                </span>
              </div>
            </div>
          </section>

          {/* Bus Strips */}
          <div className="grid gap-gutter-md md:grid-cols-3">
            {(['music', 'sfx', 'ambience'] as const).map((bus) => {
              const state = busState[bus];
              const busColors = {
                music: 'text-tertiary bg-tertiary-container',
                sfx: 'text-primary bg-primary-container',
                ambience: 'text-secondary bg-secondary-container',
              };
              return (
                <section key={bus} className="bg-surface-container border border-outline-variant rounded-xs p-gutter-md flex flex-col">
                  <div className="flex items-center justify-between mb-gutter-sm">
                    <span className={`font-title text-title-md ${busColors[bus]}`}>
                      {bus.charAt(0).toUpperCase() + bus.slice(1)}
                    </span>
                    <div className="flex items-center gap-gutter-xs">
                      <button
                        type="button"
                        onClick={() => handleBusSoloToggle(bus)}
                        className={`px-gutter-xs py-0.5 rounded text-mono-xs ${state.solo ? 'bg-primary text-on-primary' : 'bg-surface-container-high text-on-surface'}`}
                        title="Solo"
                      >
                        S
                      </button>
                      <button
                        type="button"
                        onClick={() => handleBusMuteToggle(bus)}
                        className={`px-gutter-xs py-0.5 rounded text-mono-xs ${state.mute ? 'bg-error-container text-on-error-container' : 'bg-surface-container-high text-on-surface'}`}
                        title="Mute"
                      >
                        M
                      </button>
                    </div>
                  </div>
                  <div className="flex-1 flex flex-col items-center justify-center gap-gutter-sm">
                    <div className={`w-20 h-20 rounded-full border-4 flex items-center justify-center ${busColors[bus]}`}>
                      <span className="font-mono text-title-sm tabular-nums text-on-surface">{Math.round(state.volume * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.01}
                      value={state.volume}
                      onChange={(e) => handleBusVolumeChange(bus, Number(e.target.value))}
                      className="w-full accent-primary"
                    />
                    <button
                      type="button"
                      onClick={() => playTestSound(
                        bus === 'music' ? 'kenney_music_peaceful' :
                        bus === 'sfx' ? 'kenney_rpg_pop' : 'kenney_music_ambient_forest',
                        bus
                      )}
                      className="w-full px-gutter-sm py-gutter-xs rounded-xs bg-surface-container-high border border-outline-variant text-on-surface hover:border-primary font-mono text-mono-sm"
                    >
                      Test {bus}
                    </button>
                  </div>
                </section>
              );
            })}
          </div>

          {/* Crossfade Demo */}
          <section className="mt-gutter-md bg-surface-container border border-outline-variant rounded-xs p-gutter-md">
            <h3 className="font-title text-title-sm text-on-surface mb-gutter-sm">Music Crossfade Demo</h3>
            <div className="flex flex-wrap gap-gutter-sm">
              <button
                type="button"
                onClick={() => audioManager.crossfadeMusic('kenney_music_peaceful', 'kenney_music_exploration', 3)}
                className="px-gutter-md py-gutter-sm rounded-xs bg-primary-container text-on-primary-container font-label text-label-sm"
              >
                Peaceful → Exploration (3s)
              </button>
              <button
                type="button"
                onClick={() => audioManager.crossfadeMusic('kenney_music_exploration', 'kenney_music_ambient_forest', 2)}
                className="px-gutter-md py-gutter-sm rounded-xs bg-tertiary-container text-on-tertiary-container font-label text-label-sm"
              >
                Exploration → Forest (2s)
              </button>
              <button
                type="button"
                onClick={() => audioManager.stopAll('music')}
                className="px-gutter-md py-gutter-sm rounded-xs bg-error-container text-on-error-container font-label text-label-sm"
              >
                Stop Music
              </button>
            </div>
          </section>

          {/* License Notice */}
          <section className="mt-gutter-md bg-tertiary-container border border-tertiary rounded-xs p-gutter-sm">
            <p className="font-body text-body-xs text-on-tertiary-container">
              Samples: <a href="https://kenney.nl/assets" target="_blank" rel="noopener" className="underline">Kenney CC0 Audio Packs</a> — Public domain (CC0 1.0). No attribution required. Commercial use allowed.
            </p>
          </section>
        </div>
      </main>
      </div>
    </div>
  );
};