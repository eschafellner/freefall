import type { ModelParts } from '../../../ModelParts.ts';
import type { WardrobeItem } from '../Wardrobe.ts';
import { loft, torsoRings, torsoWeights, band } from '../BodyLoft.ts';
import { arcPlate, belt, boot, glove, hard, lit, pouch, suit, toeCap } from './Parts.ts';

/**
 * KR-12 Koloss: over-heavy armour on a load-bearing exoskeleton. Blue-grey steel plates with orange hazard edges, a
 * closed cuirass with a high collar, segmented abdomen, layered pauldrons with neck guards, exoskeleton struts along
 * arms and legs, twin power cells on the lower back and a heavy visor-slit helmet.
 */
const C = {
  suit: 0x2c3137,
  panel: 0x383f46,
  dark: 0x181b1e,
  plate: 0x62707e,
  plateShade: 0x515e6b,
  plateDark: 0x3b444d,
  edge: 0xa6b2bc,
  trim: 0xd9772c,
  strut: 0x9ba2a8,
  joint: 0x5f676e,
  strap: 0x1f2326,
  rubber: 0x16191b,
  glow: 0x7fd3ff,
  glass: 0x2e2418,
  eye: 0xff6040,
};


/** Exoskeleton strut: a rod with end caps between two points of one bone (bone-local). */
function strut(m: ModelParts, from: readonly [number, number, number], to: readonly [number, number, number], radius = .011): void {
  hard(m, () => {
    m.segment(C.strut, from, to, radius, radius * .85, 8, false);
    m.oval(C.joint, ...from, radius * 3.2, radius * 3.2, radius * 3.2);
    m.oval(C.joint, ...to, radius * 2.6, radius * 2.6, radius * 2.6);
  }, .45);
}

