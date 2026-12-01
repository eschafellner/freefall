import * as T from 'three';
import { FRAG, MAX_PLAYERS, NET, groundHeight, impactSurface } from '@freefall/shared';
import type { ExplosionEvent, GrenadeState, ImpactSurface, PlayersSnapshot, WorldDefinition } from '@freefall/shared';
import { GRAPHICS_QUALITY } from '../GraphicsQuality.ts';
import type { GraphicsQuality } from '../GraphicsQuality.ts';

const HIGH = GRAPHICS_QUALITY.high;
/** Lifetime of a blast slot. The smoke column is the last layer to fade. */
export const BLAST_SECONDS = 4.2;
const FLASH_LIFE = .3;
/** The light spikes with the flash and is then carried, flickering, by the fireball. */
export const LIGHT_SECONDS = .6;
/** Fireball lobes burn for at most this long; afterburn flames on the ground linger longer. */
export const FIRE_SECONDS = 1.1;
const AFTERBURN_SECONDS = 2.6;
/** Glowing splinters on ballistic arcs: air drag per second and the share that trails smoke. */
const SPARK_DRAG = 1.35;
const SPARK_SMOKE = 3;
const SPARK_SMOKE_EVERY = 3;
/** The shock front reaches the blast radius after WAVE_SECONDS and then fades over WAVE_FADE. */
const WAVE_SECONDS = .3;
const WAVE_FADE = .9;
const WAVE_SEGMENTS = 56;
const WAVE_ROWS = 4;
const RING_LIFE = 1.55;
const SCORCHES = 10;
const SCORCH_GRID = 9;
const SCORCH_SECONDS = 18;
const SCORCH_FADE = 5;
const CANISTERS = MAX_PLAYERS * FRAG.capacity * 2;
/** Fuse smoke: one sample every TRAIL_STEP ms, each visible for TRAIL_LIFE s. */
const TRAIL = 24;
const TRAIL_STEP = 14;
const TRAIL_LIFE = .45;
const CANISTER_RADIUS = .068;
const UP = new T.Vector3(0, 1, 0);
const SIDE = new T.Vector3(1, 0, 0);
const FORWARD = new T.Vector3(0, 0, 1);
const SOOT = new T.Color(0x3f3a36);
const ASH = new T.Color(0x8b8782);
const LIT_SMOKE = new T.Color(0x9a6a44);
const FIRE = new T.Color(0xffb566);
const EMBER = new T.Color(0xff7a2e);
const CORE = new T.Color(0xffecd0);
const SHARD = new T.Color(0xffc47a);
/** Cooling flame: white-hot, yellow, orange, then a dull red as it turns to smoke. */
const FLAME = [new T.Color(0xfff1d6), new T.Color(0xffc25a), new T.Color(0xff6a1c), new T.Color(0x8a2c0a)];
const HALO = new T.Color(0xff9a4a);
const LIGHT_HOT = new T.Color(0xffd6a0);
const LIGHT_FIRE = new T.Color(0xff8436);
const FUSE_SMOKE = new T.Color(0xb9b5ae);
const SCORCH = new T.Color(0x1d1916);

function surface(dust: number, fragments: number, accent: number, density: number, wind: number, flake = 1, sparks = false,
  wave = dust) {
  return { dust: new T.Color(dust), fragments: new T.Color(fragments), accent: new T.Color(accent), density, wind, flake, sparks,
    wave: new T.Color(wave) };
}

const SURFACES: Record<ImpactSurface, ReturnType<typeof surface>> = {
  // Powder and ice dust read as a darker, shadowed haze against the bright ground.
  snow: surface(0xd5e6ed, 0xb6cbd4, 0xeaf4f6, .49, .32, .52, false, 0x8fa3ad),
  ice: surface(0xb0cbd8, 0x8bb0be, 0xe1f0f3, .26, .16, .47, false, 0x89a5b2),
  sand: surface(0xb08961, 0x886a4e, 0xc3a478, .53, .73, 1, false, 0xc9a77e),
  dirt: surface(0x88715d, 0x694d35, 0x9a795a, .39, .24, 1, false, 0xa08a72),
  grass: surface(0x8c8268, 0x6e5438, 0x7b894b, .34, .26, .32, false, 0xa09878),
  'forest-floor': surface(0x817461, 0x68503a, 0xad864b, .33, .28, .23, false, 0x9a8a70),
  wood: surface(0x9a8064, 0x755237, 0xbd9863, .22, .21, .38, false, 0xa89070),
  rock: surface(0x999189, 0x797570, 0xaca59b, .26, .17, 1, false, 0xb3aca2),
  'frozen-rock': surface(0x8c9ba5, 0x748690, 0xc0d8df, .26, .17, .65, false, 0x9aa9b2),
  concrete: surface(0xaaa29a, 0x8e8173, 0xbfb3a7, .29, .20, 1, false, 0xbdb5ab),
  metal: surface(0x7f7773, 0x726c65, 0xffac57, .12, .12, .34, true, 0x9d958f),
  neutral: surface(0x958979, 0x7b7167, 0xaaa094, .24, .18, 1, false, 0xaca292),
};

export function explosionSurface(surface?: ImpactSurface) {
  return surface && Object.hasOwn(SURFACES, surface) ? SURFACES[surface] : SURFACES.neutral;
}

/** Flame tongues and afterburn flames per blast, derived from the fireball lobe budget of the quality profile. */
const jetCount = (lobes: number) => Math.ceil(lobes * .45);
const afterburnCount = (lobes: number) => Math.ceil(lobes * .4);

/** Distance a glowing splinter thrown at `speed` has covered after t seconds of air drag. */
const sparkTravel = (speed: number, t: number) => speed * (1 - Math.exp(-SPARK_DRAG * t)) / SPARK_DRAG;

/** Deterministic noise in [0, 1) per blast and layer index. */
const rnd = (seed: number, i: number) => {
  const s = Math.sin(seed * 12.9898 + i * 78.233) * 43758.5453;
  return s - Math.floor(s);
};

/** A noisy, feathered radial mask shared by all instanced plumes or flashes. */
function mask(plume: boolean): T.DataTexture {
  const size = 64, pixels = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x + .5) / size * 2 - 1, v = (y + .5) / size * 2 - 1;
      const radius = Math.hypot(u, v);
      const waves = Math.sin(u * 11 + v * 5) * Math.cos(v * 10 - u * 3);
      const noise = waves * .105 + Math.sin(u * 27 - v * 21) * .044;
      const envelope = Math.max(0, 1 - radius);
      const value = plume ? envelope ** 1.15 * (.78 + noise * 2.2) : envelope ** 1.8;
      const pixel = (y * size + x) * 4;
      pixels[pixel] = pixels[pixel + 1] = pixels[pixel + 2] = 255;
      pixels[pixel + 3] = Math.round(255 * Math.max(0, Math.min(1, value)));
    }
  }
  const texture = new T.DataTexture(pixels, size, size);
  texture.magFilter = T.LinearFilter;
  texture.minFilter = T.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

const smoothEdge = (t: number) => t * t * (3 - 2 * t);

/** Colour of cooling fire at life 0…1 along FLAME, scaled into HDR so the hot start tone-maps towards white. */
function flame(target: T.Color, life: number, intensity: number): T.Color {
  const t = Math.min(.999, Math.max(0, life)) * (FLAME.length - 1);
  const i = Math.floor(t);
  return target.copy(FLAME[i]).lerp(FLAME[i + 1], t - i).multiplyScalar(intensity);
}

