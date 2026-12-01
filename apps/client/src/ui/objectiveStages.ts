import {
  CARRY_ITEMS, DIFFICULTIES, NET, SQUAD_TACTICAL, STAGE_RULES, TACTICAL, carryHinders, creepZones, destroyTotal, distanceSquared, missionObjectives, onCreep, signalStrength,
  taskOnLevel,
} from '@freefall/shared';
import { bindings } from '../input/Bindings.ts';
import type { CarryKind, MissionSnapshot, ObjectiveDefinition, ObjectiveSnapshot, PlayerState, PositionXZ, StageTask, SupportKind, TaskSnapshot } from '@freefall/shared';

/** Anzeige gestufter Ziele (8.4A): Zeilen im Einsatz-Overlay, Hinweis an der Interaktion und dringende HUD-Zeilen. */
type Staged = Extract<ObjectiveDefinition, { kind: 'staged' }>;

const secondsUntil = (until: number, tick: number) => Math.max(0, Math.ceil((until - tick) / NET.tickHz));
const percent = (value: number) => `${Math.round(Math.max(0, Math.min(1, value)) * 100)} %`;
const within = (point: PositionXZ, circle: PositionXZ & { radius: number }, extra = 0) => distanceSquared(point, circle) <= (circle.radius + extra) ** 2;
/** Mirrors `REPAIR_REACH` in StagedObjective. */
const REPAIR_REACH = 1.6;

export function stagedObjectives(mission: MissionSnapshot): { objective: Staged; entry: ObjectiveSnapshot }[] {
  return missionObjectives(mission).flatMap((objective) => {
    const entry = mission.objectives.find(({ id }) => id === objective.id);
    return objective.kind === 'staged' && entry ? [{ objective, entry }] : [];
  });
}

/**
 * Kurzer Stand eines gestuften Ziels: laufende Stufe. Mit der Schwierigkeit zählen nur Stufen, die auf ihr Aufgaben haben
 * („Anlage freilegen“ gibt es erst ab Schwer).
 */
export function stagedDetail(objective: Staged, entry: ObjectiveSnapshot, difficultyId?: string): string {
  if (entry.state !== 'available' || entry.stage === undefined) return '';
  const level = DIFFICULTIES.find(({ id }) => id === difficultyId)?.level;
  const shown = objective.stages.map((stage, index) => index === entry.stage || level === undefined ||
    stage.tasks.some((task) => taskOnLevel(task, level)));
  const position = shown.slice(0, entry.stage + 1).filter(Boolean).length;
  return `${objective.stages[entry.stage]?.label ?? ''} · Stufe ${position}/${shown.filter(Boolean).length}`;
}

export interface TaskLine { id: string; label: string; state: TaskSnapshot['state']; detail: string }

export function taskDetail(task: StageTask, state: TaskSnapshot, mission: MissionSnapshot, tick: number): string {
  if (state.state === 'complete') return 'Erledigt';
  const channel = state.channel;
  if (channel && channel.purpose === 'task') return `Läuft · ${percent((tick - channel.from) / Math.max(1, channel.until - channel.from))}`;
  switch (task.kind) {
    case 'interact': return task.holdSeconds ? `${task.holdSeconds} s halten` : 'Bedienen';
    case 'hold': return state.state === 'active' ? state.completeAt ? `${secondsUntil(state.completeAt, tick)} s` : `Zone besetzen · ${percent(state.progress)}` : 'Zone halten';
    case 'sync': return state.state === 'active' && state.syncUntil !== undefined ? `Zweite Konsole · ${secondsUntil(state.syncUntil, tick)} s` : 'Zwei Konsolen gemeinsam';
    case 'deliver':
      if (CARRY_ITEMS[task.item].hidden && !state.progress) return mission.carryItems?.some(({ kind, carrier }) => kind === task.item && carrier)
        ? `${CARRY_ITEMS[task.item].displayName} gefunden · zur Konsole` : 'Suchen · Signalpeiler';
      return `${CARRY_ITEMS[task.item].displayName} ${state.progress}/${task.sources.length}`;
    case 'destroy': return `${state.progress}/${destroyTotal(task)}`;
    case 'uplink': {
      if (state.state !== 'active') return 'Bereit';
      if (channel?.purpose === 'repair') return `Reparatur · ${percent((tick - channel.from) / Math.max(1, channel.until - channel.from))}`;
      if (channel?.purpose === 'overload') return `Zurücksetzen · ${percent((tick - channel.from) / Math.max(1, channel.until - channel.from))}`;
      if (state.paused === 'disabled') return `${structureLabel(mission, task.structure)} ausgefallen · reparieren`;
      if (state.paused === 'overload') return `Überlast · ${percent(state.progress)}`;
      if (state.paused === 'empty') return `Zone besetzen · ${percent(state.progress)}`;
      return `Uplink · ${secondsUntil(state.completeAt, tick)} s`;
    }
  }
}

