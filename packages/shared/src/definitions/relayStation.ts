/**
 * Relaisstation (8.4B, docs/MISSIONSKONZEPT.md › 3): Bauplan der Anlage und Baukasten für Relaisziele. Welt (Kollider),
 * Server (Ziel mit Stufen) und Client (Modelle) rechnen aus demselben Ort und derselben Vierteldrehung.
 */
import type { PositionXZ } from '../config/movement.ts';
import { openGround } from '../config/worldGeometry.ts';
import type { Circle, ObjectiveDefinition, Obstacle, WorldDefinition } from './missions.ts';
import type { GrowthDefinition, ObjectiveGrant, ObjectiveStage, StageTask } from './objectiveStages.ts';

export type RelayPartKind = 'mast' | 'generator' | 'console' | 'switch' | 'aligner' | 'sandbag';

export interface RelayPart extends PositionXZ {
  readonly kind: RelayPartKind;
  readonly halfX: number;
  readonly halfZ: number;
  readonly height: number;
  /** Blickrichtung des Bauteils (Vierteldrehungen, 0: lokale -Z). */
  readonly turn: number;
}

export interface RelayCompound {
  readonly center: PositionXZ;
  readonly turn: number;
  readonly parts: readonly RelayPart[];
  readonly obstacles: readonly Obstacle[];
  /** Bedienpunkte vor den Bauteilen. */
  readonly console: Circle;
  readonly socket: Circle;
  readonly switches: readonly Circle[];
  readonly aligners: readonly [Circle, Circle];
  /** Wucherungen am Mast (Störung „Schwarmbefall“), lokale Lage und Höhe. */
  readonly growths: readonly (PositionXZ & { y: number })[];
  /** Ort des Keimnests unter der Anlage (Störung „Unterhöhlt“): zwischen Mast, Generator und Richtantenne. */
  readonly nest: PositionXZ;
}

/** Halbe Kantenlänge des Sandsackrings; die Uplink-Zone liegt knapp innerhalb. */
export const RELAY_HALF = 9.5;
export const RELAY_ZONE_RADIUS = 9;
export const RELAY_MAST_RADIUS = 1;

/** FNV-1a: deterministisch und in jedem Browser gleich (keine Fließkomma-Funktionen). */
function hash(text: string): number {
  let value = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) value = Math.imul(value ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return value;
}

/** Vierteldrehung einer Anlage aus ihrer ID und Lage. */
export const relayTurn = (id: string, { x, z }: PositionXZ): number => hash(id + '@' + Math.round(x) + ',' + Math.round(z)) % 4;

function rotate(turn: number, x: number, z: number): [number, number] {
  switch (turn & 3) {
    case 1: return [-z, x];
    case 2: return [-x, -z];
    case 3: return [z, -x];
    default: return [x, z];
  }
}

// Lokaler Grundriss (Meter). Lücken im Ring: lokal Nord (-Z), Ost (+X) und Süd (+Z); West ist geschlossen.
type Local = readonly [kind: RelayPartKind, x: number, z: number, halfX: number, halfZ: number, height: number, turn: number];
const PARTS: readonly Local[] = [
  ['mast', 0, 0, .7, .7, 14, 0],
  ['generator', -7.2, 0, .8, 1.3, 1.7, 1],
  ['console', 2.8, 2.8, .55, .35, 1.25, 2],
  ['switch', 7.8, -7.8, .35, .35, 1.5, 3],
  ['switch', -7.8, 7.8, .35, .35, 1.5, 1],
  ['aligner', 7.4, 7.4, .45, .45, 1.2, 3],
  ['aligner', -7.4, -7.4, .45, .45, 1.2, 1],
  // Sandsäcke: Nord und Süd mit Lücke in der Mitte, Ost mit Lücke, West geschlossen.
  // Die Lücken sind 6 m breit, damit das Navigationsraster sie bei jeder Lage sicher als frei erkennt.
  ['sandbag', -6.25, -RELAY_HALF, 3.25, .3, 1.1, 0], ['sandbag', 6.25, -RELAY_HALF, 3.25, .3, 1.1, 0],
  ['sandbag', -6.25, RELAY_HALF, 3.25, .3, 1.1, 0], ['sandbag', 6.25, RELAY_HALF, 3.25, .3, 1.1, 0],
  ['sandbag', RELAY_HALF, -6.25, .3, 3.25, 1.1, 0], ['sandbag', RELAY_HALF, 6.25, .3, 3.25, 1.1, 0],
  ['sandbag', -RELAY_HALF, 0, .3, RELAY_HALF + .3, 1.1, 0],
];
const POINT = 1.4;
const GROWTHS: readonly (readonly [number, number, number])[] = [
  [.8, 1.5, 0], [-.8, 2.5, .2], [0, 3.5, .8], [.2, 4.6, -.8], [-.45, 1.1, -.8], [.8, 5.6, .3],
];