/** Turbulent flame mask: value-noise fBm displaces a soft edge and carves licks and holes into the body. */
function fireMask(): T.DataTexture {
  const size = 128, pixels = new Uint8Array(size * size * 4);
  const hash = (x: number, y: number) => {
    const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
    return s - Math.floor(s);
  };
  const noise = (x: number, y: number) => {
    const xi = Math.floor(x), yi = Math.floor(y);
    const xf = smoothEdge(x - xi), yf = smoothEdge(y - yi);
    const top = hash(xi, yi) + (hash(xi + 1, yi) - hash(xi, yi)) * xf;
    const bottom = hash(xi, yi + 1) + (hash(xi + 1, yi + 1) - hash(xi, yi + 1)) * xf;
    return top + (bottom - top) * yf;
  };
  const fbm = (x: number, y: number) => (noise(x, y) * .5 + noise(x * 2.03 + 5.2, y * 2.03 - 1.3) * .25 +
    noise(x * 4.01 - 3.1, y * 4.01 + 7.7) * .125 + noise(x * 8.07 + 1.9, y * 8.07 + 2.6) * .0625) / .9375;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x + .5) / size * 2 - 1, v = (y + .5) / size * 2 - 1;
      const n = fbm(u * 2.1 + 4, v * 2.1 - 2);
      // Tongues reach further upwards (+v); the base stays rounder.
      const radius = Math.hypot(u, v * (v > 0 ? .82 : 1.05));
      const edge = .6 + (n - .5) * .75 + Math.max(0, v) * .14;
      const body = 1 - smoothEdge(Math.min(1, Math.max(0, (radius - edge + .32) / .32)));
      const inner = Math.max(0, 1 - radius / Math.max(.05, edge));
      const holes = .74 + .26 * smoothEdge(Math.min(1, Math.max(0, n * 1.6 - .25)));
      const pixel = (y * size + x) * 4;
      pixels[pixel] = pixels[pixel + 1] = pixels[pixel + 2] = Math.round(255 * Math.min(1, .45 + .55 * inner + .2 * (n - .5)));
      pixels[pixel + 3] = Math.round(255 * Math.max(0, Math.min(1, body * holes * (.62 + .38 * inner))));
    }
  }
  const texture = new T.DataTexture(pixels, size, size);
  texture.magFilter = T.LinearFilter;
  texture.minFilter = T.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

/** Scorch mark: dark burnt core, soot rays thrown outwards and a ragged rim. */
function scorchMask(): T.DataTexture {
  const size = 128, pixels = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x + .5) / size * 2 - 1, v = (y + .5) / size * 2 - 1;
      const radius = Math.hypot(u, v), angle = Math.atan2(v, u);
      const rays = .5 + .5 * Math.sin(angle * 9 + Math.sin(angle * 4) * 1.5) * Math.sin(angle * 5 - 1.3);
      const rim = .7 + .1 * Math.sin(angle * 5 + 1.7) + .05 * Math.sin(angle * 13) + .12 * rays;
      const edge = 1 - Math.min(1, Math.max(0, (radius - rim * .35) / (rim * .65)));
      const grain = .86 + .14 * Math.sin(u * 13 + Math.sin(v * 9) * 2) * Math.cos(v * 11 - u * 5);
      const value = smoothEdge(edge) * grain;
      const pixel = (y * size + x) * 4;
      const shade = Math.round(255 * (.65 + .35 * Math.min(1, radius * 1.4)));
      pixels[pixel] = pixels[pixel + 1] = pixels[pixel + 2] = shade;
      pixels[pixel + 3] = Math.round(255 * Math.max(0, Math.min(1, value)));
    }
  }
  const texture = new T.DataTexture(pixels, size, size);
  texture.magFilter = T.LinearFilter;
  texture.minFilter = T.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

function billboards(capacity: number, plume: boolean, map = mask(plume)) {
  const opacity = new T.InstancedBufferAttribute(new Float32Array(capacity), 1).setUsage(T.DynamicDrawUsage);
  const geometry = new T.PlaneGeometry();
  geometry.setAttribute('effectOpacity', opacity);
  const material = new T.MeshBasicMaterial({
    map, transparent: true, depthWrite: false,
    blending: plume ? T.NormalBlending : T.AdditiveBlending,
  });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = 'attribute float effectOpacity; varying float vEffectOpacity;\n' + shader.vertexShader
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvEffectOpacity = effectOpacity;');
    shader.fragmentShader = 'varying float vEffectOpacity;\n' + shader.fragmentShader
      .replace('#include <alphatest_fragment>', 'diffuseColor.a *= vEffectOpacity;\n#include <alphatest_fragment>');
  };
  return { mesh: new T.InstancedMesh(geometry, material, capacity), opacity };
}

/** Flight canister: olive body with a marking band and the fuse head. Pin and spoon are gone once it flies. */
function canisterGeometry(): T.BufferGeometry {
  const parts: [T.BufferGeometry, number][] = [
    [new T.SphereGeometry(CANISTER_RADIUS, 14, 10).scale(1, 1.14, 1), 0x56603d],
    [new T.CylinderGeometry(CANISTER_RADIUS * 1.015, CANISTER_RADIUS * 1.015, .014, 16, 1, true).translate(0, -.006, 0), 0x9a8a3c],
    [new T.CylinderGeometry(.021, .026, .046, 10).translate(0, CANISTER_RADIUS * 1.14 + .012, 0), 0x8b8c85],
    [new T.CylinderGeometry(.012, .012, .02, 8).translate(0, CANISTER_RADIUS * 1.14 + .044, 0), 0x6f706b],
  ];
  const position: number[] = [], normal: number[] = [], color: number[] = [];
  const tint = new T.Color();
  for (const [part, hex] of parts) {
    const flat = part.index ? part.toNonIndexed() : part;
    const p = flat.getAttribute('position'), n = flat.getAttribute('normal');
    tint.setHex(hex);
    for (let i = 0; i < p.count; i++) {
      position.push(p.getX(i), p.getY(i), p.getZ(i));
      normal.push(n.getX(i), n.getY(i), n.getZ(i));
      color.push(tint.r, tint.g, tint.b);
    }
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.Float32BufferAttribute(position, 3));
  geometry.setAttribute('normal', new T.Float32BufferAttribute(normal, 3));
  geometry.setAttribute('color', new T.Float32BufferAttribute(color, 3));
  return geometry;
}

/** A dynamic triangle strip batch (shock rings, scorch marks) with RGBA vertex colours. */
function strips(vertices: number, indices: number[], material: T.MeshBasicMaterial, uv?: Float32Array) {
  const geometry = new T.BufferGeometry();
  const position = new T.BufferAttribute(new Float32Array(vertices * 3), 3).setUsage(T.DynamicDrawUsage);
  const color = new T.BufferAttribute(new Float32Array(vertices * 4), 4).setUsage(T.DynamicDrawUsage);
  geometry.setAttribute('position', position);
  geometry.setAttribute('color', color);
  if (uv) geometry.setAttribute('uv', new T.BufferAttribute(uv, 2));
  geometry.setIndex(indices);
  geometry.setDrawRange(0, 0);
  const mesh = new T.Mesh(geometry, material);
  mesh.frustumCulled = false;
  return { mesh, position, color };
}

