import * as T from 'three';
import { DESIGNATOR, NET, groundHeight } from '@freefall/shared';
import type { DartFiredEvent, DartState, ExplosionEvent, WorldDefinition } from '@freefall/shared';

/**
 * Taktikausrüstung in der Welt (docs/TAKTIKAUSRUESTUNG.md): Pfeile der OBD-7 im Flug, die blinkende Leuchtmarke am Ziel
 * und der Einschlag eines Orbitalschlags (Lichtsäule, Feuerkuppel, Rauchpilz und Druckring über die Granatenexplosion).
 * Ohne dynamische Lichter: Leuchtmarken und Einschlag sind selbstleuchtend und additiv, damit kein Shader neu kompiliert.
 */
const MAX_DARTS = 12;
/**
 * Nach dem Planetenhimmel (`renderOrder` 100/101) zeichnen: Der Wolkenhimmel ist transparent und würde Rauch, Lichtsäule und
 * Leuchtmarken vor dem Himmel sonst übermalen (sie schreiben keine Tiefe).
 */
export const TACTICAL_RENDER_ORDER = 110;
const IMPACT_SECONDS = 6;
const BEACON_RED = new T.Color(1, .16, .08);
const BEACON_OFF = new T.Color(.25, .25, .25);

function glowTexture(): T.Texture {
  const size = 64;
  const canvas = typeof document !== 'undefined' ? document.createElement('canvas') : undefined;
  if (!canvas) return new T.Texture();
  canvas.width = canvas.height = size;
  const context = canvas.getContext('2d');
  if (context) {
    const gradient = context.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    gradient.addColorStop(0, 'rgba(255,255,255,1)');
    gradient.addColorStop(.25, 'rgba(255,255,255,.55)');
    gradient.addColorStop(1, 'rgba(255,255,255,0)');
    context.fillStyle = gradient;
    context.fillRect(0, 0, size, size);
  }
  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace;
  return texture;
}

interface DartView {
  readonly group: T.Group;
  readonly body: T.Group;
  readonly halo: T.Sprite;
  readonly core: T.Mesh<T.SphereGeometry, T.MeshBasicMaterial>;
  readonly target: T.Vector3;
  seen: boolean;
  placed: boolean;
}

interface Impact {
  readonly group: T.Group;
  readonly started: number;
  readonly seed: number;
  readonly column: T.Sprite;
  readonly flash: T.Sprite;
  readonly ring: T.Mesh<T.RingGeometry, T.MeshBasicMaterial>;
  readonly fire: T.Sprite[];
  readonly smoke: T.Sprite[];
}

const FIRE_PUFFS = 9;
const SMOKE_PUFFS = 16;
const noise = (seed: number, i: number) => {
  const x = Math.sin(seed * 12.9898 + i * 78.233) * 43758.5453;
  return x - Math.floor(x);
};

export class TacticalView {
  readonly root = new T.Group();
  private world?: WorldDefinition;
  private readonly darts = new Map<number, DartView>();
  private readonly impacts: Impact[] = [];
  private readonly glow = glowTexture();
  private readonly shaft = new T.CylinderGeometry(.012, .016, .3, 6).rotateX(Math.PI / 2);
  private readonly fin = new T.BoxGeometry(.07, .004, .05);
  private readonly tip = new T.SphereGeometry(.03, 8, 6);
  private readonly dark = new T.MeshStandardMaterial({ color: 0x2b2f2a, roughness: .5, metalness: .6 });
  private readonly hot = new T.MeshBasicMaterial({ color: 0xff7a2a });
  private readonly ringGeometry = new T.RingGeometry(.86, 1, 64).rotateX(-Math.PI / 2);
  private readonly direction = new T.Vector3();
  private readonly forward = new T.Vector3(0, 0, 1);
  private readonly fired = new Map<number, number>();

  constructor() {
    this.root.name = 'Taktikausrüstung';
  }

  setWorld(world: WorldDefinition | undefined): void { this.world = world; }

  private create(): DartView {
    const group = new T.Group();
    const body = new T.Group();
    body.add(new T.Mesh(this.shaft, this.dark));
    for (let i = 0; i < 3; i++) {
      const fin = new T.Mesh(this.fin, this.dark);
      fin.position.z = -.12;
      fin.rotation.z = i * Math.PI * 2 / 3;
      fin.position.x = Math.cos(fin.rotation.z + Math.PI / 2) * .02;
      fin.position.y = Math.sin(fin.rotation.z + Math.PI / 2) * .02;
      body.add(fin);
    }
    const tip = new T.Mesh(this.tip, this.hot);
    tip.position.z = .16;
    body.add(tip);
    const core = new T.Mesh(new T.SphereGeometry(.06, 10, 8), new T.MeshBasicMaterial({ color: BEACON_RED, toneMapped: false }));
    core.position.z = -.05;
    body.add(core);
    const halo = new T.Sprite(new T.SpriteMaterial({ map: this.glow, color: BEACON_RED, transparent: true, depthWrite: false,
      blending: T.AdditiveBlending, toneMapped: false }));
    halo.scale.setScalar(.9);
    halo.renderOrder = TACTICAL_RENDER_ORDER;
    group.add(body, halo);
    this.root.add(group);
    return { group, body, halo, core, target: new T.Vector3(), seen: true, placed: false };
  }

