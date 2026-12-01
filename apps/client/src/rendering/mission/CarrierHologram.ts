import * as T from 'three';
import { GALAXY, GALAXY_PLANETS, galaxyNeighbours, mapState, planetSector, routeStatus } from '@freefall/shared';
import type { GalaxyPlanet } from '@freefall/shared';
import { BAND_RADII, BIOME_STYLES, RING_RADII, STATE_LABELS, SWARM_SECTORS, sectorAngles } from '../../ui/galaxyView.ts';
import { glow } from './CarrierSpace.ts';

const TEAL = new T.Color(0x52f0dc);
const ALERT = new T.Color(0xff6a2c);
const WHITE = new T.Color(1, 1, 1);

function mapTexture(): T.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 512;
  const context = canvas.getContext('2d')!;
  const pixels = context.createImageData(1024, 512);
  for (let y = 0; y < 512; y++) for (let x = 0; x < 1024; x++) {
    const i = (y * 1024 + x) * 4;
    const u = x * Math.PI / 512;
    const v = y * Math.PI / 512;
    const ridge = Math.sin(3 * u + Math.cos(9 * v)) + .51 * Math.sin(7 * u - 13 * v) +
      .35 * Math.cos(29 * u + 19 * v) + .18 * Math.sin(71 * u + 93 * v);
    const land = Math.max(0, Math.min(1, (ridge - .15) * 2.4));
    const coast = Math.max(0, 1 - Math.abs(ridge - .15) * 9);
    const contour = Math.abs(((ridge * 4) % 1 + 1) % 1 - .5) < .04 ? .5 * land : 0;
    const cap = Math.abs(Math.cos(v)) ** 30;
    // R: land mass, G: coastline and contour lines, B: polar caps.
    pixels.data[i] = land * 255;
    pixels.data[i + 1] = Math.min(255, (coast + contour) * 255);
    pixels.data[i + 2] = cap * 255;
    pixels.data[i + 3] = 255;
  }
  context.putImageData(pixels, 0, 0);
  const texture = new T.CanvasTexture(canvas);
  texture.wrapS = T.RepeatWrapping;
  texture.anisotropy = 4;
  return texture;
}

function panelTexture(title: string, lines: string[]): T.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const context = canvas.getContext('2d')!;
  context.strokeStyle = 'rgba(120,255,235,.9)';
  context.lineWidth = 3;
  context.strokeRect(6, 6, 500, 244);
  context.fillStyle = 'rgba(80,240,220,.12)';
  context.fillRect(6, 6, 500, 244);
  context.fillStyle = 'rgba(160,255,240,1)';
  context.fillRect(6, 6, 500, 44);
  context.fillStyle = '#04201d';
  context.font = '700 30px monospace';
  context.fillText(title, 20, 39, 470);
  context.fillStyle = 'rgba(170,255,240,.95)';
  context.font = '600 25px monospace';
  lines.forEach((line, i) => context.fillText(line, 22, 92 + i * 38, 470));
  for (let i = 0; i < 18; i++) context.fillRect(330 + i * 9, 230 - (i * 37 % 60), 5, i * 37 % 60);
  return new T.CanvasTexture(canvas);
}

const additive = (color: T.ColorRepresentation, opacity: number, side: T.Side = T.FrontSide) => new T.MeshBasicMaterial({
  color, transparent: true, opacity, blending: T.AdditiveBlending, depthWrite: false, side, fog: false, toneMapped: false,
});

/**
 * Height and radius (m) of the galaxy disc. It leans towards the console side (+z) so the squad on deck sees its face
 * instead of its edge; the globe floats above it once a planet is chosen.
 */
const DISC_Y = 1.95;
const DISC_RADIUS = 1.5;
const DISC_TILT = .5;
const GLOBE_Y = 3.02;
const ZOOM = 2.7;
const STATE_COLORS = {
  continuance: 0x52f0dc, contested: 0xffc046, swarm: 0xff4a2a, hinterland: 0x2f8f86, capital: 0xf2d27a,
} as const;
const ROUTE_COLORS = { secure: 0x3fb8ab, front: 0xff7a3a, swarm: 0xb8321c, border: 0xd8f6ff, core: 0xf2d27a } as const;

