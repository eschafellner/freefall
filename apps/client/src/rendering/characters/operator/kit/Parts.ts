import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { ModelParts } from '../../../ModelParts.ts';
import { BODY } from '../OperatorSkeleton.ts';
import type { Side } from '../OperatorSkeleton.ts';
import type { PieceKit } from '../Wardrobe.ts';
import { armRings, armWeights, band, legRings, legWeights, loft, neckRings, neckWeights, torsoRings, torsoWeights } from '../BodyLoft.ts';
import type { Ring } from '../BodyLoft.ts';

/** Shared building blocks for wardrobe items: suit lofts, pouches, gloves, boots. */

/** Polymer, steel or glass: lower roughness than fabric while drawing. */
export function hard(m: ModelParts, draw: () => void, gloss = .62): void {
  const before = m.gloss;
  m.gloss = gloss;
  draw();
  m.gloss = before;
}

export function lit(m: ModelParts, glow: number, draw: () => void): void {
  const before = m.glow;
  m.glow = glow;
  draw();
  m.glow = before;
}

/** Pouch with a slightly wider flap and a fastener. */
export function pouch(m: ModelParts, color: number, fastener: number, x: number, y: number, z: number, w: number, h: number, d: number, pitch = 0, roll = 0): void {
  m.box(color, x, y, z, w, h, d, Math.min(w, h, d) * .22, pitch, roll);
  m.box(color, x, y + h * .36, z - Math.sign(z || -1) * d * .04, w * 1.06, h * .3, d * 1.05, Math.min(w, d) * .18, pitch, roll);
  hard(m, () => m.box(fastener, x, y + h * .22, z + Math.sign(z || -1) * d * .53, w * .22, h * .1, .006, .002, pitch, roll), .5);
}

export interface SuitStyle {
  fabric: number;
  /** Quilted panels on upper arms and thighs. */
  panel?: number;
  /** Sleeves and trousers when they differ from the torso. */
  sleeve?: number;
  legs?: number;
  dark: number;
  /** Extra thickness of padded suits in metres. */
  bulk?: number;
  /** Reflective or coloured bands (convict overall). */
  bands?: number;
  /** Knee and elbow padding sewn into the suit. */
  padding?: number;
}

const mirror = (rings: Ring[], x: number) => rings.map((ring) => ({ ...ring, x }));

/** Skinned base suit: torso, neck, arms and legs with quilted panels and padded knees and elbows. */
export function suit(kit: PieceKit, style: SuitStyle): void {
  const bulk = style.bulk ?? 0;
  const torso = torsoRings(bulk);
  const panel = style.panel ?? style.fabric;
  kit.skin(torsoWeights, (m) => {
    m.custom(loft(torso, 22, { bottom: .028 }), style.fabric, false);
    // Waist seam and side panels.
    m.custom(loft(band(torso, 1.07, 1.095, .003, 1), 22), style.dark, false);
    if (style.bands) m.custom(loft(band(torso, 1.12, 1.15, .004, 1), 22), style.bands, false);
  });
  kit.skin(neckWeights, (m) => m.custom(loft(neckRings(), 14, { top: .02 }), style.dark, false));
  for (const side of [-1, 1] as const) {
    const arm = mirror(armRings(bulk), side * BODY.shoulderWidth);
    const leg = mirror(legRings(bulk), side * BODY.hipWidth);
    kit.skin(armWeights(side), (m) => {
      m.custom(loft(arm, 14, { top: .035, bottom: .012 }), style.sleeve ?? style.fabric, false);
      m.custom(loft(band(arm, 1.095, 1.14, .006, 2), 14), style.padding ?? style.dark, false);
      for (const y of [1.33, 1.25]) m.custom(loft(band(arm, y - .03, y, .004, 2), 14), panel, false);
      m.custom(loft(band(arm, .9, .93, .003, 1), 14), style.dark, false);
      if (style.bands) m.custom(loft(band(arm, 1.2, 1.225, .004, 1), 14), style.bands, false);
    });
    kit.skin(legWeights(side), (m) => {
      m.custom(loft(leg, 16, { top: .03, bottom: .012 }), style.legs ?? style.fabric, false);
      m.custom(loft(band(leg, .465, .54, .008, 2), 16), style.padding ?? style.dark, false);
      for (const y of [.86, .78, .7]) m.custom(loft(band(leg, y - .045, y, .005, 2), 16), panel, false);
      m.custom(loft(band(leg, .2, .23, .003, 1), 16), style.dark, false);
      if (style.bands) m.custom(loft(band(leg, .63, .66, .006, 1), 16), style.bands, false);
    });
  }
}

/** Waist belt as a skinned band around the pelvis. */
export function belt(kit: PieceKit, color: number, from = .985, to = 1.035, grow = .012): void {
  kit.skin(torsoWeights, (m) => m.custom(loft(band(torsoRings(), from, to, grow, 2, 3), 22), color, false), 'cloth');
}