function structureLabel(mission: MissionSnapshot, id: string): string {
  for (const objective of missionObjectives(mission)) {
    if (objective.kind !== 'staged') continue;
    const structure = objective.structures?.find((entry) => entry.id === id);
    if (structure) return structure.label;
  }
  return 'Struktur';
}

export function taskLines(objective: Staged, entry: ObjectiveSnapshot, mission: MissionSnapshot, tick: number): TaskLine[] {
  if (entry.stage === undefined || entry.state !== 'available') return [];
  const stage = objective.stages[entry.stage];
  return (entry.tasks ?? []).flatMap((state) => {
    const task = stage?.tasks.find(({ id }) => id === state.id);
    return task ? [{ id: task.id, label: task.label, state: state.state, detail: taskDetail(task, state, mission, tick) }] : [];
  });
}

/** Balken des Signalpeilers: Stärke, keine Richtung. */
export function signalBars(strength: number): string {
  const lit = strength > 0 ? Math.max(1, Math.round(strength * STAGE_RULES.signalBars)) : 0;
  return '▮'.repeat(lit) + '▯'.repeat(STAGE_RULES.signalBars - lit);
}

/**
 * Signalpeiler (Datensperre): Stärke des Signals der nächsten verborgenen Codekarte am Boden, solange ihre Aufgabe offen
 * ist. Er zeigt keine Richtung; der Trupp sucht durch Bewegen.
 */
export function signalAlert(mission: MissionSnapshot, position: PositionXZ): { tone: string; label: string; value?: string } | undefined {
  const best = signalAt(mission, position);
  if (best < 0) return undefined;
  return { tone: best > .75 ? 'extract' : 'warn', label: 'Signalpeiler', value: `${signalBars(best)} ${Math.round(best * 100)} %` };
}

/** Stärke (0–1) des Signals der nächsten verborgenen Codekarte am Boden; −1, solange keine Datensperre offen ist. Auch für den Peilton. */
export function signalAt(mission: MissionSnapshot, position: PositionXZ): number {
  let best = -1;
  for (const { objective, entry } of stagedObjectives(mission)) {
    if (entry.state !== 'available' || entry.stage === undefined) continue;
    for (const state of entry.tasks ?? []) {
      const task = objective.stages[entry.stage]?.tasks.find(({ id }) => id === state.id);
      if (task?.kind !== 'deliver' || !CARRY_ITEMS[task.item].hidden || state.state === 'complete') continue;
      for (const item of mission.carryItems ?? []) {
        if (item.kind !== task.item || item.carrier) continue;
        best = Math.max(best, signalStrength(Math.sqrt(distanceSquared(item, position))));
      }
    }
  }
  return best;
}

/**
 * Kriechgeflecht unter dem eigenen Operator: Es bremst und verrät Schritte an den Schwarm, außer geduckt. Die Zeile steht,
 * solange der Operator auf dem Geflecht ist.
 */
