import * as T from 'three';
import { groundHeight, isGroundPosture } from '@freefall/shared';
import type { HazardSnapshot, ExplosionEvent, PostureState, WorldDefinition } from '@freefall/shared';
import { decalSample } from './TerrainDecals.ts';
import { landscapeNoise, randomSource, smoothstep } from './noise.ts';

/**
 * Marks on the ground that stay a while and fade: boot prints and drag marks of the operators in snow and sand,
 * soot of explosions, burns of nest acid, splashes of swarm blood and small bullet scuffs.
 *
 * Two ring buffers draped over the heightfield: small marks are quads with their corners on the ground, large ones
 * (soot, acid, blood pools) a 6 × 6 grid. A slot is written once when the mark appears (positions, normals, atlas UVs,
 * tint, birth and lifetime); the shader fades it from the time uniform and moves expired slots out of the view, so
 * the CPU touches nothing per frame. Both meshes share one lit material (shadows, fog, valley fog), drawn after the
 * terrain decals with a polygon offset.
 */

export type MarkKind = 'boot' | 'drag' | 'scorch' | 'acid' | 'blood' | 'splash' | 'scuff';

/** Atlas tile (column, row) of each kind; 4 × 2 tiles of 128 px. */
const TILES: Record<MarkKind, readonly [number, number]> = {
  boot: [0, 0], drag: [1, 0], scorch: [2, 0], acid: [3, 0], blood: [0, 1], splash: [1, 1], scuff: [2, 1],
};
const TILE = 128, COLUMNS = 4, ROWS = 2, PAD = 4;

/** Footprints by biome: tint of the impression and how long it lasts (s). Other biomes keep no prints. */
export const PRINT_GROUNDS: Readonly<Record<string, { tint: readonly [number, number, number]; life: number }>> = {
  ice: { tint: [.66, .74, .86], life: 75 },
  desert: { tint: [.66, .5, .34], life: 50 },
};

/** Lifetimes in seconds. */
export const MARK_LIFE = { scorch: 150, acid: 110, blood: 70, pool: 100, scuff: 28 } as const;

const STRIDE = .72;
const DRAG_STEP = .42;

