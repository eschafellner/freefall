import * as T from 'three';
import { CARRY_ITEMS, CARRY_KINDS, groundHeight } from '@freefall/shared';
import type { CarryItemSnapshot, CarryKind, PlayerState, WorldDefinition } from '@freefall/shared';
import { PropMaterials, Sculpt, shadeHex } from './PropSculpt.ts';

/**
 * Tragegegenstände gestufter Ziele (8.4A). Am Boden stehen sie mit einer Lichtsäule in ihrer Farbe, damit der Trupp sie
 * findet. Getragen sitzen sie am Rücken des Operators über dem Rucksack. Die Modelle sind aus abgerundeten Teilen gebaut
 * (`Sculpt`), der Kern leuchtet in der Farbe des Gegenstands.
 */

/** Lage am Rücken im lokalen Raum des Operator-Modells (-Z ist vorn). */
const BACK = new T.Vector3(0, 1.28, .46);

let beamMap: T.Texture | undefined;
/** Vertical fade for the light column: bright at the ground, gone at the top. */
function beamTexture(): T.Texture {
  if (beamMap) return beamMap;
  const canvas = document.createElement('canvas');
  canvas.width = 4;
  canvas.height = 128;
  const context = canvas.getContext('2d')!;
  const gradient = context.createLinearGradient(0, 128, 0, 0);
  gradient.addColorStop(0, 'rgba(255,255,255,1)');
  gradient.addColorStop(.25, 'rgba(255,255,255,.55)');
  gradient.addColorStop(1, 'rgba(255,255,255,0)');
  context.fillStyle = gradient;
  context.fillRect(0, 0, 4, 128);
  beamMap = new T.CanvasTexture(canvas);
  beamMap.name = 'carry-beam';
  return beamMap;
}

const GUNMETAL = 0x363b3c, STEEL = 0x8a918a, DARK = 0x262a28, OLIVE = 0x4d5638, HAZARD = 0xc08a2e, RUBBER = 0x1f2322;

