import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ModelParts } from '../ModelParts.ts';
import { surfaceMaterial } from '../AgentMeshes.ts';
import { applySurfaceWear } from '../environment/SurfaceWear.ts';
import type { WearKind } from '../environment/SurfaceWear.ts';

/**
 * Material channels of procedural props. Every channel is one shared material: vertex colours carry the paint, the
 * `surface` attribute of `ModelParts` carries roughness and self-illumination per part, and the world-space wear layer
 * (`SurfaceWear`) adds grime, scratches, pores, weave or grain. A finished prop is one mesh per channel it uses.
 */
export type SculptChannel = 'paint' | 'metal' | 'fabric' | 'concrete' | 'wood' | 'organic' | 'stone' | 'glass';

const CHANNELS: Readonly<Record<Exclude<SculptChannel, 'glass'>, readonly [wear: WearKind, roughness: number, metalness: number]>> = {
  paint: ['paint', .78, .22],
  metal: ['metal', .52, .62],
  fabric: ['fabric', .96, 0],
  concrete: ['concrete', .95, .02],
  wood: ['wood', .92, 0],
  organic: ['organic', .62, .05],
  stone: ['stone', .9, .04],
};

/** The shared materials of one view; `dispose` releases them. */
export class PropMaterials {
  readonly channels: Record<SculptChannel, T.MeshStandardMaterial>;

  constructor() {
    const channels = {} as Record<SculptChannel, T.MeshStandardMaterial>;
    for (const [name, [wear, roughness, metalness]] of Object.entries(CHANNELS)) {
      // Two-sided: dishes, torn plates, open tubes and tent sheets are single surfaces that must read from behind too.
      const material = applySurfaceWear(surfaceMaterial({ vertexColors: true, roughness, metalness, side: T.DoubleSide }), wear);
      material.name = 'prop/' + name;
      channels[name as SculptChannel] = material;
    }
    // Glass and resin: thin, glossy and see-through. No wear layer, it would read as dirt inside the volume.
    channels.glass = surfaceMaterial({ vertexColors: true, roughness: .06, metalness: .2, transparent: true, opacity: .3,
      depthWrite: false });
    channels.glass.name = 'prop/glass';
    this.channels = channels;
  }

  dispose(): void { for (const material of Object.values(this.channels)) material.dispose(); }
}

const euler = new T.Euler(0, 0, 0, 'YXZ');
const quaternion = new T.Quaternion();
const position = new T.Vector3();
const scaling = new T.Vector3();

/** Placement of a sub-assembly: translation, yaw (Y), pitch (X), roll (Z) and an optional uniform scale. */
export function frame(x: number, y: number, z: number, yaw = 0, pitch = 0, roll = 0, scale = 1): T.Matrix4 {
  euler.set(pitch, yaw, roll, 'YXZ');
  return new T.Matrix4().compose(position.set(x, y, z), quaternion.setFromEuler(euler), scaling.setScalar(scale));
}

/** Keeps the attributes a merged prop geometry needs and makes it non-indexed. */
function normalise(geometry: T.BufferGeometry): T.BufferGeometry {
  const plain = geometry.index ? geometry.toNonIndexed() : geometry;
  for (const name of Object.keys(plain.attributes)) {
    if (name !== 'position' && name !== 'normal' && name !== 'color' && name !== 'surface') plain.deleteAttribute(name);
  }
  if (!plain.getAttribute('surface')) {
    plain.setAttribute('surface', new T.BufferAttribute(new Float32Array(plain.getAttribute('position').count * 2).fill(1), 2));
  }
  return plain;
}

/**
 * Collects sub-assemblies drawn with `ModelParts` in their own frames and merges them per channel. Each `part` call
 * bakes its own seam occlusion, so large props stay cheap to build.
 */
export class Sculpt {
  private readonly parts = new Map<SculptChannel, T.BufferGeometry[]>();
  private readonly materials: PropMaterials;
  constructor(materials: PropMaterials) { this.materials = materials; }

