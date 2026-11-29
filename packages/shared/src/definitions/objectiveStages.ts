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
export const CARRY_KINDS = ['fuel-cell', 'charge', 'data-core', 'flight-recorder'] as const;
export type CarryKind = typeof CARRY_KINDS[number];

export const CARRY_ITEMS: Readonly<Record<CarryKind, { readonly displayName: string; readonly color: number }>> = {
  'fuel-cell': { displayName: 'Brennstoffzelle', color: 0x58d0ff },
  charge: { displayName: 'Thermitladung', color: 0xff7a2f },
  'data-core': { displayName: 'Datenkern', color: 0x9fff6a },
  'flight-recorder': { displayName: 'Flugschreiber', color: 0xffb21f },
};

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
} as const;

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
  | (Circle & { readonly kind: 'deliver'; readonly item: CarryKind; readonly sources: readonly PositionXZ[] })
  | {
    readonly kind: 'destroy';
    /** Startnester an diesen Positionen. */
    readonly targets: readonly PositionXZ[];
    /** Wucherungen, die mit der Stufe entstehen. */
    readonly growths?: readonly GrowthDefinition[];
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

/** Funkfenster: was ein erfülltes Ziel dem Trupp für den Rest des Einsatzes gibt (Missionskonzept 3.4). */
export const SUPPORT_KINDS = ['supply', 'barrage'] as const;
export type SupportKind = typeof SUPPORT_KINDS[number];
export type ObjectiveGrant = SupportKind | 'recon';
export const isSupportKind = (value: unknown): value is SupportKind => (SUPPORT_KINDS as readonly unknown[]).includes(value);

/**
 * Unterstützung über Funk. Abgerufen an die eigene Markierung. Werte vorläufig (Balance-Registry folgt).
 * - Nachschubabwurf: Kapsel mit Munition, Stims und Granaten; was unter ihr steht, wird zerquetscht.
 * - Sperrfeuer: Granaten in einem Kreis nach einer Vorwarnzeit; es trifft auch Operator.
 */
export const SUPPORT = {
  supply: { displayName: 'Nachschubabwurf', delaySeconds: 6, crushRadius: 2.2, crushDamage: 400,
    contents: ['ammo', 'ammo', 'stims', 'grenades'] as const },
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
  readonly kind: SupportKind;
  readonly operatorId: string;
  readonly calledAt: number;
  readonly arrivesAt: number;
}

export interface SupportSnapshot {
  /** Verfügbare Abrufe des Trupps je Art. */
  charges: Partial<Record<SupportKind, number>>;
  /** Laufende und gerade gelandete Abrufe. */
  calls: SupportCallSnapshot[];
  /** Aufgeklärte Kreise (Funkfenster Aufklärung). */
  intel: (PositionXZ & { radius: number })[];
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
