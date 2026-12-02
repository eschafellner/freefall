import type { WardrobeItem } from '../Wardrobe.ts';
import { band, loft } from '../BodyLoft.ts';
import { arcPlate, belt, boot, glove, hard, lit, pouch, suit, toeCap, torsoBand } from './Parts.ts';
import { EYE, SKULL, SKULL_TOP, skullShell } from './Head.ts';

/**
 * SR-4 Späher: light reconnaissance kit. Khaki suit, a soft chest rig over a thin plate, quilted shoulder pads,
 * light knee pads and low boots; the open helmet shows goggles and a balaclava.
 */
const C = {
  suit: 0x6c614a,
  panel: 0x7a6e55,
  dark: 0x332f25,
  plate: 0x535b51,
  plateShade: 0x464d45,
  edge: 0x8a9284,
  trim: 0xc8693a,
  webbing: 0x6b624a,
  strap: 0x2e2b24,
  rubber: 0x24231f,
  metal: 0x8c8a7b,
  skin: 0x9c7a62,
  balaclava: 0x6a6150,
  glass: 0x2b4a4c,
  light: 0x9fe0b8,
};

export const SR4_ARMOR: WardrobeItem = {
  id: 'sr4', slot: 'armor', name: 'SR-4 Späher', weight: 'leicht',
  description: 'Leichte Aufklärungsausrüstung: weiches Brustgeschirr, Polster statt Platten, schnelle Stiefel.',
  build(kit) {
    suit(kit, { fabric: C.suit, panel: C.panel, dark: C.dark, padding: C.dark });
    torsoBand(kit, C.webbing, 1.14, 1.2, .012);
    belt(kit, C.strap, .99, 1.03, .01);
    kit.on('UpperChest', (m) => {
      // Thin front plate inside a chest rig with radio and magazine pouches.
      hard(m, () => m.box(C.plate, 0, -.02, -.156, .26, .2, .03, .02, -.08), .66);
      for (const x of [-.075, 0, .075]) pouch(m, C.webbing, C.metal, x, -.07, -.186, .066, .1, .045, -.06);
      pouch(m, C.webbing, C.metal, .095, .045, -.18, .05, .07, .04, -.08);
      lit(m, 1.2, () => m.box(C.light, .11, .06, -.204, .008, .008, .004, .002));
      for (const side of [-1, 1]) {
        m.box(C.webbing, side * .1, .1, -.04, .05, .03, .23, .01, -.4, -side * .1);
        m.box(C.webbing, side * .19, -.04, -.01, .035, .16, .2, .012);
      }
      // Shemagh wrapped round the neck.
      m.tube(C.panel, 0, .16, .012, .095, .11, .06, 0, 0, 16);
      m.box(C.panel, -.03, .08, -.12, .1, .12, .03, .02, -.3, .15);
      // Back panel with a hydration bladder.
      m.box(C.webbing, 0, -.01, .125, .26, .24, .03, .014, .06);
    }, 'cloth');
    kit.on('Hips', (m) => {
      hard(m, () => m.box(C.metal, 0, .045, -.12, .05, .03, .014, .005), .45);
      pouch(m, C.webbing, C.metal, -.18, .0, .03, .055, .085, .075, 0, .12);
      pouch(m, C.webbing, C.metal, .0, .0, .13, .12, .08, .045);
    }, 'cloth');
    kit.anchor('SecondaryWeapon', 'Hips', [.205, -.13, .04]);
    // Quilted shoulder pads instead of plates: a soft open shell with one stitched seam.
    kit.both('Pauldron', (m, side) => {
      arcPlate(m, C.panel, { side, at: [side * -.002, -.004, .006], radius: .1, ry: .074, from: 1.7, to: -.35, depth: .086, taper: .54, thickness: .018 });
      arcPlate(m, C.dark, { side, at: [side * -.002, -.004, .006], radius: .1025, ry: .0765, from: .62, to: .54, depth: .082, taper: .52, thickness: .004 });
    }, 'cloth');
    kit.marker('LeftPauldron', [-.096, .024, .006], [-.88, .48, 0], [.055, .042]);
    kit.marker('RightPauldron', [.096, .024, .006], [.88, .48, 0], [.055, .042]);
    kit.both('LowerArm', (m, side) => {
      hard(m, () => arcPlate(m, C.plate, { side, at: [side * .004, .006, .006], radius: .054, ry: .056, from: .3, to: 2.85, depth: .04, taper: .3, thickness: .012, pitch: Math.PI / 2 }), .66);
      m.box(C.strap, 0, -.15, .0, .11, .02, .11, .006);
    });
    kit.both('Hand', (m, side) => glove(m, side, { color: C.webbing, palm: C.dark, cuff: C.dark }), 'cloth');
    kit.both('UpperLeg', (m, side) => {
      m.box(C.strap, 0, -.15, 0, .2, .024, .21, .01);
      if (side > 0) pouch(m, C.webbing, C.metal, .095, -.22, .0, .045, .1, .08);
      else pouch(m, C.webbing, C.metal, -.09, -.18, -.02, .045, .12, .085);
    }, 'cloth');
    kit.both('LowerLeg', (m) => {
      hard(m, () => arcPlate(m, C.plate, { at: [0, -.004, -.006], radius: .083, ry: .085, from: .35, to: 2.79, depth: .052, taper: .34, thickness: .016, pitch: -Math.PI / 2 }), .66);
      m.box(C.strap, 0, -.04, -.01, .13, .018, .13, .006);
    });
    const shoe = { color: 0x4a4335, sole: 0x262420, cap: 0x3c362b, trim: C.dark, shaft: 0x4a4335, scale: 1.02 };
    kit.both('Foot', (m) => boot(m, shoe), 'cloth');
    kit.both('Toes', (m) => toeCap(m, shoe), 'cloth');
  },
};

