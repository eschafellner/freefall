/**
 * Laufzeit eines gestuften Ziels (8.4A). Die Stufen laufen nacheinander, die Teilaufgaben einer Stufe parallel. Der
 * ObjectiveManager besitzt den Zielzustand; diese Klasse führt Stufe, Teilaufgaben und Haltezeiten und meldet über
 * `changed`, wann ein neuer Zustand gesendet werden muss. Bausteine: `packages/shared/src/definitions/objectiveStages.ts`.
 */
import { NET, STAGE_RULES, distanceSquared, isOperatorGrounded, taskOnLevel, uplinkSeconds } from '@freefall/shared';
import type { Circle, MissionEvent, ObjectiveDefinition, ObjectiveSnapshot, OperatorPosition, PositionXZ, StageTask, TaskSnapshot, WorldDefinition } from '@freefall/shared';
import type { SimPlayer } from '../simulation/Player.ts';
import type { CarrySystem } from './CarryItems.ts';
import type { MissionStructures } from './MissionStructures.ts';
import type { SwarmGrowths } from './SwarmGrowths.ts';

export type StagedDefinition = Extract<ObjectiveDefinition, { kind: 'staged' }>;

/** Was ein gestuftes Ziel über einen Operator wissen muss. Ein `SimPlayer` erfüllt es. */
export type StageOperator = PositionXZ & Partial<Pick<SimPlayer, 'id' | 'hp' | 'carry'>> & {
  readonly input?: { readonly fire?: boolean };
  readonly equipment?: { readonly action?: string };
};
/** Lebender Operator im Tick (mit Höhe für die Bodenprüfung). */
export type LivingOperator = StageOperator & OperatorPosition;

export interface StageServices {
  emit(event: MissionEvent): void;
  /** Rückmeldung an einen Operator (`mission-feedback`). */
  feedback(operatorId: string, code: string): void;
  /** Eigener Zufallsstrom der Ziele (Überlastzeiten). Andere Ströme bleiben unberührt. */
  random(): number;
  structures?: MissionStructures;
  carry?: CarrySystem;
  /** Wucherungen (Störung „Schwarmbefall“). Ohne sie entfallen Wucherungen einer `destroy`-Aufgabe. */
  growths?: SwarmGrowths;
  /**
   * Lässt an einer Position ein Keimnest aufbrechen (Störung „Unterhöhlt“). Fällt es, meldet der Server die Position
   * über `nestDestroyed`. Ohne diesen Dienst entfallen aufbrechende Nester einer `destroy`-Aufgabe.
   */
  emerge?(position: PositionXZ, tick: number): boolean;
  difficultyLevel: number;
}

/** Reichweite um eine Struktur, in der die Reparatur beginnt. */
const REPAIR_REACH = 1.6;

interface Channel {
  readonly operatorId: string;
  readonly task: number;
  readonly purpose: 'task' | 'overload' | 'repair';
  readonly target: Circle;
  readonly until: number;
  hp: number;
}

interface TaskRuntime {
  readonly task: StageTask;
  readonly state: TaskSnapshot;
  /** Gesamtdauer zeitgebundener Aufgaben (hold, uplink) in Ticks und die verbleibende Zeit, solange sie pausieren. */
  duration: number;
  remaining: number;
  nextOverloadAt: number;
  /** Abgegebene oder zerstörte Einheiten (deliver, destroy). */
  count: number;
  /** `destroy`: Zahl der Einheiten (Startnester und entstandene Wucherungen). */
  total: number;
  /** `deliver`: Gegenstände dieser Aufgabe; was beim Abschluss noch liegt, verschwindet. */
  items: string[];
}

const ticks = (seconds: number): number => Math.max(1, Math.ceil(seconds * NET.tickHz));
const key = ({ x, z }: PositionXZ): string => x + ',' + z;
const within = (point: PositionXZ, circle: Circle, extra = 0): boolean => distanceSquared(point, circle) <= (circle.radius + extra) ** 2;

export class StagedObjective {
  readonly definition: StagedDefinition;
  done = false;
  private stageIndex = -1;
  private tasks: TaskRuntime[] = [];
  private readonly channels = new Map<string, Channel>();
  /** Startnester, die schon gefallen sind (auch vor ihrer Stufe). */
  private readonly destroyed = new Set<string>();
  /** Aufgebrochene Nester (Unterhöhlt), deren Fall die Aufgabe zählt. */
  private readonly emerged = new Set<string>();
  /** Wucherungen der laufenden Stufe und ihre Aufgabe. */
  private readonly growthTasks = new Map<number, TaskRuntime>();
  private livingCount = 1;
  private readonly state: ObjectiveSnapshot;
  private readonly services: StageServices;
  private readonly changed: (tick: number) => void;

