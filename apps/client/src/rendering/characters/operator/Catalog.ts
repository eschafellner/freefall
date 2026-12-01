import { OperatorWardrobe } from './Wardrobe.ts';
import type { OperatorLook, WardrobeItem } from './Wardrobe.ts';
import { FR7_ARMOR, FR7_HELMET, RADIO_PACK } from './kit/Standard.ts';
import { SR4_ARMOR, SR4_HELMET, SUPPLY_PACK } from './kit/Scout.ts';
import { BW9_ARMOR, BW9_HELMET } from './kit/Heavy.ts';
import { KR12_ARMOR, KR12_HELMET } from './kit/Colossus.ts';
import { CONVICT_ARMOR, CONVICT_CAP, CONVICT_DUFFEL, CONVICT_HEADSET, CONVICT_HOOD, CONVICT_SCRAP_HELMET, CONVICT_VEST } from './kit/Convict.ts';

/**
 * Every wardrobe item the client can draw. Operator items (`operator: true`) are what a future armoury offers; the
 * convict items dress the escorted prisoners.
 */
export const WARDROBE: readonly WardrobeItem[] = [
  FR7_ARMOR, SR4_ARMOR, BW9_ARMOR, KR12_ARMOR,
  FR7_HELMET, SR4_HELMET, BW9_HELMET, KR12_HELMET,
  RADIO_PACK, SUPPLY_PACK,
  CONVICT_ARMOR, CONVICT_VEST, CONVICT_HOOD, CONVICT_CAP, CONVICT_SCRAP_HELMET, CONVICT_HEADSET, CONVICT_DUFFEL,
];

/** Standard issue until the armoury assigns looks per operator. */
export const DEFAULT_LOOK: OperatorLook = { armor: 'fr7', helmet: 'fr7-helm', pack: 'funk' };
export const CONVICT_LOOK: OperatorLook = { armor: 'gewahrsam', helmet: 'gewahrsam-haube', pack: 'seesack' };
/** One look per convict slot (C–01 … C–04): same overall, own vest and headgear. */
export const CONVICT_LOOKS: readonly OperatorLook[] = [
  CONVICT_LOOK,
  { armor: 'gewahrsam-weste', helmet: 'gewahrsam-muetze', pack: 'seesack' },
  { armor: 'gewahrsam', helmet: 'gewahrsam-schrotthelm', pack: 'seesack' },
  { armor: 'gewahrsam-weste', helmet: 'gewahrsam-headset', pack: 'seesack' },
];
/** Example sets: light, medium, heavy. */
export const LOOK_PRESETS: Readonly<Record<'leicht' | 'mittel' | 'schwer' | 'ueberschwer', OperatorLook>> = {
  leicht: { armor: 'sr4', helmet: 'sr4-haube', pack: 'funk' },
  mittel: DEFAULT_LOOK,
  schwer: { armor: 'bw9', helmet: 'bw9-helm', pack: 'versorgung' },
  ueberschwer: { armor: 'kr12', helmet: 'kr12-helm', pack: 'funk' },
};

export function createOperatorWardrobe(): OperatorWardrobe { return new OperatorWardrobe(WARDROBE); }
