import * as T from 'three';

export interface SmokeSource {
  /** Puffs per second relative to the default (1 ≈ 30 puffs alive). */
  readonly rate: number;
  /** Puff diameter at birth in metres; puffs grow to about three times that. */
  readonly size: number;
  /** Height the column reaches in metres. */
  readonly rise: number;
  readonly color: number;
  /** Lifetime of one puff in seconds. */
  readonly life: number;
}

/**
 * Thin smoke columns over wrecks, fire pits and smouldering ground: one point cloud for every source of a view, moved
 * entirely in the vertex shader (rise, slow spread, sway with a fixed breeze). Fog applies, so distant columns melt into
 * the haze and still mark the place from afar.
 */
export class SmokeColumns {
  private readonly sources: { x: number; y: number; z: number; spec: SmokeSource }[] = [];
  private readonly time = { value: 0 };
  private built?: T.Points;

  add(at: { x: number; z: number }, y: number, spec: SmokeSource): void { this.sources.push({ x: at.x, y, z: at.z, spec }); }

  get points(): T.Points {
    if (this.built) return this.built;
    const origins: number[] = [], seeds: number[] = [], looks: number[] = [], colors: number[] = [];
    const color = new T.Color();
    let seed = 1;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (const { x, y, z, spec } of this.sources) {
      const count = Math.round(8 + 22 * spec.rate);
      color.setHex(spec.color);
      for (let i = 0; i < count; i++) {
        origins.push(x, y, z);
        seeds.push(i / count, random(), random(), random());
        looks.push(spec.size, spec.rise, spec.life, .5 + random() * .5);
        colors.push(color.r, color.g, color.b);
      }
    }
    const geometry = new T.BufferGeometry();
    geometry.setAttribute('position', new T.Float32BufferAttribute(origins, 3));
    geometry.setAttribute('smokeSeed', new T.Float32BufferAttribute(seeds, 4));
    geometry.setAttribute('smokeLook', new T.Float32BufferAttribute(looks, 4));
    geometry.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
    const material = new T.ShaderMaterial({
      name: 'PoI smoke',
      uniforms: T.UniformsUtils.merge([T.UniformsLib.fog, { smokeTime: { value: 0 } }]),
      vertexColors: true, transparent: true, depthWrite: false, fog: true,
      vertexShader: `
        uniform float smokeTime;
        attribute vec4 smokeSeed;
        attribute vec4 smokeLook;
        varying float vAlpha;
        varying vec3 vSmokeColor;
        varying float vTurn;
        #include <fog_pars_vertex>
        void main() {
          float life = smokeLook.z;
          float age = fract(smokeTime / life + smokeSeed.x);
          float rise = smokeLook.y * pow(age, .75);
          vec3 p = position;
          // A steady breeze bends the column; each puff sways a little on its own.
          p.x += age * age * smokeLook.y * .45 + sin(smokeTime * .7 + smokeSeed.y * 6.3) * age * .6;
          p.z += age * age * smokeLook.y * .18 + cos(smokeTime * .5 + smokeSeed.z * 6.3) * age * .6;
          p.y += rise;
          p.xz += (smokeSeed.yz - .5) * smokeLook.x * .6;
          vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mvPosition;
          float size = smokeLook.x * (.6 + 2.4 * age);
          gl_PointSize = clamp(size * 760.0 / -mvPosition.z, 1.0, 480.0);
          vAlpha = smoothstep(0.0, .08, age) * pow(1.0 - age, 1.4) * smokeLook.w * .55;
          vSmokeColor = color * (1.1 - .35 * age);
          vTurn = smokeSeed.w * 6.2832 + smokeTime * .2 * (smokeSeed.y - .5);
          #include <fog_vertex>
        }
      `,
      fragmentShader: `
        varying float vAlpha;
        varying vec3 vSmokeColor;
        varying float vTurn;
        #include <fog_pars_fragment>
        void main() {
          vec2 c = gl_PointCoord * 2.0 - 1.0;
          c = mat2(cos(vTurn), -sin(vTurn), sin(vTurn), cos(vTurn)) * c;
          float r = dot(c, c);
          if (r > 1.0) discard;
          // Lumpy puff: a few lobes instead of a perfect disc.
          float lobes = .75 + .25 * sin(c.x * 5.0 + 1.3) * sin(c.y * 4.0 - .7);
          float alpha = vAlpha * smoothstep(1.0, .15, r / lobes);
          gl_FragColor = vec4(vSmokeColor, alpha);
          #include <fog_fragment>
        }
      `,
    });
    material.uniforms.smokeTime = this.time;
    const points = new T.Points(geometry, material);
    points.name = 'PoI smoke';
    points.frustumCulled = false;
    points.renderOrder = 3;
    points.visible = this.sources.length > 0;
    this.built = points;
    return points;
  }

  update(now: number): void { this.time.value = (now / 1000) % 3600; }
}
