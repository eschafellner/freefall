import { EventHistory } from '../../networking/EventHistory.ts';
import { BASE_LOADOUT, CAMERA_BACK, FRAG, NET, WEAPONS, aimRay, allowsPostureAction, postureCollider, postureYaw,
  tacticalAimPitch, tacticalAimYaw, tacticalMuzzle, terrainIntersection, wrapAngle, dropPhase } from '@freefall/shared';
import type { DropState } from '@freefall/shared';
import * as T from 'three';
import { createJetpack } from '../mission/DropView.ts';
import { EQUIPMENT_SLOTS } from '../AssetRegistry.ts';
import type { EquipmentSlot, SoldierAsset } from '../AssetRegistry.ts';
import type { createKestrel } from '../weapons/Kestrel.ts';
import { weaponById } from '../../game/Loadouts.ts';
import { WeaponVisualController } from '../weapons/WeaponVisualController.ts';
import type { WeaponParts, WeaponProfile } from '../weapons/WeaponVisualController.ts';
import { CharacterAnimation } from './CharacterAnimation.ts';
import { CharacterClipPlayer } from './CharacterClipPlayer.ts';
import { SkeletonOverlay } from './animation/SkeletonOverlay.ts';
import { OperatorRig } from './operator/OperatorRig.ts';
import { throwWeight } from './operator/GrenadeThrow.ts';
import { CONVICT_LOOK, DEFAULT_LOOK } from './operator/Catalog.ts';
import type { OperatorLook, OperatorWardrobe } from './operator/Wardrobe.ts';
import { CLIP_REQUIREMENT } from './animation/ClipLibrary.ts';

import type { EffectiveWeapon, EquipmentState, PlayerState, PostureState, ReloadState, ShotEvent, WeaponSlot, WorldDefinition } from '@freefall/shared';

export type WeaponCue = Pick<ShotEvent, 'shooter' | 'tick' | 'life' | 'slot'>;
export type PresentShot = (weapon: WeaponVisualController | undefined, now: number) => void;

/** A primary weapon model besides the Kestrel, shown when it is the operator's primary weapon. */
export interface PrimaryWeaponModel {
  weaponId: string;
  parts: WeaponParts;
  profile: WeaponProfile;
}

interface QueuedShot {
  cue: WeaponCue;
  deadline: number;
  present?: PresentShot;
}

const NEUTRAL = new T.Vector3(0, 1, 0);

export class PlayerVisualController {
  readonly root = new T.Group();
  readonly slots = {} as Record<EquipmentSlot, T.Group>;
  readonly animation = new CharacterAnimation();
  readonly weapon: WeaponVisualController;
  readonly sidearm: WeaponVisualController;
  /** Further primary weapons by weapon ID (VX-13, MP-99, Viktor 55, Kaibal 50), shown instead of the rifle when selected. */
  readonly primaries = new Map<string, WeaponVisualController>();
  private primary: EffectiveWeapon = WEAPONS.primary;
  private secondary: EffectiveWeapon = WEAPONS.secondary;
  private readonly holstered: T.Mesh;
  readonly rig: OperatorRig;
  private readonly wardrobe: OperatorWardrobe;
  /** Look shown when the snapshot has none (standard issue for operators, the prison kit for convicts). */
  private readonly defaultLook: OperatorLook;
  private worn: OperatorLook;
  private readonly importedStage = new T.Group();
  private imported?: CharacterClipPlayer;
  private importedOverlay?: SkeletonOverlay;
  private importedMount?: T.Object3D;
  private readonly importedAnchors: Partial<Record<EquipmentSlot, T.Object3D>> = {};
  /** Look input of the current frame for the GLB overlay (pitch, yaw offset from the body, weight). */
  private readonly lookInput = { pitch: 0, yaw: 0, look: 0, ground: 0 };
  private readonly muzzleWorld = new T.Vector3();
  private readonly ray = { x: 0, y: 0, z: 0, dx: 0, dy: 0, dz: 0 };
  private readonly target = new T.Vector3();
  private readonly look = new T.Matrix4();
  private readonly desired = new T.Quaternion();
  /**
   * Taktikausrüstung: `pad` senkt die Waffe (der Operator bedient das Eingabefeld), `armed` zeigt die OBD-7 in der Hand
   * (Haltung der Pistole, glühende Leuchtmarke am Lauf).
   */
  tactical?: 'pad' | 'armed';
  /**
   * Verstärkung im freien Fall: bäuchlings mit dem Bremsjetpack am Rücken, in der Bremsphase aufrecht mit Schubflamme.
   * Nach der Landung fällt das Jetpack ab (`DropView` legt es auf den Boden).
   */
  drop?: DropState;
  private dropTilt = 0;
  private readonly jetpack = createJetpack();
  private readonly designator = new T.Mesh(new T.SphereGeometry(.03, 8, 6), new T.MeshBasicMaterial({ color: 0xff5a1e, toneMapped: false }));
  private id = '';
  private life = 0;
  private hp = 0;
  private lastX = 0;
  private lastZ = 0;
  private heading = 0;
  private readonly pendingShots: QueuedShot[] = [];
  private readonly posedShots: PresentShot[] = [];
  private readonly shotCues = new EventHistory();
  private lastQueuedShot?: { shooter: string; tick: number };

