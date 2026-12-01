/**
 * Abwürfe der Taktikausrüstung (docs/TAKTIKAUSRUESTUNG.md): MULE-Container und Verstärkung im freien Fall. Maße,
 * Fallkurve und Reichweiten gelten gleich für den autoritativen Server und die Darstellung im Client.
 *
 * - MULE – Modular Utility Logistics Equipment: ein 40-Fuß-Container fällt stumpf vom Himmel, tötet alles unter sich
 *   (ohne Explosion), bleibt als Deckung liegen und klappt die Längswände als Rampen auf. Jeder Operator füllt dort
 *   zweimal voll auf, der Trupp also höchstens achtmal.
 * - Verstärkung: Gefallene Operator springen hoch über der Marke ab, fallen rund 6 s, ein Bremsjetpack fängt sie kurz vor
 *   dem Boden ab und fällt danach ab. Die Landung tötet kleinere Gegner im Umkreis.
 *
 * Werte vorläufig in diesem Modul; der Umzug in die Balance-Registry folgt mit der Auswahl in der Rüstkammer.
 */
import { NET } from '../config/arena.ts';
import type { PositionXZ } from '../config/movement.ts';
import type { Obstacle } from './missions.ts';

export const MULE = {
  displayName: 'MULE',
  fullName: 'Modular Utility Logistics Equipment',
  /** Außenmaße eines 40-Fuß-ISO-Containers (m). */
  length: 12.19,
  width: 2.44,
  height: 2.59,
  /** Rand um die Grundfläche, in dem der Aufschlag noch tötet. */
  crushMargin: .5,
  /** Größter Höhenunterschied des Geländes unter der Grundfläche (Hang). */
  maxSlope: 1.5,
  /** Abstand zu Hindernissen und Gebäuden, den die Grundfläche frei braucht. */
  clearance: .3,
  /** Die Längswände klappen so lange nach dem Aufschlag auf. */
  openSeconds: 1.5,
  /** Volle Auffüllungen je Operator und für den ganzen Trupp. */
  usesPerOperator: 2,
  maxUses: 8,
  /** Reichweite von der Längsseite (aufgeklappte Wand) und über die Stirnseiten hinaus. */
  reach: 2.8,
  endReach: .6,
  /** Sichtbarer Fall in den letzten Sekunden vor dem Aufschlag und Höhe, aus der er beginnt. */
  fallSeconds: 1.3,
  fallHeight: 220,
} as const;

export type MuleAxis = 'x' | 'z';

/** Gelandeter MULE im Missions-Snapshot (bleibt bis zum Einsatzende liegen). */
export interface MuleSnapshot extends PositionXZ {
  readonly id: number;
  /** Bodenhöhe, auf der der Container steht. */
  readonly y: number;
  /** Längsachse des Containers. */
  readonly axis: MuleAxis;
  readonly landedAt: number;
  readonly opensAt: number;
  /** Auffüllungen je Operator. */
  readonly uses: Readonly<Record<string, number>>;
  /** Auffüllungen des ganzen Trupps. */
  readonly used: number;
}

/** Wire-ID des MULE als Nachschubbehälter (`resupply`-Ereignis, `supplyId`). */
export const muleSupplyId = (id: number): string => 'mule-' + id;
export const muleIdOf = (supplyId: string): number | undefined =>
  supplyId.startsWith('mule-') && Number.isInteger(Number(supplyId.slice(5))) ? Number(supplyId.slice(5)) : undefined;

/** Längsachse entlang der Blickrichtung des Schützen (Hindernisse sind achsenparallel). */
export const muleAxis = (dx: number, dz: number): MuleAxis => Math.abs(dx) > Math.abs(dz) ? 'x' : 'z';

/** Halbe Ausdehnung der Grundfläche plus `margin`. */
export function muleHalf(axis: MuleAxis, margin = 0): { halfX: number; halfZ: number } {
  const long = MULE.length / 2 + margin, short = MULE.width / 2 + margin;
  return axis === 'x' ? { halfX: long, halfZ: short } : { halfX: short, halfZ: long };
}

/** Ecken und Mitte der Grundfläche (Hang- und Himmelsprüfung). */
export function muleSamples(x: number, z: number, axis: MuleAxis): PositionXZ[] {
  const { halfX, halfZ } = muleHalf(axis);
  return [{ x, z }, { x: x - halfX, z: z - halfZ }, { x: x + halfX, z: z - halfZ }, { x: x - halfX, z: z + halfZ },
    { x: x + halfX, z: z + halfZ }, ...(axis === 'x' ? [{ x: x - halfX / 2, z }, { x: x + halfX / 2, z }] : [{ x, z: z - halfZ / 2 }, { x, z: z + halfZ / 2 }])];
}

/** Kollider des gelandeten Containers (Wände auf- oder zugeklappt: der Körper bleibt). */
export function muleObstacle(mule: Pick<MuleSnapshot, 'x' | 'z' | 'y' | 'axis'>): Obstacle {
  return { x: mule.x, z: mule.z, ...muleHalf(mule.axis), bottom: mule.y - .6, height: mule.y + MULE.height, kind: 'container', surface: 'metal' };
}