  /** Abschuss: Mündungshauch an der Pistole, bevor der erste Snapshot den Pfeil bringt. */
  dartFired(event: DartFiredEvent, now: number): void { this.fired.set(event.id, now); }

  /** Pfeile aus dem Player-Snapshot. `tick`: fortlaufender Server-Tick des Frames. */
  update(darts: readonly DartState[] | undefined, tick: number, now: number, dt: number, reducedMotion: boolean): void {
    for (const view of this.darts.values()) view.seen = false;
    for (const dart of darts ?? []) {
      let view = this.darts.get(dart.id);
      if (!view) {
        if (this.darts.size >= MAX_DARTS) continue;
        view = this.create();
        this.darts.set(dart.id, view);
      }
      view.seen = true;
      const launch = dart.launch;
      if (launch && dart.stuckAt === undefined) {
        // Im Flug: die Bahn aus dem Abschuss, genau wie der Server sie rechnet (Schwerkraft, kein Luftwiderstand).
        const t = Math.max(0, Math.min(DESIGNATOR.maxFlightSeconds, (tick - launch.tick) / NET.tickHz));
        const vy = launch.vy - DESIGNATOR.gravity * t;
        view.target.set(launch.x + launch.vx * t, launch.y + launch.vy * t - .5 * DESIGNATOR.gravity * t * t, launch.z + launch.vz * t);
        view.group.position.copy(view.target);
        this.direction.set(launch.vx, vy, launch.vz).normalize();
        view.body.quaternion.setFromUnitVectors(this.forward, this.direction);
      } else {
        view.target.set(dart.x, dart.y, dart.z);
        if (!view.placed) view.group.position.copy(view.target);
        else view.group.position.lerp(view.target, 1 - Math.exp(-dt * 14));
      }
      view.placed = true;
      // Leuchtmarke: schnelles Blinken am Ziel, im Flug ein ruhiger Glutpunkt; ohne gültiges Ziel erloschen.
      const stuck = dart.stuckAt !== undefined;
      const blink = stuck && !dart.void ? (reducedMotion ? .8 : .35 + .65 * (Math.sin(now / 95) > -.2 ? 1 : 0)) : stuck ? 0 : .5;
      view.core.material.color.copy(dart.void ? BEACON_OFF : BEACON_RED);
      view.halo.material.opacity = blink;
      view.halo.scale.setScalar(stuck ? 1.4 + .5 * blink : .7);
    }
    for (const [id, view] of this.darts) {
      if (view.seen) continue;
      view.group.removeFromParent();
      view.core.geometry.dispose();
      view.core.material.dispose();
      view.halo.material.dispose();
      this.darts.delete(id);
    }
    for (const [id, at] of this.fired) if (now - at > 2000) this.fired.delete(id);
    this.updateImpacts(now);
  }

  /** Einschlag eines Orbitalschlags: zusätzlich zur Granatenexplosion. */
  orbitalImpact(event: ExplosionEvent, now: number): void {
    if (this.impacts.length >= 3) this.removeImpact(0);
    const group = new T.Group();
    const ground = groundHeight(this.world, event.x, event.z);
    group.position.set(event.x, Math.max(event.y, ground), event.z);
    const sprite = (color: number, additive: boolean) => new T.Sprite(new T.SpriteMaterial({ map: this.glow, color, transparent: true,
      depthWrite: false, blending: additive ? T.AdditiveBlending : T.NormalBlending, toneMapped: !additive }));
    const column = sprite(0xfff1d0, true);
    const flash = sprite(0xfff4e0, true);
    const ring = new T.Mesh(this.ringGeometry, new T.MeshBasicMaterial({ color: 0xffc89a, transparent: true, depthWrite: false,
      blending: T.AdditiveBlending, side: T.DoubleSide, toneMapped: false }));
    ring.position.y = .15;
    const fire = Array.from({ length: FIRE_PUFFS }, () => sprite(0xff8a30, true));
    const smoke = Array.from({ length: SMOKE_PUFFS }, () => sprite(0x24201c, false));
    // Rauch zuerst, Glut darüber; alles nach dem Himmel.
    smoke.forEach((puff, k) => { puff.renderOrder = TACTICAL_RENDER_ORDER + k % 2; });
    for (const glow of [column, flash, ...fire]) glow.renderOrder = TACTICAL_RENDER_ORDER + 3;
    ring.renderOrder = TACTICAL_RENDER_ORDER;
    group.add(column, flash, ring, ...fire, ...smoke);
    this.root.add(group);
    this.impacts.push({ group, started: now, seed: event.id, column, flash, ring, fire, smoke });
  }