  /** Draws one sub-assembly in `placement` (or the prop's own frame). */
  part(channel: SculptChannel, placement: T.Matrix4 | null, draw: (m: ModelParts) => void, contact = .02): this {
    const parts = new ModelParts({ contact });
    draw(parts);
    if (!parts.size) return this;
    const geometry = parts.geometry();
    if (placement) geometry.applyMatrix4(placement);
    return this.geometry(channel, geometry);
  }

  /** Adds a finished, painted geometry (`position`, `normal`, `color`, optional `surface`). */
  geometry(channel: SculptChannel, geometry: T.BufferGeometry, placement?: T.Matrix4): this {
    const plain = normalise(geometry);
    if (placement) plain.applyMatrix4(placement);
    const list = this.parts.get(channel) ?? [];
    list.push(plain);
    this.parts.set(channel, list);
    return this;
  }

  /** Adds a copy of a shared white shape in `color` (roughness factor `gloss`) at `placement`. */
  shape(channel: SculptChannel, shape: T.BufferGeometry, placement: T.Matrix4, color: number, gloss = 1): this {
    const copy = shape.clone();
    const tint = new T.Color(color);
    const colors = copy.getAttribute('color'), surface = copy.getAttribute('surface');
    for (let i = 0; i < colors.count; i++) {
      colors.setXYZ(i, colors.getX(i) * tint.r, colors.getY(i) * tint.g, colors.getZ(i) * tint.b);
      if (surface) surface.setX(i, gloss);
    }
    return this.geometry(channel, copy, placement);
  }

  get empty(): boolean { return this.parts.size === 0; }

  /** One mesh per channel; the collected geometries are consumed. */
  build(name: string, shadows = true): T.Group {
    const group = new T.Group();
    group.name = name;
    for (const [channel, list] of this.parts) {
      const merged = list.length === 1 ? list[0] : mergeGeometries(list);
      if (list.length > 1) for (const geometry of list) geometry.dispose();
      merged.computeBoundingSphere();
      merged.name = name + '/' + channel;
      const mesh = new T.Mesh(merged, this.materials.channels[channel]);
      mesh.name = name + '/' + channel;
      mesh.castShadow = shadows && channel !== 'glass';
      mesh.receiveShadow = channel !== 'glass';
      if (channel === 'glass') mesh.renderOrder = 2;
      group.add(mesh);
    }
    this.parts.clear();
    return group;
  }
}

const shapes = new Map<string, T.BufferGeometry>();
/**
 * A rounded box in white, built once per size and bevel and shared: sandbags and other repeated parts are copies of it
 * with their own colour and placement (`Sculpt.shape`), which spares the costly extrusion for every single bag.
 */
export function roundedBox(w: number, h: number, d: number, bevel: number): T.BufferGeometry {
  const key = [w, h, d, bevel].map((value) => value.toFixed(3)).join('/');
  let shape = shapes.get(key);
  if (!shape) {
    const parts = new ModelParts({ occlusion: 0 });
    parts.box(0xffffff, 0, 0, 0, w, h, d, bevel);
    shapes.set(key, shape = parts.geometry());
  }
  return shape;
}

/**
 * Parabolic-looking dish (a sphere cap) with its apex at the origin, opening along +Y. Turn it with `aimDish` so the
 * back of the dish sits on its mount instead of floating a sphere radius away from it.
 */
export function dishGeometry(radius: number, spread = .28, segments = 20): T.BufferGeometry {
  return new T.SphereGeometry(radius, segments, 6, 0, Math.PI * 2, 0, Math.PI * spread).translate(0, -radius, 0).rotateX(Math.PI);
}

/** Pitch that turns the +Y opening of a dish toward local −Z, raised by `elevation` radians. */
export const dishPitch = (elevation: number) => -(Math.PI / 2 - elevation);

/** Darker or lighter shade of a hex colour (stencils, worn edges). */
export function shadeHex(hex: number, factor: number): number {
  return new T.Color(hex).multiplyScalar(factor).getHex();
}