  constructor(wardrobe: OperatorWardrobe, rifle: ReturnType<typeof createKestrel>, team: number, operator = true,
    primaries: readonly PrimaryWeaponModel[] = [], look: OperatorLook = operator ? DEFAULT_LOOK : CONVICT_LOOK) {
    this.weapon = new WeaponVisualController(rifle);
    this.wardrobe = wardrobe;
    this.defaultLook = look;
    this.worn = look;
    this.rig = new OperatorRig(wardrobe, team, this.weapon, look);
    for (const { weaponId, parts: model, profile } of primaries) {
      const weapon = new WeaponVisualController(model, profile);
      weapon.root.visible = false;
      this.weapon.root.parent?.add(weapon.root);
      this.primaries.set(weaponId, weapon);
    }
    this.sidearm = new WeaponVisualController(rifle.pistol, true);
    this.sidearm.root.visible = false;
    this.designator.visible = false;
    this.designator.position.set(0, .07, -.04);
    this.sidearm.root.add(this.designator);
    this.holstered = new T.Mesh(rifle.pistol.body, rifle.finish);
    this.holstered.rotation.set(-1.38, 0, .10);
    if (operator) this.rig.torso.add(this.sidearm.root);
    this.importedStage.visible = false;
    this.root.add(this.rig.root, this.importedStage);
    this.jetpack.position.set(0, 1.2, .2);
    this.jetpack.visible = false;
    this.root.add(this.jetpack);
    this.root.rotation.order = 'YXZ';
    this.root.visible = false;
    for (const name of EQUIPMENT_SLOTS) {
      const slot = new T.Group();
      slot.name = `Equipment.${name}`;
      const anchor = this.rig.anchors[name];
      anchor.parent.add(slot);
      slot.position.set(...anchor.position);
      this.slots[name] = slot;
      if (operator && name === 'SecondaryWeapon') slot.add(this.holstered);
    }
  }

  /**
   * Puts on another look (armour, helmet, pack); unknown ids fall back to the standard issue per slot. Equipment
   * slots move to the new anchors. Cheap when nothing changes, so views call it every frame from the snapshot.
   */
  setLook(look: Partial<OperatorLook> | undefined): void {
    const resolved = this.wardrobe.resolve(look, this.defaultLook);
    const current = this.worn;
    if (current.armor === resolved.armor && current.helmet === resolved.helmet && current.pack === resolved.pack) return;
    this.worn = resolved;
    this.rig.dress(resolved);
    if (!this.importedStage.visible) this.mountEquipment(false);
  }

  attachCharacter(model: T.Object3D, clips: readonly T.AnimationClip[], asset: SoldierAsset): void {
    const mount = model.getObjectByName(asset.equipmentNodes?.PrimaryWeapon ?? 'PrimaryWeapon');
    const mixer = new CharacterClipPlayer(model, clips, asset);
    if (!mount || !mixer.ready) {
      mixer.dispose();
      throw new Error('Soldaten-GLB benötigt PrimaryWeapon sowie Idle und Walk oder Run.');
    }
    this.imported?.dispose();
    this.importedStage.clear();
    this.imported = mixer;
    this.importedOverlay = new SkeletonOverlay(model, mixer.humanoid.bones, asset.footIK ?? false);
    this.importedMount = mount;
    this.importedStage.add(model);
    this.importedStage.visible = true;
    this.rig.root.visible = false;
    mount.add(this.weapon.root, this.sidearm.root, ...this.primaryRoots());
    for (const weapon of [this.weapon, ...this.primaries.values()]) {
      weapon.root.position.set(0, 0, 0);
      weapon.root.quaternion.identity();
    }
    for (const name of EQUIPMENT_SLOTS) {
      this.importedAnchors[name] = model.getObjectByName(asset.equipmentNodes?.[name] ?? name);
    }
    this.mountEquipment(true);
  }

