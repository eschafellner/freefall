import * as T from 'three';

/**
 * Cloud deck shared by the sky (`Lighting.ts`) and the ground: the sky draws it, lit surfaces receive its shadow. Both
 * read the same noise, cover, drift and light direction, so the shadow on the ground belongs to the cloud above it.
 */
export const CLOUD_DECK_HEIGHT = 700;

/**
 * Tileable noise for the procedural clouds (256², mipmapped). R: value-noise fBm, G: inverted cellular noise for
 * billowy cumulus shapes, B: fine value noise that erodes the edges. Shared by every planet.
 */
export function cloudNoiseTexture(): T.DataTexture {
  const size = 256, data = new Uint8Array(size * size * 4);
  const hash = (x: number, y: number, seed: number) => {
    let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(seed, 2246822519);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
  const value = (u: number, v: number, period: number, seed: number) => {
    const x = u * period, y = v * period, i = Math.floor(x), j = Math.floor(y);
    const fx = x - i, fy = y - j, sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
    const at = (a: number, b: number) => hash(((i + a) % period + period) % period, ((j + b) % period + period) % period, seed);
    return (at(0, 0) * (1 - sx) + at(1, 0) * sx) * (1 - sy) + (at(0, 1) * (1 - sx) + at(1, 1) * sx) * sy;
  };
  const cellular = (u: number, v: number, period: number, seed: number) => {
    const x = u * period, y = v * period, i = Math.floor(x), j = Math.floor(y);
    let best = 9;
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
      const ci = ((i + a) % period + period) % period, cj = ((j + b) % period + period) % period;
      const px = i + a + hash(ci, cj, seed), py = j + b + hash(ci, cj, seed + 1);
      best = Math.min(best, Math.hypot(px - x, py - y));
    }
    return 1 - Math.min(1, best);
  };
  const r = new Float32Array(size * size);
  let lo = Infinity, hi = -Infinity;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const u = x / size, v = y / size;
    const f = value(u, v, 4, 1) * .5 + value(u, v, 8, 2) * .27 + value(u, v, 16, 3) * .15 + value(u, v, 32, 4) * .08;
    r[y * size + x] = f;
    lo = Math.min(lo, f);
    hi = Math.max(hi, f);
  }
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const u = x / size, v = y / size, i = (y * size + x) * 4;
    data[i] = Math.round((r[y * size + x] - lo) / (hi - lo) * 255);
    data[i + 1] = Math.round(Math.min(1, cellular(u, v, 6, 7) * .65 + cellular(u, v, 12, 8) * .35) * 255);
    data[i + 2] = Math.round((value(u, v, 32, 9) * .6 + value(u, v, 64, 10) * .4) * 255);
    data[i + 3] = 255;
  }
  const texture = new T.DataTexture(data, size, size, T.RGBAFormat, T.UnsignedByteType);
  texture.wrapS = texture.wrapT = T.RepeatWrapping;
  texture.magFilter = T.LinearFilter;
  texture.minFilter = T.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Procedural cloud deck, shared by the sky and the celestial layer (which needs the same cover for suns, moons and
 * stars). The view ray is projected onto a horizontal deck; shapes come from the tiled noise at three scales and drift
 * with the wind. cloudShape: x = threshold (lower = more cloud), y = softness, z = deck scale, w = haze height.
 */