export const SR4_HELMET: WardrobeItem = {
  id: 'sr4-haube', slot: 'helmet', name: 'SR-4 Späherhelm',
  description: 'Offener Gefechtshelm mit Schutzbrille, Sturmhaube und Gehörschutz.',
  build(kit) {
    kit.on('Head', (m) => {
      // Balaclava pulled over the head: knit over the skull shape with a nose ridge and a mouth fold, skin round the
      // eyes behind the goggles.
      m.custom(loft(skullShell(.008), 22, { top: SKULL_TOP + .006, bottom: .006 }), C.balaclava, false);
      m.oval(C.balaclava, 0, .036, -.112, .03, .05, .03);
      m.box(0x3e392d, 0, -.012, -.108, .05, .008, .01, .003, .2);
      arcPlate(m, C.skin, { at: [0, EYE.y + .004, -.002], radius: .1, ry: .114, from: 1.02, to: 2.12, depth: .021, taper: .05, thickness: .006, pitch: -Math.PI / 2 });
    }, 'cloth');
    kit.on('Head', (m) => {
      hard(m, () => {
        // Ballistic shell with a rim, rails and NVG shroud.
        m.custom(loft([
          { y: .1, rx: .122, front: .138, back: .14, n: 2.3 },
          { y: .15, rx: .121, front: .134, back: .138, n: 2.3 },
          { y: .2, rx: .1, front: .112, back: .116, n: 2.2 },
        ].map((ring) => ({ ...ring, z: -.012 })), 22, { top: .05, bottom: .006 }), C.plate, false);
        m.custom(loft([
          { y: .094, rx: .127, front: .144, back: .146, n: 2.3 },
          { y: .108, rx: .127, front: .144, back: .146, n: 2.3 },
        ].map((ring) => ({ ...ring, z: -.012 })), 22), C.plateShade, false);
        for (const side of [-1, 1]) m.box(C.edge, side * .12, .15, -.0, .012, .022, .15, .004);
        m.box(C.plateShade, 0, .17, -.138, .06, .04, .03, .01, .2);
        // Goggles over the eyes.
        m.box(C.rubber, 0, EYE.y + .004, -.118, .17, .044, .04, .014, .05);
        m.custom(loft(band(SKULL, EYE.y - .006, EYE.y + .012, .012, 1), 22), C.rubber, false);
      });
      hard(m, () => lit(m, .3, () => {
        for (const side of [-1, 1]) m.oval(C.glass, side * .038, EYE.y + .004, -.14, .058, .036, .016);
      }), .15);
      for (const side of [-1, 1]) {
        hard(m, () => m.tube(C.rubber, side * .108, .06, .0, .046, .046, .04, 0, Math.PI / 2, 14), .7);
        m.box(C.rubber, side * .08, .0, -.04, .012, .09, .012, .004, .35);
      }
      hard(m, () => m.box(C.trim, .12, .18, .03, .004, .016, .06, .002), .5);
    });
    kit.marker('Head', [0, .15, .129], [0, .2, 1], [.06, .022]);
    kit.marker('Head', [-.124, .13, .03], [-1, .1, 0], [.05, .02]);
  },
};

export const SUPPLY_PACK: WardrobeItem = {
  id: 'versorgung', slot: 'pack', name: 'Versorgungsrucksack',
  description: 'Großer Tragerahmen mit Munitionskiste und Seitentaschen.',
  build(kit) {
    kit.on('Backpack', (m) => {
      m.box(C.dark, 0, .0, .03, .28, .34, .05, .02);
      hard(m, () => {
        // Ammunition can on the frame.
        m.box(C.plate, 0, .05, .12, .26, .2, .14, .02);
        m.box(C.plateShade, 0, .16, .12, .2, .03, .1, .01);
        m.box(C.edge, 0, .05, .192, .2, .14, .006, .003);
      });
      pouch(m, C.webbing, C.metal, 0, -.12, .12, .24, .1, .1);
      for (const side of [-1, 1]) pouch(m, C.webbing, C.metal, side * .17, -.02, .09, .05, .16, .1);
      hard(m, () => m.box(C.trim, 0, .09, .196, .12, .02, .003, .001), .5);
    }, 'cloth');
    kit.marker('Backpack', [0, .01, .199], [0, 0, 1]);
    kit.anchor('Backpack', 'Backpack', [0, .05, .2]);
  },
};
