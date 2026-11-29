import { NET, distanceSquared, isOperatorGrounded, isOptionalObjective, objectiveDependencies } from '@freefall/shared';
import type { MissionEvent, ObjectiveDefinition, ObjectiveSnapshot, PositionXZ, WorldDefinition } from '@freefall/shared';
import { StagedObjective } from './StagedObjective.ts';
import type { LivingOperator, StageOperator, StageServices, StagedDefinition } from './StagedObjective.ts';

/** Dienste gestufter Ziele. Ohne sie verhält sich der Manager wie vor 8.4A (nur `activate` und `destroy-nests`). */
export type ObjectiveServices = Partial<Omit<StageServices, 'emit'>> & {
  /** Funkfenster eines erfüllten gestuften Ziels. */
  grant?(grants: NonNullable<StagedDefinition['grants']>, objective: StagedDefinition, tick: number): void;
};

export class ObjectiveManager {
  private readonly entries = new Map<string, ObjectiveSnapshot>();
  private readonly destroyedTargets = new Set<string>();
  private defense?: { state: ObjectiveSnapshot; objective: Extract<ObjectiveDefinition, { kind: 'activate' }>;
    duration: number; remaining: number };
  private readonly quotas: readonly Extract<ObjectiveDefinition, { kind: 'destroy-nests' }>[];
  private remainingPrimary = 0;
  /** Gestufte Ziele nach ID. */
  private readonly staged = new Map<string, StagedObjective>();
  private readonly grant?: ObjectiveServices['grant'];

  private readonly definitions: readonly ObjectiveDefinition[];
  private readonly emit: (event: MissionEvent) => void;

  constructor(definitions: readonly ObjectiveDefinition[], emit: (event: MissionEvent) => void, services: ObjectiveServices = {}) {
    this.definitions = definitions;
    this.emit = emit;
    const stageServices: StageServices = {
      emit, feedback: services.feedback ?? (() => {}), random: services.random ?? Math.random,
      structures: services.structures, carry: services.carry, growths: services.growths, difficultyLevel: services.difficultyLevel ?? 2,
      ...(services.emerge && { emerge: services.emerge }),
    };
    this.grant = services.grant;
    this.quotas = definitions.filter((objective): objective is Extract<ObjectiveDefinition, { kind: 'destroy-nests' }> =>
      objective.kind === 'destroy-nests' && !objective.target);
    for (const objective of definitions) {
      const state: ObjectiveSnapshot = { id: objective.id, state: 'locked', progress: 0, completeAt: 0 };
      this.entries.set(objective.id, state);
      if (!isOptionalObjective(objective)) this.remainingPrimary++;
      if (objective.kind === 'staged') {
        this.staged.set(objective.id, new StagedObjective(objective as StagedDefinition, state, stageServices,
          (tick) => this.emit({ type: 'ObjectiveUpdated', ...this.copy(state), tick })));
      }
    }
  }

  private copy(state: ObjectiveSnapshot): ObjectiveSnapshot {
    return state.tasks ? { ...state, tasks: state.tasks.map((task) => ({ ...task, ...(task.channel && { channel: { ...task.channel } }) })) } : { ...state };
  }

  get hasStaged(): boolean { return this.staged.size > 0; }

  get allPrimaryComplete(): boolean { return this.remainingPrimary === 0; }
  get defending(): boolean {
    if (this.defense?.state.completeAt) return true;
    for (const objective of this.staged.values()) if (objective.defending) return true;
    return false;
  }

  private change(state: ObjectiveSnapshot, patch: Omit<Partial<ObjectiveSnapshot>, 'id'>, tick: number): void {
    Object.assign(state, patch);
    this.emit({ type: 'ObjectiveUpdated', ...this.copy(state), tick });
  }

  private complete(objective: ObjectiveDefinition, state: ObjectiveSnapshot, tick: number, progress = 1): void {
    if (state.state !== 'available' && state.state !== 'defending') return;
    this.change(state, { state: 'complete', progress, completeAt: 0 }, tick);
    if (!isOptionalObjective(objective)) this.remainingPrimary--;
  }

  private unlock(tick: number): void {
    for (const objective of this.definitions) {
      const state = this.entries.get(objective.id)!;
      if (state.state !== 'locked' ||
          objectiveDependencies(objective).some((id) => this.entries.get(id)?.state !== 'complete')) continue;
      this.change(state, { state: 'available' }, tick);
      const staged = this.staged.get(objective.id);
      if (staged) {
        staged.start(tick);
        if (this.settle(staged, tick)) return;
        continue;
      }
      if (this.destroyedTargets.has(objective.id)) {
        this.complete(objective, state, tick);
        this.unlock(tick);
        return;
      }
    }
  }

  start(tick: number): void { this.unlock(tick); }

  /** Schließt ein fertiges gestuftes Ziel ab und schaltet Folgeziele frei. Liefert true, wenn es fertig war. */
  private settle(objective: StagedObjective, tick: number): boolean {
    if (!objective.done) return false;
    const state = this.entries.get(objective.definition.id)!;
    if (state.state !== 'available') return false;
    this.complete(objective.definition, state, tick);
    if (objective.definition.grants?.length) this.grant?.(objective.definition.grants, objective.definition, tick);
    this.unlock(tick);
    return true;
  }

