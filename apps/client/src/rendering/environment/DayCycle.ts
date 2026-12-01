import * as T from 'three';
import type { AtmosphereSettings, NightSettings } from '@freefall/shared';

const TAU = Math.PI * 2;

/**
 * Himmelsmechanik zu einer Ortszeit. Die Sonne läuft auf einem Großkreis um den Himmelspol: mittags steht sie an der
 * Position des Biomprofils, um 06:00 und 18:00 genau am Horizont, um Mitternacht ebenso tief unter ihm. Sterne, Galaxie
 * und Nachbarsonnen drehen mit; der Mond folgt derselben Drehung mit eigenem Höchststand und eigener Neigung.
 */
export class SkyClock {
  /** Einheitsvektoren in Weltkoordinaten. */
  readonly sun = new T.Vector3();
  readonly moon = new T.Vector3();
  readonly pole = new T.Vector3();
  /** Dreht einen Blickstrahl in das Himmelssystem (Sterne, Galaxie). */
  readonly toCelestial = new T.Matrix3();
  private readonly noon = new T.Vector3();
  private readonly turn = new T.Quaternion();
  private readonly matrix = new T.Matrix4();

  set(profile: AtmosphereSettings, hour: number, night?: NightSettings): this {
    const noon = this.noon.fromArray(profile.sun.offset).normalize();
    const flat = Math.max(1e-4, Math.hypot(noon.x, noon.z));
    const elevation = Math.atan2(noon.y, flat);
    // Pol über dem Horizont auf der sonnenabgewandten Seite, senkrecht zur Mittagssonne.
    this.pole.set(-noon.x / flat * Math.sin(elevation), Math.cos(elevation), -noon.z / flat * Math.sin(elevation));
    this.rotate(noon, hour, 0, this.sun);
    this.matrix.makeRotationFromQuaternion(this.turn.invert());
    this.toCelestial.setFromMatrix4(this.matrix);
    if (night) {
      const { declination, transit } = night.moon;
      const base = this.moon.copy(noon).multiplyScalar(Math.cos(declination)).addScaledVector(this.pole, Math.sin(declination));
      this.rotate(base.normalize(), hour, 12 + transit, this.moon);
    } else this.moon.copy(this.sun).negate();
    return this;
  }

  /** Richtung eines mitdrehenden Himmelskörpers, dessen Richtung zur Mittagszeit `offset` ist. */
  turned(offset: readonly [number, number, number], hour: number, out: T.Vector3): T.Vector3 {
    return this.rotate(out.fromArray(offset).normalize(), hour, 0, out);
  }

  private rotate(base: T.Vector3, hour: number, transit: number, out: T.Vector3): T.Vector3 {
    this.turn.setFromAxisAngle(this.pole, (12 + transit - hour) / 24 * TAU);
    return out.copy(base).applyQuaternion(this.turn);
  }
}

/** Lichtstimmung eines Sonnenstands. Farben sind Ziele, zu denen das Planetprofil gemischt wird, Faktoren skalieren es. */
export interface DayMood {
  sun: number; sunColor: number;
  fill: number; fillSky: number; fillGround: number; fillMix: number;
  environment: number; exposure: number;
  sky: number; desaturate: number;
  glow: number; glowColor: number; zenith: number; zenithColor: number;
  fogColor: number; fogMix: number;
  /** 0 Tag … 1 Nacht: Nachthimmel, Sterne, Mondlicht und Nachtfarben des Bioms. */
  night: number;
}

