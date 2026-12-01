/**
 * Unterstützung über Funk und aus dem Orbit (8.4B, Taktikausrüstung). Erfüllte Relaisziele geben dem Trupp Ladungen für
 * das Sperrfeuer, setzen den Countdown des MULE zurück und decken Gebiete auf (Aufklärung). Abgerufen wird über die
 * Taktikausrüstung (`Tactical.ts`): Muster, Pfeil der OBD-7, dann ein Abruf an den Ort, an dem der Pfeil stecken bleibt.
 * Dieses System verwaltet Truppladungen, Teamcountdowns (MULE, Verstärkung), den gemeinsamen Funkabstand, die laufenden
 * Abrufe bis zu ihrer Wirkung und die gelandeten MULE-Container.
 * Werte: `SUPPORT` in `objectiveStages.ts`, Geräte in `tactical.ts`, Abwürfe in `tacticalDrops.ts`.
 */
import { NET, SUPPORT, TACTICAL, TACTICAL_FEEDBACK } from '@freefall/shared';
import type { MissionEvent, MuleAxis, ObjectiveGrant, PositionXZ, SupportCallSnapshot, SupportKind, SupportSnapshot, TacticalId } from '@freefall/shared';
import { seededRandom } from '../simulation/Battlefield.ts';
import { MuleDepot } from './Mule.ts';

/** So lange bleibt ein gelandeter Abruf im Snapshot (Warnkreis, Nachglühen des Sperrfeuers). */
const LINGER_TICKS = 45 * NET.tickHz;

export interface SupportHooks {
  /** Der MULE schlägt auf: zerquetschen, was darunter steht, dann liegt er als Container im Depot. */
  container(call: SupportCallSnapshot, tick: number): void;
  /** Die Verstärkung landet (die Operator fallen seit dem Abruf, `MissionInstance` landet sie je Tick). */
  reinforcement(call: SupportCallSnapshot, tick: number): void;
  /** Eine Granate des Sperrfeuers fällt bei (x, z) und detoniert an `detonates`. */
  shell(call: SupportCallSnapshot, x: number, z: number, detonates: number, tick: number): void;
  /** Das Geschoss eines Orbitalschlags schlägt am Ziel ein. */
  strike(call: SupportCallSnapshot, tick: number): void;
}

/** Was ein Schuss verbraucht hat, damit ein Fehlschuss es genau zurückgibt. */
export type SupportToken = { kind: 'charge'; id: SupportKind } | { kind: 'team'; id: TacticalId; previous?: number };

export class SupportSystem {
  readonly charges: Partial<Record<SupportKind, number>> = {};
  /** Teamcountdowns: Gerät → Tick, ab dem es wieder bereit ist. */
  private readonly ready: Partial<Record<TacticalId, number>> = {};
  /** Gelandete MULE-Container. */
  readonly depot = new MuleDepot();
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

  get empty(): boolean {
    return !this.calls.length && !this.intel.length && !Object.values(this.charges).some(Boolean) && !this.depot.size &&
      !Object.keys(this.ready).length;
  }

  grant(grants: readonly ObjectiveGrant[], at: PositionXZ, objectiveId: string, tick: number): void {
    for (const grant of grants) {
      if (grant === 'recon') this.intel.push({ x: at.x, z: at.z, radius: SUPPORT.reconRadius });
      // Der MULE ist ein Teamgerät: das Relais setzt seinen Countdown zurück.
      else if (TACTICAL[grant].pool === 'team') delete this.ready[grant];
      else this.charges[grant] = (this.charges[grant] ?? 0) + 1;
    }
    this.revision++;
    this.emit({ type: 'SupportGranted', tick, objectiveId, grants });
  }

  /** Tick, ab dem ein Teamgerät wieder bereit ist (0: bereit). */
  readyAt(id: TacticalId, tick: number): number {
    const at = this.ready[id] ?? 0;
    return at > tick ? at : 0;
  }

  /** Warum ein Gerät des Trupps gerade nicht abrufbar ist (Rückmeldecode), sonst undefined. */
  blocker(id: TacticalId, tick: number): string | undefined {
    if (TACTICAL[id].pool === 'team') {
      if (this.readyAt(id, tick)) return TACTICAL_FEEDBACK.teamCooldown;
    } else if (!this.charges[id as SupportKind]) return TACTICAL_FEEDBACK.noCharge;
    if (tick < this.nextCallAt) return TACTICAL_FEEDBACK.radioBusy;
  }

  /** Verbraucht beim Schuss eine Ladung bzw. startet den Teamcountdown und belegt den Funk. */
  consume(id: TacticalId, tick: number): SupportToken {
    let token: SupportToken;
    if (TACTICAL[id].pool === 'team') {
      token = { kind: 'team', id, ...(this.ready[id] !== undefined && { previous: this.ready[id] }) };
      this.ready[id] = tick + Math.ceil(TACTICAL[id].cooldownSeconds * NET.tickHz);
    } else {
      token = { kind: 'charge', id: id as SupportKind };
      this.charges[token.id] = Math.max(0, (this.charges[token.id] ?? 0) - 1);
    }
    this.nextCallAt = tick + Math.ceil(SUPPORT.cooldownSeconds * NET.tickHz);
    this.revision++;
    return token;
  }

  /** Gibt zurück, was der Schuss verbraucht hat (Pfeil ohne gültiges Ziel). */
  refund(token: SupportToken): void {
    if (token.kind === 'charge') this.charges[token.id] = (this.charges[token.id] ?? 0) + 1;
    else if (token.previous === undefined) delete this.ready[token.id];
    else this.ready[token.id] = token.previous;
    this.revision++;
  }

  /** Abruf an `target`; die Wirkung folgt nach dem Vorlauf des Geräts. */
  call(operatorId: string, kind: TacticalId, target: PositionXZ & { y?: number }, tick: number,
    extra: { axis?: MuleAxis; operators?: readonly string[] } = {}): SupportCallSnapshot {
    const call: SupportCallSnapshot = { id: ++this.serial, kind, operatorId, x: target.x, z: target.z,
      ...(target.y !== undefined && { y: target.y }), calledAt: tick,
      arrivesAt: tick + Math.ceil(TACTICAL[kind].delaySeconds * NET.tickHz),
      ...(extra.axis && { axis: extra.axis }), ...(extra.operators && { operators: [...extra.operators] }) };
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
      if (effect.kind === 'container') hooks.container(call, tick);
      else if (effect.kind === 'reinforcement') hooks.reinforcement(call, tick);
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

  snapshot(tick: number): SupportSnapshot {
    let cooldowns: SupportSnapshot['cooldowns'];
    for (const [id, at] of Object.entries(this.ready) as [TacticalId, number][]) if (at > tick) (cooldowns ??= {})[id] = at;
    const mules = this.depot.snapshot();
    return { charges: { ...this.charges }, calls: this.calls.map((call) => ({ ...call, ...(call.operators && { operators: [...call.operators] }) })),
      intel: this.intel.map((area) => ({ ...area })), ...(cooldowns && { cooldowns }), ...(mules && { mules }) };
  }
}
