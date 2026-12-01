import * as T from 'three';
import { PLAYER_MOTION, TEAM_COLORS, dropAltitudeAt, isGroundPosture } from '@freefall/shared';
import type { OperatorPosition, PlayerState, PlayersSnapshot, PostureState, WorldDefinition } from '@freefall/shared';
import { remotePose } from '../game/RemoteInterpolation.ts';
import type { RemotePose } from '../game/RemoteInterpolation.ts';
import type { AssetLoader } from './AssetLoader.ts';
import { ASSETS, PRIMARY_WEAPON_ASSET } from './AssetRegistry.ts';
import { prepareCharacterClips } from './characters/animation/CharacterClipSet.ts';
import { PlayerRigBatches } from './characters/PlayerRigBatches.ts';
import { OperatorLamps } from './characters/OperatorLamps.ts';
import { PlayerVisualController } from './characters/PlayerVisualController.ts';
import type { PresentShot, WeaponCue } from './characters/PlayerVisualController.ts';
import { createOperatorWardrobe } from './characters/operator/Catalog.ts';
import type { ContactShadows } from './ContactShadows.ts';
import { createKestrel } from './weapons/Kestrel.ts';
import { createCerberus } from './weapons/Cerberus.ts';
import { MP99_HANDLING, createMp99 } from './weapons/Mp99.ts';
import { VIKTOR55_HANDLING, createViktor55 } from './weapons/Viktor55.ts';
import { KAIBAL50_HANDLING, createKaibal50 } from './weapons/Kaibal50.ts';
import { CERBERUS_HANDLING } from './weapons/WeaponVisualController.ts';
import type { PrimaryWeaponModel } from './characters/PlayerVisualController.ts';

export class PlayerView {
  readonly wardrobe = createOperatorWardrobe();
  private readonly rifle = createKestrel();
  /** Primary weapons besides the Kestrel; every operator model carries all of them and shows the selected one. */
  private readonly primaries: readonly PrimaryWeaponModel[] = [
    { weaponId: 'vx-13', parts: createCerberus(this.rifle.finish), profile: CERBERUS_HANDLING },
    { weaponId: 'mp-99', parts: createMp99(this.rifle.finish), profile: MP99_HANDLING },
    { weaponId: 'viktor-55', parts: createViktor55(this.rifle.finish), profile: VIKTOR55_HANDLING },
    { weaponId: 'kaibal-50', parts: createKaibal50(this.rifle.finish), profile: KAIBAL50_HANDLING },
  ];
  private readonly models = TEAM_COLORS.map((color) => new PlayerVisualController(this.wardrobe, this.rifle, color, true, this.primaries));
  private readonly batches: PlayerRigBatches;
  private readonly lamps: OperatorLamps;
  private readonly lampOrigin = new T.Vector3();
  private disposed = false;
  /** 0 bei Tag … 1 bei Nacht (Waffenlampen), von der Lichtstimmung des letzten Bilds. */
  night = 0;
  private latest?: PlayersSnapshot;
  private readonly pose: RemotePose = { x: 0, z: 0, yaw: 0, pitch: 0, tick: 0 };
  localSprint = 0;
  localModel?: PlayerVisualController;

