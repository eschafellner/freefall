import { PATTERN_MIN_POINTS, TACTICAL, patternCell } from '@freefall/shared';
import type { TacticalId } from '@freefall/shared';
import type { PointerCapture } from '../input/DesktopInput.ts';

/**
 * Eingabefeld der Taktikausrüstung (docs/TAKTIKAUSRUESTUNG.md): neun runde Punkte im 3×3-Raster, gezogen wird mit
 * gehaltener LMB. Die Maus ist dabei erfasst (Pointer Lock); das Feld führt einen eigenen Cursor aus den Mausbewegungen.
 * Jeder berührte Punkt kommt ins Muster, auch einer, über den ein schneller Strich nur hinwegfährt (Strecke gegen Kreis).
 * Ausgewertet wird am Server; das Feld zeigt die Rückmeldung.
 *
 * Eigene DOM-Ebene statt React: Der Strich folgt jeder Mausbewegung ohne Rendern der Oberfläche.
 */

/** Seitenlänge des Rasters in CSS-Pixeln, Abstand der Punkte und Trefferradius. */
export const PAD_SIZE = 264;
export const PAD_SPACING = PAD_SIZE / 3;
export const PAD_HIT_RADIUS = 27;
const PAD_DOT_RADIUS = 17;

export interface PadPoint { x: number; y: number }

/** Mittelpunkt eines Punkts (1–9) im Raster. */
export function padPoint(point: number): PadPoint {
  const { col, row } = patternCell(point);
  return { x: (col + .5) * PAD_SPACING, y: (row + .5) * PAD_SPACING };
}

/**
 * Punkte, die die Strecke `from` → `to` neu berührt, in der Reihenfolge entlang der Strecke. Bereits gewählte Punkte
 * zählen nicht noch einmal.
 */
export function strokeHits(from: PadPoint, to: PadPoint, visited: readonly number[], radius = PAD_HIT_RADIUS): number[] {
  const dx = to.x - from.x, dy = to.y - from.y;
  const length2 = dx * dx + dy * dy;
  const hits: { point: number; t: number }[] = [];
  for (let point = 1; point <= 9; point++) {
    if (visited.includes(point)) continue;
    const center = padPoint(point);
    const t = length2 ? Math.max(0, Math.min(1, ((center.x - from.x) * dx + (center.y - from.y) * dy) / length2)) : 0;
    const x = from.x + dx * t - center.x, y = from.y + dy * t - center.y;
    if (x * x + y * y <= radius * radius) hits.push({ point, t });
  }
  return hits.sort((a, b) => a.t - b.t).map(({ point }) => point);
}

export interface PadEntry {
  readonly id: TacticalId;
  readonly name: string;
  readonly pattern: readonly number[];
  readonly ready: boolean;
  /** "bereit", "1:12", "×2", "keine Ladung" … */
  readonly status: string;
}

const SVG = 'http://www.w3.org/2000/svg';
const svg = <K extends keyof SVGElementTagNameMap>(tag: K, attributes: Record<string, string | number> = {}): SVGElementTagNameMap[K] => {
  const element = document.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, String(value));
  return element;
};

/** Kleines Musterbild für die Geräteliste. */
function miniPattern(pattern: readonly number[]): SVGSVGElement {
  const size = 42, step = size / 3;
  const root = svg('svg', { viewBox: `0 0 ${size} ${size}`, class: 'tactical-mini', 'aria-hidden': 'true' });
  for (let point = 1; point <= 9; point++) {
    const { col, row } = patternCell(point);
    root.append(svg('circle', { cx: (col + .5) * step, cy: (row + .5) * step, r: 2.6, class: pattern.includes(point) ? 'on' : '' }));
  }
  const points = pattern.map((point) => { const { col, row } = patternCell(point); return `${(col + .5) * step},${(row + .5) * step}`; });
  root.append(svg('polyline', { points: points.join(' ') }));
  const [first] = pattern;
  if (first) {
    const { col, row } = patternCell(first);
    root.append(svg('circle', { cx: (col + .5) * step, cy: (row + .5) * step, r: 4.4, class: 'start' }));
  }
  return root;
}

export class TacticalPad implements PointerCapture {
  readonly root = document.createElement('div');
  /** Muster beim Loslassen (mindestens zwei Punkte; ein Klick zählt nicht). */
  onSubmit: (pattern: number[]) => void = () => {};
  private readonly dots: SVGCircleElement[] = [];
  private readonly path = svg('polyline', { class: 'tactical-path' });
  private readonly live = svg('line', { class: 'tactical-live' });
  private readonly cursor = svg('circle', { class: 'tactical-cursor', r: 5 });
  private readonly list = document.createElement('ul');
  private readonly message = document.createElement('p');
  private readonly grid: SVGSVGElement;
  private readonly hint: HTMLElement;
  private position: PadPoint = { x: PAD_SIZE / 2, y: PAD_SIZE / 2 };
  private pattern: number[] = [];
  private drawing = false;
  private pending = false;
  private clearAt = 0;
  private entriesKey = '';
  /** Mausbewegung → Cursor (CSS-Pixel je Mauspixel). */
  sensitivity = 1;