  private mountEquipment(imported: boolean): void {
    for (const name of EQUIPMENT_SLOTS) {
      if (name === 'PrimaryWeapon') continue;
      const slot = this.slots[name];
      if (imported) {
        const anchor = this.importedAnchors[name];
        if (anchor) {
          anchor.add(slot);
          slot.position.set(0, 0, 0);
        } else slot.removeFromParent();
      } else {
        const anchor = this.rig.anchors[name];
        anchor.parent.add(slot);
        slot.position.set(...anchor.position);
      }
    }
  }

  draw(id: string, life: number, hp: number, x: number, z: number, yaw: number, pitch: number,
    aim: boolean, sprint: boolean, reloadUntil: number, tick: number, now: number, dt: number, local: boolean, gear?: EquipmentState,
    posture?: PostureState, y = 0, interpolatedYaw?: number, reload?: ReloadState, actionTick = tick, world?: WorldDefinition): void {
    const bodyYaw = posture ? postureYaw(posture, yaw) : yaw;
    const heading = posture?.current === 'PRONE' || posture?.current === 'SUPINE' ? interpolatedYaw ?? bodyYaw : bodyYaw;
    const fresh = this.id !== id || this.life !== life;
    if (fresh) {
      this.animation.reset();
      this.imported?.reset();
      this.rig.resetMotion();
      this.heading = heading;
    } else if (hp > 0 && hp < this.hp) {
      this.animation.hit();
      this.imported?.hit();
    }
    this.id = id;
    this.life = life;
    this.hp = hp;
    this.root.visible = true;
    this.root.position.set(x, y, z);
    const rotation = hp > 0 ? wrapAngle(heading - this.heading) * (1 - Math.exp(-dt * (local ? 18 : 15))) : 0;
    this.heading += rotation;
    this.root.rotation.y = -this.heading;
    const dropping = this.drop && hp > 0 ? dropPhase(this.drop, tick) : 'landed';
    const falling = dropping !== 'landed';
    // Bäuchlings im freien Fall, aufgerichtet, sobald das Jetpack zündet.
    const tilt = dropping === 'fall' ? -1.2 : 0;
    this.dropTilt = fresh ? tilt : this.dropTilt + (tilt - this.dropTilt) * (1 - Math.exp(-dt * 5));
    this.root.rotation.x = this.dropTilt;
    // Nothing rolls the whole rig; clear what a view may have left behind so the model always stands upright.
    this.root.rotation.z = 0;
    if (Math.abs(this.dropTilt) > 1e-3) this.root.position.y += .9 * Math.sin(-this.dropTilt);
    this.jetpack.visible = falling;
    const flame = this.jetpack.getObjectByName('flame');
    if (flame) {
      flame.visible = dropping === 'brake';
      if (flame.visible) flame.scale.set(1, .8 + .35 * Math.sin(now / 23) + .15 * Math.sin(now / 7), 1);
    }

    const dx = fresh || Math.abs(x - this.lastX) > 1.5 ? 0 : (x - this.lastX) / Math.max(1e-4, dt);
    const dz = fresh || Math.abs(z - this.lastZ) > 1.5 ? 0 : (z - this.lastZ) / Math.max(1e-4, dt);
    this.lastX = x;
    this.lastZ = z;
    const sin = Math.sin(this.heading);
    const cos = Math.cos(this.heading);
    const gearTick = gear?.action === 'grenade' || gear?.action === 'melee' ? actionTick : tick;
    const action = hp > 0 && gear && gearTick >= gear.started && gearTick < gear.until ? gear.action : undefined;
    const progress = gear && action ? T.MathUtils.clamp((gearTick - gear.started) / Math.max(1, gear.until - gear.started), 0, 1) : 0;
    const switching = action === 'primary' || action === 'secondary';
    const designating = this.tactical === 'armed' && hp > 0;
    const slot = designating ? 'secondary' : switching && progress >= .5 ? action : gear?.slot ?? 'primary';
    this.designator.visible = designating;
    const primary = this.primaries.get(this.primary.id);
    this.holstered.visible = slot === 'primary';
    this.weapon.root.visible = slot === 'primary' && !primary;
    for (const weapon of this.primaries.values()) weapon.root.visible = slot === 'primary' && weapon === primary;
    this.sidearm.root.visible = slot === 'secondary';
    this.expireShots(now);
    while (this.pendingShots.length && (this.pendingShots[0].cue.tick ?? tick) <= tick) {
      const { cue, present } = this.pendingShots[0];
      const sameLife = cue.shooter === id && (cue.life === undefined || cue.life === life);
      const sameWeapon = cue.slot === undefined || cue.slot === slot;
      const canPose = sameWeapon && (!posture || allowsPostureAction(posture, 'fire'));
      // The locally interpolated pose can still be between postures when prediction permits a shot.
      if (cue.tick === undefined && sameLife && hp > 0 && !canPose) break;
      this.pendingShots.shift();
      if (sameLife && hp > 0 && canPose && tick - (cue.tick ?? tick) <= 6) {
        this.recoil();
        if (present) this.posedShots.push(present);
      } else present?.(undefined, now);
    }
    const handling = Math.sin(Math.PI * progress);
    this.animation.inject = action === 'stim' ? handling : 0;
    const releaseTick = gear ? gear.actionAt ?? gear.started + Math.ceil(FRAG.releaseSeconds * NET.tickHz) : 0;
    const throwing = action === 'grenade' && !!gear;
    this.animation.throwProgress = throwing ? progress : -1;
    this.animation.throwRelease = throwing
      ? T.MathUtils.clamp((releaseTick - gear.started) / Math.max(1, gear.until - gear.started), .2, .75) : .44;
    this.animation.throwing = throwing ? throwWeight(progress, this.animation.throwRelease) : 0;
    this.animation.holdingGrenade = throwing && gearTick < releaseTick;
    // Melee: short wind-up, thrust peaking on the server impact tick, recovery. Fallback until a clip exists.
    const melee = BASE_LOADOUT.melee;
    const impact = action === 'melee' && gear?.actionAt !== undefined
      ? (gear.actionAt - gear.started) / Math.max(1, gear.until - gear.started) : melee.windupTicks / melee.actionTicks;
    this.animation.melee = action !== 'melee' ? 0 : progress < impact
      ? -.35 * T.MathUtils.smoothstep(progress, 0, impact) : (1 - T.MathUtils.smoothstep(progress, impact, 1)) ** 1.4;
    this.animation.lower = switching ? handling : .7 * Math.max(this.animation.inject, this.animation.throwing);
    const drawing = this.tactical === 'pad' && hp > 0;
    if (drawing) this.animation.lower = Math.max(this.animation.lower, .85);
    if (falling) this.animation.lower = 1;
    this.animation.gearAction = action;
    this.animation.actionProgress = progress;
    this.animation.weaponSlot = slot;
    const reloadEnd = (!reload || tick >= reload.started) && (!posture || allowsPostureAction(posture, 'reload')) ? reloadUntil : 0;
    this.animation.update(dt, falling ? 0 : dx * sin - dz * cos, falling ? 0 : dx * cos + dz * sin, sprint && !falling, aim && !action && !drawing && !falling, hp > 0,
      reloadEnd, tick, rotation / Math.max(.001, dt), this.weaponIn(slot).reloadSeconds, reload?.started);
    this.animation.tactical.update(hp > 0 ? posture : undefined, tick, dt, this.animation, fresh);
    const tactical = hp > 0 && posture && (posture.current === 'PRONE' || posture.current === 'SUPINE' ||
      posture.current === 'CROUCHING' || posture.current === 'SLIDING');
    if (this.animation.aim > .001 || tactical) {
      const aimYaw = tactical ? tacticalAimYaw(posture, yaw) : yaw;
      const shape = tactical ? postureCollider(posture, tick) : undefined;
      aimRay(this.ray, this.root.position, aimYaw, tactical ? tacticalAimPitch(posture, pitch) : pitch, shape?.lookHeight, y, !!world?.terrain);
      const { x: ox, y: oy, z: oz, dx: vx, dy: vy, dz: vz } = this.ray;
      if (shape && posture) {
        tacticalMuzzle(this.muzzleWorld, this.root.position, posture, aimYaw, shape);
        const distance = Math.min(22, terrainIntersection(world, ox, oy, oz, vx, vy, vz, CAMERA_BACK, 22));
        this.target.set(ox + vx * distance, oy + vy * distance, oz + vz * distance);
        // A steep bank can occlude the shoulder ray before it reaches the barrel. Keep the rig facing downrange.
        if ((this.target.x - this.muzzleWorld.x) * vx + (this.target.z - this.muzzleWorld.z) * vz <= 1e-7) {
          this.target.set(this.muzzleWorld.x + vx * 22, this.muzzleWorld.y + vy * 22, this.muzzleWorld.z + vz * 22);
        }
      } else {
        const distance = vy < 0 ? Math.min(22, (y - oy) / vy) : 22;
        this.target.set(ox + vx * distance, oy + vy * distance, oz + vz * distance);
      }
    }

    const { clip, fallback } = this.animation.tactical;
    const imported = this.imported && (hp <= 0 && !fresh ? this.importedStage.visible : !clip || this.imported.tacticalClip(clip, fallback));
    const mount = imported ? this.importedMount! : this.rig.torso;
    if (this.weapon.root.parent !== mount) mount.add(this.weapon.root, this.sidearm.root, ...this.primaryRoots());
    if (Boolean(imported) !== this.importedStage.visible) {
      this.imported!.reset();
      this.mountEquipment(Boolean(imported));
    }
    this.rig.root.visible = !imported;
    this.importedStage.visible = Boolean(imported);
    if (imported) {
      const ground = posture && (posture.current === 'PRONE' || posture.current === 'SUPINE' || posture.current === 'DIVING' || posture.current === 'GETTING_UP');
      const look = this.lookInput;
      look.pitch = pitch;
      look.yaw = wrapAngle(yaw - this.heading);
      // Ground postures aim through their own clips and the tactical muzzle; sprint keeps the head mostly forward.
      look.look = hp > 0 && !ground ? 1 - .7 * this.animation.sprint : 0;
      look.ground = y;
      this.poseImported(dt);
    }
    // Lying and sliding, the rifle is pinned to the gameplay muzzle. Kneeling keeps the standing rifle pose (stock in the
    // shoulder, weapon in front of the chest) and only aims: the gameplay muzzle sits 45 cm to the side, like standing.
    else this.rig.pose(this.animation, this.activeWeapon, this.target, pitch, dt,
      tactical && posture.current !== 'CROUCHING' ? this.muzzleWorld : undefined);
    this.sidearm.update(dt);
    for (const weapon of this.primaries.values()) weapon.update(dt);
    for (const present of this.posedShots) present(this.activeWeapon, now);
    this.posedShots.length = 0;
  }

