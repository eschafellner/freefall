import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NET } from '@freefall/shared';
import { PlayerVisualController } from '../src/rendering/characters/PlayerVisualController.ts';
import { CONVICT_LOOKS, createOperatorWardrobe } from '../src/rendering/characters/operator/Catalog.ts';
import { ConvictMotion } from '../src/rendering/mission/ConvictMotion.ts';
import { createKestrel } from '../src/rendering/weapons/Kestrel.ts';

const wardrobe = createOperatorWardrobe();
const rifle = createKestrel();
const SPEED = 5.1;

/** A convict marching along +X: mission snapshots at `NET.missionHz`, frames at 60 Hz. */
function march(frames: number, jitter = 0) {
  const motion = new ConvictMotion();
  const model = new PlayerVisualController(wardrobe, rifle, 0xc47541, false, [], CONVICT_LOOKS[1]);
  const perSnapshot = 60 / NET.missionHz;
  let snapshot = [{ x: 0, z: 0 }];
  const speeds: number[] = [];
  const locomotion: string[] = [];
  for (let frame = 0; frame < frames; frame++) {
    // Network jitter: a snapshot can arrive a frame early or late.
    const due = frame % perSnapshot === (jitter && (frame / perSnapshot | 0) % 2 ? 1 : 0);
    if (frame && due) snapshot = [{ x: snapshot[0].x + SPEED / NET.missionHz, z: 0 }];
    const now = frame * 1000 / 60;
    const fresh = motion.frame(snapshot, now);
    const { x, z } = motion.position(0, snapshot[0].x, snapshot[0].z, now, fresh);
    model.draw('m/convict-2', 0, 100, x, z, Math.PI / 2, 0, false, false, 0, frame >> 1, now, 1 / 60, false);
    speeds.push(model.animation.speed);
    locomotion.push(model.animation.locomotion);
  }
  return { speeds, locomotion, model };
}

test('convicts march at an even pace between 5 Hz mission snapshots instead of pulsing', () => {
  for (const jitter of [0, 1]) {
    const { speeds, locomotion } = march(240, jitter);
    const settled = speeds.slice(60);
    assert.ok(Math.min(...settled) > SPEED * .88 && Math.max(...settled) < SPEED * 1.12,
      `jitter ${jitter}: ${Math.min(...settled).toFixed(2)}–${Math.max(...settled).toFixed(2)} m/s`);
    // One gait the whole way: no flicker between walk, run, sprint and idle.
    assert.deepEqual([...new Set(locomotion.slice(60))], ['run']);
  }
});

test('a jump far beyond a march step places the convict directly; hiding forgets the tracks', () => {
  const motion = new ConvictMotion();
  const first = [{ x: 0, z: 0 }];
  motion.frame(first, 0);
  assert.deepEqual({ ...motion.position(0, 0, 0, 0, true) }, { ...motion.position(0, 0, 0, 0, false) });
  const far = [{ x: 30, z: 0 }];
  const fresh = motion.frame(far, 16);
  assert.equal(motion.position(0, 30, 0, 16, fresh).x, 30);
  const step = [{ x: 31, z: 0 }];
  assert.ok(motion.position(0, 31, 0, 33, motion.frame(step, 33)).x < 31);
  motion.reset();
  assert.equal(motion.position(0, 40, 2, 50, motion.frame([{ x: 40, z: 2 }], 50)).x, 40);
});

test('the rig never keeps a roll: hit reactions cannot tip a convict sideways into the ground', () => {
  const { model } = march(30);
  model.root.rotation.z = .6;
  for (let frame = 0; frame < 3; frame++) {
    model.draw('m/convict-2', 0, 90 - frame * 10, 3, 0, Math.PI / 2, 0, true, false, 0, 40 + frame, 600 + frame * 16, 1 / 60, false);
    assert.equal(model.root.rotation.z, 0);
  }
});

test('every convict wears an own look within the character budget', () => {
  const compiled = CONVICT_LOOKS.map((look) => wardrobe.look(look));
  assert.equal(new Set(compiled.map(({ key }) => key)).size, CONVICT_LOOKS.length);
  for (const look of compiled) {
    assert.ok(look.triangles <= 25_000, `${look.key}: ${look.triangles} triangles`);
    assert.ok(look.anchors.Backpack, `${look.key}: stencil anchor`);
    for (const geometry of Object.values(look.geometries)) {
      const position = geometry!.getAttribute('position');
      for (let i = 0; i < position.count; i += 11) assert.ok(Number.isFinite(position.getX(i) + position.getY(i) + position.getZ(i)));
    }
  }
});
