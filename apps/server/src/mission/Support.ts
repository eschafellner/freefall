/**
 * Unterstützung über Funk und aus dem Orbit (8.4B, Taktikausrüstung). Erfüllte Relaisziele geben dem Trupp Ladungen für
 * Nachschubabwurf und Sperrfeuer und decken Gebiete auf (Aufklärung). Abgerufen wird über die Taktikausrüstung
 * (`Tactical.ts`): Muster, Pfeil der OBD-7, dann ein Abruf an den Ort, an dem der Pfeil stecken bleibt. Dieses System
 * verwaltet die Truppladungen, den gemeinsamen Funkabstand und die laufenden Abrufe bis zu ihrer Wirkung.
 * Werte: `SUPPORT` in `objectiveStages.ts`, Geräte in `tactical.ts`.
 */
import { NET, SUPPORT, TACTICAL, TACTICAL_FEEDBACK } from '@freefall/shared';
import type { MissionEvent, ObjectiveGrant, PositionXZ, SupportCallSnapshot, SupportKind, SupportSnapshot, TacticalId } from '@freefall/shared';
import { seededRandom } from '../simulation/Battlefield.ts';

/** So lange bleibt ein gelandeter Abruf im Snapshot (Kapsel am Boden, Nachglühen des Sperrfeuers). */
const LINGER_TICKS = 45 * NET.tickHz;

export interface SupportHooks {
  /** Die Kapsel landet: Vorräte auslegen und zerquetschen, was darunter steht. */
  supply(call: SupportCallSnapshot, tick: number): void;
  /** Eine Granate des Sperrfeuers fällt bei (x, z) und detoniert an `detonates`. */
  shell(call: SupportCallSnapshot, x: number, z: number, detonates: number, tick: number): void;
  /** Das Geschoss eines Orbitalschlags schlägt am Ziel ein. */
  strike(call: SupportCallSnapshot, tick: number): void;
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

  /** Warum ein Truppgerät gerade nicht abrufbar ist (Rückmeldecode), sonst undefined. */
  blocker(kind: SupportKind, tick: number): string | undefined {
    if (!this.charges[kind]) return TACTICAL_FEEDBACK.noCharge;
    if (tick < this.nextCallAt) return TACTICAL_FEEDBACK.radioBusy;
  }

  /** Verbraucht beim Schuss eine Ladung und belegt den Funk. */
  consume(kind: SupportKind, tick: number): void {
    this.charges[kind] = Math.max(0, (this.charges[kind] ?? 0) - 1);
    this.nextCallAt = tick + Math.ceil(SUPPORT.cooldownSeconds * NET.tickHz);
    this.revision++;
  }

  /** Gibt eine Ladung zurück (Pfeil ohne gültiges Ziel). */
  refund(kind: SupportKind): void {
    this.charges[kind] = (this.charges[kind] ?? 0) + 1;
    this.revision++;
  }

  /** Abruf an `target`; die Wirkung folgt nach dem Vorlauf des Geräts. */
  call(operatorId: string, kind: TacticalId, target: PositionXZ & { y?: number }, tick: number): SupportCallSnapshot {
    const call: SupportCallSnapshot = { id: ++this.serial, kind, operatorId, x: target.x, z: target.z,
      ...(target.y !== undefined && { y: target.y }), calledAt: tick,
      arrivesAt: tick + Math.ceil(TACTICAL[kind].delaySeconds * NET.tickHz) };
    this.calls.push(call);
    this.revision++;
    this.emit({ type: 'SupportCalled', tick, callId: call.id, kind, operatorId, position: { x: target.x, z: target.z }, arrivesAt: call.arrivesAt });
    return call;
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
      const effect = TACTICAL[call.kind].effect;
      if (effect.kind === 'supply') hooks.supply(call, tick);
      else if (effect.kind === 'strike') hooks.strike(call, tick);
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
