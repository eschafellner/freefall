/**
 * Zielstufen (Milestone 8.4A, docs/MISSIONSKONZEPT.md › 10). Ein gestuftes Ziel besteht aus Stufen, eine Stufe aus
 * Teilaufgaben, die der Trupp parallel erledigen kann. Die Teilaufgaben sind wenige Bausteine:
 *
 * - `interact`: **E** an einem Ort, optional mit Haltezeit (Reparatur). Schaden, Feuer, eine Aktion oder das Verlassen
 *   des Radius bricht eine laufende Haltezeit ab.
 * - `hold`: Präsenz in einer Zone über Zeit. Die Zeit pausiert, solange niemand in der Zone ist.
 * - `sync`: Zwei Punkte innerhalb eines Zeitfensters bedienen. Allein bedient ein Operator beide nacheinander.
 * - `deliver`: Tragegegenstände von ihren Fundorten in eine Abgabezone bringen.
 * - `destroy`: Bestimmte Startnester zerstören.
 * - `uplink`: Fortschritt über Zeit an einer Missionsstruktur. Er läuft nur mit Operator in der Zone, mit intakter
 *   Struktur und ohne offene Überlast. Fällt die Struktur aus, rastet der Fortschritt auf die letzte Stufe zurück und die
 *   Struktur muss repariert werden.
 */
import type { PositionXZ } from '../config/movement.ts';
import type { Circle } from './missions.ts';
import type { EffectiveMobility } from '../balance/resolver.ts';
import type { PlayerInput } from '../contracts/messages.ts';

/** Gegenstände, die ein Operator tragen kann. Die IDs stehen in Snapshots und werden nie umbenannt. */
export const CARRY_KINDS = ['fuel-cell', 'charge', 'data-core', 'flight-recorder', 'code-card'] as const;
export type CarryKind = typeof CARRY_KINDS[number];

export interface CarryItemDefinition {
  readonly displayName: string;
  readonly color: number;
  /** Leicht (Codekarte): keine Trage-Regeln, der Operator bleibt voll beweglich und benutzt alle Waffen. */
  readonly light?: true;
  /** Ohne Lichtsäule und Marker: der Trupp sucht den Gegenstand mit dem Signalpeiler (Störung „Datensperre“). */
  readonly hidden?: true;
}

export const CARRY_ITEMS: Readonly<Record<CarryKind, CarryItemDefinition>> = {
  'fuel-cell': { displayName: 'Brennstoffzelle', color: 0x58d0ff },
  charge: { displayName: 'Thermitladung', color: 0xff7a2f },
  'data-core': { displayName: 'Datenkern', color: 0x9fff6a },
  'flight-recorder': { displayName: 'Flugschreiber', color: 0xffb21f },
  'code-card': { displayName: 'Codekarte', color: 0xf2e85c, light: true, hidden: true },
};

/** Gelten beim Tragen dieses Gegenstands die Trage-Regeln (langsamer, nur Sekundärwaffe)? */
export const carryHinders = (kind: CarryKind | undefined): boolean => !!kind && !CARRY_ITEMS[kind].light;

export const isCarryKind = (value: unknown): value is CarryKind => (CARRY_KINDS as readonly unknown[]).includes(value);

