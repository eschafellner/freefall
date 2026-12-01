import * as T from 'three';
import { groundHeight } from '@freefall/shared';
import type { WorldDefinition } from '@freefall/shared';

/**
 * Ground fog in valleys: an extra haze layer that thickens below a height above the valley floor and with distance, so
 * hollows fill with dawn mist and ridges stand out against them. It extends the fog of every material through the
 * global fog chunks; all programs share one uniform (`FOG_VALLEY`, a plain object, so three's uniform cloning keeps the
 * reference). Without the uniform (or with strength 0) the fog is unchanged.
 *
 * x: height of the fog top (world y, valley floor plus thickness), y: fade band above it in metres, z: strength 0–1.
 */
export const FOG_VALLEY = { x: 0, y: 1, z: 0 };

const GLSL_FACTOR = `
  float fogLow = fogValley.z * (1.0 - smoothstep(fogValley.x - fogValley.y, fogValley.x, vFogHeight)) * smoothstep(6.0, 90.0, vFogDepth);
  fogFactor = 1.0 - (1.0 - fogFactor) * (1.0 - fogLow);
`;

/** The valley term for shaders that compute their own `fogFactor` (terrain haze); needs the global fog chunks. */
export const VALLEY_FOG_GLSL = GLSL_FACTOR;

let installed = false;
/** Patches the fog chunks and the fog uniforms once, before any material compiles. */
export function installValleyFog(): void {
  if (installed) return;
  installed = true;
  const chunk = T.ShaderChunk;
  chunk.fog_pars_vertex = chunk.fog_pars_vertex.replace('varying float vFogDepth;', 'varying float vFogDepth;\n\tvarying float vFogHeight;');
  // World height of the vertex from the view-space position (the view rotation is orthonormal: transpose = inverse).
  chunk.fog_vertex = chunk.fog_vertex.replace('vFogDepth = - mvPosition.z;',
    'vFogDepth = - mvPosition.z;\n\tvFogHeight = cameraPosition.y + (transpose(mat3(viewMatrix)) * mvPosition.xyz).y;');
  chunk.fog_pars_fragment = chunk.fog_pars_fragment.replace('varying float vFogDepth;',
    'varying float vFogDepth;\n\tvarying float vFogHeight;\n\tuniform vec3 fogValley;');
  chunk.fog_fragment = chunk.fog_fragment.replace('gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );',
    GLSL_FACTOR + '\n\tgl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );');
  const uniform = { value: FOG_VALLEY };
  (T.UniformsLib.fog as Record<string, { value: unknown }>).fogValley = uniform;
  for (const shader of Object.values(T.ShaderLib)) {
    if (shader.uniforms && 'fogDensity' in shader.uniforms) (shader.uniforms as Record<string, { value: unknown }>).fogValley = uniform;
  }
}
installValleyFog();

/**
 * Valley floor of a world: the 20th percentile of ground heights on a coarse grid. The fog fills the lower part of the
 * relief, not a fixed altitude.
 */
export function valleyFloor(world: WorldDefinition): number {
  const heights: number[] = [];
  const reach = world.half * .95, steps = 28;
  for (let i = 0; i < steps; i++) for (let j = 0; j < steps; j++) {
    heights.push(groundHeight(world, -reach + 2 * reach * i / (steps - 1), -reach + 2 * reach * j / (steps - 1)));
  }
  heights.sort((a, b) => a - b);
  return heights[Math.floor(heights.length * .2)];
}

/** Per-planet character: thickness of the layer in metres and base strength (snow and forest mist more, desert less). */
const CHARACTER: Readonly<Record<string, readonly [thickness: number, strength: number]>> = {
  'green-plains': [7, 1], forest: [8, .95], ice: [6, .75], desert: [4, .55],
};

/**
 * Sets the layer for this frame. `floor`: valley floor (undefined: off), `glow` 0–1 dawn/dusk, `night` 0–1,
 * `overcast` 0–1. Mist is strongest at dawn, light by day and moderate at night.
 */
export function updateValleyFog(floor: number | undefined, biome: string | undefined, glow: number, night: number, overcast: number): void {
  if (floor === undefined) { FOG_VALLEY.z = 0; return; }
  const [thickness, character] = CHARACTER[biome ?? ''] ?? [6, 1];
  const time = Math.max(.14, glow * .62, night * .4);
  FOG_VALLEY.x = floor + thickness;
  FOG_VALLEY.y = thickness * .9;
  FOG_VALLEY.z = Math.min(.75, time * character * (1 + overcast * .35));
}
