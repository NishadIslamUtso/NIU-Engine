import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import React from 'react';

// Mock the niu engine context so components render in isolation
vi.mock('../../../state/useNiuEngine', () => ({
  useNiuEngine: vi.fn(),
}));

import { useNiuEngine } from '../../../state/useNiuEngine';
import { EmotionWorkspace } from '../EmotionWorkspace';
import { BodilyWorkspace } from '../BodilyWorkspace';

const mockUseNiuEngine = useNiuEngine as ReturnType<typeof vi.fn>;

const mockContext = {
  world: { entities: [] },
  selectedEntity: null,
  runBridgeCommands: vi.fn().mockResolvedValue([{ ok: true, output: 'ok: agent 1 emotions: (none)' }]),
  notify: vi.fn(),
};

describe('EmotionWorkspace', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseNiuEngine.mockReturnValue(mockContext as any);
  });

  it('renders without crashing', () => {
    const { container } = render(<EmotionWorkspace />);
    expect(container.textContent).toContain('Agent Emotions');
    expect(container.textContent).toContain('Select an agent to view emotions');
  });

  it('shows no emotions when agent selected but none exist', async () => {
    mockContext.world = { entities: [{ id: '1', partKind: 'agent', name: 'Test Agent' }] } as any;
    const { container } = render(<EmotionWorkspace />);
    const select = screen.getByRole('combobox') as HTMLSelectElement;
    fireEvent.change(select, { target: { value: '1' } });
    await vi.waitFor(() => {
      expect(container.textContent).toContain('No emotions');
    });
  });

  it('calls runBridgeCommands when agent selected from dropdown', async () => {
    mockContext.world = { entities: [{ id: '1', partKind: 'agent', name: 'Test Agent' }] } as any;
    render(<EmotionWorkspace />);
    const select = screen.getByRole('combobox') as HTMLSelectElement;
    fireEvent.change(select, { target: { value: '1' } });
    await vi.waitFor(() => {
      expect(mockContext.runBridgeCommands).toHaveBeenCalled();
    });
  });

  it('parses emotion rows from bridge output', async () => {
    mockContext.runBridgeCommands = vi.fn().mockResolvedValue([{
      ok: true,
      output: 'ok: agent 1 emotions: anger v=0.8 i=0.6 hl=100tgt=ent_5 | fear v=0.4 i=0.3 hl=50tgt=none',
    }]);
    mockContext.world = { entities: [{ id: '1', partKind: 'agent', name: 'Test Agent' }] } as any;
    render(<EmotionWorkspace />);
    const select = screen.getByRole('combobox') as HTMLSelectElement;
    fireEvent.change(select, { target: { value: '1' } });
    await vi.waitFor(() => {
      expect(document.body.textContent).toContain('anger');
    });
    expect(document.body.textContent).toContain('fear');
  });
});

describe('BodilyWorkspace', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseNiuEngine.mockReturnValue(mockContext as any);
  });

  it('renders without crashing', () => {
    const { container } = render(<BodilyWorkspace />);
    expect(container.textContent).toContain('Bodily State');
  });

  it('displays bodily state section', () => {
    const { container } = render(<BodilyWorkspace />);
    expect(container.textContent).toMatch(/hunger|thirst|sleep|willpower|injury|blood/i);
  });
});
