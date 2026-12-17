import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useChanged, useUnread } from '../lib/useUnread.js';
import { Dialog, SideRail, type RailItem } from './ui.js';

afterEach(cleanup);

function Harness({ tabs }: { tabs: RailItem[] }) {
  const [open, setOpen] = useState<string | undefined>('a');
  return <SideRail side="left" label="Panels" items={tabs} open={open} onOpen={setOpen} />;
}

describe('SideRail', () => {
  const tabs: RailItem[] = [
    { id: 'a', label: 'Alpha', content: <input aria-label="Draft" /> },
    {
      id: 'b',
      label: 'Beta',
      badges: [
        { count: 3, label: 'unread messages' },
        { count: 0, label: 'unread whispers', tone: 'violet' },
      ],
      content: <p>Beta content</p>,
    },
    { id: 'c', label: 'Gamma', badges: [{ count: 1, label: 'new', tone: 'dot' }], content: null },
  ];

  it('shows one drawer at a time and keeps the others mounted', () => {
    render(<Harness tabs={tabs} />);
    const draft = screen.getByRole('textbox', { name: 'Draft' });
    fireEvent.change(draft, { target: { value: 'hello' } });
    expect(screen.queryByRole('tabpanel', { name: /Beta/ })).toBeNull();

    fireEvent.click(screen.getByRole('tab', { name: /Beta/ }));
    expect(screen.getByRole('tabpanel', { name: /Beta/ }).textContent).toContain('Beta content');
    expect(screen.queryByRole('textbox', { name: 'Draft' })).toBeNull();

    fireEvent.click(screen.getByRole('tab', { name: 'Alpha' }));
    expect((screen.getByRole('textbox', { name: 'Draft' }) as HTMLInputElement).value).toBe(
      'hello',
    );
  });

  it('closes the drawer from its tab or close button', () => {
    render(<Harness tabs={tabs} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Alpha' }));
    expect(screen.queryByRole('tabpanel')).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: 'Alpha' }));
    fireEvent.click(screen.getByRole('button', { name: 'Close Alpha' }));
    expect(screen.queryByRole('tabpanel')).toBeNull();
  });

  it('labels badges and skips empty ones', () => {
    render(<Harness tabs={tabs} />);
    expect(screen.getByRole('tab', { name: 'Beta, 3 unread messages' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Gamma, new' })).toBeTruthy();
  });

  it('moves focus between tabs with the arrow keys', () => {
    render(<Harness tabs={tabs} />);
    fireEvent.keyDown(screen.getByRole('tab', { name: 'Alpha' }), { key: 'ArrowUp' });
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: /Gamma/ }));
  });

  it('drags movable drawers by their header, kept on screen, and resets on double-click', () => {
    render(<Harness tabs={[{ ...tabs[0]!, movable: true }]} />);
    const panel = screen.getByRole('tabpanel', { name: 'Alpha' });
    const handle = screen.getByTestId('drag-a');
    fireEvent.pointerDown(handle, { button: 0, pointerId: 1, clientX: 10, clientY: 10 });
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: -500, clientY: 40 });
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 60, clientY: 40 });
    fireEvent.pointerUp(handle, { pointerId: 1 });
    expect(panel.style.transform).toBe('translate(50px, 30px)');

    // jsdom reports the panel at 0,0, so dragging up or left is clamped to the screen edge.
    fireEvent.pointerDown(handle, { button: 0, pointerId: 1, clientX: 0, clientY: 0 });
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: -500, clientY: -500 });
    fireEvent.pointerUp(handle, { pointerId: 1 });
    expect(panel.style.transform).toBe('translate(50px, 30px)');

    fireEvent.doubleClick(handle);
    expect(panel.style.transform).toBe('');
  });

  it('does not drag fixed drawers', () => {
    render(<Harness tabs={tabs} />);
    expect(screen.queryByTestId('drag-a')).toBeNull();
  });
});

describe('Dialog', () => {
  it('focuses the close button and closes on Escape or backdrop click', () => {
    const onClose = vi.fn();
    render(
      <Dialog title="Players" onClose={onClose}>
        <p>Body</p>
      </Dialog>,
    );
    const dialog = screen.getByRole('dialog', { name: 'Players' });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close' }));
    fireEvent.mouseDown(dialog);
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.mouseDown(dialog.parentElement!);
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});

describe('useUnread', () => {
  it('counts items that arrive while inactive', () => {
    const { result, rerender } = renderHook(({ total, active }) => useUnread(total, active), {
      initialProps: { total: 2, active: false },
    });
    expect(result.current).toBe(0);
    rerender({ total: 5, active: false });
    expect(result.current).toBe(3);
    act(() => rerender({ total: 5, active: true }));
    expect(result.current).toBe(0);
    act(() => rerender({ total: 6, active: false }));
    expect(result.current).toBe(1);
    act(() => rerender({ total: 0, active: false }));
    act(() => rerender({ total: 1, active: false }));
    expect(result.current).toBe(1);
  });
});

describe('useChanged', () => {
  it('flags a changed key until the view is active', () => {
    const { result, rerender } = renderHook(({ k, active }) => useChanged(k, active), {
      initialProps: { k: 'night:1', active: false },
    });
    expect(result.current).toBe(false);
    rerender({ k: 'day:1', active: false });
    expect(result.current).toBe(true);
    act(() => rerender({ k: 'day:1', active: true }));
    act(() => rerender({ k: 'day:1', active: false }));
    expect(result.current).toBe(false);
  });
});
