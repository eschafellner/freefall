import * as T from 'three';
import type { OperatorLook } from '@freefall/shared';
import { OPERATOR_BONES, createOperatorSkeleton } from '../characters/operator/OperatorSkeleton.ts';
import type { OperatorBone } from '../characters/operator/OperatorSkeleton.ts';
import type { OperatorWardrobe } from '../characters/operator/Wardrobe.ts';
import { createOperatorWardrobe } from '../characters/operator/Catalog.ts';

let shared: OperatorWardrobe | undefined;
/**
 * One wardrobe for every baked corpse of the session. Compiling a look is the expensive part of a corpse, and the
 * wardrobe keeps its compiled looks, so later missions bake from the cache. Its materials are never used for drawing.
 */
export function corpseWardrobe(): OperatorWardrobe { return shared ??= createOperatorWardrobe(); }

/**
 * Fallen operators and convicts at the points of interest: the real wardrobe look (the same skinned geometry the live
 * operators wear), posed once on the CPU and baked into a static mesh. No skeleton survives at runtime; the result
 * merges into the prop channels of the PoI (cloth into fabric, armour plates into paint).
 *
 * Bone rotations follow the rig's conventions: bind pose with limbs hanging along −Y and the front along −Z. Local X
 * rotations bend a limb forward (+) or back (−); Z rotations swing it sideways (+ toward +X).
 */
export type CorpsePose = 'slumped' | 'supine' | 'prone' | 'curled';

type Rotation = readonly [x: number, y: number, z: number];

interface PoseSpec {
  /** Hips height above the ground and orientation of the whole body. */
  readonly hips: number;
  readonly body: Rotation;
  readonly bones: Partial<Record<OperatorBone, Rotation>>;
}

const POSES: Readonly<Record<CorpsePose, PoseSpec>> = {
  // Against a rock: seated, legs out, torso leaning back, head dropped to one shoulder, arms limp in the lap and beside.
  slumped: { hips: .2, body: [.38, 0, 0], bones: {
    Spine: [.08, 0, .05], Chest: [.1, 0, .03], UpperChest: [.06, .08, 0], Neck: [-.45, .2, .3], Head: [-.3, .15, .25],
    LeftUpperLeg: [1.2, .1, -.12], LeftLowerLeg: [-.04, 0, 0], LeftFoot: [-.2, .25, 0],
    RightUpperLeg: [1.85, -.15, .18], RightLowerLeg: [-1.5, 0, 0], RightFoot: [.25, -.2, 0],
    LeftUpperArm: [-.2, 0, -.42], LeftLowerArm: [.25, 0, 0], RightUpperArm: [-.1, -.1, .12], RightLowerArm: [1.0, .2, 0],
    LeftHand: [0, 0, .3], RightHand: [.2, 0, -.2],
  } },
  // On the back, one knee raised, arms spread.
  supine: { hips: .17, body: [Math.PI / 2 - .04, 0, .05], bones: {
    Spine: [-.06, 0, 0], Chest: [-.05, 0, 0], Neck: [.15, .45, 0], Head: [.1, .35, .1],
    LeftUpperLeg: [.55, 0, -.12], LeftLowerLeg: [-1.1, 0, 0], LeftFoot: [.4, .3, 0],
    RightUpperLeg: [.06, 0, .16], RightLowerLeg: [-.12, 0, 0], RightFoot: [.9, -.4, 0],
    LeftUpperArm: [-.2, 0, -1.25], LeftLowerArm: [.6, 0, 0], RightUpperArm: [.4, 0, .75], RightLowerArm: [.35, 0, 0],
  } },
  // Face down, one arm stretched ahead, the other under the body, one leg drawn up.
  prone: { hips: .2, body: [-Math.PI / 2 + .02, 0, -.05], bones: {
    Spine: [.05, 0, 0], Neck: [-.25, -.9, 0], Head: [0, -.4, -.1],
    LeftUpperLeg: [.7, .2, -.35], LeftLowerLeg: [-1.2, 0, 0], LeftFoot: [-.5, 0, 0],
    RightUpperLeg: [-.02, 0, .1], RightLowerLeg: [-.1, 0, 0], RightFoot: [-1, 0, 0],
    LeftUpperArm: [2.7, 0, -.35], LeftLowerArm: [.35, 0, 0], RightUpperArm: [.4, 0, .3], RightLowerArm: [1.6, 0, 0],
  } },
  // On the side, knees drawn up.
  curled: { hips: .27, body: [0, 0, Math.PI / 2 - .1], bones: {
    Spine: [.25, 0, 0], Chest: [.25, 0, 0], UpperChest: [.15, 0, 0], Neck: [-.3, 0, -.2], Head: [-.2, 0, -.2],
    LeftUpperLeg: [1.35, 0, 0], LeftLowerLeg: [-1.7, 0, 0], RightUpperLeg: [1.05, 0, .1], RightLowerLeg: [-1.5, 0, 0],
    LeftFoot: [.4, 0, 0], RightFoot: [.4, 0, 0],
    LeftUpperArm: [1.2, 0, .3], LeftLowerArm: [1.4, 0, 0], RightUpperArm: [.9, 0, -.15], RightLowerArm: [1.3, 0, 0],
  } },
};