/**
 * Bauplan einer Relaisanlage. `ground` ist die Bodenhöhe der eingeebneten Fläche in Welten mit Gelände; ohne Gelände
 * beginnen die Kollider am Boden.
 */
export function relayCompound(center: PositionXZ, turn: number, ground?: number): RelayCompound {
  const place = (x: number, z: number): PositionXZ => {
    const [dx, dz] = rotate(turn, x, z);
    return { x: center.x + dx, z: center.z + dz };
  };
  const parts = PARTS.map(([kind, x, z, halfX, halfZ, height, facing]): RelayPart => ({
    kind, ...place(x, z), halfX: turn & 1 ? halfZ : halfX, halfZ: turn & 1 ? halfX : halfZ, height, turn: (facing + turn) & 3,
  }));
  const obstacles = parts.map(({ x, z, halfX, halfZ, height }): Obstacle => ground === undefined
    ? { x, z, halfX, halfZ, height, kind: 'relay', surface: 'metal' }
    : { x, z, halfX, halfZ, bottom: ground - .3, height: ground + height, kind: 'relay', surface: 'metal' });
  const point = (x: number, z: number): Circle => ({ ...place(x, z), radius: POINT });
  return {
    center, turn, parts, obstacles,
    console: point(2.8, 3.9),
    socket: point(-5.7, 0),
    switches: [point(6.7, -6.7), point(-6.7, 6.7)],
    aligners: [point(6.3, 6.3), point(-6.3, -6.3)],
    growths: GROWTHS.map(([x, y, z]) => ({ ...place(x, z), y })),
    nest: place(-3.8, -4.2),
  };
}

export type RelayFault = 'power' | 'infestation' | 'cable' | 'alignment' | 'datalock' | 'undermined';
const FAULTS: readonly RelayFault[] = ['power', 'infestation', 'cable', 'alignment', 'datalock', 'undermined'];
/** Ab welcher Schwierigkeitsstufe die erste, zweite und dritte Störung auftritt (1/1/2/2/2/3/3 Störungen). */
export const RELAY_FAULT_LEVELS = [1, 3, 6] as const;
/** Ab welcher Schwierigkeitsstufe eine Störung überhaupt vorkommt (Missionskonzept 3.3: Datensperre 3, Unterhöhlt 4). */
export const RELAY_FAULT_MIN: Readonly<Record<RelayFault, number>> = {
  power: 1, infestation: 1, cable: 1, alignment: 1, datalock: 3, undermined: 4,
};

/** Reihenfolge der Störungen einer Anlage: zuerst Stromausfall oder Schwarmbefall, dann zwei der übrigen fünf. */
export function relayFaults(id: string, center: PositionXZ): readonly RelayFault[] {
  const h = hash('faults/' + id + '@' + Math.round(center.x) + ',' + Math.round(center.z));
  const first: RelayFault = h & 1 ? 'power' : 'infestation';
  const rest = FAULTS.filter((fault) => fault !== first);
  const a = (h >>> 1) % rest.length;
  const b = (a + 1 + (h >>> 4) % (rest.length - 1)) % rest.length;
  return [first, rest[a], rest[b]];
}