  constructor(definition: StagedDefinition, state: ObjectiveSnapshot, services: StageServices, changed: (tick: number) => void) {
    this.definition = definition;
    this.state = state;
    this.services = services;
    this.changed = changed;
  }

  /** Läuft ein Uplink oder eine Zone mit Operator darin? Der Director gibt dann der Verteidigung Vorrang. */
  get defending(): boolean {
    return this.tasks.some(({ task, state }) => (task.kind === 'uplink' || task.kind === 'hold') && state.state === 'active' && !state.paused);
  }

  /** Ort eines laufenden Uplinks dieses Ziels. */
  get uplinkFocus(): PositionXZ | undefined {
    if (this.done) return undefined;
    const runtime = this.tasks.find(({ task, state }) => task.kind === 'uplink' && state.state === 'active');
    return runtime && runtime.task.kind === 'uplink' ? { x: runtime.task.x, z: runtime.task.z } : undefined;
  }

  start(tick: number): void {
    if (this.stageIndex < 0) this.startStage(0, tick);
  }

  private startStage(index: number, tick: number): void {
    const stage = this.definition.stages[index];
    this.stageIndex = index;
    // Aufgaben über der Schwierigkeit entfallen (z. B. die zweite und dritte Störung einer Relaisstation).
    this.tasks = stage.tasks.filter((task) => taskOnLevel(task, this.services.difficultyLevel)).map((task) => ({
      task, state: { id: task.id, state: 'available', progress: 0, completeAt: 0 }, duration: 0, remaining: 0, nextOverloadAt: 0, count: 0,
      total: task.kind === 'deliver' ? task.sources.length : task.kind === 'destroy' ? task.targets.length : 1, items: [],
    }));
    this.state.stage = index;
    this.state.tasks = this.tasks.map(({ state }) => state);
    this.state.progress = index / this.definition.stages.length;
    this.services.emit({ type: 'ObjectiveStageStarted', tick, objectiveId: this.definition.id, stage: index });
    for (const runtime of this.tasks) {
      const { task } = runtime;
      if (task.kind === 'deliver') for (const source of task.sources) {
        const id = this.services.carry?.spawn(task.item, source);
        if (id) runtime.items.push(id);
      }
      if (task.kind === 'destroy') {
        runtime.count = task.targets.filter((target) => this.destroyed.has(key(target))).length;
        runtime.state.progress = runtime.count;
        const growths = this.services.growths;
        if (growths) for (const growth of task.growths ?? []) {
          this.growthTasks.set(growths.spawn(growth, tick), runtime);
          runtime.total++;
        }
        for (const position of task.emerge ?? []) {
          if (this.destroyed.has(key(position)) || !this.services.emerge?.(position, tick)) continue;
          this.emerged.add(key(position));
          runtime.total++;
        }
      }
    }
    this.changed(tick);
    if (!this.tasks.length) {
      this.advance(tick);
      return;
    }
    for (const runtime of this.tasks) {
      if (runtime.task.kind === 'destroy' && runtime.count >= runtime.total) this.completeTask(runtime, tick);
    }
  }

  /** Nächste Stufe oder Abschluss, wenn alle Aufgaben der laufenden Stufe erfüllt sind. */
  private advance(tick: number): void {
    if (!this.tasks.every(({ state: entry }) => entry.state === 'complete')) return;
    if (this.stageIndex + 1 < this.definition.stages.length) this.startStage(this.stageIndex + 1, tick);
    else {
      this.done = true;
      this.state.progress = 1;
    }
  }

  growthDestroyed(id: number, tick: number): void {
    const runtime = this.growthTasks.get(id);
    if (!runtime) return;
    this.growthTasks.delete(id);
    if (runtime.state.state === 'complete' || !this.tasks.includes(runtime)) return;
    runtime.count++;
    runtime.state.progress = runtime.count;
    if (runtime.count >= runtime.total) this.completeTask(runtime, tick);
    else this.changed(tick);
  }

  private completeTask(runtime: TaskRuntime, tick: number): void {
    if (runtime.state.state === 'complete') return;
    const { task, state } = runtime;
    state.state = 'complete';
    state.progress = runtime.total;
    state.completeAt = 0;
    delete state.paused;
    delete state.overload;
    delete state.channel;
    delete state.syncPoint;
    delete state.syncUntil;
    if (task.kind === 'uplink') this.services.structures?.setExposed(task.structure, false);
    if (runtime.items.length) this.services.carry?.remove(runtime.items);
    for (const [id, channel] of this.channels) if (this.tasks[channel.task] === runtime) this.channels.delete(id);
    this.changed(tick);
    this.advance(tick);
  }

