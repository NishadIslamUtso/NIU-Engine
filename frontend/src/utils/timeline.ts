// @ts-nocheck
/** Timeline / Sequencer System
 *  Multi-track timeline for cutscenes with camera, animation, audio, and event tracks.
 *  Supports keyframe editing, clip trimming, and export to GLB with baked animation.
 */

import { RigTrack, RigClip, RigState } from '../types/niu';

export interface TimelineTrack {
  id: string;
  name: string;
  type: 'animation' | 'camera' | 'audio' | 'event' | 'property';
  target: string; // bone ID, camera ID, audio source ID, or property path
  color: string;
  muted: boolean;
  locked: boolean;
  clips: TimelineClip[];
}

export interface TimelineClip {
  id: string;
  trackId: string;
  name: string;
  startTime: number;    // seconds
  endTime: number;      // seconds
  sourceStart: number;  // source clip offset
  duration: number;     // endTime - startTime
  assetId?: string;     // reference to RigClip, audio file, etc.
  assetType?: 'animation' | 'audio' | 'camera' | 'event';
  blendIn: number;      // crossfade at start (seconds)
  blendOut: number;     // crossfade at end (seconds)
  properties: Record<string, any>; // custom properties (event data, camera FOV, etc.)
}

export interface TimelineMarker {
  id: string;
  time: number;
  label: string;
  color: string;
  type: 'bookmark' | 'event' | 'section';
}

export interface TimelineState {
  tracks: TimelineTrack[];
  markers: TimelineMarker[];
  duration: number;        // total timeline duration (seconds)
  currentTime: number;     // playhead position
  playing: boolean;
  fps: number;
  zoom: number;            // pixels per second
  selection: string[];     // selected clip IDs
  loop: boolean;
  loopStart: number;
  loopEnd: number;
}

export interface CameraKeyframe {
  time: number;
  position: [number, number, number];
  rotation: [number, number, number]; // Euler angles
  fov: number;
  orthographic?: boolean;
  orthoSize?: number;
}

export interface AudioKeyframe {
  time: number;
  volume: number;
  pitch: number;
  spatial?: boolean;
}

export interface EventKeyframe {
  time: number;
  eventType: string;
  payload: Record<string, any>;
}

/** Create default timeline state */
export function createTimelineState(fps = 30): TimelineState {
  return {
    tracks: [
      {
        id: 'track_anim_base',
        name: 'Base Animation',
        type: 'animation',
        target: '',
        color: '#9ECAFF',
        muted: false,
        locked: false,
        clips: []
      },
      {
        id: 'track_camera',
        name: 'Camera',
        type: 'camera',
        target: 'main_camera',
        color: '#FFB86B',
        muted: false,
        locked: false,
        clips: []
      },
      {
        id: 'track_audio',
        name: 'Audio',
        type: 'audio',
        target: 'master',
        color: '#6BCB77',
        muted: false,
        locked: false,
        clips: []
      },
      {
        id: 'track_events',
        name: 'Events',
        type: 'event',
        target: 'global',
        color: '#FF6B6B',
        muted: false,
        locked: false,
        clips: []
      }
    ],
    markers: [],
    duration: 30,
    currentTime: 0,
    playing: false,
    fps,
    zoom: 100, // 100px per second
    selection: [],
    loop: false,
    loopStart: 0,
    loopEnd: 30
  };
}

/** Add animation clip to timeline */
export function addAnimationClip(
  state: TimelineState,
  trackId: string,
  rigClip: { id: string; name: string; durationSec: number },
  startTime: number,
  sourceStart = 0
): TimelineState {
  const track = state.tracks.find(t => t.id === trackId);
  if (!track) return state;

  const newClip: TimelineClip = {
    id: `clip_${Date.now()}`,
    trackId,
    name: rigClip.name,
    startTime,
    endTime: startTime + rigClip.durationSec,
    sourceStart,
    duration: rigClip.durationSec,
    assetId: rigClip.id,
    assetType: 'animation',
    blendIn: 0.25,
    blendOut: 0.25,
    properties: {}
  };

  return {
    ...state,
    tracks: state.tracks.map(t => 
      t.id === trackId ? { ...t, clips: [...t.clips, newClip] } : t
    ),
    duration: Math.max(state.duration, newClip.endTime)
  };
}

