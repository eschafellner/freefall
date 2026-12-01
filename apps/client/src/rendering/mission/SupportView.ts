import * as T from 'three';
import { MULE, NET, REINFORCEMENT, SUPPORT, TACTICAL, groundHeight, muleHalf } from '@freefall/shared';
import type { MuleAxis, MuleSnapshot, StrikeEffect, SupportCallSnapshot } from '@freefall/shared';
import { TACTICAL_RENDER_ORDER } from './TacticalView.ts';
import type { SupportSnapshot, WorldDefinition } from '@freefall/shared';

/**
 * Taktikausrüstung über Funk und aus dem Orbit (8.4B): Warnkreis am Ziel; beim Orbitalschlag ein Leitstrahl vom Ziel in
 * den Himmel und das anfliegende Geschoss; beim MULE die Grundfläche, der stumpf fallende 40-Fuß-Container und der
 * gelandete Container, dessen Längswände als Rampen aufklappen; bei der Verstärkung Landekreis und Leitstrahl (die
 * Operator selbst zeichnet `Agents`). Die Einschläge zeichnet die Explosionsdarstellung der Granaten (`blast`-Ereignisse),
 * den Orbitalschlag zusätzlich `TacticalView`.
 */
/** Orbitalschlag: Höhe, aus der das Geschoss sichtbar anfliegt, und seine letzte Flugzeit. */
const STRIKE_HEIGHT = 320;
const STRIKE_SECONDS = .55;
const STRIKE = TACTICAL['orbital-strike'].effect as StrikeEffect;
const BEAM_HEIGHT = 320;
const BLUE = 0x4ab0ff;
const DUST_SECONDS = 1.6;

interface Call {
  readonly group: T.Group;
  readonly ring: T.Mesh<T.BufferGeometry, T.MeshBasicMaterial>;
  readonly inner?: T.Mesh<T.RingGeometry, T.MeshBasicMaterial>;
  readonly beam?: T.Mesh<T.CylinderGeometry, T.MeshBasicMaterial>;
  readonly shell?: T.Mesh<T.CylinderGeometry, T.MeshBasicMaterial>;
  readonly shadow?: T.Mesh<T.PlaneGeometry, T.MeshBasicMaterial>;
}

interface Container {
  readonly group: T.Group;
  readonly walls: readonly T.Object3D[];
  readonly lamps: readonly T.Mesh[];
  readonly dust: T.Mesh<T.RingGeometry, T.MeshBasicMaterial>;
  landed?: number;
  seen: boolean;
}

const glow = (color: number, opacity: number) => new T.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false,
  blending: T.AdditiveBlending, side: T.DoubleSide, toneMapped: false });

/** Wellblech mit Schablonenschrift „MULE“ für die Wände des Containers. */
function corrugated(label: boolean): T.Texture | undefined {
  if (typeof document === 'undefined') return undefined;
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const context = canvas.getContext('2d');
  if (!context) return undefined;
  context.fillStyle = '#4f5a44';
  context.fillRect(0, 0, 512, 128);
  for (let x = 0; x < 512; x += 8) {
    context.fillStyle = x % 16 ? '#3d4636' : '#5d6a50';
    context.fillRect(x, 0, 4, 128);
  }
  context.fillStyle = '#d18a1e';
  context.fillRect(0, 104, 512, 10);
  if (label) {
    context.fillStyle = '#e8d9a8';
    context.font = 'bold 54px monospace';
    context.textAlign = 'center';
    context.fillText('M U L E', 256, 74);
    context.font = 'bold 13px monospace';
    context.fillText('MODULAR UTILITY LOGISTICS EQUIPMENT · CAF', 256, 96);
  }
  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace;
  return texture;
}

export class SupportView {
  readonly root = new T.Group();
  /** Ein MULE schlägt auf (Kameraerschütterung in `ArenaView`). */
  onImpact?: (x: number, z: number) => void;
  private readonly world: WorldDefinition;
  private readonly calls = new Map<number, Call>();
  private readonly containers = new Map<number, Container>();
  private materials?: { side: T.MeshStandardMaterial; plain: T.MeshStandardMaterial; frame: T.MeshStandardMaterial;
    floor: T.MeshStandardMaterial; crate: T.MeshStandardMaterial; strap: T.MeshStandardMaterial; red: T.MeshBasicMaterial;
    green: T.MeshBasicMaterial; dust: T.MeshBasicMaterial };

  constructor(world: WorldDefinition) {
    this.world = world;
    this.root.name = 'Unterstützung';
  }

