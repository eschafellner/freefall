import * as T from 'three';
import { CARRY_ITEMS, NET, groundHeight, relayCompound } from '@freefall/shared';
import type { CarryItemSnapshot, GrowthSnapshot, MissionDefinition, ObjectiveSnapshot, RelayPart, StructureSnapshot, WorldDefinition } from '@freefall/shared';
import { PropMaterials, Sculpt, dishGeometry, dishPitch, frame, roundedBox, shadeHex } from './PropSculpt.ts';
import { corpseGeometry, corpseWardrobe } from './OperatorCorpse.ts';
import { LOOK_PRESETS } from '../characters/operator/Catalog.ts';

/**
 * Relaisstationen (8.4B): Gittermast mit Leiter und Antennen, Generator mit Kühlrippen, Konsole, Schaltschränke,
 * Richtantennen und Sandsackring aus abgerundeten Teilen (`Sculpt`), dazu die Wucherungen des Schwarms am Mast. Lage und Drehung kommen aus `relayCompound`, wie die Kollider der Welt.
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
  private readonly props = new PropMaterials();

  constructor(definition: MissionDefinition) {
    this.world = definition.world;
    this.root.name = 'Relaisstationen';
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
        this.build(group, part, { lamp, screen }, station);
        this.root.add(group);
      }
      this.stations.push(station);
      for (const stage of objective.stages) for (const task of stage.tasks) {
        if (task.kind === 'deliver' && task.cache) for (const source of task.sources) this.cache(task.cache, source.x, source.z);
      }
    }
    this.root.add(this.growthRoot);
  }

  /**
   * Fundort der Codekarte: ein gefallener Operator mit Gewehr und Signallampe oder ein verlassenes Feldlager mit Zelt,
   * Kisten und Laterne. Die Karte selbst zeichnet `CarryItemsView` daneben.
   */
  private cache(kind: 'fallen' | 'camp', x: number, z: number): void {
    const group = new T.Group();
    group.position.set(x, groundHeight(this.world, x, z), z);
    group.rotation.y = (x * 12.9898 + z * 78.233) % (Math.PI * 2);
    const beacon = new T.MeshStandardMaterial({ color: 0x401010, emissive: 0xff3a2a, emissiveIntensity: 0 });
    const lamp = (px: number, py: number, pz: number, size: number) => {
      const mesh = new T.Mesh(cube, beacon);
      mesh.position.set(px, py, pz);
      mesh.scale.setScalar(size);
      group.add(mesh);
    };
    const s = new Sculpt(this.props);
    if (kind === 'fallen') {
      // Gefallener Operator auf dem Rücken (echte Rüstung, gebacken), Gewehr daneben; die Signallampe an der Schulter.
      const { cloth, plate } = corpseGeometry(corpseWardrobe(), LOOK_PRESETS.leicht, 'supine', (x * 7.1 + z) % 1);
      const pose = frame(-1.1, 0, 0, .2);
      if (cloth) s.geometry('fabric', cloth, pose);
      if (plate) s.geometry('paint', plate, pose);
      s.part('paint', frame(-.3, .05, -.4, .7, 0, Math.PI / 2 - .1), (p) => {
        p.box(0x2c302d, 0, 0, 0, .06, .1, .9, .01);
        p.box(0x2c302d, 0, -.08, .05, .05, .14, .08, .01);
      });
      lamp(-.95, .32, -.45, .07);
    } else {
      // Feldlager: Satteldachzelt, Kisten, Klapptisch mit Laterne.
      s.part('fabric', frame(-1.6, 0, -.4), (p) => {
        for (const side of [-1, 1]) p.box(0x55604b, side * .52, .66, 0, .04, 1.5, 2.5, .02, 0, side * .68);
        p.box(0x2c2f26, 0, .02, 0, 1.6, .04, 2.5, .01);
      });
      s.part('metal', frame(-1.6, 0, -.4), (p) => {
        p.tube(0x6f766a, 0, 1.22, 0, .02, .02, 2.6, Math.PI / 2, 0, 6);
        for (const zz of [-1.25, 1.25]) p.tube(0x6f766a, 0, .61, zz, .02, .02, 1.22, 0, 0, 6);
      });
      s.part('paint', null, (p) => {
        p.box(0xb8892f, .9, .3, -1.1, .8, .6, .55, .03, 0, 0, .3);
        p.box(0x55604b, 1.5, .22, -.5, .6, .44, .45, .03, 0, 0, -.4);
        p.box(0x3a413a, .9, .62, -1.1, .82, .04, .57, .01, 0, 0, .3);
      });
      s.part('metal', null, (p) => {
        p.box(0x5a5e55, .2, .72, .9, .9, .04, .6, .01);
        for (const [lx, lz] of [[-.2, .66], [.6, .66], [-.2, 1.14], [.6, 1.14]]) p.box(0x6f766a, lx, .36, lz, .03, .72, .03, .005);
        p.tube(0x363b3c, .45, .77, .9, .06, .07, .04, 0, 0, 10);
      });
      lamp(.45, .86, .9, .1);
    }
    group.add(s.build('Code card cache ' + kind));
    this.beacons.push({ material: beacon, x, z });
    this.root.add(group);
  }

  private build(group: T.Group, part: RelayPart, m: { lamp: T.Material; screen: T.Material }, station: Station): void {
    /** Zustandsabhängige Teile (Lampe, Bildschirm, Überlastanzeige) bleiben eigene Meshes mit eigenem Material. */
    const add = (material: T.Material, x: number, y: number, z: number, w: number, h: number, d: number, geometry: T.BufferGeometry = cube) => {
      const mesh = new T.Mesh(geometry, material);
      mesh.position.set(x, y, z);
      mesh.scale.set(w, h, d);
      mesh.castShadow = mesh.receiveShadow = true;
      group.add(mesh);
      return mesh;
    };
    const OLIVE = 0x55604b, DARK = 0x353b36, STEEL = 0x6f766a, HAZARD = 0xb8892f, SAND = 0x9a8762, RUBBER = 0x1f2322;
    const s = new Sculpt(this.props);
    // Lokale Maße: X/Z wie im Bauplan vor der Drehung.
    const w = part.turn & 1 ? part.halfZ * 2 : part.halfX * 2, d = part.turn & 1 ? part.halfX * 2 : part.halfZ * 2;
    switch (part.kind) {
      case 'mast': {
        s.part('concrete', null, (p) => {
          p.box(0x7d7a70, 0, .2, 0, 1.7, .45, 1.7, .05);
          p.box(0x6e6b62, 0, .48, 0, 1.3, .12, 1.3, .03);
        });
        s.part('metal', null, (p) => {
          p.gloss = .7;
          const legs = [[-.55, -.55], [.55, -.55], [-.55, .55], [.55, .55]] as const;
          // Leicht verjüngter Turm: Eckstiele, Riegel und Diagonalen je Feld.
          const at = (y: number) => 1 - y / 14 * .3;
          for (const [x, z] of legs) p.segment(STEEL, [x, .45, z], [x * .7, 14, z * .7], .06, .045, 6, false);
          for (let y = .9; y < 13.6; y += 1.3) {
            const k0 = at(y), k1 = at(y + 1.3);
            for (const [ax, az, bx, bz] of [[-.55, -.55, .55, -.55], [.55, -.55, .55, .55], [.55, .55, -.55, .55], [-.55, .55, -.55, -.55]] as const) {
              p.segment(STEEL, [ax * k0, y, az * k0], [bx * k0, y, bz * k0], .025, .025, 5, false);
              if (y + 1.3 < 14) p.segment(shadeHex(STEEL, .85), [ax * k0, y, az * k0], [bx * k1, y + 1.3, bz * k1], .018, .018, 4, false);
            }
          }
          // Steigleiter mit Rückenschutz an einer Seite.
          for (const x of [-.18, .18]) p.segment(DARK, [x, .5, .62], [x * .8, 13.8, .44], .02, .02, 5, false);
          for (let y = .8; y < 13.6; y += .35) { const k = at(y); p.box(DARK, 0, y, .62 * k - .02, .36 * k, .02, .02, 0); }
          for (let y = 2.5; y < 13.5; y += 1.2) { const k = at(y); p.custom(new T.TorusGeometry(.32 * k, .012, 4, 12, Math.PI).rotateX(Math.PI / 2).translate(0, y, .62 * k + .02), DARK); }
          // Plattform, Antennen und Richtfunkschüssel.
          p.box(DARK, 0, 13.9, 0, 1.2, .06, 1.2, .01);
          // Geländer der Plattform: Pfosten mit umlaufendem Handlauf.
          for (const [x, z] of [[-.6, -.6], [.6, -.6], [-.6, .6], [.6, .6]]) p.box(STEEL, x, 14.25, z, .03, .7, .03, 0);
          for (const [x, z, w2, d2] of [[0, -.6, 1.23, .03], [0, .6, 1.23, .03], [-.6, 0, .03, 1.23], [.6, 0, .03, 1.23]]) p.box(STEEL, x, 14.58, z, w2, .03, d2, 0);
          // Mittelmast mit Stabantenne und Yagi-Antenne: die Elemente sitzen quer auf ihrem eigenen Träger.
          p.tube(STEEL, 0, 14.6, 0, .03, .05, 1.4, 0, 0, 8);
          p.tube(STEEL, .25, 15.0, .25, .015, .015, 1.4, 0, 0, 6);
          p.box(DARK, .25, 14.32, .25, .06, .06, .06, .01);
          p.tube(STEEL, -.25, 14.6, -.25, .02, .02, 1.3, 0, 0, 6);
          p.box(DARK, -.25, 14.0, -.25, .06, .06, .06, .01);
          p.tube(STEEL, -.25, 15.15, -.25 - .35, .012, .012, .7, Math.PI / 2, 0, 6);
          for (let k = 0; k < 5; k++) p.tube(STEEL, -.25, 15.15, -.25 - k * .16, .008, .008, .5 - k * .06, 0, Math.PI / 2, 5);
          // Richtfunkschüssel am Ausleger: Rückseite sitzt am Halter, Speisehorn auf der Achse.
          p.tube(DARK, 0, 12.6, -.6, .05, .05, .34, Math.PI / 2, 0, 8);
          p.box(DARK, 0, 12.6, -.78, .16, .16, .06, .01);
          const tilt = .3, axis = new T.Vector3(0, Math.sin(tilt), -Math.cos(tilt));
          p.custom(dishGeometry(.72, .3).rotateX(dishPitch(tilt)).translate(0, 12.6, -.8), 0x9a9c90);
          const horn = new T.Vector3(0, 12.6, -.8).addScaledVector(axis, .48);
          for (const side of [-1, 1]) p.segment(DARK, [side * .5, 12.6 + axis.y * .12, -.8 + axis.z * .12 + .02], horn.toArray(), .012, .012, 4, false);
          p.tube(DARK, horn.x, horn.y, horn.z, .035, .05, .12, Math.PI / 2 - tilt, 0, 8);
          // Kabelbündel den Mast hinunter.
          p.segment(RUBBER, [.5, 13, -.45], [.55, .6, -.55], .035, .035, 6, false);
          p.segment(RUBBER, [.55, .6, -.55], [1.6, .05, -1.2], .035, .035, 6, false);
          // Gelbe Sicherheitsbänder an den Stielen unten.
          for (const [x, z] of legs) for (const y of [.8, 1.1]) p.box(HAZARD, x, y, z, .14, .1, .14, .01);
        });
        add(m.lamp, 0, 15.45, 0, .28, .28, .28);
        break;
      }
      case 'generator':
        s.part('paint', null, (p) => {
          p.gloss = .85;
          p.box(OLIVE, 0, .78, 0, w, 1.4, d, .06);
          p.box(DARK, 0, 1.53, 0, w * .92, .12, d * .92, .03);
          // Kühlrippen an den Längsseiten, Lüftungsgitter, Bedienfeld, Kufen.
          for (const side of [-1, 1]) {
            for (let k = 0; k < 9; k++) p.box(shadeHex(OLIVE, .8), side * (w / 2 + .015), .85, -d / 2 + .25 + k * (d - .5) / 8, .03, .9, .05, .005);
            p.box(DARK, side * (w / 2 - .1), .05, 0, .12, .1, d + .2, .02);
          }
          p.box(DARK, 0, 1.0, d / 2 + .01, w * .5, .45, .02, .01);
          p.box(HAZARD, 0, .32, d / 2 + .012, w * .8, .12, .01, .002);
          p.box(0xe9e4d4, -w * .25, 1.32, d / 2 + .012, w * .3, .08, .005, .001);
          p.glow = 1.4;
          p.box(0x5fd88a, w * .15, 1.12, d / 2 + .025, .05, .05, .01, .002);
          p.box(0xff8a3a, w * .25, 1.12, d / 2 + .025, .05, .05, .01, .002);
        });
        s.part('metal', null, (p) => {
          p.gloss = .5;
          // Auspuff mit Regenklappe, Tankstutzen, Griffe.
          p.tube(DARK, w * .3, 1.95, -d * .25, .09, .1, .7, 0, 0, 12);
          p.box(STEEL, w * .3, 2.32, -d * .25, .22, .03, .22, .01, -.3);
          p.tube(STEEL, -w * .25, 1.66, d * .25, .07, .07, .15, 0, 0, 10);
          for (const z of [-d * .35, d * .35]) p.box(STEEL, 0, 1.62, z, w * .5, .04, .04, .01);
          // Steckplatz der Brennstoffzelle zur Anlage hin.
          p.box(DARK, 0, .9, -d / 2 - .05, .55, .65, .12, .02);
          p.tube(0x1b1f1f, 0, .9, -d / 2 - .11, .18, .18, .03, Math.PI / 2, 0, 16);
        });
        break;
      case 'console':
        s.part('paint', null, (p) => {
          p.gloss = .8;
          p.box(DARK, 0, .48, 0, w, .96, d, .04);
          // Schräges Pult: Bildschirmrahmen oben, Tastenreihe davor.
          p.box(OLIVE, 0, 1.03, -.06, w * 1.04, .1, d * 1.2, .02, .4);
          p.box(0x1b1f1f, 0, 1.085, -.065, w * .84, .012, d * .6, .004, .4);
          for (let k = 0; k < 5; k++) p.box(0x2a2f2c, -w * .32 + k * w * .16, 1.0, d * .38, w * .1, .03, .05, .008, .4);
          p.box(HAZARD, 0, .15, d / 2 + .01, w * .9, .1, .01, .002);
          // Antennenstab an einer Halterung an der Seitenwand, Kabelauslass hinten.
          p.box(0x6f766a, w / 2 + .03, .62, -d * .28, .06, .14, .08, .01);
          p.tube(0x6f766a, w / 2 + .05, 1.15, -d * .28, .01, .016, 1.1, 0, 0, 6);
          p.tube(DARK, w / 2 + .05, 1.72, -d * .28, .02, .02, .04, 0, 0, 8);
          p.segment(RUBBER, [-w * .3, .2, -d / 2], [-w * .6, .03, -d], .03, .03, 6, false);
        });
        add(m.screen, 0, 1.094, -.04, w * .78, .012, d * .52).rotation.x = .4;
        break;
      case 'switch': {
        s.part('paint', null, (p) => {
          p.gloss = .85;
          p.box(DARK, 0, .78, 0, w, 1.45, d, .03);
          p.box(shadeHex(DARK, 1.2), 0, 1.53, 0, w * 1.1, .05, d * 1.12, .01);
          // Schranktür mit Scharnieren, Lüftungsschlitzen und Warnschild.
          p.box(shadeHex(DARK, 1.35), 0, .8, -d / 2 - .01, w * .9, 1.3, .02, .01);
          for (let k = 0; k < 5; k++) p.box(0x14171a, 0, .62 + k * .07, -d / 2 - .022, w * .55, .025, .006, .001);
          for (const y of [.35, 1.25]) p.box(0x6f766a, -w * .45, y, -d / 2 - .02, .03, .1, .03, .005);
          p.box(HAZARD, 0, .4, -d / 2 - .025, w * .7, .1, .005, .001);
          p.box(0xe9e4d4, 0, 1.35, -d / 2 - .025, w * .4, .12, .004, .001);
          p.box(0x6f766a, w * .35, .9, -d / 2 - .04, .04, .14, .04, .01);
          p.box(0x2a2f2c, 0, .02, 0, w + .1, .06, d + .1, .01);
        });
        const glow = new T.MeshStandardMaterial({ color: 0x402020, emissive: 0xff3b1f, emissiveIntensity: 0 });
        station.switches.push(glow);
        add(glow, 0, 1.15, -d / 2 - .03, w * .6, .18, .02);
        break;
      }
      case 'aligner':
        s.part('paint', null, (p) => {
          p.gloss = .8;
          p.box(DARK, 0, .5, 0, w, 1.0, d, .04);
          p.box(HAZARD, 0, .85, 0, w * 1.01, .08, d * 1.01, .005);
        });
        s.part('metal', null, (p) => {
          p.gloss = .55;
          // Schwenk-Neige-Kopf mit Gabel; die Schüssel sitzt mit der Rückseite in der Gabel, das Speisehorn auf der Achse.
          p.tube(0x6f766a, 0, 1.15, 0, .07, .09, .3, 0, 0, 10);
          p.box(DARK, 0, 1.33, 0, .3, .08, .22, .02);
          for (const side of [-1, 1]) p.box(DARK, side * .13, 1.5, 0, .04, .3, .08, .01);
          p.tube(0x6f766a, 0, 1.58, 0, .025, .025, .3, 0, Math.PI / 2, 8);
          const tilt = .45, axis = new T.Vector3(0, Math.sin(tilt), -Math.cos(tilt));
          const apex = new T.Vector3(0, 1.58, 0).addScaledVector(axis, .05);
          p.custom(dishGeometry(.4, .3).rotateX(dishPitch(tilt)).translate(apex.x, apex.y, apex.z), 0x9a9c90);
          const horn = apex.clone().addScaledVector(axis, .3);
          p.segment(0x6f766a, apex.clone().addScaledVector(axis, .04).toArray(), horn.toArray(), .012, .012, 5, false);
          p.tube(DARK, horn.x, horn.y, horn.z, .035, .025, .08, Math.PI / 2 - tilt, 0, 8);
        });
        break;
      case 'sandbag': {
        const long = Math.max(w, d), alongX = w >= d;
        const bag = roundedBox(.58, .25, .5, .1);
        for (let row = 0; row < 4; row++) {
          const offset = row % 2 ? .3 : 0;
          for (let v = -long / 2 + .32 + offset; v < long / 2 - .28; v += .6) {
            const tone = shadeHex(SAND, .82 + ((v * 7.3 + row * 3.1) % 1 + 1) % 1 * .3);
            const tilt = ((v * 13.1 + row) % .1) - .05;
            s.shape('fabric', bag, frame(alongX ? v : 0, .13 + row * .25, alongX ? 0 : v, (alongX ? 0 : Math.PI / 2) + tilt * 2, tilt, -tilt), tone);
          }
        }
        break;
      }
    }
    if (!s.empty) group.add(s.build('Relay ' + part.kind));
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
