import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ActionMenu } from './ActionMenu.js';

afterEach(cleanup);

describe('ActionMenu', () => {
  it('opens a menu of actions and closes after choosing one', () => {
    const request = vi.fn();
    render(
      <ActionMenu
        label="Actions for the storyteller"
        items={[
          { label: 'Request private call', onClick: request },
          { label: 'Not now', disabled: true },
        ]}
      >
        <span>Tile</span>
      </ActionMenu>,
    );
    const button = screen.getByRole('button', { name: 'Actions for the storyteller' });
    expect(screen.queryByRole('menu')).toBeNull();
    fireEvent.click(button);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect((screen.getByRole('menuitem', { name: 'Not now' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    fireEvent.click(screen.getByRole('menuitem', { name: 'Request private call' }));
    expect(request).toHaveBeenCalled();
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('closes on Escape and outside clicks', () => {
    render(
      <>
        <ActionMenu label="Menu" items={[{ label: 'Go', onClick: vi.fn() }]}>
          <span>Tile</span>
        </ActionMenu>
        <p>Outside</p>
      </>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    fireEvent.pointerDown(screen.getByText('Outside'));
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('renders just the content without actions', () => {
    render(
      <ActionMenu label="Menu" items={[]}>
        <span>Tile</span>
      </ActionMenu>,
    );
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByText('Tile')).toBeTruthy();
  });
});