export function creepAlert(mission: MissionSnapshot, player: Pick<PlayerState, 'x' | 'z' | 'posture'>): { tone: string; label: string; value?: string } | undefined {
  if (!onCreep(creepZones(mission.nests), player)) return undefined;
  return player.posture?.current === 'CROUCHING'
    ? { tone: 'extract', label: 'Kriechgeflecht', value: 'Geduckt · leise' }
    : { tone: 'warn', label: 'Kriechgeflecht', value: 'Schritte hörbar · ducken' };
}

/** Dringende Zeilen ohne TAB: laufender Uplink, Ausfall, Überlast, Tragegegenstand, Signalpeiler. */
export function stagedAlerts(mission: MissionSnapshot, tick: number, carry?: CarryKind, position?: PositionXZ): { tone: string; label: string; value?: string }[] {
  const alerts: { tone: string; label: string; value?: string }[] = [];
  for (const { objective, entry } of stagedObjectives(mission)) {
    if (entry.state !== 'available' || entry.stage === undefined) continue;
    for (const state of entry.tasks ?? []) {
      const task = objective.stages[entry.stage]?.tasks.find(({ id }) => id === state.id);
      if (task?.kind !== 'uplink' || state.state !== 'active') continue;
      const structure = mission.structures?.find(({ id }) => id === task.structure);
      const integrity = structure ? ` · ${structureLabel(mission, task.structure)} ${percent(structure.hp / structure.maxHp)}` : '';
      alerts.push({ tone: state.paused ? 'warn' : 'extract', label: task.label, value: taskDetail(task, state, mission, tick) + (state.paused === 'disabled' ? '' : integrity) });
    }
  }
  if (carry) alerts.push({ tone: 'extract', label: CARRY_ITEMS[carry].displayName,
    value: carryHinders(carry) ? 'Nur Sekundärwaffe · E zum Ablegen' : 'Zur Konsole bringen · E zum Ablegen' });
  const signal = position && signalAlert(mission, position);
  if (signal) alerts.push(signal);
  alerts.push(...contactAlerts(mission), ...supportAlerts(mission, tick));
  return alerts;
}

/** Himmelsrichtung von `from` nach `to` (Norden ist −z wie auf der Lagekarte). */
export function bearing(from: PositionXZ, to: PositionXZ): string {
  const angle = Math.atan2(to.x - from.x, from.z - to.z);
  const names = ['Nord', 'Nordost', 'Ost', 'Südost', 'Süd', 'Südwest', 'West', 'Nordwest'];
  return names[(Math.round(angle / (Math.PI / 4)) + 8) % 8];
}

/** Während eines Uplinks: Richtung der Durchbrüche nahe der Anlage („Kontakt Nordost“). */
function contactAlerts(mission: MissionSnapshot): { tone: string; label: string; value?: string }[] {
  const sites = stagedObjectives(mission).filter(({ entry }) => entry.tasks?.some(({ id, state }) => id === 'uplink' && state === 'active'))
    .map(({ objective }) => objective);
  if (!sites.length) return [];
  const contacts = new Set<string>();
  for (const nest of mission.nests) {
    if (nest.state !== 'EMERGING') continue;
    for (const site of sites) if (distanceSquared(nest, site) < 75 ** 2) contacts.add(bearing(site, nest));
  }
  return contacts.size ? [{ tone: 'warn', label: 'Kontakt', value: [...contacts].join(' · ') }] : [];
}

