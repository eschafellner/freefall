import * as T from 'three';
import {
  DESERT_ID, FOREST_ID, GREEN_PLAINS_ID, ICE_ID, groundHeight, surfaceSample, terrainVertex, terrainVertexSlope,
} from '@freefall/shared';
import type { WorldDefinition } from '@freefall/shared';
import { detailSeed } from '../environment/EnvironmentDetailPlacement.ts';
import { landscapeNoise, smoothstep } from '../environment/noise.ts';
import { fieldSampler, localRelief, macroTint } from '../environment/TerrainMacro.ts';
import { decalSample } from '../environment/TerrainDecals.ts';
import type { TraceDecal } from '../environment/WarTracePlacement.ts';
import { ORGANIC_GLSL } from '../SchabeModel.ts';

/**
 * Swarm nest as part of the landscape (2026-11-29): the swarm heaves the ground into an irregular mound whose soil is
 * drawn with the planet's own terrain shading, so sand, snow, grass or earth run on without a seam. Living tissue
 * only breaks through in the crown, along sinews down the flanks and around the brood vents, and the planet's soil
 * settles on its upward faces.
 */

/** Outer radius of the heaved ground at stage scale 1 (metres); the foot dips below the terrain before it. */
export const NEST_FOOT = 6.4;
/** Radius of the brood vents on the flank at stage scale 1. */
const VENT_RADIUS = 2.6;
const RINGS = 36;
const SEGMENTS = 104;

/** Surface layer of the heaved ground (index into PLANET_SURFACES): bare earth on the green worlds instead of grass. */
const DUG_LAYER: Readonly<Record<string, number>> = {
  [DESERT_ID]: 0, [ICE_ID]: 0, [GREEN_PLAINS_ID]: 1, [FOREST_ID]: 0,
};

/** Soil drifting onto upward tissue faces: sand, snow, earth or moss. */
const DEPOSIT: Readonly<Record<string, number>> = {
  [DESERT_ID]: .85, [ICE_ID]: 1, [GREEN_PLAINS_ID]: .55, [FOREST_ID]: .6,
};

export interface NestVent {
  /** Angle relative to the nest rotation. */
  readonly angle: number;
  /** Distance of the mouth from the centre (metres, stage scale applied). */
  readonly reach: number;
  /** Height of the mouth above the ground at full rise. */
  readonly lift: number;
  /** Elevation of the mouth normal above the horizon (radians). */
  readonly tilt: number;
}

export interface NestShape {
  readonly geometry: T.BufferGeometry;
  /** Ground height under each vertex. */
  readonly base: Float32Array;
  /** Height of each vertex above the ground at full rise. */
  readonly lift: Float32Array;
  readonly vents: readonly NestVent[];
  /** Terrain normal under each vertex: the foot takes it over, so the shading runs on without an edge. */
  readonly ground: Float32Array;
  /** Height of the crown above the ground at full rise. */
  readonly summit: number;
}

interface Bump { x: number; z: number; s: number; h: number }

function bumps(random: () => number, count: number, near: number, far: number, size: [number, number], height: [number, number]): Bump[] {
  return Array.from({ length: count }, () => {
    const angle = random() * Math.PI * 2, distance = near + random() * (far - near);
    return { x: Math.sin(angle) * distance, z: Math.cos(angle) * distance,
      s: size[0] + random() * (size[1] - size[0]), h: height[0] + random() * (height[1] - height[0]) };
  });
}

