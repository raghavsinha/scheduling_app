import { useId } from 'react';

export type TabIconName = 'shifts' | 'covers' | 'availability' | 'notifications' | 'settings' | 'staff';

/**
 * The phone tab bar's icons. Each plays its animation (styles.css, `.tab-icon.play`) when tapped:
 * `play` counts taps, and changing it remounts the SVG so the animation restarts on every tap.
 */
export function TabIcon({ name, play }: { name: TabIconName; play: number }) {
  const clip = useId();
  return (
    <svg key={play} className={`icon tab-icon ${name}${play ? ' play' : ''}`} viewBox="0 0 24 24" width="20" height="20" aria-hidden
      fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      {name === 'notifications' && (
        <g className="bell">
          <path d="M18 16v-5a6 6 0 0 0-12 0v5l-2 2h16z" />
          <path className="clapper" d="M10 21a2 2 0 0 0 4 0" />
        </g>
      )}
      {name === 'availability' && (
        <g className="face">
          <circle cx="12" cy="12" r="9" />
          <line className="hand-h" x1="12" y1="12" x2="12" y2="7.5" />
          <line className="hand-m" x1="12" y1="12" x2="15.5" y2="12" />
        </g>
      )}
      {name === 'covers' && (
        <>
          <clipPath id={clip}><rect x="1" y="1" width="22" height="22" /></clipPath>
          <g clipPath={`url(#${clip})`}>
            {/* Each arrow has copies trailing behind it, one icon-width apart, that slide into its place. */}
            <g className="track right">
              {[0, -20, -40, -60].map((x) => <path key={x} transform={`translate(${x} 0)`} d="M4 8h14M14 4l4 4-4 4" />)}
            </g>
            <g className="track left">
              {[0, 20, 40, 60].map((x) => <path key={x} transform={`translate(${x} 0)`} d="M20 16H6M10 12l-4 4 4 4" />)}
            </g>
          </g>
        </>
      )}
      {name === 'shifts' && (
        <g className="cal">
          <rect x="3" y="5" width="18" height="16" rx="2" />
          <path d="M3 10h18M8 3v4M16 3v4" />
          {[[7.5, 14], [12, 14], [16.5, 14], [7.5, 17.5], [12, 17.5], [16.5, 17.5]].map(([x, y]) => (
            <circle key={`${x}-${y}`} className="cell" cx={x} cy={y} r="1" fill="currentColor" stroke="none" />
          ))}
        </g>
      )}
      {name === 'staff' && (
        <g className="people">
          <circle className="head-a" cx="9" cy="8" r="3" />
          <path className="body-a" d="M3.5 20a5.5 5.5 0 0 1 11 0" />
          <circle className="head-b" cx="17" cy="9" r="2.5" />
          <path className="body-b" d="M15 14.2a4.5 4.5 0 0 1 6.5 4.3" />
        </g>
      )}
      {name === 'settings' && (
        <g className="gear">
          <circle cx="12" cy="12" r="6.5" />
          <circle cx="12" cy="12" r="2.5" />
          {[0, 45, 90, 135, 180, 225, 270, 315].map((a) => <line key={a} x1="12" y1="2.5" x2="12" y2="5.5" transform={`rotate(${a} 12 12)`} />)}
        </g>
      )}
    </svg>
  );
}
