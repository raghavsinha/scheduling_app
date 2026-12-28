import { act, fireEvent, render, screen } from '@testing-library/react';
import { applyInitialTheme, ThemeToggle, THEME_ANIMATION_MS, THEME_LOCK_MS } from './theme';

const theme = () => document.documentElement.dataset.theme;

describe('dark mode', () => {
  beforeEach(() => { localStorage.clear(); delete document.documentElement.dataset.theme; });
  afterEach(() => vi.useRealTimers());

  it('starts from the saved choice, else light when the device has no preference', () => {
    applyInitialTheme();
    expect(theme()).toBe('light');
    localStorage.setItem('theme', 'dark');
    applyInitialTheme();
    expect(theme()).toBe('dark');
  });

  it('switches and remembers, ignoring presses until the animation is over plus a buffer', () => {
    vi.useFakeTimers();
    applyInitialTheme();
    render(<ThemeToggle />);
    const button = screen.getByRole('button', { name: 'Dark mode' });
    expect(THEME_LOCK_MS).toBeGreaterThan(THEME_ANIMATION_MS);

    fireEvent.click(button);
    expect(theme()).toBe('dark');
    expect(localStorage.getItem('theme')).toBe('dark');
    expect(button).toHaveAttribute('aria-pressed', 'true');
    expect(button).toHaveAttribute('aria-disabled', 'true');

    fireEvent.click(button); // mid-animation: ignored
    act(() => { vi.advanceTimersByTime(THEME_LOCK_MS - 1); });
    fireEvent.click(button); // still within the buffer: ignored
    expect(theme()).toBe('dark');

    act(() => { vi.advanceTimersByTime(1); });
    expect(button).toHaveAttribute('aria-disabled', 'false');
    fireEvent.click(button);
    expect(theme()).toBe('light');
    expect(button).toHaveAttribute('aria-pressed', 'false');
  });
});
