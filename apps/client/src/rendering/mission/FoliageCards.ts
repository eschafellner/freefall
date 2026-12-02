import * as T from 'three';
import { randomSource } from '../environment/noise.ts';

/**
 * Cut-out foliage cards for the near tree crowns: procedural leaf and needle textures with alpha, and crown geometry made
 * of cards around an opaque core. The cards break the silhouette into single leaves and twigs where the old crowns were
 * closed, faceted shells; the core keeps the crown from turning see-through.
 *
 * Each texture is an atlas of two squares: the left one holds a single card (leaf cluster on a twig, or a fir spray with
 * side shoots), the right one a dense, fully covered leaf or needle mass for the core. Colours are light neutral greens;
 * the crown material and the instance colours tint them per biome and tree. Mip levels are built here with the alpha
 * scaled so that each level keeps the coverage of the full-size card (alpha test 0.5): without that, distant crowns
 * would thin out into single specks.
 *
 * Cards are two-sided by duplicated triangles with the same bent normals (pointing out of the crown), so the back of a
 * card is lit like its front instead of like the inside of the crown.
 */

const SIZE = 256;

/** Straight-alpha RGBA buffer, 0…1. */
class Paint {
  readonly data: Float32Array;
  readonly width: number;
  readonly height: number;
  constructor(width: number, height: number, base: readonly [number, number, number]) {
    this.width = width;
    this.height = height;
    this.data = new Float32Array(width * height * 4);
    // Transparent pixels carry the mean colour, so filtering at the card edges does not pull in black.
    for (let i = 0; i < width * height; i++) this.data.set(base, i * 4);
  }

  /** Composites a colour with coverage `alpha` over pixel (x, y). */
  over(x: number, y: number, r: number, g: number, b: number, alpha: number): void {
    if (alpha <= 0 || x < 0 || y < 0 || x >= this.width || y >= this.height) return;
    const i = (y * this.width + x) * 4, d = this.data;
    const below = d[i + 3] * (1 - alpha), out = alpha + below;
    d[i] = (r * alpha + d[i] * below) / out;
    d[i + 1] = (g * alpha + d[i + 1] * below) / out;
    d[i + 2] = (b * alpha + d[i + 2] * below) / out;
    d[i + 3] = out;
  }

  /** Leaf from base (x0, y0) toward `angle`: pointed oval with a midrib, lighter on one half. */
  leaf(x0: number, y0: number, angle: number, length: number, width: number, color: readonly [number, number, number], offsetX = 0): void {
    const cs = Math.cos(angle), sn = Math.sin(angle);
    const reach = length + 2;
    const minX = Math.floor(Math.min(x0, x0 + cs * length) - width), maxX = Math.ceil(Math.max(x0, x0 + cs * length) + width);
    const minY = Math.floor(Math.min(y0, y0 + sn * length) - width), maxY = Math.ceil(Math.max(y0, y0 + sn * length) + width);
    for (let y = minY; y <= maxY; y++) for (let x = minX; x <= maxX; x++) {
      const px = x + .5 - x0, py = y + .5 - y0;
      const along = px * cs + py * sn, across = -px * sn + py * cs;
      if (along < -1 || along > reach) continue;
      const u = Math.max(0, Math.min(1, along / length));
      const half = width * .5 * Math.sin(Math.PI * Math.min(1, u * 1.04)) ** .72 * (1 - .18 * u);
      const coverage = Math.max(0, Math.min(1, half - Math.abs(across) + .5)) * Math.max(0, Math.min(1, along + .5));
      if (coverage <= 0) continue;
      const side = half > 0 ? across / half : 0;
      const rib = Math.abs(across) < .7 && u < .92 ? .8 : 1;
      const shade = (.86 + .14 * side) * (1 - .16 * Math.max(0, Math.abs(side) - .55) / .45) * rib * (.92 + .1 * u);
      this.over(x + offsetX, y, color[0] * shade, color[1] * shade, color[2] * shade, coverage);
    }
  }

