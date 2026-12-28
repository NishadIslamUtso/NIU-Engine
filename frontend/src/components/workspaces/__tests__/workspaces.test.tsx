// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import React from 'react';

vi.mock('../../../state/useNiuEngine', () => ({
  useNiuEngine: vi.fn(),
}));

import { useNiuEngine } from '../../../state/useNiuEngine';
import { EmotionWorkspace } from '../EmotionWorkspace';
import { BodilyWorkspace } from '../BodilyWorkspace';

const mockUseNiuEngine = useNiuEngine as ReturnType<typeof vi.fn>;

function makeMockContext(overrides: Record<string, unknown> = {}) {
  return {
    world: { entities: [] },
    selectedEntity: null,
    activeWorkspace: 'emotion',
    setActiveWorkspace: vi.fn(),
    stepSimTicks: vi.fn(),
    runBridgeCommands: vi.fn().mockResolvedValue([{ ok: true, output: 'ok: agent 1 emotions: (none)' }]),
    notify: vi.fn(),
    ...overrides,
  };
}

describe('EmotionWorkspace', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseNiuEngine.mockReturnValue(makeMockContext());
  });
  afterEach(() => cleanup());

  it('renders without crashing', () => {
    const { container } = render(<EmotionWorkspace />);
    expect(container.textContent).toContain('Emotions');
    expect(container.textContent).toContain('No agents in scene');
  });

  it('shows no active emotions message when agent selected but none exist', async () => {
    const ctx = makeMockContext({
      world: { entities: [{ id: '1', partKind: 'agent', name: 'Test Agent' }] },
    });
    mockUseNiuEngine.mockReturnValue(ctx);
    const { container } = render(<EmotionWorkspace />);
    const select = screen.getByLabelText('Select agent') as HTMLSelectElement;
    fireEvent.change(select, { target: { value: '1' } });
    await vi.waitFor(() => {
      expect(container.textContent).toContain('No active emotions yet');
    });
  });

  it('calls runBridgeCommands when agent selected from dropdown', async () => {
    const ctx = makeMockContext({
      world: { entities: [{ id: '1', partKind: 'agent', name: 'Test Agent' }] },
    });
    mockUseNiuEngine.mockReturnValue(ctx);
    render(<EmotionWorkspace />);
    const select = screen.getByLabelText('Select agent') as HTMLSelectElement;
    fireEvent.change(select, { target: { value: '1' } });
    await vi.waitFor(() => {
      expect(ctx.runBridgeCommands).toHaveBeenCalled();
    });
  });

  it('parses emotion rows from bridge output', async () => {
    const runBridgeCommands = vi.fn().mockImplementation(async (cmds: string[]) =>
      cmds.map((c) => {
        if (c.includes('emotions')) {
          return {
            ok: true,
            output: 'ok: agent 1 emotions: anger v=-0.80 i=0.60 hl=100tgt=ent_5 | joy v=0.70 i=0.50 hl=80tgt=none',
          };
        }
        return { ok: true, output: 'ok:' };
      })
    );
    const ctx = makeMockContext({
      runBridgeCommands,
      world: { entities: [{ id: '1', partKind: 'agent', name: 'Test Agent' }] },
    });
    mockUseNiuEngine.mockReturnValue(ctx);
    render(<EmotionWorkspace />);
    const select = screen.getByLabelText('Select agent') as HTMLSelectElement;
    fireEvent.change(select, { target: { value: '1' } });
    await vi.waitFor(() => {
      expect(document.body.textContent).toContain('anger');
    });
    expect(document.body.textContent).toContain('joy');
  });
});

describe('BodilyWorkspace', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseNiuEngine.mockReturnValue(makeMockContext({ activeWorkspace: 'bodily' }));
  });
  afterEach(() => cleanup());

  it('renders without crashing', () => {
    const { container } = render(<BodilyWorkspace />);
    expect(container.textContent).toContain('Bodily');
  });

  it('displays bodily controls and contagion section', () => {
    const { container } = render(<BodilyWorkspace />);
    expect(container.textContent).toMatch(/bodily|contagion|infect|vital/i);
  });
});