  /** Which GLB clips this character has and which ones fall back (undefined without a GLB). */
  get clipCoverage() { return this.imported?.coverage; }
  get playback() {
    const { tactical, reaction, locomotion } = this.animation;
    if (this.imported && this.importedStage.visible) return {
      clip: this.imported.baseClip ?? locomotion, time: this.imported.baseTime, normalized: false,
      overlay: this.imported.overlayClip, weight: this.imported.overlayWeight,
    };
    return { clip: reaction === 'death' ? reaction : tactical.clip ?? locomotion, time: tactical.progress ?? this.animation.phase / (Math.PI * 2),
      normalized: true, overlay: tactical.overlay, weight: undefined };
  }

  /** Mündung der gehaltenen Waffe in Weltkoordinaten (Waffenlampe); false, wenn das Modell nichts zeigt. */
  lampOrigin(target: T.Vector3): boolean {
    if (!this.root.visible || this.hp <= 0 || !this.activeWeapon.root.visible) return false;
    this.activeWeapon.muzzle(target);
    return Number.isFinite(target.x + target.y + target.z);
  }

  private get activeWeapon() {
    if (this.sidearm.root.visible) return this.sidearm;
    const primary = this.primaries.get(this.primary.id);
    return primary?.root.visible ? primary : this.weapon;
  }