function paintAtlas(): T.DataTexture {
  const width = TILE * COLUMNS, height = TILE * ROWS;
  const data = new Uint8Array(width * height * 4);
  const random = randomSource(4417);
  const put = (kind: MarkKind, fn: (u: number, v: number) => [number, number, number, number]) => {
    const [column, row] = TILES[kind];
    for (let j = 0; j < TILE; j++) for (let i = 0; i < TILE; i++) {
      // Content inside the padding, so mip levels do not bleed between tiles.
      const u = (i + .5 - PAD) / (TILE - 2 * PAD), v = (j + .5 - PAD) / (TILE - 2 * PAD);
      const [r, g, b, a] = u < 0 || v < 0 || u > 1 || v > 1 ? [.5, .5, .5, 0] : fn(u, v);
      const k = ((row * TILE + j) * width + column * TILE + i) * 4;
      data[k] = Math.round(Math.max(0, Math.min(1, r)) * 255);
      data[k + 1] = Math.round(Math.max(0, Math.min(1, g)) * 255);
      data[k + 2] = Math.round(Math.max(0, Math.min(1, b)) * 255);
      data[k + 3] = Math.round(Math.max(0, Math.min(1, a)) * 255);
    }
  };
  // Boot sole, heel at v = 0, toe at v = 1: a pressed-in sole with tread bars and a soft raised rim.
  put('boot', (u, v) => {
    const x = (u - .5) * 2, y = v;
    const width = y < .36 ? .5 : .5 + .2 * Math.sin(Math.min(1, (y - .36) / .5) * Math.PI * .5) - (y > .86 ? (y - .86) * 2.4 : 0);
    const heel = y < .08 ? Math.sqrt(Math.max(0, 1 - ((.08 - y) / .08) ** 2)) : 1;
    const toe = y > .86 ? Math.sqrt(Math.max(0, 1 - ((y - .86) / .14) ** 2)) : 1;
    const edge = Math.abs(x) / Math.max(.01, width * heel * toe);
    const inside = 1 - smoothstep(.86, 1, edge);
    const rim = smoothstep(.85, 1, edge) * (1 - smoothstep(1, 1.35, edge));
    const arch = y > .38 && y < .52 ? .08 : 0;
    const tread = Math.abs(Math.sin(y * 46)) > .55 && y > .04 && y < .96 ? .82 : 1;
    const shade = inside * (.74 + arch) * tread + rim * 1.12 + (1 - inside - rim) * 1;
    const alpha = Math.max(inside * .9, rim * .45) * smoothstep(-.02, .04, y) * smoothstep(1.02, .96, y);
    return [shade, shade, shade, alpha];
  });
  // Drag: a broad smear along v, streaked lengthwise, ends soft (segments overlap).
  put('drag', (u, v) => {
    const x = Math.abs(u - .5) * 2;
    const streaks = .82 + .18 * Math.sin(u * 41 + landscapeNoise(u * 6, v * 2, 7) * 4);
    const body = 1 - smoothstep(.55, .98, x + (landscapeNoise(u * 5, v * 7, 9) - .5) * .25);
    const ends = smoothstep(0, .18, v) * smoothstep(1, .82, v);
    const rim = smoothstep(.7, .9, x) * (1 - smoothstep(.9, 1, x));
    const shade = .76 * streaks + rim * .3;
    return [shade, shade, shade, Math.max(body * .78, rim * .35) * ends];
  });
  put('scorch', (u, v) => {
    const [r, g, b, a] = decalSample('scorch', u, v);
    return [r, g, b, a];
  });
  // Acid burn: corroded dark centre, crusted yellow-green ring, pitted.
  put('acid', (u, v) => {
    const x = u * 2 - 1, y = v * 2 - 1, r = Math.hypot(x, y);
    const n = landscapeNoise(u * 4 + 3, v * 4 + 1, 31);
    const edge = r + (n - .5) * .35;
    const pits = smoothstep(.62, .75, landscapeNoise(u * 18, v * 18, 33));
    const crust = smoothstep(.55, .78, edge) * (1 - smoothstep(.8, .95, edge));
    const centre = 1 - smoothstep(.5, .8, edge);
    const color: [number, number, number] = [.16 + crust * .34 - pits * .06, .17 + crust * .4 - pits * .05, .05 + crust * .06];
    return [...color, Math.max(centre * .85, crust * .9) * (1 - smoothstep(.88, 1, edge))];
  });
  // Swarm blood, a pool: dark amber ichor with satellite drops.
  const drops = Array.from({ length: 14 }, () => [random() * Math.PI * 2, .55 + random() * .4, .04 + random() * .06] as const);
  put('blood', (u, v) => {
    const x = u * 2 - 1, y = v * 2 - 1, r = Math.hypot(x, y), a = Math.atan2(y, x);
    const n = landscapeNoise(u * 3.5 + 5, v * 3.5 + 2, 41);
    let cover = 1 - smoothstep(.36, .5, r + (n - .5) * .32 + .06 * Math.sin(a * 5));
    for (const [angle, distance, size] of drops) {
      cover = Math.max(cover, 1 - smoothstep(size * .7, size, Math.hypot(x - Math.cos(angle) * distance, y - Math.sin(angle) * distance)));
    }
    const thick = 1 - smoothstep(0, .45, r);
    return [.3 - thick * .1, .19 - thick * .06, .05, cover * .92];
  });
  // Splash of a hit: streaks thrown in one direction (+v).
  put('splash', (u, v) => {
    const x = u * 2 - 1, y = v * 2 - 1;
    const n = landscapeNoise(u * 6, v * 6, 43);
    const core = 1 - smoothstep(.12, .3, Math.hypot(x, y + .35) + (n - .5) * .2);
    const fan = smoothstep(-.4, .2, y) * (1 - smoothstep(.6, .95, Math.hypot(x, y + .35)));
    const streak = Math.pow(Math.abs(Math.sin(Math.atan2(x, y + .45) * 9 + n * 2)), 10) * fan;
    const dots = smoothstep(.74, .82, landscapeNoise(u * 22, v * 22, 47)) * fan;
    return [.29, .18, .05, Math.min(.9, Math.max(core, streak, dots))];
  });
  // Bullet scuff: small dark crater with a lighter thrown-up ring.
  put('scuff', (u, v) => {
    const r = Math.hypot(u * 2 - 1, v * 2 - 1) + (landscapeNoise(u * 8, v * 8, 51) - .5) * .25;
    const hole = 1 - smoothstep(.18, .34, r);
    const ring = smoothstep(.28, .45, r) * (1 - smoothstep(.55, .9, r));
    const shade = .35 + ring * .75;
    return [shade, shade * .97, shade * .93, Math.max(hole * .9, ring * .4)];
  });
  const texture = new T.DataTexture(data, width, height, T.RGBAFormat);
  texture.colorSpace = T.SRGBColorSpace;
  texture.generateMipmaps = true;
  texture.minFilter = T.LinearMipmapLinearFilter;
  texture.magFilter = T.LinearFilter;
  texture.anisotropy = 4;
  texture.name = 'ground-marks';
  texture.needsUpdate = true;
  return texture;
}

