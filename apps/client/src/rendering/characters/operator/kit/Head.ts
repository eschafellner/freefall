import type { ModelParts } from '../../../ModelParts.ts';
import type { PieceKit } from '../Wardrobe.ts';
import { band, loft, neckWeights, ringAt } from '../BodyLoft.ts';
import type { Ring } from '../BodyLoft.ts';

/** Shared human head for open helmets and headgear (convicts, SR-4): skull loft, face features, skin neck. */
/**
 * Bare head in Head-bone space (origin at the bone, −Z forward). Sized like the operator helmets
 * so a bare head does not shrink next to a helmeted one: chin just above the custody collar, crown at about 1.77 m.
 */
export const SKULL: readonly Ring[] = [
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
export const SKULL_TOP = .016;
/** Eye line, mouth line and the front of the face at those heights (Head-bone space). */
export const EYE = { y: .068, x: .036, z: -.1 };
export const MOUTH = { y: -.01, z: -.101 };

/** The skull rings grown `grow` metres outward, optionally cut to a height range (hoods, caps, stubble). */
export function skullShell(grow: number, from = -1, to = 1, steps = 0): Ring[] {
  const inside = SKULL.filter((ring) => ring.y > from && ring.y < to);
  const ends = [from, to].filter((y) => y > SKULL[0].y && y < SKULL[SKULL.length - 1].y).map((y) => ringAt(SKULL, y));
  const rings = [...inside, ...ends].sort((a, b) => a.y - b.y);
  const result = steps ? band(rings, rings[0].y, rings[rings.length - 1].y, grow, steps) : rings.map((ring) => ({
    ...ring, rx: ring.rx + grow, front: ring.front + grow, back: (ring.back ?? ring.front) + grow,
  }));
  return result;
}

export interface Complexion {
  skin: number;
  shade: number;
  lip: number;
  hair: number;
  eye: number;
}

export const COMPLEXION: Record<'pale' | 'tan' | 'dark', Complexion> = {
  pale: { skin: 0xb08a70, shade: 0x8c6a55, lip: 0x8a5a4c, hair: 0x4a3a2c, eye: 0x3b4a50 },
  tan: { skin: 0x9c7a62, shade: 0x7d5f4b, lip: 0x7a5244, hair: 0x2e241c, eye: 0x2c2218 },
  dark: { skin: 0x6e4c3a, shade: 0x553a2c, lip: 0x553428, hair: 0x1d1714, eye: 0x1c1410 },
};

/** Skin neck from the collarbones into the jaw, over the overall's neck; only bare heads need it. */
export function neck(kit: PieceKit, color: number): void {
  kit.skin(neckWeights, (m) => m.custom(loft([
    { y: 1.425, rx: .072, front: .066, back: .074 },
    { y: 1.47, rx: .064, front: .057, back: .066 },
    { y: 1.52, rx: .058, front: .052, back: .061 },
    { y: 1.575, rx: .056, front: .05, back: .06 },
  ].map((ring) => ({ ...ring, z: .012 })), 16), color, false));
}

/** Skull with jaw, chin, cheekbones, brow ridge, nose, lips and ears. `features` false keeps only the skull (hoods). */
export function head(m: ModelParts, look: Complexion, { brows = true, mouth = true, nose = true } = {}): void {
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