  /** Tapered line (twig or needle) from (x0, y0) to (x1, y1), radius r0 → r1. */
  line(x0: number, y0: number, x1: number, y1: number, r0: number, r1: number, color: readonly [number, number, number], offsetX = 0,
    tipShade = 1): void {
    const dx = x1 - x0, dy = y1 - y0, length2 = dx * dx + dy * dy || 1;
    const r = Math.max(r0, r1) + 1;
    for (let y = Math.floor(Math.min(y0, y1) - r); y <= Math.ceil(Math.max(y0, y1) + r); y++) {
      for (let x = Math.floor(Math.min(x0, x1) - r); x <= Math.ceil(Math.max(x0, x1) + r); x++) {
        const px = x + .5 - x0, py = y + .5 - y0;
        const t = Math.max(0, Math.min(1, (px * dx + py * dy) / length2));
        const distance = Math.hypot(px - dx * t, py - dy * t);
        const radius = r0 + (r1 - r0) * t;
        const coverage = Math.max(0, Math.min(1, radius - distance + .5));
        const shade = 1 + (tipShade - 1) * t;
        this.over(x + offsetX, y, color[0] * shade, color[1] * shade, color[2] * shade, coverage);
      }
    }
  }
}

const tone = (random: () => number, base: readonly [number, number, number], spread: number, warm = 0): [number, number, number] => {
  const light = 1 - spread + spread * random();
  const yellow = warm * random();
  return [Math.min(1, base[0] * light + yellow * .16), Math.min(1, base[1] * light + yellow * .08), Math.min(1, base[2] * light)];
};

/** Broadleaf atlas: twig with ~30 leaves (left), dense leaf mass (right). */
function paintLeaves(paint: Paint): void {
  const random = randomSource(9071);
  const base: [number, number, number] = [.82, .9, .66];
  const bark: [number, number, number] = [.42, .36, .28];
  const s = SIZE;
  // Twig from the bottom centre (v = 0 is the bottom of the texture: rows run upward here) with two side twigs.
  const twigs: [number, number, number, number, number][] = [[s * .5, s * .03, s * .5, s * .8, 2.4], [s * .5, s * .3, s * .23, s * .62, 1.4],
    [s * .5, s * .46, s * .78, s * .74, 1.3]];
  for (const [x0, y0, x1, y1, r] of twigs) paint.line(x0, y0, x1, y1, r, r * .45, bark);
  const leaves: [number, number, number, number][] = [];
  for (const [x0, y0, x1, y1] of twigs) {
    const angle = Math.atan2(y1 - y0, x1 - x0);
    const count = x0 === x1 ? 11 : 6;
    for (let i = 0; i < count; i++) {
      const t = .12 + .88 * (i + random() * .5) / count;
      const side = i % 2 ? 1 : -1;
      leaves.push([x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, angle + side * (.55 + random() * .55), s * (.15 + random() * .08) * (1.08 - t * .25)]);
    }
    leaves.push([x1, y1, angle + (random() - .5) * .3, s * (.16 + random() * .05)]);
  }
  // Back to front: lower, larger leaves first.
  leaves.sort((a, b) => b[3] - a[3]);
  for (const [x, y, angle, length] of leaves) paint.leaf(x, y, angle, length, length * (.4 + random() * .1), tone(random, base, .32, .5));
  // Dense mass for the core: overlapping leaves over a dark green ground.
  const ground: [number, number, number] = [.42, .5, .34];
  for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) paint.over(s + x, y, ...ground, 1);
  for (let i = 0; i < 150; i++) {
    const x = random() * s, y = random() * s, length = s * (.1 + random() * .07);
    paint.leaf(x, y, random() * Math.PI * 2, length, length * .45, tone(random, base, .4, .4), s);
  }
}