/** Fades everything of the disc towards its rim, so the zoomed map stays inside the projection circle. */
const FADE_VERTEX = /* glsl */ `
  uniform vec3 center; uniform float radius; varying float vFade;
  float discFade(vec3 world) { return 1. - smoothstep(radius * .8, radius, length(world - center)); }`;

function discPoint(planet: GalaxyPlanet): T.Vector3 {
  const angle = planet.position.angle * Math.PI / 180, radius = planet.position.radius * DISC_RADIUS;
  return new T.Vector3(Math.cos(angle) * radius, 0, -Math.sin(angle) * radius);
}

function panelLines(planet: GalaxyPlanet | undefined): [string, string[]][] {
  const albatross: [string, string[]] = ['ALBATROSS 02', ['STATUS    ANGEDOCKT', 'FALLZEIT  ~20 S', 'HÜLLE     100 %']];
  if (!planet) {
    const swarm = GALAXY.planets.filter(({ control }) => control === 'swarm').length;
    const contested = GALAXY.planets.filter(({ control }) => control === 'contested').length;
    return [
      ['LAGEKARTE', ['CONTINUANCE ARMED FORCES', `${GALAXY.planets.length - 1} WELTEN · ${GALAXY.sectors.length} SEKTOREN`, 'FRONT  VESPERWEITE']],
      ['SCHWARMGEBIET', [`GEHALTEN  ${swarm} WELTEN`, `UMKÄMPFT  ${contested} WELTEN`, 'KRIECHGEFLECHT AKTIV']],
      albatross,
    ];
  }
  if (planet.id === GALAXY.centerId) return [
    ["DEV' AULT", ['ORBIT     412 KM', 'SCHWERKRAFT 1,08 G', 'ATMOSPHÄRE ATEMBAR']],
    ['OP. BODENBRUCH', ['LANDEZONE  ALPHA-3', 'SCHWARMAKTIVITÄT HOCH', 'RELAIS     OFFLINE']],
    albatross,
  ];
  const sector = planetSector(planet);
  const links = galaxyNeighbours(planet.id);
  const biome = planet.biome ? BIOME_STYLES[planet.biome]?.label : undefined;
  return [
    [planet.displayName.toUpperCase(), [`SEKTOR    ${sector?.id ?? '–'}`, (sector?.name ?? '').toUpperCase(), `BIOM      ${(biome ?? 'unerkundet').toUpperCase()}`]],
    ['EINSATZ', [`KONTROLLE ${STATE_LABELS[mapState(planet)].toUpperCase()}`,
      `ROUTEN    ${links.filter(({ control }) => control === 'continuance').length} EIGEN · ${links.filter(({ control }) => control === 'swarm').length} SCHWARM`,
      'SCHWARMAKTIVITÄT HOCH']],
    albatross,
  ];
}

/**
 * Projection above the mission console (docs/GALAXIEKARTE.md, G4): the galaxy as a flat disc with rings, routes, planets
 * and the creep over the swarm sectors. Once the squad has chosen a planet, the disc zooms onto it and the scanned globe
 * appears above it in the colours of its biome (teal for Dev' Ault). Also: orbit lanes with the carrier and the Albatross,
 * data panels, a projector beam with rising motes and a real light.
 */
