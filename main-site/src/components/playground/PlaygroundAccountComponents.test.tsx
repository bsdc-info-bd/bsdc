import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Sketch } from '@/lib/opportunities/opportunity-types';
import PlaygroundSaveButton from './PlaygroundSaveButton';
import PlaygroundSavedSketches from './PlaygroundSavedSketches';

const account = vi.hoisted(() => ({
  sketches: [] as Sketch[],
  isSaving: false,
  save: vi.fn(),
  remove: vi.fn(),
}));

vi.mock('@/hooks/use-opportunities', () => ({
  usePlayground: () => ({
    sketches: account.sketches,
    isLoading: false,
    save: account.save,
    remove: account.remove,
    isSaving: account.isSaving,
  }),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const sketch: Sketch = {
  id: 'sketch-1',
  title: 'Saved scratchpad',
  language: 'javascript',
  code: 'console.log(1)',
  isPublic: false,
  updatedAt: '2026-12-01T12:00:00.000Z',
};

beforeEach(() => {
  account.sketches = [];
  account.isSaving = false;
  account.save.mockReset();
  account.remove.mockReset();
});

describe('playground account-only features', () => {
  it('saves the current sketch and reports its id to the editor', async () => {
    account.save.mockResolvedValue(sketch);
    const onSaved = vi.fn();

    render(
      <PlaygroundSaveButton
        title="  My scratchpad  "
        language="javascript"
        code="console.log(1)"
        onSaved={onSaved}
      />,
    );

    fireEvent.click(screen.getByRole('button'));

    await vi.waitFor(() => {
      expect(account.save).toHaveBeenCalledWith({
        title: 'My scratchpad',
        language: 'javascript',
        code: 'console.log(1)',
      });
      expect(onSaved).toHaveBeenCalledWith('sketch-1');
    });
  });

  it('loads a saved sketch into the editor and removes it on request', () => {
    account.sketches = [sketch];
    const onSelect = vi.fn();

    render(<PlaygroundSavedSketches onSelect={onSelect} />);

    expect(screen.getByText('Saved scratchpad')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Saved scratchpad/ }));
    expect(onSelect).toHaveBeenCalledWith(sketch);

    fireEvent.click(screen.getAllByRole('button')[1]!);
    expect(account.remove).toHaveBeenCalledWith('sketch-1');
  });

  it('renders no saved-sketch section for an empty account list', () => {
    render(<PlaygroundSavedSketches onSelect={vi.fn()} />);
    expect(screen.queryByRole('region', { name: 'my-sketches' })).not.toBeInTheDocument();
  });
});