  private containerMaterials() {
    return this.materials ??= {
      side: new T.MeshStandardMaterial({ color: 0xffffff, map: corrugated(true) ?? null, roughness: .7, metalness: .45 }),
      plain: new T.MeshStandardMaterial({ color: 0xffffff, map: corrugated(false) ?? null, roughness: .7, metalness: .45 }),
      frame: new T.MeshStandardMaterial({ color: 0x2e342a, roughness: .6, metalness: .6 }),
      floor: new T.MeshStandardMaterial({ color: 0x6a6052, roughness: .9 }),
      crate: new T.MeshStandardMaterial({ color: 0x4c5a3a, roughness: .8 }),
      strap: new T.MeshStandardMaterial({ color: 0xc9a227, roughness: .6 }),
      red: new T.MeshBasicMaterial({ color: 0xff3a24, toneMapped: false }),
      green: new T.MeshBasicMaterial({ color: 0x5cff8a, toneMapped: false }),
      dust: new T.MeshBasicMaterial({ color: 0x8a7d68, transparent: true, opacity: .55, depthWrite: false, side: T.DoubleSide }),
    };
  }

  /** 40-Fuß-Container, Länge entlang lokal x, Ursprung am Boden in der Mitte. Längswände klappen um ihre Unterkante. */
  private container(axis: MuleAxis): Container {
    const m = this.containerMaterials();
    const { length: L, width: W, height: H } = MULE;
    const group = new T.Group();
    group.rotation.y = axis === 'x' ? 0 : Math.PI / 2;
    const box = (w: number, h: number, d: number, material: T.Material, x: number, y: number, z: number) => {
      const mesh = new T.Mesh(new T.BoxGeometry(w, h, d), material);
      mesh.position.set(x, y, z);
      mesh.castShadow = mesh.receiveShadow = true;
      group.add(mesh);
      return mesh;
    };
    box(L, .16, W, m.floor, 0, .08, 0);
    box(L, .08, W, m.plain, 0, H - .04, 0);
    for (const end of [-1, 1]) {
      box(.08, H - .24, W - .1, m.plain, end * (L / 2 - .04), H / 2, 0);
      for (const side of [-1, 1]) box(.16, H, .16, m.frame, end * (L / 2 - .08), H / 2, side * (W / 2 - .08));
    }
    for (const side of [-1, 1]) box(L, .16, .16, m.frame, 0, H - .08, side * (W / 2 - .08));
    // Ladung: Kisten mit Gurten in zwei Reihen.
    for (let k = 0; k < 7; k++) {
      const x = -L / 2 + 1 + k * 1.6;
      box(1.1, .7, .8, m.crate, x, .51, -.42);
      box(1.1, .7, .8, m.crate, x + .2, .51, .45);
      if (k % 2) box(.9, .55, .7, m.crate, x, 1.13, -.42);
      box(.06, .72, .82, m.strap, x, .52, -.42);
    }
    const walls: T.Object3D[] = [];
    for (const side of [-1, 1]) {
      const hinge = new T.Group();
      hinge.position.set(0, .16, side * (W / 2 - .02));
      const panel = new T.Mesh(new T.BoxGeometry(L - .34, H - .3, .06), m.side);
      panel.position.y = (H - .3) / 2;
      panel.castShadow = panel.receiveShadow = true;
      if (side < 0) panel.rotation.y = Math.PI;
      hinge.add(panel);
      hinge.userData.side = side;
      group.add(hinge);
      walls.push(hinge);
    }
    const lamps: T.Mesh[] = [];
    for (const end of [-1, 1]) {
      const lamp = new T.Mesh(new T.SphereGeometry(.07, 8, 6), m.red);
      lamp.position.set(end * (L / 2 + .02), H - .3, 0);
      group.add(lamp);
      lamps.push(lamp);
    }
    const dust = new T.Mesh(new T.RingGeometry(.5, 1, 40), m.dust.clone());
    dust.rotation.x = -Math.PI / 2;
    dust.visible = false;
    dust.renderOrder = TACTICAL_RENDER_ORDER;
    this.root.add(group, dust);
    return { group, walls, lamps, dust, seen: true };
  }