/** Regeln der Zielstufen. Werte vorläufig; sie wandern mit 8.4B in die Balance-Registry. */
export const STAGE_RULES = {
  /** Wer trägt, geht mit diesem Anteil der Gehgeschwindigkeit, kann nicht sprinten, rutschen oder hechten. */
  carrySpeedFactor: .75,
  /** Reichweite zum Aufnehmen eines Gegenstands am Boden. */
  carryPickupRange: 1.8,
  /** Uplink-Dauer je Schwierigkeitsstufe 1–7 in Sekunden (Entscheidung 28.11.2026: 45–120 s). */
  uplinkSeconds: [45, 60, 75, 85, 95, 110, 120],
  /** Schritte, auf die der Uplink-Fortschritt bei einem Ausfall zurückrastet (0,25: 25 %, 50 %, 75 %). */
  uplinkStep: .25,
  /** Während eines Uplinks ruft der Schwarm Verstärkung an die Anlage: erstmals nach dieser Zeit, dann in diesem Abstand. */
  uplinkPressureFirstSeconds: 8,
  uplinkPressureSeconds: 20,
  /**
   * Signalpeiler (Datensperre): zeigt die Stärke des Signals eines verborgenen Gegenstands, nicht die Richtung. Unterhalb
   * `signalRange` steigt die Stärke; im Umkreis von `revealRadius` erscheint der Gegenstand als Marker.
   */
  signalRange: 90,
  signalBars: 5,
  revealRadius: 10,
} as const;

/** Stärke des Signalpeilers (0–1) in dieser Entfernung. */
export const signalStrength = (distance: number): number => Math.max(0, Math.min(1, 1 - distance / STAGE_RULES.signalRange));

/** Gehört eine Aufgabe auf dieser Schwierigkeitsstufe zur Stufe (`minLevel` bis `maxLevel`)? */
export const taskOnLevel = (task: { readonly minLevel?: number; readonly maxLevel?: number }, level: number): boolean =>
  (task.minLevel ?? 1) <= level && level <= (task.maxLevel ?? Infinity);

/** Uplink-Dauer einer Schwierigkeitsstufe (1–7). */
export const uplinkSeconds = (level: number): number =>
  STAGE_RULES.uplinkSeconds[Math.max(0, Math.min(STAGE_RULES.uplinkSeconds.length - 1, Math.round(level) - 1))];

const carried = new WeakMap<EffectiveMobility, EffectiveMobility>();

/** Beweglichkeit beim Tragen: langsamer, Sprint ohne Wirkung, kein Hechtsprung und kein Rutschen (Server und Prediction). */
export function carryMobility(mobility: EffectiveMobility): EffectiveMobility {
  let result = carried.get(mobility);
  if (!result) {
    const walkSpeed = mobility.walkSpeed * STAGE_RULES.carrySpeedFactor;
    result = { ...mobility, walkSpeed, sprintSpeed: walkSpeed, diveDistance: 0, canSlide: false };
    carried.set(mobility, result);
  }
  return result;
}

/** Eingabe beim Tragen: Sprint wird ignoriert (er kostet dann auch keine Ausdauer). */
export const carryInput = <T extends PlayerInput>(input: T): T => input.sprint ? { ...input, sprint: false } : input;

interface TaskRules {
  /** Stabil innerhalb des Ziels. */
  readonly id: string;
  readonly label: string;
  /** Erst ab dieser Schwierigkeitsstufe (1–7) Teil der Stufe; darunter entfällt die Aufgabe. */
  readonly minLevel?: number;
  /** Nur bis zu dieser Schwierigkeitsstufe (Ersatz für eine Störung, die erst später auftritt). */
  readonly maxLevel?: number;
}

/** Wucherung des Schwarms an einer Struktur (Störung „Schwarmbefall“). Sie wird zerschossen und setzt Larven frei. */
export interface GrowthDefinition extends Circle {
  readonly id: string;
  /** Höhe des Mittelpunkts über dem Boden. */
  readonly y: number;
  readonly hp: number;
  /** Mitte der Struktur, an der die Wucherung sitzt (Larven treten davon weg aus). */
  readonly anchor: PositionXZ;
}