/** Funkfenster: verbleibende Abrufe mit ihren Tasten und laufende Abrufe. */
function supportAlerts(mission: MissionSnapshot, tick: number): { tone: string; label: string; value?: string }[] {
  const support = mission.support;
  if (!support) return [];
  const alerts: { tone: string; label: string; value?: string }[] = [];
  for (const call of support.calls) {
    const seconds = secondsUntil(call.arrivesAt, tick);
    const lands = call.kind === 'supply' || call.kind === 'reinforcement';
    if (seconds > 0) alerts.push({ tone: lands ? 'extract' : 'warn', label: TACTICAL[call.kind].displayName,
      value: lands ? `Landung in ${seconds} s` : `Einschlag in ${seconds} s` });
  }
  const ready = SQUAD_TACTICAL.filter((kind) => support.charges[kind as SupportKind]).map((kind) =>
    `${TACTICAL[kind].displayName} ×${support.charges[kind as SupportKind]}`);
  if (ready.length) alerts.push({ tone: 'extract', label: 'Funkfenster', value: `${ready.join(' · ')} · ${bindings.label('TACTICAL_PAD')} Taktikausrüstung` });
  return alerts;
}

/** Hinweis an der Interaktionstaste. Dieselbe Reihenfolge wie `MissionInstance.carryInteraction` und `StagedObjective.interact`. */
export function stagedPrompt(mission: MissionSnapshot, position: PositionXZ, ownId: string, carry: CarryKind | undefined, tick: number): string {
  if (!carry) {
    let best: { kind: CarryKind } | undefined, range = STAGE_RULES.carryPickupRange ** 2;
    for (const item of mission.carryItems ?? []) {
      const distance = distanceSquared(item, position);
      if (!item.carrier && distance <= range) { range = distance; best = item; }
    }
    if (best) return carryHinders(best.kind) ? `${CARRY_ITEMS[best.kind].displayName} aufnehmen · nur Sekundärwaffe`
      : `${CARRY_ITEMS[best.kind].displayName} aufnehmen`;
  }
  const task = taskPrompt(mission, position, ownId, carry, tick);
  if (task) return task;
  return carry ? `${CARRY_ITEMS[carry].displayName} ablegen` : '';
}

function taskPrompt(mission: MissionSnapshot, position: PositionXZ, ownId: string, carry: CarryKind | undefined, tick: number): string {
  for (const { objective, entry } of stagedObjectives(mission)) {
    if (entry.state !== 'available' || entry.stage === undefined) continue;
    const stage = objective.stages[entry.stage];
    for (const state of entry.tasks ?? []) {
      const task = stage?.tasks.find(({ id }) => id === state.id);
      if (!task || state.state === 'complete') continue;
      if (state.channel) {
        if (state.channel.operatorId === ownId) return `${task.label} · ${percent((tick - state.channel.from) / Math.max(1, state.channel.until - state.channel.from))}`;
        continue;
      }
      switch (task.kind) {
        case 'interact':
          if (within(position, task)) return task.holdSeconds ? `${task.label} (${task.holdSeconds} s)` : task.label;
          break;
        case 'hold':
          if (state.state === 'available' && within(position, task)) return `${task.label} halten`;
          break;
        case 'sync': {
          const point = task.points.findIndex((entry) => within(position, entry));
          if (point < 0) break;
          if (state.syncUntil !== undefined && state.syncUntil > tick) {
            if (state.syncPoint !== point) return `${task.label} abschließen`;
            break;
          }
          return task.label;
        }
        case 'deliver':
          if (carry === task.item && within(position, task)) return CARRY_ITEMS[carry].hidden ? `${CARRY_ITEMS[carry].displayName} einlesen`
            : `${CARRY_ITEMS[carry].displayName} abgeben`;
          break;
        case 'uplink': {
          const definition = objective.structures?.find(({ id }) => id === task.structure);
          const structure = mission.structures?.find(({ id }) => id === task.structure);
          if (definition && structure?.state === 'DISABLED' && within(position, definition, REPAIR_REACH))
            return `${definition.label} reparieren (${definition.repairSeconds} s)`;
          const overload = state.overload !== undefined ? task.overload?.points[state.overload] : undefined;
          if (overload && within(position, overload)) return `Überlast zurücksetzen (${task.overload!.holdSeconds} s)`;
          if (state.state === 'available' && within(position, task)) return `${task.label} starten`;
          break;
        }
        case 'destroy': break;
      }
    }
  }
  return '';
}
