/**
 * Taktikausrüstung (docs/TAKTIKAUSRUESTUNG.md), autoritativ am Server.
 *
 * Zustand je Operator: bereit → Eingabefeld offen (`pad`) → OBD-7 gezogen (`armed`) → bereit. Der Client meldet nur
 * Wünsche: Feld öffnen und schließen (Input-Befehl), das gezeichnete Muster (Nachricht) und den Abzug (`fire`). Muster,
 * Cooldowns, Ladungen, Pfeilflug, Ziel und freier Himmel prüft dieser Server.
 *
 *   - Bei offenem Feld geht der Operator nur (kein Sprint), feuert nicht und nimmt keine Ausrüstung in die Hand.
 *   - Ein richtiges Muster für ein verfügbares Gerät zieht die OBD-7 (`DESIGNATOR.drawSeconds`). Sie bleibt
 *     `armedSeconds` gezogen; Abbruch und Zeitablauf kosten nichts.
 *   - Der Schuss startet den eigenen Cooldown bzw. verbraucht eine Truppladung. Der Pfeil fliegt mit Schwerkraft, steckt
 *     in Gelände, Hindernissen, Nestern und Gegnern; Operator und Convicts durchfliegt er. In einem Gegner gilt der Ort,
 *     an dem der Gegner beim Treffer stand.
 *   - Kein Treffer in `maxFlightSeconds` oder kein freier Himmel über dem Ziel: kein Abruf, Cooldown und Ladung zurück.
 *   - Teamgeräte (MULE, Verstärkung) starten beim Schuss den gemeinsamen Countdown des Trupps. Der MULE braucht am Ziel
 *     eine ebene, freie Grundfläche (Achse entlang der Schussrichtung); die Verstärkung braucht gefallene Operator.
 */
import {
  CAMERA_BACK, DEFAULT_TACTICAL, DESIGNATOR, ENEMY_TYPES, MULE, NET, SQUAD_TACTICAL, TACTICAL, TACTICAL_FEEDBACK, aimRay,
  allowsPostureAction, groundHeight, impactNormal, isPatternShape, matchPattern, muleAxis, muleHalf, muleSamples,
  obstacleIntersection, postureCollider, shotWorldLimit, terrainIntersection,
} from '@freefall/shared';
import type {
  AimRay, CombatEvent, DartState, MovementDefinition, MuleAxis, Obstacle, PlayerInput, PositionXZ, SupportCallSnapshot,
  TacticalCommand, TacticalId, TacticalState, WorldDefinition,
} from '@freefall/shared';
import type { HordeManager } from '../ecs/HordeManager.ts';
import type { SimPlayer } from '../simulation/Player.ts';
import { enemyRayDistance } from '../systems/combat.ts';
import type { CombatContext, CombatTargets } from '../systems/combat.ts';
import type { SupportSystem, SupportToken } from './Support.ts';

const DT = 1 / NET.tickHz;
const ticks = (seconds: number) => Math.ceil(seconds * NET.tickHz);
/** Reichweite, in der das Fadenkreuz einen Zielpunkt für die Pfeilrichtung sucht. */
const AIM_RANGE = 200;
/** Höhe, bis zu der über dem Ziel kein Hindernis liegen darf (freier Himmel). */
const SKY_CHECK = 250;

interface OperatorTactical {
  mode?: 'pad' | 'armed';
  equipment?: TacticalId;
  readyAt: number;
  until: number;
  readonly cooldowns: Map<TacticalId, number>;
  /** Abzug im letzten Tick (der Pfeil fliegt nur auf eine neue Betätigung). */
  lastFire: boolean;
  /** Nach dem Pfeil: ein weiter gehaltener Abzug feuert die Waffe erst nach dem Loslassen. */
  latch: boolean;
  life: number;
}

interface Dart extends DartState {
  vx: number;
  vy: number;
  vz: number;
  launchedAt: number;
  /** Cooldown vor dem Schuss (Rückgabe bei Fehlschuss). */
  previousCooldown?: number;
  /** Ladung oder Teamcountdown des Trupps, den der Schuss verbraucht hat. */
  token?: SupportToken;
  /** Horden-Slot des Gegners, in dem der Pfeil steckt. */
  slot?: number;
  removeAt?: number;
}