let atlas: T.DataTexture | undefined;
/** The atlas is the same for every planet; built once per session. */
function markAtlas(): T.DataTexture { return atlas ??= paintAtlas(); }

/** One ring buffer of draped marks with `cells` × `cells` quads each. */
class MarkBuffer {
  readonly mesh: T.Mesh;
  private readonly cells: number;
  private readonly capacity: number;
  private readonly perSlot: number;
  private next = 0;
  private readonly position: T.BufferAttribute;
  private readonly normal: T.BufferAttribute;
  private readonly uv: T.BufferAttribute;
  private readonly color: T.BufferAttribute;
  private readonly time: T.BufferAttribute;

  constructor(name: string, cells: number, capacity: number, material: T.Material) {
    this.cells = cells;
    this.capacity = capacity;
    const side = cells + 1;
    this.perSlot = side * side;
    const vertices = capacity * this.perSlot;
    const geometry = new T.BufferGeometry();
    const attribute = (size: number) => new T.BufferAttribute(new Float32Array(vertices * size), size).setUsage(T.DynamicDrawUsage);
    geometry.setAttribute('position', this.position = attribute(3));
    geometry.setAttribute('normal', this.normal = attribute(3));
    geometry.setAttribute('uv', this.uv = attribute(2));
    geometry.setAttribute('color', this.color = attribute(3));
    geometry.setAttribute('markTime', this.time = attribute(2));
    // Every slot starts expired.
    for (let i = 0; i < vertices; i++) this.time.setXY(i, -1e6, 1);
    const indices: number[] = [];
    for (let s = 0; s < capacity; s++) for (let j = 0; j < cells; j++) for (let i = 0; i < cells; i++) {
      // u runs to the right of the mark, v forward: this winding faces up.
      const a = s * this.perSlot + j * side + i, b = a + 1, c = a + side, d = c + 1;
      indices.push(a, b, c, b, d, c);
    }
    geometry.setIndex(indices);
    // Marks are scattered over the map: bounds of the whole surface, never culled.
    geometry.boundingSphere = new T.Sphere(new T.Vector3(), 1e5);
    this.mesh = new T.Mesh(geometry, material);
    this.mesh.name = name;
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    this.mesh.renderOrder = 2;
  }

  /**
   * Writes the next slot: a mark centred at (x, z), `length` along `yaw` (v of the tile, 0 = sin/cos pointing -z like
   * the operator's forward), `width` across; `mirror` flips the tile (left boot).
   */
  add(world: WorldDefinition, kind: MarkKind, x: number, z: number, yaw: number, length: number, width: number,
    tint: readonly [number, number, number], born: number, life: number, mirror = false): void {
    const slot = this.next;
    this.next = (this.next + 1) % this.capacity;
    const side = this.cells + 1, first = slot * this.perSlot;
    const [column, row] = TILES[kind];
    const fx = Math.sin(yaw), fz = -Math.cos(yaw), rx = -fz, rz = fx;
    const inset = PAD / TILE;
    for (let j = 0; j < side; j++) for (let i = 0; i < side; i++) {
      const u = i / this.cells, v = j / this.cells;
      const px = x + rx * (u - .5) * width + fx * (v - .5) * length, pz = z + rz * (u - .5) * width + fz * (v - .5) * length;
      const h = groundHeight(world, px, pz);
      const dx = groundHeight(world, px + .3, pz) - groundHeight(world, px - .3, pz);
      const dz = groundHeight(world, px, pz + .3) - groundHeight(world, px, pz - .3);
      const n = 1 / Math.hypot(dx, .6, dz);
      const k = first + j * side + i;
      this.normal.setXYZ(k, -dx * n, .6 * n, -dz * n);
      this.position.setXYZ(k, px - dx * n * .03, h + .6 * n * .03, pz - dz * n * .03);
      const tu = mirror ? 1 - u : u;
      this.uv.setXY(k, (column + inset + tu * (1 - 2 * inset)) / COLUMNS, (row + inset + v * (1 - 2 * inset)) / ROWS);
      this.color.setXYZ(k, tint[0], tint[1], tint[2]);
      this.time.setXY(k, born, life);
    }
    for (const attribute of [this.position, this.normal, this.uv, this.color, this.time]) {
      attribute.addUpdateRange(first * attribute.itemSize, this.perSlot * attribute.itemSize);
      attribute.needsUpdate = true;
    }
  }