  constructor(parent: HTMLElement) {
    this.root.className = 'tactical-pad';
    this.root.hidden = true;
    this.root.setAttribute('role', 'dialog');
    this.root.setAttribute('aria-label', 'Taktikausrüstung');
    const head = document.createElement('header');
    head.innerHTML = '<span class="signal"></span> Taktikausrüstung';
    const hint = document.createElement('small');
    hint.className = 'tactical-hint';
    this.grid = svg('svg', { viewBox: `0 0 ${PAD_SIZE} ${PAD_SIZE}`, class: 'tactical-grid', width: PAD_SIZE, height: PAD_SIZE });
    for (let point = 1; point <= 9; point++) {
      const { x, y } = padPoint(point);
      const ring = svg('circle', { cx: x, cy: y, r: PAD_DOT_RADIUS, class: 'tactical-dot' });
      this.dots.push(ring);
      this.grid.append(ring, svg('circle', { cx: x, cy: y, r: 3.5, class: 'tactical-core' }));
    }
    this.grid.append(this.path, this.live, this.cursor);
    this.message.className = 'tactical-message';
    this.message.setAttribute('role', 'status');
    this.list.className = 'tactical-list';
    const body = document.createElement('div');
    body.className = 'tactical-body';
    const field = document.createElement('div');
    field.className = 'tactical-field';
    field.append(this.grid, this.message);
    body.append(field, this.list);
    this.root.append(head, body, hint);
    this.hint = hint;
    parent.append(this.root);
  }

  get open(): boolean { return !this.root.hidden; }
  get points(): readonly number[] { return this.pattern; }

  show(hint: string): void {
    this.root.hidden = false;
    this.hint.textContent = hint;
    this.position = { x: PAD_SIZE / 2, y: PAD_SIZE / 2 };
    this.reset();
    this.say('');
  }

  hide(): void {
    this.root.hidden = true;
    this.drawing = this.pending = false;
  }

  private reset(): void {
    this.pattern = [];
    this.drawing = false;
    this.pending = false;
    this.clearAt = 0;
    this.root.classList.remove('pending', 'rejected');
    this.render();
  }

  private say(text: string, tone: 'error' | 'info' = 'info'): void {
    this.message.textContent = text;
    this.message.className = `tactical-message ${tone}`;
  }

  move(dx: number, dy: number): void {
    if (!this.open) return;
    const from = this.position;
    const to = {
      x: Math.max(0, Math.min(PAD_SIZE, from.x + dx * this.sensitivity)),
      y: Math.max(0, Math.min(PAD_SIZE, from.y + dy * this.sensitivity)),
    };
    this.position = to;
    if (this.drawing) this.pattern.push(...strokeHits(from, to, this.pattern));
    this.render();
  }

  down(): void {
    if (!this.open || this.pending) return;
    if (this.clearAt) this.reset();
    this.drawing = true;
    this.pattern = strokeHits(this.position, this.position, []);
    this.say('');
    this.render();
  }

  up(): void {
    if (!this.drawing) return;
    this.drawing = false;
    if (this.pattern.length < 2) {
      this.reset();
      return;
    }
    if (this.pattern.length < PATTERN_MIN_POINTS) {
      // Der Server prüft trotzdem; das Feld zeigt die Länge schon an.
      this.say(`Mindestens ${PATTERN_MIN_POINTS} Punkte`, 'error');
    }
    this.pending = true;
    this.root.classList.add('pending');
    this.render();
    this.onSubmit([...this.pattern]);
  }

  /** Server lehnt ab: Meldung, Muster kurz rot, dann neu zeichnen. */
  reject(text: string, now: number): void {
    this.pending = false;
    this.root.classList.remove('pending');
    this.root.classList.add('rejected');
    this.clearAt = now + 650;
    this.say(text, 'error');
  }

  /** Je Frame: abgelehnte Muster nach kurzer Zeit löschen. */
  update(now: number): void {
    if (this.clearAt && now >= this.clearAt && !this.drawing) {
      const text = this.message.textContent ?? '';
      this.reset();
      this.message.textContent = text;
    }
  }

  setEntries(entries: readonly PadEntry[]): void {
    const key = entries.map(({ id, status, ready }) => id + status + ready).join('|');
    if (key === this.entriesKey) return;
    this.entriesKey = key;
    this.list.replaceChildren(...entries.map((entry) => {
      const item = document.createElement('li');
      item.className = entry.ready ? 'ready' : 'waiting';
      const name = document.createElement('span');
      name.className = 'tactical-name';
      name.textContent = entry.name;
      const status = document.createElement('b');
      status.textContent = entry.status;
      item.append(miniPattern(entry.pattern), name, status);
      return item;
    }));
  }

  private render(): void {
    const selected = new Set(this.pattern);
    this.dots.forEach((dot, i) => dot.classList.toggle('on', selected.has(i + 1)));
    this.path.setAttribute('points', this.pattern.map((point) => { const { x, y } = padPoint(point); return `${x},${y}`; }).join(' '));
    const last = this.pattern.at(-1);
    if (this.drawing && last) {
      const { x, y } = padPoint(last);
      this.live.setAttribute('x1', String(x));
      this.live.setAttribute('y1', String(y));
      this.live.setAttribute('x2', String(this.position.x));
      this.live.setAttribute('y2', String(this.position.y));
      this.live.style.display = '';
    } else this.live.style.display = 'none';
    this.cursor.setAttribute('cx', String(this.position.x));
    this.cursor.setAttribute('cy', String(this.position.y));
    this.cursor.classList.toggle('drawing', this.drawing);
  }

  dispose(): void { this.root.remove(); }
}

/** Gerätename. */
export const tacticalName = (id: TacticalId): string => TACTICAL[id].displayName;