/** Add camera shot to timeline */
export function addCameraShot(
  state: TimelineState,
  startTime: number,
  duration: number,
  keyframes: CameraKeyframe[]
): TimelineState {
  const track = state.tracks.find(t => t.type === 'camera');
  if (!track) return state;

  const newClip: TimelineClip = {
    id: `clip_${Date.now()}`,
    trackId: track.id,
    name: `Camera Shot ${state.tracks.filter(t => t.type === 'camera')[0]?.clips.length + 1 || 1}`,
    startTime,
    endTime: startTime + duration,
    sourceStart: 0,
    duration,
    assetType: 'camera',
    blendIn: 0.5,
    blendOut: 0.5,
    properties: { keyframes }
  };

  return {
    ...state,
    tracks: state.tracks.map(t => 
      t.id === track.id ? { ...t, clips: [...t.clips, newClip] } : t
    ),
    duration: Math.max(state.duration, newClip.endTime)
  };
}

/** Add audio clip to timeline */
export function addAudioClip(
  state: TimelineState,
  startTime: number,
  audioId: string,
  audioName: string,
  duration: number,
  volume = 1.0
): TimelineState {
  const track = state.tracks.find(t => t.type === 'audio');
  if (!track) return state;

  const newClip: TimelineClip = {
    id: `clip_${Date.now()}`,
    trackId: track.id,
    name: audioName,
    startTime,
    endTime: startTime + duration,
    sourceStart: 0,
    duration,
    assetId: audioId,
    assetType: 'audio',
    blendIn: 0.1,
    blendOut: 0.1,
    properties: { volume, pitch: 1.0, spatial: false }
  };

  return {
    ...state,
    tracks: state.tracks.map(t => 
      t.id === track.id ? { ...t, clips: [...t.clips, newClip] } : t
    ),
    duration: Math.max(state.duration, newClip.endTime)
  };
}

/** Add event trigger to timeline */
export function addEventTrigger(
  state: TimelineState,
  time: number,
  eventType: string,
  payload: Record<string, any>
): TimelineState {
  const track = state.tracks.find(t => t.type === 'event');
  if (!track) return state;

  const newClip: TimelineClip = {
    id: `clip_${Date.now()}`,
    trackId: track.id,
    name: `Event: ${eventType}`,
    startTime: time,
    endTime: time + 0.1, // Events are instantaneous
    sourceStart: 0,
    duration: 0.1,
    assetType: 'event',
    blendIn: 0,
    blendOut: 0,
    properties: { eventType, payload }
  };

  return {
    ...state,
    tracks: state.tracks.map(t => 
      t.id === track.id ? { ...t, clips: [...t.clips, newClip] } : t
    )
  };
}

/** Update timeline playhead */
export function updateTimelineTime(
  state: TimelineState,
  deltaTime: number
): TimelineState {
  if (!state.playing) return state;

  let newTime = state.currentTime + deltaTime;
  
  if (state.loop && newTime >= state.loopEnd) {
    newTime = state.loopStart + (newTime - state.loopEnd);
  } else if (newTime >= state.duration) {
    return { ...state, currentTime: state.duration, playing: false };
  }

  return { ...state, currentTime: newTime };
}

/** Get active clips at current time */
export function getActiveClips(state: TimelineState): TimelineClip[] {
  const active: TimelineClip[] = [];
  
  for (const track of state.tracks) {
    if (track.muted || track.locked) continue;
    
    for (const clip of track.clips) {
      if (state.currentTime >= clip.startTime && state.currentTime < clip.endTime) {
        active.push({ ...clip, trackId: track.id, trackType: track.type, trackColor: track.color });
      }
    }
  }
  
  return active.sort((a, b) => a.startTime - b.startTime);
}

