import * as T from 'three';
import { FullScreenQuad, Pass } from 'three/addons/postprocessing/Pass.js';

/**
 * Ground-truth ambient occlusion (GTAO after Jimenez et al. 2016 / XeGTAO) from the depth buffer of the composer's scene
 * pass, so PoI parts, rocks, sandbags and the fallen darken in creases and where they meet the ground.
 *
 * It needs no extra scene pass: view positions come from the resolved depth texture of the multisampled scene buffer,
 * normals from neighbouring depths. At half resolution, three slices with six steps per side are integrated per pixel
 * (horizon search with distance falloff, cosine-weighted visibility); a 4 × 4 pattern rotates the slices from pixel to
 * pixel and a depth-aware 5 + 5 blur folds the pattern back into a smooth term. The composite upsamples with depth
 * weights (no halos at silhouettes) and multiplies the scene colour; occlusion fades out between 70 and 140 m, where
 * the radius covers only a few pixels anyway, and leaves the sky alone. Alpha passes through (sky mask of the light
 * shafts).
 */

const VERTEX = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }';

const POSITION = /* glsl */ `
  uniform sampler2D tDepth;
  uniform mat4 projectionInverse;
  vec3 viewPosition(vec2 uv, float depth) {
    vec4 p = projectionInverse * vec4(uv * 2. - 1., depth * 2. - 1., 1.);
    return p.xyz / p.w;
  }
  float depthAt(vec2 uv) { return textureLod(tDepth, uv, 0.).x; }
`;

const GTAO_FRAGMENT = /* glsl */ `
  #define SLICES 3
  #define STEPS 6
  #define PI 3.14159265
  #define HALF_PI 1.57079633
  ${POSITION}
  uniform vec2 depthTexel;
  uniform float radius;
  uniform float projectionScale;
  uniform float maxPixels;
  uniform vec2 aoTexel;
  varying vec2 vUv;

  float fastAcos(float x) {
    float r = -0.156583 * abs(x) + HALF_PI;
    r *= sqrt(1. - abs(x));
    return x >= 0. ? r : PI - r;
  }

  void main() {
    float depth = depthAt(vUv);
    if (depth >= 1.) { gl_FragColor = vec4(1., 1e6, 0., 1.); return; }
    vec3 p = viewPosition(vUv, depth);
    // Normal from the flatter of the two neighbours on each axis (no smearing across depth steps).
    vec3 right = viewPosition(vUv + vec2(depthTexel.x, 0.), depthAt(vUv + vec2(depthTexel.x, 0.))) - p;
    vec3 left = p - viewPosition(vUv - vec2(depthTexel.x, 0.), depthAt(vUv - vec2(depthTexel.x, 0.)));
    vec3 up = viewPosition(vUv + vec2(0., depthTexel.y), depthAt(vUv + vec2(0., depthTexel.y))) - p;
    vec3 down = p - viewPosition(vUv - vec2(0., depthTexel.y), depthAt(vUv - vec2(0., depthTexel.y)));
    vec3 dx = abs(right.z) < abs(left.z) ? right : left;
    vec3 dy = abs(up.z) < abs(down.z) ? up : down;
    vec3 normal = normalize(cross(dx, dy));
    vec3 viewVec = normalize(-p);
    if (dot(normal, viewVec) < 0.) normal = -normal;

    float pixels = min(maxPixels, radius * projectionScale / max(-p.z, .01));
    if (pixels < 1.5) { gl_FragColor = vec4(1., -p.z, 0., 1.); return; }
    // 4 x 4 rotation pattern (undone by the blur) and a second pattern for the step offsets.
    ivec2 cell = ivec2(gl_FragCoord.xy) & 3;
    int bayer = (cell.x ^ cell.y) * 4 + cell.y;
    float rotation = (float(bayer) + .5) / 16.;
    float jitter = fract(float((cell.x * 3 + cell.y * 2) & 3) * .25 + .125);
    float falloffRange = radius * .6;
    float falloffMul = -1. / falloffRange;
    float falloffAdd = (radius - falloffRange) / falloffRange + 1.;

    float visibility = 0.;
    for (int s = 0; s < SLICES; s++) {
      float phi = (float(s) + rotation) * PI / float(SLICES);
      vec2 omega = vec2(cos(phi), sin(phi));
      vec3 direction = vec3(omega, 0.);
      vec3 ortho = direction - dot(direction, viewVec) * viewVec;
      vec3 axis = normalize(cross(direction, viewVec));
      vec3 projected = normal - axis * dot(normal, axis);
      float projectedLength = length(projected);
      float cosN = clamp(dot(projected, viewVec) / max(projectedLength, 1e-4), 0., 1.);
      float n = sign(dot(ortho, projected)) * fastAcos(cosN);
      float low0 = cos(n + HALF_PI), low1 = cos(n - HALF_PI);
      float horizon0 = low0, horizon1 = low1;
      for (int j = 0; j < STEPS; j++) {
        float t = (float(j) + jitter) / float(STEPS);
        vec2 offset = omega * max(1., t * t * pixels) * aoTexel;
        vec2 uv0 = vUv + offset, uv1 = vUv - offset;
        vec3 d0 = viewPosition(uv0, depthAt(uv0)) - p;
        vec3 d1 = viewPosition(uv1, depthAt(uv1)) - p;
        float l0 = length(d0), l1 = length(d1);
        float w0 = clamp(l0 * falloffMul + falloffAdd, 0., 1.);
        float w1 = clamp(l1 * falloffMul + falloffAdd, 0., 1.);
        horizon0 = max(horizon0, mix(low0, dot(d0 / max(l0, 1e-4), viewVec), w0));
        horizon1 = max(horizon1, mix(low1, dot(d1 / max(l1, 1e-4), viewVec), w1));
      }
      float h0 = n + clamp(-fastAcos(horizon1) - n, -HALF_PI, HALF_PI);
      float h1 = n + clamp(fastAcos(horizon0) - n, -HALF_PI, HALF_PI);
      float arc0 = (cosN + 2. * h0 * sin(n) - cos(2. * h0 - n)) * .25;
      float arc1 = (cosN + 2. * h1 * sin(n) - cos(2. * h1 - n)) * .25;
      visibility += projectedLength * (arc0 + arc1);
    }
    gl_FragColor = vec4(clamp(visibility / float(SLICES), 0., 1.), -p.z, 0., 1.);
  }
`;

