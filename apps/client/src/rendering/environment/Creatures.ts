import * as T from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';

/**
 * Body plans of the flying wildlife (`AmbientLife`). Each species is built procedurally into up to three geometries:
 * the opaque `body`, additive glowing `glow` markings and, for insects, translucent `wings`. Every vertex carries
 * `span` (0 body … 1 wing tip) for the wing beat and `tail` (0 root … 1 tip) for the tail sway; the vertex shader of
 * `applyFlight` animates both. Shared positions are welded before the normals are computed, so bodies and membranes
 * shade smoothly instead of faceted.
 *
 * Model space: nose along +Z, wings along ±X, back up (+Y); wingspan about 2.6–4.4 units before the instance scale.
 */
export type FlierKind = 'manta' | 'glider' | 'quad';
type V3 = T.Vector3Tuple;

const lerp3 = (a: V3, b: V3, t: number): V3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** Point on a polyline at parameter u (0…1), evenly spaced by segment. */
function along(line: readonly V3[], u: number): V3 {
  const scaled = Math.min(line.length - 1.0001, Math.max(0, u * (line.length - 1)));
  const i = Math.floor(scaled);
  return lerp3(line[i], line[i + 1], scaled - i);
}

class Builder {
  readonly positions: number[] = [];
  readonly colors: number[] = [];
  readonly spans: number[] = [];
  readonly tails: number[] = [];

  vertex(p: V3, c: T.Color, span: number, tail = 0): void {
    this.positions.push(p[0], p[1], p[2]);
    this.colors.push(c.r, c.g, c.b);
    this.spans.push(span);
    this.tails.push(tail);
  }

  tri(a: V3, b: V3, c: V3, color: T.Color | readonly [T.Color, T.Color, T.Color], spans: readonly [number, number, number],
    tails: readonly [number, number, number] = [0, 0, 0]): void {
    const cs = Array.isArray(color) ? color : [color, color, color];
    this.vertex(a, cs[0], spans[0], tails[0]);
    this.vertex(b, cs[1], spans[1], tails[1]);
    this.vertex(c, cs[2], spans[2], tails[2]);
  }

  /** Smooth ellipsoid (latitude rings), coloured from belly to back; `tail` lets body parts follow the sway. */
  ellipsoid(centre: V3, size: V3, top: T.Color, belly: T.Color, segments = 20, tail = 0, span = 0): void {
    const shape = new T.SphereGeometry(1, segments, Math.max(6, Math.round(segments * .6))).toNonIndexed();
    const p = shape.getAttribute('position');
    const c = new T.Color();
    for (let i = 0; i < p.count; i++) {
      const y = p.getY(i);
      this.vertex([centre[0] + p.getX(i) * size[0], centre[1] + y * size[1], centre[2] + p.getZ(i) * size[2]],
        c.copy(belly).lerp(top, T.MathUtils.smoothstep(y, -.4, .5)), span, tail);
    }
    shape.dispose();
  }

