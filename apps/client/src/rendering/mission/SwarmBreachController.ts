import * as T from 'three';
import { WORLD_PROFILES, groundHeight } from '@freefall/shared';
import type { WorldDefinition } from '@freefall/shared';
import { NEST_ANATOMY, NET, NEST_COLLAPSE_TICKS, NEST_EXITS, NEST_EXIT_RADIUS, NEST_STAGES } from '@freefall/shared';
import type { HazardSnapshot, NestSnapshot } from '@freefall/shared';
import { randomSource, smoothstep } from '../environment/noise.ts';
import type { SurfaceMaterials } from '../environment/SurfaceMaterials.ts';
import { vivid } from '../ToneMapping.ts';
import {
  applyAcidPool, applyCreepWeb, applyNestTissue, buildNestShape, heartGeometry, legacyNestGround, nestFleshMaterial,
  nestPalette, poseNestShape, ventFunnel, ventLip, acidOverlayMaterial,
} from './NestSurface.ts';
import type { NestShape } from './NestSurface.ts';
import type { TraceDecal } from '../environment/WarTracePlacement.ts';

/** Höchstzahl der Brutschlünde je Nest (Bau, 8.4C). */
const MAX_EXITS = 4;
/** Tiefe eines Brutschlunds: geschlossen fast schwarz, offen glüht er von innen. */
const VENT_CLOSED = new T.Color(0x0b0403);
const VENT_OPEN = new T.Color(0xff6a24).multiplyScalar(1.6);

const MAX_NEST_VISUALS = 44;
/** Neue Nest-Meshes je Bild (verteilt den Aufbau beim Missionsstart). */
const BUILDS_PER_FRAME = 1;

/** Ein Nest als eigenes Mesh in Weltkoordinaten (siehe NestSurface). */
interface NestVisual {
  readonly mesh: T.Mesh;
  readonly shape: NestShape;
  readonly stage: NestSnapshot['stage'];
  readonly exits: number;
  /** Zuletzt gesetzte Höhe und Lebendigkeit (vermeidet Neuberechnung in ruhigen Bildern). */
  rise: number;
  alive: number;
}
/** Kriechgeflecht: so lange breitet es sich nach dem Wachsen zum Bau aus und so lange welkt es nach dem Kollaps (Ticks). */
const CREEP_SPREAD = 8 * NET.tickHz;
const CREEP_WITHER = 3 * NET.tickHz;

/**
 * Fläche des Kriechgeflechts um einen Bau (8.4C): Polarnetz bis `creepRadius`, das dem Gelände folgt. Das Muster (dichter
 * Teppich am Bau, Stränge nach außen, Boden dazwischen) schneidet der Shader aus (`applyCreepWeb`). Deckend und knapp über
 * dem Boden, damit das Relief des Geländes es nicht durchsticht.
 */