/** Get blended animation tracks from active clips */
export function getBlendedTracks(
  state: TimelineState,
  rigClips: { [id: string]: { tracks?: any; posTracks?: any; durationSec: number } }
): { tracks: any[]; posTracks: any[] } {
  const active = getActiveClips(state);
  const allTracks: any[] = [];
  const allPosTracks: any[] = [];

  for (const clip of active) {
    if (clip.assetType !== 'animation' || !clip.assetId) continue;
    
    const rigClip = rigClips[clip.assetId];
    if (!rigClip) continue;

    // Calculate local time within source clip
    const localTime = state.currentTime - clip.startTime + clip.sourceStart;
    const progress = localTime / (rigClip.durationSec || 1);

    // Blend weight based on crossfade
    const blendInProgress = Math.min(1, (state.currentTime - clip.startTime) / clip.blendIn);
    const blendOutProgress = clip.endTime > clip.startTime 
      ? Math.min(1, (clip.endTime - state.currentTime) / clip.blendOut)
      : 1;
    const weight = Math.min(blendInProgress, blendOutProgress);

    // Add tracks with weight
    if (rigClip.tracks) {
      for (const [key, track] of Object.entries(rigClip.tracks)) {
        allTracks.push({ ...track, weight, clipId: clip.id, target: key });
      }
    }
    if (rigClip.posTracks) {
      for (const [key, track] of Object.entries(rigClip.posTracks)) {
        allPosTracks.push({ ...track, weight, clipId: clip.id, target: key });
      }
    }
  }

  return { tracks: allTracks, posTracks: allPosTracks };
}

/** Export timeline to GLB with baked animation */
export interface GLBExportOptions {
  includeAnimations: boolean;
  includeCameras: boolean;
  includeAudio: boolean;
  includeEvents: boolean;
  sampleRate: number; // samples per second
  optimize: boolean;
}

export async function exportTimelineToGLB(
  state: TimelineState,
  rigState: { bones: any[]; clips: any[] },
  options: GLBExportOptions = {
    includeAnimations: true,
    includeCameras: true,
    includeAudio: false,
    includeEvents: true,
    sampleRate: 30,
    optimize: true
  }
): Promise<ArrayBuffer> {
  // This would use GLTFExporter to bake the timeline
  // For now, return a placeholder
  const json = {
    timeline: {
      duration: state.duration,
      fps: state.fps,
      tracks: state.tracks.map(t => ({
        name: t.name,
        type: t.type,
        clips: t.clips.map(c => ({
          name: c.name,
          startTime: c.startTime,
          endTime: c.endTime,
          assetId: c.assetId,
          assetType: c.assetType,
          properties: c.properties
        }))
      })),
      markers: state.markers
    },
    rig: {
      bones: rigState.bones.map(b => ({ name: b.name, parent: b.parentId })),
      clips: rigState.clips.map(c => ({ name: c.name, duration: c.durationSec }))
    }
  };

  return new TextEncoder().encode(JSON.stringify(json, null, 2)).buffer;
}

/** Import timeline from GLB/JSON */
export function importTimelineFromGLB(data: any): TimelineState {
  const base = createTimelineState();
  
  if (!data.timeline) return base;

  const tracks = data.timeline.tracks?.map((t: any) => ({
    ...t,
    clips: t.clips?.map((c: any) => ({
      ...c,
      id: c.id || `clip_${Date.now()}_${Math.random()}`,
      trackId: t.id
    })) || []
  })) || base.tracks;

  return {
    ...base,
    tracks,
    markers: data.timeline.markers || [],
    duration: data.timeline.duration || base.duration,
    fps: data.timeline.fps || base.fps
  };
}

/** Timeline utility functions */
export function timeToFrame(time: number, fps: number): number {
  return Math.round(time * fps);
}

export function frameToTime(frame: number, fps: number): number {
  return frame / fps;
}

export function formatTimecode(time: number, fps: number): string {
  const totalFrames = Math.floor(time * fps);
  const hours = Math.floor(totalFrames / (fps * 3600));
  const minutes = Math.floor((totalFrames % (fps * 3600)) / (fps * 60));
  const seconds = Math.floor((totalFrames % (fps * 60)) / fps);
  const frames = totalFrames % fps;
  return `${hours.toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}.${frames.toString().padStart(2, '0')}`;
}