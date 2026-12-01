/**
 * Taktikausrüstung (docs/TAKTIKAUSRUESTUNG.md): Katalog, Musterregeln und Zustände, gemeinsam für den autoritativen
 * Server und die Anzeige im Client.
 *
 * Bedienung: STRG öffnet ein 3×3-Feld, der Operator zeichnet mit gehaltener LMB ein Muster, der Server prüft es. Passt es
 * zu einem verfügbaren Gerät, zieht der Operator die Pfeilpistole OBD-7 „Dart“ und markiert das Ziel. Der Abruf landet
 * nach `delaySeconds` dort, wo der Pfeil stecken bleibt.
 *
 * Die Punkte sind wie auf einer Telefontastatur nummeriert:
 *
 *     1 2 3
 *     4 5 6
 *     7 8 9
 *
 * Werte vorläufig in diesem Modul; der Umzug in die Balance-Registry folgt mit der Auswahl in der Rüstkammer.
 */
import { SUPPORT } from './objectiveStages.ts';
import { MULE, REINFORCEMENT } from './tacticalDrops.ts';

export const TACTICAL_IDS = ['orbital-strike', 'supply', 'barrage', 'reinforcement'] as const;
export type TacticalId = typeof TACTICAL_IDS[number];
export const isTacticalId = (value: unknown): value is TacticalId => (TACTICAL_IDS as readonly unknown[]).includes(value);

/**
 * Wem Cooldown und Ladungen gehören: `operator` (jeder Operator für sich, eigener Cooldown), `squad` (Truppvorrat aus
 * Relaiszielen) oder `team` (Teamgerät mit gemeinsamem Countdown `cooldownSeconds` für den ganzen Trupp). Truppvorrat
 * und Teamgeräte teilen sich den Funkabstand.
 */
export type TacticalPool = 'operator' | 'squad' | 'team';

/** Einzelgeschoss aus dem Orbit: voller Schaden bis `innerRadius`, dann linear auf `edgeFraction` bei `outerRadius`, dahinter null. */
export interface StrikeEffect {
  readonly kind: 'strike';
  readonly damage: number;
  readonly penetration: number;
  readonly innerRadius: number;
  readonly outerRadius: number;
  readonly edgeFraction: number;
  /** Faktor gegen eigene Missionsstrukturen (Granaten: 0,5). */
  readonly structureFactor: number;
}
export interface BarrageEffect { readonly kind: 'barrage' }
/** MULE: Container vom Himmel (`MULE` in `tacticalDrops.ts`). */
export interface ContainerEffect { readonly kind: 'container' }
/** Verstärkung: Gefallene springen über der Marke ab (`REINFORCEMENT`). */
export interface ReinforcementEffect { readonly kind: 'reinforcement' }
export type TacticalEffect = StrikeEffect | BarrageEffect | ContainerEffect | ReinforcementEffect;

export interface TacticalDefinition {
  readonly id: TacticalId;
  readonly displayName: string;
  /** Punktfolge 1–9, mindestens `PATTERN_MIN_POINTS`, jeder Punkt höchstens einmal, zeichenbar. */
  readonly pattern: readonly number[];
  readonly pool: TacticalPool;
  /** Cooldown ab dem Schuss: eigener (Pool `operator`) oder Teamcountdown (Pool `team`). */
  readonly cooldownSeconds: number;
  /** `unlimited`: nur Cooldown; `objective`: Ladungen vergeben erfüllte Missionsziele (Funkfenster). */
  readonly charges: 'unlimited' | 'objective';
  /** Vorlauf vom Steckenbleiben des Pfeils bis zur Wirkung. */
  readonly delaySeconds: number;
  readonly effect: TacticalEffect;
}

/** Mindestzahl der Punkte eines Musters. */
export const PATTERN_MIN_POINTS = 5;

/** Pfeilpistole OBD-7 „Dart“ (Orbital Beacon Designator). */
export const DESIGNATOR = {
  displayName: 'OBD-7 „Dart“',
  /** Mündungsgeschwindigkeit m/s und Schwerkraft m/s² (leichte Flugbahn). */
  speed: 100,
  gravity: 9.81,
  /** Ohne Treffer in dieser Zeit gilt der Pfeil als Fehlschuss (Cooldown und Ladung zurück). */
  maxFlightSeconds: 1.5,
  /** Ziehen der Pistole, bevor der Pfeil abgefeuert werden kann. */
  drawSeconds: .35,
  /** So lange bleibt die Pistole nach einem richtigen Muster gezogen. */
  armedSeconds: 15,
  /** Stecken gebliebene Pfeile ohne Abruf (Fehlschuss) verschwinden nach dieser Zeit. */
  lingerSeconds: 1.5,
} as const;