  /** Tapered tube through a polyline (neck, tail, limbs, spars); spans and tails are interpolated along it. */
  tube(line: readonly V3[], radius: readonly [number, number], color: T.Color, rings = 8, radial = 8,
    span: readonly [number, number] = [0, 0], tail: readonly [number, number] = [0, 0], flatten = .8): void {
    const ring = (t: number) => {
      const centre = along(line, t);
      const ahead = along(line, Math.min(1, t + .02)), behind = along(line, Math.max(0, t - .02));
      const dir = new T.Vector3(ahead[0] - behind[0], ahead[1] - behind[1], ahead[2] - behind[2]).normalize();
      const side = new T.Vector3().crossVectors(dir, Math.abs(dir.y) > .9 ? new T.Vector3(1, 0, 0) : new T.Vector3(0, 1, 0)).normalize();
      const up = new T.Vector3().crossVectors(side, dir).normalize();
      const r = radius[0] + (radius[1] - radius[0]) * t;
      return Array.from({ length: radial }, (_, k) => {
        const a = k / radial * Math.PI * 2;
        return [centre[0] + (side.x * Math.cos(a) + up.x * Math.sin(a) * flatten) * r,
          centre[1] + (side.y * Math.cos(a) + up.y * Math.sin(a) * flatten) * r,
          centre[2] + (side.z * Math.cos(a) + up.z * Math.sin(a) * flatten) * r] as V3;
      });
    };
    let previous = ring(0);
    for (let s = 1; s <= rings; s++) {
      const t0 = (s - 1) / rings, t1 = s / rings;
      const next = ring(t1);
      const s0 = span[0] + (span[1] - span[0]) * t0, s1 = span[0] + (span[1] - span[0]) * t1;
      const q0 = tail[0] + (tail[1] - tail[0]) * t0, q1 = tail[0] + (tail[1] - tail[0]) * t1;
      for (let k = 0; k < radial; k++) {
        const k1 = (k + 1) % radial;
        this.tri(previous[k], next[k], next[k1], color, [s0, s1, s1], [q0, q1, q1]);
        this.tri(previous[k], next[k1], previous[k1], color, [s0, s1, s0], [q0, q1, q0]);
      }
      previous = next;
    }
  }

  /**
   * Wing membrane between a leading and a trailing polyline (root … tip), mirrored by `side`. `color(u, v)` paints it
   * (u root→tip, v leading→trailing); `scallop` cuts the trailing edge between `fingers` spars; `camber` arches it.
   */
  membrane(side: number, lead: readonly V3[], trail: readonly V3[], color: (u: number, v: number) => T.Color, rows = 12, cols = 5,
    scallop = 0, fingers = 4, camber = .06, spanOf = (u: number) => u): void {
    const point = (u: number, v: number): V3 => {
      const a = along(lead, u), b = along(trail, u);
      const cut = scallop * Math.sin(u * Math.PI) * (1 - Math.abs(Math.sin(u * fingers * Math.PI))) * v;
      const p = lerp3(a, b, v);
      return [side * p[0], p[1] + Math.sin(v * Math.PI) * camber * (1 - u * .6), p[2] + cut];
    };
    for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) {
      const u0 = i / rows, u1 = (i + 1) / rows, v0 = j / cols, v1 = (j + 1) / cols;
      const a = point(u0, v0), b = point(u1, v0), c = point(u1, v1), d = point(u0, v1);
      const flip = side < 0;
      const s0 = spanOf(u0), s1 = spanOf(u1);
      if (flip) {
        this.tri(a, c, b, [color(u0, v0), color(u1, v1), color(u1, v0)], [s0, s1, s1]);
        this.tri(a, d, c, [color(u0, v0), color(u0, v1), color(u1, v1)], [s0, s0, s1]);
      } else {
        this.tri(a, b, c, [color(u0, v0), color(u1, v0), color(u1, v1)], [s0, s1, s1]);
        this.tri(a, c, d, [color(u0, v0), color(u1, v1), color(u0, v1)], [s0, s1, s0]);
      }
    }
  }

  /** Small diamond (glow spots, eye shine), facing up. */
  spot(centre: V3, radius: number, c: T.Color, span = 0, tail = 0, stretch = 1.4): void {
    const [x, y, z] = centre;
    this.tri([x - radius, y, z], [x, y, z + radius * stretch], [x + radius, y, z], c, [span, span, span], [tail, tail, tail]);
    this.tri([x - radius, y, z], [x + radius, y, z], [x, y, z - radius * stretch], c, [span, span, span], [tail, tail, tail]);
  }

  geometry(name: string, smooth = true): T.BufferGeometry {
    let geometry = new T.BufferGeometry();
    geometry.setAttribute('position', new T.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute('color', new T.Float32BufferAttribute(this.colors, 3));
    geometry.setAttribute('span', new T.Float32BufferAttribute(this.spans, 1));
    geometry.setAttribute('tail', new T.Float32BufferAttribute(this.tails, 1));
    if (smooth) geometry = mergeVertices(geometry, 1e-4);
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();
    geometry.name = name;
    return geometry;
  }
}