function gridIndices(columns: number, rows: number, count: number, wrap = false): number[] {
  const indices: number[] = [];
  const per = columns * rows;
  for (let n = 0; n < count; n++) {
    for (let r = 0; r < rows - 1; r++) {
      for (let c = 0; c < columns - (wrap ? 0 : 1); c++) {
        const next = wrap ? (c + 1) % columns : c + 1;
        const a = n * per + r * columns + c, b = n * per + r * columns + next;
        const d = a + columns, e = b + columns;
        indices.push(a, d, b, b, d, e);
      }
    }
  }
  return indices;
}

interface BlastSlot {
  event?: ExplosionEvent;
  started: number;
  normal: T.Vector3;
  tangent: T.Vector3;
  bitangent: T.Vector3;
}

interface Scorch { started: number; alpha: number }

/** Client-side presentation state of a canister: spin, fuse smoke and authoritative samples for contact sounds. */
interface Canister {
  frame: number;
  quaternion: T.Quaternion;
  axis: T.Vector3;
  spin: number;
  x: number; y: number; z: number;
  at: number;
  trail: Float32Array;
  trailAt: Float64Array;
  trailHead: number;
  sample?: { tick: number; x: number; y: number; z: number; vx: number; vy: number; vz: number };
}

export interface GrenadeImpact { x: number; y: number; z: number; strength: number; surface: ImpactSurface }