export const KR12_ARMOR: WardrobeItem = {
  id: 'kr12', slot: 'armor', name: 'KR-12 Koloss', weight: 'ueberschwer',
  description: 'Überschwere Panzerung auf einem Stützexoskelett.',
  build(kit) {
    suit(kit, { fabric: C.suit, panel: C.panel, dark: C.dark, padding: C.strap, bulk: .014 });
    // Three abdomen lames that flex with the spine.
    kit.skin(torsoWeights, (m) => {
      for (const [from, to] of [[1.0, 1.055], [1.06, 1.115], [1.12, 1.18]] as const) {
        m.custom(loft(band(torsoRings(.014), from, to, .036, 2, 3), 22), C.plateShade, false);
        m.custom(loft(band(torsoRings(.014), to - .007, to, .039, 1, 3), 22), C.trim, false);
      }
    }, 'plate');
    belt(kit, C.strap, .95, 1.0, .03);
    kit.on('UpperChest', (m) => {
      hard(m, () => {
        // Cuirass: breastplate with keel and shoulder wings, back plate, high collar.
        m.box(C.plate, 0, -.025, -.182, .37, .29, .07, .04, -.08);
        m.box(C.plateShade, 0, -.01, -.218, .07, .25, .024, .01, -.08);
        for (const side of [-1, 1]) {
          m.box(C.plate, side * .15, .06, -.16, .12, .12, .06, .025, -.2, side * -.35);
          m.box(C.plateShade, side * .205, -.03, -.03, .05, .24, .24, .02);
        }
        m.box(C.trim, 0, -.168, -.196, .32, .018, .034, .006, -.08);
        m.box(C.plate, 0, -.005, .148, .35, .3, .06, .035, .06);
        m.custom(loft([
          { y: .09, rx: .165, front: .19, back: .155, n: 2.7 },
          { y: .16, rx: .145, front: .17, back: .138, n: 2.7 },
          { y: .225, rx: .124, front: .142, back: .124, n: 2.5 },
        ], 22), C.plate, false);
        m.custom(loft([
          { y: .22, rx: .128, front: .146, back: .128, n: 2.5 },
          { y: .233, rx: .124, front: .142, back: .124, n: 2.5 },
        ], 22), C.trim, false);
        // Exoskeleton spine up the back plate.
        m.box(C.strut, 0, .0, .184, .03, .26, .02, .008);
        for (const y of [-.1, .0, .1]) m.box(C.joint, 0, y, .19, .06, .022, .018, .006);
      });
      lit(m, 1.4, () => m.box(C.glow, -.11, .08, -.22, .014, .014, .004, .002));
    });
    kit.on('Chest', (m) => {
      // Twin power cells on the lower back with glowing charge strips.
      hard(m, () => {
        for (const side of [-1, 1]) {
          m.tube(C.plateDark, side * .085, -.07, .145, .042, .042, .14, 0, 0, 14);
          m.tube(C.edge, side * .085, .005, .145, .03, .036, .018, 0, 0, 12);
        }
        m.box(C.strut, 0, -.07, .12, .16, .03, .03, .008);
      }, .4);
      lit(m, 1.6, () => { for (const side of [-1, 1]) m.box(C.glow, side * .085, -.07, .19, .012, .09, .004, .002); });
    });
    kit.on('Hips', (m) => {
      hard(m, () => {
        m.box(C.plate, 0, -.045, -.14, .2, .14, .034, .014, .14);
        m.box(C.trim, 0, -.11, -.13, .18, .014, .034, .004, .14);
        m.box(C.plate, 0, -.035, .145, .25, .13, .034, .014, -.12);
        // Hip joints of the exoskeleton.
        for (const side of [-1, 1]) m.tube(C.joint, side * .2, -.04, 0, .035, .035, .03, 0, Math.PI / 2, 14);
      });
      pouch(m, C.plateDark, C.edge, -.2, .02, .05, .065, .1, .085, 0, .12);
    });
    kit.anchor('SecondaryWeapon', 'Hips', [.24, -.13, .06]);
    // Layered pauldrons: a broad cap, three lames down the arm and a neck guard standing on the cap.
    kit.both('Pauldron', (m, side) => {
      hard(m, () => {
        arcPlate(m, C.plate, { side, at: [side * -.004, .0, .006], radius: .148, ry: .1, from: 1.9, to: -.3, depth: .122, taper: .54, thickness: .02 });
        arcPlate(m, C.trim, { side, at: [side * -.004, .0, .006], radius: .1515, ry: .1025, from: -.16, to: -.28, depth: .115, taper: .52, thickness: .006 });
        arcPlate(m, C.plateShade, { side, at: [side * .016, -.046, .006], radius: .138, ry: .1, from: .3, to: -.7, depth: .114, taper: .48, thickness: .018 });
        arcPlate(m, C.plateDark, { side, at: [side * .026, -.086, .006], radius: .128, ry: .095, from: -.25, to: -1.05, depth: .105, taper: .46, thickness: .016 });
        arcPlate(m, C.plateShade, { side, at: [side * .032, -.12, .006], radius: .118, ry: .088, from: -.6, to: -1.25, depth: .096, taper: .34, thickness: .015 });
        // Neck guard standing on the inner edge of the cap.
        m.box(C.plate, side * -.045, .118, .006, .018, .085, .2, .008, 0, side * .3);
        m.box(C.trim, side * -.058, .158, .006, .008, .01, .18, .003, 0, side * .3);
      });
    });
    kit.marker('LeftPauldron', [-.137, .034, .006], [-.88, .48, 0], [.075, .055]);
    kit.marker('RightPauldron', [.137, .034, .006], [.88, .48, 0], [.075, .055]);
    kit.both('UpperArm', (m, side) => {
      hard(m, () => {
        m.box(C.plate, side * .066, -.17, .0, .034, .15, .12, .014);
        m.box(C.plateShade, side * .052, -.17, -.06, .08, .13, .022, .01, 0, 0, side * -.4);
      });
      strut(m, [side * .095, -.06, .03], [side * .085, -.27, .035]);
    });
    kit.both('LowerArm', (m, side) => {
      hard(m, () => {
        arcPlate(m, C.plate, { side, at: [side * .004, .004, .008], radius: .07, ry: .072, from: .2, to: 2.95, depth: .056, taper: .32, thickness: .017, pitch: Math.PI / 2 });
        m.box(C.plateShade, side * .072, .0, .014, .016, .08, .09, .006, 0, side * .1);
        m.box(C.plate, side * .03, -.12, .006, .056, .19, .108, .018, 0, side * .04);
        m.box(C.trim, side * .06, -.05, .006, .006, .022, .09, .002);
      });
      strut(m, [side * .07, .0, .03], [side * .062, -.2, .025]);
    });
    kit.both('Hand', (m, side) => glove(m, side, { color: C.plateDark, palm: C.dark, knuckle: C.plate, cuff: C.plateShade, gauntlet: .045 }));
    kit.both('UpperLeg', (m, side) => {
      hard(m, () => {
        m.box(C.plate, side * .01, -.19, -.108, .15, .26, .034, .016, .06);
        m.box(C.plateShade, side * .092, -.19, -.025, .034, .24, .14, .014, 0, 0, side * .2);
        m.box(C.trim, side * .01, -.315, -.112, .13, .014, .036, .004, .06);
      });
      strut(m, [side * .118, -.02, .0], [side * .112, -.4, .0], .013);
    });
    kit.both('Tasset', (m, side) => {
      hard(m, () => {
        m.box(C.plate, side * .065, -.11, -.065, .15, .18, .03, .014, .1, side * -.15, side * -.5);
        m.box(C.trim, side * .065, -.19, -.074, .13, .012, .034, .004, .1, side * -.15, side * -.5);
      });
    });
    kit.both('LowerLeg', (m, side) => {
      hard(m, () => {
        arcPlate(m, C.plate, { at: [0, -.004, -.01], radius: .104, ry: .108, from: .25, to: 2.89, depth: .068, taper: .34, thickness: .022, pitch: -Math.PI / 2 });
        arcPlate(m, C.plateShade, { at: [0, .074, -.008], radius: .11, ry: .11, from: .5, to: 2.64, depth: .028, taper: .1, thickness: .015, pitch: -Math.PI / 2 - .2 });
        m.box(C.plateShade, 0, -.004, -.116, .024, .11, .018, .006);
        m.box(C.trim, 0, -.055, -.11, .08, .016, .012, .004, -.2);
        m.box(C.plate, 0, -.2, -.076, .13, .26, .046, .018, -.04);
        m.box(C.plateShade, 0, -.2, .05, .11, .22, .036, .014, .06);
        m.tube(C.joint, side * .09, .0, .0, .04, .04, .03, 0, Math.PI / 2, 14);
      });
      strut(m, [side * .095, -.01, .0], [side * .085, -.36, .02], .013);
    });
    const shoe = { color: C.dark, sole: 0x101213, cap: C.plateShade, trim: C.strap, shaft: C.plateDark, scale: 1.24 };
    kit.both('Foot', (m) => boot(m, shoe));
    kit.both('Toes', (m) => toeCap(m, shoe));
  },
};