function seeded(seed: number): () => number {
  let state = seed >>> 0 || 1;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Height (metres at stage scale 1), tissue share and vent hole of the nest surface at a local point. */
function nestProfile(x: number, z: number, exits: number, seed: number, phases: readonly number[], lumps: readonly Bump[],
  knobs: readonly Bump[], out: { h: number; flesh: number; hole: number }): void {
  const r = Math.hypot(x, z), theta = Math.atan2(x, z);
  const lobe = 1 + .13 * Math.sin(2 * theta + phases[0]) + .08 * Math.sin(3 * theta + phases[1]) + .05 * Math.sin(5 * theta + phases[2]);
  const sigma = 2.9 * lobe;
  // Broad dome with rounded shoulders instead of a cone.
  let h = 1.0 * Math.exp(-((r / sigma) ** 2)) + .8 * Math.exp(-((r / (sigma * .78)) ** 4));
  for (const lump of lumps) h += lump.h * Math.exp(-((x - lump.x) ** 2 + (z - lump.z) ** 2) / lump.s ** 2);
  // Crown: a ring of knotted tissue around the sunken heart.
  let crown = 0;
  for (const knob of knobs) {
    const g = Math.exp(-((x - knob.x) ** 2 + (z - knob.z) ** 2) / knob.s ** 2);
    h += knob.h * g;
    crown = Math.max(crown, g);
  }
  const well = Math.exp(-((r / .7) ** 2));
  h -= .32 * well;
  // Sinews: tissue cords running down the flanks into the soil, twisted and of uneven strength.
  const twist = theta * 5 + Math.sin(r * .9 + phases[3]) * .8 + (landscapeNoise(x * .45, z * .45, seed + 9) - .5) * 2.2;
  const cord = Math.max(0, Math.cos(twist)) ** 6 * (.55 + .45 * Math.sin(theta * 3 + phases[2]) ** 2);
  const sinew = cord * smoothstep(.6, 1.6, r) * (1 - smoothstep(3.0, 5.4, r));
  h += sinew * .24;
  let hole = 0, lip = 0;
  for (let i = 0; i < exits; i++) {
    const angle = i * Math.PI * 2 / exits;
    const sin = Math.sin(angle), cos = Math.cos(angle);
    const dx = x - sin * VENT_RADIUS, dz = z - cos * VENT_RADIUS;
    const along = dx * sin + dz * cos, side = dx * cos - dz * sin;
    const e = Math.hypot(side / .62, along / .5);
    hole = Math.max(hole, 1 - smoothstep(.86, 1.02, e));
    lip = Math.max(lip, Math.exp(-((e - 1.15) ** 2) / .12));
    // A hood of soil and tissue arches over the mouth on the uphill side; the ground sinks into the burrow.
    h += .38 * Math.exp(-((e - 1.3) ** 2) / .18) * smoothstep(.4, -.5, along);
    h -= .45 * Math.exp(-(e * e) / .7);
  }
  h += (landscapeNoise(x * .65 + 31, z * .65, seed) - .5) * .34 + (landscapeNoise(x * 2.2, z * 2.2, seed + 3) - .5) * .1;
  // The foot dips under the terrain, so the ground itself draws the outline.
  h -= .55 * smoothstep(4.3, NEST_FOOT, r);
  out.h = h;
  out.flesh = Math.min(1, crown * 1.2 + well + lip * .95 + sinew * 1.1);
  out.hole = hole;
}

/**
 * Ground attributes the terrain shader reads (weights, tone, macro tint), exactly as the terrain mesh carries them: sampled
 * at its grid vertices and interpolated along the same triangle diagonal, so the nest's soil matches at the seam.
 */
export function terrainSurfaceSampler(world: WorldDefinition | undefined) {
  const field = world?.terrain, planet = world?.planetId;
  if (!world || !field || !planet) return undefined;
  const seed = detailSeed(world), fieldAt = fieldSampler(field);
  const cache = new Map<number, Float32Array>();
  const tint = [0, 0, 0];
  const vertex = (ix: number, iz: number) => {
    const key = iz * (field.cells + 1) + ix;
    let values = cache.get(key);
    if (values) return values;
    values = new Float32Array(8);
    const x = ix * field.step - field.half, z = iz * field.step - field.half;
    const height = terrainVertex(field, ix, iz);
    const sample = surfaceSample(planet, seed, field, x, z, height, Math.hypot(...terrainVertexSlope(field, ix, iz)));
    values.set(sample.weights);
    values[4] = sample.tone;
    values.set(macroTint(planet, seed, x, z, localRelief(height, fieldAt, x, z), tint), 5);
    cache.set(key, values);
    return values;
  };
  return (x: number, z: number, out: Float32Array) => {
    const u = Math.max(0, Math.min(field.cells, (x + field.half) / field.step));
    const v = Math.max(0, Math.min(field.cells, (z + field.half) / field.step));
    const ix = Math.min(field.cells - 1, Math.floor(u)), iz = Math.min(field.cells - 1, Math.floor(v));
    const fx = u - ix, fz = v - iz;
    const lower = fx + fz <= 1;
    const a = lower ? vertex(ix, iz) : vertex(ix + 1, iz + 1), b = vertex(ix + 1, iz), c = vertex(ix, iz + 1);
    const wb = lower ? fx : 1 - fz, wc = lower ? fz : 1 - fx, wa = 1 - wb - wc;
    for (let k = 0; k < 8; k++) out[k] = a[k] * wa + b[k] * wb + c[k] * wc;
  };
}

/**
 * Mesh of one nest in world space: a polar grid out to the foot whose vertices follow the terrain, lifted by the nest
 * profile. Holds the terrain attributes for generated planets, otherwise the colours and UVs of the old fixed map.
 */
export function buildNestShape(world: WorldDefinition | undefined, cx: number, cz: number, rotation: number, size: number,
  exits: number, id: number, decals: readonly TraceDecal[] = []): NestShape {
  const random = seeded(id * 2654435761 + 17);
  const phases = Array.from({ length: 4 }, () => random() * Math.PI * 2);
  const lumps = bumps(random, 4, 1.5, 3.2, [1.0, 1.5], [.22, .5]);
  const knobs = Array.from({ length: 5 }, (_, i) => {
    const angle = (i + random() * .6) / 5 * Math.PI * 2, distance = .75 + random() * .55;
    return { x: Math.sin(angle) * distance, z: Math.cos(angle) * distance, s: .42 + random() * .28, h: .3 + random() * .35 };
  });
  const seed = (id * 7919) % 9973;
  const count = 1 + RINGS * SEGMENTS;
  const positions = new Float32Array(count * 3), base = new Float32Array(count), lift = new Float32Array(count);
  const tissue = new Float32Array(count * 4);
  // Resin decal on the ground beneath (linear colour, coverage): the mound continues its veins.
  const stain = new Float32Array(count * 4);
  const reach = NEST_FOOT * size;
  const covering = decals.filter((decal) => Math.hypot(decal.x - cx, decal.z - cz) < decal.radius * 1.42 + reach);
  const stainColor = new T.Color();
  const normals = new Float32Array(count * 3);
  const sampler = terrainSurfaceSampler(world);
  const weights = sampler ? new Float32Array(count * 4) : undefined;
  const tones = sampler ? new Float32Array(count) : undefined;
  const macro = sampler ? new Float32Array(count * 3) : undefined;
  const colors = sampler ? undefined : new Float32Array(count * 3);
  const uvs = sampler ? undefined : new Float32Array(count * 2);
  const sample = new Float32Array(8);
  const dugLayer = DUG_LAYER[world?.planetId ?? ''] ?? 0;
  const profile = { h: 0, flesh: 0, hole: 0 };
  const warm = new T.Color(0x8b7457), dark = new T.Color(0x4e4840), color = new T.Color();
  const vertical = size ** .9;
  const cos = Math.cos(rotation), sin = Math.sin(rotation);
  const vertex = (index: number, lx: number, lz: number) => {
    // Local frame turned by the nest rotation, so the vents sit at rotation + i·2π/exits like the server's exits.
    const x = cx + (lx * cos + lz * sin) * size, z = cz + (-lx * sin + lz * cos) * size;
    nestProfile(lx, lz, exits, seed, phases, lumps, knobs, profile);
    const ground = groundHeight(world, x, z);
    base[index] = ground;
    lift[index] = profile.h * vertical;
    positions.set([x, ground + lift[index], z], index * 3);
    tissue.set([profile.flesh, 1, profile.hole, Math.max(0, profile.h) / 2.2], index * 4);
    for (const decal of covering) {
      const dx = x - decal.x, dz = z - decal.z, c = Math.cos(decal.yaw), s = Math.sin(decal.yaw);
      const u = ((dx * c + dz * s) / decal.radius + 1) / 2, v = ((-dx * s + dz * c) / decal.radius + 1) / 2;
      if (u < 0 || u > 1 || v < 0 || v > 1) continue;
      const [r, g, b, alpha] = decalSample(decal.kind, u, v);
      stainColor.setRGB(r, g, b, T.SRGBColorSpace);
      stain.set([stainColor.r, stainColor.g, stainColor.b, Math.max(alpha, stain[index * 4 + 3])], index * 4);
    }
    const nx = groundHeight(world, x - .5, z) - groundHeight(world, x + .5, z);
    const nz = groundHeight(world, x, z - .5) - groundHeight(world, x, z + .5);
    const length = Math.hypot(nx, 1, nz);
    normals.set([nx / length, 1 / length, nz / length], index * 3);
    if (sampler) {
      sampler(x, z, sample);
      // Dug-up soil on the mound; the ground's own mix stays at the foot so the outline disappears.
      const dug = smoothstep(.1, .9, profile.h) * .9;
      for (let k = 0; k < 4; k++) sample[k] = sample[k] * (1 - dug) + (k === dugLayer ? dug : 0);
      weights!.set(sample.subarray(0, 4), index * 4);
      tones![index] = sample[4];
      macro!.set(sample.subarray(5, 8), index * 3);
    } else {
      const field = landscapeNoise(x * .033, z * .033, 24);
      color.copy(warm).lerp(dark, field ** 1.4).toArray(colors!, index * 3);
      uvs!.set([(x + z * .14) / 7, (-z + x * .11) / 7], index * 2);
    }
  };
  vertex(0, 0, 0);
  for (let ring = 1; ring <= RINGS; ring++) for (let s = 0; s < SEGMENTS; s++) {
    // Denser rings near the crown and the vents, wider ones on the foot.
    const t = ring / RINGS;
    const radius = NEST_FOOT * (t * .55 + t * t * .45);
    const angle = (s + (ring % 2) * .5) / SEGMENTS * Math.PI * 2;
    vertex(1 + (ring - 1) * SEGMENTS + s, Math.sin(angle) * radius, Math.cos(angle) * radius);
  }
  const index: number[] = [];
  for (let s = 0; s < SEGMENTS; s++) index.push(0, 1 + s, 1 + (s + 1) % SEGMENTS);
  for (let ring = 1; ring < RINGS; ring++) for (let s = 0; s < SEGMENTS; s++) {
    const a = 1 + (ring - 1) * SEGMENTS + s, b = 1 + (ring - 1) * SEGMENTS + (s + 1) % SEGMENTS;
    const c = a + SEGMENTS, d = b + SEGMENTS;
    index.push(a, c, b, b, c, d);
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.BufferAttribute(positions, 3).setUsage(T.DynamicDrawUsage));
  geometry.setAttribute('nestTissue', new T.BufferAttribute(tissue, 4).setUsage(T.DynamicDrawUsage));
  geometry.setAttribute('nestStain', new T.BufferAttribute(stain, 4));
  if (sampler) {
    geometry.setAttribute('surfaceWeights', new T.BufferAttribute(weights!, 4));
    geometry.setAttribute('surfaceTone', new T.BufferAttribute(tones!, 1));
    geometry.setAttribute('surfaceMacro', new T.BufferAttribute(macro!, 3));
  } else {
    geometry.setAttribute('color', new T.BufferAttribute(colors!, 3));
    geometry.setAttribute('uv', new T.BufferAttribute(uvs!, 2));
  }
  geometry.setIndex(index);
  geometry.computeBoundingSphere();
  const at = (lx: number, lz: number) => (nestProfile(lx, lz, exits, seed, phases, lumps, knobs, profile), profile.h);
  const vents = Array.from({ length: exits }, (_, i) => {
    const angle = i * Math.PI * 2 / exits;
    const inner = at(Math.sin(angle) * (VENT_RADIUS - .62), Math.cos(angle) * (VENT_RADIUS - .62));
    const outer = at(Math.sin(angle) * (VENT_RADIUS + .62), Math.cos(angle) * (VENT_RADIUS + .62));
    const slope = (inner - outer) / 1.24;
    return { angle, reach: VENT_RADIUS * size, lift: (inner + outer) / 2 * vertical,
      tilt: Math.min(.95, Math.max(.3, Math.PI / 2 - Math.atan(slope) - .25)) };
  });
  const shape = { geometry, base, lift, ground: normals, vents, summit: at(0, 0) * vertical };
  poseNestShape(shape, 1, 1);
  return shape;
}

/** Sets the vertices for a rise (0 flat … 1 full) and the life of the tissue (1 alive … 0 dead). */
export function poseNestShape(shape: NestShape, rise: number, alive: number): void {
  const position = shape.geometry.getAttribute('position') as T.BufferAttribute;
  const tissue = shape.geometry.getAttribute('nestTissue') as T.BufferAttribute;
  for (let i = 0; i < shape.base.length; i++) {
    // Below-ground foot keeps its depth, so a flat nest never lifts the terrain outline.
    const lift = shape.lift[i];
    position.setY(i, shape.base[i] + (lift > 0 ? lift * rise : lift));
    tissue.setY(i, alive);
  }
  position.needsUpdate = tissue.needsUpdate = true;
  shape.geometry.computeVertexNormals();
  const normal = shape.geometry.getAttribute('normal') as T.BufferAttribute;
  const { ground } = shape;
  for (let i = 0; i < shape.base.length; i++) {
    const w = smoothstep(.0, .45, shape.lift[i] * rise);
    const x = ground[i * 3] + (normal.getX(i) - ground[i * 3]) * w;
    const y = ground[i * 3 + 1] + (normal.getY(i) - ground[i * 3 + 1]) * w;
    const z = ground[i * 3 + 2] + (normal.getZ(i) - ground[i * 3 + 2]) * w;
    const length = Math.hypot(x, y, z) || 1;
    normal.setXYZ(i, x / length, y / length, z / length);
  }
  normal.needsUpdate = true;
}

export interface NestPalette {
  readonly time: { value: number };
  /** 0 … 1: how much soil settles on upward tissue faces. */
  readonly deposit: number;
  /** Colour of that soil on the separate tissue parts (vent lips). */
  readonly dust: T.Color;
}

export function nestPalette(world: WorldDefinition | undefined, time: { value: number }, dust: T.Color): NestPalette {
  return { time, deposit: DEPOSIT[world?.planetId ?? ''] ?? .6, dust };
}

/** Shared GLSL for the nest tissue: dark plum chitin and flesh with ember veins, as on the swarm creatures. */
const TISSUE_GLSL = `
  ${ORGANIC_GLSL}
  vec3 nestTissueColor(vec3 p, out float veins) {
    float a = 1.0 - abs(schabeNoise(p * vec3(1.1, 1.7, 1.1)) * 2.0 - 1.0);
    float b = 1.0 - abs(schabeNoise(p * vec3(2.7, 3.9, 2.7) + 7.0) * 2.0 - 1.0);
    veins = max(smoothstep(.925, .985, a), smoothstep(.95, .99, b) * .65);
    float flesh = smoothstep(.35, .8, schabeNoise(p * 1.9 + 11.0));
    vec3 color = mix(nestChitin, nestFlesh, flesh) * (.72 + .5 * schabeNoise(p * 6.5));
    return mix(color, nestVein, veins * .75);
  }
`;

function tissueUniforms(palette: NestPalette) {
  return {
    nestTime: palette.time,
    nestDeposit: { value: palette.deposit },
    nestChitin: { value: new T.Color(0x2a1a1c) },
    nestFlesh: { value: new T.Color(0x52272a) },
    nestVein: { value: new T.Color(0x120708) },
    nestGlow: { value: new T.Color(0xff5a1e) },
  };
}

const TISSUE_UNIFORMS_GLSL = `
  uniform float nestTime;
  uniform float nestDeposit;
  uniform vec3 nestChitin;
  uniform vec3 nestFlesh;
  uniform vec3 nestVein;
  uniform vec3 nestGlow;
`;

/**
 * Adds the living parts to a ground material (the planet terrain shading or the old soil): `nestTissue` holds the
 * tissue share, its life and the vent holes, which are cut out so the vent funnels show.
 */
export function applyNestTissue(material: T.MeshStandardMaterial, palette: NestPalette): void {
  const compile = material.onBeforeCompile;
  const previousKey = material.customProgramCacheKey();
  const uniforms = tissueUniforms(palette);
  material.customProgramCacheKey = () => previousKey + '/swarm-nest-v2';
  material.onBeforeCompile = function (shader, renderer) {
    compile.call(this, shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader.replace('#include <common>', `
      #include <common>
      attribute vec4 nestTissue;
      attribute vec4 nestStain;
      varying vec4 vNestTissue;
      varying vec4 vNestStain;
      varying vec3 vNestWorld;
      uniform float nestTime;
    `).replace('#include <begin_vertex>', `
      #include <begin_vertex>
      vNestTissue = nestTissue;
      vNestStain = nestStain;
      // Living tissue breathes; the soil stays put.
      transformed.y += nestTissue.x * nestTissue.y * .035 * sin(nestTime * 1.4 + position.x * .21 + position.z * .17);
      vNestWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
    `);
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `
      #include <common>
      varying vec4 vNestTissue;
      varying vec4 vNestStain;
      varying vec3 vNestWorld;
      ${TISSUE_UNIFORMS_GLSL}
      ${TISSUE_GLSL}
    `).replace('#include <clipping_planes_fragment>', `
      if (vNestTissue.z > .5) discard;
      #include <clipping_planes_fragment>
    `).replace('#include <alphamap_fragment>', `
      #include <alphamap_fragment>
      vec3 nestP = vNestWorld;
      vec3 nestUp = inverseTransformDirection(normalize(vNormal), viewMatrix);
      float nestBreak = schabeNoise(nestP * 1.4) * .6 + schabeNoise(nestP * 3.9) * .4;
      float nestShare = smoothstep(.38, .62, vNestTissue.x + (nestBreak - .5) * .75);
      // The planet's soil settles in patches on upward faces of the tissue; ridges and steep faces stay bare.
      float nestDust = smoothstep(.55, .92, nestUp.y + (schabeNoise(nestP * 2.3 + 3.0) - .5) * .7) * nestDeposit;
      nestShare *= 1.0 - nestDust * mix(1.0, .3, smoothstep(.6, 1.0, vNestTissue.x));
      // The heaved crust is cracked open on the upper mound, tissue shows in the fissures.
      float nestCrackA = 1.0 - abs(schabeNoise(nestP * vec3(.85, .5, .85) + 5.0) * 2.0 - 1.0);
      float nestCrackB = 1.0 - abs(schabeNoise(nestP * vec3(2.0, 1.2, 2.0) + 17.0) * 2.0 - 1.0);
      float nestCracks = max(smoothstep(.9, .965, nestCrackA), smoothstep(.93, .975, nestCrackB) * .8)
        * smoothstep(.22, .6, vNestTissue.w + (nestBreak - .5) * .3);
      nestShare = max(nestShare, nestCracks);
      float nestVeins;
      vec3 nestColor = nestTissueColor(nestP, nestVeins);
      nestColor = mix(nestColor * .55, nestColor, vNestTissue.y);
      nestVeins *= nestShare;
      // Resin crust of the ground decal runs on over the mound; soil next to the tissue is damp and stained.
      diffuseColor.rgb = mix(diffuseColor.rgb, vNestStain.rgb, vNestStain.a);
      diffuseColor.rgb *= 1.0 - .28 * smoothstep(.05, .45, vNestTissue.x) * (1.0 - nestShare);
      diffuseColor.rgb = mix(diffuseColor.rgb, nestColor, nestShare);
    `).replace('#include <metalnessmap_fragment>', `
      #include <metalnessmap_fragment>
      roughnessFactor = mix(roughnessFactor, .38, vNestStain.a);
      roughnessFactor = mix(roughnessFactor, mix(.62, .3 + .22 * nestBreak, vNestTissue.y), nestShare);
    `).replace('#include <clearcoat_normal_fragment_begin>', `
      {
        float nestRelief = schabeNoise(nestP * vec3(3.5, 7.0, 3.5)) * .7 + schabeNoise(nestP * 12.0) * .3 - nestVeins * .9;
        float nestNear = nestShare * (1.0 - smoothstep(16.0, 40.0, length(vViewPosition)));
        if (nestNear > 0.0) normal = schabeBump(-vViewPosition, normal, vec2(dFdx(nestRelief), dFdy(nestRelief)) * 1.3 * nestNear, faceDirection);
      }
      #include <clearcoat_normal_fragment_begin>
    `).replace('#include <emissivemap_fragment>', `
      #include <emissivemap_fragment>
      float nestBeat = pow(.5 + .5 * sin(nestTime * 2.2 - nestP.y * 1.3), 6.0);
      totalEmissiveRadiance += nestGlow * nestVeins * vNestTissue.y * (.012 + .08 * nestBeat);
    `);
  };
  material.needsUpdate = true;
}

/** Fallback soil for nests on the old fixed map: the same map and colours as its terrain. */
export function legacyNestGround(soil: T.MeshStandardMaterial): T.MeshStandardMaterial {
  return new T.MeshStandardMaterial({ map: soil.map, normalMap: soil.normalMap, roughnessMap: soil.roughnessMap,
    normalScale: soil.normalScale.clone(), vertexColors: true, roughness: 1, name: 'Swarm nest soil' });
}

/** Lit tissue for vent lips and the exposed heart (instanced, world-space detail). */
export function nestFleshMaterial(palette: NestPalette, heart: boolean): T.MeshStandardMaterial {
  const material = new T.MeshStandardMaterial({ color: 0xffffff, roughness: .38, metalness: 0 });
  const uniforms = { ...tissueUniforms(palette), nestHeart: { value: heart ? 1 : 0 }, nestDust: { value: palette.dust } };
  material.customProgramCacheKey = () => 'swarm-nest-flesh-v2';
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader.replace('#include <common>', `
      #include <common>
      varying vec3 vNestWorld;
    `).replace('#include <project_vertex>', `
      #include <project_vertex>
      {
        vec4 nestWorld = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          nestWorld = instanceMatrix * nestWorld;
        #endif
        vNestWorld = (modelMatrix * nestWorld).xyz;
      }
    `);
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `
      #include <common>
      varying vec3 vNestWorld;
      uniform float nestHeart;
      uniform vec3 nestDust;
      ${TISSUE_UNIFORMS_GLSL}
      ${TISSUE_GLSL}
    `).replace('#include <color_fragment>', `
      #include <color_fragment>
      float nestVeins;
      vec3 nestP = vNestWorld * (1.0 + nestHeart);
      diffuseColor.rgb = nestTissueColor(nestP, nestVeins) * mix(vec3(1.0), vec3(1.5, .7, .6), nestHeart);
      // Soil and snow settle on the top of the lips like on the mound.
      float nestUp = inverseTransformDirection(normalize(vNormal), viewMatrix).y;
      float nestDusted = smoothstep(.35, .8, nestUp + (schabeNoise(vNestWorld * 2.3 + 3.0) - .5) * .8) * nestDeposit * (1.0 - nestHeart) * .85;
      diffuseColor.rgb = mix(diffuseColor.rgb, nestDust, nestDusted);
      nestVeins *= 1.0 - nestDusted;
    `).replace('#include <metalnessmap_fragment>', `
      #include <metalnessmap_fragment>
      roughnessFactor = mix(roughnessFactor, .92, nestDusted);
    `).replace('#include <clearcoat_normal_fragment_begin>', `
      {
        float nestRelief = schabeNoise(nestP * vec3(4.0, 8.0, 4.0)) * .7 + schabeNoise(nestP * 14.0) * .3 - nestVeins;
        float nestNear = 1.0 - smoothstep(14.0, 36.0, length(vViewPosition));
        if (nestNear > 0.0) normal = schabeBump(-vViewPosition, normal, vec2(dFdx(nestRelief), dFdy(nestRelief)) * 1.2 * nestNear, faceDirection);
      }
      #include <clearcoat_normal_fragment_begin>
    `).replace('#include <emissivemap_fragment>', `
      #include <emissivemap_fragment>
      float nestBeat = pow(.5 + .5 * sin(nestTime * (2.2 + nestHeart * 1.4) - nestP.y * 1.3), 6.0);
      totalEmissiveRadiance += nestGlow * (nestVeins * (.02 + .2 * nestBeat) + nestHeart * (.05 + .22 * nestBeat) * (1.0 - nestVeins));
    `);
  };
  return material;
}

