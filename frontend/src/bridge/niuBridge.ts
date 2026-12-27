// Renderer-side bridge to the Rust core. This is the ONLY way the editor talks to the world.
//
// Electron mode: preload exposes window.niu (contextBridge, sandbox-safe). Electron main
// (engine/niu-shell/src/main) supervises niu-core.exe over stdio JSON-lines (the protocol
// in ./protocol.ts) and owns native save/open dialogs. Browser preview uses MockBridge.
//
// Mock mode (browser preview only): answers protocol queries with an EMPTY world and
// refuses simulation/edit/save requests with explicit errors. It contains NO physics,
// NO aging, NO terrain generation — preview edits never pretend to be authoritative.

import { CORE_CAPABILITIES, type CoreRequest, type CoreResponse } from './protocol';

export interface NiuBridge {
  readonly kind: 'electron' | 'mock';
  readonly label: string;
  call(req: CoreRequest): Promise<CoreResponse>;
  /** Native save dialog owned by Electron main; sends save_scene to Rust. Mock refuses. */
  saveScene(): Promise<CoreResponse>;
  /** Native open dialog owned by Electron main; sends load_scene to Rust. Mock refuses. */
  loadScenePath(): Promise<CoreResponse>;
}

declare global {
  interface Window {
    niu?: {
      call(req: CoreRequest): Promise<CoreResponse>;
      saveScene(): Promise<CoreResponse>;
      loadScenePath(): Promise<CoreResponse>;
    };
  }
}

const MOCK_NO_CORE =
  'Mock bridge: no Rust world connected. Run the Electron shell with niu-core (stdio) — see FRONTEND_FIXES.md.';

class ElectronBridge implements NiuBridge {
  readonly kind = 'electron' as const;
  readonly label = 'Embedded Core (in-app Rust engine)';
  async call(req: CoreRequest): Promise<CoreResponse> {
    if (!window.niu) throw new Error('Electron preload bridge (window.niu) is not available.');
    return window.niu.call(req);
  }
  async saveScene(): Promise<CoreResponse> {
    if (!window.niu) throw new Error('Electron preload bridge (window.niu) is not available.');
    return window.niu.saveScene();
  }
  async loadScenePath(): Promise<CoreResponse> {
    if (!window.niu) throw new Error('Electron preload bridge (window.niu) is not available.');
    return window.niu.loadScenePath();
  }
}

class MockBridge implements NiuBridge {
  readonly kind = 'mock' as const;
  readonly label = 'Mock Bridge — no Rust world (preview only)';

  async call(req: CoreRequest): Promise<CoreResponse> {
    switch (req.type) {
      case 'hello':
        return { type: 'hello', protocol: 1, engine: 'niu-core (mock)', save_version: 3, scene_version: 2, capabilities: [...CORE_CAPABILITIES] };
      case 'status':
        return { type: 'status', running: false, tick: 0, entities: 0 };
      case 'metrics':
        return { type: 'metrics', frame_time_ms: 0, tick_time_ms: 0, entity_count: 0, tick: 0 };
      case 'ping':
        return { type: 'pong' };
      case 'scene':
        return { type: 'scene', version: 2, tick: 0, entities: [], terrain: [] };
      case 'entities':
        return { type: 'entities', entities: [] };
      case 'tick':
        return { type: 'tick', success: false, ticks: 0, dt: req.dt ?? 0, time_ms: 0, error: MOCK_NO_CORE };
      case 'step':
        return { type: 'step', success: false, time_ms: 0, error: MOCK_NO_CORE };
      case 'play':
        return { type: 'play', success: false, running: false };
      case 'pause':
        return { type: 'pause', success: false, running: false };
      case 'reset':
        return { type: 'reset', success: false };
      case 'command':
        return { type: 'command', success: false, result: null, error: MOCK_NO_CORE };
      case 'save_scene':
        return { type: 'save_scene', success: false, path: null, error: MOCK_NO_CORE };
      case 'load_scene':
        return { type: 'load_scene', success: false, path: null, entities: null, error: MOCK_NO_CORE };
      default:
        return { type: 'error', message: `Mock bridge: unhandled request ${(req as CoreRequest).type}` };
    }
  }

  async saveScene(): Promise<CoreResponse> {
    return { type: 'save_scene', success: false, path: null, error: 'Mock bridge: saving needs the Electron shell (native dialog) + Rust core.' };
  }

  async loadScenePath(): Promise<CoreResponse> {
    return { type: 'load_scene', success: false, path: null, entities: null, error: 'Mock bridge: opening needs the Electron shell (native dialog) + Rust core.' };
  }
}

export function createBridge(): NiuBridge {
  if (typeof window !== 'undefined' && window.niu) return new ElectronBridge();
  return new MockBridge();
}