  clear(): void {
    for (let i = 0; i < this.time.count; i++) this.time.setXY(i, -1e6, 1);
    this.time.clearUpdateRanges();
    this.time.needsUpdate = true;
  }
}

interface Walker { x: number; z: number; left: boolean; drag: boolean; life: number }

/** Snapshot of one operator for the tracks: position, heading, posture, alive. */
export interface MarkWalker {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly hp: number;
  readonly life: number;
  readonly posture?: PostureState;
}

export class GroundMarks {
  readonly root = new T.Group();
  private readonly world: WorldDefinition;
  private readonly prints?: { tint: readonly [number, number, number]; life: number };
  private readonly small: MarkBuffer;
  private readonly large: MarkBuffer;
  private readonly material: T.MeshStandardMaterial;
  private readonly clock = { value: 0 };
  private readonly walkers = new Map<string, Walker>();
  private readonly hazards = new Map<string, HazardSnapshot>();
  private readonly random = randomSource(9203);
  private lastSplash = 0;

  constructor(world: WorldDefinition) {
    this.world = world;
    this.prints = world.biome ? PRINT_GROUNDS[world.biome] : undefined;
    const material = this.material = new T.MeshStandardMaterial({
      name: 'Ground marks', map: markAtlas(), vertexColors: true, transparent: true, depthWrite: false, metalness: 0, roughness: .9,
      polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
    });
    const clock = this.clock;
    material.customProgramCacheKey = () => 'ground-marks-v1';
    material.onBeforeCompile = (shader) => {
      shader.uniforms.markClock = clock;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec2 markTime;\nuniform float markClock;\nvarying float vMarkFade;')
        .replace('#include <project_vertex>', `#include <project_vertex>
          float markAge = markClock - markTime.x;
          // Quick appearance, long rest, slow fade over the last 40 % of the life.
          vMarkFade = smoothstep(0., .12, markAge) * (1. - smoothstep(markTime.y * .6, markTime.y, markAge));
          if (markAge < 0. || markAge > markTime.y) gl_Position = vec4(2., 2., 2., 1.);`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying float vMarkFade;')
        .replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.a *= vMarkFade;\nif (diffuseColor.a < .004) discard;');
    };
    this.small = new MarkBuffer('Ground marks small', 1, 320, material);
    this.large = new MarkBuffer('Ground marks large', 5, 56, material);
    this.root.name = 'Ground marks';
    this.root.add(this.small.mesh, this.large.mesh);  }

  /** Advances the fade clock (seconds). */
  update(now: number): void { this.clock.value = now / 1000; }

  /**
   * Boot prints every stride and drag marks while prone, supine or sliding, in snow and sand. `walkers` are the
   * operators as rendered (own prediction, others from the snapshot).
   */
  track(walkers: readonly MarkWalker[], now: number): void {
    const prints = this.prints;
    if (!prints) return;
    const seen = new Set<string>();
    for (const walker of walkers) {
      seen.add(walker.id);
      const ground = groundHeight(this.world, walker.x, walker.z);
      const posture = walker.posture?.current;
      const dragging = posture !== undefined && (isGroundPosture(posture) || posture === 'DIVING' || posture === 'SLIDING' || posture === 'GETTING_UP');
      const grounded = walker.hp > 0 && walker.y - ground < (dragging ? .7 : .2);
      let state = this.walkers.get(walker.id);
      if (!state || state.life !== walker.life || !grounded) {
        this.walkers.set(walker.id, { x: walker.x, z: walker.z, left: false, drag: dragging, life: walker.life });
        continue;
      }
      const dx = walker.x - state.x, dz = walker.z - state.z, distance = Math.hypot(dx, dz);
      if (distance > 6) {
        // Teleport, respawn or a long snapshot gap: start over without a mark across the gap.
        Object.assign(state, { x: walker.x, z: walker.z, drag: dragging });
        continue;
      }
      if (dragging !== state.drag) Object.assign(state, { drag: dragging });
      const step = dragging ? DRAG_STEP : STRIDE;
      if (distance < step) continue;
      const yaw = Math.atan2(dx, -dz);
      const born = now / 1000;
      if (dragging) {
        // The segment covers the way since the last mark and overlaps the next one a little.
        this.small.add(this.world, 'drag', (state.x + walker.x) / 2, (state.z + walker.z) / 2, yaw, distance * 1.3, .62,
          prints.tint, born, prints.life);
      } else {
        state = Object.assign(state, { left: !state.left });
        const side = state.left ? -.13 : .13;
        const fx = Math.sin(yaw), fz = -Math.cos(yaw);
        this.small.add(this.world, 'boot', walker.x - fz * side, walker.z + fx * side, yaw + (state.left ? -.08 : .08), .31, .14,
          prints.tint, born, prints.life, state.left);
      }
      state.x = walker.x;
      state.z = walker.z;
    }
    for (const id of this.walkers.keys()) if (!seen.has(id)) this.walkers.delete(id);
  }

  /** Soot where a blast touched the ground (not for air bursts high above it). */
  blast(event: ExplosionEvent, now: number): void {
    const ground = groundHeight(this.world, event.x, event.z);
    if (event.y - ground > Math.max(1.2, event.radius * .45)) return;
    const orbital = event.grenade === 'orbital-strike';
    const size = Math.min(orbital ? 14 : 5.5, Math.max(1.6, event.radius * (orbital ? .85 : .62)));
    this.large.add(this.world, 'scorch', event.x, event.z, this.random() * Math.PI * 2, size, size, [1, 1, 1], now / 1000,
      MARK_LIFE.scorch * (orbital ? 1.5 : 1));
  }

  /**
   * Swarm blood under a hit: a splash thrown along the shot (`dx`, `dz`) for hits near the ground, a pool when the
   * creature dies (`size` metres across).
   */
  blood(x: number, y: number, z: number, dx: number, dz: number, now: number, killed: boolean, size = 1.2): void {
    const ground = groundHeight(this.world, x, z);
    if (y - ground > 2.6) return;
    const born = now / 1000, yaw = Math.atan2(dx, -dz);
    if (killed) {
      this.large.add(this.world, 'blood', x, z, this.random() * Math.PI * 2, size, size, [1, 1, 1], born, MARK_LIFE.pool);
      return;
    }
    // Rapid fire: at most a few splashes per second.
    if (now - this.lastSplash < 90) return;
    this.lastSplash = now;
    const reach = .35 + this.random() * .4, spread = .5 + this.random() * .35;
    this.small.add(this.world, 'splash', x + dx * reach * .5, z + dz * reach * .5, yaw + (this.random() - .5) * .5, spread * 1.5, spread,
      [1, 1, 1], born, MARK_LIFE.blood);
  }

  /** A small scuff where a bullet hit open ground. */
  scuff(x: number, y: number, z: number, normalY: number, now: number): void {
    if (normalY < .55 || Math.abs(y - groundHeight(this.world, x, z)) > .35 || this.random() < .35) return;
    const size = .22 + this.random() * .12;
    this.small.add(this.world, 'scuff', x, z, this.random() * Math.PI * 2, size, size, [1, 1, 1], now / 1000, MARK_LIFE.scuff);
  }

  /** Nest acid: when a pool has dried up, a corroded burn stays where it lay. */
  acid(hazards: readonly HazardSnapshot[] | undefined, now: number): void {
    const current = new Set<string>();
    for (const hazard of hazards ?? []) {
      const key = hazard.kind + ':' + hazard.startedAt + ':' + Math.round(hazard.x) + ':' + Math.round(hazard.z);
      current.add(key);
      this.hazards.set(key, hazard);
    }
    for (const [key, hazard] of this.hazards) {
      if (current.has(key)) continue;
      this.hazards.delete(key);
      const size = hazard.radius * 1.9;
      this.large.add(this.world, 'acid', hazard.x, hazard.z, this.random() * Math.PI * 2, size, size, [1, 1, 1], now / 1000, MARK_LIFE.acid);
    }
  }

  clear(): void {
    this.small.clear();
    this.large.clear();
    this.walkers.clear();
    this.hazards.clear();
  }

  dispose(): void {
    this.root.removeFromParent();
    this.small.mesh.geometry.dispose();
    this.large.mesh.geometry.dispose();
    this.material.dispose();
  }
}