export interface CreatureGeometry { body: T.BufferGeometry; glow: T.BufferGeometry; wings?: T.BufferGeometry }

export function creature(kind: FlierKind, bodyHex: number, wingHex: number, tipHex: number): CreatureGeometry {
  const body = new Builder(), glow = new Builder();
  const b = new T.Color(bodyHex), w = new T.Color(wingHex), t = new T.Color(tipHex);
  const belly = b.clone().lerp(new T.Color(0xf2eee6), .42), dark = b.clone().multiplyScalar(.5), black = new T.Color(0x0b0c10);
  const white = new T.Color(1, 1, 1);
  if (kind === 'manta') {
    // Segelrochen / Frostrochen: flat disc with a dorsal hump, cephalic lobes, eyes, gill slits, wavy wings, whip tail.
    body.ellipsoid([0, 0, 0], [.56, .16, 1.0], b, belly, 28);
    body.ellipsoid([0, .07, .12], [.3, .12, .6], b, b, 18);
    body.ellipsoid([0, .01, .84], [.3, .1, .26], b, belly, 18);
    for (const s of [-1, 1]) {
      // Eyes at the head's edge with a pale rim.
      body.ellipsoid([s * .27, .045, .88], [.05, .045, .055], black, black, 10);
      body.ellipsoid([s * .265, .035, .88], [.065, .04, .07], belly, belly, 10);
      // Cephalic lobes curling down and in.
      body.membrane(s, [[.16, .02, .9], [.24, 0, 1.12], [.27, -.07, 1.3]], [[.27, .0, .86], [.33, -.05, 1.07], [.3, -.12, 1.24]],
        (u) => b.clone().lerp(w, u * .5), 5, 2, 0, 1, .03, () => .02);
      // Wing: leading edge arcs forward then sweeps back; scalloped trailing edge; dark veins, bright tips, a pale stripe.
      const lead: V3[] = [[.4, .03, .74], [.9, .07, .56], [1.45, .03, .1], [1.95, -.04, -.5]];
      const trail: V3[] = [[.44, 0, -.74], [.9, .01, -.7], [1.4, -.01, -.62], [1.95, -.04, -.53]];
      body.membrane(s, lead, trail, (u, v) => {
        const c = w.clone().lerp(b, .35 * (1 - u)).lerp(t, Math.pow(u, 3) * .55);
        const vein = Math.pow(Math.abs(Math.cos((u * .5 + v * .7) * 5 * Math.PI)), 28) * .4;
        const spot = Math.pow(Math.max(0, Math.sin(u * 13) * Math.sin(v * 9 + 1)), 8) * .25;
        return c.lerp(dark, vein + v * .1).lerp(belly, spot);
      }, 18, 7, .07, 3, .08);
      // Leading edge spar gives the wing a thickness at the front.
      body.tube(lead.map(([x, y, z]) => [s * x, y + .01, z] as V3), [.05, .012], b, 12, 6, [0, 1], [0, 0], .6);
      // Gill slits on the belly.
      for (let g = 0; g < 5; g++) body.tube([[s * (.14 + g * .025), -.155, .62 - g * .09], [s * (.24 + g * .02), -.15, .6 - g * .09]], [.008, .008], black, 1, 4);
      // Pelvic fins.
      body.membrane(s, [[.12, -.02, -.78], [.3, -.04, -.98]], [[.1, -.03, -.95], [.22, -.05, -1.08]], () => dark, 3, 2, 0, 1, .01, () => 0);
      // Glow: leading edge stripe, a row of wing spots, eye rings.
      for (let i = 0; i < 10; i++) {
        const u0 = i / 10, u1 = (i + 1) / 10;
        const a = along(lead, u0), c = along(lead, u1);
        glow.tri([s * a[0], a[1] + .035, a[2] - .02], [s * c[0], c[1] + .035, c[2] - .02], [s * c[0], c[1] + .03, c[2] - .09], white, [u0, u1, u1]);
        glow.tri([s * a[0], a[1] + .035, a[2] - .02], [s * c[0], c[1] + .03, c[2] - .09], [s * a[0], a[1] + .03, a[2] - .09], white, [u0, u1, u0]);
      }
      for (const [u, v] of [[.32, .35], [.46, .45], [.6, .5], [.74, .45], [.86, .35]]) {
        const p = lerp3(along(lead, u), along(trail, u), v);
        glow.spot([s * p[0], p[1] + .08 * (1 - u * .6), p[2]], .045 - u * .015, white, u);
      }
      glow.spot([s * .27, .09, .88], .03, white, 0, 0, 1);
    }
    // Dorsal row of spots and the tail with a barb.
    for (let i = 0; i < 6; i++) glow.spot([0, .2 - i * .015, .42 - i * .17], .03, white, 0, 0, 1.8);
    body.tube([[0, 0, -.85], [0, .01, -1.5], [0, .02, -2.1], [0, .0, -2.7]], [.07, .006], dark, 14, 6, [0, 0], [0, 1]);
    body.tube([[0, .06, -1.0], [0, .14, -1.25]], [.025, .003], black, 3, 4, [0, 0], [.1, .2]);
  } else if (kind === 'glider') {
    // Hitzesegler: slender torso, long neck, beaked head with a crest sail, finger-spar wings, tucked legs, vane tail.
    body.ellipsoid([0, 0, 0], [.19, .17, .56], b, belly, 20);
    body.ellipsoid([0, -.05, .18], [.15, .12, .3], belly, belly, 14);
    body.tube([[0, .04, .42], [0, .1, .66], [0, .15, .86]], [.085, .055], b, 8, 8);
    body.ellipsoid([0, .16, .98], [.085, .08, .2], b, belly, 16);
    body.tube([[0, .14, 1.1], [0, .12, 1.3], [0, .09, 1.46]], [.05, .004], new T.Color(0x3a2a20), 6, 8, [0, 0], [0, 0], .7);
    // Crest sail with a hot tip.
    body.membrane(1, [[0, .2, .98], [0, .42, .8], [0, .56, .58]], [[0, .17, .86], [0, .25, .72], [0, .28, .62]],
      (u) => b.clone().lerp(t, u * .8), 5, 2, 0, 1, 0, () => 0);
    for (const s of [-1, 1]) {
      body.ellipsoid([s * .06, .18, 1.02], [.022, .022, .026], black, black, 8);
      glow.spot([s * .065, .205, 1.02], .014, white, 0, 0, 1);
      // Arm spar: shoulder → wrist (forward) → tip; three finger spars fan into the trailing edge.
      const lead: V3[] = [[.14, .06, .3], [.55, .14, .44], [1.05, .16, .46], [1.6, .14, .08], [2.25, .12, -.52]];
      const trail: V3[] = [[.16, .0, -.36], [.6, .02, -.62], [1.1, .05, -.78], [1.65, .08, -.72], [2.25, .11, -.56]];
      body.membrane(s, lead, trail, (u, v) => {
        const c = w.clone().lerp(t, Math.pow(u, 4) * .4).lerp(dark, v * .2);
        const band = Math.pow(Math.abs(Math.sin(u * 7 * Math.PI)), 30) * .3;
        return c.lerp(dark, band);
      }, 18, 4, .3, 4, .05);
      body.tube(lead.map(([x, y, z]) => [s * x, y + .012, z] as V3), [.05, .01], b, 14, 6, [0, 1], [0, 0], .7);
      for (const [f, end] of [[.42, .72], [.48, .5], [.55, .3]]) {
        const from = along(lead, f), to = lerp3(along(lead, Math.min(1, f + .35)), along(trail, Math.min(1, f + .35)), end + .3);
        body.tube([[s * from[0], from[1], from[2]], [s * to[0], to[1], to[2]]], [.018, .006], dark, 4, 4, [f, Math.min(1, f + .35)]);
      }
      // Glowing leading edge near the tip.
      for (let i = 0; i < 6; i++) {
        const u0 = .55 + i * .075, u1 = u0 + .075;
        const a = along(lead, u0), c = along(lead, u1);
        glow.tri([s * a[0], a[1] + .05, a[2]], [s * c[0], c[1] + .05, c[2]], [s * c[0], c[1] + .045, c[2] - .07], white, [u0, u1, u1]);
      }
      // Tucked legs with talons.
      body.tube([[s * .08, -.12, -.25], [s * .12, -.2, -.5], [s * .1, -.17, -.7]], [.03, .015], dark, 5, 5);
      for (const k of [-1, 0, 1]) body.tube([[s * .1, -.17, -.7], [s * (.1 + k * .03), -.2, -.78]], [.008, .002], black, 1, 4);
    }
    body.tube([[0, 0, -.52], [0, .02, -1.0], [0, .05, -1.5], [0, .06, -1.85]], [.06, .012], b, 12, 6, [0, 0], [0, 1]);
    body.membrane(1, [[0, .06, -1.72], [0, .2, -1.95]], [[0, .06, -1.85], [0, -.08, -2.02]], (u) => w.clone().lerp(t, u), 3, 2, 0, 1, 0, () => 0);
    body.membrane(1, [[0, .2, -1.95], [0, .0, -2.12]], [[0, -.08, -2.02], [0, .0, -2.12]], (u) => t.clone().lerp(w, u), 2, 2, 0, 1, 0, () => 0);
  } else {
    // Vierflügler: compound eyes, thorax with six legs, ringed abdomen, two pairs of veined, translucent wings.
    const wings = new Builder();
    body.ellipsoid([0, .01, .36], [.08, .075, .08], b, belly, 14);
    body.ellipsoid([0, 0, .17], [.11, .12, .18], b, belly, 18);
    // Abdomen: one continuous tube (it sways as a whole), with darker rings at the segment joints.
    const abdomen: V3[] = [[0, .01, .06], [0, .015, -.3], [0, .04, -.62], [0, .09, -.9]];
    body.tube(abdomen, [.075, .03], b, 18, 10, [0, 0], [0, .45], .95);
    for (let segment = 1; segment < 8; segment++) {
      const u = segment / 8, p = along(abdomen, u), r = .075 + (.03 - .075) * u;
      body.tube([[p[0], p[1], p[2] + .012], [p[0], p[1], p[2] - .012]], [r * 1.08, r * 1.08], dark, 1, 10, [0, 0], [u * .45, u * .45], .95);
    }
    for (let k = 0; k < 4; k++) {
      const a0 = k / 4 * Math.PI * 2, a1 = (k + 1) / 4 * Math.PI * 2, r = .035;
      glow.tri([Math.cos(a0) * r, .09 + Math.sin(a0) * r, -.88], [Math.cos(a1) * r, .09 + Math.sin(a1) * r, -.88], [0, .09, -.98], white, [0, 0, 0], [.45, .45, .45]);
    }
    for (const s of [-1, 1]) {
      // Compound eyes are part of the glow, a dark socket behind them.
      body.ellipsoid([s * .068, .035, .405], [.045, .045, .045], black, black, 10);
      glow.ellipsoid([s * .072, .04, .415], [.058, .058, .058], white, white, 12);
      body.tube([[s * .03, .07, .43], [s * .08, .13, .55]], [.006, .003], dark, 3, 4);
      for (const [z, reach] of [[.26, .2], [.17, .26], [.08, .3]] as const) {
        body.tube([[s * .07, -.06, z], [s * (.07 + reach * .6), -.14, z + .05], [s * (.07 + reach), -.22, z - .04]], [.014, .005], dark, 4, 4);
      }
      for (const [z, len, rake, width] of [[.25, 1.2, .12, .2], [.12, 1.02, -.2, .26]] as const) {
        const lead: V3[] = [[.06, .08, z + .03], [len * .5, .1, z + .06 + rake * .3], [len, .1, z + rake]];
        const trail: V3[] = [[.06, .07, z - .05], [len * .45, .09, z - width], [len * .95, .09, z + rake - .06]];
        wings.membrane(s, lead, trail, (u, v) => {
          const c = w.clone().lerp(t, Math.pow(u, 3) * .4);
          const vein = Math.max(Math.pow(Math.abs(Math.cos(v * 6 * Math.PI)), 40), Math.pow(Math.abs(Math.cos(u * 9 * Math.PI)), 60)) * .55;
          return c.lerp(dark, vein);
        }, 12, 5, .02, 6, .02);
        // Pterostigma: a dark cell near the tip.
        const p = along(lead, .86);
        body.ellipsoid([s * p[0], p[1] + .004, p[2] - .03], [.05, .006, .02], dark, dark, 6, 0, .86);
      }
    }
    const glowGeometry = glow.geometry('life/' + kind + '/glow', false);
    return { body: body.geometry('life/' + kind), glow: glowGeometry, wings: wings.geometry('life/' + kind + '/wings') };
  }
  return { body: body.geometry('life/' + kind), glow: glow.geometry('life/' + kind + '/glow', false) };
}