export interface TacticalServices {
  readonly horde: HordeManager;
  readonly context: CombatContext;
  world(): WorldDefinition | undefined;
  targets(): CombatTargets | undefined;
  support(): SupportSystem;
  movement(): MovementDefinition;
  feedback(id: string, code: string): void;
  /** Kampfereignisse dieses Ticks (Abschuss des Pfeils). */
  events(): CombatEvent[];
  /** Die OBD-7 wird gezogen: ein laufendes Nachladen bricht ab. */
  interruptReload(player: SimPlayer): void;
  /** Gefallene Operator, die eine Verstärkung jetzt zurückbrächte. */
  fallen(): readonly SimPlayer[];
  /** Ein Abruf beginnt (Verstärkung: die Gefallenen springen sofort ab). */
  begin(call: SupportCallSnapshot, tick: number): void;
}

export class TacticalSystem {
  private readonly operators = new Map<string, OperatorTactical>();
  private readonly darts: Dart[] = [];
  private serial = 0;
  private readonly ray: AimRay = { x: 0, y: 0, z: 0, dx: 0, dy: 0, dz: 0 };
  private readonly services: TacticalServices;

  constructor(services: TacticalServices) {
    this.services = services;
  }

  private state(player: SimPlayer): OperatorTactical {
    let state = this.operators.get(player.id);
    if (!state) this.operators.set(player.id, state = { readyAt: 0, until: 0, cooldowns: new Map(), lastFire: false, latch: false, life: player.life });
    if (state.life !== player.life) {
      state.life = player.life;
      this.close(state);
    }
    return state;
  }

  private close(state: OperatorTactical): void {
    delete state.mode;
    delete state.equipment;
    state.readyAt = state.until = 0;
  }

  /** Geräte, die dieser Operator abrufen kann: eigene (vorerst für jeden gleich) und die des Trupps. */
  offered(_player: SimPlayer): readonly TacticalId[] { return [...DEFAULT_TACTICAL, ...SQUAD_TACTICAL]; }

  /** Feld offen oder Pistole gezogen. */
  busy(player: SimPlayer): boolean { return !!this.operators.get(player.id)?.mode; }

  /**
   * Input-Befehl beim Empfang (vor der Bewegung). Bei offenem Feld wird dieser und jeder weitere Input ohne Sprint und
   * Abzug ausgeführt, genau wie in der Vorhersage des Clients.
   */
  input(player: SimPlayer, input: PlayerInput, tick: number, allowed: boolean): void {
    const state = this.state(player);
    const command: TacticalCommand | undefined = input.tactical;
    if (command === 'close' && state.mode) this.close(state);
    else if (command === 'open' && !state.mode) {
      if (!allowed) this.services.feedback(player.id, TACTICAL_FEEDBACK.unavailable);
      else if (player.equipment.action || !allowsPostureAction(player.posture, 'switch', this.services.movement())) {
        this.services.feedback(player.id, TACTICAL_FEEDBACK.busy);
      } else {
        state.mode = 'pad';
        state.until = tick;
      }
    }
    if (state.mode === 'pad') {
      input.sprint = false;
      input.fire = false;
    }
  }

  /** Muster des offenen Felds. Liefert true, wenn die OBD-7 gezogen wird. */
  pattern(player: SimPlayer, payload: unknown, tick: number): boolean {
    if (!payload || typeof payload !== 'object') return false;
    const { pattern, life } = payload as { pattern?: unknown; life?: unknown };
    const state = this.state(player);
    if (life !== player.life || state.mode !== 'pad' || !isPatternShape(pattern)) return false;
    const id = matchPattern(pattern, this.offered(player));
    if (!id) {
      this.services.feedback(player.id, TACTICAL_FEEDBACK.wrong);
      return false;
    }
    const blocked = this.blocker(state, id, tick);
    if (blocked) {
      this.services.feedback(player.id, blocked);
      return false;
    }
    state.mode = 'armed';
    state.equipment = id;
    state.readyAt = tick + ticks(DESIGNATOR.drawSeconds);
    state.until = tick + ticks(DESIGNATOR.armedSeconds);
    // Wer das Muster mit gehaltener Taste beendet, muss den Abzug erst loslassen.
    state.lastFire = true;
    player.pendingEquipment = undefined;
    this.services.interruptReload(player);
    this.services.feedback(player.id, TACTICAL_FEEDBACK.armed);
    return true;
  }

  private blocker(state: OperatorTactical, id: TacticalId, tick: number): string | undefined {
    const definition = TACTICAL[id];
    if (definition.effect.kind === 'reinforcement' && !this.services.fallen().length) return TACTICAL_FEEDBACK.noFallen;
    if (definition.pool !== 'operator') return this.services.support().blocker(id, tick);
    if (tick < (state.cooldowns.get(id) ?? 0)) return TACTICAL_FEEDBACK.cooldown;
  }

