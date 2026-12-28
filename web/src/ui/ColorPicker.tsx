import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { hexToRgb, hslToRgb, rgbToHex, rgbToHslKeeping, type Hsl, type Rgb } from '@/lib/colour';
import { Banner, Button, Modal } from './index';

/**
 * A colour picker popup with three ways to choose, all kept in step: a square (hue across, brightness down,
 * with a saturation slider under it), RGB and HSL number boxes, and a hex box. A long bar shows the colour.
 */
export function ColorPicker({ label, value, onSave, onCancel, saving, error }: {
  label: string; value: string; onSave: (hex: string) => void; onCancel: () => void; saving?: boolean; error?: string;
}) {
  const [hsl, setHsl] = useState<Hsl>(() => rgbToHslKeeping(hexToRgb(value) ?? { r: 128, g: 128, b: 128 }, { h: 0, s: 0, l: 50 }));
  const rgb = hslToRgb(hsl);
  const hex = rgbToHex(rgb);
  const fromRgb = (next: Rgb) => setHsl((prev) => rgbToHslKeeping(next, prev));
  const set = (k: keyof Hsl, n: number) => setHsl((prev) => ({ ...prev, [k]: n }));

  return (
    <Modal label={label} onClose={onCancel}>
      <div className="stack color-picker">
        <h2>{label}</h2>
        <HueLightSquare hsl={hsl} onChange={(h, l) => setHsl((prev) => ({ ...prev, h, l }))} />
        <label className="cp-sat">
          <span className="small">Saturation</span>
          <input type="range" min={0} max={100} value={Math.round(hsl.s)} aria-label="Saturation" onChange={(e) => set('s', Number(e.target.value))}
            style={{ background: `linear-gradient(to right, hsl(${hsl.h} 0% ${hsl.l}%), hsl(${hsl.h} 100% ${hsl.l}%))` }} />
        </label>
        <div className="cp-fields">
          <fieldset className="plain cp-group"><legend className="small">RGB</legend>
            <NumberBox label="Red" value={rgb.r} max={255} onChange={(r) => fromRgb({ ...rgb, r })} />
            <NumberBox label="Green" value={rgb.g} max={255} onChange={(g) => fromRgb({ ...rgb, g })} />
            <NumberBox label="Blue" value={rgb.b} max={255} onChange={(b) => fromRgb({ ...rgb, b })} />
          </fieldset>
          <fieldset className="plain cp-group"><legend className="small">HSL</legend>
            <NumberBox label="Hue" value={Math.round(hsl.h)} max={359} onChange={(h) => set('h', h)} />
            <NumberBox label="Saturation %" value={Math.round(hsl.s)} max={100} onChange={(s) => set('s', s)} />
            <NumberBox label="Lightness %" value={Math.round(hsl.l)} max={100} onChange={(l) => set('l', l)} />
          </fieldset>
          <HexBox value={hex} onChange={fromRgb} />
        </div>
        <div className="cp-bar" role="img" aria-label={`Chosen colour ${hex}`} style={{ background: hex }} />
        {error && <Banner tone="error">{error}</Banner>}
        <div className="row">
          <Button variant="primary" disabled={saving} onClick={() => onSave(hex)}>Save</Button>
          <Button variant="link" onClick={onCancel}>Cancel</Button>
        </div>
      </div>
    </Modal>
  );
}

/** Hue left to right, lightness top (white) to bottom (black), at the current saturation. Drag, click, or use the arrow keys (Shift for bigger steps). */
function HueLightSquare({ hsl, onChange }: { hsl: Hsl; onChange: (h: number, l: number) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const pick = (e: PointerEvent) => {
    const r = box.current!.getBoundingClientRect();
    const x = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y = Math.min(1, Math.max(0, (e.clientY - r.top) / r.height));
    onChange(Math.min(359, x * 360), 100 - y * 100);
  };
  const key = (e: KeyboardEvent) => {
    const step = e.shiftKey ? 10 : 1;
    const moves: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] };
    const m = moves[e.key];
    if (!m) return;
    e.preventDefault();
    onChange((hsl.h + m[0] + 360) % 360, Math.min(100, Math.max(0, hsl.l + m[1])));
  };
  const hues = Array.from({ length: 7 }, (_, i) => `hsl(${i * 60} ${hsl.s}% 50%)`).join(', ');
  return (
    <div ref={box} className="cp-square" tabIndex={0} role="slider" aria-label="Hue and brightness"
      aria-valuetext={`Hue ${Math.round(hsl.h)}, lightness ${Math.round(hsl.l)}%`} aria-valuenow={Math.round(hsl.h)} aria-valuemin={0} aria-valuemax={359}
      style={{ background: `linear-gradient(to bottom, #fff, rgb(255 255 255 / 0) 50%, rgb(0 0 0 / 0) 50%, #000), linear-gradient(to right, ${hues})` }}
      onPointerDown={(e) => { e.currentTarget.setPointerCapture?.(e.pointerId); pick(e); }}
      onPointerMove={(e) => { if (e.buttons) pick(e); }} onKeyDown={key}>
      <span className="cp-marker" style={{ left: `${(hsl.h / 360) * 100}%`, top: `${100 - hsl.l}%` }} />
    </div>
  );
}

/** A number box that lets you type freely; each valid number (0–max) applies at once, and it tidies up when you leave it. */
function NumberBox({ label, value, max, onChange }: { label: string; value: number; max: number; onChange: (n: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <label className="cp-num">
      <span className="small">{label.replace(' %', '')}</span>
      <input className="input" inputMode="numeric" aria-label={label} value={draft ?? String(value)}
        onChange={(e) => {
          setDraft(e.target.value);
          const n = Number(e.target.value);
          if (/^\d+$/.test(e.target.value.trim()) && n <= max) onChange(n);
        }}
        onBlur={() => setDraft(null)} />
    </label>
  );
}

function HexBox({ value, onChange }: { value: string; onChange: (rgb: Rgb) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const bad = draft !== null && !hexToRgb(draft);
  return (
    <label className="cp-num cp-hex">
      <span className="small">Hex</span>
      <input className="input" aria-label="Hex" aria-invalid={bad || undefined} spellCheck={false} value={draft ?? value}
        // Six digits apply as you type; a three-digit short code only once you leave the box (it's also the start of a six-digit one).
        onChange={(e) => { setDraft(e.target.value); const rgb = hexToRgb(e.target.value); if (rgb && e.target.value.replace('#', '').trim().length === 6) onChange(rgb); }}
        onBlur={(e) => { const rgb = hexToRgb(e.target.value); if (rgb) onChange(rgb); setDraft(null); }} />
    </label>
  );
}
