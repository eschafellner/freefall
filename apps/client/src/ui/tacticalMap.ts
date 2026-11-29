import { CARRY_ITEMS, NET, creepZones, isOptionalObjective, missionObjectives } from '@freefall/shared';
import type { MissionSnapshot, PlayerState, PositionXZ } from '@freefall/shared';

/**
 * Lagekarte (TAB): nur Operator, Markierungen, Ziele, Albatross und Ballon-Extraktion. Points of Interest, Nester, Gegner und
 * Pickups bleiben bewusst draußen, außer in Gebieten, die das Funkfenster „Aufklärung“ aufgedeckt hat (Nester, Fundorte). Die Zustände steuern die Darstellung:
 * - `inactive`: noch nicht aktiv (gesperrtes Ziel, Extraktion vor den Hauptzielen), ausgegraut.
 * - `active`: jetzt erreichbar. `live`: läuft gerade (Verteidigung, Countdown).
 * - `done`: erfüllt. `lost`: gescheitert, abgebrochen, zerstört oder abgeflogen.
 */
export type MapMarkerState = 'inactive' | 'active' | 'live' | 'done' | 'lost';

export interface MapObjective extends PositionXZ {
  readonly id: string;
  readonly label: string;
  readonly primary: boolean;
  readonly state: MapMarkerState;
}

export interface MapExtraction extends PositionXZ {
  readonly label: string;
  readonly state: MapMarkerState;
  /** Zone, in der die Extraktion ausgelöst bzw. gesichert wird (m). */
  readonly radius: number;
}

export interface MapOperator extends PositionXZ {
  readonly id: string;
  readonly slot: number;
  readonly yaw: number;
  readonly own: boolean;
  readonly down: boolean;
  readonly offline: boolean;
}

/** Markierung eines Operators (Ping), in seiner Teamfarbe. `key` wechselt mit jeder neuen Markierung. */
export interface MapPing extends PositionXZ {
  readonly key: string;
  readonly slot: number;
  readonly own: boolean;
  /** Eben gesetzt (unter 1,6 s): die Karte lässt die Markierung kurz aufblinken. */
  readonly fresh: boolean;
}

/** Zeitfenster, in dem eine neue Markierung als frisch gilt (Ticks). */
const FRESH_PING = Math.round(1.6 * NET.tickHz);

/** Eigener Operator, wie er in diesem Frame gezeichnet wird (Prediction), mit der Blickrichtung der Kamera. */
export interface MapPose extends PositionXZ { readonly yaw: number }
export type PoseSource = () => MapPose | undefined;

/** Aufgeklärtes Gebiet (Funkfenster Aufklärung, 8.4B) mit den Nestern und Fundorten darin. */
export interface MapIntel {
  readonly areas: readonly (PositionXZ & { radius: number })[];
  readonly nests: readonly PositionXZ[];
  readonly finds: readonly PositionXZ[];
}

/**
 * Sichtweite für Kriechgeflecht (m): Die Karte zeigt Geflecht, das ein lebender Operator des Trupps sieht oder das die
 * Aufklärung aufgedeckt hat. Das Nest selbst bleibt außerhalb der Aufklärung unmarkiert.
 */
export const MAP_CREEP_SIGHT = 50;

export interface TacticalMapModel {
  readonly objectives: readonly MapObjective[];
  /** Bekanntes Kriechgeflecht um Baue (Kreise); fehlt, wenn keins bekannt ist. */
  readonly creep?: readonly (PositionXZ & { radius: number })[];
  readonly intel?: MapIntel;
  readonly albatross?: MapExtraction;
  readonly balloon?: MapExtraction;
  readonly operators: readonly MapOperator[];
  readonly pings: readonly MapPing[];
}

const shortLabel = (label: string) => label.replace(/^(Kommunikationsanlage|Relaisstation) /, '');

