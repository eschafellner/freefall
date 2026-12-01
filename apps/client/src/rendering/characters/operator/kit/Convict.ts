import { BODY } from '../OperatorSkeleton.ts';
import type { PieceKit, WardrobeItem } from '../Wardrobe.ts';
import type { ModelParts } from '../../../ModelParts.ts';
import { armRings, armWeights, band, legRings, legWeights, loft } from '../BodyLoft.ts';
import { belt, boot, glove, hard, lit, pouch, suit, toeCap } from './Parts.ts';

/**
 * Convicts: prison overall with reflective bands, custody collar and wrist cuffs, scrap armour and a duffel. Every
 * convict wears the same overall; vest and headgear differ, so the squad of four reads as individuals:
 *
 *   - `gewahrsam`: mismatched scrap plates strapped over the chest.
 *   - `gewahrsam-weste`: a welded plate vest with magazine pouches.
 *   - Heads: hood with respirator, knit cap with bandana, a dented surplus helmet with a slit visor, and a shaved head
 *     with headset and half mask.
 */
const C = {
  overall: 0xb4592a,
  overallDark: 0x8f4422,
  panel: 0xa85226,
  band: 0xd9d2a2,
  plate: 0x5d625e,
  plateLight: 0x737870,
  rust: 0x6e5a48,
  strap: 0x2b2926,
  webbing: 0x4a4636,
  tape: 0x8d8e86,
  hood: 0x6b665a,
  glove: 0x8b7a58,
  boot: 0x3d3129,
  steel: 0x4d5255,
  fastener: 0x90917e,
  canvas: 0x5e5a46,
  skin: 0x9c7a62,
  skinShade: 0x7d5f4b,
  amber: 0xffa24a,
  rubber: 0x262b2b,
  knit: 0x3c4238,
  bandana: 0x6d2e25,
  olive: 0x585c48,
  lens: 0x5f6d63,
};

type ConvictVest = 'straps' | 'vest';

/** Overall, belt, gloves, boots and the custody hardware every convict wears. */
function overall(kit: PieceKit): void {
  suit(kit, { fabric: C.overall, panel: C.panel, dark: C.overallDark, bands: C.band, padding: C.overallDark });
  belt(kit, C.strap, .99, 1.025, .008);
  for (const side of [-1, 1] as const) {
    // Grey duct tape patched over the left sleeve and the right thigh: field repairs on a worn overall.
    if (side < 0) {
      const arm = armRings(0).map((ring) => ({ ...ring, x: side * BODY.shoulderWidth }));
      kit.skin(armWeights(side), (m) => m.custom(loft(band(arm, 1.255, 1.29, .007, 1), 14), C.tape, false));
    } else {
      const leg = legRings(0).map((ring) => ({ ...ring, x: side * BODY.hipWidth }));
      kit.skin(legWeights(side), (m) => {
        m.custom(loft(band(leg, .72, .755, .008, 1), 16), C.tape, false);
        m.custom(loft(band(leg, .765, .785, .008, 1), 16), C.tape, false);
      });
    }
  }
  kit.on('Hips', (m) => pouch(m, 0x8c4a24, C.fastener, .17, -.01, -.03, .05, .09, .08), 'cloth');
  kit.anchor('SecondaryWeapon', 'Hips', [.205, -.13, .04]);
  // Steel custody cuffs on both wrists with their status light; the chain was cut for the deployment.
  kit.both('LowerArm', (m, side) => {
    m.box(C.strap, 0, -.14, 0, .1, .02, .1, .006);
    hard(m, () => {
      m.tube(C.steel, 0, -.232, 0, .049, .051, .032, 0, 0, 14);
      m.box(C.steel, side * .052, -.232, 0, .014, .022, .022, .004);
      m.box(C.steel, side * .066, -.232, 0, .02, .01, .01, .002);
    }, .42);
    lit(m, 1.6, () => m.box(C.amber, 0, -.232, -.051, .016, .01, .006, .002));
  });
  kit.both('Hand', (m, side) => glove(m, side, { color: C.glove, palm: 0x7a6a4c, cuff: 0x6f6046 }), 'cloth');
  kit.both('LowerLeg', (m, side) => {
    hard(m, () => {
      // Knee cap cut from a plate and a shin guard below it.
      m.oval(side < 0 ? C.rust : C.plate, 0, -.005, -.06, .11, .1, .06);
      m.box(side < 0 ? C.plate : C.rust, 0, -.14, -.056, .08, .14, .022, .008, -.04);
    }, .6);
    m.box(C.strap, 0, -.05, -.01, .13, .02, .13, .006);
    m.box(C.strap, 0, -.19, -.005, .12, .02, .12, .006);
  });
  const shoe = { color: C.boot, sole: 0x2a221c, cap: 0x4a3a2e, trim: 0x6d5f4f };
  kit.both('Foot', (m) => boot(m, shoe), 'cloth');
  kit.both('Toes', (m) => toeCap(m, shoe), 'cloth');
}