/** Separable depth-aware blur at half resolution (R: occlusion, G: view depth). */
const BLUR_FRAGMENT = /* glsl */ `
  uniform sampler2D tAO;
  uniform vec2 direction;
  varying vec2 vUv;
  void main() {
    vec2 center = texture2D(tAO, vUv).rg;
    float sum = 0., total = 0.;
    for (int i = -2; i <= 2; i++) {
      vec2 sampleValue = texture2D(tAO, vUv + direction * float(i)).rg;
      float range = .035 * center.y + .06;
      float w = exp(-float(i * i) / 8.) * max(0., 1. - abs(sampleValue.y - center.y) / range);
      sum += sampleValue.r * w;
      total += w;
    }
    gl_FragColor = vec4(total > 0. ? sum / total : center.r, center.y, 0., 1.);
  }
`;

const COMPOSITE_FRAGMENT = /* glsl */ `
  ${POSITION}
  uniform sampler2D tDiffuse;
  uniform sampler2D tAO;
  uniform vec2 aoSize;
  uniform float strength;
  uniform vec2 fade;
  varying vec2 vUv;
  void main() {
    vec4 color = texture2D(tDiffuse, vUv);
    float depth = depthAt(vUv);
    if (depth >= 1. || strength <= 0.) { gl_FragColor = color; return; }
    float viewDepth = -viewPosition(vUv, depth).z;
    // Bilinear upsampling, each half-resolution texel weighted by how well its depth matches this pixel.
    vec2 texel = vUv * aoSize - .5;
    vec2 base = floor(texel), f = texel - base;
    float sum = 0., total = 0.;
    float nearest = 1., nearestGap = 1e9;
    for (int j = 0; j < 2; j++) for (int i = 0; i < 2; i++) {
      ivec2 at = clamp(ivec2(base) + ivec2(i, j), ivec2(0), ivec2(aoSize) - 1);
      vec2 value = texelFetch(tAO, at, 0).rg;
      float gap = abs(value.y - viewDepth);
      float w = (i == 0 ? 1. - f.x : f.x) * (j == 0 ? 1. - f.y : f.y) * max(0., 1. - gap / (.04 * viewDepth + .08));
      sum += value.r * w;
      total += w;
      if (gap < nearestGap) { nearestGap = gap; nearest = value.r; }
    }
    float occlusion = total > 1e-3 ? sum / total : nearest;
    float amount = strength * (1. - smoothstep(fade.x, fade.y, viewDepth));
    gl_FragColor = vec4(color.rgb * mix(1., occlusion, amount), color.a);
  }
`;

export interface AmbientOcclusionSettings {
  /** World radius of the occlusion search in metres. */
  readonly radius: number;
  /** 0 off … 1 full occlusion. */
  readonly strength: number;
}

export const AMBIENT_OCCLUSION: AmbientOcclusionSettings = { radius: 1.25, strength: .9 };

export class AmbientOcclusionPass extends Pass {
  readonly camera: T.PerspectiveCamera;
  /** 0 bypasses the pass (copies the colour), e.g. on the carrier. */
  strength = AMBIENT_OCCLUSION.strength;
  private readonly occlusion: T.WebGLRenderTarget;
  private readonly blurred: T.WebGLRenderTarget;
  private readonly gtao: T.ShaderMaterial;
  private readonly blur: T.ShaderMaterial;
  private readonly composite: T.ShaderMaterial;
  private readonly quad = new FullScreenQuad();