  private primaryRoots(): T.Object3D[] { return [...this.primaries.values()].map((weapon) => weapon.root); }

  /** Stamina from the snapshot (`PlayerState.stamina`, absent = full): drives the panting of an exhausted operator. */
  setStamina(stamina: PlayerState['stamina']): void {
    this.rig.setStamina(stamina ? stamina.value : Infinity, !!stamina?.exhausted);
  }

  /** Weapons of this operator's loadout (`PlayerState.weapons`); picks the matching model and handling. */
  setWeapons(weapons?: Readonly<Record<WeaponSlot, string>>): void {
    this.primary = weaponById(weapons?.primary, 'primary');
    this.secondary = weaponById(weapons?.secondary, 'secondary');
  }

  private weaponIn(slot: WeaponSlot): EffectiveWeapon { return slot === 'primary' ? this.primary : this.secondary; }

  private poseImported(dt: number): void {
    const clips = this.imported!;
    clips.update(this.animation, dt);
    this.importedOverlay?.apply({ ...this.lookInput, kick: this.animation.kick });
    const fall = clips.hasDeath ? 0 : T.MathUtils.smoothstep(this.animation.fall, 0, 1);
    this.importedStage.rotation.z = -fall * 1.46;
    this.importedStage.position.y = fall * .24;
    const { aim, kick, reload, sprint } = this.animation;
    const gun = this.activeWeapon.root;
    // A reload or stim clip moves hands and weapon itself; the procedural dip only bridges missing clips.
    const overlay = clips.overlayClip && CLIP_REQUIREMENT.get(clips.overlayClip)?.group;
    const blend = clips.overlayWeight;
    const handling = T.MathUtils.smoothstep(reload, 0, .22) * (1 - T.MathUtils.smoothstep(reload, .8, 1)) * (overlay === 'reload' ? 1 - blend : 1);
    const lower = this.animation.lower * (overlay === 'stim' || overlay === 'switch' ? 1 - blend : 1);
    const strike = this.animation.melee;
    gun.position.set(0, -handling * .06 - lower * .11 + Math.max(0, strike) * .05, kick * .043 - strike * .24);
    gun.rotation.set(-handling * .36 - lower * .84 - sprint * .22 + kick * .07 + strike * .5, 0, handling * .42 - strike * .2);
    if (aim > .001 && gun.parent) {
      gun.parent.worldToLocal(this.target);
      this.target.y -= this.activeWeapon.sockets.Muzzle.position.y;
      this.look.lookAt(gun.position, this.target, NEUTRAL);
      this.desired.setFromRotationMatrix(this.look);
      gun.quaternion.slerp(this.desired, aim * .85);
    }
    this.activeWeapon.reload(reload);
  }