/**
 * Ersatz für eine Störung, die auf der Stufe ihres Platzes noch nicht vorkommt (Unterhöhlt auf dem zweiten Platz, der ab
 * Stufe 3 gilt): die erste freie Störung, die dort schon vorkommt.
 */
export function relayFaultStandIn(faults: readonly RelayFault[], level: number): RelayFault {
  return (['cable', 'alignment', 'power', 'infestation', 'datalock'] as const)
    .find((fault) => !faults.includes(fault) && RELAY_FAULT_MIN[fault] <= level) ?? 'cable';
}

/** Fundort der Codekarte (Datensperre): bei einem gefallenen Operator oder in einem Feldlager. */
export const relayCache = (id: string): 'fallen' | 'camp' => hash('cache/' + id) & 1 ? 'camp' : 'fallen';

/** Fundort der Codekarte: freie Fläche 44–64 m von der Anlage, abseits der Brennstoffzelle. */
export function relayCodeSource(world: WorldDefinition, id: string, center: PositionXZ, avoid?: PositionXZ): PositionXZ {
  const start = hash('code/' + id) % 8;
  for (const distance of [50, 44, 58, 64]) {
    for (let k = 0; k < 8; k++) {
      const [dx, dz] = DIRECTIONS[(start + k) % 8];
      const x = Math.round((center.x + dx * distance) * 10) / 10, z = Math.round((center.z + dz * distance) * 10) / 10;
      if (avoid && (x - avoid.x) ** 2 + (z - avoid.z) ** 2 < 14 ** 2) continue;
      if (openGround(world, x, z, 2.4)) return { x, z };
    }
  }
  return { x: center.x, z: center.z - RELAY_HALF - 6 };
}

// Ohne trigonometrische Funktionen, damit die Lage in jeder Laufzeit gleich ist.
const DIRECTIONS = [[0, 1], [.7071, .7071], [1, 0], [.7071, -.7071], [0, -1], [-.7071, -.7071], [-1, 0], [-.7071, .7071]] as const;

/** Fundort der Brennstoffzelle: freie Fläche 28–42 m von der Anlage, Richtung aus der Anlagen-ID. */
export function relayFuelSource(world: WorldDefinition, id: string, center: PositionXZ): PositionXZ {
  const start = hash('fuel/' + id) % 8;
  for (const distance of [32, 26, 40]) {
    for (let k = 0; k < 8; k++) {
      const [dx, dz] = DIRECTIONS[(start + k) % 8];
      const x = Math.round((center.x + dx * distance) * 10) / 10, z = Math.round((center.z + dz * distance) * 10) / 10;
      if (openGround(world, x, z, 1.6)) return { x, z };
    }
  }
  return { x: center.x, z: center.z + RELAY_HALF + 4 };
}

export interface RelayOptions {
  readonly id: string;
  readonly label: string;
  readonly center: PositionXZ;
  readonly world: WorldDefinition;
  /** `defend`: Uplink nach Schwierigkeit mit Überlast. `activate`: kurzer Uplink von 20 s. */
  readonly mode: 'defend' | 'activate';
  readonly grants?: readonly ObjectiveGrant[];
  readonly optional?: boolean;
  readonly requires?: string | readonly string[];
}

/** Lebenspunkte des Antennenmasts und einer Wucherung (vorläufig). */
export const RELAY_MAST_HP = 1200;
export const RELAY_GROWTH_HP = 140;

