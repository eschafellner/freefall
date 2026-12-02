import type { WardrobeItem } from '../Wardrobe.ts';
import { loft, torsoRings, torsoWeights, band } from '../BodyLoft.ts';
import { arcPlate, belt, boot, glove, hard, lit, pouch, suit, toeCap } from './Parts.ts';

/**
 * BW-9 Bollwerk: heavy assault armour. Gunmetal plates with hazard-yellow edges over a padded suit: a high gorget,
 * segmented abdomen, triple pauldrons, rerebraces, gauntlets, cuisses, knee cops and full greaves.
 */
const C = {
  suit: 0x34383a,
  panel: 0x3f4446,
  dark: 0x1b1d1e,
  plate: 0x6f7771,
  plateShade: 0x5c635e,
  plateDark: 0x444a47,
  edge: 0x9fa69e,
  trim: 0xd5ad3a,
  webbing: 0x3b3d38,
  strap: 0x222526,
  rubber: 0x1a1c1c,
  metal: 0x8a8c86,
  glass: 0x3a2a1c,
  light: 0xffb15a,
};


export const BW9_ARMOR: WardrobeItem = {
  id: 'bw9', slot: 'armor', name: 'BW-9 Bollwerk', weight: 'schwer',
  description: 'Schwere Sturmpanzerung mit Halsberge, Bauchschienen, Dreifach-Schulterschalen und Beinschienen.',
  build(kit) {
    suit(kit, { fabric: C.suit, panel: C.panel, dark: C.dark, padding: C.strap, bulk: .008 });
    // Segmented abdomen plates as skinned bands, so they flex with the spine.
    kit.skin(torsoWeights, (m) => {
      for (const [from, to] of [[1.05, 1.11], [1.115, 1.175]] as const) {
        m.custom(loft(band(torsoRings(.008), from, to, .03, 2, 3), 22), C.plateShade, false);
        m.custom(loft(band(torsoRings(.008), to - .008, to, .033, 1, 3), 22), C.trim, false);
      }
    }, 'plate');
    belt(kit, C.strap, .97, 1.04, .02);
    kit.on('UpperChest', (m) => {
      hard(m, () => {
        // Breastplate with a raised keel, back plate and a high gorget round the neck.
        m.box(C.plate, 0, -.02, -.175, .34, .27, .058, .035, -.08);
        m.box(C.plateShade, 0, -.01, -.205, .06, .23, .02, .008, -.08);
        m.box(C.trim, 0, -.152, -.188, .3, .016, .03, .006, -.08);
        m.box(C.plate, 0, .0, .14, .33, .28, .05, .03, .06);
        m.custom(loft([
          { y: .1, rx: .15, front: .17, back: .14, n: 2.6 },
          { y: .15, rx: .13, front: .15, back: .125, n: 2.6 },
          { y: .2, rx: .112, front: .126, back: .112, n: 2.4 },
        ].map((ring) => ({ ...ring, z: .0 })), 22), C.plate, false);
        m.custom(loft([
          { y: .196, rx: .116, front: .13, back: .116, n: 2.4 },
          { y: .208, rx: .112, front: .126, back: .112, n: 2.4 },
        ], 22), C.trim, false);
      });
      for (const side of [-1, 1]) m.box(C.webbing, side * .2, -.03, -.01, .04, .2, .22, .014);
      lit(m, 1.3, () => m.box(C.light, -.1, .07, -.214, .012, .012, .004, .002));
    });
    kit.on('Hips', (m) => {
      hard(m, () => {
        m.box(C.plate, 0, -.04, -.13, .18, .12, .03, .012, .14);
        m.box(C.trim, 0, -.095, -.122, .16, .014, .03, .004, .14);
        m.box(C.plate, 0, -.03, .135, .22, .11, .03, .012, -.12);
      });
      pouch(m, C.webbing, C.metal, -.19, .01, .03, .065, .1, .085, 0, .12);
    });
    kit.anchor('SecondaryWeapon', 'Hips', [.225, -.13, .05]);
    // Triple pauldron: an open cap over the shoulder and two lames stepping down the outside of the arm.
    kit.both('Pauldron', (m, side) => {
      hard(m, () => {
        arcPlate(m, C.plate, { side, at: [side * -.005, -.004, .004], radius: .132, ry: .092, from: 1.85, to: -.32, depth: .112, taper: .54, thickness: .018 });
        arcPlate(m, C.trim, { side, at: [side * -.005, -.004, .004], radius: .1355, ry: .0945, from: -.17, to: -.3, depth: .105, taper: .52, thickness: .006 });
        arcPlate(m, C.plateShade, { side, at: [side * .014, -.044, .004], radius: .124, ry: .094, from: .3, to: -.72, depth: .104, taper: .48, thickness: .016 });
        arcPlate(m, C.plateDark, { side, at: [side * .024, -.082, .004], radius: .115, ry: .09, from: -.28, to: -1.08, depth: .096, taper: .46, thickness: .015 });
        // Rivets along the cap, set on its surface.
        for (const z of [-.06, 0, .06]) {
          const shrink = 1 - .54 * (z / .112) ** 2;
          m.oval(C.metal, side * (-.005 + .132 * Math.cos(.62) * shrink), -.004 + .092 * Math.sin(.62) * shrink, z + .004, .012, .012, .012);
        }
      });
    });
    kit.marker('LeftPauldron', [-.122, .03, .004], [-.88, .48, 0], [.07, .05]);
    kit.marker('RightPauldron', [.122, .03, .004], [.88, .48, 0], [.07, .05]);
    kit.both('UpperArm', (m, side) => {
      hard(m, () => {
        m.box(C.plate, side * .062, -.18, .0, .03, .13, .11, .012);
        m.box(C.plateShade, side * .05, -.18, -.055, .07, .12, .02, .008, 0, 0, side * -.4);
      });
    });
    kit.both('LowerArm', (m, side) => {
      hard(m, () => {
        // Elbow cop wrapped round the back of the joint with a fan on the outside.
        arcPlate(m, C.plate, { side, at: [side * .004, .004, .006], radius: .064, ry: .066, from: .2, to: 2.95, depth: .05, taper: .32, thickness: .015, pitch: Math.PI / 2 });
        m.box(C.plateShade, side * .066, .0, .012, .014, .07, .08, .006, 0, side * .1);
        m.box(C.plate, side * .028, -.12, .006, .05, .18, .1, .016, 0, side * .04);
        m.box(C.trim, side * .055, -.04, .006, .006, .02, .08, .002);
      });
    });
    kit.both('Hand', (m, side) => glove(m, side, { color: C.dark, palm: 0x2a2c2c, knuckle: C.plate, cuff: C.plateShade, gauntlet: .03 }));
    kit.both('UpperLeg', (m, side) => {
      hard(m, () => {
        // Cuisse over the front and outside of the thigh.
        m.box(C.plate, side * .01, -.2, -.102, .14, .22, .03, .014, .06);
        m.box(C.plateShade, side * .085, -.2, -.03, .03, .2, .12, .012, 0, 0, side * .2);
      });
      m.box(C.strap, 0, -.31, 0, .2, .022, .21, .008);
    });
    kit.both('Tasset', (m, side) => {
      hard(m, () => {
        m.box(C.plate, side * .06, -.1, -.06, .14, .16, .026, .012, .1, side * -.15, side * -.5);
        m.box(C.trim, side * .06, -.175, -.068, .12, .012, .03, .004, .1, side * -.15, side * -.5);
      });
    });
    kit.both('LowerLeg', (m) => {
      hard(m, () => {
        // Knee cop wrapped round the front of the knee, a lame above it and a raised ridge.
        arcPlate(m, C.plate, { at: [0, -.004, -.008], radius: .094, ry: .098, from: .25, to: 2.89, depth: .062, taper: .34, thickness: .02, pitch: -Math.PI / 2 });
        arcPlate(m, C.plateShade, { at: [0, .07, -.006], radius: .1, ry: .1, from: .5, to: 2.64, depth: .026, taper: .1, thickness: .014, pitch: -Math.PI / 2 - .2 });
        m.box(C.plateShade, 0, -.004, -.104, .022, .1, .016, .006);
        m.box(C.trim, 0, -.05, -.1, .07, .014, .012, .004, -.2);
        m.box(C.plate, 0, -.2, -.07, .115, .24, .04, .016, -.04);
        m.box(C.plateShade, 0, -.2, .045, .1, .2, .03, .012, .06);
      });
    });
    const shoe = { color: C.dark, sole: 0x141515, cap: C.plateShade, trim: C.webbing, shaft: C.plateDark, scale: 1.16 };
    kit.both('Foot', (m) => boot(m, shoe));
    kit.both('Toes', (m) => toeCap(m, shoe));
  },
};