  constructor(scene: T.Scene, assets: AssetLoader) {
    const roots = this.models.map((model) => model.root);
    scene.add(...roots);
    this.batches = new PlayerRigBatches(scene, roots);
    this.lamps = new OperatorLamps(scene, this.models.length);
    const soldier = ASSETS.soldier;
    if (soldier) {
      void Promise.all([
        assets.model(soldier.path),
        import('three/addons/utils/SkeletonUtils.js'),
        Promise.all((soldier.animationPaths ?? []).map((path) => assets.model(path))),
        Promise.all((soldier.animationPacks ?? []).map((pack) => assets.model(pack.path))),
      ]).then(([gltf, utils, packs, foreign]) => {
        if (this.disposed) return;
        // Retargeting runs once on the rest-pose originals; every clone shares the prepared clips.
        const prepared = prepareCharacterClips(gltf.scene, gltf.animations.concat(packs.flatMap((pack) => pack.animations)),
          (soldier.animationPacks ?? []).map((pack, i) => ({ scene: foreign[i].scene, animations: foreign[i].animations, skeleton: pack.skeleton, label: pack.path })),
          soldier.skeleton);
        for (const note of prepared.notes) console.info('[Freefall] Animation:', note);
        if (!prepared.humanoid.complete) console.warn('[Freefall] Soldaten-GLB: Humanoid-Zuordnung unvollständig, Oberkörper-Ebene und Overlays aus. Fehlend:', prepared.humanoid.missing.join(', '));
        for (const model of this.models) model.attachCharacter(utils.clone(gltf.scene), prepared.clips, soldier);
        const coverage = this.models[0].clipCoverage;
        const missing = Object.entries(coverage?.missingCore ?? {}).map(([group, ids]) => `${group}: ${ids!.join(', ')}`);
        if (missing.length) console.info('[Freefall] Fehlende Kern-Clips (Fallback laut ClipLibrary):', missing.join(' · '));
      }).catch((error: unknown) => console.warn('[Freefall] Soldaten-GLB konnte nicht eingerichtet werden.', error));
    }
    const rifle = ASSETS.weapons[PRIMARY_WEAPON_ASSET];
    if (rifle) {
      void assets.model(rifle.path).then((gltf) => {
        if (this.disposed) return;
        for (const model of this.models) model.weapon.attachModel(gltf.scene.clone(true));
      }).catch((error: unknown) => console.warn('[Freefall] Waffen-GLB konnte nicht eingerichtet werden.', error));
    }
  }

  /** Taktikausrüstung des eigenen Operators (lokal, sofort). */
  localTactical?: 'pad' | 'armed';

  draw(a: PlayersSnapshot | undefined, b: PlayersSnapshot | undefined, alpha: number, own: string, local: OperatorPosition,
    yaw: number, pitch: number, aim: boolean, sprint: boolean, now: number, dt: number, shadows: ContactShadows, latest?: PlayersSnapshot, currentTick = latest?.tick ?? 0, localPosture?: PostureState, localTick = currentTick, world?: WorldDefinition): void {
    this.latest = latest ?? b ?? a;
    this.localSprint = 0;
    this.localModel = undefined;
    for (const model of this.models) model.root.visible = false;
    this.lamps.begin();
    if (!own) {
      this.models[0].tactical = undefined;
      this.models[0].draw('preview', 0, 100, -.7, 5.4, .19, -.12, false, false, 0, 0, now, dt, true);
      shadows.add(-.7, 5.4, -.19, 1.04, 1.14);
      return;
    }

    const me = this.latest?.players.find((p) => p.id === own);
    if (me) {
      const model = this.models[me.slot];
      model.setWeapons(me.weapons);
      model.setLook(me.look);
      model.setStamina(me.stamina);
      model.tactical = me.hp > 0 ? this.localTactical : undefined;
      // Die eigene Fallhöhe steckt schon in `local.y` (Prediction).
      model.drop = me.hp > 0 ? me.drop : undefined;
      const actionTick = a && b ? T.MathUtils.lerp(a.tick, b.tick, Math.min(1, alpha)) : localTick;
      const earlier = a?.players.find((p) => p.id === own && p.life === me.life)?.equipment;
      const later = b?.players.find((p) => p.id === own && p.life === me.life)?.equipment;
      const delayed = later && (actionTick >= (b?.tick ?? 0) || (later.action && later.started <= actionTick)) ? later : earlier;
      const gear = me.equipment?.action && me.equipment.action !== 'grenade' && me.equipment.action !== 'melee' ? me.equipment :
        delayed?.action === 'grenade' || delayed?.action === 'melee' ? delayed : me.equipment;
      model.draw(me.id, me.life, me.hp, local.x, local.z, yaw, pitch, aim, sprint, me.reloadUntil ?? 0,
        localTick, now, dt, true, gear, localPosture, local.y, undefined, me.reload, actionTick, world);
      this.localSprint = model.animation.sprint;
      this.localModel = model;
      if (!me.drop && model.lampOrigin(this.lampOrigin)) this.lamps.place(me.slot, this.lampOrigin, yaw, pitch, true);
      const ground = localPosture && isGroundPosture(localPosture.current);
      if (!me.drop || localTick >= me.drop.land) shadows.add(local.x, local.z, -(ground ? localPosture.yaw : yaw), .95, ground || !me.hp ? 1.65 : 1.19);
    }
    if (!a || !b) return;
    for (const player of a.players) {
      if (player.id === own) continue;
      const next = b.players.find((p) => p.id === player.id);
      const { x, y, z, yaw: heading, pitch: playerPitch, tick, posture, state, bodyYaw } = remotePose(player, a, b, alpha, next, this.pose, world);
      const frame = state ?? player;
      const motion = frame.motion ?? 0;
      const later = next?.life === frame.life ? next : undefined;
      const currentGear = frame.equipment;
      const nextGear = later?.equipment;
      const switched = (currentGear?.action === 'primary' || currentGear?.action === 'secondary') &&
        tick >= currentGear.until && nextGear?.slot === currentGear.action;
      const gear = nextGear && (switched || nextGear.action && nextGear.started <= tick) ? nextGear : currentGear;
      const reload = later?.reload && later.reload.started <= tick && tick < later.reload.until && later.reloadUntil ? later : frame;
      this.models[player.slot].setWeapons(frame.weapons);
      this.models[player.slot].setLook(frame.look);
      this.models[player.slot].setStamina(frame.stamina);
      this.models[player.slot].tactical = frame.hp > 0 ? frame.tactical?.mode : undefined;
      const drop = frame.hp > 0 ? frame.drop : undefined;
      this.models[player.slot].drop = drop;
      const altitude = drop ? dropAltitudeAt(drop, tick) : 0;
      this.models[player.slot].draw(frame.id, frame.life, frame.hp, x, z, heading, playerPitch,
        Boolean(motion & PLAYER_MOTION.aim), Boolean(motion & PLAYER_MOTION.sprint), reload.reloadUntil ?? 0, tick, now, dt,
        false, gear, posture, altitude ? (y ?? 0) + altitude : y, bodyYaw, reload.reload, tick, world);
      if (!drop && this.models[player.slot].lampOrigin(this.lampOrigin)) this.lamps.place(player.slot, this.lampOrigin, heading, playerPitch, false);
      if (altitude < 2) shadows.add(x, z, -(bodyYaw ?? heading), .95, !frame.hp || posture && isGroundPosture(posture.current) ? 1.65 : 1.19);
    }
  }

