import * as T from 'three';

/**
 * FREEFALL grade on top of ACES Filmic: ACES alone desaturates strongly, which made the planets look washed out.
 * The saturation step runs after the curve, so highlights still roll off like ACES. Works in the direct render path and
 * through OutputPass (CustomToneMapping).
 */
export const TONE_GRADE = { saturation: 1.2 } as const;

/**
 * Per-biome colour grade after the curve (split toning, saturation, a gentle S-curve). Shared by every program through
 * one plain-object uniform pair (three's uniform cloning keeps the reference); a program without them grades neutrally.
 *   a: rgb tint of the highlights (offset, 0 = none), w contrast (0 = none)
 *   b: rgb tint of the shadows (offset), w saturation offset
 */
export const BIOME_GRADE = { a: { x: 0, y: 0, z: 0, w: 0 }, b: { x: 0, y: 0, z: 0, w: 0 } };

T.ShaderChunk.tonemapping_pars_fragment = T.ShaderChunk.tonemapping_pars_fragment.replace(
  'vec3 CustomToneMapping( vec3 color ) { return color; }', `
uniform vec4 toneGradeA;
uniform vec4 toneGradeB;
vec3 CustomToneMapping( vec3 color ) {
  vec3 mapped = ACESFilmicToneMapping( color );
  float luma = dot( mapped, vec3( .2126, .7152, .0722 ) );
  mapped = mix( vec3( luma ), mapped, ${TONE_GRADE.saturation.toFixed(3)} );
  // Biome grade: tint shadows and highlights apart, adjust saturation, S-curve in a perceptual (gamma) space.
  luma = dot( max( mapped, 0. ), vec3( .2126, .7152, .0722 ) );
  mapped *= 1. + mix( toneGradeB.rgb, toneGradeA.rgb, smoothstep( .04, .5, luma ) );
  luma = dot( max( mapped, 0. ), vec3( .2126, .7152, .0722 ) );
  mapped = mix( vec3( luma ), mapped, 1. + toneGradeB.w );
  vec3 perceptual = pow( clamp( mapped, 0., 1. ), vec3( 1. / 2.2 ) );
  perceptual += toneGradeA.w * ( perceptual - .5 ) * ( 1. - abs( 2. * perceptual - 1. ) );
  return pow( clamp( perceptual, 0., 1. ), vec3( 2.2 ) );
}`);

{
  const a = { value: BIOME_GRADE.a }, b = { value: BIOME_GRADE.b };
  for (const shader of Object.values(T.ShaderLib)) {
    const uniforms = shader.uniforms as Record<string, { value: unknown }> | undefined;
    if (!uniforms) continue;
    uniforms.toneGradeA = a;
    uniforms.toneGradeB = b;
  }
}

/** Adds the shared grade uniforms to a material outside ShaderLib (OutputPass, custom shaders). */
export function gradeUniforms(uniforms: Record<string, unknown>): void {
  uniforms.toneGradeA = { value: BIOME_GRADE.a };
  uniforms.toneGradeB = { value: BIOME_GRADE.b };
}

type Grade = readonly [hx: number, hy: number, hz: number, contrast: number, sx: number, sy: number, sz: number, saturation: number];
/**
 * Look of each biome: ice cool and clear (blue shadows, slightly paler), desert warm (amber highlights, ochre shadows,
 * more contrast), forest damp (golden light, teal-green shade), plains fresh (warm light, cool shade).
 */
export const BIOME_GRADES: Readonly<Record<string, Grade>> = {
  ice: [-.035, .005, .06, .1, -.05, -.005, .08, -.06],
  desert: [.06, .02, -.055, .14, .045, .005, -.05, .04],
  forest: [.035, .025, -.03, .08, -.045, .015, .015, -.02],
  'green-plains': [.03, .015, -.02, .07, -.02, .0, .03, .03],
};

const current: number[] = [0, 0, 0, 0, 0, 0, 0, 0];
/**
 * Eases the grade toward the biome's (none off the planet surface). The night keeps half of it: moonlight has its own
 * palette per biome already.
 */
export function updateBiomeGrade(biome: string | undefined, night: number, dt: number): void {
  const target = biome ? BIOME_GRADES[biome] : undefined;
  const scale = 1 - .5 * night;
  const k = 1 - Math.exp(-Math.max(0, dt) * 2.5);
  for (let i = 0; i < 8; i++) current[i] += ((target ? target[i] * scale : 0) - current[i]) * k;
  Object.assign(BIOME_GRADE.a, { x: current[0], y: current[1], z: current[2], w: current[3] });
  Object.assign(BIOME_GRADE.b, { x: current[4], y: current[5], z: current[6], w: current[7] });
}

/** The same grade on a display-referred colour (fog colour of the direct render path). */
export function gradeDisplay(color: T.Color): T.Color {
  const { a, b } = BIOME_GRADE;
  let luma = .2126 * color.r + .7152 * color.g + .0722 * color.b;
  const t = T.MathUtils.smoothstep(luma, .04, .5);
  let r = color.r * (1 + b.x + (a.x - b.x) * t), g = color.g * (1 + b.y + (a.y - b.y) * t), bl = color.b * (1 + b.z + (a.z - b.z) * t);
  luma = .2126 * r + .7152 * g + .0722 * bl;
  r = luma + (r - luma) * (1 + b.w); g = luma + (g - luma) * (1 + b.w); bl = luma + (bl - luma) * (1 + b.w);
  const curve = (v: number) => {
    const p = Math.pow(T.MathUtils.clamp(v, 0, 1), 1 / 2.2);
    return Math.pow(T.MathUtils.clamp(p + a.w * (p - .5) * (1 - Math.abs(2 * p - 1)), 0, 1), 2.2);
  };
  return color.setRGB(curve(r), curve(g), curve(bl));
}

export const TONE_MAPPING = T.CustomToneMapping;

/** Natural palette boost for surfaces, plants and props (HSL saturation factor). */
export const VIVID = 1.2;

const hsl = { h: 0, s: 0, l: 0 };
export function vivid(color: T.Color, amount = VIVID): T.Color {
  color.getHSL(hsl);
  return color.setHSL(hsl.h, Math.min(1, hsl.s * amount), hsl.l);
}
export const vividHex = (hex: number, amount = VIVID) => vivid(new T.Color(hex), amount).getHex();

/** Saturates a geometry's vertex colours in place. */
export function vividColors(geometry: T.BufferGeometry, amount = VIVID): void {
  const colors = geometry.getAttribute('color');
  if (!colors) return;
  const color = new T.Color();
  for (let i = 0; i < colors.count; i++) {
    vivid(color.setRGB(colors.getX(i), colors.getY(i), colors.getZ(i)), amount);
    colors.setXYZ(i, color.r, color.g, color.b);
  }
  colors.needsUpdate = true;
}