/** Ring of webbing around the torso (cummerbund, harness straps). */
export function torsoBand(kit: PieceKit, color: number, from: number, to: number, grow: number, channel: 'cloth' | 'plate' = 'cloth', bulk = 0): void {
  kit.skin(torsoWeights, (m) => m.custom(loft(band(torsoRings(bulk), from, to, grow, 3, 3), 22), color, false), channel);
}

export interface GloveStyle {
  color: number;
  palm?: number;
  knuckle?: number;
  cuff?: number;
  /** Gauntlet length up the forearm. */
  gauntlet?: number;
}

/**
 * Gloved fist closed around a bar along the hand's Z axis (weapon grip, handguard). Bone-local to the hand; the
 * grip axis runs through `GRIP_POINT`. Four fingers of three phalanges curl round the bar from the knuckle line,
 * the thumb closes over its front; a padded back with an optional knuckle guard and a cuff with a strap tab.
 */
export function glove(m: ModelParts, side: Side, style: GloveStyle): void {
  const s = side;
  const palm = style.palm ?? style.color;
  const [gx, gy] = GRIP_POINT(side);
  // Cuff (flaring up the forearm into a gauntlet on the heavy sets) with a strap tab on the back of the wrist.
  const gauntlet = style.gauntlet ?? 0;
  const cuff = style.cuff ?? style.color;
  m.tube(cuff, 0, -.008, 0, .036, .034, .03, 0, 0, 14);
  if (gauntlet > 0) m.tube(cuff, 0, .006 + gauntlet / 2, 0, .038 + gauntlet * .25, .036, gauntlet, 0, 0, 14);
  m.box(cuff, s * .034, -.012, 0, .008, .02, .03, .003);
  // Back of the hand, a rounded pad, and the palm against the grip; a knuckle roll along the finger roots.
  m.oval(style.color, s * .008, -.05, 0, .04, .086, .08);
  m.oval(palm, -s * .008, -.054, 0, .02, .07, .07);
  m.capsule(style.color, s * .012, -.084, 0, .012, .07, Math.PI / 2);
  // Fingers: each curls round the grip axis on a circle, proximal, middle and distal phalanx.
  const fingers = [
    { z: -.0285, r: .0105, length: 1 },
    { z: -.0095, r: .011, length: 1.04 },
    { z: .0095, r: .0105, length: 1 },
    { z: .0275, r: .0095, length: .9 },
  ];
  for (const { z, r, length } of fingers) {
    const curl = .027;
    const angles = [.12, -1.25, -2.35, -3.25 * length + .1];
    const points = angles.map((a) => [gx + s * Math.cos(a) * curl * (a === angles[0] ? 1.1 : 1), gy + Math.sin(a) * curl, z] as const);
    for (let i = 0; i < 3; i++) m.segment(i === 2 ? palm : style.color, points[i], points[i + 1], r * (1 - i * .08), r * (1 - (i + 1) * .08), 6, true);
    m.oval(palm, ...points[3], r * 1.7, r * 1.7, r * 1.7);
  }
  // Thumb from the ball of the hand over the front of the grip.
  const thumb = [[-s * .006, -.044, -.036], [-s * .026, -.064, -.05], [-s * .044, -.08, -.042]] as const;
  m.segment(style.color, thumb[0], thumb[1], .012, .0105, 6, true);
  m.segment(style.color, thumb[1], thumb[2], .0105, .009, 6, true);
  m.oval(palm, ...thumb[2], .016, .016, .016);
  if (style.knuckle !== undefined) hard(m, () => {
    // Moulded knuckle guard over the finger roots and a plate on the back of the hand.
    m.box(style.knuckle!, s * .021, -.084, 0, .012, .022, .074, .005, 0, s * -.2);
    m.box(style.knuckle!, s * .022, -.05, 0, .008, .036, .056, .004, 0, s * .1);
  }, .55);
}

/** Point the fist closes around, in hand-bone space. */
export const GRIP_POINT = (side: Side) => [-side * .022, -.088, 0] as const;

export interface BootStyle {
  color: number;
  sole: number;
  cap?: number;
  trim?: number;
  shaft?: number;
  /** Heavier boots are wider and taller. */
  scale?: number;
}

/** Shoe on the foot bone (ankle origin, sole 8.5 cm below). */
export function boot(m: ModelParts, style: BootStyle): void {
  const k = style.scale ?? 1;
  const h = BODY.ankle;
  m.tube(style.shaft ?? style.color, 0, .045 * k, .004, .052 * k, .056 * k, .13 * k, 0, 0, 14);
  m.box(style.color, 0, -h + .045, -.02, .108 * k, .07, .2, .03);
  hard(m, () => {
    m.box(style.cap ?? style.color, 0, -h + .05, .058, .1 * k, .075, .045, .02);
    m.box(style.sole, 0, -h + .012, -.026, .118 * k, .024, .222, .008);
  }, .7);
  if (style.trim !== undefined) for (let i = 0; i < 3; i++) m.box(style.trim, 0, -.004 - i * .018, -.05 + i * .006, .07 * k, .008, .012, .002, -.5);
}