/**
 * Brood vent funnel: a closed throat that narrows into the mound. Unlit and dark; the instance colour lights its depth
 * when the vent opens.
 */
export function ventFunnel(): { geometry: T.BufferGeometry; material: T.MeshBasicMaterial } {
  const points = [[1, .06], [.97, 0], [.86, -.28], [.66, -.7], [.42, -1.1], [.2, -1.4], [0, -1.5]].map(([r, y]) => new T.Vector2(r, y));
  const geometry = new T.LatheGeometry(points, 18).rotateX(Math.PI / 2);
  const material = new T.MeshBasicMaterial({ color: 0xffffff, side: T.DoubleSide });
  material.customProgramCacheKey = () => 'swarm-nest-funnel-v1';
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace('#include <common>', `
      #include <common>
      varying float vFunnelDepth;
    `).replace('#include <begin_vertex>', `
      #include <begin_vertex>
      vFunnelDepth = clamp(-position.z / 1.5, 0.0, 1.0);
    `);
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `
      #include <common>
      varying float vFunnelDepth;
    `).replace('#include <color_fragment>', `
      #include <color_fragment>
      // Dark wet rim, black depth; an open vent glows from inside.
      vec3 rim = vec3(.055, .022, .02) * (1.0 - smoothstep(.0, .45, vFunnelDepth));
      diffuseColor.rgb = rim + diffuseColor.rgb * smoothstep(.25, .95, vFunnelDepth);
    `);
  };
  return { geometry, material };
}

