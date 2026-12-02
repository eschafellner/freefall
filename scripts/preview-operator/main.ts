// Vergleichsbilder aller Rüstungen ohne Spielserver; gesteuert von scripts/preview-operator.mjs.
import * as T from 'three';
import type { OperatorLook } from '@freefall/shared';
import { PlayerVisualController } from '../../apps/client/src/rendering/characters/PlayerVisualController.ts';
import { PlayerRigBatches } from '../../apps/client/src/rendering/characters/PlayerRigBatches.ts';
import { CONVICT_LOOKS, WARDROBE, createOperatorWardrobe } from '../../apps/client/src/rendering/characters/operator/Catalog.ts';
import { createKestrel } from '../../apps/client/src/rendering/weapons/Kestrel.ts';

const canvas = document.getElementById('c') as HTMLCanvasElement;
const renderer = new T.WebGLRenderer({ canvas, antialias: true });
renderer.toneMapping = T.ACESFilmicToneMapping;
const scene = new T.Scene();
const hemi = new T.HemisphereLight(0xc8d4e0, 0x4a4034, 1.6);
const sun = new T.DirectionalLight(0xfff0dc, 3.2);
sun.position.set(-3, 6, 5);
const rim = new T.DirectionalLight(0x9fb4ff, 1.2);
rim.position.set(4, 3, -5);
const ground = new T.Mesh(new T.PlaneGeometry(60, 60), new T.MeshStandardMaterial({ color: 0x5b554a }));
ground.rotation.x = -Math.PI / 2;
scene.add(hemi, sun, rim, ground);
const camera = new T.PerspectiveCamera(30, 16 / 9, .03, 200);
const SPACING = 1.2;
const FRONT = Math.PI;

interface Setup { armors?: string[]; convicts?: boolean; pack?: string }
let models: PlayerVisualController[] = [];
let batch: PlayerRigBatches;
let tick = 0;
let now = 0;
let yaw = FRONT;
let kneeling = false;
let aiming = false;

/** Every armour in the wardrobe (or the given ids) with its own helmet; convict looks on request. */
function looks({ armors, convicts = false, pack = 'funk' }: Setup): OperatorLook[] {
  const list = WARDROBE.filter((item) => item.slot === 'armor' && !item.id.startsWith('gewahrsam') && (!armors || armors.includes(item.id)));
  const result: OperatorLook[] = [];
  for (const armor of list) {
    const helmet = WARDROBE.find((item) => item.slot === 'helmet' && item.id.startsWith(armor.id + '-'));
    if (!helmet) throw new Error('Kein Helm zur Rüstung ' + armor.id + ' (erwartet: ' + armor.id + '-…)');
    result.push({ armor: armor.id, helmet: helmet.id, pack });
  }
  if (armors) for (const id of armors) if (!list.some((item) => item.id === id)) throw new Error('Unbekannte Rüstung ' + id);
  return convicts ? [...result, ...CONVICT_LOOKS] : result;
}

function setup(options: Setup): string[] {
  const wardrobe = createOperatorWardrobe();
  const rifle = createKestrel();
  const chosen = looks(options);
  models = chosen.map((look) => new PlayerVisualController(wardrobe, rifle, 0x4aa3ff, true, [], look));
  for (const model of models) scene.add(model.root);
  batch = new PlayerRigBatches(scene, models.map((model) => model.root), false);
  return chosen.map((look) => look.armor + '_' + look.helmet);
}

const x = (i: number) => (i - (models.length - 1) / 2) * SPACING;

function simulate(frames: number): void {
  for (let k = 0; k < frames; k++) {
    tick++;
    now += 1000 / 60;
    const posture = kneeling ? { current: 'CROUCHING', requested: 'CROUCHING', from: 'CROUCHING', started: 0, until: 0, yaw } as const : undefined;
    models.forEach((model, i) => model.draw('preview/' + i, 0, 100, x(i), 0, yaw, 0, aiming, false, 0, tick >> 1, now, 1 / 60, false, undefined,
      posture, 0));
  }
}

function light(night: boolean): void {
  scene.background = new T.Color(night ? 0x0b0e14 : 0x6a7078);
  hemi.intensity = night ? .25 : 1.6;
  sun.intensity = night ? .5 : 3.2;
  sun.color.set(night ? 0x9fb0d8 : 0xfff0dc);
  rim.intensity = night ? 0 : 1.2;
  (ground.material as T.MeshStandardMaterial).color.set(night ? 0x2a2722 : 0x5b554a);
}

function bone(i: number, name: string): T.Vector3 {
  const node = (models[i] as unknown as { rig: { bones: Record<string, T.Object3D> } }).rig.bones[name];
  node.updateWorldMatrix(true, false);
  return new T.Vector3().setFromMatrixPosition(node.matrixWorld);
}

function shot(eye: T.Vector3, at: T.Vector3): void {
  camera.position.copy(eye);
  camera.lookAt(at);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
  batch.draw(camera);
  renderer.render(scene, camera);
}

/** Lineup: all looks side by side, turned so the camera sees the given side; optionally kneeling and aiming. */
function lineup(turn: number, night: boolean, pose: { kneel?: boolean; aim?: boolean } = {}): void {
  light(night);
  yaw = FRONT + turn;
  kneeling = pose.kneel ?? false;
  aiming = pose.aim ?? false;
  simulate(90);
  const halfWidth = (models.length * SPACING) / 2 + .3;
  const distance = Math.max(4, halfWidth / Math.tan(Math.atan(Math.tan(T.MathUtils.degToRad(15)) * 16 / 9)));
  camera.fov = 30;
  shot(new T.Vector3(0, 1.2, distance), new T.Vector3(0, .95, 0));
}

/** Close-up of one look: helmet from the front quarter, or the hands on the weapon (from the muzzle side, where the
 * rifle hides the least of the grip hand). */
function closeUp(i: number, part: 'helmet' | 'hands', night: boolean): void {
  light(night);
  yaw = FRONT;
  kneeling = aiming = false;
  simulate(30);
  camera.fov = 30;
  if (part === 'helmet') {
    const head = bone(i, 'Head').add(new T.Vector3(0, .08, 0));
    shot(head.clone().add(new T.Vector3(.32, .04, .72)), head);
  } else {
    const hands = bone(i, 'RightHand').add(bone(i, 'LeftHand')).multiplyScalar(.5).add(new T.Vector3(0, -.04, 0));
    shot(hands.clone().add(new T.Vector3(-.55, .1, .45)), hands);
  }
}

Object.assign(window, { preview: { setup, lineup, closeUp } });
(window as unknown as { ready: boolean }).ready = true;