export class GrenadeView {
  private readonly canisters = new T.InstancedMesh(canisterGeometry(),
    new T.MeshStandardMaterial({ vertexColors: true, roughness: .62, metalness: .18 }), CANISTERS);
  private readonly flashes = billboards(HIGH.explosionSlots * 4 + CANISTERS, false);
  /** Fireball lobes, flame tongues and afterburn: additive, turbulent flame mask. */
  private readonly fire = billboards(HIGH.explosionSlots * (HIGH.explosionFire + jetCount(HIGH.explosionFire) +
    afterburnCount(HIGH.explosionFire)), false, fireMask());
  private readonly plumes = billboards(HIGH.explosionSlots * (HIGH.explosionSmoke + HIGH.explosionDust * 2 + 1 +
    Math.ceil(HIGH.explosionSparks / SPARK_SMOKE_EVERY) * SPARK_SMOKE) + CANISTERS * TRAIL, true);
  private readonly debris = new T.InstancedMesh(new T.IcosahedronGeometry(1, 0),
    new T.MeshBasicMaterial(), HIGH.explosionSlots * HIGH.explosionDebris);
  private readonly shards = new T.InstancedMesh(new T.BoxGeometry(1, 1, 1),
    new T.MeshBasicMaterial({ transparent: true, depthWrite: false, blending: T.AdditiveBlending }),
    HIGH.explosionSlots * (HIGH.explosionShards + HIGH.explosionSparks));
  private readonly waves = strips(HIGH.explosionSlots * WAVE_SEGMENTS * WAVE_ROWS,
    gridIndices(WAVE_SEGMENTS, WAVE_ROWS, HIGH.explosionSlots, true),
    new T.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: T.DoubleSide,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }));
  private readonly scorches = strips(SCORCHES * SCORCH_GRID * SCORCH_GRID, gridIndices(SCORCH_GRID, SCORCH_GRID, SCORCHES),
    new T.MeshBasicMaterial({ map: scorchMask(), vertexColors: true, transparent: true, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 }),
    (() => {
      const uv = new Float32Array(SCORCHES * SCORCH_GRID * SCORCH_GRID * 2);
      for (let i = 0; i < SCORCHES * SCORCH_GRID * SCORCH_GRID; i++) {
        const cell = i % (SCORCH_GRID * SCORCH_GRID);
        uv[i * 2] = (cell % SCORCH_GRID) / (SCORCH_GRID - 1);
        uv[i * 2 + 1] = Math.floor(cell / SCORCH_GRID) / (SCORCH_GRID - 1);
      }
      return uv;
    })());
  private readonly scorchState: Scorch[] = Array.from({ length: SCORCHES }, () => ({ started: -Infinity, alpha: 0 }));
  private scorchNext = 0;
  private readonly light = new T.PointLight(0xffbe84, 0, 14, 2);
  private readonly slots: BlastSlot[] = Array.from({ length: HIGH.explosionSlots }, () => ({
    started: 0, normal: new T.Vector3(), tangent: new T.Vector3(), bitangent: new T.Vector3(),
  }));
  private readonly instanced = [this.canisters, this.flashes.mesh, this.fire.mesh, this.plumes.mesh, this.debris, this.shards];
  private readonly transform = new T.Object3D();
  private readonly direction = new T.Vector3();
  private readonly velocity = new T.Vector3();
  private readonly hold = new T.Vector3();
  private readonly offset = new T.Vector3();
  private readonly spinStep = new T.Quaternion();
  private readonly tint = new T.Color();
  private readonly tracked = new Map<number, Canister>();
  private readonly impacts: (GrenadeImpact & { tick: number })[] = [];
  private frame = 0;
  private quality: GraphicsQuality = GRAPHICS_QUALITY.medium;
  private accepted = 0;
  private recycled = 0;
  private dropped = 0;
  private smokeCount = 0;
  private dustCount = 0;
  private waveCount = 0;
  private shrapnelCount = 0;
  private sparkCount = 0;
  private updateMs = 0;
  private active = 0;
  private detonationTick = -1;
  private snapshotFloor = -1;
  private last?: ExplosionEvent;
  world?: WorldDefinition;
  /** Contact of a flying canister with the ground or a wall, derived from authoritative positions. */
  onImpact?: (impact: GrenadeImpact) => void;

  constructor(scene: T.Scene) {
    for (const mesh of this.instanced) {
      mesh.count = 0;
      mesh.frustumCulled = false;
      mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
      if (mesh !== this.canisters) {
        mesh.setColorAt(0, CORE);
        mesh.instanceColor!.setUsage(T.DynamicDrawUsage);
      }
      scene.add(mesh);
    }
    this.canisters.castShadow = true;
    scene.add(this.waves.mesh, this.scorches.mesh);
    this.scorches.mesh.renderOrder = -1;
    this.waves.mesh.renderOrder = 0;
    this.plumes.mesh.renderOrder = 1;
    this.shards.renderOrder = 2;
    this.flashes.mesh.renderOrder = 2;
    this.fire.mesh.renderOrder = 2;
    scene.add(this.light);
  }

  setQuality(quality: GraphicsQuality): void {
    this.quality = quality;
    this.clear();
  }

  explode(event: ExplosionEvent, now: number, camera: T.Camera): void {
    if (!Number.isFinite(event.x) || !Number.isFinite(event.y) || !Number.isFinite(event.z) ||
        !Number.isFinite(event.radius) || event.radius <= 0) return;
    this.accepted++;
    this.last = event;
    this.detonationTick = Math.max(this.detonationTick, event.tick);
    this.tracked.delete(event.id);
    const distance = camera.position.distanceTo(this.direction.set(event.x, event.y, event.z));
    if (distance > 105) { this.dropped++; return; }
    let chosen: BlastSlot | undefined;
    let score = distance;
    for (let i = 0; i < this.quality.explosionSlots; i++) {
      const slot = this.slots[i];
      if (!slot.event || now - slot.started >= BLAST_SECONDS * 1000) { chosen = slot; break; }
      const { x, y, z } = slot.event;
      const cost = camera.position.distanceTo(this.direction.set(x, y, z)) + (now - slot.started) * .037;
      if (cost >= score) { score = cost; chosen = slot; }
    }
    if (!chosen) { this.dropped++; return; }
    if (chosen.event) this.recycled++;
    chosen.event = event;
    chosen.started = now;
    const normal = event.contact?.normal;
    chosen.normal.set(0, 1, 0);
    if (normal?.every(Number.isFinite)) {
      chosen.normal.fromArray(normal);
      if (chosen.normal.lengthSq() < .01) chosen.normal.copy(UP);
      chosen.normal.normalize();
    }
    chosen.tangent.crossVectors(chosen.normal, Math.abs(chosen.normal.y) > .85 ? SIDE : UP).normalize();
    chosen.bitangent.crossVectors(chosen.normal, chosen.tangent);
    this.scorch(event, now);
  }

  clear(resetMatch = false): void {
    for (const slot of this.slots) slot.event = undefined;
    for (const mesh of this.instanced) mesh.count = 0;
    for (const scorch of this.scorchState) { scorch.started = -Infinity; scorch.alpha = 0; }
    this.waves.mesh.geometry.setDrawRange(0, 0);
    this.scorches.mesh.geometry.setDrawRange(0, 0);
    this.scorches.color.array.fill(0);
    this.scorches.color.clearUpdateRanges();
    this.scorches.color.needsUpdate = true;
    this.tracked.clear();
    this.impacts.length = 0;
    this.light.intensity = this.active = this.smokeCount = this.dustCount = this.waveCount = this.updateMs = 0;
    this.shrapnelCount = this.sparkCount = 0;
    this.last = undefined;
    if (resetMatch) this.detonationTick = this.snapshotFloor = -1;
  }

  fence(tick: number): void {
    this.clear();
    this.snapshotFloor = Math.max(this.snapshotFloor, tick);
  }

  metrics() {
    return { grenades: this.canisters.count, blasts: this.active, cap: this.quality.explosionSlots,
      flashes: this.flashes.mesh.count, fire: this.fire.mesh.count, smoke: this.smokeCount, dust: this.dustCount,
      debris: this.debris.count, shards: this.shrapnelCount, sparks: this.sparkCount, waves: this.waveCount, scorches: this.scorchState.filter((s) => s.alpha > 0).length,
      lights: Number(this.light.intensity > 0), accepted: this.accepted, dropped: this.dropped, recycled: this.recycled,
      updateMs: this.updateMs, last: this.last };
  }

  /** A ground-hugging scorch mark under a blast close to the ground. Persists after the smoke. */
  private scorch(event: ExplosionEvent, now: number): void {
    const { x, y, z, radius, contact } = event;
    const ground = groundHeight(this.world, x, z);
    if (y - ground > .6 || (contact?.normal && contact.normal[1] < .5)) return;
    const index = this.scorchNext;
    this.scorchNext = (this.scorchNext + 1) % SCORCHES;
    this.scorchState[index].started = now;
    const size = T.MathUtils.clamp(radius * .21, 1.2, 2.6);
    const turn = event.id * 2.39996, cos = Math.cos(turn), sin = Math.sin(turn);
    const base = index * SCORCH_GRID * SCORCH_GRID;
    const position = this.scorches.position;
    for (let r = 0; r < SCORCH_GRID; r++) {
      for (let c = 0; c < SCORCH_GRID; c++) {
        const u = (c / (SCORCH_GRID - 1) * 2 - 1) * size, v = (r / (SCORCH_GRID - 1) * 2 - 1) * size;
        const px = x + u * cos - v * sin, pz = z + u * sin + v * cos;
        position.setXYZ(base + r * SCORCH_GRID + c, px, groundHeight(this.world, px, pz) + .035, pz);
      }
    }
    position.clearUpdateRanges();
    position.addUpdateRange(base * 3, SCORCH_GRID * SCORCH_GRID * 3);
    position.needsUpdate = true;
    this.scorches.mesh.geometry.setDrawRange(0, SCORCHES * (SCORCH_GRID - 1) ** 2 * 6);
  }

  private drawScorches(now: number): void {
    const color = this.scorches.color;
    let any = false;
    for (let i = 0; i < SCORCHES; i++) {
      const scorch = this.scorchState[i];
      const age = (now - scorch.started) / 1000;
      const alpha = age < 0 || age >= SCORCH_SECONDS ? 0 :
        Math.min(1, age / .12) * Math.min(1, (SCORCH_SECONDS - age) / SCORCH_FADE) * .88;
      if (alpha === scorch.alpha) { any ||= alpha > 0; continue; }
      scorch.alpha = alpha;
      any ||= alpha > 0;
      const base = i * SCORCH_GRID * SCORCH_GRID;
      for (let n = 0; n < SCORCH_GRID * SCORCH_GRID; n++) color.setXYZW(base + n, SCORCH.r, SCORCH.g, SCORCH.b, alpha);
      color.needsUpdate = true;
    }
    if (!any) this.scorches.mesh.geometry.setDrawRange(0, 0);
  }

  private canister(id: number, now: number): Canister {
    let state = this.tracked.get(id);
    if (!state) {
      state = { frame: this.frame, quaternion: new T.Quaternion().setFromEuler(new T.Euler(id * 1.7, id * 2.3, id * .9)),
        axis: new T.Vector3(1, 0, 0), spin: 11 + rnd(id, 1) * 7, x: NaN, y: NaN, z: NaN, at: now,
        trail: new Float32Array(TRAIL * 3), trailAt: new Float64Array(TRAIL).fill(-Infinity), trailHead: 0 };
      this.tracked.set(id, state);
    }
    state.frame = this.frame;
    return state;
  }

  /** Authoritative sample of a canister: a sharp loss of falling speed or a horizontal reversal is a contact. */
  private observe(g: GrenadeState, tick: number, now: number): void {
    const state = this.canister(g.id, now);
    const last = state.sample ?? (g.release ? { tick: g.release.tick, x: g.release.x, y: g.release.y, z: g.release.z,
      vx: NaN, vy: NaN, vz: NaN } : undefined);
    if (!last) { state.sample = { tick, x: g.x, y: g.y, z: g.z, vx: NaN, vy: NaN, vz: NaN }; return; }
    if (tick <= last.tick) return;
    const seconds = (tick - last.tick) / NET.tickHz;
    const vx = (g.x - last.x) / seconds, vy = (g.y - last.y) / seconds, vz = (g.z - last.z) / seconds;
    if (Number.isFinite(last.vy)) {
      const before = Math.hypot(last.vx, last.vz), after = Math.hypot(vx, vz);
      const floor = last.vy < -1.4 && vy > Math.min(-.4, last.vy * .3);
      const wall = before > 2 && last.vx * vx + last.vz * vz < -.15 * before * after;
      if (floor || wall) {
        this.impacts.push({ tick: last.tick + (tick - last.tick) * .5, x: g.x, y: g.y, z: g.z,
          strength: floor ? -last.vy : before, surface: impactSurface(this.world, g.x, g.z) });
      }
    }
    state.sample = { tick, x: g.x, y: g.y, z: g.z, vx, vy, vz };
  }

  private projectile(id: number, from: GrenadeState | NonNullable<GrenadeState['release']>, to: GrenadeState, alpha: number,
    now: number, flash: number, camera: T.Camera): void {
    if (this.canisters.count >= this.canisters.instanceMatrix.count) return;
    const state = this.canister(id, now);
    const pose = this.transform;
    pose.position.set(T.MathUtils.lerp(from.x, to.x, alpha), T.MathUtils.lerp(from.y, to.y, alpha), T.MathUtils.lerp(from.z, to.z, alpha));
    const { x, y, z } = pose.position;
    const dt = Math.min(.1, Math.max(0, (now - state.at) / 1000));
    if (Number.isFinite(state.x)) {
      const dx = x - state.x, dz = z - state.z;
      const travel = Math.hypot(dx, dz);
      if (travel > 1e-4) state.axis.set(dz, 0, -dx).normalize();
      // Tumbling in flight, rolling without slip on the ground, still at rest.
      const airborne = y - groundHeight(this.world, x, z) > .14;
      const angle = airborne ? state.spin * dt : travel / CANISTER_RADIUS;
      if (angle > 0) state.quaternion.premultiply(this.spinStep.setFromAxisAngle(state.axis, angle));
    }
    state.x = x; state.y = y; state.z = z;
    state.at = now;
    pose.quaternion.copy(state.quaternion);
    pose.scale.setScalar(1);
    pose.updateMatrix();
    this.canisters.setMatrixAt(this.canisters.count++, pose.matrix);
    // The fuse head smokes faintly and glows: a readable track in flight and a marker where the canister lies.
    this.offset.set(0, CANISTER_RADIUS * 1.14 + .05, 0).applyQuaternion(state.quaternion).add(pose.position);
    const head = state.trailHead;
    if (now - state.trailAt[(head + TRAIL - 1) % TRAIL] >= TRAIL_STEP) {
      state.trail[head * 3] = this.offset.x;
      state.trail[head * 3 + 1] = this.offset.y;
      state.trail[head * 3 + 2] = this.offset.z;
      state.trailAt[head] = now;
      state.trailHead = (head + 1) % TRAIL;
    }
    if (flash > 0 && this.flashes.mesh.count < this.flashes.mesh.instanceMatrix.count) {
      const flicker = .75 + .25 * Math.sin(now * .061 + id) * Math.sin(now * .023 + id * 3);
      pose.position.copy(this.offset);
      this.sprite(this.flashes, camera, .16, .42 * flicker * Math.min(1, flash), EMBER, now * .01);
    }
  }

  private drawTrails(camera: T.Camera, now: number, windX: number, windZ: number): void {
    const position = this.transform.position;
    for (const state of this.tracked.values()) {
      for (let i = 0; i < TRAIL; i++) {
        const life = (now - state.trailAt[i]) / 1000 / TRAIL_LIFE;
        if (!(life >= 0 && life < 1) || this.plumes.mesh.count >= this.plumes.mesh.instanceMatrix.count) continue;
        position.set(state.trail[i * 3] + windX * life * .12, state.trail[i * 3 + 1] + life * .32, state.trail[i * 3 + 2] + windZ * life * .12);
        this.sprite(this.plumes, camera, .07 + life * .3, (1 - life) ** 1.4 * .38, FUSE_SMOKE, i * 1.3 + life);
      }
    }
  }

  draw(a: PlayersSnapshot | undefined, b: PlayersSnapshot | undefined, alpha: number, head: number, camera: T.Camera,
    now: number, flash: number, reduced: boolean, windX: number, windZ: number): void {
    const started = performance.now();
    this.frame++;
    for (const mesh of this.instanced) mesh.count = 0;
    this.active = this.smokeCount = this.dustCount = this.waveCount = this.shrapnelCount = this.sparkCount = 0;
    this.light.intensity = 0;
    let tick = Infinity;
    if (!b || b.tick < this.snapshotFloor) this.impacts.length = 0;
    else {
      if (!a || a.tick < this.snapshotFloor) a = b;
      tick = T.MathUtils.lerp(a.tick, b.tick, alpha);
      const cutoff = Math.max(head, this.detonationTick);
      // Granaten des Sperrfeuers (8.4B) fallen aus dem Himmel: kein Kanister, keine Wurf- und Aufprallgeräusche.
      for (const g of b.grenades ?? []) if (cutoff < g.detonates && !g.shell) this.observe(g, b.tick, now);
      for (const g of a.grenades ?? []) {
        if (g.shell || cutoff >= g.detonates || tick >= g.detonates || (g.release && tick < g.release.tick)) continue;
        this.projectile(g.id, g, b.grenades?.find((next) => next.id === g.id) ?? g, alpha, now, flash, camera);
      }
      for (const g of b.grenades ?? []) {
        const release = g.release;
        if (g.shell || !release || tick < release.tick || cutoff >= g.detonates || a.grenades?.some((before) => before.id === g.id)) continue;
        this.projectile(g.id, release, g, b.tick > release.tick ? (tick - release.tick) / (b.tick - release.tick) : 0, now, flash, camera);
      }
    }
    // Contact sounds play when the interpolated pose reaches the contact, not when the sample arrives.
    for (let i = this.impacts.length - 1; i >= 0; i--) {
      const impact = this.impacts[i];
      if (impact.tick > tick) continue;
      this.impacts.splice(i, 1);
      this.onImpact?.(impact);
    }
    this.drawTrails(camera, now, T.MathUtils.clamp(windX, -4, 4), T.MathUtils.clamp(windZ, -4, 4));
    for (const [id, state] of this.tracked) {
      // Forget canisters that left the snapshots, once their fuse smoke has faded.
      if (state.frame !== this.frame && now - state.at > TRAIL_LIFE * 1000) this.tracked.delete(id);
    }
    let bestLight = 0, waves = 0;
    for (const slot of this.slots) {
      if (!slot.event) continue;
      const age = Math.max(0, (now - slot.started) / 1000);
      if (age >= BLAST_SECONDS) { slot.event = undefined; continue; }
      this.active++;
      bestLight = this.drawBlast(slot, slot.event, camera, age, flash, reduced, windX, windZ, bestLight);
      if (age < RING_LIFE && this.wave(waves, slot.event, age)) waves++;
    }
    this.waveCount = waves;
    this.waves.mesh.geometry.setDrawRange(0, waves * WAVE_SEGMENTS * (WAVE_ROWS - 1) * 6);
    if (waves) {
      for (const attribute of [this.waves.position, this.waves.color]) {
        attribute.clearUpdateRanges();
        attribute.addUpdateRange(0, waves * WAVE_SEGMENTS * WAVE_ROWS * attribute.itemSize);
        attribute.needsUpdate = true;
      }
    }
    this.drawScorches(now);
    for (const mesh of this.instanced) {
      if (!mesh.count) continue;
      this.upload(mesh.instanceMatrix, mesh.count);
      if (mesh.instanceColor) this.upload(mesh.instanceColor, mesh.count);
    }
    this.upload(this.flashes.opacity, this.flashes.mesh.count);
    this.upload(this.fire.opacity, this.fire.mesh.count);
    this.upload(this.plumes.opacity, this.plumes.mesh.count);
    this.updateMs = performance.now() - started;
  }

  private upload(attribute: T.BufferAttribute, count: number): void {
    if (!count) return;
    attribute.clearUpdateRanges();
    attribute.addUpdateRange(0, count * attribute.itemSize);
    attribute.needsUpdate = true;
  }

  private sprite(batch: ReturnType<typeof billboards>, camera: T.Camera, size: number, opacity: number, color: T.Color,
    rotation = 0, aspect = 1): void {
    if (batch.mesh.count >= batch.mesh.instanceMatrix.count) return;
    const pose = this.transform;
    pose.quaternion.copy(camera.quaternion);
    pose.rotateZ(rotation);
    pose.scale.set(size, size * aspect, 1);
    pose.updateMatrix();
    const index = batch.mesh.count++;
    batch.mesh.setMatrixAt(index, pose.matrix);
    batch.mesh.setColorAt(index, color);
    batch.opacity.setX(index, opacity);
  }

  /**
   * The shock front: a ragged ring of churned dust racing over the ground out to the blast radius, where it lingers
   * briefly. It marks how far the blast reaches.
   */
  private wave(index: number, event: ExplosionEvent, age: number): boolean {
    const { x, y, z, radius, id, contact } = event;
    if (y - groundHeight(this.world, x, z) > 1.2) return false;
    const grow = Math.min(1, age / WAVE_SECONDS);
    const front = radius * (1 - (1 - grow) ** 2.2);
    const fade = age < WAVE_SECONDS ? 1 : Math.max(0, 1 - (age - WAVE_SECONDS) / WAVE_FADE) ** 1.4;
    const material = explosionSurface(contact?.surface);
    const strength = (.38 + .3 * (1 - grow)) * fade * (material.sparks ? .7 : 1);
    if (strength <= .005) return false;
    const width = .5 + front * .16;
    const radii = [front - width, front - width * .4, front, front + .12 + width * .1];
    const alphas = [0, .5, 1, 0];
    const seed = id * 2.39996;
    const { position, color } = this.waves;
    const base = index * WAVE_SEGMENTS * WAVE_ROWS;
    for (let s = 0; s < WAVE_SEGMENTS; s++) {
      const angle = s / WAVE_SEGMENTS * Math.PI * 2;
      const ragged = 1 + .045 * Math.sin(angle * 5 + seed) + .025 * Math.sin(angle * 13 - seed * 2);
      const cos = Math.cos(angle) * ragged, sin = Math.sin(angle) * ragged;
      for (let r = 0; r < WAVE_ROWS; r++) {
        const distance = Math.max(0, radii[r]);
        const px = x + cos * distance, pz = z + sin * distance;
        const vertex = base + r * WAVE_SEGMENTS + s;
        position.setXYZ(vertex, px, groundHeight(this.world, px, pz) + .05 + .03 * r, pz);
        color.setXYZW(vertex, material.wave.r, material.wave.g, material.wave.b, alphas[r] * strength);
      }
    }
    return true;
  }

  private drawBlast(slot: BlastSlot, event: ExplosionEvent, camera: T.Camera, age: number, flash: number,
    reduced: boolean, windX: number, windZ: number, bestLight: number): number {
    const { x, y, z, radius, id, contact } = event;
    const position = this.transform.position;
    const centerY = Math.max(y, groundHeight(this.world, x, z) + .08);
    const distance = camera.position.distanceTo(position.set(x, centerY, z));
    const size = Math.min(radius, 16);
    const seed = id * 2.39996;
    const distant = distance > 32;
    const flashStrength = Math.min(1, flash) * (reduced ? .40 : 1) * T.MathUtils.clamp((distance - .55) / 3, .13, 1);
    const material = explosionSurface(contact?.surface);
    const driftX = T.MathUtils.clamp(windX, -4, 4);
    const driftZ = T.MathUtils.clamp(windZ, -4, 4);
    const detail = distant || reduced ? .5 : 1;

    // ---- Flash: a white-hot core, the first fire burst and a wide halo that lights the air for a moment.
    const fireStrength = (reduced ? .55 : 1) * (.45 + .55 * Math.min(1, flash)) * T.MathUtils.clamp((distance - .55) / 3, .2, 1);
    if (age < FLASH_LIFE && flashStrength > 0) {
      const t = age / FLASH_LIFE;
      const grow = 1 - (1 - Math.min(1, age / .07)) ** 2;
      position.set(x, centerY, z).addScaledVector(slot.normal, .35 + size * .05 * grow);
      if (age < .12) {
        this.sprite(this.flashes, camera, size * (.7 + age * 4), (1 - age / .12) ** 2 * .32 * flashStrength, HALO, seed * 3);
      }
      this.sprite(this.flashes, camera, size * (.18 + grow * .24), (1 - t) ** 2.2 * flashStrength,
        this.tint.copy(CORE).multiplyScalar(1.8), seed, 1.12);
      this.sprite(this.flashes, camera, size * (.28 + grow * .38 + t * .1), (1 - t) ** 1.3 * .8 * flashStrength,
        this.tint.copy(FIRE).multiplyScalar(1.5), -seed, .94);
      position.addScaledVector(slot.normal, size * .07 * t);
      this.sprite(this.flashes, camera, size * (.22 + grow * .28), (1 - t) ** 1.7 * .65 * flashStrength,
        this.tint.copy(EMBER).multiplyScalar(1.4), seed * 2, 1.25);
    }
    if (age < LIGHT_SECONDS && flashStrength > 0) {
      // A sharp spike with the flash, then the fireball keeps the surroundings flickering orange.
      const spike = Math.max(0, 1 - age / .1) ** 2;
      const flicker = .82 + .18 * Math.sin(age * 71 + seed) * Math.sin(age * 43 - seed);
      const decay = (spike * .65 + .5 * (1 - age / LIGHT_SECONDS) ** 1.4 * flicker) * flashStrength;
      const score = decay / (1 + distance * .14);
      if (score > bestLight && !reduced && distance < 40) {
        bestLight = score;
        this.light.position.set(x, centerY, z).addScaledVector(slot.normal, .8 + Math.min(1, age * 3));
        this.light.distance = Math.min(26, radius * 2);
        this.light.color.copy(LIGHT_HOT).lerp(LIGHT_FIRE, Math.min(1, age / .25));
        this.light.intensity = this.quality.explosionLight * decay;
      }
    }

    // ---- Fireball: billowing lobes burst out of the core, rise and cool from white through orange to a dull red.
    const fireSize = Math.min(radius, 12);
    const lobes = age < FIRE_SECONDS && fireStrength > 0 ? Math.ceil(this.quality.explosionFire * detail) : 0;
    for (let i = 0; i < lobes; i++) {
      const delay = i ? rnd(seed, i + 400) * .07 : 0;
      const span = .5 + rnd(seed, i + 410) * (FIRE_SECONDS - .55);
      const local = age - delay, life = local / span;
      if (local < 0 || life >= 1) continue;
      const angle = seed * .7 + i * 2.39996;
      const tilt = .3 + rnd(seed, i + 420) * .7;
      this.direction.copy(slot.tangent).multiplyScalar(Math.cos(angle) * tilt).addScaledVector(slot.bitangent, Math.sin(angle) * tilt)
        .addScaledVector(slot.normal, 1 - tilt * .55).normalize();
      const burst = 1 - (1 - Math.min(1, life * 2.8)) ** 3;
      const reach = fireSize * (.09 + .19 * rnd(seed, i + 430));
      position.set(x, centerY, z).addScaledVector(slot.normal, .25).addScaledVector(this.direction, reach * burst);
      // Hot gas is buoyant: the lobes lift ever faster as they burn out.
      position.y += life * life * (1.4 + fireSize * .17);
      position.y = Math.max(position.y, groundHeight(this.world, position.x, position.z) + .2);
      const scale = fireSize * (.23 + .16 * rnd(seed, i + 440)) * (.45 + .75 * Math.sqrt(life));
      const heat = (1 - life) ** .8;
      this.sprite(this.fire, camera, scale, Math.min(1, local * 30) * (1 - life) ** 1.5 * .85 * fireStrength,
        flame(this.tint, .14 + life * 1.1, .3 + 1.3 * heat), angle + life * (i % 2 ? 1.3 : -1.3), 1.05 + .25 * rnd(seed, i + 450));
    }

    // ---- Flame tongues: short jets that lick outwards along the ground and upwards in the first moments.
    const jets = age < .36 && fireStrength > 0 ? jetCount(Math.ceil(this.quality.explosionFire * detail)) : 0;
    for (let i = 0; i < jets; i++) {
      const span = .2 + rnd(seed, i + 460) * .16;
      const life = age / span;
      if (life >= 1) continue;
      const angle = seed * 1.3 + (i + rnd(seed, i + 470) * .6) / jets * Math.PI * 2;
      const tilt = .65 + rnd(seed, i + 480) * .35;
      this.direction.copy(slot.tangent).multiplyScalar(Math.cos(angle) * tilt).addScaledVector(slot.bitangent, Math.sin(angle) * tilt)
        .addScaledVector(slot.normal, .3 + .55 * rnd(seed, i + 490)).normalize();
      const length = fireSize * (.2 + .16 * rnd(seed, i + 500)) * (.35 + .65 * Math.min(1, life * 4));
      const width = fireSize * (.06 + .03 * rnd(seed, i + 510)) * (1 - life * .4);
      position.set(x, centerY, z).addScaledVector(slot.normal, .2).addScaledVector(this.direction, length * .5 + fireSize * .03);
      // Align the long axis with the jet as it appears on screen; a jet aimed at the camera looks short.
      this.offset.copy(this.direction).transformDirection(camera.matrixWorldInverse);
      const projected = Math.hypot(this.offset.x, this.offset.y);
      this.sprite(this.fire, camera, width, (1 - life) ** 1.5 * .95 * fireStrength,
        flame(this.tint, .1 + life * .6, 2.1 - life), Math.atan2(-this.offset.x, this.offset.y),
        Math.max(1, length * Math.max(.3, projected) / width));
    }

    // ---- Afterburn: small flickering flames in the crater that outlive the fireball.
    const groundBlast = contact && centerY - groundHeight(this.world, x, z) < .6 && slot.normal.y > .5;
    const embers = groundBlast && age < AFTERBURN_SECONDS && fireStrength > 0 && distance < 75
      ? afterburnCount(Math.ceil(this.quality.explosionFire * detail)) : 0;
    for (let i = 0; i < embers; i++) {
      const start = .12 + rnd(seed, i + 520) * .18;
      const span = 1.1 + rnd(seed, i + 530) * (AFTERBURN_SECONDS - 1.45);
      const life = (age - start) / span;
      if (life < 0 || life >= 1) continue;
      const angle = seed * 2.7 + i * 2.39996;
      const spread = fireSize * (.025 + .09 * rnd(seed, i + 540));
      const px = x + (slot.tangent.x * Math.cos(angle) + slot.bitangent.x * Math.sin(angle)) * spread;
      const pz = z + (slot.tangent.z * Math.cos(angle) + slot.bitangent.z * Math.sin(angle)) * spread;
      const flicker = .62 + .38 * Math.sin(age * 23 + i * 5.1) * Math.sin(age * 37 + i * 1.7);
      const height = fireSize * (.075 + .05 * rnd(seed, i + 550)) * (1 - life * .55) * (.8 + .2 * flicker);
      position.set(px, groundHeight(this.world, px, pz) + height * .42, pz);
      this.sprite(this.fire, camera, height * .62, Math.min(1, (age - start) * 7) * (1 - life) ** 1.1 * .8 * flicker * fireStrength,
        flame(this.tint, .2 + life * .6, 1.5 * flicker), Math.sin(age * 3 + i) * .18, 1.65);
    }

    // ---- Shrapnel: hot fragments streak out to the edge of the blast radius.
    const shards = Math.floor(this.quality.explosionShards * detail);
    const glow = Math.max(.35, flashStrength);
    for (let i = 0; i < shards && age < .4; i++) {
      const speed = 34 + rnd(seed, i + 40) * 30;
      const reach = radius * (.78 + rnd(seed, i + 60) * .3);
      const travel = Math.min(reach, speed * age);
      const life = travel / reach;
      if (life >= 1 || this.shards.count >= this.shards.instanceMatrix.count) continue;
      const angle = rnd(seed, i + 80) * Math.PI * 2;
      const lift = rnd(seed, i + 100) * .32 - .04;
      this.direction.copy(slot.tangent).multiplyScalar(Math.cos(angle)).addScaledVector(slot.bitangent, Math.sin(angle))
        .addScaledVector(slot.normal, lift).normalize();
      const length = Math.min(1.9, .45 + speed * .02) * (1 - life * .45);
      position.set(x, centerY + .25, z).addScaledVector(this.direction, travel - length * .5);
      this.transform.quaternion.setFromUnitVectors(FORWARD, this.direction);
      const thick = .03 + .012 * (i % 3);
      this.transform.scale.set(thick, thick, length);
      this.transform.updateMatrix();
      this.shards.setMatrixAt(this.shards.count, this.transform.matrix);
      this.shards.setColorAt(this.shards.count++, this.tint.copy(SHARD).multiplyScalar(2 * (1 - life) ** .7 * glow));
      this.shrapnelCount++;
    }

    // ---- Glowing splinters: slower hot fragments on ballistic arcs with drag. They cool from white to red,
    //      every third one trails a thin smoke line, and they go out where they reach the ground.
    const sparks = Math.floor(this.quality.explosionSparks * detail);
    for (let i = 0; i < sparks; i++) {
      const span = .75 + rnd(seed, i + 600) * 1.05;
      if (age >= span) continue;
      const speed = 8 + rnd(seed, i + 610) * 16;
      const angle = seed * 2.1 + i * 2.39996;
      const elevation = .15 + rnd(seed, i + 620) * 1.2;
      this.velocity.copy(slot.tangent).multiplyScalar(Math.cos(angle) * Math.cos(elevation))
        .addScaledVector(slot.bitangent, Math.sin(angle) * Math.cos(elevation)).addScaledVector(slot.normal, Math.sin(elevation));
      const origin = this.offset.set(x, centerY, z).addScaledVector(slot.normal, .22);
      position.copy(origin).addScaledVector(this.velocity, sparkTravel(speed, age));
      position.y -= 4.9 * age * age;
      if (position.y < groundHeight(this.world, position.x, position.z) + .02) continue;
      const life = age / span;
      if (i % SPARK_SMOKE_EVERY === 0 && !distant) {
        for (let k = 1; k <= SPARK_SMOKE; k++) {
          const back = age - k * .065;
          if (back <= 0) break;
          const trailAge = age - back;
          const travel = sparkTravel(speed, back);
          this.hold.copy(position);
          position.set(origin.x + this.velocity.x * travel + driftX * trailAge * .1,
            origin.y + this.velocity.y * travel - 4.9 * back * back + trailAge * .35, origin.z + this.velocity.z * travel + driftZ * trailAge * .1);
          this.sprite(this.plumes, camera, .12 + trailAge * .55, (1 - life) * (1 - k / (SPARK_SMOKE + 1)) * .42,
            this.tint.copy(SOOT).lerp(ASH, trailAge * 2), i + k * 1.7);
          position.copy(this.hold);
        }
      }
      if (this.shards.count >= this.shards.instanceMatrix.count) continue;
      // Current velocity: drag slows the throw, gravity bends it down. The streak trails behind like motion blur.
      const fade = Math.exp(-SPARK_DRAG * age);
      this.direction.copy(this.velocity).multiplyScalar(speed * fade);
      this.direction.y -= 9.8 * age;
      const moving = Math.max(.001, this.direction.length());
      this.direction.divideScalar(moving);
      const length = T.MathUtils.clamp(moving * .05, .12, 1.1);
      position.addScaledVector(this.direction, -length * .5);
      this.transform.quaternion.setFromUnitVectors(FORWARD, this.direction);
      const thick = .032 + .014 * (i % 3);
      this.transform.scale.set(thick, thick, length);
      this.transform.updateMatrix();
      const twinkle = i % 4 === 0 ? .7 + .3 * Math.sin(age * 40 + i) : 1;
      this.shards.setMatrixAt(this.shards.count, this.transform.matrix);
      this.shards.setColorAt(this.shards.count++, flame(this.tint, life * .95, (.35 + 2.1 * (1 - life) ** 1.5) * twinkle * Math.max(.6, glow)));
      this.sparkCount++;
    }

    // ---- Dust dome: the pressure wave lifts a hemisphere of soil right above the detonation.
    if (contact && age < .7) {
      const grow = 1 - (1 - Math.min(1, age / .45)) ** 2.5;
      position.set(x, centerY + size * .06 * grow, z);
      this.sprite(this.plumes, camera, size * (.16 + .46 * grow), (1 - age / .7) ** 2 * material.density * 1.25, material.dust, seed, .72);
    }

    // ---- Smoke column: dark, fire-lit at first, rising fast, then slowing, widening and drifting with the wind.
    const smoke = Math.ceil(this.quality.explosionSmoke * detail);
    for (let i = 0; i < smoke; i++) {
      // The first two puffs are the dense burst cloud that hangs low; the others build the rising column.
      const burst = i < 2;
      const span = burst ? 1.7 + rnd(seed, i) * .4 : 2.6 + rnd(seed, i) * 1.5;
      const life = age / span;
      if (life >= 1) continue;
      const angle = seed + i * 2.39996;
      const spread = size * (burst ? .03 : .035 + .05 * rnd(seed, i + 7)) + size * (burst ? .05 : .11) * Math.sqrt(life);
      const rise = (burst ? .5 : 2.2 + rnd(seed, i + 13) * 2.6) * (1 - Math.exp(-life * 3.4));
      position.set(x + Math.cos(angle) * spread + driftX * life * span * .45, centerY + .3 + rise,
        z + Math.sin(angle) * spread + driftZ * life * span * .45);
      position.y = Math.max(position.y, groundHeight(this.world, position.x, position.z) + .25);
      this.tint.copy(LIT_SMOKE).lerp(SOOT, Math.min(1, age / .28)).lerp(ASH, life * .7);
      if (i % 3 === 0) this.tint.lerp(material.dust, .35);
      const fadeIn = Math.min(1, .25 + age * 9);
      this.sprite(this.plumes, camera, size * (burst ? .2 + .26 * Math.sqrt(life) : .15 + .32 * Math.sqrt(life)) * (.85 + .3 * rnd(seed, i + 21)),
        fadeIn * (1 - life) ** 1.4 * (burst ? .92 : .82), this.tint, angle + life * (i % 2 ? -.8 : .8), 1.06);
      this.smokeCount++;
    }

    // ---- Ejecta and ring dust: soil thrown up at the crater and kicked up where the shock front passes.
    const ring = contact && distance < 70 ? Math.ceil(this.quality.explosionDust * detail) : 0;
    const ejecta = Math.ceil(ring / 3);
    for (let i = 0; i < ejecta && age < 1.3; i++) {
      const life = age / 1.3;
      const angle = seed * 1.37 + i * 2.39996;
      const spread = size * (.05 + i % 3 * .015 + Math.sqrt(life) * .14);
      position.set(x, centerY, z).addScaledVector(slot.tangent, Math.cos(angle) * spread)
        .addScaledVector(slot.bitangent, Math.sin(angle) * spread).addScaledVector(slot.normal, .2 + (1.2 + i % 3 * .4) * Math.sqrt(life));
      position.x += driftX * life * life * material.wind;
      position.z += driftZ * life * life * material.wind;
      position.y = Math.max(position.y, groundHeight(this.world, position.x, position.z) + .18);
      this.sprite(this.plumes, camera, size * (.13 + life * .17), Math.min(1, age * 12) * (1 - life) ** 1.3 * material.density,
        material.dust, angle, .86);
      this.dustCount++;
    }
    for (let i = 0; i < ring; i++) {
      // Most puffs sit near the edge, so the outline of the blast reads clearly on any terrain.
      const reach = .55 + .45 * Math.sqrt(rnd(seed, i + 200));
      const born = WAVE_SECONDS * (1 - (1 - reach) ** (1 / 2.2));
      const life = (age - born) / (1.3 + rnd(seed, i + 220) * .5);
      if (life < 0 || life >= 1) continue;
      const angle = (i + rnd(seed, i + 240) * .7) / ring * Math.PI * 2 + seed;
      const spread = radius * reach + life * .9;
      const px = x + Math.cos(angle) * spread + driftX * life * life * material.wind * 1.5;
      const pz = z + Math.sin(angle) * spread + driftZ * life * life * material.wind * 1.5;
      position.set(px, groundHeight(this.world, px, pz) + .25 + life * (.6 + .5 * reach), pz);
      this.sprite(this.plumes, camera, .75 + size * .06 + life * (1.2 + size * .08),
        Math.min(1, life * 7) * (1 - life) ** 1.5 * Math.min(.55, material.density * 1.15), material.dust, angle, .7);
      this.dustCount++;
    }

    // ---- Debris: clods, stones and chips on ballistic arcs. They vanish where they hit the ground.
    const fragments = Math.floor(this.quality.explosionDebris * detail);
    for (let i = 0; i < fragments; i++) {
      const accent = i % 3 === 0;
      const spark = contact && material.sparks && accent;
      const outward = (spark ? 7 : 2.2) + rnd(seed, i + 300) * (spark ? 9 : 7.5);
      const upward = (spark ? 2 : 3.4) + rnd(seed, i + 320) * 6.5;
      const angle = seed * 1.75 + i * 2.39996;
      const t = Math.min(age, 2.2);
      position.set(x, centerY, z).addScaledVector(slot.tangent, Math.cos(angle) * outward * t)
        .addScaledVector(slot.bitangent, Math.sin(angle) * outward * t)
        .addScaledVector(slot.normal, .1 + upward * t);
      position.y -= 4.9 * t * t;
      if (age >= 2.2 || position.y < groundHeight(this.world, position.x, position.z) + .025) continue;
      if (spark && age > .45) continue;
      this.transform.rotation.set(age * (8 + i % 5) + i, age * 7, age * 5 + seed);
      const fragment = (.03 + (i % 4) * .014) * (spark ? .7 : 1);
      this.transform.scale.set(fragment * (spark ? 3 : 1.4), fragment * (accent ? material.flake : 1), fragment);
      this.transform.updateMatrix();
      this.debris.setMatrixAt(this.debris.count, this.transform.matrix);
      this.debris.setColorAt(this.debris.count++, spark ? FIRE : accent ? material.accent : material.fragments);
    }
    return bestLight;
  }
}