  /** Bricht Feld und gezogene Pistole ab (Tod, Verbindungsabbruch, Extraktion). Cooldowns bleiben. */
  reset(player: SimPlayer): void {
    const state = this.operators.get(player.id);
    if (state) this.close(state);
  }

  /**
   * Je Tick vor Ausrüstung und Waffe: hält bei offenem Feld oder gezogener Pistole Waffe und Ausrüstung zurück, feuert den
   * Pfeil auf einen neuen Abzug.
   */
  update(player: SimPlayer, tick: number, canAct: boolean): void {
    const state = this.operators.get(player.id);
    if (!state) return;
    if (state.life !== player.life || player.hp <= 0 || !canAct) {
      state.life = player.life;
      this.close(state);
      return;
    }
    if (state.latch) {
      if (player.input.fire) player.input.fire = false;
      else state.latch = false;
    }
    if (!state.mode) return;
    const fire = player.activeInput && player.input.fire;
    // Die Waffe bleibt gesenkt: kein Schuss, kein Nachladen auf gehaltenen Abzug, keine Ausrüstung.
    player.input.fire = false;
    player.pendingEquipment = undefined;
    if (state.mode !== 'armed') return;
    if (tick >= state.until) {
      this.close(state);
      this.services.feedback(player.id, TACTICAL_FEEDBACK.expired);
      return;
    }
    const pressed = fire && !state.lastFire;
    state.lastFire = fire;
    if (!pressed || tick < state.readyAt || !allowsPostureAction(player.posture, 'fire', this.services.movement())) return;
    const id = state.equipment!;
    const blocked = this.blocker(state, id, tick);
    this.close(state);
    if (blocked) {
      this.services.feedback(player.id, blocked);
      return;
    }
    state.latch = true;
    this.launch(player, state, id, tick);
  }

  private launch(player: SimPlayer, state: OperatorTactical, id: TacticalId, tick: number): void {
    const definition = TACTICAL[id];
    let previousCooldown: number | undefined, token: SupportToken | undefined;
    if (definition.pool !== 'operator') token = this.services.support().consume(id, tick);
    else {
      previousCooldown = state.cooldowns.get(id);
      state.cooldowns.set(id, tick + ticks(definition.cooldownSeconds));
    }
    const world = this.services.world();
    const shape = postureCollider(player.posture, tick, this.services.movement());
    const standing = player.posture.current === 'STANDING';
    const yaw = player.input.yaw, pitch = player.input.pitch;
    // Mündung rechts vor der Brust, Richtung auf den Punkt unter dem Fadenkreuz.
    const muzzle = {
      x: player.x + Math.cos(yaw) * .42 + Math.sin(yaw) * .5,
      y: player.y + shape.muzzleHeight,
      z: player.z + Math.sin(yaw) * .42 - Math.cos(yaw) * .5,
    };
    const ray = this.ray;
    aimRay(ray, player, yaw, pitch, standing ? undefined : shape.lookHeight, player.y, !!world?.terrain);
    let end = shotWorldLimit(ray, CAMERA_BACK, AIM_RANGE + CAMERA_BACK, world);
    const h = this.services.horde;
    for (let index = 0; index < h.count; index++) end = Math.min(end, enemyRayDistance(ray, h, h.active[index], CAMERA_BACK, end, world, this.services.context));
    const nest = this.services.targets()?.intersect(ray, end, CAMERA_BACK);
    if (nest) end = Math.min(end, nest.distance);
    let dx = ray.x + ray.dx * end - muzzle.x, dy = ray.y + ray.dy * end - muzzle.y, dz = ray.z + ray.dz * end - muzzle.z;
    let length = Math.hypot(dx, dy, dz);
    if (length < .5 || dx * ray.dx + dy * ray.dy + dz * ray.dz <= 0) {
      dx = ray.dx; dy = ray.dy; dz = ray.dz; length = 1;
    }
    const speed = DESIGNATOR.speed / length;
    const dart: Dart = {
      id: ++this.serial, owner: player.id, equipment: id, ...muzzle, vx: dx * speed, vy: dy * speed, vz: dz * speed,
      launchedAt: tick, ...(previousCooldown !== undefined && { previousCooldown }), ...(token && { token }),
    };
    dart.launch = { tick, ...muzzle, vx: dart.vx, vy: dart.vy, vz: dart.vz };
    this.darts.push(dart);
    this.services.events().push({ type: 'dart', tick, id: dart.id, owner: player.id, ...muzzle });
  }