/** Lumpy organ for the exposed heart. */
export function heartGeometry(): T.BufferGeometry {
  const geometry = new T.IcosahedronGeometry(1, 3);
  const position = geometry.getAttribute('position');
  const p = new T.Vector3();
  for (let i = 0; i < position.count; i++) {
    p.fromBufferAttribute(position, i);
    const lump = 1 + .16 * Math.sin(p.x * 5 + p.y * 3) * Math.sin(p.z * 4 - p.y * 2) + .07 * Math.sin(p.x * 11 + p.z * 9);
    p.multiplyScalar(lump);
    position.setXYZ(i, p.x, p.y, p.z);
  }
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * Kriechgeflecht: tissue spreading over the ground as roots from the burrow, a closed mat at its foot and branching cords
 * outside with the ground between them.
 */
export function applyCreepWeb(material: T.MeshStandardMaterial, palette: NestPalette): void {
  const uniforms = tissueUniforms(palette);
  material.customProgramCacheKey = () => 'swarm-creep-web-v2';
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader.replace('#include <common>', `
      #include <common>
      attribute float creepRadius;
      varying vec3 vCreepWorld;
      varying vec2 vCreepLocal;
      varying float vCreepRadius;
    `).replace('#include <begin_vertex>', `
      #include <begin_vertex>
      vCreepRadius = creepRadius;
      vCreepLocal = position.xz;
      vCreepWorld = (modelMatrix * vec4(position, 1.0)).xyz;
    `);
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `
      #include <common>
      varying vec3 vCreepWorld;
      varying vec2 vCreepLocal;
      varying float vCreepRadius;
      ${TISSUE_UNIFORMS_GLSL}
      ${TISSUE_GLSL}
    `).replace('#include <clipping_planes_fragment>', `
      vec3 creepP = vec3(vCreepWorld.x, 0.0, vCreepWorld.z);
      float creepAngle = atan(vCreepLocal.x, vCreepLocal.y);
      float creepWarp = (schabeNoise(creepP * .35) - .5) * 2.2 + (schabeNoise(creepP * 1.1 + 4.0) - .5) * .6;
      // Roots run outward from the burrow (ridged noise along the angle), finer side roots branch off.
      float creepRoots = 1.0 - abs(schabeNoise(vec3(creepAngle * 4.0 + creepWarp, vCreepRadius * 1.2, 2.0)) * 2.0 - 1.0);
      float creepSide = 1.0 - abs(schabeNoise(creepP * .9 + vec3(0.0, 9.0, 0.0)) * 2.0 - 1.0);
      float creepWidth = mix(.84, .95, vCreepRadius);
      float creepStrands = max(smoothstep(creepWidth, creepWidth + .04, creepRoots),
        smoothstep(.93, .975, creepSide) * (1.0 - vCreepRadius * .6));
      float creepMat = smoothstep(.82, .45, vCreepRadius + (schabeNoise(creepP * .5) - .5) * .5 + (schabeNoise(creepP * 2.6) - .5) * .16);
      float creepMask = max(creepMat, creepStrands * (1.0 - smoothstep(.82, 1.0, vCreepRadius + (schabeNoise(creepP * .7) - .5) * .2)));
      if (creepMask < .5) discard;
      #include <clipping_planes_fragment>
    `).replace('#include <color_fragment>', `
      #include <color_fragment>
      float creepVeins;
      diffuseColor.rgb = nestTissueColor(vCreepWorld * vec3(1.0, 0.0, 1.0) * 1.3, creepVeins) * mix(1.0, 1.25, creepStrands);
    `).replace('#include <metalnessmap_fragment>', `
      #include <metalnessmap_fragment>
      roughnessFactor = .34 + .3 * schabeNoise(creepP * 3.0);
    `).replace('#include <clearcoat_normal_fragment_begin>', `
      {
        float creepRelief = schabeNoise(creepP * 4.0) * .5 + creepStrands * 1.1 - creepVeins * .6;
        float creepNear = 1.0 - smoothstep(12.0, 30.0, length(vViewPosition));
        if (creepNear > 0.0) normal = schabeBump(-vViewPosition, normal, vec2(dFdx(creepRelief), dFdy(creepRelief)) * creepNear, faceDirection);
      }
      #include <clearcoat_normal_fragment_begin>
    `).replace('#include <emissivemap_fragment>', `
      #include <emissivemap_fragment>
      float creepBeat = pow(.5 + .5 * sin(nestTime * 2.2 - vCreepRadius * 9.0), 8.0);
      totalEmissiveRadiance += nestGlow * creepVeins * (.01 + .1 * creepBeat) * (1.0 - vCreepRadius);
    `);
  };
}

