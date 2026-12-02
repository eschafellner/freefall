import { BODY } from '../OperatorSkeleton.ts';
import type { PieceKit, WardrobeItem } from '../Wardrobe.ts';
import type { ModelParts } from '../../../ModelParts.ts';
import { armRings, armWeights, band, legRings, legWeights, loft, neckWeights, ringAt, torsoRings, torsoWeights } from '../BodyLoft.ts';
import type { Ring } from '../BodyLoft.ts';
import { belt, boot, glove, hard, lit, pouch, suit, toeCap } from './Parts.ts';

/**
 * Convicts: prison overall with reflective bands, custody collar and wrist cuffs, scrap armour and a duffel. Every
 * convict wears the same overall; vest and headgear differ, so the squad of four reads as individuals:
 *
 *   - `gewahrsam`: mismatched scrap plates strapped over the chest.
 *   - `gewahrsam-weste`: a welded plate vest with magazine pouches.
 *   - Heads: hood with respirator, knit cap with bandana, a dented surplus helmet with a slit visor, and a shaved head
 *     with headset and half mask. Every head sits on the same skull loft (`SKULL`), sized like an operator helmet.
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
  amber: 0xffa24a,
  rubber: 0x262b2b,
  knit: 0x3c4238,
  bandana: 0x6d2e25,
  olive: 0x585c48,
  lens: 0x5f6d63,
};

type ConvictVest = 'straps' | 'vest';
/** The overall sits looser than an operator suit. */
const OVERALL_BULK = .008;