export class CarrierHologram {
  readonly root = new T.Group();
  readonly light = new T.PointLight(TEAL, 16, 15, 1.6);
  private readonly extras = new T.Group();
  private readonly globe = new T.Group();
  private readonly orbits: T.Group[] = [];
  private readonly panels: T.Group;
  private readonly shader: T.ShaderMaterial;
  private readonly beam: T.ShaderMaterial;
  private readonly motes: T.ShaderMaterial;
  private readonly tinted: (T.MeshBasicMaterial | T.SpriteMaterial)[] = [];
  private readonly halo: T.Sprite;
  private readonly zone: T.Group;
  private readonly color = new T.Color();
  private readonly globeColor = new T.Color();
  private readonly biomeColor = new T.Color(TEAL);
  /** Galaxy disc: `galaxy` holds the tilt, `spin` turns slowly about the disc normal, `map` carries content and zoom. */
  private readonly galaxy = new T.Group();
  private readonly spin = new T.Group();
  private readonly map = new T.Group();
  private readonly discMaterials: T.ShaderMaterial[] = [];
  private readonly marker: T.Group;
  private readonly uplink: T.Mesh;
  private readonly centre = new T.Vector3();
  /** Disc position of the chosen planet; kept after deselection so the zoom-out stays smooth. */
  private readonly focus = new T.Vector3();
  private planetId?: string;
  private zoom = 1;
  private show = 0;
  private last = 0;

