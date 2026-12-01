import * as T from 'three';
import { groundHeight } from '@freefall/shared';
import type { ConvictSnapshot, WorldDefinition } from '@freefall/shared';
import { PlayerVisualController } from '../characters/PlayerVisualController.ts';
import type { PresentShot, WeaponCue } from '../characters/PlayerVisualController.ts';
import { PlayerRigBatches } from '../characters/PlayerRigBatches.ts';
import { CONVICT_LOOKS, createOperatorWardrobe } from '../characters/operator/Catalog.ts';
import { createKestrel } from '../weapons/Kestrel.ts';

import { ConvictMotion } from './ConvictMotion.ts';
import { stencil } from './ShipParts.ts';

export class ConvictView {
  private readonly wardrobe = createOperatorWardrobe();
  private readonly rifle = createKestrel();
  /** Every convict wears the same overall, but each has its own headgear and kit, so the four read as individuals. */
  private readonly models = Array.from({ length: 4 }, (_, index) =>
    new PlayerVisualController(this.wardrobe, this.rifle, 0xc47541, false, [], CONVICT_LOOKS[index % CONVICT_LOOKS.length]));
  private readonly motion = new ConvictMotion();
  private readonly batch: PlayerRigBatches;
  /** Backpack stencils (own geometry, material and canvas texture per convict). */
  private readonly signs: T.Mesh[] = [];

  constructor(scene: T.Scene) {
    this.models.forEach((model, index) => {
      stencil(model.slots.Backpack, 'C–0' + (index + 1), 'GEWAHRSAM', [0, .035, .017], .18, 0, '#cbc0a2');
      this.signs.push(model.slots.Backpack.children.at(-1) as T.Mesh);
    });
    const roots = this.models.map((model) => model.root);
    scene.add(...roots);
    this.batch = new PlayerRigBatches(scene, roots, false);
  }

  draw(convicts: readonly ConvictSnapshot[], tick: number, now: number, dt: number, camera: T.Camera, hidden: boolean, world?: WorldDefinition): void {
    for (const model of this.models) model.root.visible = false;
    if (hidden) this.motion.reset();
    else {
      const fresh = this.motion.frame(convicts, now);
      for (const convict of convicts) {
        const model = this.models[convict.slot];
        if (!model) continue;
        const { x, z } = this.motion.position(convict.slot, convict.x, convict.z, now, fresh);
        // Convicts march at 5.1 m/s: a run, never a sprint. A hit plays the rig's flinch (falling hp); the old extra
        // root roll accumulated every frame and tipped the model sideways into the ground.
        model.draw(convict.id, 0, convict.hp, x, z, convict.yaw, 0, convict.state === 'FIRING',
          false, convict.reloadUntil, tick, now, dt, false, undefined, undefined, groundHeight(world, x, z));
      }
    }
    for (const model of this.models) model.expireShots(now);
    this.batch.draw(camera);
  }

  queueShot(cue: WeaponCue, now: number, present: PresentShot): boolean {
    if (!cue.shooter.includes('/convict-')) return false;
    const model = this.models[Number(cue.shooter.at(-1)) - 1];
    if (!model) return false;
    model.queueShot(cue, now, present);
    return true;
  }

  clearShots(): void { for (const model of this.models) model.clearShots(); }

  /** Releases everything this view owns, like `PlayerView.dispose`: rig parts, rifle, materials and stencils. */
  dispose(): void {
    this.batch.dispose();
    for (const model of this.models) model.dispose();
    for (const sign of this.signs) {
      const material = sign.material as T.MeshBasicMaterial;
      material.map?.dispose();
      material.dispose();
      sign.geometry.dispose();
    }
    this.wardrobe.dispose();
    const materials = new Set<T.Material>([this.rifle.finish]);
    for (const part of [this.rifle.body, this.rifle.optic, this.rifle.magazine, this.rifle.pistol.body, this.rifle.pistol.optic, this.rifle.pistol.magazine]) part.dispose();
    this.rifle.pistol.slide?.dispose();
    for (const material of materials) material.dispose();
  }
}