/** Fir atlas: spray with side shoots and needle pairs (left), dense needle mass (right). */
function paintNeedles(paint: Paint): void {
  const random = randomSource(6151);
  const needle: [number, number, number] = [.7, .86, .78];
  const bark: [number, number, number] = [.36, .3, .25];
  const s = SIZE;
  const shoot = (x0: number, y0: number, angle: number, length: number, width: number, offsetX: number, depth: number) => {
    const x1 = x0 + Math.cos(angle) * length, y1 = y0 + Math.sin(angle) * length;
    paint.line(x0, y0, x1, y1, width, width * .4, bark, offsetX);
    // Needles in pairs along the shoot, shorter toward the tip, angled forward.
    const step = 2.2;
    for (let d = 3; d < length; d += step) {
      const t = d / length;
      const px = x0 + Math.cos(angle) * d, py = y0 + Math.sin(angle) * d;
      const n = s * .095 * (1.05 - t * .5) * (.85 + random() * .3);
      for (const side of [-1, 1]) {
        const a = angle + side * (.95 + random() * .3) - side * .25 * t;
        const color = tone(random, needle, .34);
        paint.line(px, py, px + Math.cos(a) * n, py + Math.sin(a) * n, 1.25, .55, color, offsetX, .82);
      }
    }
    if (depth > 0) {
      for (let i = 0; i < 4; i++) {
        const t = .18 + i * .17 + random() * .05;
        const side = i % 2 ? 1 : -1;
        shoot(x0 + Math.cos(angle) * length * t, y0 + Math.sin(angle) * length * t, angle + side * (.62 + random() * .2),
          length * (.5 - t * .32), width * .55, offsetX, depth - 1);
      }
    }
  };
  shoot(s * .5, s * .02, Math.PI / 2, s * .9, 2.2, 0, 1);
  const ground: [number, number, number] = [.3, .4, .36];
  for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) paint.over(s + x, y, ...ground, 1);
  for (let i = 0; i < 26; i++) shoot(random() * s, random() * s, random() * Math.PI * 2, s * (.25 + random() * .2), 1.4, s, 0);
}

/** Box-filtered mip chain; alpha scaled per level to keep the card's coverage at the alpha test (0.5). */
function mipChain(paint: Paint): { data: Uint8Array; width: number; height: number }[] {
  const levels: { data: Float32Array; width: number; height: number }[] = [{ data: paint.data, width: paint.width, height: paint.height }];
  while (levels.at(-1)!.width > 1 || levels.at(-1)!.height > 1) {
    const { data, width, height } = levels.at(-1)!;
    const w = Math.max(1, width >> 1), h = Math.max(1, height >> 1);
    const next = new Float32Array(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (const [ox, oy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
        const sx = Math.min(width - 1, x * 2 + ox), sy = Math.min(height - 1, y * 2 + oy);
        const i = (sy * width + sx) * 4, alpha = data[i + 3];
        // Premultiplied average (colour of transparent pixels only where nothing covers).
        r += data[i] * (alpha + .002); g += data[i + 1] * (alpha + .002); b += data[i + 2] * (alpha + .002); a += alpha + .002;
      }
      const i = (y * w + x) * 4;
      next[i] = r / a; next[i + 1] = g / a; next[i + 2] = b / a; next[i + 3] = (a - .008) / 4;
    }
    levels.push({ data: next, width: w, height: h });
  }
  const coverage = (data: Float32Array, scale: number) => {
    let covered = 0;
    for (let i = 3; i < data.length; i += 4) if (data[i] * scale >= .5) covered++;
    return covered / (data.length / 4);
  };
  const target = coverage(levels[0].data, 1);
  return levels.map(({ data, width, height }, level) => {
    let scale = 1;
    if (level > 0 && width >= 4) {
      let low = .5, high = 4;
      for (let i = 0; i < 14; i++) {
        const mid = (low + high) / 2;
        if (coverage(data, mid) < target) low = mid; else high = mid;
      }
      scale = (low + high) / 2;
    }
    const out = new Uint8Array(width * height * 4);
    for (let i = 0; i < width * height; i++) {
      out[i * 4] = Math.round(Math.min(1, data[i * 4]) * 255);
      out[i * 4 + 1] = Math.round(Math.min(1, data[i * 4 + 1]) * 255);
      out[i * 4 + 2] = Math.round(Math.min(1, data[i * 4 + 2]) * 255);
      out[i * 4 + 3] = Math.round(Math.min(1, data[i * 4 + 3] * scale) * 255);
    }
    return { data: out, width, height };
  });
}

export type FoliageKind = 'leaves' | 'needles';

const textures = new Map<FoliageKind, T.DataTexture>();

/** Shared atlas per kind, built once per session (the crowns of every planet use it; never disposed with a mission). */
export function foliageTexture(kind: FoliageKind): T.DataTexture {
  let texture = textures.get(kind);
  if (texture) return texture;
  const paint = new Paint(SIZE * 2, SIZE, kind === 'leaves' ? [.7, .78, .56] : [.5, .64, .58]);
  if (kind === 'leaves') paintLeaves(paint); else paintNeedles(paint);
  const mipmaps = mipChain(paint);
  texture = new T.DataTexture(mipmaps[0].data, SIZE * 2, SIZE, T.RGBAFormat);
  texture.mipmaps = mipmaps as unknown as T.DataTexture['mipmaps'];
  texture.generateMipmaps = false;
  texture.minFilter = T.LinearMipmapLinearFilter;
  texture.magFilter = T.LinearFilter;
  texture.colorSpace = T.SRGBColorSpace;
  texture.anisotropy = 4;
  texture.name = 'foliage:' + kind;
  texture.needsUpdate = true;
  textures.set(kind, texture);
  return texture;
}

/** Coverage of the single card (left half of the atlas), for tests. */
export function foliageCoverage(kind: FoliageKind): number {
  const texture = foliageTexture(kind);
  const { data, width, height } = texture.image as { data: Uint8Array; width: number; height: number };
  let covered = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width / 2; x++) if (data[(y * width + x) * 4 + 3] >= 128) covered++;
  return covered / (width / 2 * height);
}