  constructor() {
    const height = 2.48;
    this.shader = new T.ShaderMaterial({
      uniforms: { map: { value: mapTexture() }, time: { value: 0 }, tint: { value: TEAL.clone() } },
      vertexShader: /* glsl */ `
        varying vec2 vUv; varying vec3 vNormal; varying vec3 vView; varying float vHeight;
        void main() {
          vUv = uv;
          vec4 view = modelViewMatrix * vec4(position, 1.);
          vView = -view.xyz;
          vNormal = normalize(normalMatrix * normal);
          vHeight = (modelMatrix * vec4(position, 1.)).y;
          gl_Position = projectionMatrix * view;
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D map; uniform float time; uniform vec3 tint;
        varying vec2 vUv; varying vec3 vNormal; varying vec3 vView; varying float vHeight;
        void main() {
          vec3 data = texture2D(map, vUv).rgb;
          float facing = min(abs(dot(normalize(vNormal), normalize(vView))), 1.);
          float rim = pow(1. - facing, 2.2);
          vec2 grid = abs(fract(vUv * vec2(24., 12.)) - .5);
          float lines = smoothstep(.47, .5, max(grid.x, grid.y)) * .35;
          float scan = .65 + .35 * sin(vHeight * 140. - time * 9.);
          float sweep = smoothstep(.06, 0., abs(fract(vHeight * .45 - time * .22) - .5)) * 1.4;
          float flicker = .92 + .08 * sin(time * 47.) * sin(time * 13.);
          vec3 color = tint * (.03 + data.r * .3 * scan + data.g * 1.1 + data.b * .45 + lines * .6 + rim * .9 + sweep * (.15 + .5 * data.r));
          gl_FragColor = vec4(color * flicker * (.35 + .65 * (1. - facing * .6)), 1.);
        }`,
      transparent: true, blending: T.AdditiveBlending, depthWrite: false, side: T.DoubleSide,
    });
    const sphere = new T.Mesh(new T.SphereGeometry(1.07, 64, 40), this.shader);
    this.globe.add(sphere);
    // Landing zone on the surface: pulsing ring and marker spike, turning with the globe.
    this.zone = new T.Group();
    const zoneMaterial = additive(ALERT, .95, T.DoubleSide);
    const ring = new T.Mesh(new T.RingGeometry(.07, .1, 32), zoneMaterial);
    const spike = new T.Mesh(new T.CylinderGeometry(.006, .006, .55, 6), zoneMaterial);
    spike.rotation.x = Math.PI / 2;
    spike.position.z = .27;
    this.zone.add(ring, spike);
    this.zone.position.setFromSphericalCoords(1.075, 1.05, .6);
    this.zone.lookAt(new T.Vector3().copy(this.zone.position).multiplyScalar(2));
    this.globe.add(this.zone);
    this.globe.position.y = height;
    this.globe.rotation.z = .24;

    this.halo = new T.Sprite(glow([[0, 'rgba(255,255,255,.55)'], [.3, 'rgba(255,255,255,.22)'], [.6, 'rgba(255,255,255,.06)'], [1, 'rgba(0,0,0,0)']], TEAL.getHex(), .9));
    this.halo.position.y = height;
    this.halo.scale.setScalar(4.4);
    this.tinted.push(this.halo.material);

    // Orbit lanes with the carrier (bright) and the Albatross drop corridor.
    for (const [radius, tilt, speed, count] of [[1.5, .38, .25, 1], [1.78, -.22, -.12, 3], [2.05, .1, .07, 2]] as const) {
      const lane = new T.Group();
      const material = additive(TEAL, .5);
      this.tinted.push(material);
      const torus = new T.Mesh(new T.TorusGeometry(radius, .006, 4, 128), material);
      torus.rotation.x = Math.PI / 2;
      lane.add(torus);
      for (let i = 0; i < count; i++) {
        const blip = new T.Sprite(glow([[0, 'rgba(255,255,255,1)'], [.25, 'rgba(255,255,255,.6)'], [1, 'rgba(0,0,0,0)']], i ? TEAL.getHex() : 0xffffff));
        const angle = i / count * Math.PI * 2;
        blip.position.set(Math.cos(angle) * radius, 0, Math.sin(angle) * radius);
        blip.scale.setScalar(i ? .12 : .22);
        lane.add(blip);
      }
      lane.position.y = height;
      lane.rotation.set(tilt, 0, tilt * .6);
      lane.userData.speed = speed;
      this.orbits.push(lane);
      this.extras.add(lane);
    }
    // Floor rings of the projector (were the original reticle).
    for (const radius of [1.25, 1.43, 1.62]) {
      const material = additive(0xa3faec, .45);
      this.tinted.push(material);
      const ring = new T.Mesh(new T.TorusGeometry(radius, .011, 5, 96), material);
      ring.rotation.x = Math.PI / 2;
      ring.position.y = 1.18 + (radius - 1.25) * .08;
      this.orbits.push(Object.assign(new T.Group().add(ring), { userData: { speed: radius === 1.43 ? -.3 : .15 } }));
      this.root.add(this.orbits.at(-1)!);
    }

    // Projector beam: a soft cone from the emitter in the table to the globe.
    this.beam = new T.ShaderMaterial({
      uniforms: { time: { value: 0 }, tint: { value: TEAL.clone() } },
      vertexShader: /* glsl */ `
        varying vec2 vUv; varying vec3 vNormal; varying vec3 vView;
        void main() {
          vUv = uv; vec4 view = modelViewMatrix * vec4(position, 1.);
          vView = -view.xyz; vNormal = normalize(normalMatrix * normal);
          gl_Position = projectionMatrix * view;
        }`,
      fragmentShader: /* glsl */ `
        uniform float time; uniform vec3 tint; varying vec2 vUv; varying vec3 vNormal; varying vec3 vView;
        void main() {
          float facing = abs(dot(normalize(vNormal), normalize(vView)));
          float fall = pow(clamp(1. - vUv.y, 0., 1.), 1.4) * smoothstep(.5, 2.5, length(vView));
          float streak = .7 + .3 * sin(vUv.x * 80. + time * 2.) * sin(vUv.x * 31. - time * 1.3);
          gl_FragColor = vec4(tint * facing * facing * fall * streak * .3, 1.);
        }`,
      transparent: true, blending: T.AdditiveBlending, depthWrite: false, side: T.DoubleSide,
    });
    const cone = new T.Mesh(new T.CylinderGeometry(1.05, .34, 1.35, 48, 1, true), this.beam);
    cone.position.y = 1.8;
    // Rising motes inside the beam.
    const count = 220;
    const seeds = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) seeds.set([Math.random() * Math.PI * 2, Math.sqrt(Math.random()), Math.random()], i * 3);
    const geometry = new T.BufferGeometry();
    geometry.setAttribute('position', new T.BufferAttribute(seeds, 3));
    this.motes = new T.ShaderMaterial({
      uniforms: { time: { value: 0 }, tint: { value: TEAL.clone() }, pixelRatio: { value: 1 } },
      vertexShader: /* glsl */ `
        uniform float time, pixelRatio; varying float vFade;
        void main() {
          float t = fract(position.z + time * (.12 + position.z * .08));
          float radius = position.y * mix(.32, 1.05, t);
          vec3 p = vec3(cos(position.x + t * 2.) * radius, 1.12 + t * 1.9, sin(position.x + t * 2.) * radius);
          vFade = sin(t * 3.14159);
          vec4 view = modelViewMatrix * vec4(p, 1.);
          // Clamped: a mote right in front of the camera must not become a screen-sized square.
          gl_PointSize = view.z < -.4 ? min((2. + 3. * position.z) * pixelRatio * 4. / -view.z, 9. * pixelRatio) : 0.;
          gl_Position = projectionMatrix * view;
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 tint; varying float vFade;
        void main() { float d = length(gl_PointCoord - .5); gl_FragColor = vec4(tint * smoothstep(.5, 0., d) * vFade * 1.6, 1.); }`,
      transparent: true, blending: T.AdditiveBlending, depthWrite: false,
    });
    const motes = new T.Points(geometry, this.motes);
    motes.frustumCulled = false;
    this.extras.add(motes);

