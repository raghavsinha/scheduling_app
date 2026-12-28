import { useEffect, useId, useRef, useState, type MouseEvent } from 'react';
import { flushSync } from 'react-dom';

export type Theme = 'light' | 'dark';
const KEY = 'theme';
/** How long the switch animates (the page reveal and the sun/moon icon; keep in step with styles.css). */
export const THEME_ANIMATION_MS = 500;
/** Presses are ignored until the animation is over, plus a little. */
export const THEME_LOCK_MS = THEME_ANIMATION_MS + 300;

const prefers = (query: string) => window.matchMedia?.(query).matches ?? false;
const current = (): Theme => (document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light');

/** The saved choice, else the device's. Applied before the first render so nothing flashes. */
export function applyInitialTheme() {
  const saved = localStorage.getItem(KEY);
  document.documentElement.dataset.theme = saved === 'dark' || saved === 'light' ? saved : prefers('(prefers-color-scheme: dark)') ? 'dark' : 'light';
}

/** The top bar's light/dark switch. The icon morphs between sun and moon; the page reveals the new theme in a circle from the button. */
export function ThemeToggle() {
  const [theme, setTheme] = useState<Theme>(current);
  const [locked, setLocked] = useState(false);
  const lock = useRef<number>(undefined);
  const mask = useId();
  useEffect(() => () => window.clearTimeout(lock.current), []);

  const toggle = (event: MouseEvent<HTMLButtonElement>) => {
    if (lock.current !== undefined) return;
    setLocked(true);
    lock.current = window.setTimeout(() => { lock.current = undefined; setLocked(false); }, THEME_LOCK_MS);
    const next: Theme = theme === 'dark' ? 'light' : 'dark';
    const root = document.documentElement;
    const swap = () => {
      root.dataset.theme = next;
      localStorage.setItem(KEY, next);
      flushSync(() => setTheme(next));
    };
    if (prefers('(prefers-reduced-motion: reduce)')) return swap();
    if (document.startViewTransition) {
      const box = event.currentTarget.getBoundingClientRect();
      const x = box.left + box.width / 2, y = box.top + box.height / 2;
      root.style.setProperty('--theme-x', `${x}px`);
      root.style.setProperty('--theme-y', `${y}px`);
      root.style.setProperty('--theme-r', `${Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y))}px`);
      document.startViewTransition(swap);
    } else {
      // No View Transitions (older Safari, Firefox): fade the colours instead.
      root.classList.add('theme-fade');
      swap();
      window.setTimeout(() => root.classList.remove('theme-fade'), THEME_ANIMATION_MS);
    }
  };

  return (
    <button type="button" className="theme-toggle" aria-label="Dark mode" aria-pressed={theme === 'dark'} aria-disabled={locked}
      title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'} onClick={toggle}>
      <svg className="theme-icon" viewBox="0 0 24 24" width="20" height="20" aria-hidden>
        <mask id={mask}>
          <rect width="24" height="24" fill="white" />
          <circle className="theme-bite" cx="33" cy="3" r="9" fill="black" />
        </mask>
        <g mask={`url(#${mask})`}><circle className="theme-core" cx="12" cy="12" r="5" fill="currentColor" /></g>
        <g className="theme-rays" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          {[0, 45, 90, 135, 180, 225, 270, 315].map((a) => <line key={a} x1="12" y1="2.5" x2="12" y2="4.5" transform={`rotate(${a} 12 12)`} />)}
        </g>
      </svg>
    </button>
  );
}
