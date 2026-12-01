import * as T from 'three';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';

const SAMPLES = 28;

/**
 * Light shafts (High, inside the existing composer): each pixel marches toward the sun on screen and gathers the bright
 * open sky it passes (alpha 0 in the scene buffer, see `blendedSky`), so gaps between clouds and leaves shoot rays across the image. Strongest with a low sun and broken
 * cloud; off by night, when the sun is behind the camera or when the strength is zero.
 */
export function createGodRays(): ShaderPass {
  const pass = new ShaderPass({
    uniforms: {
      tDiffuse: { value: null }, sun: { value: new T.Vector2(.5, .5) }, strength: { value: 0 }, tint: { value: new T.Color() },
      aspect: { value: 1 }, threshold: { value: .38 },
    },
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    fragmentShader: `
      uniform sampler2D tDiffuse;
      uniform vec2 sun;
      uniform float strength, aspect, threshold;
      uniform vec3 tint;
      varying vec2 vUv;
      float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
      void main() {
        vec4 base = texture2D(tDiffuse, vUv);
        vec2 delta = (vUv - sun) * (.92 / float(${SAMPLES}));
        // Jittered start: banding between samples turns into fine noise.
        vec2 uv = vUv - delta * hash(gl_FragCoord.xy);
        float decay = 1., light = 0.;
        for (int i = 0; i < ${SAMPLES}; i++) {
          uv -= delta;
          vec4 c = texture2D(tDiffuse, clamp(uv, vec2(.001), vec2(.999)));
          // Only bright open sky close to the sun sends rays (sky gaps, silver linings). The sky writes alpha 0, every
          // surface alpha 1: lamps, lit hulls and sunlit ground never become sources, and geometry blocks the shafts.
          vec2 s = (uv - sun) * vec2(aspect, 1.);
          float source = exp(-dot(s, s) * 7.) * (1. - clamp(c.a, 0., 1.));
          light += min(max(dot(c.rgb, vec3(.2126, .7152, .0722)) - threshold, 0.), 4.) * source * decay;
          decay *= .968;
        }
        vec2 d = (vUv - sun) * vec2(aspect, 1.);
        float near = exp(-dot(d, d) * 1.3);
        // Alpha back to opaque: the open-sky mask must not reach the canvas.
        gl_FragColor = vec4(base.rgb + tint * light / float(${SAMPLES}) * strength * near, 1.);
      }
    `,
  });
  pass.enabled = false;
  return pass;
}

const projected = new T.Vector3();
const view = new T.Vector3();

/**
 * Updates the pass for this frame. `sun`: unit direction to the sun, `cloud`: weather cloud 0 … 1, `night`: 0 … 1.
 */
export function updateGodRays(pass: ShaderPass, camera: T.PerspectiveCamera, sun: T.Vector3 | undefined, color: T.Color,
  cloud: number, night: number): void {
  let strength = 0;
  if (sun && night < .5) {
    camera.getWorldDirection(view);
    const facing = T.MathUtils.smoothstep(view.dot(sun), .25, .75);
    // Low sun: long, warm shafts; high noon: faint. Broken cloud gives the most gaps.
    const height = T.MathUtils.smoothstep(sun.y, -.03, .05) * (1 - .7 * T.MathUtils.smoothstep(sun.y, .2, .55));
    strength = facing * height * (.45 + .9 * Math.min(1, cloud * 1.6)) * (1 - night * 2);
    projected.copy(camera.position).addScaledVector(sun, 1000).project(camera);
    pass.uniforms.sun.value.set(projected.x * .5 + .5, projected.y * .5 + .5);
    // A high sun lights clouds and sky brightly everywhere: only the brightest gaps and rims may send rays then.
    pass.uniforms.threshold.value = T.MathUtils.lerp(.42, 1.15, T.MathUtils.smoothstep(sun.y, .05, .4));
  }
  pass.uniforms.strength.value = Math.max(0, strength) * 2.6;
  pass.uniforms.tint.value.copy(color);
  pass.uniforms.aspect.value = camera.aspect;
  pass.enabled = strength > .01;
}