export const CLOUD_GLSL = `
  uniform sampler2D cloudNoise;
  uniform vec4 cloudShape;
  uniform vec2 cloudDrift, cloudView;
  // Deck coordinates of a view ray; cloudView moves the deck with the camera position (parallax at ${CLOUD_DECK_HEIGHT} m).
  vec2 cloudPlane(vec3 ray) { return ray.xz / (max(ray.y, 0.) + .085) * cloudShape.z + cloudView; }
  /** x: opacity, y: optical thickness. The thickness keeps rising inside a cloud and carries its relief. */
  vec2 cloudField(vec2 p) {
    vec2 q = p + cloudDrift;
    vec4 a = texture2D(cloudNoise, q * .2);
    vec4 b = texture2D(cloudNoise, q * .5 + vec2(.37, .11));
    float shape = a.r * .62 + b.r * .38;
    // Cellular noise rounds the shapes into billows.
    shape = shape * (.7 + .3 * a.g) + (b.g - .5) * .14;
    // Two finer octaves add lumps inside and wisps at the edges.
    // Rounded billows (cellular) inside, a little fine noise for frayed edges.
    float billows = texture2D(cloudNoise, q * 1.3 + cloudDrift * .35).g;
    float fray = texture2D(cloudNoise, q * 3.7 - cloudDrift * .2).b;
    float thickness = max(0., (shape - cloudShape.x) / cloudShape.y + (billows - .5) * .75 + (fray - .5) * .3);
    return vec2(1. - exp(-thickness * 2.4), thickness);
  }
  float cloudDensity(vec2 p) { return cloudField(p).x; }
  /** Cloud cover along a view ray, fading into the low haze. */
  float cloudCover(vec3 ray) {
    if (ray.y <= -.02) return 0.;
    return cloudDensity(cloudPlane(ray)) * smoothstep(-.02, .045, ray.y);
  }
`;


let noise: T.DataTexture | undefined;
/**
 * Uniforms of the deck. cloudShape: x = threshold (lower = more cloud), y = softness, z = deck scale, w = haze height;
 * cloudView: camera position on the deck; cloudSun.xy: horizontal shift per metre of height toward the shadowing light.
 */
export const CLOUD_DECK = {
  cloudNoise: { get value(): T.DataTexture { return noise ??= cloudNoiseTexture(); } },
  cloudShape: { value: new T.Vector4(.5, .1, 1, .3) },
  cloudDrift: { value: new T.Vector2() },
  cloudView: { value: new T.Vector2() },
  cloudSun: { value: new T.Vector2() },
};
export type CloudDeckUniforms = typeof CLOUD_DECK;

/** Strength of the ground shadow per terrain: z = strength (0 = off). */
export interface CloudShadowUniform { value: T.Vector4 }

export function createCloudShadows(): CloudShadowUniform {
  return { value: new T.Vector4(0, 0, 0, 0) };
}

/** Adds the deck's shadow to a lit material, keeping any earlier shader hooks. */
export function applyCloudShadows(material: T.Material, uniform: CloudShadowUniform): void {
  const compile = material.onBeforeCompile;
  const previousKey = material.customProgramCacheKey();
  material.customProgramCacheKey = () => previousKey + '/cloud-shadow-v2';
  material.onBeforeCompile = function (shader, renderer) {
    compile.call(this, shader, renderer);
    shader.uniforms.cloudShadow = uniform;
    Object.assign(shader.uniforms, CLOUD_DECK);
    shader.vertexShader = shader.vertexShader.replace('#include <common>', `
      #include <common>
      varying vec2 vCloudWorld;
    `).replace('#include <project_vertex>', `
      #include <project_vertex>
      {
        vec4 cloudWorld = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          cloudWorld = instanceMatrix * cloudWorld;
        #endif
        vCloudWorld = (modelMatrix * cloudWorld).xz;
      }
    `);
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `
      #include <common>
      uniform vec4 cloudShadow;
      uniform vec2 cloudSun;
      varying vec2 vCloudWorld;
      ${CLOUD_GLSL}
      float cloudShade() {
        if (cloudShadow.z <= 0.) return 1.;
        // The deck point straight toward the light, in the same deck coordinates the sky uses.
        vec2 p = (vCloudWorld / ${CLOUD_DECK_HEIGHT.toFixed(1)} + cloudSun) * cloudShape.z;
        return 1. - cloudShadow.z * cloudField(p).x;
      }
    `).replace('#include <lights_fragment_end>', `
      #include <lights_fragment_end>
      {
        float cloudLight = cloudShade();
        reflectedLight.directDiffuse *= cloudLight;
        reflectedLight.directSpecular *= cloudLight;
      }
    `);
  };
  material.needsUpdate = true;
}