/** Gestuftes Relaisziel: Diagnose, Instandsetzen (Störungen nach Schwierigkeit), Uplink. */
export function relayObjective(options: RelayOptions): ObjectiveDefinition {
  const { id, label, center, world, mode } = options;
  const turn = relayTurn(id, center);
  const site = relayCompound({ x: center.x, z: center.z }, turn);
  const mast = id + '-mast';
  const faults = relayFaults(id, center);
  const tasks: StageTask[] = [];
  /** Stufe „Anlage freilegen“ vor der Instandsetzung (Unterhöhlt). */
  const clear: StageTask[] = [];
  const fuel = relayFuelSource(world, id, center);
  const add = (fault: RelayFault, minLevel: number, maxLevel?: number) => {
    const level = { minLevel, ...(maxLevel !== undefined && { maxLevel }) };
    if (fault === 'power') {
      tasks.push({ id: 'power', kind: 'deliver', label: 'Brennstoffzelle einsetzen', item: 'fuel-cell', sources: [fuel], ...site.socket, ...level });
    } else if (fault === 'datalock') {
      tasks.push({ id: 'datalock', kind: 'deliver', label: 'Codekarte finden und einlesen', item: 'code-card',
        sources: [relayCodeSource(world, id, center, fuel)], ...site.console, cache: relayCache(id), ...level });
    } else if (fault === 'undermined') {
      clear.push({ id: 'undermined', kind: 'destroy', label: 'Keimnest unter der Anlage vernichten', targets: [], emerge: [site.nest], ...level });
    } else if (fault === 'infestation') {
      const growths: GrowthDefinition[] = site.growths.slice(0, 4).map((growth, k) =>
        ({ id: id + '-growth-' + k, ...growth, radius: .42, hp: RELAY_GROWTH_HP, anchor: { x: center.x, z: center.z } }));
      tasks.push({ id: 'infestation', kind: 'destroy', label: 'Wucherungen am Mast zerschießen', targets: [], growths, ...level });
    } else if (fault === 'cable') {
      site.switches.slice(0, 2).forEach((point, k) =>
        tasks.push({ id: 'cable-' + (k + 1), kind: 'interact', label: `Kabelbruch ${k + 1}/2 flicken`, ...point, holdSeconds: 4, ...level }));
    } else {
      tasks.push({ id: 'alignment', kind: 'sync', label: 'Antenne ausrichten', points: site.aligners, windowSeconds: 1.5,
        soloWindowSeconds: 8, ...level });
    }
  };
  faults.forEach((fault, index) => {
    const slot = RELAY_FAULT_LEVELS[index];
    const minLevel = Math.max(slot, RELAY_FAULT_MIN[fault]);
    add(fault, minLevel);
    // Kommt die Störung auf der Stufe ihres Platzes noch nicht vor, vertritt sie dort eine andere.
    if (minLevel > slot) add(relayFaultStandIn(faults, slot), slot, minLevel - 1);
  });
  const zone = { x: center.x, z: center.z, radius: RELAY_ZONE_RADIUS };
  const uplink: StageTask = mode === 'defend'
    ? { id: 'uplink', kind: 'uplink', label: 'Uplink', structure: mast, ...zone,
      overload: { minSeconds: 18, maxSeconds: 28, holdSeconds: 2, points: site.switches } }
    : { id: 'uplink', kind: 'uplink', label: 'Uplink', structure: mast, ...zone, seconds: 20 };
  const stages: ObjectiveStage[] = [
    { id: 'diagnose', label: 'Lage erfassen', tasks: [{ id: 'diagnose', kind: 'interact', label: 'Diagnose starten', ...site.console }] },
    // Ohne Aufgabe auf der Schwierigkeit (Unterhöhlt erst ab Stufe 4) überspringt das Ziel diese Stufe.
    ...(clear.length ? [{ id: 'clear', label: 'Anlage freilegen', tasks: clear }] : []),
    { id: 'repair', label: 'Instandsetzen', tasks },
    { id: 'uplink', label: mode === 'defend' ? 'Uplink halten' : 'Uplink', tasks: [uplink] },
  ];
  return {
    id, label, kind: 'staged', x: center.x, z: center.z, radius: RELAY_HALF, stages,
    structures: [{ id: mast, label: 'Antennenmast', x: center.x, z: center.z, radius: RELAY_MAST_RADIUS, maxHp: RELAY_MAST_HP,
      repairSeconds: 6, repairRestore: .4 }],
    site: { layout: 'relay', turn },
    ...(options.grants?.length && { grants: options.grants }),
    ...(options.optional !== undefined && { optional: options.optional }),
    ...(options.requires !== undefined && { requires: options.requires }),
  };
}
