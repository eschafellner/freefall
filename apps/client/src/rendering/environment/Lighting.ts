import * as T from 'three';
import type { AtmosphereSettings, PlanetAtmosphereProfile } from '@freefall/shared';
import type { AtmosphereLighting } from './AtmosphereController.ts';
import { noise, smoothstep } from './noise.ts';
import { TONE_GRADE, gradeDisplay } from '../ToneMapping.ts';
import { CLOUD_DECK, CLOUD_DECK_HEIGHT, CLOUD_GLSL } from './CloudShadows.ts';
import type { CloudDeckUniforms } from './CloudShadows.ts';
import { createFarCascade, placeFarCascade } from './ShadowCascades.ts';

export type LightingScene = 'arena' | 'carrier' | 'surface';

const ARENA: AtmosphereSettings = {
  exposure: 1,
  sun: { offset: [-79, 65, 46], color: 0xffedda, intensity: 1.72 },
  fill: { sky: 0xcfdeeb, ground: 0x8f7c62, intensity: 1.26 },
  environmentIntensity: .42,
  shadow: { extent: 81, radius: 2.6 },
  fog: { color: 0xb7b8ad, density: .0068 },
  sky: { zenith: 0x869eac, clouds: 0xd3d4cf, cloudShadow: 0x697a84, belowHorizon: 0x5b5546,
    cloudThreshold: .33, cloudScale: 1, hazeHeight: .32, sunGlow: 1 },
};
const CARRIER_FOG = { color: 0x0c1418, density: .0075 };
/**
 * Carrier interior: low ambient so the practical lights carry the scene; the directional light is the cool
 * shine of Dev' Ault coming in from starboard.
 */
const CARRIER: AtmosphereSettings = {
  ...ARENA,
  exposure: 1,
  sun: { offset: [80, 34, 52], color: 0x8fbbe8, intensity: .62 },
  fill: { sky: 0x6d8796, ground: 0x2a2522, intensity: .5 },
  environmentIntensity: .22,
};
const FIXED_SURFACE_FOG = { color: ARENA.fog.color, density: .0041 };

/**
 * Galaxy band of the night sky in the celestial frame (equirectangular, R = glow, G = dust lanes). It turns with the
 * stars; baked once per planet.
 */