/** Liegt der Punkt in der Grundfläche plus `margin`? */
export function insideMule(point: PositionXZ, mule: Pick<MuleSnapshot, 'x' | 'z' | 'axis'>, margin = 0): boolean {
  const { halfX, halfZ } = muleHalf(mule.axis, margin);
  return Math.abs(point.x - mule.x) <= halfX && Math.abs(point.z - mule.z) <= halfZ;
}

/** Steht der Operator an einer aufgeklappten Längsseite (außerhalb des Containers)? */
export function muleInReach(point: PositionXZ, mule: Pick<MuleSnapshot, 'x' | 'z' | 'axis'>): boolean {
  const along = mule.axis === 'x' ? point.x - mule.x : point.z - mule.z;
  const across = mule.axis === 'x' ? point.z - mule.z : point.x - mule.x;
  return Math.abs(along) <= MULE.length / 2 + MULE.endReach && Math.abs(across) >= MULE.width / 2 - .05 &&
    Math.abs(across) <= MULE.width / 2 + MULE.reach;
}

export const REINFORCEMENT = {
  displayName: 'Verstärkung',
  /** Dauer vom Absprung bis zur Landung (s) und Bremsphase des Jetpacks am Ende. */
  fallSeconds: 6,
  brakeSeconds: 1.1,
  /** Fallkurve: Startgeschwindigkeit, Endgeschwindigkeit im freien Fall, Zeitkonstante, Aufsetzgeschwindigkeit (m/s, s). */
  entrySpeed: 25,
  terminalSpeed: 55,
  tau: 2,
  touchdownSpeed: 2,
  /** Leichtes Lenken im Fall: Geschwindigkeit (m/s) und größter Abstand vom zugewiesenen Landepunkt (m). */
  steerSpeed: 3.5,
  steerRadius: 10,
  /** Abstand der Landepunkte mehrerer Operator von der Marke. */
  spread: 3,
  /** Die Landung tötet diese kleineren Gegner im Umkreis (m). */
  landingKillRadius: 3,
  landingKillArchetypes: ['swarm.schabe', 'swarm.jaeger'],
  /** So lange bleibt das abgeworfene Jetpack liegen. */
  jetpackSeconds: 30,
} as const;

/** Freier Fall der Verstärkung im Player-Snapshot. `at`: Landepunkt, sobald gelandet (Jetpack am Boden). */
export interface DropState {
  start: number;
  land: number;
  at?: PositionXZ;
}

const FREE_FALL = REINFORCEMENT.fallSeconds - REINFORCEMENT.brakeSeconds;

/** Fallgeschwindigkeit (m/s, abwärts) nach `seconds` seit dem Absprung. */
export function dropSpeed(seconds: number): number {
  const { entrySpeed: v0, terminalSpeed: vt, tau, brakeSeconds: brake, touchdownSpeed } = REINFORCEMENT;
  const t = Math.max(0, Math.min(REINFORCEMENT.fallSeconds, seconds));
  if (t <= FREE_FALL) return vt - (vt - v0) * Math.exp(-t / tau);
  const v1 = vt - (vt - v0) * Math.exp(-FREE_FALL / tau);
  return v1 + (touchdownSpeed - v1) * (t - FREE_FALL) / brake;
}

/** Zurückgelegte Fallstrecke nach `seconds`. */
function fallen(seconds: number): number {
  const { entrySpeed: v0, terminalSpeed: vt, tau, brakeSeconds: brake, touchdownSpeed } = REINFORCEMENT;
  const t = Math.max(0, Math.min(REINFORCEMENT.fallSeconds, seconds));
  const free = (time: number) => vt * time - (vt - v0) * tau * (1 - Math.exp(-time / tau));
  if (t <= FREE_FALL) return free(t);
  const v1 = vt - (vt - v0) * Math.exp(-FREE_FALL / tau);
  const u = t - FREE_FALL;
  return free(FREE_FALL) + v1 * u + (touchdownSpeed - v1) * u * u / (2 * brake);
}

/** Absprunghöhe über dem Landepunkt (m). */
export const DROP_ALTITUDE = fallen(REINFORCEMENT.fallSeconds);

/** Höhe über dem Boden nach `seconds` seit dem Absprung (0 ab der Landung). */
export const dropAltitude = (seconds: number): number => Math.max(0, DROP_ALTITUDE - fallen(seconds));

/** Höhe über dem Boden zu einem (gebrochenen) Tick. */
export const dropAltitudeAt = (drop: Pick<DropState, 'start'>, tick: number): number => dropAltitude((tick - drop.start) / NET.tickHz);

/** Phase des Falls: `fall` (frei), `brake` (Jetpack zündet), `landed`. */
export function dropPhase(drop: Pick<DropState, 'start' | 'land'>, tick: number): 'fall' | 'brake' | 'landed' {
  if (tick >= drop.land) return 'landed';
  return (tick - drop.start) / NET.tickHz < FREE_FALL ? 'fall' : 'brake';
}
