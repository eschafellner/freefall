/**
 * Unterstützung über Funk (8.4B, Funkfenster). Erfüllte Relaisziele geben dem Trupp Abrufe: Nachschubabwurf und
 * Sperrfeuer, beide an die eigene Markierung, und Aufklärung (aufgedeckte Gebiete auf der Karte). Die Abrufe gelten für
 * den ganzen Trupp. Werte: `SUPPORT` in `packages/shared/src/definitions/objectiveStages.ts`.
 */
import { NET, SUPPORT } from '@freefall/shared';
import type { MissionEvent, ObjectiveGrant, PositionXZ, SupportCallSnapshot, SupportKind, SupportSnapshot } from '@freefall/shared';
import { seededRandom } from '../simulation/Battlefield.ts';

/** So lange bleibt ein gelandeter Abruf im Snapshot (Kapsel am Boden, Nachglühen des Sperrfeuers). */
const LINGER_TICKS = 45 * NET.tickHz;

export interface SupportHooks {
  /** Die Kapsel landet: Vorräte auslegen und zerquetschen, was darunter steht. */
  supply(call: SupportCallSnapshot, tick: number): void;
  /** Eine Granate des Sperrfeuers fällt bei (x, z) und detoniert an `detonates`. */
  shell(call: SupportCallSnapshot, x: number, z: number, detonates: number, tick: number): void;
}

export class SupportSystem {
  readonly charges: Partial<Record<SupportKind, number>> = {};
  private readonly calls: SupportCallSnapshot[] = [];
  private readonly intel: (PositionXZ & { radius: number })[] = [];
  private readonly arrived = new Set<number>();
  private nextCallAt = 0;
  private serial = 0;
  revision = 0;
  private readonly emit: (event: MissionEvent) => void;
  private readonly seed: number;

  constructor(emit: (event: MissionEvent) => void, seed: number) {
    this.emit = emit;
    this.seed = seed;
  }

  get empty(): boolean { return !this.calls.length && !this.intel.length && !Object.values(this.charges).some(Boolean); }

  grant(grants: readonly ObjectiveGrant[], at: PositionXZ, objectiveId: string, tick: number): void {
    for (const grant of grants) {
      if (grant === 'recon') this.intel.push({ x: at.x, z: at.z, radius: SUPPORT.reconRadius });
      else this.charges[grant] = (this.charges[grant] ?? 0) + 1;
    }
    this.revision++;
    this.emit({ type: 'SupportGranted', tick, objectiveId, grants });
  }

  /** Abruf an `target`. Liefert den Rückmeldecode für den Operator. */
  request(operatorId: string, kind: SupportKind, target: PositionXZ | undefined, tick: number): string {
    if (!this.charges[kind]) return 'support-none';
    if (!target) return 'support-no-ping';
    if (tick < this.nextCallAt) return 'support-cooldown';
    this.charges[kind]!--;
    this.nextCallAt = tick + Math.ceil(SUPPORT.cooldownSeconds * NET.tickHz);
    const call: SupportCallSnapshot = { id: ++this.serial, kind, operatorId, x: target.x, z: target.z, calledAt: tick,
      arrivesAt: tick + Math.ceil(SUPPORT[kind].delaySeconds * NET.tickHz) };
    this.calls.push(call);
    this.revision++;
    this.emit({ type: 'SupportCalled', tick, callId: call.id, kind, operatorId, position: target, arrivesAt: call.arrivesAt });
    return 'support-' + kind;
  }

  update(tick: number, hooks: SupportHooks): void {
    for (let i = this.calls.length - 1; i >= 0; i--) {
      const call = this.calls[i];
      if (tick >= call.arrivesAt + LINGER_TICKS) {
        this.calls.splice(i, 1);
        this.revision++;
        continue;
      }
      if (tick < call.arrivesAt || this.arrived.has(call.id)) continue;
      this.arrived.add(call.id);
      if (call.kind === 'supply') hooks.supply(call, tick);
      else {
        // Eigener Zufallsstrom je Abruf: die Einschläge verschieben keine anderen Folgen.
        const random = seededRandom(this.seed ^ Math.imul(call.id, 0x9e3779b1));
        const { shells, spanSeconds, radius } = SUPPORT.barrage;
        for (let k = 0; k < shells; k++) {
          const angle = random() * Math.PI * 2, distance = Math.sqrt(random()) * radius;
          hooks.shell(call, call.x + Math.sin(angle) * distance, call.z + Math.cos(angle) * distance,
            tick + Math.round((k / shells) * spanSeconds * NET.tickHz) + 1, tick);
        }
      }
      this.emit({ type: 'SupportArrived', tick, callId: call.id, kind: call.kind, position: { x: call.x, z: call.z } });
      this.revision++;
    }
  }

  snapshot(): SupportSnapshot {
    return { charges: { ...this.charges }, calls: this.calls.map((call) => ({ ...call })), intel: this.intel.map((area) => ({ ...area })) };
  }
}