/** Stencilled inmate number on the chest: a pale patch with dark digits. */
function numberPatch(m: ModelParts, x: number, y: number, z: number, pitch: number): void {
  m.box(C.band, x, y, z, .07, .036, .006, .002, pitch);
  for (const [dx, w] of [[-.022, .008], [-.009, .01], [.005, .008], [.02, .012]] as const) {
    m.box(0x2a2620, x + dx, y, z - .004, w, .022, .003, 0, pitch);
  }
}

function plates(kit: PieceKit, vest: ConvictVest): void {
  kit.on('UpperChest', (m) => {
    // Overall zip.
    m.box(0x2f2f2b, 0, -.04, -.134, .018, .2, .01, .004, -.06);
    if (vest === 'straps') {
      // Mismatched scrap plates strapped over the chest and back.
      hard(m, () => {
        m.box(C.plate, -.07, .0, -.158, .17, .15, .03, .02, -.1, .07);
        m.box(C.rust, .075, -.045, -.152, .15, .17, .028, .018, -.08, -.1);
        m.box(C.plate, 0, -.01, .128, .27, .2, .03, .02, .06);
      }, .55);
      for (const [x, y, roll] of [[-.02, .02, .62], [.02, -.08, -.55]] as const) m.box(C.strap, x, y, -.176, .4, .028, .012, .005, -.08, roll);
      for (const side of [-1, 1]) {
        m.box(C.strap, side * .11, .12, -.005, .045, .03, .27, .008);
        hard(m, () => m.box(C.fastener, side * .15, -.06, -.17, .022, .022, .01, .004), .45);
      }
      numberPatch(m, .075, .055, -.14, -.12);
    } else {
      // Welded plate vest: one wide front plate with a bent lip, a back plate, webbing straps over the shoulders.
      hard(m, () => {
        m.box(C.plateLight, 0, -.03, -.162, .3, .22, .035, .022, -.09);
        m.box(C.plate, 0, .085, -.15, .22, .03, .03, .01, -.35);
        m.box(C.plate, 0, -.01, .13, .3, .23, .035, .02, .06);
        for (const x of [-.11, -.04, .04, .11]) m.box(C.rust, x, -.14, -.172, .012, .012, .008, .002);
        for (const side of [-1, 1]) m.box(C.rust, side * .148, -.03, -.166, .01, .2, .01, .003, -.09);
      }, .5);
      for (const side of [-1, 1]) {
        m.box(C.webbing, side * .1, .13, -.01, .05, .03, .29, .008);
        m.box(C.webbing, side * .175, -.05, -.01, .04, .16, .24, .01);
      }
      // Three magazine pouches across the belly of the vest.
      for (const x of [-.075, 0, .075]) pouch(m, C.webbing, C.fastener, x, -.1, -.19, .062, .085, .034, -.09);
      numberPatch(m, -.07, .03, -.183, -.09);
    }
  });
  kit.both('Pauldron', (m, side) => hard(m, () => {
    m.box(side < 0 ? C.rust : C.plate, side * .05, .01, .0, .08, .03, .12, .012, 0, side * -.4);
    if (vest === 'vest') m.box(C.plate, side * .075, -.03, .0, .06, .025, .1, .01, 0, side * -.75);
  }, .6));
  kit.marker('LeftPauldron', [-.098, -.03, .01], [-1, .3, 0]);
}