    // Floating mission panels around the projection; their text follows the chosen planet.
    this.panels = new T.Group();
    this.panels.position.y = height + .1;
    panelLines(undefined).forEach((_, i, texts) => {
      const material = new T.MeshBasicMaterial({ transparent: true, opacity: .85,
        blending: T.AdditiveBlending, depthWrite: false, side: T.DoubleSide, fog: false, toneMapped: false });
      const panel = new T.Mesh(new T.PlaneGeometry(1.1, .55), material);
      const angle = i / texts.length * Math.PI * 2;
      panel.position.set(Math.sin(angle) * 2.45, (i - 1) * .22, Math.cos(angle) * 2.45);
      panel.rotation.y = angle;
      this.panels.add(panel);
    });
    this.writePanels();
    this.extras.add(this.panels);

    // Galaxy disc.
    const fadeUniforms = () => ({ center: { value: new T.Vector3() }, radius: { value: DISC_RADIUS * 1.07 }, tint: { value: new T.Color(1, 1, 1) } });
    const lineMaterial = (opacity: number) => {
      const material = new T.ShaderMaterial({
        uniforms: { ...fadeUniforms(), opacity: { value: opacity } },
        vertexShader: FADE_VERTEX + /* glsl */ `
          attribute vec3 color; varying vec3 vColor;
          void main() {
            vec4 world = modelMatrix * vec4(position, 1.);
            vFade = discFade(world.xyz); vColor = color;
            gl_Position = projectionMatrix * viewMatrix * world;
          }`,
        fragmentShader: /* glsl */ `
          uniform float opacity; uniform vec3 tint; varying vec3 vColor; varying float vFade;
          void main() { gl_FragColor = vec4(vColor * tint * opacity * vFade, 1.); }`,
        transparent: true, blending: T.AdditiveBlending, depthWrite: false,
      });
      this.discMaterials.push(material);
      return material;
    };
    const lines = (segments: number[], colors: number[], opacity: number) => {
      const geometry = new T.BufferGeometry();
      geometry.setAttribute('position', new T.Float32BufferAttribute(segments, 3));
      geometry.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
      const mesh = new T.LineSegments(geometry, lineMaterial(opacity));
      mesh.frustumCulled = false;
      return mesh;
    };
    const color = new T.Color();
    const push = (list: number[], hex: number, count = 1) => {
      color.setHex(hex);
      for (let i = 0; i < count; i++) list.push(color.r, color.g, color.b);
    };
    // Rings, band limits and the eight wedge lines.
    const guide: number[] = [], guideColors: number[] = [];
    const circles = [...RING_RADII.map((radius) => [radius, true] as const), [BAND_RADII.K[0], false] as const, [BAND_RADII.R[1], false] as const];
    for (const [radius, dashed] of circles) {
      for (let k = 0; k < 96; k++) {
        const a = k / 96 * Math.PI * 2, b = (k + 1) / 96 * Math.PI * 2;
        if (dashed && k % 2) continue;
        guide.push(Math.cos(a) * radius * DISC_RADIUS, 0, Math.sin(a) * radius * DISC_RADIUS, Math.cos(b) * radius * DISC_RADIUS, 0, Math.sin(b) * radius * DISC_RADIUS);
        push(guideColors, 0x2f8f86, 2);
      }
    }
    for (let k = 0; k < 8; k++) {
      const a = (k * 45 - 45) * Math.PI / 180;
      guide.push(Math.cos(a) * BAND_RADII.K[0] * DISC_RADIUS, 0, -Math.sin(a) * BAND_RADII.K[0] * DISC_RADIUS,
        Math.cos(a) * BAND_RADII.R[1] * DISC_RADIUS, 0, -Math.sin(a) * BAND_RADII.R[1] * DISC_RADIUS);
      push(guideColors, k % 2 ? 0x1f5f59 : 0x3fb8ab, 2);
    }
    this.map.add(lines(guide, guideColors, .5));
    // Routes, coloured by status.
    const routes: number[] = [], routeColors: number[] = [];
    for (const route of GALAXY.routes) {
      const a = discPoint(GALAXY_PLANETS.get(route.a)!), b = discPoint(GALAXY_PLANETS.get(route.b)!);
      routes.push(a.x, .004, a.z, b.x, .004, b.z);
      const status = route.kind === 'route' ? routeStatus(route) : route.kind;
      push(routeColors, ROUTE_COLORS[status], 2);
    }
    this.map.add(lines(routes, routeColors, .85));
    // Creep: red, vein-patterned ring segments over the swarm sectors.
    const creep = new T.ShaderMaterial({
      uniforms: { ...fadeUniforms(), time: { value: 0 } },
      vertexShader: FADE_VERTEX + /* glsl */ `
        varying vec2 vMap;
        void main() {
          vec4 world = modelMatrix * vec4(position, 1.);
          vFade = discFade(world.xyz); vMap = position.xy;
          gl_Position = projectionMatrix * viewMatrix * world;
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 tint; uniform float time; varying vec2 vMap; varying float vFade;
        void main() {
          vec2 p = vMap * 9.;
          float veins = abs(sin(p.x * 1.7 + sin(p.y * 2.3) * 1.6) * sin(p.y * 1.9 + sin(p.x * 1.3 + time * .2) * 1.4));
          float web = smoothstep(.12, 0., veins) + .18;
          gl_FragColor = vec4(vec3(1., .22, .1) * tint * web * .32 * vFade, 1.);
        }`,
      transparent: true, blending: T.AdditiveBlending, depthWrite: false, side: T.DoubleSide,
    });
    this.discMaterials.push(creep);
    for (const sector of SWARM_SECTORS) {
      const [from, to] = sectorAngles(sector);
      const [inner, outer] = BAND_RADII[sector.band];
      const mesh = new T.Mesh(new T.RingGeometry(inner * DISC_RADIUS, outer * DISC_RADIUS, 24, 1, from * Math.PI / 180, (to - from) * Math.PI / 180), creep);
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.y = -.004;
      this.map.add(mesh);
    }
    // Planets as glowing points: colour and size by state.
    const positions: number[] = [], colors: number[] = [], sizes: number[] = [];
    for (const planet of GALAXY.planets) {
      const point = discPoint(planet), state = mapState(planet);
      positions.push(point.x, .01, point.z);
      push(colors, STATE_COLORS[state]);
      sizes.push(state === 'capital' ? 3.2 : state === 'contested' ? 2.4 : state === 'hinterland' ? 1 : 1.35);
    }
    const planetGeometry = new T.BufferGeometry();
    planetGeometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
    planetGeometry.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
    planetGeometry.setAttribute('size', new T.Float32BufferAttribute(sizes, 1));
    const points = new T.ShaderMaterial({
      uniforms: { ...fadeUniforms(), pixelRatio: { value: 1 }, zoom: { value: 1 } },
      vertexShader: FADE_VERTEX + /* glsl */ `
        attribute vec3 color; attribute float size; uniform float pixelRatio, zoom; varying vec3 vColor;
        void main() {
          vec4 world = modelMatrix * vec4(position, 1.);
          vFade = discFade(world.xyz); vColor = color;
          vec4 view = viewMatrix * world;
          gl_PointSize = view.z < -.3 ? min(size * (.75 + .25 * zoom) * pixelRatio * 20. / -view.z, 26. * pixelRatio) : 0.;
          gl_Position = projectionMatrix * view;
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 tint; varying vec3 vColor; varying float vFade;
        void main() {
          float d = length(gl_PointCoord - .5);
          float core = smoothstep(.22, .12, d), halo = smoothstep(.5, .1, d) * .55;
          gl_FragColor = vec4(vColor * tint * (core * 1.6 + halo) * vFade, 1.);
        }`,
      transparent: true, blending: T.AdditiveBlending, depthWrite: false,
    });
    this.discMaterials.push(points);
    const planets = new T.Points(planetGeometry, points);
    planets.frustumCulled = false;
    this.map.add(planets);
    // Marker of the chosen planet and the uplink beam to the globe.
    this.marker = new T.Group();
    const markerMaterial = additive(0xffc046, .9, T.DoubleSide);
    for (const [inner, outer] of [[.07, .085], [.12, .128]]) {
      const ring = new T.Mesh(new T.RingGeometry(inner, outer, 40), markerMaterial);
      ring.rotation.x = -Math.PI / 2;
      this.marker.add(ring);
    }
    this.marker.visible = false;
    this.map.add(this.marker);
    this.uplink = new T.Mesh(new T.CylinderGeometry(.012, .05, GLOBE_Y - DISC_Y - .55, 12, 1, true), additive(0xffc046, .35, T.DoubleSide));
    this.uplink.position.y = (GLOBE_Y - .55 + DISC_Y) / 2;
    this.spin.add(this.map);
    this.galaxy.add(this.spin);
    const base = new T.Mesh(new T.CircleGeometry(DISC_RADIUS * 1.1, 64), additive(TEAL, .16));
    (base.material as T.MeshBasicMaterial).map = glow([[0, 'rgba(255,255,255,.4)'], [.7, 'rgba(255,255,255,.12)'], [1, 'rgba(0,0,0,0)']]).map;
    this.tinted.push(base.material as T.MeshBasicMaterial);
    base.rotation.x = -Math.PI / 2;
    base.position.y = -.01;
    this.galaxy.add(base);
    this.galaxy.position.y = DISC_Y;
    this.galaxy.rotation.x = DISC_TILT;