const DAY: DayMood = {
  sun: 1, sunColor: 0xffffff, fill: 1, fillSky: 0xffffff, fillGround: 0xffffff, fillMix: 0,
  environment: 1, exposure: 1, sky: 1, desaturate: 0, glow: 0, glowColor: 0xffb27a, zenith: 0, zenithColor: 0x7c8fc8,
  fogColor: 0xffffff, fogMix: 0, night: 0,
};
/** Vormittag/Nachmittag: die Sonne wird gelber, ein Hauch Wärme im Dunst. */
const LOW: DayMood = {
  ...DAY, sun: .97, sunColor: 0xffe6c8, glow: .16, zenith: .1, zenithColor: 0x7486c4, fogColor: 0xe9cfb6, fogMix: .14,
};
/** Goldene Stunde morgens: rosig-goldene Sonne, kühles Fülllicht, Pfirsich-Horizont. */
const DAWN: DayMood = {
  sun: .86, sunColor: 0xffa46c, fill: .9, fillSky: 0xa4a6dc, fillGround: 0x8a6a62, fillMix: .6,
  environment: .82, exposure: 1, sky: .9, desaturate: .04, glow: 1, glowColor: 0xff8656, zenith: .55, zenithColor: 0x6676c2,
  fogColor: 0xdba496, fogMix: .52, night: 0,
};
/** Goldene Stunde abends: tieforange Sonne, glühender Horizont, indigofarbener Zenit. */
const DUSK: DayMood = {
  sun: .9, sunColor: 0xff7e3c, fill: .84, fillSky: 0x9488cc, fillGround: 0x7a5648, fillMix: .62,
  environment: .76, exposure: .98, sky: .84, desaturate: .03, glow: 1.2, glowColor: 0xff6630, zenith: .62, zenithColor: 0x4a5199,
  fogColor: 0xdc916c, fogMix: .55, night: 0,
};
/** Sonne gerade unter dem Horizont: Glutstreifen, violetter Himmel, kein direktes Licht. */
const SUNRISE: DayMood = {
  sun: 0, sunColor: 0xff7a4a, fill: .82, fillSky: 0x8c8ad0, fillGround: 0x5e5058, fillMix: .72,
  environment: .58, exposure: 1.05, sky: .6, desaturate: .06, glow: 1.05, glowColor: 0xff7650, zenith: .74, zenithColor: 0x4a58a8,
  fogColor: 0xb98a8c, fogMix: .62, night: .08,
};
const SUNSET: DayMood = {
  ...SUNRISE, sunColor: 0xff5a2a, fillSky: 0x8a7cc4, fillGround: 0x5e4a48, glow: 1.2, glowColor: 0xff5c2c, zenithColor: 0x3c4696,
  fogColor: 0xbc7a6c,
};
/** Blaue Stunde: tiefblauer Himmel, letzter Glutsaum, das Mondlicht setzt ein. */
const BLUE: DayMood = {
  sun: 0, sunColor: 0xff7a4a, fill: .8, fillSky: 0x5b70b6, fillGround: 0x363848, fillMix: .86,
  environment: .34, exposure: 1.05, sky: .26, desaturate: .1, glow: .34, glowColor: 0xd8664c, zenith: .96, zenithColor: 0x1e2c6a,
  fogColor: 0x4a587e, fogMix: .84, night: .55,
};
/** Nacht: Farben kommen aus dem Nachtprofil des Bioms (`night` = 1). */
const NIGHT: DayMood = {
  sun: 0, sunColor: 0xff7a4a, fill: 1, fillSky: 0xffffff, fillGround: 0xffffff, fillMix: 1,
  environment: .16, exposure: 1, sky: 0, desaturate: .1, glow: 0, glowColor: 0xd8664c, zenith: 1, zenithColor: 0xffffff,
  fogColor: 0xffffff, fogMix: 1, night: 1,
};

/** Stützstellen über der Sonnenhöhe (Sinus der Elevation), aufsteigend. */
const KEYS_MORNING: readonly (readonly [number, DayMood])[] = [[-.27, NIGHT], [-.13, BLUE], [-.035, SUNRISE], [.05, DAWN], [.18, LOW], [.42, DAY]];
const KEYS_EVENING: readonly (readonly [number, DayMood])[] = [[-.27, NIGHT], [-.13, BLUE], [-.035, SUNSET], [.05, DUSK], [.18, LOW], [.42, DAY]];

const colorA = new T.Color(), colorB = new T.Color();
function mixHex(a: number, b: number, t: number): number {
  return colorA.setHex(a, T.LinearSRGBColorSpace).lerp(colorB.setHex(b, T.LinearSRGBColorSpace), t).getHex(T.LinearSRGBColorSpace);
}

/** Lichtstimmung bei Sonnenhöhe `height` (Sinus der Elevation); `morning` wählt die Morgen- oder Abendfarben. */
export function dayMood(height: number, morning: boolean, out: DayMood = { ...DAY }): DayMood {
  const keys = morning ? KEYS_MORNING : KEYS_EVENING;
  let i = 0;
  while (i < keys.length - 2 && height > keys[i + 1][0]) i++;
  const [h0, a] = keys[i], [h1, b] = keys[i + 1];
  const t = T.MathUtils.smoothstep(height, h0, h1);
  for (const key of Object.keys(DAY) as (keyof DayMood)[]) {
    out[key] = key.endsWith('Color') || key === 'fillSky' || key === 'fillGround'
      ? mixHex(a[key], b[key], t) : a[key] + (b[key] - a[key]) * t;
  }
  return out;
}

/** Bedeckter Himmel über den ganzen Tag: weiche, weiße Sonne, mehr Fülllicht, grauer Himmel. */
export const OVERCAST = {
  sun: .74, sunColor: 0xe4eaf0, fill: 1.12, fillSky: 0xc4ced8, fillGround: 0x7e8079, fillMix: .5,
  environment: 1.15, exposure: .97, sky: .9, desaturate: .5, zenith: .22, zenithColor: 0x9aa4ad, fogColor: 0xa9b1b5, fogMix: .45,
} as const;