function convictArmor(id: string, name: string, vest: ConvictVest): WardrobeItem {
  return {
    id, slot: 'armor', name, weight: 'leicht',
    build(kit) {
      overall(kit);
      plates(kit, vest);
    },
  };
}

export const CONVICT_ARMOR = convictArmor('gewahrsam', 'Gewahrsamsoverall', 'straps');
export const CONVICT_VEST = convictArmor('gewahrsam-weste', 'Gewahrsamsoverall mit Plattenweste', 'vest');

/** Custody collar with its status light: part of every convict head. */
function collar(kit: PieceKit): void {
  kit.on('Neck', (m) => {
    hard(m, () => {
      m.tube(C.steel, 0, .01, .0, .078, .078, .032, 0, 0, 16);
      m.box(C.steel, 0, .01, -.078, .03, .026, .014, .004);
    }, .45);
    lit(m, 1.6, () => m.box(C.amber, 0, .01, -.086, .02, .012, .006, .002));
  });
}

/** Bare face: eye sockets, brow, nose and ears on the head oval. */
function face(m: ModelParts, brows = true): void {
  m.oval(C.skin, 0, .08, -.008, .17, .21, .185);
  for (const side of [-1, 1]) {
    m.oval(C.skinShade, side * .034, .098, -.088, .036, .02, .02);
    m.oval(0x1f1a16, side * .034, .098, -.096, .014, .01, .006);
    if (brows) m.box(0x3a2c22, side * .034, .115, -.094, .036, .008, .01, .003, 0, side * -.12);
    m.oval(C.skin, side * .086, .08, .0, .022, .05, .032);
  }
  m.box(C.skin, 0, .075, -.1, .022, .045, .024, .008, .25);
}

function respirator(m: ModelParts, twin: boolean): void {
  hard(m, () => {
    m.oval(0x2c2f2d, 0, .035, -.09, .118, .1, .09);
    if (twin) for (const side of [-1, 1]) m.tube(0x3e4340, side * .058, .022, -.112, .026, .028, .04, Math.PI / 2, side * .5);
    else m.tube(0x3e4340, 0, .015, -.13, .03, .032, .04, Math.PI / 2);
    m.box(C.strap, 0, .055, .0, .175, .016, .17, .006);
  }, .45);
}

export const CONVICT_HOOD: WardrobeItem = {
  id: 'gewahrsam-haube', slot: 'helmet', name: 'Gewahrsamshaube',
  build(kit) {
    kit.on('Head', (m) => {
      m.oval(C.skin, 0, .08, -.008, .17, .21, .185);
      // Hood, respirator with twin filters and cheap goggles.
      m.oval(C.hood, 0, .1, .02, .225, .25, .235);
      m.box(C.hood, 0, .02, .05, .19, .12, .16, .05);
      respirator(m, true);
      hard(m, () => {
        m.box(C.rubber, 0, .102, -.1, .15, .038, .03, .012);
        for (const side of [-1, 1]) m.oval(C.lens, side * .038, .103, -.114, .044, .03, .012);
      }, .45);
      // Stencilled number band across the forehead of the hood.
      m.box(C.band, 0, .155, -.098, .09, .022, .01, .003, -.3);
    }, 'cloth');
    collar(kit);
  },
};