/**
 * Wing beat and tail sway (vertex shader) plus a soft rim light that keeps the silhouettes readable against a bright
 * sky (fragment shader). `flap` is the beat frequency in Hz; `wave` lets the beat travel from the leading to the
 * trailing edge like a ray's fin (rad per unit along −Z).
 */
export function applyFlight(material: T.Material, key: string, flap: number, time: { value: number }, wave = 0, rim = 0): void {
  material.customProgramCacheKey = () => 'ambient-flier-v3/' + key;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.lifeTime = time;
    shader.vertexShader = shader.vertexShader.replace('#include <common>', `
      #include <common>
      attribute float span;
      attribute float tail;
      uniform float lifeTime;
    `).replace('#include <begin_vertex>', `
      #include <begin_vertex>
      float lifePhase = instanceMatrix[3].x * .37 + instanceMatrix[3].z * .23;
      // Constant beat frequency; only the amplitude follows the glide/flap envelope. All rates complete whole cycles in
      // the 3600 s time wrap, so nothing jumps when it wraps.
      float bursts = smoothstep(.3, .75, sin(lifeTime * 6.2832 / 20. + lifePhase) * .5 + .5);
      float beat = sin(lifeTime * ${(Math.round(flap * 3600) / 3600).toFixed(6)} * 6.2832 + lifePhase - span * .9 + position.z * ${wave.toFixed(3)});
      transformed.y += beat * span * span * (.06 + .5 * bursts) + span * .07;
      transformed.y += sin(lifeTime * 6.2832 / 2.5 + lifePhase + span * 3.) * span * .03;
      transformed.x += sin(lifeTime * 6.2832 / 3. + lifePhase - tail * 2.6) * tail * tail * .35;
      transformed.y += sin(lifeTime * 6.2832 / 4. + lifePhase - tail * 3.1) * tail * tail * .08;
    `);
    if (rim > 0) {
      shader.fragmentShader = shader.fragmentShader.replace('#include <emissivemap_fragment>', `
        #include <emissivemap_fragment>
        float lifeRim = pow(1.0 - abs(dot(normal, normalize(vViewPosition))), 2.5);
        totalEmissiveRadiance += diffuseColor.rgb * lifeRim * ${rim.toFixed(3)};
      `);
    }
  };
}