/** Toe cap on the toe bone (ball of the foot origin). */
export function toeCap(m: ModelParts, style: BootStyle): void {
  const k = style.scale ?? 1;
  const ground = -BODY.ankle - (-.057);
  hard(m, () => {
    m.oval(style.cap ?? style.color, 0, ground + .036, -.036, .106 * k, .062, .1);
    m.box(style.sole, 0, ground + .011, -.03, .114 * k, .022, .082, .008);
  }, .7);
}

export interface ArcPlate {
  /** Centre of the arc (bone-local). */
  at: readonly [number, number, number];
  /** Radius across (x) and up (y) of the arc in its own plane. */
  radius: number;
  ry?: number;
  /** Arc from/to in radians, 0 = outward (+x for side 1), π/2 = up. */
  from: number;
  to: number;
  /** Half extent along the arc's axis (z before rotation). */
  depth: number;
  /** Rounds the plate towards both ends of its axis (0 = cylinder section, ~.5 = shell). */
  taper?: number;
  thickness?: number;
  /** Mirrors across x for left pieces. */
  side?: number;
  pitch?: number;
  yaw?: number;
  roll?: number;
  segments?: number;
}

/**
 * Curved armour plate: a section of an elliptic shell with real thickness and a rim, for pauldron lames, knee and elbow
 * cops and helmet guards. Built in its own frame (arc in the x–y plane, axis along z), then rotated by pitch, yaw and
 * roll and moved to `at`. The rim and the outer border carry the `edge` attribute (chipped paint).
 */
export function arcPlate(m: ModelParts, color: number, plate: ArcPlate): void {
  const { radius, from, to, depth } = plate;
  const ry = plate.ry ?? radius;
  const taper = plate.taper ?? .35;
  const thickness = plate.thickness ?? .014;
  const side = plate.side ?? 1;
  const U = plate.segments ?? Math.max(6, Math.round(Math.abs(to - from) / .2));
  const V = 6;
  const point = (u: number, v: number, inset: number): T.Vector3 => {
    const a = from + (to - from) * u;
    const t = -1 + 2 * v;
    const shrink = 1 - taper * t * t;
    return new T.Vector3(side * Math.cos(a) * (radius - inset) * shrink, Math.sin(a) * (ry - inset) * shrink, t * depth);
  };
  const sheet = (inset: number, flip: boolean, edgeRim: boolean): T.BufferGeometry => {
    const positions: number[] = [], edges: number[] = [], index: number[] = [];
    for (let i = 0; i <= U; i++) for (let j = 0; j <= V; j++) {
      positions.push(...point(i / U, j / V, inset).toArray());
      edges.push(edgeRim && (i === 0 || i === U || j === 0 || j === V) ? 1 : 0);
    }
    for (let i = 0; i < U; i++) for (let j = 0; j < V; j++) {
      const a = i * (V + 1) + j, b = a + V + 1;
      if (flip) index.push(a, a + 1, b, b, a + 1, b + 1);
      else index.push(a, b, a + 1, b, b + 1, a + 1);
    }
    return finish(positions, edges, index);
  };
  const rim = (): T.BufferGeometry => {
    const border: [number, number][] = [];
    for (let i = 0; i < U; i++) border.push([i / U, 0]);
    for (let j = 0; j < V; j++) border.push([1, j / V]);
    for (let i = U; i > 0; i--) border.push([i / U, 1]);
    for (let j = V; j > 0; j--) border.push([0, j / V]);
    const positions: number[] = [], edges: number[] = [], index: number[] = [];
    border.forEach(([u, v], k) => {
      const [u2, v2] = border[(k + 1) % border.length];
      const base = positions.length / 3;
      for (const p of [point(u, v, 0), point(u2, v2, 0), point(u2, v2, thickness), point(u, v, thickness)]) {
        positions.push(...p.toArray());
        edges.push(1);
      }
      index.push(base, base + 2, base + 1, base, base + 3, base + 2);
    });
    return finish(positions, edges, index);
  };
  const parts = [sheet(0, false, true), sheet(thickness, true, false), rim()];
  // Front-facing winding depends on the arc direction and the mirror.
  const reverse = (to < from) !== (side < 0);
  if (reverse) for (const part of parts) {
    const idx = part.getIndex()!;
    for (let i = 0; i < idx.count; i += 3) { const a = idx.getX(i + 1); idx.setX(i + 1, idx.getX(i + 2)); idx.setX(i + 2, a); }
  }
  const geometry = mergeGeometries(parts.map((part) => { part.computeVertexNormals(); return part; }))!;
  for (const part of parts) part.dispose();
  geometry.rotateX(plate.pitch ?? 0).rotateY((plate.yaw ?? 0) * side).rotateZ((plate.roll ?? 0) * side);
  geometry.translate(plate.at[0], plate.at[1], plate.at[2]);
  m.custom(geometry, color);
}

function finish(positions: number[], edges: number[], index: number[]): T.BufferGeometry {
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('edge', new T.Float32BufferAttribute(edges, 1));
  geometry.setIndex(index);
  return geometry;
}