function template(kind: CarryKind, materials: PropMaterials): T.Group {
  const color = CARRY_ITEMS[kind].color;
  const item = new T.Group();
  const s = new Sculpt(materials);
  if (kind === 'fuel-cell') {
    // Brennstoffzelle: gepanzerter Zylinder mit Sichtfenstern auf den leuchtenden Kern, Tragebügel, Steckkontakt.
    s.part('metal', null, (p) => {
      p.gloss = .6;
      p.tube(GUNMETAL, 0, .06, 0, .15, .16, .12, 0, 0, 20);
      p.tube(GUNMETAL, 0, .55, 0, .15, .15, .1, 0, 0, 20);
      for (let k = 0; k < 4; k++) {
        const a = k / 4 * Math.PI * 2;
        p.box(STEEL, Math.cos(a) * .14, .3, Math.sin(a) * .14, .05, .42, .05, .01, 0, 0, -a);
      }
      p.tube(STEEL, 0, .62, 0, .06, .08, .05, 0, 0, 12);
      p.custom(new T.TorusGeometry(.09, .014, 6, 16, Math.PI).translate(0, .66, 0), STEEL);
      p.tube(DARK, 0, -.005, 0, .07, .07, .02, 0, 0, 12);
      p.box(HAZARD, 0, .1, .16, .14, .04, .01, .002);
    });
    s.part('glass', null, (p) => p.tube(0xbfe8ff, 0, .3, 0, .135, .135, .38, 0, 0, 24));
    s.part('metal', null, (p) => {
      p.glow = 2.4;
      p.tube(color, 0, .3, 0, .07, .07, .36, 0, 0, 14);
      p.glow = 1.2;
      for (const y of [.16, .44]) p.tube(color, 0, y, 0, .1, .1, .015, 0, 0, 16);
    });
  } else if (kind === 'charge') {
    // Thermitladung: Gehäuse mit Haftfüßen, Zünder mit Anzeige, Warnstreifen, Kabelschlaufe.
    s.part('paint', null, (p) => {
      p.gloss = .8;
      p.box(OLIVE, 0, .14, 0, .46, .22, .3, .03);
      p.box(HAZARD, 0, .14, .151, .44, .05, .01, .002);
      p.box(DARK, 0, .27, -.04, .2, .07, .14, .02);
      for (const [x, z] of [[-.19, -.12], [.19, -.12], [-.19, .12], [.19, .12]]) p.tube(RUBBER, x, .02, z, .04, .045, .04, 0, 0, 10);
      p.glow = 1.8;
      p.box(color, 0, .31, -.04, .12, .012, .07, .003);
      p.glow = 0;
      p.box(0xe9e4d4, -.12, .2, .152, .12, .05, .004, .001);
    });
    s.part('metal', null, (p) => {
      p.tube(STEEL, .16, .3, -.04, .006, .006, .2, 0, .3, 5);
      p.custom(new T.TorusGeometry(.06, .008, 5, 14).rotateY(Math.PI / 2).translate(.24, .16, 0), 0xa03020);
    });
  } else if (kind === 'code-card') {
    // Codekarte in einer kleinen Schutzhülle; flach am Boden, ohne Lichtsäule (sie wird gesucht).
    s.part('paint', null, (p) => {
      p.gloss = .5;
      p.box(DARK, 0, .015, 0, .22, .025, .15, .006);
      p.box(0x2a3a4a, 0, .03, 0, .19, .006, .12, .002);
      p.glow = 1.6;
      p.box(color, -.05, .034, 0, .06, .003, .04, .001);
      p.box(color, .05, .034, -.03, .07, .003, .01, .001);
      p.box(color, .05, .034, 0, .07, .003, .01, .001);
      p.box(color, .05, .034, .03, .05, .003, .01, .001);
    });
  } else if (kind === 'data-core') {
    // Datenkern: Käfig aus Streben um einen leuchtenden, gerillten Kristallblock.
    s.part('metal', null, (p) => {
      p.gloss = .5;
      for (const x of [-1, 1]) for (const z of [-1, 1]) p.box(STEEL, x * .15, .2, z * .15, .035, .4, .035, .008);
      for (const y of [.02, .38]) p.box(GUNMETAL, 0, y, 0, .36, .04, .36, .01);
      p.box(GUNMETAL, 0, .42, 0, .1, .04, .1, .01);
      p.glow = 2.2;
      p.box(color, 0, .2, 0, .17, .3, .17, .02);
      p.glow = .6;
      for (let k = 0; k < 4; k++) p.box(shadeHex(color, .5), 0, .09 + k * .075, 0, .19, .012, .19, .002);
    });
  } else {
    // Flugschreiber: orangefarbener Panzerkasten mit Griffen, Ortungsbake und Beschriftung.
    s.part('paint', null, (p) => {
      p.gloss = .7;
      p.box(0xd26a1a, 0, .16, 0, .42, .28, .28, .04);
      p.box(0x1b1f1f, 0, .16, .141, .3, .1, .01, .003);
      p.box(0xe9e4d4, 0, .16, .147, .24, .04, .004, .001);
      for (const x of [-.22, .22]) p.box(DARK, x, .2, 0, .02, .05, .18, .006);
      p.glow = 1.8;
      p.box(color, .15, .32, -.08, .04, .03, .04, .008);
    });
    s.part('metal', null, (p) => {
      p.custom(new T.TorusGeometry(.07, .012, 6, 14, Math.PI).translate(0, .3, 0), STEEL);
      p.tube(DARK, -.15, .36, -.08, .015, .02, .12, 0, 0, 8);
    });
  }
  const body = s.build('Carry ' + kind);
  body.name = 'body';
  item.add(body);
  // Lichtsäule nur am Boden.
  const beam = new T.Mesh(new T.CylinderGeometry(.5, .5, 1, 16, 1, true), new T.MeshBasicMaterial({
    color, map: beamTexture(), transparent: true, opacity: .45, depthWrite: false, blending: T.AdditiveBlending, toneMapped: false,
    side: T.DoubleSide }));
  beam.name = 'beam';
  beam.position.y = 3.2;
  beam.scale.set(.16, 6.4, .16);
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
    const materials = new PropMaterials();
    const library = new T.Group();
    library.visible = false;
    for (const kind of CARRY_KINDS) {
      const entry = template(kind, materials);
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
