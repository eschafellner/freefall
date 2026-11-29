import * as T from 'three';
import { CARRY_ITEMS, CARRY_KINDS, groundHeight } from '@freefall/shared';
import type { CarryItemSnapshot, CarryKind, PlayerState, WorldDefinition } from '@freefall/shared';

/**
 * Tragegegenstände gestufter Ziele (8.4A). Am Boden stehen sie mit einer Lichtsäule in ihrer Farbe, damit der Trupp sie
 * findet. Getragen sitzen sie am Rücken des Operators über dem Rucksack. Alle Modelle sind Grundkörper.
 */
const cube = new T.BoxGeometry(1, 1, 1);
const cylinder = new T.CylinderGeometry(.5, .5, 1, 14);

/** Lage am Rücken im lokalen Raum des Operator-Modells (-Z ist vorn). */
const BACK = new T.Vector3(0, 1.28, .46);

function part(parent: T.Object3D, geometry: T.BufferGeometry, material: T.Material, x: number, y: number, z: number,
  w: number, h: number, d: number): T.Mesh {
  const mesh = new T.Mesh(geometry, material);
  mesh.position.set(x, y, z);
  mesh.scale.set(w, h, d);
  mesh.castShadow = mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

function template(kind: CarryKind, casing: T.Material, frame: T.Material): T.Group {
  const color = CARRY_ITEMS[kind].color;
  const glow = new T.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 1.8, roughness: .35 });
  const item = new T.Group();
  const body = new T.Group();
  body.name = 'body';
  item.add(body);
  if (kind === 'fuel-cell') {
    part(body, cylinder, casing, 0, .32, 0, .28, .5, .28);
    part(body, cylinder, glow, 0, .32, 0, .3, .1, .3);
    part(body, cylinder, frame, 0, .62, 0, .16, .1, .16);
  } else if (kind === 'charge') {
    part(body, cube, casing, 0, .16, 0, .46, .26, .3);
    part(body, cube, glow, 0, .3, -.08, .12, .04, .06);
    part(body, cube, frame, 0, .16, .16, .5, .05, .03);
  } else if (kind === 'code-card') {
    // Codekarte in einer kleinen Schutzhülle; flach am Boden, ohne Lichtsäule (sie wird gesucht).
    part(body, cube, frame, 0, .03, 0, .22, .03, .14);
    part(body, cube, glow, 0, .05, 0, .16, .012, .1);
  } else if (kind === 'data-core') {
    part(body, cube, frame, 0, .2, 0, .32, .34, .32);
    part(body, cube, glow, 0, .2, 0, .2, .4, .2);
  } else {
    part(body, cube, glow, 0, .18, 0, .4, .3, .26);
    part(body, cube, frame, 0, .35, 0, .3, .05, .08);
  }
  // Lichtsäule nur am Boden.
  const beam = new T.Mesh(cylinder, new T.MeshBasicMaterial({ color, transparent: true, opacity: .22, depthWrite: false }));
  beam.name = 'beam';
  beam.position.y = 3.2;
  beam.scale.set(.18, 6, .18);
  item.add(beam);
  return item;
}

export class CarryItemsView {
  readonly root = new T.Group();
  private readonly world: WorldDefinition;
  private readonly templates = new Map<CarryKind, T.Group>();
  private readonly items = new Map<string, T.Group>();
  private readonly anchor = new T.Vector3();

  constructor(world: WorldDefinition) {
    this.world = world;
    this.root.name = 'Tragegegenstände';
    const casing = new T.MeshStandardMaterial({ color: 0x3e4740, roughness: .6, metalness: .55 });
    const frame = new T.MeshStandardMaterial({ color: 0x9aa39a, roughness: .45, metalness: .7 });
    const library = new T.Group();
    library.visible = false;
    for (const kind of CARRY_KINDS) {
      const entry = template(kind, casing, frame);
      this.templates.set(kind, entry);
      library.add(entry);
    }
    this.root.add(library);
  }

  /**
   * @param anchor schreibt die Weltlage des Rückens eines sichtbaren Operator-Modells (Slot) und liefert false, wenn es
   *   nicht zu sehen ist (dann bleibt der Gegenstand an der Snapshot-Position).
   */
  update(snapshot: readonly CarryItemSnapshot[] | undefined, players: readonly PlayerState[] | undefined,
    anchor: (slot: number, target: T.Vector3) => boolean, now: number, reducedMotion = false): void {
    this.root.visible = !!snapshot?.length;
    const seen = new Set<string>();
    for (const entry of snapshot ?? []) {
      seen.add(entry.id);
      let item = this.items.get(entry.id);
      if (!item) {
        item = this.templates.get(entry.kind)!.clone();
        this.root.add(item);
        this.items.set(entry.id, item);
      }
      const beam = item.getObjectByName('beam')!;
      const carrier = entry.carrier ? players?.find(({ id }) => id === entry.carrier) : undefined;
      if (carrier && anchor(carrier.slot, this.anchor)) {
        item.position.copy(this.anchor);
        item.position.y -= .3;
        item.rotation.y = -(carrier.bodyYaw ?? carrier.yaw);
        beam.visible = false;
        continue;
      }
      item.position.set(entry.x, groundHeight(this.world, entry.x, entry.z), entry.z);
      item.rotation.y = reducedMotion ? 0 : now / 1400;
      beam.visible = !entry.carrier && !CARRY_ITEMS[entry.kind].hidden;
      // Die Codekarte dreht sich nicht, sie liegt.
      if (CARRY_ITEMS[entry.kind].hidden) item.rotation.y = 0;
    }
    for (const [id, item] of this.items) if (!seen.has(id)) { item.removeFromParent(); this.items.delete(id); }
  }
}

export const CARRY_BACK_OFFSET = BACK;
