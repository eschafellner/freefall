import { NET, relayCompound } from '@freefall/shared';
import type { ObjectiveDefinition, PositionXZ, RelayCompound, TaskSnapshot } from '@freefall/shared';
import type { MissionInstance } from '../../src/mission/MissionInstance.ts';
import type { SimPlayer } from '../../src/simulation/Player.ts';

/** Bauplan der Relaisstation eines gestuften Ziels. */
export function relaySite(objective: ObjectiveDefinition): RelayCompound {
  if (objective.kind !== 'staged' || !objective.site) throw new Error('Keine Relaisstation: ' + objective.id);
  return relayCompound(objective, objective.site.turn);
}

export function relayTask(mission: MissionInstance, objectiveId: string, taskId: string): TaskSnapshot | undefined {
  return mission.snapshot().objectives.find(({ id }) => id === objectiveId)?.tasks?.find(({ id }) => id === taskId);
}

/** Punkt neben dem Mast, an dem die Reparatur beginnt (zur Konsole hin). */
export function mastRepairPoint(site: RelayCompound): PositionXZ {
  const dx = site.console.x - site.center.x, dz = site.console.z - site.center.z;
  const length = Math.hypot(dx, dz);
  return { x: site.center.x + dx / length * 1.9, z: site.center.z + dz / length * 1.9 };
}

/**
 * Hält einen laufenden Uplink mit Spieleingaben: `operator` setzt Überlasten zurück und repariert den Mast, `tick` simuliert
 * einen Tick (die Tests lassen dabei den Trupp schießen). Liefert die Zahl der Ticks.
 */
export function holdUplink(mission: MissionInstance, operator: SimPlayer, objective: ObjectiveDefinition,
  go: (target: PositionXZ, radius: number) => void, tick: () => void, quiet: () => void = tick, maxTicks = 200 * NET.tickHz): number {
  const site = relaySite(objective);
  let ticks = 0;
  const state = () => mission.snapshot().objectives.find(({ id }) => id === objective.id)!;
  // Während einer Haltezeit schießt der Operator nicht (Feuer bricht sie ab).
  const settle = (done: () => boolean, limit: number) => {
    for (let i = 0; i < limit && !done(); i++, ticks++) quiet();
  };
  while (state().state === 'available' && ticks < maxTicks) {
    const task = relayTask(mission, objective.id, 'uplink');
    if (!task) throw new Error('Kein Uplink: ' + JSON.stringify(state()));
    const structure = mission.snapshot().structures?.find(({ id }) => id === objective.id + '-mast');
    if (task.overload !== undefined && !task.channel) {
      go(site.switches[task.overload], .7);
      for (let i = 0; i < 10 && !mission.interact(operator.id); i++, ticks++) quiet();
      settle(() => relayTask(mission, objective.id, 'uplink')?.overload === undefined, 4 * NET.tickHz);
      go(site.console, .8);
    } else if (structure?.state === 'DISABLED' && !task.channel) {
      go(mastRepairPoint(site), .3);
      for (let i = 0; i < 10 && !mission.interact(operator.id); i++, ticks++) quiet();
      settle(() => mission.snapshot().structures?.find(({ id }) => id === objective.id + '-mast')?.state !== 'DISABLED', 8 * NET.tickHz);
      go(site.console, .8);
    } else {
      tick();
      ticks++;
    }
  }
  return ticks;
}