export type StageTask = TaskRules & (
  | (Circle & { readonly kind: 'interact'; readonly holdSeconds?: number })
  | (Circle & { readonly kind: 'hold'; readonly seconds: number })
  | { readonly kind: 'sync'; readonly points: readonly [Circle, Circle]; readonly windowSeconds: number; readonly soloWindowSeconds: number }
  | (Circle & {
    readonly kind: 'deliver';
    readonly item: CarryKind;
    readonly sources: readonly PositionXZ[];
    /** Fundort mit Requisite: gefallener Operator oder Feldlager (Datensperre). */
    readonly cache?: 'fallen' | 'camp';
  })
  | {
    readonly kind: 'destroy';
    /** Startnester an diesen Positionen. */
    readonly targets: readonly PositionXZ[];
    /** Wucherungen, die mit der Stufe entstehen. */
    readonly growths?: readonly GrowthDefinition[];
    /** Nester, die mit der Stufe als Keim an diesen Positionen aufbrechen (Störung „Unterhöhlt“). */
    readonly emerge?: readonly PositionXZ[];
  }
  | (Circle & {
    readonly kind: 'uplink';
    /** Missionsstruktur, an der der Uplink hängt (`StructureDefinition.id`). */
    readonly structure: string;
    /** Feste Dauer. Ohne Angabe gilt `uplinkSeconds` der Schwierigkeit. */
    readonly seconds?: number;
    /** Überlast: in zufälligen Abständen springt einer der Punkte heraus und muss mit Haltezeit zurückgesetzt werden. */
    readonly overload?: { readonly minSeconds: number; readonly maxSeconds: number; readonly holdSeconds: number; readonly points: readonly Circle[] };
  })
);
export type StageTaskKind = StageTask['kind'];

/** Einheiten einer `destroy`-Aufgabe: Startnester, Wucherungen und aufbrechende Nester. */
export const destroyTotal = (task: Extract<StageTask, { kind: 'destroy' }>): number =>
  task.targets.length + (task.growths?.length ?? 0) + (task.emerge?.length ?? 0);

/** Funkfenster: was ein erfülltes Ziel dem Trupp für den Rest des Einsatzes gibt (Missionskonzept 3.4). */
export const SUPPORT_KINDS = ['supply', 'barrage'] as const;
export type SupportKind = typeof SUPPORT_KINDS[number];
export type ObjectiveGrant = SupportKind | 'recon';
export const isSupportKind = (value: unknown): value is SupportKind => (SUPPORT_KINDS as readonly unknown[]).includes(value);

/**
 * Unterstützung über Funk. Abgerufen über die Taktikausrüstung (`TACTICAL`), Ziel ist der Pfeil der OBD-7. Werte vorläufig
 * (Balance-Registry folgt).
 * - Nachschub (Grant `supply`): Der MULE ist ein Teamgerät mit eigenem Countdown. Ein Relais mit diesem Grant setzt den
 *   Countdown zurück, der Container ist sofort wieder abrufbar.
 * - Sperrfeuer: Granaten in einem Kreis nach einer Vorwarnzeit; es trifft auch Operator.
 */
export const SUPPORT = {
  supply: { displayName: 'MULE sofort bereit' },
  barrage: { displayName: 'Sperrfeuer', delaySeconds: 6, radius: 12, shells: 10, spanSeconds: 3.2, baseDamage: 230, blastRadius: 5.5 },
  /** Mindestabstand zwischen zwei Abrufen des Trupps. */
  cooldownSeconds: 2,
  /** Aufklärung: Radius um ein Relais, in dem die Karte Nester und Fundorte zeigt. */
  reconRadius: 150,
} as const;

export const GRANT_LABELS: Readonly<Record<ObjectiveGrant, string>> = {
  recon: 'Aufklärung', supply: SUPPORT.supply.displayName, barrage: SUPPORT.barrage.displayName,
};

export interface ObjectiveStage {
  readonly id: string;
  readonly label: string;
  /** Alle Teilaufgaben einer Stufe sind gleichzeitig offen. Die Stufe endet, wenn alle erfüllt sind. */
  readonly tasks: readonly StageTask[];
}