/** Crown geometry in the making: positions, bent normals, atlas UVs and vertex colours. */
class Crown {
  readonly positions: number[] = [];
  readonly normals: number[] = [];
  readonly uvs: number[] = [];
  readonly colors: number[] = [];
  readonly indices: number[] = [];

  vertex(p: T.Vector3, n: T.Vector3, u: number, v: number, light: number): number {
    this.positions.push(p.x, p.y, p.z);
    this.normals.push(n.x, n.y, n.z);
    this.uvs.push(u, v);
    this.colors.push(light * .94, light, light * .92);
    return this.positions.length / 3 - 1;
  }

  /** A card as a strip of rows (left/right point pairs from base to tip), both sides, UV in the left half of the atlas. */
  card(rows: readonly (readonly [T.Vector3, T.Vector3])[], normal: (p: T.Vector3) => T.Vector3, light: (p: T.Vector3) => number): void {
    for (const back of [false, true]) {
      const first = this.positions.length / 3;
      for (const [i, [left, right]] of rows.entries()) {
        const v = i / (rows.length - 1);
        this.vertex(left, normal(left), 0, v, light(left));
        this.vertex(right, normal(right), .5, v, light(right));
      }
      for (let i = 0; i < rows.length - 1; i++) {
        const a = first + i * 2, b = a + 1, c = a + 2, d = a + 3;
        if (back) this.indices.push(a, b, c, b, d, c); else this.indices.push(a, c, b, b, c, d);
      }
    }
  }

