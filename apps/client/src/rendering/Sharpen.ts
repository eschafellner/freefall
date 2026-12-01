import * as T from 'three';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';

/**
 * Contrast-adaptive sharpening (after AMD's CAS) on the tone-mapped image: each pixel is pushed away from its four
 * neighbours, less where local contrast is already high, so fine texture detail comes back after anti-aliasing and
 * filtering without halos on hard edges. Output is opaque.
 */
export function createSharpen(): ShaderPass {
  const pass = new ShaderPass({
    name: 'Sharpen',
    uniforms: { tDiffuse: { value: null }, texel: { value: new T.Vector2(1, 1) }, amount: { value: .3 } },
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    fragmentShader: `
      uniform sampler2D tDiffuse;
      uniform vec2 texel;
      uniform float amount;
      varying vec2 vUv;
      void main() {
        vec3 c = texture2D(tDiffuse, vUv).rgb;
        vec3 n = texture2D(tDiffuse, vUv + vec2(0., texel.y)).rgb;
        vec3 s = texture2D(tDiffuse, vUv - vec2(0., texel.y)).rgb;
        vec3 e = texture2D(tDiffuse, vUv + vec2(texel.x, 0.)).rgb;
        vec3 w = texture2D(tDiffuse, vUv - vec2(texel.x, 0.)).rgb;
        vec3 low = min(min(min(n, s), min(e, w)), c);
        vec3 high = max(max(max(n, s), max(e, w)), c);
        vec3 amp = sqrt(clamp(min(low, 1. - high) / max(high, vec3(1e-4)), 0., 1.));
        vec3 weight = -amp / mix(8., 5., amount);
        vec3 sharp = (c + (n + s + e + w) * weight) / (1. + 4. * weight);
        gl_FragColor = vec4(clamp(sharp, 0., 1.), 1.);
      }
    `,
  });
  return pass;
}
