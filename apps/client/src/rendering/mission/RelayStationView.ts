import * as T from 'three';
import { CARRY_ITEMS, NET, groundHeight, relayCompound } from '@freefall/shared';
import type { CarryItemSnapshot, GrowthSnapshot, MissionDefinition, ObjectiveSnapshot, RelayPart, StructureSnapshot, WorldDefinition } from '@freefall/shared';

/**
 * Relaisstationen (8.4B): Gittermast, Generator, Konsole, Schaltkästen, Richtantennen und Sandsackring aus Grundkörpern,
 * dazu die Wucherungen des Schwarms am Mast. Lage und Drehung kommen aus `relayCompound`, wie die Kollider der Welt.
 * Die Lampe des Masts zeigt den Zustand: grün intakt, gelb beschädigt, rot ausgefallen; sie blinkt, solange der Uplink
 * läuft. Ein Schaltkasten mit Überlast glüht rot.
 */
const cube = new T.BoxGeometry(1, 1, 1);
const blob = new T.IcosahedronGeometry(1, 2);

interface Station {
  readonly id: string;
  readonly mastId: string;
  readonly lamp: T.MeshStandardMaterial;
  readonly screen: T.MeshStandardMaterial;
  readonly switches: T.MeshStandardMaterial[];
}

export class RelayStationView {
  readonly root = new T.Group();
  private readonly stations: Station[] = [];
  private readonly growthRoot = new T.Group();
  private readonly growths = new Map<number, T.Mesh>();
  private readonly growthMaterial = new T.MeshStandardMaterial({ color: 0x4a1418, roughness: .45, metalness: .05,
    emissive: 0x9a1a10, emissiveIntensity: .35 });
  private readonly world: WorldDefinition;
  /** Signallampen an den Fundorten der Codekarte (Datensperre); sie blinken, solange die Karte dort liegt. */
  private readonly beacons: { readonly material: T.MeshStandardMaterial; readonly x: number; readonly z: number }[] = [];

  constructor(definition: MissionDefinition) {
    this.world = definition.world;
    this.root.name = 'Relaisstationen';
    const steel = new T.MeshStandardMaterial({ color: 0x6f766a, roughness: .55, metalness: .6 });
    const dark = new T.MeshStandardMaterial({ color: 0x353b36, roughness: .7, metalness: .4 });
    const olive = new T.MeshStandardMaterial({ color: 0x55604b, roughness: .8, metalness: .2 });
    const sand = new T.MeshStandardMaterial({ color: 0x9a8762, roughness: 1, metalness: 0 });
    const hazard = new T.MeshStandardMaterial({ color: 0xb8892f, roughness: .7, metalness: .2 });
    for (const objective of definition.objectives) {
      if (objective.kind !== 'staged' || objective.site?.layout !== 'relay') continue;
      const compound = relayCompound(objective, objective.site.turn);
      const lamp = new T.MeshStandardMaterial({ color: 0x9cffa8, emissive: 0x3dff6a, emissiveIntensity: 1.4 });
      const screen = new T.MeshStandardMaterial({ color: 0x1d3a3a, emissive: 0x2fb8c4, emissiveIntensity: .5 });
      const station: Station = { id: objective.id, mastId: objective.structures?.[0]?.id ?? objective.id + '-mast', lamp, screen, switches: [] };
      for (const part of compound.parts) {
        const group = new T.Group();
        group.position.set(part.x, groundHeight(this.world, part.x, part.z), part.z);
        group.rotation.y = -part.turn * Math.PI / 2;
        this.build(group, part, { steel, dark, olive, sand, hazard, lamp, screen }, station);
        this.root.add(group);
      }
      this.stations.push(station);
      for (const stage of objective.stages) for (const task of stage.tasks) {
        if (task.kind === 'deliver' && task.cache) for (const source of task.sources) this.cache(task.cache, source.x, source.z, { steel, dark, olive, sand, hazard });
      }
    }
    this.root.add(this.growthRoot);
  }