    const pool = new T.Mesh(new T.CircleGeometry(3.6, 48), additive(TEAL, .5));
    (pool.material as T.MeshBasicMaterial).map = glow([[0, 'rgba(255,255,255,.5)'], [.5, 'rgba(255,255,255,.12)'], [1, 'rgba(0,0,0,0)']]).map;
    this.tinted.push(pool.material as T.MeshBasicMaterial);
    pool.rotation.x = -Math.PI / 2;
    pool.position.y = .02;
    this.light.position.y = height;
    this.root.add(this.globe, this.halo, cone, this.extras, pool, this.light, this.galaxy, this.uplink);
  }

  private writePanels(): void {
    const texts = panelLines(GALAXY_PLANETS.get(this.planetId ?? ''));
    this.panels.children.forEach((child, i) => {
      const material = (child as T.Mesh).material as T.MeshBasicMaterial;
      material.map?.dispose();
      material.map = panelTexture(...texts[i]);
      material.needsUpdate = true;
    });
  }

  /**
   * `alert` turns the projection orange while the drop alarm runs; `low` drops the optional layers. `planetId`: planet of
   * the chosen mission; the disc zooms onto it and the globe appears in its biome colours.
   */
  update(now: number, alert: number, low: boolean, pixelRatio: number, planetId?: string): void {
    const seconds = now / 1000;
    const dt = Math.min(.1, Math.max(0, (now - (this.last || now)) / 1000));
    this.last = now;
    const planet = GALAXY_PLANETS.get(planetId ?? '');
    if ((planet?.id) !== this.planetId) {
      this.planetId = planet?.id;
      this.writePanels();
      this.biomeColor.set(planet?.biome ? BIOME_STYLES[planet.biome]?.color ?? TEAL : TEAL);
      if (planet) {
        this.focus.copy(discPoint(planet));
        this.marker.position.copy(this.focus).setY(.012);
      }
    }
    this.extras.visible = !low;
    this.color.copy(TEAL).lerp(ALERT, alert);
    this.globeColor.copy(this.biomeColor).lerp(ALERT, alert);
    for (const uniform of [this.beam.uniforms.tint, this.motes.uniforms.tint]) uniform.value.copy(this.color);
    this.shader.uniforms.tint.value.copy(this.globeColor);
    for (const material of this.tinted) material.color.copy(this.color);
    this.light.color.copy(this.color);
    this.shader.uniforms.time.value = this.beam.uniforms.time.value = this.motes.uniforms.time.value = seconds;
    this.motes.uniforms.pixelRatio.value = pixelRatio;

    // Zoom onto the chosen planet; the globe rises above the disc once the zoom is under way.
    const follow = Math.min(1, dt * 2.2);
    this.zoom += ((planet ? ZOOM : 1) - this.zoom) * follow;
    this.show += ((planet ? 1 : 0) - this.show) * follow;
    // Disc point p ends up at p * zoom + offset; at full zoom the chosen planet sits on the projector axis.
    const shift = -this.zoom * (this.zoom - 1) / (ZOOM - 1);
    this.map.scale.setScalar(this.zoom);
    this.map.position.set(this.focus.x * shift, 0, this.focus.z * shift);
    this.spin.rotation.y = seconds * .035;
    this.marker.visible = !!planet;
    this.marker.scale.setScalar((.85 + .3 * (.5 + .5 * Math.sin(seconds * 3.4))) / this.zoom);
    this.uplink.visible = this.show > .05;
    this.uplink.scale.set(1, Math.max(.01, this.show), 1);
    (this.uplink.material as T.MeshBasicMaterial).opacity = .3 * this.show * (.75 + .25 * Math.sin(seconds * 5));
    this.galaxy.getWorldPosition(this.centre);
    for (const material of this.discMaterials) {
      material.uniforms.center.value.copy(this.centre);
      material.uniforms.tint.value.copy(WHITE).lerp(ALERT, alert * .8);
      if (material.uniforms.time) material.uniforms.time.value = seconds;
      if (material.uniforms.pixelRatio) material.uniforms.pixelRatio.value = pixelRatio;
      if (material.uniforms.zoom) material.uniforms.zoom.value = this.zoom;
    }

    this.globe.visible = this.halo.visible = this.show > .02;
    this.globe.scale.setScalar(.62 * this.show);
    this.globe.rotation.y = seconds * .2;
    this.globe.position.y = GLOBE_Y + Math.sin(seconds * 1.3) * .04;
    this.halo.position.y = this.globe.position.y;
    this.halo.scale.setScalar(4.4 * .62 * this.show);
    for (const lane of this.orbits) if (lane.parent === this.extras) {
      lane.scale.setScalar(.66 * Math.max(.001, this.show));
      lane.position.y = this.globe.position.y;
    }
    const pulse = .5 + .5 * Math.sin(seconds * 4.2);
    this.zone.scale.setScalar(.8 + pulse * .6);
    this.halo.material.opacity = (.32 + .08 * Math.sin(seconds * 2.1) + alert * .15 * pulse) * this.show;
    this.light.intensity = 14 + 3 * Math.sin(seconds * 2.1) + Math.sin(seconds * 31) * .6 + alert * 8 * pulse;
    for (const lane of this.orbits) lane.rotation.y = seconds * lane.userData.speed;
    this.panels.rotation.y = -seconds * .09;
  }
}