  queueShot(cue: WeaponCue, now = 0, present?: PresentShot): void {
    const { shooter, tick } = cue;
    if (tick !== undefined) {
      const previous = this.lastQueuedShot;
      const head = previous?.shooter === shooter ? Math.max(previous.tick, tick) : tick;
      if (!this.shotCues.accept(tick, tick + ':' + shooter, head)) return;
      if (head > tick) {
        // A late hit still presents at the confirmed position after its weapon pose has passed.
        present?.(undefined, now);
        return;
      }
      this.lastQueuedShot = { shooter, tick };
    }
    if (this.pendingShots.length >= 24) this.pendingShots.shift()!.present?.(undefined, now);
    this.pendingShots.push({ cue, deadline: now + (tick === undefined ? 100 : 300), present });
  }

  expireShots(now: number): void {
    while (this.pendingShots.length && this.pendingShots[0].deadline <= now) {
      this.pendingShots.shift()!.present?.(undefined, now);
    }
  }

  clearShots(): void {
    this.pendingShots.length = this.posedShots.length = 0;
    this.lastQueuedShot = undefined;
    this.shotCues.clear();
  }

  private recoil(): void {
    this.animation.fire();
    this.imported?.fire();
    if (this.sidearm.root.visible) {
      this.animation.kick *= this.secondary.recoil.visualKick;
      this.sidearm.cycle();
    } else {
      const primary = this.primaries.get(this.primary.id);
      if (primary?.root.visible) {
        this.animation.kick *= this.primary.recoil.visualKick;
        primary.cycle();
      }
    }
  }

  clear(): void {
    this.id = '';
    this.clearShots();
    this.root.visible = false;
    this.imported?.reset();
  }

  dispose(): void {
    this.weapon.detachModel();
    this.imported?.dispose();
    this.importedOverlay = undefined;
    this.rig.dispose();
    this.root.removeFromParent();
  }
}