  /**
   * Fundort der Codekarte: ein gefallener Operator mit Gewehr und Signallampe oder ein verlassenes Feldlager mit Zelt,
   * Kisten und Laterne. Die Karte selbst zeichnet `CarryItemsView` daneben.
   */
  private cache(kind: 'fallen' | 'camp', x: number, z: number, m: Record<'steel' | 'dark' | 'olive' | 'sand' | 'hazard', T.Material>): void {
    const group = new T.Group();
    group.position.set(x, groundHeight(this.world, x, z), z);
    group.rotation.y = (x * 12.9898 + z * 78.233) % (Math.PI * 2);
    const add = (material: T.Material, px: number, py: number, pz: number, w: number, h: number, d: number, geometry: T.BufferGeometry = cube) => {
      const mesh = new T.Mesh(geometry, material);
      mesh.position.set(px, py, pz);
      mesh.scale.set(w, h, d);
      mesh.castShadow = mesh.receiveShadow = true;
      group.add(mesh);
      return mesh;
    };
    const beacon = new T.MeshStandardMaterial({ color: 0x401010, emissive: 0xff3a2a, emissiveIntensity: 0 });
    if (kind === 'fallen') {
      // Liegender Operator in Rüstung (Grundkörper), Gewehr daneben; die Lampe sitzt an der Schulter.
      const armor = new T.MeshStandardMaterial({ color: 0x3c4436, roughness: .75, metalness: .3 });
      add(armor, -1.1, .16, 0, .55, .3, .75);
      add(m.dark, -1.1, .17, -.55, .32, .3, .32, blob).scale.set(.17, .15, .17);
      add(armor, -1.25, .11, .72, .2, .2, .75);
      add(armor, -.92, .11, .74, .2, .2, .7).rotation.y = -.25;
      add(armor, -1.48, .1, .05, .18, .18, .6).rotation.y = .5;
      add(m.dark, -.4, .06, -.2, .08, .08, 1.05).rotation.y = .7;
      add(beacon, -.88, .34, -.32, .07, .07, .07);
    } else {
      // Feldlager: Zelt aus zwei Planen, Kisten, Klapptisch und Laterne.
      for (const side of [-1, 1]) add(m.olive, -1.6 + side * .55, .62, -.4, .06, 1.5, 2.4).rotation.z = side * .62;
      add(m.dark, -1.6, 1.25, -.4, .06, .06, 2.4);
      add(m.hazard, .9, .3, -1.1, .8, .6, .55).rotation.y = .3;
      add(m.olive, 1.5, .22, -.5, .6, .44, .45).rotation.y = -.4;
      add(m.steel, .2, .72, .9, .9, .05, .6);
      for (const [lx, lz] of [[-.2, .66], [.6, .66], [-.2, 1.14], [.6, 1.14]]) add(m.steel, lx, .36, lz, .04, .72, .04);
      add(beacon, .45, .86, .9, .1, .18, .1);
    }
    this.beacons.push({ material: beacon, x, z });
    this.root.add(group);
  }

  private build(group: T.Group, part: RelayPart, m: Record<'steel' | 'dark' | 'olive' | 'sand' | 'hazard', T.Material> & { lamp: T.Material; screen: T.Material },
    station: Station): void {
    const add = (material: T.Material, x: number, y: number, z: number, w: number, h: number, d: number, geometry: T.BufferGeometry = cube) => {
      const mesh = new T.Mesh(geometry, material);
      mesh.position.set(x, y, z);
      mesh.scale.set(w, h, d);
      mesh.castShadow = mesh.receiveShadow = true;
      group.add(mesh);
      return mesh;
    };
    // Lokale Maße: X/Z wie im Bauplan vor der Drehung.
    const w = part.turn & 1 ? part.halfZ * 2 : part.halfX * 2, d = part.turn & 1 ? part.halfX * 2 : part.halfZ * 2;
    switch (part.kind) {
      case 'mast': {
        add(m.dark, 0, .2, 0, 1.6, .4, 1.6);
        for (const [x, z] of [[-.55, -.55], [.55, -.55], [-.55, .55], [.55, .55]]) add(m.steel, x, 7, z, .12, 14, .12);
        for (let y = 1; y < 13.6; y += 1.3) {
          add(m.steel, 0, y, -.55, 1.1, .07, .07); add(m.steel, 0, y, .55, 1.1, .07, .07);
          add(m.steel, -.55, y, 0, .07, .07, 1.1); add(m.steel, .55, y, 0, .07, .07, 1.1);
        }
        add(m.steel, 0, 14.6, 0, .08, 1.4, .08);
        const dish = add(m.olive, 0, 12.6, -.9, 1.3, 1.3, .14);
        dish.rotation.x = -.35;
        add(m.lamp, 0, 15.35, 0, .28, .28, .28);
        break;
      }
      case 'generator':
        add(m.olive, 0, .85, 0, w, 1.7, d);
        add(m.dark, 0, 1.75, 0, w * .9, .12, d * .9);
        add(m.dark, w * .3, 2.1, 0, .22, .7, .22);
        add(m.hazard, 0, .9, d / 2 + .01, w * .6, .2, .02);
        // Steckplatz der Brennstoffzelle zur Anlage hin.
        add(m.dark, 0, .9, -d / 2 - .05, .5, .6, .1);
        break;
      case 'console':
        add(m.dark, 0, .5, 0, w, 1, d);
        add(m.olive, 0, 1.1, -.05, w, .25, d * 1.1).rotation.x = .4;
        add(m.screen, 0, 1.17, -.18, w * .8, .02, d * .55).rotation.x = .4;
        break;
      case 'switch': {
        add(m.dark, 0, .75, 0, w, 1.5, d);
        const glow = new T.MeshStandardMaterial({ color: 0x402020, emissive: 0xff3b1f, emissiveIntensity: 0 });
        station.switches.push(glow);
        add(glow, 0, 1.15, -d / 2 - .01, w * .6, .18, .02);
        add(m.hazard, 0, .4, -d / 2 - .01, w * .7, .1, .02);
        break;
      }
      case 'aligner':
        add(m.dark, 0, .6, 0, w, 1.2, d);
        add(m.steel, 0, 1.5, 0, .1, .7, .1);
        add(m.olive, 0, 1.95, -.15, .7, .7, .08).rotation.x = -.5;
        break;
      case 'sandbag': {
        const long = Math.max(w, d), alongX = w >= d;
        for (let row = 0; row < 3; row++) {
          const offset = row % 2 ? .3 : 0;
          for (let s = -long / 2 + .35 + offset; s < long / 2 - .3; s += .62) {
            const bag = add(m.sand, alongX ? s : 0, .18 + row * .33, alongX ? 0 : s, alongX ? .6 : .55, .32, alongX ? .55 : .6);
            bag.rotation.y = (s * 7.3 + row) % .12;
          }
        }
        break;
      }
    }
  }