/** Overall, belt, gloves, boots and the custody hardware every convict wears. */
function overall(kit: PieceKit): void {
  // Baggy work overall: a little looser than an operator suit, no quilting; reflective bands stay.
  suit(kit, { fabric: C.overall, panel: C.overall, dark: C.overallDark, bands: C.band, padding: C.overallDark, bulk: OVERALL_BULK });
  kit.skin(torsoWeights, (m) => {
    // Turned-down collar around the neck opening and shoulder yoke seams.
    const torso = torsoRings(OVERALL_BULK);
    m.custom(loft(band(torso, 1.42, 1.452, .012, 2), 22), C.panel, false);
    m.custom(loft(band(torso, 1.36, 1.372, .003, 1), 22), C.overallDark, false);
  });
  belt(kit, C.strap, .99, 1.025, .008 + OVERALL_BULK);
  for (const side of [-1, 1] as const) {
    // Grey duct tape patched over the left sleeve and the right thigh: field repairs on a worn overall.
    if (side < 0) {
      const arm = armRings(OVERALL_BULK).map((ring) => ({ ...ring, x: side * BODY.shoulderWidth }));
      kit.skin(armWeights(side), (m) => m.custom(loft(band(arm, 1.255, 1.29, .007, 1), 14), C.tape, false));
    } else {
      const leg = legRings(OVERALL_BULK).map((ring) => ({ ...ring, x: side * BODY.hipWidth }));
      kit.skin(legWeights(side), (m) => {
        m.custom(loft(band(leg, .72, .755, .008, 1), 16), C.tape, false);
        m.custom(loft(band(leg, .765, .785, .008, 1), 16), C.tape, false);
      });
    }
  }
  kit.on('Hips', (m) => pouch(m, 0x8c4a24, C.fastener, .18, -.01, -.03, .05, .09, .08), 'cloth');
  // Cargo pockets on the outside of both thighs.
  kit.both('UpperLeg', (m, side) => pouch(m, C.panel, C.fastener, side * .106, -.2, -.004, .03, .12, .1, 0, side * .06), 'cloth');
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
      m.dome(side < 0 ? C.rust : C.plate, 0, -.004, -.058, .112, .11, .06, .5, -Math.PI / 2, 0, 12);
      m.box(C.strap, 0, -.004, -.07, .03, .03, .012, .004);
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
  // Shoulder pads hugging the sleeve caps: a scrap plate on the left, a padded canvas pad on the right; the vest adds
  // a second lame below each.
  kit.both('Pauldron', (m, side) => {
    if (side < 0) hard(m, () => {
      m.oval(C.rust, side * .012, .03, .006, .17, .08, .18, 0, side * .36);
      for (const z of [-.055, .055]) m.box(C.fastener, side * .05, .058, z, .014, .012, .014, .004, 0, side * .36);
    }, .6);
    else {
      m.oval(C.canvas, side * .012, .028, .006, .168, .078, .176, 0, side * .36);
      m.box(C.strap, side * .028, .06, .006, .03, .018, .16, .006, 0, side * .36);
    }
    if (vest === 'vest') hard(m, () => m.oval(C.plate, side * .062, -.012, .006, .11, .045, .16, 0, side * .9), .6);
  });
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

/**
 * Head of a bare-headed convict in Head-bone space (origin at the bone, −Z forward). Sized like the operator helmets
 * so a bare head does not shrink next to a helmeted one: chin just above the custody collar, crown at about 1.77 m.
 */
const SKULL: readonly Ring[] = [
  { y: -.066, rx: .026, front: .022, back: .018, z: -.074, n: 2.4, shade: .8 },
  { y: -.054, rx: .044, front: .036, back: .04, z: -.06, n: 2.6, shade: .86 },
  { y: -.032, rx: .066, front: .06, back: .072, z: -.036, n: 2.7, shade: .92 },
  { y: -.006, rx: .077, front: .086, back: .09, z: -.014, n: 2.6 },
  { y: .026, rx: .083, front: .098, back: .102, z: -.006, n: 2.5 },
  { y: .062, rx: .088, front: .102, back: .109, z: -.002, n: 2.35 },
  { y: .098, rx: .091, front: .1, back: .114, n: 2.2 },
  { y: .138, rx: .089, front: .092, back: .113, z: .004, n: 2.1 },
  { y: .174, rx: .076, front: .074, back: .098, z: .006, n: 2 },
  { y: .196, rx: .052, front: .05, back: .068, z: .008, n: 2 },
];
const SKULL_TOP = .016;
/** Eye line, mouth line and the front of the face at those heights (Head-bone space). */
const EYE = { y: .068, x: .036, z: -.1 };
const MOUTH = { y: -.01, z: -.101 };

/** The skull rings grown `grow` metres outward, optionally cut to a height range (hoods, caps, stubble). */
function shell(grow: number, from = -1, to = 1, steps = 0): Ring[] {
  const inside = SKULL.filter((ring) => ring.y > from && ring.y < to);
  const ends = [from, to].filter((y) => y > SKULL[0].y && y < SKULL[SKULL.length - 1].y).map((y) => ringAt(SKULL, y));
  const rings = [...inside, ...ends].sort((a, b) => a.y - b.y);
  const result = steps ? band(rings, rings[0].y, rings[rings.length - 1].y, grow, steps) : rings.map((ring) => ({
    ...ring, rx: ring.rx + grow, front: ring.front + grow, back: (ring.back ?? ring.front) + grow,
  }));
  return result;
}

interface Complexion {
  skin: number;
  shade: number;
  lip: number;
  hair: number;
  eye: number;
}

const COMPLEXION: Record<'pale' | 'tan' | 'dark', Complexion> = {
  pale: { skin: 0xb08a70, shade: 0x8c6a55, lip: 0x8a5a4c, hair: 0x4a3a2c, eye: 0x3b4a50 },
  tan: { skin: 0x9c7a62, shade: 0x7d5f4b, lip: 0x7a5244, hair: 0x2e241c, eye: 0x2c2218 },
  dark: { skin: 0x6e4c3a, shade: 0x553a2c, lip: 0x553428, hair: 0x1d1714, eye: 0x1c1410 },
};

/** Skin neck from the collarbones into the jaw, over the overall's neck; only bare heads need it. */
function neck(kit: PieceKit, color: number): void {
  kit.skin(neckWeights, (m) => m.custom(loft([
    { y: 1.425, rx: .072, front: .066, back: .074 },
    { y: 1.47, rx: .064, front: .057, back: .066 },
    { y: 1.52, rx: .058, front: .052, back: .061 },
    { y: 1.575, rx: .056, front: .05, back: .06 },
  ].map((ring) => ({ ...ring, z: .012 })), 16), color, false));
}

/** Skull with jaw, chin, cheekbones, brow ridge, nose, lips and ears. `features` false keeps only the skull (hoods). */
function head(m: ModelParts, look: Complexion, { brows = true, mouth = true, nose = true } = {}): void {
  m.custom(loft(SKULL, 22, { top: SKULL_TOP, bottom: .006 }), look.skin, false);
  for (const side of [-1, 1]) {
    // Cheekbones and the jaw angle give the face its planes.
    m.oval(look.skin, side * .052, .032, -.072, .05, .036, .05);
    m.oval(look.shade, side * .068, -.022, -.03, .03, .05, .05);
    // Eye sockets sunk under the brow ridge, eyes with a dark iris.
    m.oval(look.shade, side * EYE.x, EYE.y, EYE.z + .006, .042, .026, .02);
    m.oval(0xc9bfb0, side * EYE.x, EYE.y, EYE.z - .001, .025, .012, .008);
    m.oval(look.eye, side * EYE.x, EYE.y, EYE.z - .004, .011, .011, .004);
    m.box(look.shade, side * EYE.x, EYE.y + .009, EYE.z - .003, .028, .006, .008, .002, -.4);
    if (brows) m.box(look.hair, side * .038, EYE.y + .024, EYE.z - .006, .038, .009, .01, .003, -.2, side * -.14);
    // Ears with a darker inner bowl.
    m.oval(look.skin, side * .09, .052, .012, .024, .062, .04, 0, side * .12);
    m.oval(look.shade, side * .098, .05, .008, .008, .036, .022, 0, side * .12);
  }
  // Brow ridge across the forehead.
  m.oval(look.skin, 0, EYE.y + .024, EYE.z + .006, .15, .028, .03);
  if (nose) {
    // Bridge down to the tip, nostril wings either side.
    m.profile(look.skin, [[-.1, .086], [-.112, .074], [-.13, .03], [-.124, .02], [-.104, .018]], .028, 0, .006);
    for (const side of [-1, 1]) m.oval(look.skin, side * .016, .024, -.112, .022, .018, .022);
  }
  if (mouth) {
    m.box(look.lip, 0, MOUTH.y + .006, MOUTH.z - .002, .044, .008, .01, .003, .2);
    m.box(0x2c1f1a, 0, MOUTH.y, MOUTH.z - .004, .046, .004, .006, 0);
    m.oval(look.lip, 0, MOUTH.y - .009, MOUTH.z + .002, .04, .012, .014);
    // Chin.
    m.oval(look.skin, 0, -.05, -.088, .046, .028, .03);
  }
}

/** Custody collar with its status light: part of every convict head. */
function collar(kit: PieceKit): void {
  kit.on('Neck', (m) => {
    hard(m, () => {
      m.tube(C.steel, 0, .012, .0, .08, .082, .034, 0, 0, 18);
      m.tube(0x3b3f41, 0, .012, .0, .083, .083, .008, 0, 0, 18);
      m.box(C.steel, 0, .012, -.08, .034, .03, .016, .004);
      for (const side of [-1, 1]) m.box(C.steel, side * .08, .012, .0, .012, .024, .026, .003);
    }, .45);
    lit(m, 1.6, () => m.box(C.amber, 0, .012, -.089, .02, .012, .006, .002));
  });
}

/** Half or full respirator over mouth and nose with one or two filters and a strap around the head. */
function respirator(m: ModelParts, twin: boolean): void {
  hard(m, () => {
    m.oval(0x2c2f2d, 0, .006, -.096, .118, .1, .09);
    m.oval(0x343836, 0, -.004, -.124, .064, .05, .03);
    if (twin) for (const side of [-1, 1]) {
      m.tube(0x3e4340, side * .058, -.006, -.118, .028, .03, .042, Math.PI / 2, side * .5);
      m.tube(0x22262a, side * .07, -.006, -.138, .022, .022, .008, Math.PI / 2, side * .5);
    } else {
      m.tube(0x3e4340, 0, -.012, -.142, .03, .033, .04, Math.PI / 2);
      m.tube(0x22262a, 0, -.012, -.163, .024, .024, .006, Math.PI / 2);
    }
    m.custom(loft(band(SKULL, .032, .044, .007, 1), 22), C.strap, false);
  }, .45);
}

export const CONVICT_HOOD: WardrobeItem = {
  id: 'gewahrsam-haube', slot: 'helmet', name: 'Gewahrsamshaube',
  build(kit) {
    kit.on('Head', (m) => {
      // Hood drawn tight over the skull, a slack fold at the back, respirator with twin filters and cheap goggles.
      m.custom(loft(shell(.014), 22, { top: SKULL_TOP + .006, bottom: .006 }), C.hood, false);
      m.oval(C.hood, 0, .03, .098, .12, .12, .05);
      m.custom(loft(band(SKULL, .002, .016, .017, 1), 22), 0x5a5649, false);
      respirator(m, true);
      hard(m, () => {
        m.custom(loft(band(SKULL, EYE.y - .016, EYE.y + .018, .02, 1), 22), C.rubber, false);
        for (const side of [-1, 1]) {
          m.tube(0x30343a, side * .038, EYE.y + .001, -.122, .025, .027, .018, Math.PI / 2, 0, 14);
          m.oval(C.lens, side * .038, EYE.y + .001, -.131, .042, .042, .006);
        }
      }, .45);
      // Stencilled number band across the forehead of the hood.
      m.box(C.band, 0, .138, -.103, .1, .024, .01, .003, -.3);
    }, 'cloth');
    // Hood fabric down the neck into the overall.
    kit.skin(neckWeights, (m) => m.custom(loft([
      { y: 1.43, rx: .076, front: .07, back: .078 },
      { y: 1.5, rx: .068, front: .062, back: .07 },
      { y: 1.575, rx: .066, front: .058, back: .068 },
    ].map((ring) => ({ ...ring, z: .012 })), 16), C.hood, false));
    collar(kit);
  },
};

export const CONVICT_CAP: WardrobeItem = {
  id: 'gewahrsam-muetze', slot: 'helmet', name: 'Strickmütze mit Halstuch',
  build(kit) {
    const look = COMPLEXION.pale;
    neck(kit, look.skin);
    kit.on('Head', (m) => {
      head(m, look, { mouth: false });
      // Knit cap pulled low over the brow with a rolled cuff, goggles pushed up onto it.
      m.custom(loft(shell(.009, EYE.y + .036, 1), 22, { top: SKULL_TOP + .008 }), C.knit, false);
      m.custom(loft(band(SKULL, EYE.y + .03, EYE.y + .066, .02, 2), 22), 0x434b3e, false);
      m.oval(C.knit, 0, .228, .01, .05, .03, .05);
      hard(m, () => {
        m.custom(loft(band(SKULL, .148, .17, .026, 1), 22), C.rubber, false);
        for (const side of [-1, 1]) {
          m.tube(0x30343a, side * .036, .158, -.108, .023, .025, .02, Math.PI / 2 - .5, 0, 12);
          m.oval(C.lens, side * .036, .162, -.117, .038, .038, .006, -.5);
        }
      }, .4);
      // Bandana tied over mouth and nose, knotted at the back, its tip hanging onto the collar.
      m.custom(loft(shell(.012, -.07, .034), 22, { bottom: .01 }), C.bandana, false);
      for (const [y, w, z] of [[-.07, .1, -.098], [-.096, .068, -.096], [-.118, .036, -.092]] as const) m.box(C.bandana, 0, y, z, w, .03, .012, .005, .18);
      m.oval(C.bandana, 0, .024, .118, .04, .03, .03);
      m.box(C.bandana, .012, -.02, .124, .022, .06, .008, .004, .12, .2);
    }, 'cloth');
    collar(kit);
  },
};

export const CONVICT_SCRAP_HELMET: WardrobeItem = {
  id: 'gewahrsam-schrotthelm', slot: 'helmet', name: 'Schrotthelm',
  build(kit) {
    const look = COMPLEXION.tan;
    neck(kit, look.skin);
    kit.on('Head', (m) => {
      head(m, look, { mouth: false, brows: false });
      respirator(m, true);
      hard(m, () => {
        // Dented surplus shell over the brow, a slit visor welded from a cut plate and a row of weld beads.
        m.dome(C.olive, 0, .086, .008, .236, .27, .268, .56, 0, 0, 18);
        m.dome(0x4f5341, .05, .2, .03, .08, .04, .08, .5, .3, -.4, 10);
        m.custom(loft(band(SKULL, .072, .088, .03, 1), 22), 0x4a4d3c, false);
        m.box(C.rust, 0, EYE.y + .006, -.118, .19, .058, .02, .006, .1);
        m.box(0x121414, 0, EYE.y + .006, -.129, .13, .011, .006, 0, .1);
        for (let i = -3; i <= 3; i++) m.box(0x83776a, i * .026, EYE.y + .036, -.118, .01, .008, .008, 0, .1);
        for (const side of [-1, 1]) {
          m.box(C.steel, side * .094, EYE.y + .006, -.09, .02, .046, .05, .006, 0, 0, side * .5);
          // Chin strap.
          m.box(C.strap, side * .084, .012, -.022, .012, .13, .016, .004, .35, side * .1);
        }
      }, .55);
    }, 'cloth');
    collar(kit);
  },
};

export const CONVICT_HEADSET: WardrobeItem = {
  id: 'gewahrsam-headset', slot: 'helmet', name: 'Funkbügel und Halbmaske',
  build(kit) {
    const look = COMPLEXION.dark;
    neck(kit, look.skin);
    kit.on('Head', (m) => {
      head(m, look, { mouth: false });
      // Shaved scalp with a darker stubble cap and a scar over the left brow.
      m.custom(loft(shell(.0025, EYE.y + .05, 1), 22, { top: SKULL_TOP + .002 }), 0x3b2a20, false);
      m.box(0x9a7262, -.05, EYE.y + .05, -.097, .006, .04, .004, 0, .3, .5);
      respirator(m, false);
      hard(m, () => {
        // Headset: band over the crown, ear cups, a boom microphone.
        const arc: [number, number, number][] = [];
        for (const y of [.07, .11, .145, .172, .192]) arc.push([ringAt(SKULL, y).rx + .012, y, .01]);
        arc.push([.03, SKULL[SKULL.length - 1].y + SKULL_TOP + .008, .01]);
        for (const side of [-1, 1]) {
          for (let i = 0; i < arc.length - 1; i++) {
            m.segment(C.rubber, [side * arc[i][0], arc[i][1], arc[i][2]], [side * arc[i + 1][0], arc[i + 1][1], arc[i + 1][2]], .008, .008, 6);
          }
          if (side > 0) m.segment(C.rubber, [-.03, arc[arc.length - 1][1], .01], [.03, arc[arc.length - 1][1], .01], .008, .008, 6);
          m.tube(C.rubber, side * .099, .056, .01, .044, .044, .034, 0, Math.PI / 2, 16);
          m.tube(0x3a3f42, side * .118, .056, .01, .03, .03, .006, 0, Math.PI / 2, 12);
        }
        m.tube(C.steel, .1, .03, -.06, .004, .004, .11, Math.PI / 2 - .4, 0, 6);
        m.oval(C.rubber, .088, .014, -.112, .016, .016, .02);
      }, .45);
      lit(m, 1.4, () => m.box(0x7dff9a, .122, .072, .01, .006, .012, .012, .002));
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