/** Missionsstruktur des Trupps (Antennenmast, Generator …). Sie hat Lebenspunkte, kann ausfallen und wird repariert. */
export interface StructureDefinition extends Circle {
  readonly id: string;
  readonly label: string;
  readonly maxHp: number;
  /** Haltezeit der Reparatur in Sekunden. */
  readonly repairSeconds: number;
  /** Anteil der Lebenspunkte nach einer Reparatur (0–1). */
  readonly repairRestore: number;
}

// ---------------------------------------------------------------------------------------------------------------
// Snapshots

export type TaskState = 'locked' | 'available' | 'active' | 'complete';

export interface TaskSnapshot {
  readonly id: string;
  state: TaskState;
  /** 0–1, bei `deliver` und `destroy` die Zahl der erledigten Einheiten. */
  progress: number;
  /** Tick, an dem eine laufende Zeit endet (Haltezeit, Zone, Uplink); 0 solange pausiert. */
  completeAt: number;
  /** Laufende Haltezeit an dieser Aufgabe: die Aufgabe selbst, eine Überlast oder die Reparatur der Struktur. */
  channel?: { operatorId: string; purpose: 'task' | 'overload' | 'repair'; from: number; until: number };
  /** Warum ein Uplink oder eine Zone steht. */
  paused?: 'empty' | 'overload' | 'disabled';
  /** Index des Überlastpunkts, der zurückgesetzt werden muss. */
  overload?: number;
  /** `sync`: Punkt, der zuerst bedient wurde, und Ende des Fensters. */
  syncPoint?: number;
  syncUntil?: number;
}

export type StructureState = 'INTACT' | 'DAMAGED' | 'DISABLED';

export interface GrowthSnapshot extends PositionXZ {
  readonly id: number;
  y: number;
  radius: number;
  hp: number;
  maxHp: number;
  lastHitAt: number;
  lastSpawnAt: number;
}

export interface SupportCallSnapshot extends PositionXZ {
  readonly id: number;
  /** Gerät der Taktikausrüstung (Nachschub und Sperrfeuer aus dem Funkfenster, Orbitalschlag). */
  readonly kind: import('./tactical.ts').TacticalId;
  /** Höhe des Ziels, wenn es nicht am Boden liegt (Pfeil auf einem Felsen). */
  readonly y?: number;
  readonly operatorId: string;
  readonly calledAt: number;
  readonly arrivesAt: number;
  /** MULE: Längsachse des Containers (entlang der Blickrichtung des Schützen). */
  readonly axis?: import('./tacticalDrops.ts').MuleAxis;
  /** Verstärkung: Operator, die über der Marke abspringen. */
  readonly operators?: readonly string[];
}

export interface SupportSnapshot {
  /** Verfügbare Abrufe des Trupps je Art. */
  charges: Partial<Record<SupportKind, number>>;
  /** Laufende und gerade gelandete Abrufe. */
  calls: SupportCallSnapshot[];
  /** Aufgeklärte Kreise (Funkfenster Aufklärung). */
  intel: (PositionXZ & { radius: number })[];
  /** Teamcountdowns: Gerät → Tick, ab dem es für den Trupp wieder bereit ist. Absent: alle bereit. */
  cooldowns?: Partial<Record<import('./tactical.ts').TacticalId, number>>;
  /** Gelandete MULE-Container (bleiben bis zum Einsatzende). */
  mules?: import('./tacticalDrops.ts').MuleSnapshot[];
}

export interface StructureSnapshot extends PositionXZ {
  readonly id: string;
  hp: number;
  maxHp: number;
  state: StructureState;
  /** Der Schwarm greift die Struktur an, solange ihr Uplink läuft. */
  exposed: boolean;
  lastHitAt: number;
}

export interface CarryItemSnapshot extends PositionXZ {
  readonly id: string;
  readonly kind: CarryKind;
  /** Operator, der den Gegenstand trägt. Fehlt, wenn er am Boden liegt. */
  carrier?: string;
}