export const BW9_HELMET: WardrobeItem = {
  id: 'bw9-helm', slot: 'helmet', name: 'BW-9 Bollwerkhelm',
  description: 'Schwerer Helm mit schmalem Sehschlitz und verstärkten Wangenplatten.',
  build(kit) {
    kit.on('Head', (m) => {
      hard(m, () => {
        // Squared shell, narrow vision slit under a heavy brow.
        m.custom(loft([
          { y: -.06, rx: .11, front: .13, back: .135, n: 3.2, shade: .8 },
          { y: -.02, rx: .13, front: .15, back: .148, n: 3.4 },
          { y: .05, rx: .138, front: .156, back: .152, n: 3.4 },
          { y: .072, rx: .138, front: .142, back: .152, n: 3.3, shade: .8 },
          { y: .094, rx: .139, front: .142, back: .153, n: 3.3, shade: .8 },
          { y: .112, rx: .141, front: .17, back: .154, n: 3.2 },
          { y: .17, rx: .132, front: .152, back: .146, n: 3 },
          { y: .21, rx: .108, front: .118, back: .118, n: 2.6 },
        ].map((ring) => ({ ...ring, z: -.012 })), 24, { top: .04, bottom: .01 }), C.plate, false);
        m.box(C.plateShade, 0, .23, -.01, .03, .03, .25, .01, -.06);
        for (const side of [-1, 1]) {
          m.box(C.plateShade, side * .118, .0, -.08, .04, .11, .1, .014, .05, 0, side * .4);
          m.box(C.trim, side * .132, .0, -.08, .01, .1, .04, .003, .05, 0, side * .4);
        }
        for (const y of [-.03, -.012, .006]) m.box(C.rubber, 0, y, -.175, .06, .007, .012, .002, .14);
        // Brow visor over the slit, a V-shaped jaw guard, layered neck guard at the back and comms modules.
        arcPlate(m, C.plateShade, { at: [0, .118, -.012], radius: .152, ry: .182, from: .3, to: 2.84, depth: .014, taper: .05, thickness: .014, pitch: -Math.PI / 2 });
        for (const side of [-1, 1]) {
          m.box(C.plateShade, side * .056, -.032, -.152, .08, .068, .02, .008, .14, 0, side * -.5);
          m.tube(C.plateDark, side * .146, .05, .012, .045, .05, .03, 0, Math.PI / 2, 16);
          m.box(C.edge, side * .158, .05, .012, .01, .05, .014, .003);
        }
        m.box(C.plate, 0, -.038, -.176, .022, .056, .018, .006, .14);
        arcPlate(m, C.plateShade, { at: [0, -.035, -.006], radius: .142, ry: .158, from: -.15, to: -2.99, depth: .022, taper: .05, thickness: .014, pitch: -Math.PI / 2 + .25 });
        arcPlate(m, C.plateDark, { at: [0, -.075, .006], radius: .138, ry: .156, from: -.35, to: -2.79, depth: .02, taper: .05, thickness: .013, pitch: -Math.PI / 2 + .4 });
      });
      // Smoked vision slit with a faint glow.
      hard(m, () => lit(m, .28, () => m.custom(loft([
        { y: .074, rx: .128, front: .146, back: .1, n: 3.3 },
        { y: .092, rx: .128, front: .146, back: .1, n: 3.3 },
      ].map((ring) => ({ ...ring, z: -.012 })), 24), C.glass, false)), .1);
    });
    kit.marker('Head', [0, .13, .146], [0, .06, 1], [.07, .024]);
    kit.marker('Head', [.14, .15, .02], [1, .12, 0], [.06, .022]);
  },
};