/** Lip of a brood vent: a swollen ring, thick where it hoods the mouth and thin at the sill, set back into the mound. */
export function ventLip(): T.BufferGeometry {
  const around = 32, tube = 9;
  const positions: number[] = [], index: number[] = [];
  for (let i = 0; i <= around; i++) {
    const phi = i / around * Math.PI * 2;
    const top = smoothstep(-.4, 1, Math.sin(phi));
    const major = 1 + .06 * Math.sin(phi * 3 + 1) + .04 * Math.sin(phi * 7);
    const minor = .1 + .17 * top + .03 * Math.sin(phi * 5 + 2);
    for (let j = 0; j <= tube; j++) {
      const v = j / tube * Math.PI * 2;
      const radial = major + minor * Math.cos(v);
      positions.push(Math.cos(phi) * radial, Math.sin(phi) * radial, minor * Math.sin(v) * .8 - .12 - top * .06);
    }
  }
  for (let i = 0; i < around; i++) for (let j = 0; j < tube; j++) {
    const a = i * (tube + 1) + j, b = a + tube + 1;
    index.push(a, b, a + 1, b, b + 1, a + 1);
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

/** Acid pool of a wounded nest: irregular edge, bubbling sheen. */
export function applyAcidPool(material: T.MeshBasicMaterial, time: { value: number }): void {
  material.customProgramCacheKey = () => 'swarm-acid-pool-v1';
  material.onBeforeCompile = (shader) => {
    shader.uniforms.nestTime = time;
    shader.vertexShader = shader.vertexShader.replace('#include <common>', `
      #include <common>
      varying vec2 vAcidLocal;
      varying vec3 vAcidWorld;
    `).replace('#include <begin_vertex>', `
      #include <begin_vertex>
      vAcidLocal = position.xz;
      vec4 acidWorld = vec4(position, 1.0);
      #ifdef USE_INSTANCING
        acidWorld = instanceMatrix * acidWorld;
      #endif
      vAcidWorld = (modelMatrix * acidWorld).xyz;
    `);
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `
      #include <common>
      varying vec2 vAcidLocal;
      varying vec3 vAcidWorld;
      uniform float nestTime;
      ${ORGANIC_GLSL}
    `).replace('#include <color_fragment>', `
      #include <color_fragment>
      vec3 acidP = vec3(vAcidWorld.x, nestTime * .35, vAcidWorld.z);
      float acidEdge = length(vAcidLocal) + (schabeNoise(acidP * .7) - .5) * .45 + (schabeNoise(acidP * 2.1) - .5) * .15;
      if (acidEdge > .92) discard;
      float acidFroth = smoothstep(.7, .9, schabeNoise(acidP * 3.2 + vec3(0.0, nestTime * .6, 0.0)));
      float acidRim = smoothstep(.62, .9, acidEdge);
      diffuseColor.rgb = mix(vec3(.1, .2, .02), vec3(.35, .5, .08), max(acidFroth, acidRim * .6));
      diffuseColor.a = .45 + .3 * max(acidFroth, acidRim);
    `);
  };
}

/**
 * Acid running over the nest itself: drawn with the nest's own geometry on top of it, so the hazard stays visible where
 * the mound covers the pool on the ground. One material per pool (uniforms centre, radius).
 */
export function acidOverlayMaterial(time: { value: number }): T.MeshBasicMaterial & { acid: { center: T.Vector2; radius: number } } {
  const acid = { center: new T.Vector2(), radius: 0 };
  const material = Object.assign(new T.MeshBasicMaterial({ color: 0x8cff3a, transparent: true, opacity: .5, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8 }), { acid });
  const uniforms = { acidCenter: { value: acid.center }, acidRadius: { get value() { return acid.radius; } } };
  material.customProgramCacheKey = () => 'swarm-acid-overlay-v1';
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms, { nestTime: time });
    shader.vertexShader = shader.vertexShader.replace('#include <common>', `
      #include <common>
      attribute vec4 nestTissue;
      varying vec3 vAcidWorld;
      varying float vAcidHole;
    `).replace('#include <begin_vertex>', `
      #include <begin_vertex>
      vAcidWorld = (modelMatrix * vec4(position, 1.0)).xyz;
      vAcidHole = nestTissue.z;
    `);
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `
      #include <common>
      varying vec3 vAcidWorld;
      varying float vAcidHole;
      uniform vec2 acidCenter;
      uniform float acidRadius;
      uniform float nestTime;
      ${ORGANIC_GLSL}
    `).replace('#include <color_fragment>', `
      #include <color_fragment>
      if (vAcidHole > .5 || acidRadius <= 0.0) discard;
      vec3 acidP = vec3(vAcidWorld.x, nestTime * .35, vAcidWorld.z);
      float acidEdge = length(vAcidWorld.xz - acidCenter) / acidRadius + (schabeNoise(acidP * .7) - .5) * .45
        + (schabeNoise(acidP * 2.1) - .5) * .15;
      // Runs in rivulets down the mound instead of covering it evenly.
      float acidRun = smoothstep(.45, .7, schabeNoise(vec3(vAcidWorld.x * 1.8, vAcidWorld.y * .5 - nestTime * .3, vAcidWorld.z * 1.8)));
      if (acidEdge > .92 || acidRun < .5) discard;
      float acidFroth = smoothstep(.7, .9, schabeNoise(acidP * 3.2 + vec3(0.0, nestTime * .6, 0.0)));
      diffuseColor.rgb = mix(vec3(.1, .2, .02), vec3(.35, .5, .08), acidFroth);
      diffuseColor.a = .35 + .3 * acidFroth;
    `);
  };
  return material;
}