  /** Pfeile fliegen lassen, stecken lassen, Ziele prüfen und Abrufe auslösen. Je Tick nach dem Kampf. */
  updateDarts(tick: number): void {
    const world = this.services.world();
    const h = this.services.horde;
    for (let n = this.darts.length - 1; n >= 0; n--) {
      const dart = this.darts[n];
      if (dart.removeAt !== undefined && tick >= dart.removeAt) {
        this.darts.splice(n, 1);
        continue;
      }
      if (dart.stuckAt !== undefined) {
        // Im Gegner: der Pfeil geht mit, bis der Gegner fällt; der Einschlagort steht seit dem Treffer fest.
        if (dart.slot !== undefined) {
          const slot = dart.slot;
          if (h.id[slot] === dart.enemy && h.hp[slot] > 0) {
            dart.x = h.x[slot];
            dart.z = h.z[slot];
            dart.y = groundHeight(world, dart.x, dart.z) + ENEMY_TYPES[h.type[slot]].hitHeight;
          } else {
            delete dart.slot;
            dart.y = groundHeight(world, dart.x, dart.z) + .05;
          }
        }
        continue;
      }
      if (tick - dart.launchedAt > ticks(DESIGNATOR.maxFlightSeconds) || Math.abs(dart.x) > (world?.half ?? Infinity) ||
          Math.abs(dart.z) > (world?.half ?? Infinity)) {
        this.fail(dart, tick, TACTICAL_FEEDBACK.miss);
        continue;
      }
      this.fly(dart, tick, world, h);
    }
  }

  private fly(dart: Dart, tick: number, world: WorldDefinition | undefined, h: HordeManager): void {
    dart.vy -= DESIGNATOR.gravity * DT;
    const sx = dart.vx * DT, sy = dart.vy * DT, sz = dart.vz * DT;
    const length = Math.hypot(sx, sy, sz);
    const ray = this.ray;
    ray.x = dart.x; ray.y = dart.y; ray.z = dart.z;
    ray.dx = sx / length; ray.dy = sy / length; ray.dz = sz / length;
    let end = Math.min(length, terrainIntersection(world, dart.x, dart.y, dart.z, ray.dx, ray.dy, ray.dz, 0, length));
    let obstacle: Obstacle | undefined;
    for (const candidate of world?.obstacles ?? []) {
      const t = obstacleIntersection(candidate, dart.x, dart.y, dart.z, ray.dx, ray.dy, ray.dz, 0, end);
      if (t < end) { end = t; obstacle = candidate; }
    }
    let enemy = -1;
    for (let index = 0; index < h.count; index++) {
      const slot = h.active[index];
      if (!h.hp[slot]) continue;
      const t = enemyRayDistance(ray, h, slot, 0, end, world, this.services.context);
      if (t < end) { end = t; enemy = slot; obstacle = undefined; }
    }
    const nest = this.services.targets()?.intersect(ray, end, 0);
    const hitNest = !!nest && nest.distance < end;
    if (hitNest) { end = nest.distance; enemy = -1; obstacle = undefined; }
    const contact = end < length || hitNest;
    dart.x += ray.dx * end;
    dart.y += ray.dy * end;
    dart.z += ray.dz * end;
    if (!contact) return;
    dart.stuckAt = tick;
    delete dart.launch;
    let target: PositionXZ & { y?: number };
    let sky: { x: number; y: number; z: number };
    if (enemy >= 0) {
      dart.slot = enemy;
      dart.enemy = h.id[enemy];
      const ground = groundHeight(world, h.x[enemy], h.z[enemy]);
      target = { x: h.x[enemy], z: h.z[enemy] };
      sky = { x: h.x[enemy], y: ground + .2, z: h.z[enemy] };
    } else {
      const ground = groundHeight(world, dart.x, dart.z);
      const raised = dart.y - ground > .3;
      target = { x: dart.x, z: dart.z, ...(raised && { y: dart.y }) };
      // Knapp vor der getroffenen Fläche, damit eine Felswand den Blick nach oben nicht selbst versperrt.
      const [nx, ny, nz] = obstacle ? impactNormal(world, dart.x, dart.y, dart.z, obstacle) : [0, 1, 0];
      sky = { x: dart.x + nx * .2, y: dart.y + ny * .2 + .05, z: dart.z + nz * .2 };
    }
    if (!this.openSky(world, sky)) {
      this.fail(dart, tick, TACTICAL_FEEDBACK.noSky);
      return;
    }
    const effect = TACTICAL[dart.equipment].effect;
    let extra: { axis?: MuleAxis; operators?: readonly string[] } = {};
    if (effect.kind === 'container') {
      const placed = this.placeContainer(world, target, muleAxis(dart.vx, dart.vz));
      if (!placed) {
        this.fail(dart, tick, TACTICAL_FEEDBACK.noGround);
        return;
      }
      target = { x: placed.x, z: placed.z, y: placed.y };
      extra = { axis: placed.axis };
    } else if (effect.kind === 'reinforcement') {
      const fallen = this.services.fallen();
      if (!fallen.length) {
        this.fail(dart, tick, TACTICAL_FEEDBACK.noFallen);
        return;
      }
      // Gelandet wird am Boden um die Marke, auch wenn der Pfeil in einem Felsen steckt.
      target = { x: target.x, z: target.z };
      extra = { operators: fallen.map(({ id }) => id) };
    }
    const call = this.services.support().call(dart.owner, dart.equipment, target, tick, extra);
    dart.removeAt = call.arrivesAt + NET.tickHz;
    this.services.begin(call, tick);
    this.services.feedback(dart.owner, TACTICAL_FEEDBACK.called);
  }