export const KR12_HELMET: WardrobeItem = {
  id: 'kr12-helm', slot: 'helmet', name: 'KR-12 Kolosshelm',
  description: 'Schwerer Helm mit Sehschlitz, Sensorpaar und Kieferpanzer.',
  build(kit) {
    kit.on('Head', (m) => {
      hard(m, () => {
        m.custom(loft([
          { y: -.07, rx: .12, front: .14, back: .145, n: 3.3, shade: .8 },
          { y: -.025, rx: .14, front: .16, back: .158, n: 3.5 },
          { y: .045, rx: .146, front: .164, back: .16, n: 3.5 },
          { y: .068, rx: .146, front: .15, back: .16, n: 3.4, shade: .8 },
          { y: .086, rx: .147, front: .15, back: .161, n: 3.4, shade: .8 },
          { y: .104, rx: .149, front: .178, back: .162, n: 3.3 },
          { y: .165, rx: .14, front: .16, back: .154, n: 3.1 },
          { y: .215, rx: .112, front: .122, back: .122, n: 2.7 },
        ].map((ring) => ({ ...ring, z: -.012 })), 24, { top: .04, bottom: .01 }), C.plate, false);
        // Crest plate, jaw armour and the two sensor lenses over the slit.
        m.box(C.plateShade, 0, .24, -.01, .05, .03, .26, .012, -.06);
        m.box(C.trim, 0, .255, -.01, .012, .012, .24, .004, -.06);
        for (const side of [-1, 1]) {
          m.box(C.plateShade, side * .125, -.01, -.085, .05, .13, .11, .016, .05, 0, side * .38);
        }
        for (const y of [-.04, -.022, -.004]) m.box(C.rubber, 0, y, -.186, .07, .007, .012, .002, .14);
        // Brow visor over the slit, layered neck guard at the back and comms modules.
        arcPlate(m, C.plateShade, { at: [0, .112, -.012], radius: .16, ry: .19, from: .3, to: 2.84, depth: .016, taper: .05, thickness: .016, pitch: -Math.PI / 2 });
        for (const side of [-1, 1]) {
          m.tube(C.plateDark, side * .155, .045, .012, .05, .054, .032, 0, Math.PI / 2, 16);
          m.box(C.trim, side * .168, .045, .012, .01, .055, .016, .003);
        }
        arcPlate(m, C.plateShade, { at: [0, -.045, -.004], radius: .152, ry: .168, from: -.15, to: -2.99, depth: .024, taper: .05, thickness: .015, pitch: -Math.PI / 2 + .25 });
        arcPlate(m, C.plateDark, { at: [0, -.087, .008], radius: .148, ry: .166, from: -.35, to: -2.79, depth: .022, taper: .05, thickness: .014, pitch: -Math.PI / 2 + .4 });
      });
      hard(m, () => lit(m, .3, () => {
        m.custom(loft([
          { y: .07, rx: .136, front: .154, back: .1, n: 3.4 },
          { y: .084, rx: .136, front: .154, back: .1, n: 3.4 },
        ].map((ring) => ({ ...ring, z: -.012 })), 24), C.glass, false);
      }), .1);
      // Sensor pod on the right of the brow: a housing with one lit lens and a small aux lens.
      hard(m, () => {
        m.box(C.plateDark, .148, .118, -.07, .034, .04, .07, .01);
        m.tube(C.joint, .148, .118, -.108, .016, .018, .014, Math.PI / 2, 0, 12);
      });
      hard(m, () => lit(m, 1.2, () => {
        m.oval(C.eye, .148, .118, -.116, .018, .018, .006);
        m.oval(C.eye, .148, .095, -.1, .008, .008, .004);
      }), .1);
    });
    kit.marker('Head', [0, .13, .154], [0, .06, 1], [.07, .024]);
    kit.marker('Head', [.148, .14, .02], [1, .1, 0], [.06, .022]);
  },
};
