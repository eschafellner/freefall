import * as T from 'three';
import { surfaceMaterial } from '../../AgentMeshes.ts';
import type { Channel } from './Wardrobe.ts';

/**
 * Materials of the wardrobe looks (operators and convicts). They extend the part surface (vertex colour, roughness
 * factor and glow per part) with procedural detail, so looks get material without textures or extra draw calls:
 *
 *   - Mottling: low-frequency colour variation in bind-pose space, so the pattern sticks to the body while it moves.
 *   - Cloth (`cloth` channel): a fine weave in colour and normal, faded out before it can alias at distance.
 *   - Paint (`plate` channel): chipped edges on the bevels of plates (`edge` attribute from `ModelParts`), lighter,
 *     more metallic and less rough, broken up by noise, plus small scuffs; glass, lenses and glowing parts stay clean.
 *   - Grime: dust rising from the boots (bind-pose height) and settling on surfaces that face up.
 *   - Rim: a soft term at grazing angles lit by the scene's ambient irradiance, so dark armour separates from dark
 *     ground and fades at night together with the ambient light.
 *
 * Everything lives in the fragment shader; the cost is a handful of value-noise lookups per character pixel.
 */
export const WARDROBE_SURFACE = {
  /** Dust tint on boots, legs and upward faces. */
  dust: new T.Color(0x7d6d58),
  /** Colour the paint wears down to on chipped edges. */
  bare: new T.Color(0xa3a39a),
} as const;

const PARS = /* glsl */ `
varying vec2 vSurface;
varying vec3 vFfBind;
varying vec3 vFfBindNormal;
varying float vFfEdge;
uniform vec3 ffDust;
uniform vec3 ffBare;
float ffHash(vec3 p) {
  p = fract(p * .3183099 + .1);
  p *= 17.;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float ffNoise(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3. - 2. * f);
  return mix(mix(mix(ffHash(i), ffHash(i + vec3(1, 0, 0)), f.x), mix(ffHash(i + vec3(0, 1, 0)), ffHash(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(ffHash(i + vec3(0, 0, 1)), ffHash(i + vec3(1, 0, 1)), f.x), mix(ffHash(i + vec3(0, 1, 1)), ffHash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
`;

const DETAIL = /* glsl */ `
{
  vec3 p = vFfBind;
  // Size of one pixel on the surface: fades detail that would alias.
  float pixel = length(fwidth(p));
  float clean = vSurface.y > 0. || (vSurface.x > 0. && vSurface.x < .3) ? 1. : 0.;
  float n = ffNoise(p * 14.) * .6 + ffNoise(p * 47.) * .4;
  diffuseColor.rgb *= mix(1., mix(.93, 1.06, n), 1. - clean * .8);
#ifdef FF_CLOTH
  // Weave: two crossing thread sets in the plane of the dominant bind normal.
  vec3 a = abs(vFfBindNormal);
  vec2 uv = a.x > a.y && a.x > a.z ? p.zy : a.y > a.z ? p.xz : p.xy;
  float near = 1. - smoothstep(.0015, .004, pixel);
  float weave = sin(uv.x * 1150.) * sin(uv.y * 1150.);
  diffuseColor.rgb *= 1. + weave * .07 * near;
  roughnessFactor = min(1., roughnessFactor * (1.02 + n * .06));
  vec3 bump = vec3(ffNoise(p * 160.), ffNoise(p * 160. + 17.), ffNoise(p * 160. + 31.)) - .5;
  normal = normalize(normal + bump * .22 * near);
#else
  // Chipped paint on the bevels (edge attribute), broken up so the bare metal shows in patches.
  float chips = smoothstep(.42, .62, ffNoise(p * 42.) * .65 + ffNoise(p * 130.) * .35);
  float edge = vFfEdge * (.25 + chips * .75) * (1. - clean);
  diffuseColor.rgb = mix(diffuseColor.rgb, ffBare * mix(.85, 1.08, n), edge * .75);
  roughnessFactor *= mix(1., .6, edge);
  metalnessFactor = mix(metalnessFactor, .38, edge);
  // Small scuffs on the flat paint.
  float scuff = smoothstep(.84, .95, ffNoise(p * 75. + 5.)) * (1. - clean);
  diffuseColor.rgb = mix(diffuseColor.rgb, ffBare * .9, scuff * .22);
#endif
  // Grime: dust up to the knees, thinning towards the hips, and on faces that look up.
  float up = inverseTransformDirection(normal, viewMatrix).y;
  float grime = (1. - smoothstep(.04, .7, p.y)) * (.5 + n * .5) + smoothstep(.55, .95, up) * .4 * n;
  diffuseColor.rgb = mix(diffuseColor.rgb, ffDust * mix(.65, 1., n), clamp(grime, 0., 1.) * .62 * (1. - clean));
  roughnessFactor = mix(roughnessFactor, 1., grime * .3 * (1. - clean));
}
`;

const RIM = /* glsl */ `
#if defined( RE_IndirectDiffuse )
{
  float rim = pow(1. - saturate(dot(normal, normalize(vViewPosition))), 3.);
  reflectedLight.indirectDiffuse += rim * 1.6 * irradiance * BRDF_Lambert(material.diffuseColor + .04);
}
#endif
`;

/** Material of one wardrobe channel; one program per channel, shared by every look. */
export function wardrobeMaterial(channel: Channel): T.MeshStandardMaterial {
  const material = new T.MeshStandardMaterial(channel === 'cloth'
    ? { vertexColors: true, roughness: .9, metalness: .04 }
    : { vertexColors: true, roughness: .74, metalness: .22 });
  material.defines = channel === 'cloth' ? { FF_CLOTH: '' } : {};
  material.customProgramCacheKey = () => 'wardrobe-surface-v3-' + channel;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.ffDust = { value: WARDROBE_SURFACE.dust };
    shader.uniforms.ffBare = { value: WARDROBE_SURFACE.bare };
    shader.vertexShader = shader.vertexShader.replace('#include <common>', `
      #include <common>
      attribute vec2 surface;
      varying vec2 vSurface;
      varying vec3 vFfBind;
      varying vec3 vFfBindNormal;
      attribute float edge;
      varying float vFfEdge;
    `).replace('#include <begin_vertex>', `
      #include <begin_vertex>
      vSurface = surface;
      vFfBind = position;
      vFfBindNormal = normal;
      vFfEdge = edge;
    `);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + PARS)
      .replace('#include <roughnessmap_fragment>', `
        #include <roughnessmap_fragment>
        roughnessFactor *= vSurface.x > 0.0 ? vSurface.x : 1.0;
      `)
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n' + DETAIL)
      .replace('#include <emissivemap_fragment>', `
        #include <emissivemap_fragment>
        totalEmissiveRadiance += diffuseColor.rgb * vSurface.y;
      `)
      .replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\n' + RIM);
  };
  return material;
}

/** Plain part surface for rigid props held by the rig (injector, grenade): no grime from their local origin. */
export function propMaterial(): T.MeshStandardMaterial {
  return surfaceMaterial({ vertexColors: true, roughness: .78, metalness: .24 });
}
