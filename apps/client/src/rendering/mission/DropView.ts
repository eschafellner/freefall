import * as T from 'three';
import { NET, REINFORCEMENT, groundHeight } from '@freefall/shared';
import type { PlayersSnapshot, WorldDefinition } from '@freefall/shared';
import { TACTICAL_RENDER_ORDER } from './TacticalView.ts';

/**
 * Verstärkung (Taktikausrüstung): das Bremsjetpack am Rücken eines fallenden Operators und das abgeworfene Jetpack am
 * Boden. Nach der Landung kippt es vom Rücken, bleibt `REINFORCEMENT.jetpackSeconds` liegen und verschwindet. Dazu ein
 * Staubring an der Landestelle. Einfache Grundformen; ein eigenes Modell folgt.
 */
const FALL_OFF_SECONDS = .55;
const DUST_SECONDS = 1.1;

let shared: { hull: T.MeshStandardMaterial; trim: T.MeshStandardMaterial; nozzle: T.MeshStandardMaterial; flame: T.MeshBasicMaterial;
  core: T.MeshBasicMaterial; dust: T.MeshBasicMaterial } | undefined;

function materials() {
  return shared ??= {
    hull: new T.MeshStandardMaterial({ color: 0x3e4640, roughness: .55, metalness: .55 }),
    trim: new T.MeshStandardMaterial({ color: 0xc9a227, roughness: .5, metalness: .3 }),
    nozzle: new T.MeshStandardMaterial({ color: 0x24262a, roughness: .35, metalness: .85 }),
    flame: new T.MeshBasicMaterial({ color: 0xffa040, transparent: true, opacity: .85, depthWrite: false, blending: T.AdditiveBlending, toneMapped: false }),
    core: new T.MeshBasicMaterial({ color: 0xbfe6ff, transparent: true, opacity: .95, depthWrite: false, blending: T.AdditiveBlending, toneMapped: false }),
    dust: new T.MeshBasicMaterial({ color: 0x8a7d68, transparent: true, opacity: .5, depthWrite: false, side: T.DoubleSide }),
  };
}

/**
 * Bremsjetpack: zwei Tanks, Tragegestell, zwei Düsen nach unten. Ursprung an der Rückenplatte, +z zeigt vom Rücken weg.
 * `flame` (Kind) zeigt den Schub.
 */
export function createJetpack(): T.Group {
  const m = materials();
  const pack = new T.Group();
  pack.name = 'Bremsjetpack';
  const frame = new T.Mesh(new T.BoxGeometry(.42, .55, .08), m.hull);
  frame.position.z = .04;
  pack.add(frame);
  for (const side of [-1, 1]) {
    const tank = new T.Mesh(new T.CylinderGeometry(.09, .09, .5, 10), m.hull);
    tank.position.set(side * .12, 0, .17);
    const cap = new T.Mesh(new T.SphereGeometry(.09, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2), m.trim);
    cap.position.set(side * .12, .25, .17);
    const nozzle = new T.Mesh(new T.CylinderGeometry(.05, .085, .14, 10, 1, true), m.nozzle);
    nozzle.position.set(side * .12, -.32, .17);
    pack.add(tank, cap, nozzle);
  }
  const band = new T.Mesh(new T.BoxGeometry(.44, .05, .1), m.trim);
  band.position.set(0, .12, .06);
  pack.add(band);
  const flame = new T.Group();
  flame.name = 'flame';
  for (const side of [-1, 1]) {
    const outer = new T.Mesh(new T.ConeGeometry(.11, 1.1, 10, 1, true), m.flame);
    outer.rotation.x = Math.PI;
    outer.position.set(side * .12, -.95, .17);
    const inner = new T.Mesh(new T.ConeGeometry(.05, .55, 8, 1, true), m.core);
    inner.rotation.x = Math.PI;
    inner.position.set(side * .12, -.68, .17);
    outer.renderOrder = inner.renderOrder = TACTICAL_RENDER_ORDER;
    flame.add(outer, inner);
  }
  flame.visible = false;
  pack.add(flame);
  pack.traverse((child) => { if (child instanceof T.Mesh && child.material !== m.flame && child.material !== m.core) child.castShadow = true; });
  return pack;
}

interface Dropped {
  readonly pack: T.Group;
  readonly dust: T.Mesh<T.RingGeometry, T.MeshBasicMaterial>;
  readonly land: number;
  readonly seed: number;
  seen: boolean;
}

export class DropView {
  readonly root = new T.Group();
  private readonly dropped = new Map<string, Dropped>();
  private world?: WorldDefinition;

  constructor() { this.root.name = 'Verstärkung'; }

  setWorld(world: WorldDefinition | undefined): void { this.world = world; }

  update(players: PlayersSnapshot | undefined, tick: number, reducedMotion: boolean): void {
    for (const entry of this.dropped.values()) entry.seen = false;
    for (const player of players?.players ?? []) {
      const drop = player.drop;
      if (!drop?.at) continue;
      const key = player.id + ':' + drop.land;
      let entry = this.dropped.get(key);
      if (!entry) {
        const pack = createJetpack();
        const dust = new T.Mesh(new T.RingGeometry(.4, 1, 32), materials().dust.clone());
        dust.rotation.x = -Math.PI / 2;
        dust.renderOrder = TACTICAL_RENDER_ORDER;
        this.root.add(pack, dust);
        entry = { pack, dust, land: drop.land, seed: (drop.land * 37 + player.slot * 11) % 628 / 100, seen: true };
        this.dropped.set(key, entry);
      }
      entry.seen = true;
      const ground = groundHeight(this.world, drop.at.x, drop.at.z);
      const seconds = (tick - drop.land) / NET.tickHz;
      // Vom Rücken (1,2 m) auf den Boden kippen, dann liegen bleiben.
      const fall = Math.max(0, Math.min(1, seconds / FALL_OFF_SECONDS));
      const side = Math.cos(entry.seed), back = Math.sin(entry.seed);
      entry.pack.position.set(drop.at.x + side * .5 * fall, ground + .1 + 1.1 * (1 - fall * fall), drop.at.z + back * .5 * fall);
      entry.pack.rotation.set(-Math.PI / 2 * fall, entry.seed, .3 * fall);
      const flame = entry.pack.getObjectByName('flame');
      if (flame) flame.visible = false;
      entry.pack.visible = seconds >= 0 && seconds < REINFORCEMENT.jetpackSeconds;
      const dust = Math.max(0, Math.min(1, seconds / DUST_SECONDS));
      entry.dust.visible = !reducedMotion && seconds >= 0 && dust < 1;
      entry.dust.position.set(drop.at.x, ground + .05, drop.at.z);
      entry.dust.scale.setScalar(1 + 3.5 * Math.sqrt(dust));
      entry.dust.material.opacity = .5 * (1 - dust);
    }
    for (const [key, entry] of this.dropped) {
      if (entry.seen) continue;
      entry.pack.removeFromParent();
      entry.dust.removeFromParent();
      entry.dust.material.dispose();
      this.dropped.delete(key);
    }
  }

  clear(): void {
    for (const entry of this.dropped.values()) { entry.pack.removeFromParent(); entry.dust.removeFromParent(); entry.dust.material.dispose(); }
    this.dropped.clear();
  }
}
