import { groundHeight } from '@freefall/shared';
import type { WorldDefinition } from '@freefall/shared';

const canvases = new WeakMap<WorldDefinition, HTMLCanvasElement | null>();
const urls = new WeakMap<WorldDefinition, string>();
/** Auflösung des Geländebilds: 768 px auf 480 m, scharf genug für die Minimap (80 m Radius). */
export const RELIEF_SIZE = 768;

const SOLID = new Set(['rock', 'ice', 'arch-pier', 'arch-span', 'bunker', 'barrier', 'container', 'relay']);

/**
 * Schummerung des Geländes als Bild für die Lagekarte: Höhenstufen, Hangschatten aus Nordwest, Höhenlinien alle
 * 2 m und feste Hindernisse. Bäume nur als zarte Punkte, PoI-Trümmer (`debris`) gar nicht. Einmal je Welt berechnet.
 */
export function reliefCanvas(world: WorldDefinition, size = RELIEF_SIZE): HTMLCanvasElement | null {
  const cached = canvases.get(world);
  if (cached !== undefined) return cached;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const context = canvas.getContext('2d');
  canvases.set(world, context && canvas);
  if (!context) return null;
  const half = world.half;
  const step = half * 2 / size;
  const stride = size + 2;
  const heights = new Float32Array(stride * stride);
  let low = Infinity, high = -Infinity;
  for (let j = 0; j < stride; j++) for (let i = 0; i < stride; i++) {
    const h = groundHeight(world, (i - .5) * step - half, (j - .5) * step - half);
    heights[j * stride + i] = h;
    low = Math.min(low, h);
    high = Math.max(high, h);
  }
  const range = Math.max(1, high - low);
  const image = context.createImageData(size, size);
  // Licht aus Nordwest (−x, −z), leicht von oben.
  const lx = -.55, ly = .64, lz = -.55;
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    const c = (j + 1) * stride + i + 1;
    const h = heights[c];
    const dx = (heights[c + 1] - heights[c - 1]) / (2 * step);
    const dz = (heights[c + stride] - heights[c - stride]) / (2 * step);
    const length = Math.hypot(dx * 2.2, 1, dz * 2.2);
    const shade = Math.max(0, (-dx * 2.2 * lx + ly - dz * 2.2 * lz) / length);
    const t = (h - low) / range;
    const light = .5 + .62 * shade;
    let r = (15 + 22 * t) * light, g = (25 + 26 * t) * light, b = (25 + 18 * t) * light;
    const band = Math.floor(h / 2);
    if (band !== Math.floor(heights[c + 1] / 2) || band !== Math.floor(heights[c + stride] / 2)) { r += 16; g += 20; b += 18; }
    const p = (j * size + i) * 4;
    image.data[p] = r; image.data[p + 1] = g; image.data[p + 2] = b; image.data[p + 3] = 255;
  }
  context.putImageData(image, 0, 0);
  context.setTransform(1 / step, 0, 0, 1 / step, half / step, half / step);
  for (const obstacle of world.obstacles) {
    if (obstacle.kind === 'tree') {
      context.fillStyle = '#4f7a5a40';
      context.beginPath();
      context.arc(obstacle.x, obstacle.z, Math.max(1.6, obstacle.halfX), 0, Math.PI * 2);
      context.fill();
    } else if (SOLID.has(obstacle.kind)) {
      context.fillStyle = obstacle.kind === 'rock' || obstacle.kind === 'ice' ? '#070c0ccc' : '#34423fdd';
      context.beginPath();
      if (obstacle.kind === 'rock' || obstacle.kind === 'ice') context.ellipse(obstacle.x, obstacle.z, obstacle.halfX, obstacle.halfZ, 0, 0, Math.PI * 2);
      else context.rect(obstacle.x - obstacle.halfX, obstacle.z - obstacle.halfZ, obstacle.halfX * 2, obstacle.halfZ * 2);
      context.fill();
    }
  }
  return canvas;
}

/** Dasselbe Bild als URL für das SVG der Tab-Karte. */
export function reliefImage(world: WorldDefinition): string {
  const cached = urls.get(world);
  if (cached !== undefined) return cached;
  const url = reliefCanvas(world)?.toDataURL('image/png') ?? '';
  urls.set(world, url);
  return url;
}