  private footprint(axis: MuleAxis): T.Mesh<T.BufferGeometry, T.MeshBasicMaterial> {
    const { halfX, halfZ } = muleHalf(axis, .1);
    const shape = new T.Shape();
    shape.moveTo(-halfX, -halfZ).lineTo(halfX, -halfZ).lineTo(halfX, halfZ).lineTo(-halfX, halfZ).lineTo(-halfX, -halfZ);
    const hole = new T.Path();
    hole.moveTo(-halfX + .3, -halfZ + .3).lineTo(-halfX + .3, halfZ - .3).lineTo(halfX - .3, halfZ - .3).lineTo(halfX - .3, -halfZ + .3)
      .lineTo(-halfX + .3, -halfZ + .3);
    shape.holes.push(hole);
    const mesh = new T.Mesh(new T.ShapeGeometry(shape), new T.MeshBasicMaterial({ color: BLUE, transparent: true, opacity: .7,
      depthWrite: false, side: T.DoubleSide }));
    mesh.rotation.x = -Math.PI / 2;
    return mesh;
  }

  private callView(call: SupportCallSnapshot): Call {
    const group = new T.Group();
    const barrage = call.kind === 'barrage', strike = call.kind === 'orbital-strike';
    const mule = call.kind === 'supply', reinforcement = call.kind === 'reinforcement';
    let ring: Call['ring'];
    if (mule) ring = this.footprint(call.axis ?? 'z');
    else {
      const radius = strike ? STRIKE.outerRadius : barrage ? SUPPORT.barrage.radius : REINFORCEMENT.spread + 1.2;
      ring = new T.Mesh(new T.RingGeometry(radius - (barrage || strike ? .35 : .2), radius, 64),
        new T.MeshBasicMaterial({ color: barrage || strike ? 0xff4a2a : BLUE, transparent: true, opacity: .7, depthWrite: false, side: T.DoubleSide }));
      ring.rotation.x = -Math.PI / 2;
    }
    ring.position.y = .06;
    group.add(ring);
    let inner: Call['inner'], beam: Call['beam'], shell: Call['shell'], shadow: Call['shadow'];
    if (strike) {
      inner = new T.Mesh(new T.RingGeometry(STRIKE.innerRadius - .2, STRIKE.innerRadius, 40), glow(0xff3020, .5));
      inner.rotation.x = -Math.PI / 2;
      inner.position.y = .07;
      shell = new T.Mesh(new T.CylinderGeometry(.45, .2, 28, 10, 1, true), glow(0xfff0d8, .95));
      shell.visible = false;
      shell.renderOrder = inner.renderOrder = TACTICAL_RENDER_ORDER;
      group.add(inner, shell);
    }
    // Die Verstärkung braucht keinen Leitstrahl: Die Fallenden selbst sind die Markierung, und ihre Kamera fiele durch ihn.
    if (strike || mule) {
      // Leitstrahl: vom Ziel senkrecht in den Himmel, sichtbar für den ganzen Trupp.
      beam = new T.Mesh(new T.CylinderGeometry(.16, .16, BEAM_HEIGHT, 8, 1, true), glow(strike ? 0xff3a24 : BLUE, .25));
      beam.position.y = BEAM_HEIGHT / 2;
      beam.renderOrder = TACTICAL_RENDER_ORDER;
      group.add(beam);
    }
    if (mule) {
      // Schatten des fallenden Containers: wird dunkler und schärfer, je näher er kommt.
      const { halfX, halfZ } = muleHalf(call.axis ?? 'z');
      shadow = new T.Mesh(new T.PlaneGeometry(halfX * 2, halfZ * 2), new T.MeshBasicMaterial({ color: 0x000000, transparent: true,
        opacity: 0, depthWrite: false }));
      shadow.rotation.x = -Math.PI / 2;
      shadow.position.y = .05;
      group.add(shadow);
    }
    const y = call.y ?? groundHeight(this.world, call.x, call.z);
    group.position.set(call.x, y, call.z);
    this.root.add(group);
    return { group, ring, inner, beam, shell, shadow };
  }