function galaxyTexture(seed: number): T.DataTexture {
  const width = 512, height = 256, data = new Uint8Array(width * height * 4);
  // Band around a great circle tilted against the celestial equator.
  const normal = new T.Vector3(.35, .82, -.45).normalize();
  const along = new T.Vector3(1, 0, 0).cross(normal).normalize();
  const side = new T.Vector3().crossVectors(normal, along);
  const d = new T.Vector3();
  for (let y = 0; y < height; y++) {
    const e = ((y + .5) / height - .5) * Math.PI, ring = Math.cos(e);
    for (let x = 0; x < width; x++) {
      const a = ((x + .5) / width - .5) * Math.PI * 2;
      d.set(Math.cos(a) * ring, Math.sin(e), Math.sin(a) * ring);
      const b = d.dot(normal);
      const phi = Math.atan2(d.dot(side), d.dot(along));
      const cx = Math.cos(phi) * 3.1 + b * 7, cz = Math.sin(phi) * 3.1;
      const clumps = noise(cx * 2.1, cz * 2.1, seed) * .55 + noise(cx * 5.3, cz * 5.3, seed + 1) * .3 + noise(cx * 13, cz * 13, seed + 2) * .15;
      const width0 = .16 + .06 * noise(cx * 1.3, cz * 1.3, seed + 3);
      const bulge = Math.exp(-(phi * phi) / .55);
      const core = Math.exp(-(b * b) / (2 * width0 * width0)) * (.45 + .55 * bulge);
      const glow = core * (.35 + .9 * clumps) + Math.exp(-(b * b) / .18) * .08;
      const lanes = Math.exp(-((b - .015) ** 2) / (2 * .028 ** 2)) * smoothstep(.42, .7, noise(cx * 4.1, cz * 4.1, seed + 4)) * (.5 + .5 * bulge);
      const i = (y * width + x) * 4;
      data[i] = Math.round(Math.min(1, glow) * 255);
      data[i + 1] = Math.round(Math.min(1, lanes) * 255);
      data[i + 3] = 255;
    }
  }
  const texture = new T.DataTexture(data, width, height, T.RGBAFormat, T.UnsignedByteType);
  texture.minFilter = texture.magFilter = T.LinearFilter;
  texture.wrapS = T.RepeatWrapping;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Sun discs, companion stars, moons, gas giants, the night moon, stars, the galaxy and auroras drawn over the sky
 * background. Premultiplied alpha: stars add light, bodies cover the sky. Depth 1 with LessEqual keeps them behind every
 * surface.
 */
function celestialSky(clouds: CloudDeckUniforms) {
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
  const vec3s = (n: number) => Array.from({ length: n }, () => new T.Vector3());
  const uniforms = {
    ...clouds, veil: { value: 0 }, brightness: { value: 1 },
    sunCount: { value: 0 }, sunDir: { value: vec3s(3) }, sunColor: { value: vec3s(3) }, sunSize: { value: [0, 0, 0] },
    bodyDir: { value: vec3s(3) }, bodyColor: { value: vec3s(3) }, bodyShape: { value: [new T.Vector4(), new T.Vector4(), new T.Vector4()] },
    bodyLight: { value: [1, 1, 1] },
    moonGlow: { value: new T.Color() },
    galaxy: { value: null as T.Texture | null }, galaxyColor: { value: new T.Color() }, stars: { value: 0 },
    toCelestial: { value: new T.Matrix3() }, time: { value: 0 },
    aurora: { value: 0 }, auroraColor: { value: new T.Color() }, auroraAxis: { value: new T.Vector2(0, 1) },
  };
  const material = new T.ShaderMaterial({
    uniforms, depthWrite: false, depthFunc: T.LessEqualDepth, transparent: true,
    blending: T.CustomBlending, blendSrc: T.OneFactor, blendDst: T.OneMinusSrcAlphaFactor,
    // Keep the sky's alpha (open-sky mask for the light shafts): sun discs and clouds stay ray sources.
    blendSrcAlpha: T.ZeroFactor, blendDstAlpha: T.OneFactor,
    vertexShader: `
      varying vec2 screen;
      void main() {
        screen = position.xy;
        gl_Position = vec4(position.xy, 1., 1.);
      }
    `,
    fragmentShader: `
      #include <common>
      uniform mat4 projectionMatrix;
      uniform sampler2D galaxy;
      uniform float veil, brightness, stars, time, aurora;
      ${CLOUD_GLSL}
      uniform int sunCount;
      uniform vec3 sunDir[3], sunColor[3];
      uniform float sunSize[3];
      uniform vec3 bodyDir[3], bodyColor[3];
      uniform vec4 bodyShape[3];
      uniform float bodyLight[3];
      uniform vec3 moonGlow, galaxyColor, auroraColor;
      uniform vec2 auroraAxis;
      uniform mat3 toCelestial;
      varying vec2 screen;
      float angleTo(vec3 a, vec3 b) { return atan(length(cross(a, b)), dot(a, b)); }
      float hash13(vec3 p) { p = fract(p * .1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
      float hash12(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
      float vnoise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3. - 2. * f);
        return mix(mix(hash12(i), hash12(i + vec2(1., 0.)), f.x), mix(hash12(i + vec2(0., 1.)), hash12(i + 1.), f.x), f.y);
      }
      // Stars on a cube-face grid: each cell holds at most one star well inside it, so no star is ever clipped.
      vec3 starField(vec3 d, float scale, float density, float px) {
        vec3 a = abs(d);
        vec2 uv; float face;
        if (a.x >= a.y && a.x >= a.z) { uv = d.yz / a.x; face = d.x > 0. ? 1. : 2.; }
        else if (a.y >= a.z) { uv = d.xz / a.y; face = d.y > 0. ? 3. : 4.; }
        else { uv = d.xy / a.z; face = d.z > 0. ? 5. : 6.; }
        vec2 p = uv * scale, cell = floor(p);
        vec3 key = vec3(cell, face * 17.13 + scale);
        float h = hash13(key);
        if (h > density) return vec3(0.);
        vec2 star = cell + .3 + .4 * vec2(hash13(key + 11.7), hash13(key + 23.1));
        // At least about a pixel wide; wider stars get dimmer so their total light stays the same.
        float r = clamp(px * .8, .05, .24);
        float dist = length(p - star);
        float mag = pow(hash13(key + 5.3), 6.);
        float twinkle = .8 + .2 * sin(time * (2.1 + h * 9.) + h * 61.);
        float core = exp(-dist * dist / (r * r)) * min(1., (.13 / r) * (.13 / r));
        vec3 tint = mix(vec3(.74, .86, 1.16), vec3(1.14, .93, .74), hash13(key + 9.9));
        return tint * core * (.16 + 10. * mag) * twinkle;
      }
      // Curtains of an aurora at two distances toward the magnetic pole, seen through fourteen height layers.
      vec3 auroraLight(vec3 ray) {
        if (ray.y <= .015) return vec3(0.);
        vec3 light = vec3(0.);
        vec2 axis = auroraAxis, across = vec2(-axis.y, axis.x);
        // Per-pixel jitter of the layer heights turns the steps between layers into fine noise.
        float jitter = hash12(gl_FragCoord.xy) - .5;
        for (int i = 0; i < 14; i++) {
          float layer = clamp((float(i) + jitter) / 13., 0., 1.);
          vec2 p = ray.xz / ray.y * (1. + layer * .9);
          float s = dot(p, across), toward = dot(p, axis);
          float sheet = 0.;
          for (int c = 0; c < 2; c++) {
            float fc = float(c);
            float line = 2.2 + fc * 1.5 + .55 * sin(s * (.42 + fc * .13) + time * .045 + fc * 2.) + .25 * sin(s * 1.3 - time * .07);
            float band = exp(-pow((toward - line) / (.13 + fc * .06), 2.));
            // Fine vertical rays drifting along the curtain.
            float rays = vnoise(vec2(s * 7. + fc * 9. + time * .09, fc)) * .55 + vnoise(vec2(s * 21. - time * .05, fc + 4.)) * .45;
            sheet += band * smoothstep(.3, .9, rays) * (1. - fc * .35);
          }
          vec3 tint = mix(auroraColor, vec3(.55, .25, .95), smoothstep(.45, 1., layer));
          // Bright, sharp lower edge; the curtain fades upward.
          light += tint * sheet * pow(1. - layer, 1.5) * 1.6;
        }
        return light * .12 * smoothstep(.015, .12, ray.y);
      }
      void main() {
        vec3 ray = normalize(transpose(mat3(viewMatrix)) * vec3(screen.x / projectionMatrix[0][0],
          screen.y / projectionMatrix[1][1], -1.));
        float horizon = smoothstep(-.01, .045, ray.y);
        // Same cloud deck as the sky; low haze also swallows the discs near the horizon.
        float cover = clamp(max(cloudCover(ray), 1. - smoothstep(0., cloudShape.w * .5, ray.y)) + veil, 0., 1.);
        vec4 body = vec4(0.);
        for (int i = 0; i < 3; i++) {
          vec4 shape = bodyShape[i];
          if (shape.w < .5) continue;
          vec3 dir = bodyDir[i];
          float facing = dot(ray, dir);
          if (facing <= 0.) continue;
          vec3 t = normalize(cross(dir, vec3(0., 1., 0.)));
          vec3 b = cross(t, dir);
          vec3 p = ray - dir * facing;
          float u = dot(p, t) / shape.x, v = dot(p, b) / shape.x, r2 = u * u + v * v;
          float fade = horizon * (1. - cover * .7);
          // Ring seen at a slant; its front half covers the planet.
          float rv = v / .3, rr = sqrt(u * u + rv * rv);
          float ring = shape.z > 0. ? smoothstep(1.28, 1.34, rr) * (1. - smoothstep(shape.z - .1, shape.z, rr)) *
            (.5 + .3 * sin(rr * 46.) + .2 * sin(rr * 13.)) : 0.;
          bool front = rv < 0.;
          if (r2 < 1. && !(front && ring > .05)) {
            vec3 n = normalize(t * u + b * v - dir * sqrt(1. - r2));
            float lit = max(dot(n, sunDir[0]), 0.);
            // Maria on moons, cloud bands on gas giants.
            float bands = shape.y > 0. ? .8 + .2 * sin(v * shape.y * 3.14 + sin(u * 2.7) * .7) :
              .84 + .16 * vnoise(vec2(u, v) * 3.1 + 7.) - .1 * smoothstep(.55, .75, vnoise(vec2(u, v) * 1.7 + 2.));
            vec3 color = bodyColor[i] * bands * (.04 + .85 * smoothstep(0., .25, lit)) * bodyLight[i];
            float alpha = (1. - smoothstep(.93, 1., r2)) * fade;
            body = vec4(color * alpha, alpha) + body * (1. - alpha);
          } else if (ring > 0.) {
            float alpha = ring * .75 * fade;
            body = vec4(bodyColor[i] * .85 * bodyLight[i] * alpha, alpha) + body * (1. - alpha);
          }
        }
        vec3 light = vec3(0.);
        float discs = 0.;
        for (int i = 0; i < 3; i++) {
          if (i >= sunCount) break;
          float d = angleTo(ray, sunDir[i]), s = sunSize[i];
          float disc = 1. - smoothstep(s * .8, s, d);
          float halo = exp(-d / (s * 2.5)) * .32 + exp(-d / (s * 10. + .01)) * .07;
          // Moderate disc brightness keeps coloured companions coloured after tone mapping.
          light += sunColor[i] * (disc * 7. * (1. - cover * .92) + halo * (1. - cover * .6));
          // A disc hides the sky behind it, so coloured stars keep their colour instead of adding up to white.
          discs = max(discs, disc * .9 * (1. - cover * .92));
        }
        light *= brightness;
        // Halo of the night moon (third body), softened by cloud.
        if (bodyShape[2].w > .5) {
          float d = angleTo(ray, bodyDir[2]);
          light += moonGlow * (exp(-d / (bodyShape[2].x * 1.4)) * .7 + exp(-d / (bodyShape[2].x * 6.)) * .16) * (1. - cover * .45);
        }
        if (stars > 0.) {
          vec3 c = toCelestial * ray;
          float px = length(fwidth(c));
          float clear = (1. - cover) * smoothstep(0., .22, ray.y);
          vec3 field = starField(c, 150., .13, px * 150.) + starField(c, 330., .09, px * 330.) * .5;
          vec2 g = texture2D(galaxy, equirectUv(c)).rg;
          field += galaxyColor * (g.r * .42 * (1. - g.g * .85));
          light += field * stars * clear;
        }
        if (aurora > 0.) light += auroraLight(ray) * aurora * (1. - cover * .6);
        light *= horizon * (1. - body.a);
        gl_FragColor = vec4(body.rgb + light, max(body.a, discs * horizon * brightness * (1. - body.a)));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
  const mesh = new T.Mesh(geometry, material);
  mesh.name = 'Planet celestial sky';
  mesh.frustumCulled = false;
  mesh.renderOrder = 101;
  mesh.visible = false;
  return { mesh, uniforms, dispose() { mesh.removeFromParent(); geometry.dispose(); material.dispose(); } };
}

/**
 * Equirectangular sky of a profile. With clouds it lights the scene (IBL); without clouds and sun glow it is the clear
 * background under the procedural cloud deck, baked at twice the resolution (the sky shader adds the sun glow itself).
 */
function skyTexture(hdr: boolean, profile: AtmosphereSettings, clouds = true): T.DataTexture {
  const width = clouds ? 512 : 1024;
  const height = width / 2;
  const data = hdr ? new Uint16Array(width * height * 4) : new Uint8Array(width * height * 4);
  const encode = hdr ? T.DataUtils.toHalfFloat : (value: number) => Math.round(Math.min(1, value) * 255);
  const { sky } = profile;
  const sun = new T.Vector3(...profile.sun.offset).normalize();
  const horizon = new T.Color(profile.fog.color);
  const blue = new T.Color(sky.zenith);
  const cloud = new T.Color(sky.clouds);
  const darker = new T.Color(sky.cloudShadow);
  const underground = new T.Color(sky.belowHorizon);
  const legacy = profile === ARENA;
  const glow = legacy ? new T.Color().setRGB(1, .88, .68) : new T.Color(profile.sun.color);
  const color = new T.Color();
  const gray = new T.Color();
  for (let y = 0; y < height; y++) {
    const e = ((y + 0.5) / height - 0.5) * Math.PI;
    const v = Math.sin(e);
    const ring = Math.cos(e);
    const altitude = smoothstep(0, sky.hazeHeight, v);
    for (let x = 0; x < width; x++) {
      const u = (x + 0.5) / width;
      const a = (u - 0.5) * Math.PI * 2;
      const directionX = Math.cos(a) * ring;
      const directionZ = Math.sin(a) * ring;
      const towardSun = Math.max(0, directionX * sun.x + v * sun.y + directionZ * sun.z);
      // Project onto a horizontal cloud deck. Clamp its projected scale close to the hazy horizon.
      const scale = sky.cloudScale / Math.max(0.16, v + 0.12);
      const cx = directionX * scale;
      const cz = directionZ * scale;
      const coverage = clouds ? noise(cx * 1.7, cz * 1.7, 61) * 0.58 + noise(cx * 4.3, cz * 4.3, 62) * 0.29 +
        noise(cx * 10.7, cz * 10.7, 63) * 0.10 + noise(cx * 23, cz * 23, 64) * 0.03 : 0;
      gray.copy(darker).lerp(cloud, smoothstep(0.31, 0.72, coverage));
      color.copy(blue);
      // Clear background: a deeper blue straight up.
      if (!clouds) color.multiplyScalar(1 - .2 * smoothstep(.35, 1, v));
      if (clouds) color.lerp(gray, smoothstep(sky.cloudThreshold - .09, sky.cloudThreshold + .10, coverage));
      color.lerp(horizon, 1 - altitude);
      if (v < 0) color.lerp(underground, smoothstep(0, 0.35, -v));
      const scattering = clouds ? Math.pow(towardSun, 54) * (0.13 + 0.6 * (1 - coverage)) * sky.sunGlow * (legacy ? 1 : altitude) : 0;
      color.r += scattering * glow.r;
      color.g += scattering * glow.g;
      color.b += scattering * glow.b;
      const i = (y * width + x) * 4;
      data[i] = encode(color.r);
      data[i + 1] = encode(color.g);
      data[i + 2] = encode(color.b);
      data[i + 3] = encode(1);
    }
  }
  const texture = new T.DataTexture(data, width, height, T.RGBAFormat, hdr ? T.HalfFloatType : T.UnsignedByteType);
  texture.mapping = T.EquirectangularReflectionMapping;
  texture.colorSpace = T.LinearSRGBColorSpace;
  texture.minFilter = texture.magFilter = T.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

// Three mixes fog after tone mapping in direct mode. With OutputPass the mix is in scene-linear light.
// Match the display-space haze to the sky's ACESFilmicToneMapping at the horizon for the direct path.
function mapFogToDisplay(color: T.Color, exposure: number): void {
  const scale = exposure / .6;
  const r = color.r * scale, g = color.g * scale, b = color.b * scale;
  const fit = (value: number) => (value * (value + .0245786) - .000090537) /
    (value * (.983729 * value + .432951) + .238081);
  const ar = fit(.59719 * r + .35458 * g + .04823 * b);
  const ag = fit(.076 * r + .90834 * g + .01566 * b);
  const ab = fit(.0284 * r + .13383 * g + .83777 * b);
  const r2 = 1.60475 * ar - .53108 * ag - .07367 * ab, g2 = -.10208 * ar + 1.10813 * ag - .00605 * ab;
  const b2 = -.00327 * ar - .07276 * ag + 1.07602 * ab;
  // Same saturation step as the custom tone mapping.
  const luma = .2126 * r2 + .7152 * g2 + .0722 * b2, k = TONE_GRADE.saturation;
  color.setRGB(
    T.MathUtils.clamp(luma + (r2 - luma) * k, 0, 1),
    T.MathUtils.clamp(luma + (g2 - luma) * k, 0, 1),
    T.MathUtils.clamp(luma + (b2 - luma) * k, 0, 1),
  );
  gradeDisplay(color);
}

/**
 * Preetham/Perez sky model: Perez distribution coefficients for luminance Y and chromaticity x, y at a turbidity
 * (Rayleigh plus Mie: higher turbidity = hazier, whiter horizon, wider sun halo), and the zenith chromaticity for the
 * sun's zenith angle. The sky shader evaluates the distribution per pixel relative to the zenith.
 */
export function preethamSky(turbidity: number, sunZenith: number, coefficients: T.Matrix3[], zenith: T.Vector2): void {
  const t = turbidity;
  const rows = [
    [.1787 * t - 1.463, -.3554 * t + .4275, -.0227 * t + 5.3251, .1206 * t - 2.5771, -.067 * t + .3703],
    [-.0193 * t - .2592, -.0665 * t + .0008, -.0004 * t + .2125, -.0641 * t - .8989, -.0033 * t + .0452],
    [-.0167 * t - .2608, -.095 * t + .0092, -.0079 * t + .2102, -.0441 * t - 1.6537, -.0109 * t + .0529],
  ];
  // A–E in a mat3 (column-major, last cell unused).
  for (const [i, [a, b, c, d, e]] of rows.entries()) coefficients[i].set(a, b, c, d, e, 0, 0, 0, 0);
  const s = Math.min(sunZenith, 1.53), s2 = s * s, s3 = s2 * s, t2 = t * t;
  zenith.set(
    (.00166 * s3 - .00375 * s2 + .00209 * s) * t2 + (-.02903 * s3 + .06377 * s2 - .03202 * s + .00394) * t +
      (.11693 * s3 - .21196 * s2 + .06052 * s + .25886),
    (.00275 * s3 - .0061 * s2 + .00317 * s) * t2 + (-.04214 * s3 + .0897 * s2 - .04153 * s + .00516) * t +
      (.15346 * s3 - .26756 * s2 + .0667 * s + .26688),
  );
}

function blendedSky(clouds: CloudDeckUniforms) {
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
  const uniforms = {
    ...clouds,
    sourceSky: { value: null as T.Texture | null }, tint: { value: new T.Color() },
    horizon: { value: new T.Color() }, amount: { value: 0 }, brightness: { value: 1 },
    directSun: { value: new T.Vector3() }, directSunColor: { value: new T.Color() }, glow: { value: 0 },
    horizonGlow: { value: new T.Color() }, horizonAmount: { value: 0 }, zenithTint: { value: new T.Color() }, zenithAmount: { value: 0 },
    night: { value: 0 }, moonDir: { value: new T.Vector3(0, 1, 0) }, moonLight: { value: new T.Color() }, airglow: { value: new T.Color() },
    cloudLightDir: { value: new T.Vector3(0, 1, 0) }, cloudLight: { value: new T.Color() }, cloudDark: { value: new T.Color() },
    cloudLit: { value: new T.Color() }, cloudDetail: { value: 0 },
    perez: { value: [new T.Matrix3(), new T.Matrix3(), new T.Matrix3()] }, perezZenith: { value: new T.Vector2(.3, .3) },
    physical: { value: 0 }, skyAlpha: { value: 1 },
  };
  const material = new T.ShaderMaterial({
    uniforms, depthWrite: false, depthFunc: T.LessEqualDepth,
    vertexShader: `
      varying vec2 screen;
      void main() {
        screen = position.xy;
        gl_Position = vec4(position.xy, 1., 1.);
      }
    `,
    fragmentShader: `
      #include <common>
      uniform mat4 projectionMatrix;
      uniform sampler2D sourceSky;
      uniform vec3 tint, horizon, directSun, directSunColor;
      uniform float amount, brightness, glow;
      uniform vec3 horizonGlow, zenithTint;
      uniform float horizonAmount, zenithAmount;
      uniform float night;
      uniform vec3 moonDir, moonLight, airglow;
      uniform vec3 cloudLightDir, cloudLight, cloudDark, cloudLit;
      uniform float cloudDetail;
      uniform float skyAlpha;
      uniform mat3 perez[3];
      uniform vec2 perezZenith;
      uniform float physical;
      ${CLOUD_GLSL}
      varying vec2 screen;
      float luma(vec3 c) { return dot(c, vec3(.2126, .7152, .0722)); }
      float perezF(mat3 k, float cosTheta, float gamma, float cosGamma) {
        // Matrix3.set takes rows; GLSL indexes columns: A = k[0][0], B = k[1][0], C = k[2][0], D = k[0][1], E = k[1][1].
        return (1. + k[0][0] * exp(k[1][0] / max(cosTheta, .02))) * (1. + k[2][0] * exp(k[0][1] * gamma) + k[1][1] * cosGamma * cosGamma);
      }
      vec3 xyY(float x, float y, float Y) {
        vec3 XYZ = vec3(x * Y / y, Y, (1. - x - y) * Y / y);
        return mat3(3.2406, -.9689, .0557, -1.5372, 1.8758, -.204, -.4986, .0415, 1.057) * XYZ;
      }
      /** Preetham sky relative to the zenith (1 at the zenith, per channel). */
      vec3 skyShape(vec3 ray, vec3 sunDir) {
        vec3 s = normalize(vec3(sunDir.x, max(sunDir.y, .03), sunDir.z));
        float cosTheta = max(ray.y, .02), cosGamma = clamp(dot(ray, s), -1., 1.), gamma = acos(cosGamma);
        float thetaS = acos(s.y), cosS = s.y;
        float Y = perezF(perez[0], cosTheta, gamma, cosGamma) / perezF(perez[0], 1., thetaS, cosS);
        float x = perezZenith.x * perezF(perez[1], cosTheta, gamma, cosGamma) / perezF(perez[1], 1., thetaS, cosS);
        float y = perezZenith.y * perezF(perez[2], cosTheta, gamma, cosGamma) / perezF(perez[2], 1., thetaS, cosS);
        return max(xyY(x, y, Y), vec3(0.)) / max(xyY(perezZenith.x, perezZenith.y, 1.), vec3(.05));
      }
      void main() {
        vec3 ray = normalize(transpose(mat3(viewMatrix)) * vec3(screen.x / projectionMatrix[0][0],
          screen.y / projectionMatrix[1][1], -1.));
        vec3 sky = texture2D(sourceSky, equirectUv(ray)).rgb;
        float up = clamp(ray.y, 0., 1.);
        // Physical distribution over the dome: brighter and whiter toward the sun and the horizon, darker opposite,
        // warmer near a low sun. The planet's zenith colour stays; the luminance range is compressed to keep its look.
        if (physical > 0. && ray.y > -.05) {
          vec3 shape = skyShape(ray, directSun);
          float level = max(luma(shape), 1e-3);
          shape = shape / level * pow(level, .42);
          sky *= mix(vec3(1.), clamp(shape, vec3(.35), vec3(2.2)), physical * smoothstep(-.05, .02, ray.y));
        }
        // Sun glow per pixel (the clear background has none baked in): tight aureole plus broad forward scattering.
        float mu = max(dot(ray, directSun), 0.);
        float aureole = pow(mu, 48.) * .55 + pow(mu, 6.) * .13;
        sky += directSunColor * aureole * glow * smoothstep(-.12, .04, directSun.y) * smoothstep(-.08, .06, ray.y);
        vec3 shaded = mix(sky, vec3(luma(sky)) * .60 + tint * .40, amount) * brightness;
        // Low sun: cooler, deeper zenith.
        shaded = mix(shaded, zenithTint * brightness, zenithAmount * smoothstep(.06, .75, up));
        float moonward = max(dot(ray, moonDir), 0.);
        if (night > 0.) {
          // Night sky: haze colour at the horizon, deep zenith, a faint airglow band, the moon brightening its side.
          vec3 nightSky = mix(horizon, zenithTint, smoothstep(-.02, .6, up));
          nightSky += airglow * exp(-up * 14.) * smoothstep(-.03, .01, ray.y);
          nightSky += moonLight * (pow(moonward, 24.) * .3 + pow(moonward, 4.) * .07);
          shaded = mix(shaded, nightSky, night);
        }
        // Dawn and dusk: a warm band along the horizon, strongest toward the sun, also after sunset.
        vec2 rayFlat = ray.xz / max(length(ray.xz), 1e-4);
        vec2 sunFlat = directSun.xz / max(length(directSun.xz), 1e-4);
        float toward = max(0., dot(rayFlat, sunFlat));
        float toward3 = toward * toward * toward;
        float band = 1. - smoothstep(-.04, .32 + .18 * toward, ray.y);
        shaded += horizonGlow * horizonAmount * band * band * (.35 + .65 * toward3);

        // Procedural clouds: density on the deck, light marched two steps toward the sun (or moon) for lit and
        // shaded sides, powder darkening in thin parts, a forward-scattering lobe and silver linings near the light.
        if (ray.y > -.02) {
          vec2 p = cloudPlane(ray);
          float fade = smoothstep(-.02, .045, ray.y);
          vec2 field = cloudField(p);
          float d = field.x * fade, thick = field.y;
          // Cirrus: thin, high streaks on clearer days.
          vec2 c = p * .2 + cloudDrift * .6;
          float cirrus = smoothstep(.55, .92, texture2D(cloudNoise, vec2(c.x * .3 + c.y * .1, c.y * .05 - c.x * .02)).r) *
            cloudDetail * fade * (1. - d) * smoothstep(.04, .25, ray.y);
          if (d > .002) {
            // Light marched toward the sun (or moon) in steps the size of a billow; flanks thinning toward the light are lit.
            vec2 step = cloudLightDir.xz / max(cloudLightDir.y, .15) * .1;
            step *= min(1., .3 / max(length(step), 1e-4));
            float near = cloudField(p + step * .5).y, far = cloudField(p + step * 1.3).y;
            float beer = exp(-(thick * .35 + near * .5 + far * .35) * .95);
            float powder = 1. - exp(-thick * 2.);
            float facing = clamp(.5 + (thick - near) * 1.3, 0., 1.);
            float cosL = max(dot(ray, cloudLightDir), 0.);
            float forward = .7 + 1.5 * pow(cosL, 7.);
            // Thick cores are darker from below, thin rims let the light through.
            float core = min(thick, 2.) * .5;
            vec3 color = cloudDark * (1.15 - .45 * core) * (.8 + .35 * facing) +
              cloudLight * beer * forward * mix(.6, 1., powder) * (.6 + .8 * facing);
            color += cloudLight * pow(cosL, 18.) * (1. - field.x) * 2.5;
            // Low sun: undersides glow, most toward the sun and in the lower sky.
            color += horizonGlow * horizonAmount * mix(1., beer, .5) * (.35 + .75 * facing) * (.3 + 1.3 * toward3) *
              (1. - .55 * smoothstep(.3, .95, ray.y)) * .85;
            color = mix(color, vec3(luma(color)), amount * .45);
            // Distant clouds sink into the haze.
            color = mix(color, horizon, (1. - smoothstep(0., .28, ray.y)) * .7);
            shaded = mix(shaded, color, d);
          }
          shaded = mix(shaded, cloudLit * brightness + cloudLight * .25, cirrus * .4);
        }
        // Low sun colours the whole sky, clouds included, most on the sun side.
        shaded = mix(shaded, shaded * (.55 + horizonGlow * .6), horizonAmount * .55 * (.35 + .65 * toward) * (1. - night * .6));
        float horizonBlend = (1. - smoothstep(.012, .18, abs(ray.y))) * min(1., amount * 3.);
        // While the light shafts run, alpha 0 marks open sky for them (GodRays): everything drawn over it writes alpha 1.
        // The shaft pass restores alpha 1; without it the sky stays opaque (the canvas would show through otherwise).
        gl_FragColor = vec4(mix(shaded, horizon, horizonBlend), skyAlpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
  const mesh = new T.Mesh(geometry, material);
  mesh.name = 'Planet sky blend';
  mesh.frustumCulled = false;
  mesh.renderOrder = 100;
  mesh.visible = false;
  return { mesh, uniforms, dispose() { mesh.removeFromParent(); geometry.dispose(); material.dispose(); } };
}

export function createLighting(scene: T.Scene, hdr: boolean) {
  const legacySky = skyTexture(hdr, ARENA);
  const carrierBackground = new T.Color(0x010206);
  const fog = new T.FogExp2(ARENA.fog.color, ARENA.fog.density);
  scene.fog = fog;
  const fill = new T.HemisphereLight();
  const sun = new T.DirectionalLight();
  const shadow = sun.shadow;
  shadow.camera.near = 1;
  shadow.camera.far = 244;
  shadow.bias = -0.00035;
  shadow.normalBias = 0.075;
  shadow.autoUpdate = false;
  // Second shadow cascade (no light of its own); must follow the sun in the scene (ShadowCascades.ts).
  const far = createFarCascade();
  const clouds = CLOUD_DECK;
  const blend = blendedSky(clouds);
  const celestial = celestialSky(clouds);
  // Companion stars (desert): shadowless lights from their own directions.
  const companions = [new T.DirectionalLight(), new T.DirectionalLight()];
  for (const light of companions) {
    light.intensity = 0;
    scene.add(light, light.target);
  }
  scene.add(fill, sun, sun.target, far, far.target, blend.mesh, celestial.mesh);
  const turned = new T.Vector3();
  const key = new T.Vector3();
  const lastKey = new T.Vector3();
  const scratchColor = new T.Color();
  const moonTint = new T.Color();

  let planetSky: { profile: PlanetAtmosphereProfile; texture: T.DataTexture; clear: T.DataTexture; galaxy: T.DataTexture } | undefined;
  let background: T.Color | T.DataTexture = legacySky;
  let current: AtmosphereSettings = ARENA;
  let currentMode: LightingScene | undefined;
  let currentPost = false;
  let weatherActive = false;
  let exposure = 1;
  let night = 0;

  function preparePlanetSky(planet: PlanetAtmosphereProfile): void {
    if (planetSky?.profile === planet) return;
    const texture = skyTexture(hdr, planet);
    planetSky?.texture.dispose();
    planetSky?.clear.dispose();
    planetSky?.galaxy.dispose();
    let seed = 0;
    for (const char of planet.id) seed = (seed * 31 + char.charCodeAt(0)) % 997;
    planetSky = { profile: planet, texture, clear: skyTexture(hdr, planet, false), galaxy: galaxyTexture(70 + seed) };
  }

  function update(mode: LightingScene, post: boolean, x: number, z: number, atmosphere?: PlanetAtmosphereProfile, weather?: AtmosphereLighting,
    view?: T.Vector3): boolean {
    const planet = mode === 'surface' ? atmosphere : undefined;
    const profile = planet ?? (mode === 'carrier' ? CARRIER : ARENA);
    const applied = Boolean(planet && weather);
    const changed = current !== profile || currentMode !== mode || currentPost !== post || weatherActive !== applied;
    if (changed) {
      if (planet) preparePlanetSky(planet);
      const sky = planet && planetSky ? planetSky.texture : legacySky;
      background = mode === 'carrier' ? carrierBackground : sky;
      scene.environment = hdr ? sky : null;
      scene.environmentIntensity = profile.environmentIntensity;
      const haze = mode === 'carrier' ? CARRIER_FOG : mode === 'surface' && !planet ? FIXED_SURFACE_FOG : profile.fog;
      exposure = profile.exposure;
      fog.color.setHex(haze.color);
      if (planet && !post) mapFogToDisplay(fog.color, profile.exposure);
      fog.density = haze.density;

      sun.color.setHex(profile.sun.color);
      sun.intensity = profile.sun.intensity;
      fill.color.setHex(profile.fill.sky);
      fill.groundColor.setHex(profile.fill.ground);
      fill.intensity = profile.fill.intensity;
      shadow.radius = profile.shadow.radius;
      shadow.camera.left = shadow.camera.bottom = -profile.shadow.extent;
      shadow.camera.right = shadow.camera.top = profile.shadow.extent;
      shadow.camera.updateProjectionMatrix();
      current = profile;
      currentMode = mode;
      currentPost = post;
      weatherActive = applied;
    }
    const lit = planet && weather && planetSky ? weather : undefined;
    night = lit?.night ?? 0;
    // DescentView may replace the sky for a cinematic frame; always start from the active profile.
    blend.mesh.visible = Boolean(lit);
    scene.background = blend.mesh.visible ? null : background;
    const distance = Math.hypot(...profile.sun.offset);
    key.fromArray(profile.sun.offset).normalize();
    if (planet && lit && planetSky) {
      exposure = profile.exposure * lit.exposure;
      fog.color.copy(lit.fog);
      const sunDir = lit.sky.sun;
      if (view && lit.glowAmount > 0) {
        // Haze glows warm toward the low sun and stays cool on the opposite side.
        turned.set(sunDir.x, 0, sunDir.z).normalize();
        const facing = Math.hypot(view.x, view.z) > 1e-4 ? (view.x * turned.x + view.z * turned.z) / Math.hypot(view.x, view.z) : 0;
        const toward = Math.max(0, facing) ** 2, away = Math.max(0, -facing);
        fog.color.lerp(scratchColor.copy(lit.glow), lit.glowAmount * toward * .32 * (1 - lit.night * .5))
          .lerp(scratchColor.copy(lit.zenith), lit.zenithAmount * away * .18 * (1 - lit.night));
      }
      if (!post) mapFogToDisplay(fog.color, exposure);
      fog.density = lit.fogDensity;
      // One shadowed key light: the sun by day, the moon by night (swapped while both are dark).
      key.copy(lit.key);
      if (lit.keyMoon) {
        sun.color.copy(lit.moonColor);
        sun.intensity = lit.moon;
      } else {
        sun.color.setHex(profile.sun.color).multiply(lit.sunTint);
        sun.intensity = profile.sun.intensity * lit.sun;
      }
      fill.intensity = profile.fill.intensity * lit.fill;
      fill.color.copy(lit.fillSky);
      fill.groundColor.copy(lit.fillGround);
      scene.environmentIntensity = profile.environmentIntensity * lit.environment;
      const u = blend.uniforms;
      u.sourceSky.value = planetSky.clear;
      u.tint.value.copy(lit.skyTint);
      u.horizon.value.copy(lit.fog);
      u.amount.value = lit.skyAmount;
      u.brightness.value = lit.skyBrightness;
      u.glow.value = profile.sky.sunGlow * .9;
      u.directSun.value.copy(sunDir);
      u.directSunColor.value.setHex(profile.sun.color).multiply(lit.sunTint);
      u.horizonGlow.value.copy(lit.glow);
      u.horizonAmount.value = lit.glowAmount;
      u.zenithTint.value.copy(lit.zenith);
      u.zenithAmount.value = lit.zenithAmount;
      u.night.value = lit.night;
      // Preetham turbidity: hazier planets and weather whiten the horizon and widen the sun halo.
      preethamSky(1.8 + profile.sky.hazeHeight * 5 + lit.skyAmount * 2.5, Math.acos(Math.max(.03, sunDir.y)), u.perez.value, u.perezZenith.value);
      u.physical.value = .7 * (1 - lit.night) * (1 - lit.skyAmount * .6);
      u.moonDir.value.copy(lit.sky.moon);
      u.moonLight.value.copy(lit.moonColor).multiplyScalar(lit.moonDisc * lit.night * smoothstep(-.05, .1, lit.sky.moon.y));
      u.airglow.value.copy(lit.fog).multiplyScalar(.35 * lit.night);
      // Cloud deck: the planet's cover, thickened by the weather; drifting with the wind.
      const cloud = lit.cloud;
      // Centre of the cover ramp: ~35 % cloud on the green plains, ~15 % in the desert, ~90 % under full cloud.
      const soft = .06 + cloud * .06;
      clouds.cloudShape.value.set(.39 + profile.sky.cloudThreshold * .33 - cloud * .2 - soft / 2, soft, profile.sky.cloudScale,
        profile.sky.hazeHeight);
      clouds.cloudDrift.value.copy(lit.cloudDrift);
      clouds.cloudView.value.set(x, z).multiplyScalar(profile.sky.cloudScale / CLOUD_DECK_HEIGHT);
      // Ground shadows fall from the deck point toward the shadowing light (sun by day, moon by night).
      clouds.cloudSun.value.set(lit.key.x, lit.key.z).divideScalar(Math.max(lit.key.y, .12));
      // Sunlit by day, moonlit by night; the sun keeps lighting the undersides from just below the horizon.
      u.cloudLightDir.value.copy(sunDir.y > -.1 || lit.night < .6 ? sunDir : lit.sky.moon);
      const day = 1 - lit.night;
      const albedo = scratchColor.setHex(profile.sky.clouds);
      u.cloudLit.value.copy(albedo);
      u.cloudLight.value.copy(albedo).multiply(lit.sunTint).multiplyScalar(.75 * lit.sun * lit.skyBrightness * day * (1 - cloud * .25))
        .add(moonTint.copy(lit.moonColor).multiplyScalar(.42 * lit.moonDisc * lit.night));
      u.cloudDark.value.setHex(profile.sky.cloudShadow).lerp(albedo, .45 + cloud * .2).lerp(lit.zenith, lit.zenithAmount * .35)
        .multiplyScalar(lit.skyBrightness * day)
        .add(scratchColor.setHex(planet.night.clouds).multiplyScalar(.6 * lit.night));
      u.cloudDetail.value = (1 - Math.min(1, cloud * 1.4)) * day * .9;
    } else {
      blend.uniforms.sourceSky.value = null;
    }

    // Celestial layer and companion stars turn with the sky; moons and gas giants stay where the profile puts them.
    const sky = planet?.celestial;
    celestial.mesh.visible = Boolean(planet && sky && planetSky && mode === 'surface');
    if (planet && sky && planetSky) {
      const u = celestial.uniforms;
      u.galaxy.value = planetSky.galaxy;
      u.veil.value = lit ? Math.min(.9, lit.skyAmount * 1.2) : 0;
      u.brightness.value = lit?.skyBrightness ?? 1;
      const suns = [{ offset: profile.sun.offset, color: profile.sun.color, size: sky.sunSize, intensity: profile.sun.intensity }, ...sky.suns];
      u.sunCount.value = Math.min(3, suns.length);
      for (const [i, star] of suns.slice(0, 3).entries()) {
        if (lit) lit.sky.turned(star.offset, lit.hour, u.sunDir.value[i]);
        else u.sunDir.value[i].fromArray(star.offset).normalize();
        const tint = scratchColor.setHex(star.color);
        if (i === 0 && lit) tint.multiply(lit.sunTint);
        u.sunColor.value[i].set(tint.r, tint.g, tint.b).multiplyScalar(Math.min(1.4, star.intensity));
        u.sunSize.value[i] = star.size;
      }
      for (let i = 0; i < 2; i++) {
        const body = sky.bodies[i];
        u.bodyShape.value[i].set(body?.size ?? 0, body?.bands ?? 0, body?.ring ?? 0, body ? 1 : 0);
        u.bodyLight.value[i] = 1;
        if (!body) continue;
        u.bodyDir.value[i].set(...body.offset).normalize();
        const tint = scratchColor.setHex(body.color);
        u.bodyColor.value[i].set(tint.r, tint.g, tint.b);
      }
      // The night moon: the third body, lit by the real sun, so it shows its phase.
      const moon = planet.night.moon;
      u.bodyShape.value[2].set(moon.size, 0, 0, lit ? 1 : 0);
      if (lit) u.bodyDir.value[2].copy(lit.sky.moon);
      scratchColor.setHex(moon.albedo);
      u.bodyColor.value[2].set(scratchColor.r, scratchColor.g, scratchColor.b);
      // By day the moon is a pale disc in the blue; by night it is the brightest thing in the sky.
      u.bodyLight.value[2] = lit ? .55 + 1.1 * lit.night : 1;
      u.moonGlow.value.copy(lit?.moonColor ?? scratchColor.setHex(0)).multiplyScalar(lit ? lit.night * lit.moonDisc * .7 : 0);
      u.stars.value = lit?.stars ?? 0;
      u.galaxyColor.value.setHex(planet.night.galaxyColor).multiplyScalar(planet.night.galaxy / Math.max(.01, planet.night.stars));
      if (lit) u.toCelestial.value.copy(lit.sky.toCelestial);
      u.time.value = lit?.time ?? 0;
      u.aurora.value = lit?.aurora ?? 0;
      u.auroraColor.value.setHex(planet.night.auroraColor || 0x3dffa6);
      if (lit) u.auroraAxis.value.set(lit.sky.pole.x, lit.sky.pole.z).normalize();
    }
    for (const [i, light] of companions.entries()) {
      const star = planet && mode === 'surface' ? sky?.suns[i] : undefined;
      light.intensity = 0;
      if (!star) continue;
      if (lit) lit.sky.turned(star.offset, lit.hour, turned);
      else turned.fromArray(star.offset).normalize();
      light.intensity = star.intensity * (lit?.sun ?? 1) * smoothstep(-.02, .14, turned.y) * (lit ? 1 - lit.night : 1);
      light.color.setHex(star.color);
      turned.y = Math.max(turned.y, .07);
      light.target.position.set(Math.round(x / 24) * 24, 0, Math.round(z / 24) * 24);
      light.position.copy(light.target.position).addScaledVector(turned.normalize(), distance);
    }

    // The far cascade follows on a coarser grid and renders only when it moved or the light stepped.
    const farMoved = placeFarCascade(far, key, x, z, Boolean(planet)) || changed;
    if (farMoved) far.shadow.needsUpdate = true;
    const shadowX = planet ? Math.round(x / 24) * 24 : 0;
    const shadowZ = planet ? Math.round(z / 24) * 24 : 0;
    if (!changed && lastKey.equals(key) && sun.target.position.x === shadowX && sun.target.position.z === shadowZ) return farMoved;
    sun.target.position.set(shadowX, 0, shadowZ);
    lastKey.copy(key);
    if (lit) sun.position.copy(sun.target.position).addScaledVector(key, distance);
    else sun.position.copy(sun.target.position).add(turned.fromArray(profile.sun.offset));
    shadow.needsUpdate = true;
    return true;
  }

  update('arena', false, 0, 0);
  return {
    sun,
    /** Far shadow cascade of the key light (see ShadowCascades.ts). */
    far,
    update,
    /** Both cascades render again with the next frame's shadow pass. */
    refreshShadows() { shadow.needsUpdate = far.shadow.needsUpdate = true; },
    get exposure() { return exposure; },
    /** Open sky writes alpha 0 (the mask of the light-shaft pass, which writes alpha 1 again) or plain alpha 1. */
    markOpenSky(on: boolean) { blend.uniforms.skyAlpha.value = on ? 0 : 1; },
    /** 0 by day … 1 at night on the planet surface (bloom, operator lights). */
    get night() { return night; },
    /**
     * Environment map of the surface scene (`scene.environment` in 'surface' mode). Builds the planet sky ahead of the
     * landing, so the shader warm-up can compile against it and the descent does not have to generate it.
     */
    surfaceEnvironment(atmosphere?: PlanetAtmosphereProfile): T.Texture | null {
      if (atmosphere) preparePlanetSky(atmosphere);
      return hdr ? atmosphere && planetSky ? planetSky.texture : legacySky : null;
    },
    clearPlanet() {
      if (scene.background === planetSky?.texture) scene.background = null;
      if (scene.environment === planetSky?.texture) scene.environment = null;
      planetSky?.texture.dispose();
      planetSky?.clear.dispose();
      planetSky?.galaxy.dispose();
      planetSky = undefined;
      blend.uniforms.sourceSky.value = null;
      blend.mesh.visible = false;
      celestial.mesh.visible = false;
      celestial.uniforms.galaxy.value = null;
      for (const light of companions) light.intensity = 0;
      currentMode = undefined;
    },
    dispose() {
      scene.background = null;
      scene.environment = null;
      planetSky?.texture.dispose();
      planetSky?.clear.dispose();
      planetSky?.galaxy.dispose();
      legacySky.dispose();
      blend.dispose();
      celestial.dispose();
      for (const light of companions) scene.remove(light, light.target);
      shadow.dispose();
      far.shadow.dispose();
      scene.remove(fill, sun, sun.target, far, far.target);
    },
  };
}