  update(objectives: readonly ObjectiveSnapshot[], structures: readonly StructureSnapshot[] | undefined,
    growths: readonly GrowthSnapshot[] | undefined, tick: number, now: number, reducedMotion: boolean,
    items?: readonly CarryItemSnapshot[]): void {
    const blink = reducedMotion ? 1 : .55 + .45 * Math.sin(now / 160);
    // Die Signallampe am Fundort blinkt, solange die Codekarte dort liegt.
    const pulse = reducedMotion ? 1 : Math.sin(now / 420) > .6 ? 1 : 0;
    for (const beacon of this.beacons) {
      const lying = items?.some((item) => !item.carrier && CARRY_ITEMS[item.kind].hidden && (item.x - beacon.x) ** 2 + (item.z - beacon.z) ** 2 < 4);
      beacon.material.emissiveIntensity = lying ? 2.4 * pulse : 0;
    }
    for (const station of this.stations) {
      const entry = objectives.find(({ id }) => id === station.id);
      const mast = structures?.find(({ id }) => id === station.mastId);
      const uplink = entry?.tasks?.find(({ id }) => id === 'uplink');
      const color = mast?.state === 'DISABLED' ? 0xff3020 : mast?.state === 'DAMAGED' ? 0xffb020 : entry?.state === 'complete' ? 0x6ad6ff : 0x3dff6a;
      station.lamp.emissive.setHex(color);
      station.lamp.color.setHex(color);
      station.lamp.emissiveIntensity = uplink?.state === 'active' && !uplink.paused ? 1.6 * blink : 1.2;
      station.screen.emissiveIntensity = entry && entry.state !== 'locked' ? .9 : .25;
      station.switches.forEach((glow, index) => {
        glow.emissiveIntensity = uplink?.overload === index ? 2.2 * blink : 0;
      });
    }
    const seen = new Set<number>();
    for (const growth of growths ?? []) {
      seen.add(growth.id);
      let mesh = this.growths.get(growth.id);
      if (!mesh) {
        mesh = new T.Mesh(blob, this.growthMaterial);
        mesh.castShadow = true;
        this.growthRoot.add(mesh);
        this.growths.set(growth.id, mesh);
      }
      const hit = tick - growth.lastHitAt < NET.tickHz * .2 ? 1.15 : 1;
      const pulse = reducedMotion ? 1 : 1 + .06 * Math.sin(now / 260 + growth.id);
      const size = growth.radius * (.55 + .45 * growth.hp / growth.maxHp) * pulse * hit;
      mesh.position.set(growth.x, groundHeight(this.world, growth.x, growth.z) + growth.y, growth.z);
      mesh.scale.set(size * 1.1, size * .9, size);
    }
    for (const [id, mesh] of this.growths) if (!seen.has(id)) { mesh.removeFromParent(); this.growths.delete(id); }
    this.growthMaterial.emissiveIntensity = reducedMotion ? .35 : .25 + .2 * (1 + Math.sin(now / 300)) / 2;
  }
}