  geometry(): T.BufferGeometry {
    const geometry = new T.BufferGeometry();
    geometry.setAttribute('position', new T.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute('normal', new T.Float32BufferAttribute(this.normals, 3));
    geometry.setAttribute('uv', new T.Float32BufferAttribute(this.uvs, 2));
    geometry.setAttribute('color', new T.Float32BufferAttribute(this.colors, 3));
    geometry.setIndex(this.indices);
    geometry.computeBoundingSphere();
    return geometry;
  }
}

/**
 * Broadleaf crown cluster in unit size (radius ~1, flattened like `broadleafCrown`): a dark leafy core and ~46 leaf
 * cards around it, twigs pointing out of the crown. Normals bend outward from the centre (soft foliage light).
 */
export function broadleafCardCrown(): T.BufferGeometry {
  const random = randomSource(51713);
  const crown = new Crown();
  const squash = .86;
  const outward = (p: T.Vector3) => new T.Vector3(p.x, (p.y + .25) / squash, p.z).normalize().multiplyScalar(.78).add(new T.Vector3(0, .22, 0)).normalize();
  const light = (inner: number) => (p: T.Vector3) => (.6 + .4 * Math.min(1, Math.max(0, p.y * .5 + .55))) * inner;
  // Core: noisy lobe with the dense leaf texture wrapped around it (right half of the atlas).
  const core = new T.IcosahedronGeometry(.64, 2);
  const corePosition = core.getAttribute('position');
  const first = crown.positions.length / 3;
  const p = new T.Vector3();
  for (let i = 0; i < corePosition.count; i++) {
    p.fromBufferAttribute(corePosition, i);
    const bump = .88 + .12 * Math.sin(p.x * 6.1 + 1.7) * Math.cos(p.z * 5.3 + p.y * 3.9);
    p.set(p.x * bump, p.y * bump * squash, p.z * bump);
    const u = .5 + .5 * (Math.atan2(p.z, p.x) / (Math.PI * 2) + .5), v = p.y / (.64 * squash) * .5 + .5;
    crown.vertex(p, outward(p), u, v, light(.62)(p));
  }
  for (let i = 0; i < corePosition.count; i++) crown.indices.push(first + i);
  core.dispose();
  // Cards: fibonacci directions over the sphere, each a twig pointing outward from inside the crown.
  const count = 46;
  for (let i = 0; i < count; i++) {
    const rise = 1 - 1.85 * (i + .5) / count;
    const ring = Math.sqrt(Math.max(0, 1 - rise * rise));
    const angle = i * 2.39996 + random() * .4;
    const radial = new T.Vector3(Math.cos(angle) * ring, rise, Math.sin(angle) * ring);
    const size = .62 + random() * .26;
    const twig = radial.clone().add(new T.Vector3(random() - .5, random() - .5 - .3, random() - .5).multiplyScalar(.7)).normalize();
    const side = new T.Vector3().crossVectors(twig, new T.Vector3(random() - .5, random() - .5, random() - .5).normalize()).normalize();
    const base = radial.clone().multiplyScalar(.42 + random() * .22);
    const rows: [T.Vector3, T.Vector3][] = [];
    for (let j = 0; j < 3; j++) {
      const t = j / 2;
      // The tip droops a little under its leaves.
      const centre = base.clone().addScaledVector(twig, size * t).add(new T.Vector3(0, -.12 * size * t * t, 0));
      centre.y *= squash;
      rows.push([centre.clone().addScaledVector(side, -size * .5), centre.clone().addScaledVector(side, size * .5)]);
    }
    crown.card(rows, outward, light(.9 + random() * .2));
  }
  return crown.geometry();
}

/** Real-world crown proportions (height / width) the conifer cards are built for; the instance scale undoes them. */
const CONIFER_ASPECT = 4;

/**
 * Fir crown in the units of `coniferCrown` (x/z by crown width, y by tree height): flat needle sprays per whorl around a
 * dark needle cone. The sprays are laid out in real proportions and squeezed into unit space (positions and normals),
 * so their droop survives the tall instance scale.
 */
export function coniferCardCrown(): T.BufferGeometry {
  const random = randomSource(78191);
  const crown = new Crown();
  const k = CONIFER_ASPECT;
  // Build space: x/z as unit space, y times the aspect (isotropic in the real tree).
  const toUnit = (p: T.Vector3) => new T.Vector3(p.x, p.y / k, p.z);
  const normalToUnit = (n: T.Vector3) => new T.Vector3(n.x, n.y * k, n.z).normalize();
  const soft = (facet: T.Vector3) => (p: T.Vector3) => {
    const radial = Math.hypot(p.x, p.z) || 1;
    const n = new T.Vector3(p.x / radial * .62, .42, p.z / radial * .62).addScaledVector(facet, .32).normalize();
    return normalToUnit(n);
  };
  const reachAt = (y: number) => .96 * Math.max(.04, 1 - (y - .26) / .76) ** .85;
  // Core cone: 10 sides, needle mass texture.
  const sides = 10, rings = 9;
  const coreFirst = crown.positions.length / 3;
  for (let j = 0; j <= rings; j++) {
    const y = .2 + j / rings * .82;
    // Slim core: the branch cards carry the silhouette, the cone only closes the gaps inside.
    const radius = reachAt(y) * .38;
    for (let i = 0; i <= sides; i++) {
      const a = i / sides * Math.PI * 2;
      const p = new T.Vector3(Math.cos(a) * radius, y, Math.sin(a) * radius);
      const n = normalToUnit(new T.Vector3(Math.cos(a) * .75, .5, Math.sin(a) * .75).normalize());
      // Stay inside the mass half of the atlas: at u = 1 the filter wraps into the card's clear border (seam).
      crown.vertex(p, n, .53 + .44 * i / sides, .03 + .94 * ((j / rings) * 3 % 1.0001), .42);
    }
  }
  for (let j = 0; j < rings; j++) for (let i = 0; i < sides; i++) {
    const a = coreFirst + j * (sides + 1) + i, b = a + 1, c = a + sides + 1, d = c + 1;
    crown.indices.push(a, c, b, b, c, d);
  }
  const layers = 14, branches = 8;
  for (let level = 0; level < layers; level++) {
    const fraction = level / (layers - .3);
    const phase = level * 2.39996;
    const y = .26 + fraction * .76;
    const reach = reachAt(y);
    for (let branch = 0; branch < branches; branch++) {
      const angle = phase + branch / branches * Math.PI * 2 + (random() - .5) * .68;
      const along = new T.Vector3(Math.cos(angle), 0, Math.sin(angle));
      const across = new T.Vector3(-along.z, 0, along.x);
      const length = reach * (.62 + .5 * random());
      // Droop in real proportions (the unit-space drop of coniferCrown times the aspect).
      // Steeper than the shell's droop: seen from eye height the sprays show their face, not their edge.
      const drop = (.05 + .09 * random()) * (1 - fraction * .6) * k;
      const roll = (random() - .5) * 1.1;
      const width = length * (.8 + .25 * random());
      const tilt = new T.Vector3(0, Math.sin(roll), 0);
      const rows: [T.Vector3, T.Vector3][] = [];
      for (let j = 0; j < 3; j++) {
        const t = j / 2;
        const centre = along.clone().multiplyScalar(.05 + length * t);
        centre.y = y * k + .03 * k - drop * t * t;
        const half = across.clone().multiplyScalar(width * .5 * Math.cos(roll)).addScaledVector(tilt, width * .5);
        rows.push([centre.clone().sub(half), centre.clone().add(half)]);
      }
      const facet = new T.Vector3().subVectors(rows[2][0], rows[0][0]).cross(new T.Vector3().subVectors(rows[0][1], rows[0][0])).normalize();
      if (facet.y < 0) facet.negate();
      const normal = soft(facet);
      const shade = .62 + random() * .4;
      const lightAt = (p: T.Vector3) => {
        const radial = Math.hypot(p.x, p.z);
        return shade * (.7 + .3 * Math.min(1, radial / Math.max(reach, .05)));
      };
      const unitRows = rows.map(([a, b]) => [toUnit(a), toUnit(b)] as [T.Vector3, T.Vector3]);
      crown.card(unitRows, (p) => normal(new T.Vector3(p.x, p.y * k, p.z)), lightAt);
    }
  }
  // Leader: two crossed upright sprays at the top.
  for (const turn of [0, Math.PI / 2]) {
    const across = new T.Vector3(Math.cos(turn), 0, Math.sin(turn)).multiplyScalar(.16);
    const rows: [T.Vector3, T.Vector3][] = [];
    for (let j = 0; j < 3; j++) {
      const y = .86 + j * .095;
      const c = new T.Vector3(0, y, 0);
      const narrow = 1 - j * .35;
      rows.push([c.clone().addScaledVector(across, -narrow), c.clone().addScaledVector(across, narrow)]);
    }
    crown.card(rows, (p) => normalToUnit(new T.Vector3(p.x, .5, p.z).normalize()), () => .8);
  }
  return crown.geometry();
}