  constructor(camera: T.PerspectiveCamera, settings: AmbientOcclusionSettings = AMBIENT_OCCLUSION) {
    super();
    this.camera = camera;
    this.strength = settings.strength;
    const target = () => new T.WebGLRenderTarget(1, 1, { type: T.HalfFloatType, format: T.RGFormat, depthBuffer: false,
      minFilter: T.LinearFilter, magFilter: T.LinearFilter, generateMipmaps: false });
    this.occlusion = target();
    this.blurred = target();
    const inverse = { value: camera.projectionMatrixInverse };
    this.gtao = new T.ShaderMaterial({
      name: 'GTAO', vertexShader: VERTEX, fragmentShader: GTAO_FRAGMENT, depthTest: false, depthWrite: false,
      uniforms: { tDepth: { value: null }, projectionInverse: inverse, depthTexel: { value: new T.Vector2() },
        radius: { value: settings.radius }, projectionScale: { value: 1 }, maxPixels: { value: 48 }, aoTexel: { value: new T.Vector2() } },
    });
    this.blur = new T.ShaderMaterial({
      name: 'GTAO blur', vertexShader: VERTEX, fragmentShader: BLUR_FRAGMENT, depthTest: false, depthWrite: false,
      uniforms: { tAO: { value: null }, direction: { value: new T.Vector2() } },
    });
    this.composite = new T.ShaderMaterial({
      name: 'GTAO composite', vertexShader: VERTEX, fragmentShader: COMPOSITE_FRAGMENT, depthTest: false, depthWrite: false,
      uniforms: { tDiffuse: { value: null }, tDepth: { value: null }, projectionInverse: inverse, tAO: { value: this.occlusion.texture },
        aoSize: { value: new T.Vector2(1, 1) }, strength: { value: 0 }, fade: { value: new T.Vector2(70, 140) } },
    });
  }

  /**
   * Compiles the pass's three programs ahead of the drop. The full-screen quad renders as a scene of its own, without
   * lights or shadows, into a render target; compiling against the game scene would build different programs.
   */
  warm(renderer: T.WebGLRenderer): void {
    const geometry = new T.BufferGeometry();
    geometry.setAttribute('position', new T.Float32BufferAttribute([-1, 3, 0, -1, -1, 0, 3, -1, 0], 3));
    geometry.setAttribute('uv', new T.Float32BufferAttribute([0, 2, 0, 0, 2, 0], 2));
    const scene = new T.Scene();
    for (const material of [this.gtao, this.blur, this.composite]) scene.add(new T.Mesh(geometry, material));
    const target = renderer.getRenderTarget();
    try {
      renderer.setRenderTarget(this.occlusion);
      renderer.compile(scene, this.camera);
    } finally {
      renderer.setRenderTarget(target);
      geometry.dispose();
    }
  }

  setSize(width: number, height: number): void {
    const w = Math.max(1, Math.round(width / 2)), h = Math.max(1, Math.round(height / 2));
    this.occlusion.setSize(w, h);
    this.blurred.setSize(w, h);
    this.gtao.uniforms.depthTexel.value.set(1 / width, 1 / height);
    this.gtao.uniforms.aoTexel.value.set(1 / w, 1 / h);
    this.composite.uniforms.aoSize.value.set(w, h);
  }

  render(renderer: T.WebGLRenderer, writeBuffer: T.WebGLRenderTarget, readBuffer: T.WebGLRenderTarget): void {
    const depth = readBuffer.depthTexture;
    const strength = depth ? this.strength : 0;
    const { quad } = this;
    if (strength > 0) {
      const { height } = this.occlusion;
      this.gtao.uniforms.tDepth.value = depth;
      // Pixels (at the occlusion resolution) per metre at unit view depth.
      this.gtao.uniforms.projectionScale.value = height * .5 * this.camera.projectionMatrix.elements[5];
      quad.material = this.gtao;
      renderer.setRenderTarget(this.occlusion);
      quad.render(renderer);
      quad.material = this.blur;
      this.blur.uniforms.tAO.value = this.occlusion.texture;
      this.blur.uniforms.direction.value.set(1 / this.occlusion.width, 0);
      renderer.setRenderTarget(this.blurred);
      quad.render(renderer);
      this.blur.uniforms.tAO.value = this.blurred.texture;
      this.blur.uniforms.direction.value.set(0, 1 / this.occlusion.height);
      renderer.setRenderTarget(this.occlusion);
      quad.render(renderer);
    }
    const composite = this.composite.uniforms;
    composite.tDiffuse.value = readBuffer.texture;
    composite.tDepth.value = depth;
    composite.strength.value = strength;
    quad.material = this.composite;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    quad.render(renderer);
  }

  dispose(): void {
    this.occlusion.dispose();
    this.blurred.dispose();
    this.gtao.dispose();
    this.blur.dispose();
    this.composite.dispose();
    this.quad.dispose();
  }
}