  growthDestroyed(id: number, tick: number): void {
    for (const objective of this.staged.values()) {
      objective.growthDestroyed(id, tick);
      this.settle(objective, tick);
    }
  }

  /** Mitte eines laufenden Uplinks: Dorthin schickt der Director Verstärkung. */
  get pressureFocus(): PositionXZ | undefined {
    for (const objective of this.staged.values()) {
      const focus = objective.uplinkFocus;
      if (focus) return focus;
    }
    return undefined;
  }

  /** E an gestuften Zielen (auch nach den Hauptzielen, etwa für optionale Ziele). */
  interactStaged(player: StageOperator, tick: number): boolean {
    for (const objective of this.staged.values()) {
      if (this.entries.get(objective.definition.id)!.state !== 'available' || !objective.interact(player, tick)) continue;
      this.settle(objective, tick);
      return true;
    }
    return false;
  }

  interact(position: StageOperator, tick: number): boolean {
    if (this.interactStaged(position, tick)) return true;
    for (const objective of this.definitions) {
      if (objective.kind !== 'activate' ||
          distanceSquared(position, objective) > objective.radius ** 2) continue;
      const state = this.entries.get(objective.id)!;
      if (state.state !== 'available') continue;
      if (objective.defenseSeconds) {
        if (this.defense) return false;
        const duration = Math.ceil(objective.defenseSeconds * NET.tickHz);
        this.defense = { state, objective, duration, remaining: duration };
        this.change(state, { state: 'defending', completeAt: tick + duration }, tick);
      } else {
        this.complete(objective, state, tick);
        this.unlock(tick);
      }
      return true;
    }
    return false;
  }

  nestDestroyed(position: PositionXZ, tick: number): void {
    for (const objective of this.staged.values()) {
      objective.nestDestroyed(position, tick);
      this.settle(objective, tick);
    }
    for (const objective of this.definitions) {
      if (objective.kind !== 'destroy-nests' || !objective.target ||
          distanceSquared(objective.target, position) !== 0 || this.destroyedTargets.has(objective.id)) continue;
      this.destroyedTargets.add(objective.id);
      const state = this.entries.get(objective.id)!;
      this.complete(objective, state, tick);
    }
    this.unlock(tick);
  }

  update(tick: number, destroyed: number, living: readonly LivingOperator[] = [], world?: WorldDefinition): void {
    for (const objective of this.staged.values()) {
      if (this.entries.get(objective.definition.id)!.state !== 'available') continue;
      objective.update(tick, living, world);
      this.settle(objective, tick);
    }
    const defense = this.defense;
    if (defense) {
      const { state, objective } = defense;
      const present = !objective.defenseRequiresPresence ||
        living.some((player) => isOperatorGrounded(player, world) && distanceSquared(player, objective) <= objective.radius ** 2);
      if (!present && state.completeAt) {
        defense.remaining = Math.max(1, state.completeAt - tick);
        this.change(state, { completeAt: 0, progress: 1 - defense.remaining / defense.duration }, tick);
      } else if (present && !state.completeAt) {
        this.change(state, { completeAt: tick + defense.remaining }, tick);
      } else if (present && tick >= state.completeAt) {
        this.defense = undefined;
        this.complete(objective, state, tick);
        this.unlock(tick);
      }
    }
    if (!destroyed) return;
    for (const objective of this.quotas) {
      const state = this.entries.get(objective.id)!;
      if (state.state !== 'available' || destroyed <= state.progress) continue;
      if (destroyed >= objective.count) {
        this.complete(objective, state, tick, objective.count);
        this.unlock(tick);
      } else this.change(state, { progress: destroyed }, tick);
    }
  }

  finish(tick: number, success: boolean): void {
    this.defense = undefined;
    for (const objective of this.staged.values()) objective.finish();
    for (const objective of this.definitions) {
      const state = this.entries.get(objective.id)!;
      if (state.state === 'complete' || state.state === 'failed' || state.state === 'cancelled') continue;
      this.change(state, { completeAt: 0, state: success || isOptionalObjective(objective) ? 'cancelled' : 'failed' }, tick);
    }
  }

  /** Debug: schließt die laufende Stufe des ersten offenen gestuften Ziels ab. */
  debugStage(tick: number): boolean {
    for (const objective of this.staged.values()) {
      if (this.entries.get(objective.definition.id)!.state !== 'available' || !objective.debugStage(tick)) continue;
      this.settle(objective, tick);
      return true;
    }
    return false;
  }

  debugComplete(tick: number): void {
    this.defense = undefined;
    for (const definition of this.definitions) {
      if (isOptionalObjective(definition)) continue;
      this.unlock(tick);
      const staged = this.staged.get(definition.id);
      if (staged) {
        if (this.entries.get(definition.id)!.state !== 'available') continue;
        staged.debugComplete(tick);
        this.settle(staged, tick);
        continue;
      }
      this.complete(definition, this.entries.get(definition.id)!, tick);
    }
  }

  snapshot(): ObjectiveSnapshot[] { return Array.from(this.entries.values(), (entry) => this.copy(entry)); }
}