  update(support: SupportSnapshot | undefined, tick: number, now: number, reducedMotion: boolean): void {
    const seen = new Set<number>();
    for (const entry of this.containers.values()) entry.seen = false;
    const landedIds = new Set(support?.mules?.map(({ id }) => id));
    for (const call of support?.calls ?? []) {
      seen.add(call.id);
      let view = this.calls.get(call.id);
      if (!view) this.calls.set(call.id, view = this.callView(call));
      const until = (call.arrivesAt - tick) / NET.tickHz;
      const end = call.kind === 'barrage' ? SUPPORT.barrage.spanSeconds : 0;
      view.ring.visible = until > -end;
      view.ring.material.opacity = reducedMotion ? .6 : .45 + .3 * Math.abs(Math.sin(now / (until < 2 ? 90 : 220)));
      const delay = TACTICAL[call.kind].delaySeconds;
      const charge = 1 - Math.max(0, Math.min(1, until / delay));
      if (view.beam) {
        view.beam.visible = until > 0;
        view.beam.material.opacity = (.14 + .4 * charge) * (reducedMotion ? 1 : .75 + .25 * Math.sin(now / 60));
        view.beam.scale.set(1 + 1.5 * charge, 1, 1 + 1.5 * charge);
      }
      if (view.shell && view.inner) {
        view.inner.visible = until > 0;
        // Das Geschoss stürzt in der letzten halben Sekunde aus dem Orbit herab.
        const falling = until > 0 && until <= STRIKE_SECONDS;
        view.shell.visible = falling;
        if (falling) view.shell.position.y = 14 + (until / STRIKE_SECONDS) ** 1.15 * STRIKE_HEIGHT;
      }
      // Bis der gelandete MULE im Snapshot steht, bleibt der fallende sichtbar (die Anzeige läuft dem Snapshot etwas voraus).
      if (call.kind === 'supply' && !landedIds.has(call.id)) {
        // Der Container fällt stumpf, ohne Schirm, in den letzten Sekunden sichtbar.
        let entry = this.containers.get(call.id);
        if (!entry) this.containers.set(call.id, entry = this.container(call.axis ?? 'z'));
        entry.seen = true;
        const falling = until <= MULE.fallSeconds;
        entry.group.visible = falling;
        const ground = call.y ?? groundHeight(this.world, call.x, call.z);
        const wobble = reducedMotion ? 0 : .04 * Math.sin(now / 90);
        entry.group.position.set(call.x, ground + (Math.max(0, until) / MULE.fallSeconds) ** 2 * MULE.fallHeight, call.z);
        entry.group.rotation.set(wobble, call.axis === 'x' ? 0 : Math.PI / 2, wobble * .6);
        for (const wall of entry.walls) wall.rotation.x = 0;
        if (view.shadow) view.shadow.material.opacity = falling ? .55 * (1 - Math.max(0, until) / MULE.fallSeconds) : .08 * charge;
      } else if (view.shadow) view.shadow.visible = false;
    }
    for (const [id, view] of this.calls) if (!seen.has(id)) { view.group.removeFromParent(); this.calls.delete(id); }
    for (const mule of support?.mules ?? []) this.landed(mule, tick, reducedMotion);
    for (const [id, entry] of this.containers) {
      if (entry.seen) continue;
      entry.group.removeFromParent();
      entry.dust.removeFromParent();
      this.containers.delete(id);
    }
  }

  /** Gelandeter MULE: steht, klappt die Längswände nach außen, Lampen von Rot auf Grün; Staubring beim Aufschlag. */
  private landed(mule: MuleSnapshot, tick: number, reducedMotion: boolean): void {
    let entry = this.containers.get(mule.id);
    if (!entry) this.containers.set(mule.id, entry = this.container(mule.axis));
    entry.seen = true;
    if (entry.landed === undefined) {
      entry.landed = mule.landedAt;
      // Nur ein frischer Aufschlag erschüttert (nicht ein Container, der beim Beitritt schon liegt).
      if (tick - mule.landedAt < NET.tickHz) this.onImpact?.(mule.x, mule.z);
    }
    entry.group.visible = true;
    entry.group.position.set(mule.x, mule.y, mule.z);
    entry.group.rotation.set(0, mule.axis === 'x' ? 0 : Math.PI / 2, 0);
    const span = Math.max(1, mule.opensAt - mule.landedAt);
    // Kurz Ruhe nach dem Aufschlag, dann klappen die Wände schwer auf (leichtes Nachfedern am Ende).
    const t = Math.max(0, Math.min(1, (tick - mule.landedAt - span * .35) / (span * .65)));
    const open = t * t * (3 - 2 * t);
    for (const wall of entry.walls) wall.rotation.x = (wall.userData.side as number) * (Math.PI / 2) * open;
    const ready = tick >= mule.opensAt && mule.used < MULE.maxUses;
    const material = this.containerMaterials();
    for (const lamp of entry.lamps) lamp.material = ready ? material.green : material.red;
    const seconds = (tick - mule.landedAt) / NET.tickHz;
    const dust = Math.max(0, Math.min(1, seconds / DUST_SECONDS));
    entry.dust.visible = !reducedMotion && dust < 1;
    if (entry.dust.visible) {
      entry.dust.position.set(mule.x, mule.y + .08, mule.z);
      entry.dust.scale.setScalar(MULE.length * .5 + 9 * Math.sqrt(dust));
      entry.dust.material.opacity = .55 * (1 - dust);
    }
  }
}