  private openChannel(player: StageOperator, task: number, purpose: Channel['purpose'], target: Circle, seconds: number, tick: number): void {
    const until = tick + ticks(seconds);
    this.channels.set(player.id!, { operatorId: player.id!, task, purpose, target, until, hp: player.hp ?? 0 });
    this.tasks[task].state.channel = { operatorId: player.id!, purpose, from: tick, until };
    this.changed(tick);
  }

  private closeChannel(id: string, tick: number): Channel | undefined {
    const channel = this.channels.get(id);
    if (!channel) return undefined;
    this.channels.delete(id);
    const state = this.tasks[channel.task]?.state;
    if (state?.channel?.operatorId === id) delete state.channel;
    this.changed(tick);
    return channel;
  }

  /** E eines Operators. Liefert true, wenn die Eingabe etwas bewirkt hat. */
  interact(player: StageOperator, tick: number): boolean {
    if (this.done || this.stageIndex < 0 || !player.id || this.channels.has(player.id)) return false;
    for (let index = 0; index < this.tasks.length; index++) {
      const runtime = this.tasks[index];
      const { task, state } = runtime;
      if (state.state === 'complete' || state.channel) continue;
      if (task.kind === 'interact') {
        if (!within(player, task)) continue;
        if (task.holdSeconds) this.openChannel(player, index, 'task', task, task.holdSeconds, tick);
        else this.completeTask(runtime, tick);
        return true;
      }
      if (task.kind === 'hold') {
        if (state.state !== 'available' || !within(player, task)) continue;
        runtime.duration = runtime.remaining = ticks(task.seconds);
        state.state = 'active';
        state.completeAt = tick + runtime.remaining;
        this.changed(tick);
        return true;
      }
      if (task.kind === 'sync') {
        const point = task.points.findIndex((entry) => within(player, entry));
        if (point < 0) continue;
        const open = state.syncUntil !== undefined && tick < state.syncUntil;
        if (open && state.syncPoint === point) return false;
        if (open) {
          this.services.feedback(player.id, 'sync-complete');
          this.completeTask(runtime, tick);
          return true;
        }
        state.state = 'active';
        state.syncPoint = point;
        state.syncUntil = tick + ticks(this.livingCount <= 1 ? task.soloWindowSeconds : task.windowSeconds);
        this.services.feedback(player.id, 'sync-waiting');
        this.changed(tick);
        return true;
      }
      if (task.kind === 'deliver') {
        if (player.carry !== task.item || !within(player, task)) continue;
        const item = this.services.carry?.consume(player as SimPlayer);
        if (!item) continue;
        runtime.count++;
        state.progress = runtime.count;
        this.services.emit({ type: 'CarryItemDelivered', tick, itemId: item.id, objectiveId: this.definition.id, taskId: task.id, operatorId: player.id });
        this.services.feedback(player.id, 'carry-delivered');
        if (runtime.count >= runtime.total) this.completeTask(runtime, tick);
        else this.changed(tick);
        return true;
      }
      if (task.kind === 'uplink') {
        const structure = this.services.structures?.get(task.structure);
        if (structure?.state === 'DISABLED' && within(player, structure.definition, REPAIR_REACH)) {
          this.openChannel(player, index, 'repair', { ...structure.definition, radius: structure.definition.radius + REPAIR_REACH },
            structure.definition.repairSeconds, tick);
          return true;
        }
        const overload = state.overload !== undefined ? task.overload?.points[state.overload] : undefined;
        if (overload && within(player, overload)) {
          this.openChannel(player, index, 'overload', overload, task.overload!.holdSeconds, tick);
          return true;
        }
        if (state.state !== 'available' || !within(player, task)) continue;
        runtime.duration = runtime.remaining = ticks(task.seconds ?? uplinkSeconds(this.services.difficultyLevel));
        runtime.nextOverloadAt = this.nextOverload(task, tick);
        state.state = 'active';
        state.completeAt = tick + runtime.remaining;
        this.services.structures?.setExposed(task.structure, true);
        this.services.feedback(player.id, 'uplink-started');
        this.changed(tick);
        return true;
      }
    }
    return false;
  }

  private nextOverload(task: Extract<StageTask, { kind: 'uplink' }>, tick: number): number {
    const overload = task.overload;
    if (!overload?.points.length) return Infinity;
    return tick + ticks(overload.minSeconds + this.services.random() * (overload.maxSeconds - overload.minSeconds));
  }