export const TACTICAL: Readonly<Record<TacticalId, TacticalDefinition>> = {
  'orbital-strike': {
    id: 'orbital-strike', displayName: 'Orbitalschlag', pattern: [7, 4, 1, 2, 3], pool: 'operator', cooldownSeconds: 90,
    charges: 'unlimited', delaySeconds: 3,
    effect: { kind: 'strike', damage: 3500, penetration: 5, innerRadius: 3, outerRadius: 12, edgeFraction: .2, structureFactor: 1 },
  },
  supply: {
    id: 'supply', displayName: MULE.displayName, pattern: [1, 4, 7, 8, 9], pool: 'team', cooldownSeconds: 150,
    charges: 'unlimited', delaySeconds: 5, effect: { kind: 'container' },
  },
  barrage: {
    id: 'barrage', displayName: SUPPORT.barrage.displayName, pattern: [1, 5, 9, 6, 3], pool: 'squad', cooldownSeconds: 0,
    charges: 'objective', delaySeconds: SUPPORT.barrage.delaySeconds, effect: { kind: 'barrage' },
  },
  reinforcement: {
    id: 'reinforcement', displayName: REINFORCEMENT.displayName, pattern: [1, 2, 3, 5, 8], pool: 'team', cooldownSeconds: 120,
    charges: 'unlimited', delaySeconds: REINFORCEMENT.fallSeconds, effect: { kind: 'reinforcement' },
  },
};

/** Geräte, die vorerst jeder Operator trägt. Später aus dem Loadout (bis zu zwei). */
export const DEFAULT_TACTICAL: readonly TacticalId[] = ['orbital-strike'];
/** Geräte des ganzen Trupps: Truppvorrat aus Relaiszielen (`squad`) und Teamgeräte mit gemeinsamem Countdown (`team`). */
export const SQUAD_TACTICAL: readonly TacticalId[] = TACTICAL_IDS.filter((id) => TACTICAL[id].pool !== 'operator');

/** Spalte und Zeile eines Punkts (0–2). */
export const patternCell = (point: number): { col: number; row: number } => ({ col: (point - 1) % 3, row: Math.floor((point - 1) / 3) });

/** Punkt genau zwischen zwei Punkten, über den ein gerader Strich führt (z. B. 7 → 1 über 4), sonst undefined. */
export function pointBetween(a: number, b: number): number | undefined {
  const from = patternCell(a), to = patternCell(b);
  if ((from.col + to.col) % 2 || (from.row + to.row) % 2) return undefined;
  const middle = ((from.row + to.row) / 2) * 3 + (from.col + to.col) / 2 + 1;
  return middle === a || middle === b ? undefined : middle;
}

/** Formal gültige Punktfolge: ganze Zahlen 1–9, jeder Punkt höchstens einmal, 1–9 Punkte. */
export function isPatternShape(value: unknown): value is number[] {
  if (!Array.isArray(value) || !value.length || value.length > 9) return false;
  const seen = new Set<number>();
  for (const point of value) {
    if (!Number.isInteger(point) || point < 1 || point > 9 || seen.has(point)) return false;
    seen.add(point);
  }
  return true;
}

/**
 * Zeichenbar: Kein Schritt führt über einen noch nicht angewählten Punkt. Ein solcher Punkt würde beim Ziehen berührt
 * und damit angewählt, das Muster ließe sich also nie so zeichnen.
 */
export function drawablePattern(pattern: readonly number[]): boolean {
  if (!isPatternShape(pattern)) return false;
  const visited = new Set<number>([pattern[0]]);
  for (let i = 1; i < pattern.length; i++) {
    const middle = pointBetween(pattern[i - 1], pattern[i]);
    if (middle !== undefined && !visited.has(middle)) return false;
    visited.add(pattern[i]);
  }
  return true;
}

export const samePattern = (a: readonly number[], b: readonly number[]): boolean =>
  a.length === b.length && a.every((point, i) => point === b[i]);

/** Gerät mit genau diesem Muster unter den angebotenen, sonst undefined. Die Reihenfolge zählt. */
export function matchPattern(pattern: readonly number[], offered: readonly TacticalId[] = TACTICAL_IDS): TacticalId | undefined {
  return offered.find((id) => samePattern(TACTICAL[id].pattern, pattern));
}