  /**
   * Grundfläche des MULE am Ziel: im Gelände, eben genug (`MULE.maxSlope`), frei von Hindernissen und unter freiem Himmel.
   * Der Container steht auf halber Höhe zwischen tiefster und höchster Ecke. Nester darunter sind erlaubt (sie werden zerstört).
   */
  private placeContainer(world: WorldDefinition | undefined, target: PositionXZ, axis: MuleAxis): (PositionXZ & { y: number; axis: MuleAxis }) | undefined {
    const { x, z } = target;
    const { halfX, halfZ } = muleHalf(axis, MULE.clearance);
    const half = world?.half ?? Infinity;
    if (Math.abs(x) + halfX > half - 1 || Math.abs(z) + halfZ > half - 1) return;
    let low = Infinity, high = -Infinity;
    const samples = muleSamples(x, z, axis);
    for (const point of samples) {
      const ground = groundHeight(world, point.x, point.z);
      low = Math.min(low, ground);
      high = Math.max(high, ground);
    }
    if (high - low > MULE.maxSlope) return;
    if ((world?.obstacles ?? []).some((obstacle) => Math.abs(obstacle.x - x) < obstacle.halfX + halfX &&
        Math.abs(obstacle.z - z) < obstacle.halfZ + halfZ && obstacle.height > low - .2)) return;
    if (!samples.every((point) => this.openSky(world, { x: point.x, y: groundHeight(world, point.x, point.z) + .2, z: point.z }))) return;
    return { x, z, y: (low + high) / 2, axis };
  }

  /** Kein Hindernis über dem Punkt (Gelände ist ein Höhenfeld und hat keine Überhänge). */
  private openSky(world: WorldDefinition | undefined, point: { x: number; y: number; z: number }): boolean {
    return !(world?.obstacles ?? []).some((obstacle) =>
      obstacleIntersection(obstacle, point.x, point.y, point.z, 0, 1, 0, 0, SKY_CHECK) <= SKY_CHECK);
  }

  /** Fehlschuss oder kein freier Himmel: kein Abruf, Cooldown bzw. Ladung zurück. */
  private fail(dart: Dart, tick: number, code: string): void {
    dart.void = true;
    if (dart.stuckAt === undefined) dart.stuckAt = tick;
    delete dart.launch;
    dart.removeAt = tick + ticks(DESIGNATOR.lingerSeconds);
    if (dart.token) this.services.support().refund(dart.token);
    else {
      const state = this.operators.get(dart.owner);
      if (state) {
        if (dart.previousCooldown === undefined) state.cooldowns.delete(dart.equipment);
        else state.cooldowns.set(dart.equipment, dart.previousCooldown);
      }
    }
    this.services.feedback(dart.owner, code);
  }

  snapshot(player: SimPlayer, tick: number): TacticalState | undefined {
    const state = this.operators.get(player.id);
    if (!state) return;
    let cooldowns: TacticalState['cooldowns'];
    for (const [id, until] of state.cooldowns) {
      if (until > tick) (cooldowns ??= {})[id] = until;
    }
    if (!state.mode && !cooldowns) return;
    return {
      ...(state.mode && { mode: state.mode }),
      ...(state.mode === 'armed' && { equipment: state.equipment, readyAt: state.readyAt, until: state.until }),
      ...(cooldowns && { cooldowns }),
    };
  }

  dartSnapshot(): DartState[] | undefined {
    if (!this.darts.length) return;
    return this.darts.map(({ id, owner, equipment, x, y, z, launch, stuckAt, enemy, void: none }) => ({
      id, owner, equipment, x, y, z, ...(launch && { launch: { ...launch } }), ...(stuckAt !== undefined && { stuckAt }),
      ...(enemy !== undefined && { enemy }), ...(none && { void: none }),
    }));
  }
}