function creepGeometry(world: WorldDefinition | undefined, cx: number, cz: number, seed: number): T.BufferGeometry {
  const segments = 40, rings = 9, radius = NEST_ANATOMY.creepRadius;
  const base = groundHeight(world, cx, cz);
  const positions: number[] = [], radii: number[] = [], index: number[] = [];
  const random = randomSource(seed);
  const edge = Array.from({ length: segments }, () => .82 + random() * .18);
  positions.push(0, groundHeight(world, cx, cz) - base + .08, 0);
  radii.push(0);
  for (let ring = 1; ring <= rings; ring++) for (let s = 0; s < segments; s++) {
    const t = ring / rings;
    const angle = s / segments * Math.PI * 2;
    const r = radius * t * (t > .6 ? edge[s] + (1 - edge[s]) * (1 - t) : 1);
    const x = Math.sin(angle) * r, z = Math.cos(angle) * r;
    positions.push(x, groundHeight(world, cx + x, cz + z) - base + .06 + (1 - t) * .04, z);
    radii.push(r / radius);
  }
  for (let s = 0; s < segments; s++) index.push(0, 1 + s, 1 + (s + 1) % segments);
  for (let ring = 1; ring < rings; ring++) for (let s = 0; s < segments; s++) {
    const a = 1 + (ring - 1) * segments + s, b = 1 + (ring - 1) * segments + (s + 1) % segments;
    const c = a + segments, d = b + segments;
    index.push(a, c, b, b, c, d);
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('creepRadius', new T.Float32BufferAttribute(radii, 1));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}
const MAX_PARTICLES = 720;

function cracksGeometry(): T.BufferGeometry {
  const random = randomSource(331);
  const vertices: number[] = [];
  for (let crack = 0; crack < 12; crack++) {
    let angle = crack * Math.PI / 6;
    let x = Math.sin(angle) * 1.5;
    let z = Math.cos(angle) * 1.5;
    for (let part = 0; part < 5; part++) {
      angle += (random() - .5) * .72;
      const step = .69 + random() * .52;
      const endX = x + Math.sin(angle) * step;
      const endZ = z + Math.cos(angle) * step;
      const side = (.1 - part * .016) * (1 + random());
      vertices.push(x - Math.cos(angle) * side, .045, z + Math.sin(angle) * side,
        x + Math.cos(angle) * side, .045, z - Math.sin(angle) * side, endX, .045, endZ);
      x = endX;
      z = endZ;
    }
  }
  return new T.BufferGeometry().setAttribute('position', new T.Float32BufferAttribute(vertices, 3));
}

export class SwarmBreachController {
  readonly root = new T.Group();
  private readonly cracks: T.InstancedMesh;
  private readonly throats: T.InstancedMesh;
  private readonly hearts: T.InstancedMesh;
  private readonly acid: T.InstancedMesh;
  private readonly rims: T.InstancedMesh;
  private readonly rubble: T.InstancedMesh;
  private readonly particles: T.Points;
  private readonly dustPosition = new T.BufferAttribute(new Float32Array(MAX_PARTICLES * 3), 3).setUsage(T.DynamicDrawUsage);
  private readonly dustShape = new T.BufferAttribute(new Float32Array(MAX_PARTICLES * 2), 2).setUsage(T.DynamicDrawUsage);
  private readonly matrix = new T.Object3D();
  private readonly offsets = Array.from({ length: 36 }, (_, i) => (i * .61803398875) % 1);
  private count = 0;
  private readonly nestTime = { value: 0 };
  readonly world: WorldDefinition;
  /** Harz-Decals am Boden, die der Hügel überdeckt und fortsetzt. */
  private readonly decals: readonly TraceDecal[];
  /** Boden der Nester: auf generierten Planeten die Geländeschattierung, sonst der Boden der alten Karte. */
  private readonly ground: T.MeshStandardMaterial;
  /** Nest-Meshes je Nest-ID. */
  private readonly visuals = new Map<number, NestVisual>();
  /** Säure auf der Oberfläche eines Nests, je Nest-ID (die Bodenfläche liegt sonst unter dem Hügel). */
  private readonly acidOverlays = new Map<number, T.Mesh<T.BufferGeometry, ReturnType<typeof acidOverlayMaterial>>>();
  /** Kriechgeflecht je Bau: seit wann es wächst und, nach dem Kollaps, seit wann es welkt. */
  private readonly creep = new Map<number, { mesh: T.Mesh; since: number; withering?: number }>();
  /** Stufe je Nest im letzten Bild (erkennt das Wachsen zum Bau). */
  private readonly stages = new Map<number, NestSnapshot['stage']>();
  private readonly creepMaterial = new T.MeshStandardMaterial({ roughness: .45, metalness: 0,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4 });

  /**
   * `world` ist der Boden der Mission (mit Landeschiff), `ground` die Geländeschattierung des Planeten
   * (`MissionEnvironment.nestGround`); ohne sie bekommen die Nester den Boden der alten Karte. `decals` sind die
   * Harzflächen am Boden (`MissionEnvironment.nestDecals`), deren Muster der Hügel fortsetzt.
   */
  constructor(materials: SurfaceMaterials, world: WorldDefinition, ground?: T.MeshStandardMaterial,
    decals: readonly TraceDecal[] = []) {
    this.world = world;
    this.decals = decals;
    const surface = world.planetId ? WORLD_PROFILES.get(world.planetId)?.surface : undefined;
    const tone = (hex: number, scale = 1) => vivid(new T.Color(hex)).multiplyScalar(scale);
    const palette = nestPalette(world, this.nestTime, surface ? tone(surface.base, .9) : new T.Color(0x7a6650));
    this.ground = ground ?? legacyNestGround(materials.soil);
    applyNestTissue(this.ground, palette);
    applyCreepWeb(this.creepMaterial, palette);
    const batches = (geometry: T.BufferGeometry, material: T.Material, factor = 1) => {
      const mesh = new T.InstancedMesh(geometry, material, MAX_NEST_VISUALS * factor);
      mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
      mesh.frustumCulled = false;
      mesh.count = 0;
      this.root.add(mesh);
      return mesh;
    };
    // Aufgerissener Boden in der Farbe des Planeten, nur dunkler.
    this.cracks = batches(cracksGeometry(), new T.MeshStandardMaterial({
      color: surface ? tone(surface.exposed).lerp(tone(surface.base), .5).multiplyScalar(.5) : 0x3a3026, side: T.DoubleSide, roughness: 1,
    }));
    // Brutschlünde: dunkle Trichter in den Hügel; offene glühen aus der Tiefe (Farbe je Instanz).
    const funnel = ventFunnel();
    this.throats = batches(funnel.geometry, funnel.material, MAX_EXITS);
    this.throats.setColorAt(0, VENT_CLOSED);
    // Freiliegendes Herz ab 1/3 der Lebenspunkte, halb in der Krone versenkt.
    this.hearts = batches(heartGeometry(), nestFleshMaterial(palette, true));
    const acid = new T.MeshBasicMaterial({ color: 0x8cff3a, transparent: true, opacity: .5, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -6 });
    applyAcidPool(acid, this.nestTime);
    this.acid = batches(new T.CircleGeometry(1, 40).rotateX(-Math.PI / 2), acid);
    // Wulstige Lippen aus Gewebe um die Schlünde.
    this.rims = batches(ventLip(), nestFleshMaterial(palette, false), MAX_EXITS);
    this.rims.receiveShadow = true;
    this.rubble = batches(new T.IcosahedronGeometry(1, 0), new T.MeshStandardMaterial({
      color: surface ? tone(surface.exposed, .9) : 0x685342, roughness: .98, flatShading: true,
    }), 15);
    // Vorlage, damit ShaderWarmup das Programm des Nestbodens schon vor dem ersten Nest kennt.
    const template = buildNestShape(world, 0, 0, 0, .3, 1, 0);
    const warm = new T.Mesh(template.geometry, this.ground);
    warm.visible = false;
    this.root.add(warm);
    const dust = new T.BufferGeometry().setAttribute('position', this.dustPosition).setAttribute('shape', this.dustShape);
    const mist = new T.ShaderMaterial({
      uniforms: { viewportHeight: { value: 700 }, tint: { value: surface ? tone(surface.base, 1.1) : new T.Color(0xad9478) } },
      transparent: true, depthWrite: false,
      vertexShader: `
        attribute vec2 shape;
        uniform float viewportHeight;
        varying float alpha;
        void main() {
          vec4 p = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * p;
          gl_PointSize = clamp(shape.x * viewportHeight / max(1.0, -p.z), 1.0, 82.0);
          alpha = shape.y * (1.0 - smoothstep(65.0, 150.0, -p.z));
        }`,
      fragmentShader: `
        uniform vec3 tint;
        varying float alpha;
        void main() {
          vec2 uv = gl_PointCoord * 2.0 - 1.0;
          float cloud = max(0.0, 1.0 - dot(uv, uv));
          gl_FragColor = vec4(tint, alpha * cloud * cloud);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.particles = new T.Points(dust, mist);
    this.particles.frustumCulled = false;
    this.root.add(this.particles);
  }

  setViewport(height: number): void {
    (this.particles.material as T.ShaderMaterial).uniforms.viewportHeight.value = height;
  }

  private place(mesh: T.InstancedMesh, x: number, y: number, z: number, sx: number, sy: number, sz: number, yaw = 0, pitch = 0): void {
    const matrix = this.matrix;
    matrix.position.set(x, y + groundHeight(this.world, x, z), z);
    matrix.scale.set(sx, sy, sz);
    matrix.rotation.set(pitch, yaw, 0, 'YXZ');
    matrix.updateMatrix();
    mesh.setMatrixAt(mesh.count++, matrix.matrix);
  }

  private plume(x: number, z: number, tick: number, density: number, force: number, seed: number, amount: number): void {
    for (let i = 0; i < amount && this.count < MAX_PARTICLES; i++) {
      const angle = (this.offsets[i] * 6.28 + seed) % 6.28;
      const life = ((tick * (.38 + this.offsets[(i + 1) % 36] * .9) + this.offsets[(i + 18) % 36]) % 1 + 1) % 1;
      const reach = life * force * (.45 + this.offsets[(i + 6) % 36]);
      const y = .08 + (Math.sin(life * 2.62) * (.58 + this.offsets[(i + 9) % 36]) * force) / 2.7;
      this.dustPosition.setXYZ(this.count, x + Math.sin(angle) * reach, y + groundHeight(this.world, x, z), z + Math.cos(angle) * reach);
      this.dustShape.setXY(this.count, .22 + life * force * .43, density * (1 - life) * .61);
      this.count++;
    }
  }

  /** Säureflächen verwundeter Nester (8.4C). */
  private hazards(nests: readonly NestSnapshot[], hazards: readonly HazardSnapshot[] | undefined, tick: number): void {
    const acid = this.acid;
    acid.count = 0;
    const covered = new Set<number>();
    for (const hazard of hazards ?? []) {
      if (acid.count >= MAX_NEST_VISUALS || hazard.until <= tick) continue;
      const grow = smoothstep(0, NET.tickHz * .8, tick - hazard.startedAt) * (1 - smoothstep(hazard.until - NET.tickHz * 1.5, hazard.until, tick));
      this.place(acid, hazard.x, .05, hazard.z, hazard.radius * grow, 1, hazard.radius * grow);
      const nest = nests.find(({ x, z }) => (x - hazard.x) ** 2 + (z - hazard.z) ** 2 < 1);
      const visual = nest && this.visuals.get(nest.id);
      if (!nest || !visual) continue;
      let overlay = this.acidOverlays.get(nest.id);
      if (overlay && overlay.geometry !== visual.shape.geometry) {
        overlay.geometry = visual.shape.geometry;
      }
      if (!overlay) {
        overlay = new T.Mesh(visual.shape.geometry, acidOverlayMaterial(this.nestTime));
        overlay.frustumCulled = false;
        this.root.add(overlay);
        this.acidOverlays.set(nest.id, overlay);
      }
      overlay.material.acid.center.set(hazard.x, hazard.z);
      overlay.material.acid.radius = hazard.radius * grow;
      overlay.visible = visual.mesh.visible;
      covered.add(nest.id);
    }
    for (const [id, overlay] of this.acidOverlays) {
      if (covered.has(id)) continue;
      overlay.removeFromParent();
      overlay.material.dispose();
      this.acidOverlays.delete(id);
    }
    acid.visible = acid.count > 0;
    if (acid.visible) acid.instanceMatrix.needsUpdate = true;
  }

  /** Kriechgeflecht um lebende Baue: breitet sich aus, welkt nach dem Kollaps. */
  private creepPatches(nests: readonly NestSnapshot[], tick: number): void {
    const seen = new Set<number>();
    for (const nest of nests) {
      if (nest.stage !== 'burrow' || nest.state === 'EMERGING') continue;
      const alive = nest.state === 'ACTIVE' || nest.state === 'DAMAGED';
      let patch = this.creep.get(nest.id);
      if (!patch && !alive) continue;
      if (!patch) {
        const mesh = new T.Mesh(creepGeometry(this.world, nest.x, nest.z, nest.id * 7919), this.creepMaterial);
        mesh.position.set(nest.x, groundHeight(this.world, nest.x, nest.z), nest.z);
        mesh.receiveShadow = true;
        this.root.add(mesh);
        // Nur ein Nest, das gerade zum Bau gewachsen ist, breitet sein Geflecht sichtbar aus; sonst liegt es schon.
        const grew = this.stages.has(nest.id) && this.stages.get(nest.id) !== 'burrow';
        patch = { mesh, since: grew ? tick : tick - CREEP_SPREAD };
        this.creep.set(nest.id, patch);
      }
      if (!alive) patch.withering ??= tick;
      seen.add(nest.id);
    }
    this.stages.clear();
    for (const nest of nests) this.stages.set(nest.id, nest.stage);
    for (const [id, patch] of this.creep) {
      const wither = patch.withering !== undefined ? smoothstep(0, CREEP_WITHER, tick - patch.withering) : seen.has(id) ? 0 : 1;
      const spread = .15 + .85 * smoothstep(0, CREEP_SPREAD, tick - patch.since);
      if (wither >= 1) {
        patch.mesh.removeFromParent();
        patch.mesh.geometry.dispose();
        this.creep.delete(id);
        continue;
      }
      const scale = spread * (1 - .35 * wither);
      patch.mesh.scale.set(scale, 1, scale);
    }
  }

  /** Nest-Mesh holen oder (bei neuer Stufe oder Schlundzahl) neu aufbauen; `undefined`, solange das Bildbudget fehlt. */
  private visual(nest: NestSnapshot, size: number, exits: number, budget: { builds: number }): NestVisual | undefined {
    const stage = nest.stage ?? 'mound';
    const current = this.visuals.get(nest.id);
    if (current && current.stage === stage && current.exits === exits) return current;
    if (budget.builds <= 0 && current) return current;
    if (budget.builds-- <= 0) return undefined;
    if (current) this.drop(nest.id);
    const shape = buildNestShape(this.world, nest.x, nest.z, nest.rotation, size, exits, nest.id, this.decals);
    const mesh = new T.Mesh(shape.geometry, this.ground);
    mesh.receiveShadow = true;
    mesh.name = 'Schwarmnest ' + nest.id;
    this.root.add(mesh);
    const visual = { mesh, shape, stage, exits, rise: 1, alive: 1 };
    this.visuals.set(nest.id, visual);
    return visual;
  }

  private drop(id: number): void {
    const visual = this.visuals.get(id);
    if (!visual) return;
    visual.mesh.removeFromParent();
    visual.shape.geometry.dispose();
    this.visuals.delete(id);
  }

  update(nests: readonly NestSnapshot[], tick: number, camera: T.Camera, low: boolean, hazards?: readonly HazardSnapshot[]): void {
    const { cracks, rims, throats, rubble, hearts } = this;
    this.nestTime.value = tick / NET.tickHz;
    cracks.count = rims.count = throats.count = rubble.count = hearts.count = this.count = 0;
    this.creepPatches(nests, tick);
    let visible = 0;
    const budget = { builds: BUILDS_PER_FRAME };
    const shown = new Set<number>();
    for (const nest of nests) {
      const { id, x, z, rotation } = nest;
      const size = NEST_STAGES[nest.stage ?? 'mound'].scale;
      const exits = nest.exits ?? NEST_EXITS;
      const distance = Math.hypot(camera.position.x - x, camera.position.z - z);
      if (distance > 155 || visible++ >= MAX_NEST_VISUALS) continue;
      const emerging = nest.state === 'EMERGING';
      const dying = nest.state === 'DESTROYING' || nest.state === 'DESTROYED';
      const t = nest.breachId ? T.MathUtils.clamp((tick - nest.startedAt) / (nest.opensAt - nest.startedAt), 0, 1) : 1;
      const collapse = dying ? (nest.state === 'DESTROYED' ? 1 : smoothstep(0, NEST_COLLAPSE_TICKS, tick - nest.destroyedAt)) : 0;
      const ground = smoothstep(.08, .52, t);
      const rise = smoothstep(.31, .95, t);
      const tremor = emerging ? Math.sin(tick * 1.2) * .04 * (1 - rise) : 0;
      this.place(cracks, x, 0, z, (.16 + ground * 1.08) * size, 1, (.16 + ground * 1.08) * size, rotation);
      // Der Hügel hebt sich aus dem Boden und sackt beim Kollaps zu einem flachen Haufen totem Gewebe zusammen.
      const lift = Math.max(.02, rise) * (1 - collapse * .72);
      const alive = 1 - collapse;
      const visual = this.visual(nest, size, exits, budget);
      if (visual) {
        shown.add(id);
        visual.mesh.visible = true;
        visual.mesh.position.y = tremor;
        if (Math.abs(visual.rise - lift) > .002 || Math.abs(visual.alive - alive) > .01) {
          poseNestShape(visual.shape, lift, alive);
          visual.rise = lift;
          visual.alive = alive;
        }
        const { shape } = visual;
        if ((nest.phase ?? 0) >= 2 && !dying) {
          const beat = 1 + .1 * Math.max(0, Math.sin(tick * .21 + id));
          const r = .62 * size * beat;
          this.place(hearts, x, shape.summit * lift + .02 * size + tremor, z, r, r * .85, r, rotation);
        }
        const vents = nest.vents ?? 0;
        for (const [i, vent] of shape.vents.entries()) {
          if (rise < .19 || collapse >= .9) break;
          const a = rotation + vent.angle;
          const scale = Math.min(1, rise * 1.2) * (1 - collapse * .6) * size ** .85;
          const open = vents & (1 << i) ? 1.12 : 1;
          const hx = x + Math.sin(a) * vent.reach, hz = z + Math.cos(a) * vent.reach;
          const hy = vent.lift * lift + tremor;
          throats.setColorAt(throats.count, open > 1 && collapse === 0 ? VENT_OPEN : VENT_CLOSED);
          this.place(throats, hx, hy, hz, .78 * scale * open, .62 * scale * open, .9 * scale, a, -vent.tilt);
          this.place(rims, hx, hy, hz, .74 * scale * open, .6 * scale * open, .8 * scale, a, -vent.tilt);
        }
      }
      if (distance < 105 && ground > .26) {
        for (let i = 0; i < 15; i++) {
          const angle = rotation + i * 2.39996;
          const spread = (4.6 + this.offsets[i] * 2.6 + collapse) * Math.max(.7, size);
          const eject = Math.sin(smoothstep(.29, .65, t) * Math.PI) * (1 + this.offsets[i] * 1.6);
          const scale = (.1 + this.offsets[(i + 8) % 36] * .3) * Math.max(.7, size);
          this.place(rubble, x + Math.sin(angle) * spread * ground, eject + .05, z + Math.cos(angle) * spread * ground,
            scale * 1.3, scale * .6, scale, angle, angle * .6);
        }
      }
      const recentSpawn = (tick - nest.lastSpawnAt) / NET.tickHz;
      if (emerging && t < 1) this.plume(x, z, tick / 30, .38, 1.4 + Math.sin(t * Math.PI) * 6, id, low ? 13 : 32);
      if (dying && collapse < 1) this.plume(x, z, tick / 30, (1 - collapse) * .47, 7 + collapse * 3, id, low ? 12 : 30);
      if (!dying && recentSpawn >= 0 && recentSpawn < 1.25) {
        const angle = rotation + nest.exit * Math.PI * 2 / exits;
        const reach = NEST_EXIT_RADIUS * Math.max(1, size);
        this.plume(x + Math.sin(angle) * reach, z + Math.cos(angle) * reach,
          tick / 30, .42 * (1 - recentSpawn / 1.25), 2.4, id, low ? 6 : 12);
      }
    }
    this.hazards(nests, hazards, tick);
    // Nester außer Sicht ausblenden; verschwundene ganz abbauen.
    const present = new Set(nests.map(({ id }) => id));
    for (const [id, visual] of this.visuals) {
      if (!present.has(id)) this.drop(id);
      else if (!shown.has(id)) visual.mesh.visible = false;
    }
    for (const mesh of [cracks, rims, throats, rubble, hearts]) {
      mesh.visible = mesh.count > 0;
      if (mesh.visible) mesh.instanceMatrix.needsUpdate = true;
    }
    if (throats.count && throats.instanceColor) throats.instanceColor.needsUpdate = true;
    this.particles.visible = this.count > 0;
    this.particles.geometry.setDrawRange(0, this.count);
    if (this.count) {
      this.dustPosition.needsUpdate = this.dustShape.needsUpdate = true;
    }
  }
}