/** Prüft den Katalog: Mindestlänge, Zeichenbarkeit, Eindeutigkeit, Werte der Wirkung. Liefert die Fehler. */
export function tacticalCatalogIssues(catalog: Readonly<Record<string, TacticalDefinition>> = TACTICAL): string[] {
  const issues: string[] = [];
  const seen = new Map<string, string>();
  for (const [id, entry] of Object.entries(catalog)) {
    if (entry.id !== id) issues.push(`${id}: id stimmt nicht mit dem Schlüssel überein`);
    if (entry.pattern.length < PATTERN_MIN_POINTS) issues.push(`${id}: Muster braucht mindestens ${PATTERN_MIN_POINTS} Punkte`);
    if (!drawablePattern(entry.pattern)) issues.push(`${id}: Muster ${entry.pattern.join('-')} ist nicht zeichenbar`);
    const key = entry.pattern.join('-');
    const other = seen.get(key);
    if (other) issues.push(`${id}: Muster ${key} ist schon an ${other} vergeben`);
    seen.set(key, id);
    if (!(entry.delaySeconds >= 0) || !(entry.cooldownSeconds >= 0)) issues.push(`${id}: Zeiten müssen ≥ 0 sein`);
    if (entry.pool === 'team' && !(entry.cooldownSeconds > 0)) issues.push(`${id}: Teamgeräte brauchen einen Countdown`);
    const effect = entry.effect;
    if (effect.kind === 'strike' && !(effect.innerRadius >= 0 && effect.innerRadius < effect.outerRadius &&
        effect.edgeFraction >= 0 && effect.edgeFraction <= 1 && effect.damage > 0 && effect.penetration >= 1 && effect.penetration <= 7)) {
      issues.push(`${id}: Wirkung ungültig (Radien, Randanteil, Schaden oder Penetration)`);
    }
  }
  return issues;
}

const catalogIssues = tacticalCatalogIssues();
if (catalogIssues.length) throw new Error(`Ungültiger Taktikkatalog:\n  - ${catalogIssues.join('\n  - ')}`);

/** Client → Server: Muster des offenen Eingabefelds (`tactical-pattern`). */
export const TACTICAL_PATTERN_MESSAGE = 'tactical-pattern';
export interface TacticalPatternRequest {
  readonly pattern: readonly number[];
  /** Lebensnummer, damit ein Muster nie in ein neues Leben fällt. */
  readonly life: number;
}

/** Einmaliger Befehl im Input: Eingabefeld öffnen oder schließen bzw. die gezogene Pistole wegstecken. */
export type TacticalCommand = 'open' | 'close';

/** Zustand der Taktikausrüstung eines Operators im Player-Snapshot. Absent: bereit, keine Cooldowns. */
export interface TacticalState {
  /** `pad`: Eingabefeld offen; `armed`: OBD-7 gezogen. Absent: bereit. */
  mode?: 'pad' | 'armed';
  /** Gerät, für das die Pfeilpistole gezogen ist. */
  equipment?: TacticalId;
  /** Erster Tick, an dem der Pfeil fliegen darf, und Ende der Bereitschaft. */
  readyAt?: number;
  until?: number;
  /** Laufende eigene Cooldowns: Gerät → Tick, ab dem es wieder bereit ist. */
  cooldowns?: Partial<Record<TacticalId, number>>;
}

/** Pfeil der OBD-7 im Player-Snapshot. */
export interface DartState {
  id: number;
  owner: string;
  equipment: TacticalId;
  x: number;
  y: number;
  z: number;
  /** Abschuss (Tick, Mündung, Geschwindigkeit) solange er fliegt. Der Client rechnet die Flugbahn selbst. */
  launch?: { tick: number; x: number; y: number; z: number; vx: number; vy: number; vz: number };
  /** Tick, an dem er stecken blieb. */
  stuckAt?: number;
  /** Horden-ID des Gegners, in dem er steckt. */
  enemy?: number;
  /** Der Pfeil hat kein gültiges Ziel (Fehlschuss oder kein freier Himmel): keine Leuchtmarke. */
  void?: true;
}

/** Rückmeldecodes (`mission-feedback`). */
export const TACTICAL_FEEDBACK = {
  wrong: 'tactical-wrong',
  cooldown: 'tactical-cooldown',
  noCharge: 'tactical-no-charge',
  radioBusy: 'tactical-radio-busy',
  busy: 'tactical-busy',
  unavailable: 'tactical-unavailable',
  armed: 'tactical-armed',
  expired: 'tactical-expired',
  fired: 'tactical-fired',
  called: 'tactical-called',
  miss: 'tactical-miss',
  noSky: 'tactical-no-sky',
  /** Teamgerät: der gemeinsame Countdown läuft noch. */
  teamCooldown: 'tactical-team-cooldown',
  /** Verstärkung: kein Operator ist gefallen. */
  noFallen: 'tactical-no-fallen',
  /** MULE oder Verstärkung: kein ebener, freier Platz am Ziel. */
  noGround: 'tactical-no-ground',
} as const;

/** Schadensanteil eines Orbitalschlags in `distance` Metern (vor Rüstung, Resistenz und Beziehung). */
export function strikeFalloff(distance: number, effect: Pick<StrikeEffect, 'innerRadius' | 'outerRadius' | 'edgeFraction'>): number {
  if (!(distance <= effect.outerRadius)) return 0;
  if (distance <= effect.innerRadius) return 1;
  const t = (distance - effect.innerRadius) / (effect.outerRadius - effect.innerRadius);
  return 1 - t * (1 - effect.edgeFraction);
}