export const CONVICT_CAP: WardrobeItem = {
  id: 'gewahrsam-muetze', slot: 'helmet', name: 'Strickmütze mit Halstuch',
  build(kit) {
    kit.on('Head', (m) => {
      face(m);
      // Knit cap with a rolled cuff, goggles pushed up onto it.
      m.dome(C.knit, 0, .118, -.008, .186, .23, .2, .5);
      m.tube(0x434b3e, 0, .126, -.008, .095, .096, .03, 0, 0, 16);
      hard(m, () => {
        m.box(C.rubber, 0, .175, -.078, .11, .026, .03, .01, -.7);
        for (const side of [-1, 1]) m.tube(C.lens, side * .028, .178, -.09, .014, .014, .008, Math.PI / 2 - .7, 0, 10);
      }, .4);
      // Bandana tied over mouth and nose, its tip hanging onto the collar.
      m.oval(C.bandana, 0, .032, -.02, .182, .094, .18);
      m.box(C.bandana, 0, -.01, -.088, .07, .045, .016, .006, .25);
    }, 'cloth');
    collar(kit);
  },
};

export const CONVICT_SCRAP_HELMET: WardrobeItem = {
  id: 'gewahrsam-schrotthelm', slot: 'helmet', name: 'Schrotthelm',
  build(kit) {
    kit.on('Head', (m) => {
      m.oval(C.skin, 0, .08, -.008, .17, .21, .185);
      respirator(m, true);
      hard(m, () => {
        // Dented surplus shell, a slit visor welded from a cut plate and a row of weld beads.
        m.dome(C.olive, 0, .075, -.006, .25, .27, .262, .56, 0, 0, 16);
        m.box(C.rust, 0, .098, -.13, .19, .065, .02, .006, .18);
        m.box(0x121414, 0, .1, -.142, .13, .011, .006, 0, .18);
        for (let i = -3; i <= 3; i++) m.box(0x83776a, i * .026, .133, -.122, .01, .008, .008, 0, .18);
        for (const side of [-1, 1]) m.box(C.steel, side * .1, .1, -.09, .02, .04, .03, .006);
      }, .55);
      m.box(C.strap, 0, .0, .0, .19, .014, .02, .005);
    }, 'cloth');
    collar(kit);
  },
};

export const CONVICT_HEADSET: WardrobeItem = {
  id: 'gewahrsam-headset', slot: 'helmet', name: 'Funkbügel und Halbmaske',
  build(kit) {
    kit.on('Head', (m) => {
      face(m);
      // Shaved scalp with a darker stubble cap and a scar over the left brow.
      m.dome(0x6f5848, 0, .085, -.008, .176, .216, .19, .45);
      m.box(0xb58d74, -.05, .13, -.09, .006, .03, .004, 0, .3, .5);
      respirator(m, false);
      hard(m, () => {
        // Headset: band over the crown, ear cups, a boom microphone.
        m.box(C.rubber, 0, .19, .0, .1, .014, .026, .005);
        for (const side of [-1, 1]) {
          m.box(C.rubber, side * .07, .175, .0, .06, .014, .026, .005, 0, side * -.55);
          m.box(C.rubber, side * .093, .13, .0, .014, .07, .026, .005, 0, side * .12);
          m.tube(C.rubber, side * .095, .08, .0, .042, .042, .03, 0, Math.PI / 2, 14);
        }
        m.tube(C.steel, .1, .06, -.04, .004, .004, .1, Math.PI / 2 - .3, 0, 6);
      }, .45);
      lit(m, 1.4, () => m.box(0x7dff9a, .112, .09, .0, .006, .012, .012, .002));
    }, 'cloth');
    collar(kit);
  },
};

export const CONVICT_DUFFEL: WardrobeItem = {
  id: 'seesack', slot: 'pack', name: 'Seesack',
  build(kit) {
    kit.on('Backpack', (m) => {
      // Canvas duffel strapped across the back; the rear face stays where the stencil expects it.
      m.capsule(C.canvas, 0, .0, .085, .085, .3, 0, Math.PI / 2);
      for (const x of [-.08, .08]) m.box(C.strap, x, .0, .085, .022, .18, .18, .006);
      m.box(C.canvas, 0, .0, .145, .2, .12, .03, .02);
      // Bedroll lashed on top.
      m.capsule(0x4f4b3c, 0, .1, .07, .04, .26, 0, Math.PI / 2);
    }, 'cloth');
    kit.anchor('Backpack', 'Backpack', [0, .0, .14]);
  },
};