const matrices = OPERATOR_BONES.map(() => new T.Matrix4());
const blended = new T.Matrix4();
const point = new T.Vector3();
const normal = new T.Vector3();
const normalMatrix = new T.Matrix3();

/** CPU skinning of one geometry with the posed bone matrices; returns a static copy without skin attributes. */
function bake(source: T.BufferGeometry): T.BufferGeometry {
  const geometry = source.clone();
  const positions = geometry.getAttribute('position');
  const normals = geometry.getAttribute('normal');
  const index = geometry.getAttribute('skinIndex');
  const weight = geometry.getAttribute('skinWeight');
  for (let v = 0; v < positions.count; v++) {
    const e = blended.elements;
    e.fill(0);
    for (let k = 0; k < 4; k++) {
      const w = weight.getComponent(v, k);
      if (!w) continue;
      const m = matrices[index.getComponent(v, k)].elements;
      for (let i = 0; i < 16; i++) e[i] += m[i] * w;
    }
    point.fromBufferAttribute(positions, v).applyMatrix4(blended);
    positions.setXYZ(v, point.x, point.y, point.z);
    if (normals) {
      normal.fromBufferAttribute(normals, v).applyMatrix3(normalMatrix.setFromMatrix4(blended)).normalize();
      normals.setXYZ(v, normal.x, normal.y, normal.z);
    }
  }
  geometry.deleteAttribute('skinIndex');
  geometry.deleteAttribute('skinWeight');
  geometry.computeBoundingSphere();
  return geometry;
}

/**
 * Bakes a posed corpse. Model space: the hips over the origin, the ground at y = 0, the head roughly toward −Z for the
 * lying poses (before the caller's yaw). `seed` (0–1) varies the limbs a little so two corpses never match.
 */
export function corpseGeometry(wardrobe: OperatorWardrobe, look: OperatorLook, pose: CorpsePose, seed = 0):
  { cloth?: T.BufferGeometry; plate?: T.BufferGeometry } {
  const compiled = wardrobe.look(look);
  const { root, bones, skeleton } = createOperatorSkeleton();
  const spec = POSES[pose];
  const jitter = (k: number) => (Math.sin(seed * 91.7 + k * 12.9) * .5) * .22;
  let k = 0;
  for (const [name, [x, y, z]] of Object.entries(spec.bones) as [OperatorBone, Rotation][]) {
    bones[name].rotation.set(x + jitter(k++), y + jitter(k++) * .6, z + jitter(k++) * .6, 'YXZ');
  }
  root.position.set(0, spec.hips, 0);
  root.rotation.set(spec.body[0], spec.body[1], spec.body[2], 'YXZ');
  root.updateMatrixWorld(true);
  OPERATOR_BONES.forEach((name, i) => matrices[i].multiplyMatrices(bones[name].matrixWorld, skeleton.boneInverses[i]));
  const result: { cloth?: T.BufferGeometry; plate?: T.BufferGeometry } = {};
  for (const channel of ['cloth', 'plate'] as const) {
    const source = compiled.geometries[channel];
    if (source) result[channel] = bake(source);
  }
  // Lying poses rest on their lowest point; a seated body rests on the seat (vertices bound to the hips), so a boot
  // reaching a little lower presses into the ground instead of lifting the whole body.
  let lowest = Infinity;
  for (const channel of ['cloth', 'plate'] as const) {
    const source = compiled.geometries[channel], geometry = result[channel];
    if (!source || !geometry) continue;
    const positions = geometry.getAttribute('position');
    const index = source.getAttribute('skinIndex'), weight = source.getAttribute('skinWeight');
    for (let v = 0; v < positions.count; v++) {
      if (pose === 'slumped' && !(index.getComponent(v, 0) === 0 && weight.getComponent(v, 0) >= .5)) continue;
      lowest = Math.min(lowest, positions.getY(v));
    }
  }
  if (Number.isFinite(lowest)) for (const geometry of Object.values(result)) geometry!.translate(0, -lowest - .02, 0);
  return result;
}
