import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as T from 'three';
import { BODENBRUCH, NEST_STAGES, generateWorld, groundHeight, surfaceSample, terrainVertex, terrainVertexSlope } from '@freefall/shared';
import { detailSeed } from '../src/rendering/environment/EnvironmentDetailPlacement.ts';
import { NEST_FOOT, buildNestShape, poseNestShape, terrainSurfaceSampler } from '../src/rendering/mission/NestSurface.ts';

// Swarm nests as part of the ground (2026-11-29): heaved soil with the terrain's own surface attributes.
const { world } = generateWorld('desert', 4242)!;
const nest = world.initialNests[0];

test('the nest mound continues the terrain: foot under the ground, same surface layers at the rim', () => {
  const started = performance.now();
  const shape = buildNestShape(world, nest.x, nest.z, .7, NEST_STAGES.mound.scale, 3, 5);
  const elapsed = performance.now() - started;
  assert.ok(elapsed < 120, 'built in ' + elapsed.toFixed(1) + ' ms');
  const position = shape.geometry.getAttribute('position');
  const weights = shape.geometry.getAttribute('surfaceWeights');
  const seed = detailSeed(world), field = world.terrain!;
  const sampler = terrainSurfaceSampler(world)!;
  const expected = new Float32Array(8);
  // At a grid vertex the sampler returns the terrain vertex's own sample.
  const ix = Math.round((nest.x + field.half) / field.step), iz = Math.round((nest.z + field.half) / field.step);
  sampler(ix * field.step - field.half, iz * field.step - field.half, expected);
  const own = surfaceSample('desert', seed, field, ix * field.step - field.half, iz * field.step - field.half, terrainVertex(field, ix, iz),
    Math.hypot(...terrainVertexSlope(field, ix, iz)));
  for (let k = 0; k < 4; k++) assert.ok(Math.abs(expected[k] - own.weights[k]) < 1e-5);
  let rim = 0, worst = 0;
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i), z = position.getZ(i);
    const r = Math.hypot(x - nest.x, z - nest.z);
    if (r < NEST_FOOT - .05) continue;
    rim++;
    assert.ok(position.getY(i) < groundHeight(world, x, z), 'the outer ring dips under the terrain');
    sampler(x, z, expected);
    for (let k = 0; k < 4; k++) worst = Math.max(worst, Math.abs(weights.getComponent(i, k) - expected[k]));
  }
  assert.ok(rim >= 100);
  assert.ok(worst < 1e-5, 'rim layers differ by ' + worst.toFixed(3));
  assert.ok(shape.summit > 1.4 && shape.summit < 3.2, 'summit ' + shape.summit.toFixed(2));
});

test('vent holes sit where the server lets the brood out', () => {
  const rotation = 1.1;
  const shape = buildNestShape(world, nest.x, nest.z, rotation, 1, 3, 9);
  assert.equal(shape.vents.length, 3);
  const position = shape.geometry.getAttribute('position');
  const tissue = shape.geometry.getAttribute('nestTissue');
  for (const [i, vent] of shape.vents.entries()) {
    const angle = rotation + i * Math.PI * 2 / 3;
    assert.ok(Math.abs(vent.angle - i * Math.PI * 2 / 3) < 1e-9);
    const hx = nest.x + Math.sin(angle) * vent.reach, hz = nest.z + Math.cos(angle) * vent.reach;
    let nearest = Infinity, hole = 0;
    for (let v = 0; v < position.count; v++) {
      const d = Math.hypot(position.getX(v) - hx, position.getZ(v) - hz);
      if (d < nearest) { nearest = d; hole = tissue.getZ(v); }
    }
    assert.ok(hole > .5, 'vent ' + i + ' is cut open');
    assert.ok(vent.lift > 0 && vent.tilt > .2 && vent.tilt < 1);
  }
});

test('rising and collapsing move the mound, never the foot under the ground', () => {
  const shape = buildNestShape(world, nest.x, nest.z, 0, 1, 1, 3);
  const position = shape.geometry.getAttribute('position') as T.BufferAttribute;
  const top = position.getY(0);
  poseNestShape(shape, .3, 0);
  assert.ok(position.getY(0) < top);
  for (let i = 0; i < position.count; i++) {
    if (shape.lift[i] < 0) assert.ok(Math.abs(position.getY(i) - (shape.base[i] + shape.lift[i])) < 1e-5);
  }
  assert.equal(shape.geometry.getAttribute('nestTissue').getY(0), 0, 'dead tissue');
});

test('the old fixed map gets soil colours and UVs instead of terrain attributes', () => {
  const shape = buildNestShape(BODENBRUCH.world, 0, 0, 0, 1, 3, 1);
  assert.ok(shape.geometry.getAttribute('color'));
  assert.ok(shape.geometry.getAttribute('uv'));
  assert.equal(shape.geometry.getAttribute('surfaceWeights'), undefined);
});