export function tacticalMapModel(mission: MissionSnapshot, players: readonly PlayerState[], ownId: string,
  finds: readonly PositionXZ[] = []): TacticalMapModel {
  const areas = mission.support?.intel ?? [];
  const inside = (point: PositionXZ) => areas.some((area) => (point.x - area.x) ** 2 + (point.z - area.z) ** 2 <= area.radius ** 2);
  const intel: MapIntel | undefined = areas.length ? {
    areas,
    nests: mission.nests.filter((nest) => nest.state !== 'DESTROYING' && nest.state !== 'DESTROYED' && inside(nest)).map(({ x, z }) => ({ x, z })),
    // Verborgene Gegenstände (Codekarte) zeigt die Aufklärung mit den Fundorten.
    finds: [...finds.filter(inside), ...(mission.carryItems ?? []).filter((item) => CARRY_ITEMS[item.kind].hidden && !item.carrier && inside(item))
      .map(({ x, z }) => ({ x, z }))],
  } : undefined;
  const seen = (point: PositionXZ, radius: number) => inside(point) || players.some((player) => player.hp > 0 &&
    (point.x - player.x) ** 2 + (point.z - player.z) ** 2 <= (MAP_CREEP_SIGHT + radius) ** 2);
  const creep = creepZones(mission.nests).filter((zone) => seen(zone, zone.radius)).map(({ x, z, radius }) => ({ x, z, radius }));
  const objectives: MapObjective[] = [];
  for (const objective of missionObjectives(mission)) {
    const target = objective.kind === 'destroy-nests' ? objective.target : objective;
    const entry = mission.objectives.find(({ id }) => id === objective.id);
    if (!target || !entry) continue;
    const state: MapMarkerState = entry.state === 'locked' ? 'inactive' : entry.state === 'available' ? 'active'
      : entry.state === 'defending' ? 'live' : entry.state === 'complete' ? 'done' : 'lost';
    const live = state === 'active' && entry.tasks?.some((task) => task.state === 'active') ? 'live' : state;
    objectives.push({ id: objective.id, x: target.x, z: target.z, label: shortLabel(objective.label),
      primary: !isOptionalObjective(objective), state: live });
  }

  const extraction = mission.extraction;
  const ship = mission.albatross;
  const shipSite = ship ?? mission.plan?.extraction.albatross;
  let albatross: MapExtraction | undefined;
  if (shipSite) {
    const gone = ship?.lifecycleState === 'DESTROYED' || ship?.lifecycleState === 'DEPARTED';
    const state: MapMarkerState = extraction?.method === 'albatross' ? 'live' : gone ? 'lost'
      : mission.primaryObjectivesCompleted && ship?.extractionAvailable && !extraction ? 'active' : 'inactive';
    albatross = { x: shipSite.x, z: shipSite.z, radius: 0, state,
      label: ship?.lifecycleState === 'DEPARTED' ? 'Albatross 02 · abgeflogen' : ship?.lifecycleState === 'DESTROYED' ? 'Albatross 02 · zerstört' : 'Albatross 02' };
  }

  // Mit Plan wird der Ballon in der Abholzone gestartet; ohne Plan (fester Ersatzauftrag) erst, wenn er läuft.
  let balloon: MapExtraction | undefined;
  const pickup = mission.plan?.extraction.balloon;
  if (extraction?.method === 'balloon') {
    balloon = { x: extraction.x, z: extraction.z, radius: extraction.radius, state: 'live', label: 'Ballon' };
  } else if (pickup) {
    balloon = { x: pickup.x, z: pickup.z, radius: pickup.radius, label: `Ballon · ${pickup.label}`,
      state: mission.state === 'EXTRACTION_AVAILABLE' && !extraction ? 'active' : 'inactive' };
  }

  const operators = players.map((player): MapOperator => {
    const connection = mission.operators.find(({ id }) => id === player.id);
    return { id: player.id, slot: player.slot, x: player.x, z: player.z, yaw: player.yaw, own: player.id === ownId,
      down: player.hp <= 0, offline: connection?.connected === false };
  }).sort((a, b) => Number(a.own) - Number(b.own));

  const pings = (mission.pings ?? []).flatMap((ping): MapPing[] => {
    const player = players.find(({ id }) => id === ping.operatorId);
    return player && ping.until > mission.tick
      ? [{ key: `${ping.operatorId}:${ping.at}`, slot: player.slot, x: ping.x, z: ping.z, own: ping.operatorId === ownId,
        fresh: mission.tick - ping.at < FRESH_PING }] : [];
  });

  return { objectives, albatross, balloon, operators, pings, ...(intel && { intel }), ...(creep.length && { creep }) };
}

/**
 * Bildschirmposition eines Weltpunkts auf der kursfesten Minimap: der eigene Operator in der Mitte, die Blickrichtung
 * zeigt nach oben. Vorwärts ist in der Welt (sin yaw, −cos yaw); die Karte dreht deshalb um −yaw.
 */
export function minimapPoint(pose: MapPose, x: number, z: number, scale: number): { x: number; y: number } {
  const cos = Math.cos(pose.yaw), sin = Math.sin(pose.yaw);
  const dx = x - pose.x, dz = z - pose.z;
  return { x: (dx * cos + dz * sin) * scale, y: (dz * cos - dx * sin) * scale };
}