  drawBatches(camera: T.Camera): void {
    this.batches.draw(camera);
    this.lamps.end(this.night, camera);
  }

  /** Weltlage eines Punkts im lokalen Raum des sichtbaren Modells eines Slots (Tragegegenstand am Rücken). */
  anchor(slot: number, local: T.Vector3, target: T.Vector3): boolean {
    const root = this.models[slot]?.root;
    if (!root?.visible) return false;
    root.updateWorldMatrix(true, false);
    root.localToWorld(target.copy(local));
    return true;
  }

  hideLocal(id: string): void {
    const me = this.latest?.players.find((player) => player.id === id);
    if (me) this.models[me.slot].root.visible = false;
  }

  /** World position of the rendered muzzle of an operator's held weapon (tracer origin); false when not shown. */
  muzzleOf(shooter: PlayerState | undefined, target: T.Vector3): boolean {
    const model = shooter ? this.models[shooter.slot] : undefined;
    return !!model && model.lampOrigin(target);
  }

  queueShot(cue: WeaponCue, shooter: PlayerState | undefined, now: number, present: PresentShot): boolean {
    if (!shooter) return false;
    this.models[shooter.slot].queueShot(cue, now, present);
    return true;
  }

  expireShots(now: number): void { for (const model of this.models) model.expireShots(now); }

  clearShots(): void { for (const model of this.models) model.clearShots(); }

  clear(): void {
    this.latest = undefined;
    this.localModel = undefined;
    for (const model of this.models) model.clear();
  }

  dispose(): void {
    this.disposed = true;
    this.batches.dispose();
    this.lamps.dispose();
    for (const model of this.models) model.dispose();
    this.wardrobe.dispose();
    const materials = new Set<T.Material>([this.rifle.finish]);
    for (const part of [this.rifle.body, this.rifle.optic, this.rifle.magazine, this.rifle.pistol.body, this.rifle.pistol.optic, this.rifle.pistol.magazine]) part.dispose();
    this.rifle.pistol.slide?.dispose();
    for (const { parts } of this.primaries) for (const part of [parts.body, parts.optic, parts.magazine, parts.slide, parts.spent]) part?.dispose();
    for (const material of materials) material.dispose();
  }
}