  nestDestroyed(position: PositionXZ, tick: number): void {
    this.destroyed.add(key(position));
    if (this.done) return;
    for (const runtime of this.tasks) {
      const { task } = runtime;
      if (task.kind !== 'destroy' || runtime.state.state === 'complete') continue;
      if (!task.targets.some((target) => key(target) === key(position)) &&
          !(this.emerged.has(key(position)) && task.emerge?.some((entry) => key(entry) === key(position)))) continue;
      runtime.count++;
      runtime.state.progress = runtime.count;
      if (runtime.count >= runtime.total) this.completeTask(runtime, tick);
      else this.changed(tick);
    }
  }

  update(tick: number, living: readonly LivingOperator[], world?: WorldDefinition): void {
    if (this.done || this.stageIndex < 0) return;
    this.livingCount = living.length;
    const present = (zone: Circle) => living.some((player) => isOperatorGrounded(player, world) && within(player, zone));
    for (const [id, channel] of this.channels) {
      const player = living.find((entry) => entry.id === id);
      if (!player || (player.hp ?? 0) < channel.hp || player.input?.fire || player.equipment?.action ||
          !isOperatorGrounded(player, world) || !within(player, channel.target)) {
        this.closeChannel(id, tick);
        this.services.feedback(id, 'task-interrupted');
        continue;
      }
      channel.hp = player.hp ?? 0;
      if (tick < channel.until) continue;
      this.closeChannel(id, tick);
      const runtime = this.tasks[channel.task];
      if (channel.purpose === 'task') {
        this.completeTask(runtime, tick);
        if (this.done) return;
      } else if (channel.purpose === 'overload') {
        delete runtime.state.overload;
        if (runtime.task.kind === 'uplink') runtime.nextOverloadAt = this.nextOverload(runtime.task, tick);
        this.services.feedback(id, 'overload-cleared');
      } else if (runtime.task.kind === 'uplink' && this.services.structures?.repair(runtime.task.structure, id, tick)) {
        this.services.feedback(id, 'structure-repaired');
      }
    }
    for (const runtime of this.tasks) {
      const { task, state } = runtime;
      if (state.state !== 'active') continue;
      if (task.kind === 'sync') {
        if (state.syncUntil !== undefined && tick >= state.syncUntil) {
          state.state = 'available';
          delete state.syncPoint;
          delete state.syncUntil;
          this.changed(tick);
        }
        continue;
      }
      if (task.kind !== 'hold' && task.kind !== 'uplink') continue;
      const structure = task.kind === 'uplink' ? this.services.structures?.get(task.structure) : undefined;
      const running = !state.paused;
      if (task.kind === 'uplink' && running && state.overload === undefined && tick >= runtime.nextOverloadAt && task.overload?.points.length) {
        state.overload = Math.floor(this.services.random() * task.overload.points.length);
      }
      const reason = structure?.state === 'DISABLED' ? 'disabled' : state.overload !== undefined ? 'overload' : !present(task) ? 'empty' : undefined;
      if (running && !reason && tick >= state.completeAt) {
        this.completeTask(runtime, tick);
        if (this.done) return;
        continue;
      }
      if (reason === state.paused) continue;
      if (running) runtime.remaining = Math.max(1, state.completeAt - tick);
      if (reason === 'disabled' && state.paused !== 'disabled') {
        // Ausfall: Der Fortschritt rastet auf die letzte erreichte Stufe zurück.
        const step = STAGE_RULES.uplinkStep * runtime.duration;
        const done = runtime.duration - runtime.remaining;
        runtime.remaining = runtime.duration - Math.floor(done / step + 1e-9) * step;
      }
      if (reason) {
        state.paused = reason;
        state.completeAt = 0;
        state.progress = 1 - runtime.remaining / runtime.duration;
      } else {
        delete state.paused;
        state.completeAt = tick + runtime.remaining;
      }
      this.changed(tick);
    }
  }

  /** Einsatzende: Haltezeiten enden, Strukturen sind nicht mehr exponiert. */
  finish(): void {
    this.channels.clear();
    this.growthTasks.clear();
    for (const { task, state } of this.tasks) {
      delete state.channel;
      if (task.kind === 'uplink') this.services.structures?.setExposed(task.structure, false);
    }
  }

  /** Debug: erfüllt alle Aufgaben der laufenden Stufe. */
  debugStage(tick: number): boolean {
    if (this.done || this.stageIndex < 0) return false;
    const stage = this.stageIndex;
    for (const runtime of [...this.tasks]) {
      if (this.stageIndex !== stage) break;
      this.completeTask(runtime, tick);
    }
    return true;
  }

  debugComplete(tick: number): void {
    while (!this.done) {
      if (this.stageIndex < 0) this.startStage(0, tick);
      const open = this.tasks.find(({ state }) => state.state !== 'complete');
      if (!open) break;
      this.completeTask(open, tick);
    }
  }
}