  private removeImpact(index: number): void {
    const [impact] = this.impacts.splice(index, 1);
    impact.group.removeFromParent();
    for (const sprite of [impact.column, impact.flash, ...impact.fire, ...impact.smoke]) sprite.material.dispose();
    impact.ring.material.dispose();
  }

  private updateImpacts(now: number): void {
    const ease = (x: number) => 1 - (1 - Math.min(1, Math.max(0, x))) ** 3;
    for (let i = this.impacts.length - 1; i >= 0; i--) {
      const impact = this.impacts[i];
      const age = (now - impact.started) / 1000;
      if (age >= IMPACT_SECONDS) { this.removeImpact(i); continue; }
      // Lichtsäule aus dem Himmel: in der ersten halben Sekunde gleißend, dann weg.
      const column = Math.max(0, 1 - age / .5);
      impact.column.visible = column > 0;
      impact.column.scale.set(3 + 5 * ease(age / .12), 220, 1);
      impact.column.position.y = 110;
      impact.column.material.opacity = column ** 1.4;
      // Blitz und Druckring über den äußeren Radius hinaus.
      impact.flash.material.opacity = Math.max(0, 1 - age / .3) ** 2;
      impact.flash.scale.setScalar(26 + 34 * ease(age / .2));
      impact.flash.position.y = 2.5;
      impact.ring.scale.setScalar(2 + 22 * ease(age / .7));
      impact.ring.material.opacity = Math.max(0, 1 - age / .9) * .75;
      // Feuerkuppel: Glutballen quellen auf etwa 7 m auf, steigen und kühlen ab.
      impact.fire.forEach((puff, k) => {
        const angle = k / FIRE_PUFFS * Math.PI * 2 + impact.seed;
        const life = Math.min(1, age / (1 + .5 * noise(impact.seed, k)));
        const spread = (k ? 2.2 + 2.2 * noise(impact.seed, k + 10) : 0) * ease(age / .3);
        puff.visible = life < 1;
        puff.position.set(Math.cos(angle) * spread, 1.5 + 3.5 * ease(age / .5) + 5 * life * life, Math.sin(angle) * spread);
        puff.scale.setScalar((5 + 5 * noise(impact.seed, k + 20)) * (.4 + .9 * ease(age / .25)));
        puff.material.opacity = Math.min(1, (1 - life) ** 1.1 * 1.4);
        // Überhellt (ohne Tonemapping), damit die Glut auch vor hellem Tageshimmel trägt.
        puff.material.color.setRGB(2.2, .55 + .9 * (1 - life), .12 + .25 * (1 - life));
      });
      // Rauchpilz: ein Stiel aus Rauchballen und eine breite Kappe, die aufsteigen, wachsen und verblassen.
      const rise = ease(age / 3.4);
      const fade = Math.min(1, age / .5) * Math.max(0, 1 - Math.max(0, age - 1.5) / (IMPACT_SECONDS - 1.5));
      impact.smoke.forEach((puff, k) => {
        const cap = k >= 8;
        const angle = k * 2.39996 + impact.seed;
        const r = cap ? (3 + 4 * noise(impact.seed, k)) * (.4 + .6 * rise) : .6 + noise(impact.seed, k) * 1.2;
        const height = cap ? 6 + 16 * rise + noise(impact.seed, k + 30) * 3 : (k / 8) * (4 + 15 * rise);
        puff.position.set(Math.cos(angle) * r, height, Math.sin(angle) * r);
        puff.scale.setScalar((cap ? 8 + 7 * rise : 5 + 4 * rise) * (.8 + .4 * noise(impact.seed, k + 40)));
        puff.material.opacity = fade * (cap ? .85 : .78);
        puff.material.rotation = angle + age * (k % 2 ? .12 : -.12);
      });
    }
  }

  clear(): void {
    for (const id of [...this.darts.keys()]) {
      const view = this.darts.get(id)!;
      view.group.removeFromParent();
      this.darts.delete(id);
    }
    while (this.impacts.length) this.removeImpact(0);
    this.fired.clear();
  }
}
