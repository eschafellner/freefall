import assert from 'node:assert/strict';
import test from 'node:test';
import * as T from 'three';
import { generateWorld, groundHeight } from '@freefall/shared';
import type { PostureState } from '@freefall/shared';
import { GroundMarks, MARK_LIFE, PRINT_GROUNDS } from '../src/rendering/environment/GroundMarks.ts';

const posture = (current: string) => ({ current }) as unknown as PostureState;

function slots(marks: GroundMarks, large = false): number[] {
  const mesh = marks.root.children[large ? 1 : 0] as T.Mesh;
  const time = mesh.geometry.getAttribute('markTime');
  const position = mesh.geometry.getAttribute('position');
  const perSlot = large ? 36 : 4;
  const born: number[] = [];
  for (let i = 0; i < time.count; i += perSlot) {
    if (time.getX(i) <= 0) continue;
    born.push(time.getX(i));
    for (let k = i; k < i + perSlot; k++) assert.ok(Number.isFinite(position.getY(k)));
  }
  return born;
}

test('operators leave alternating boot prints every stride in snow, drag marks when prone, none on grass', () => {
  const { world } = generateWorld('ice', 4242)!;
  const marks = new GroundMarks(world);
  let t = 1000;
  const walk = (from: number, to: number, current: string) => {
    for (let x = from; x <= to; x += .1) {
      marks.track([{ id: 'a', x, y: groundHeight(world, x, 5), z: 5, hp: 100, life: 1, posture: posture(current) }], t);
      t += 25;
    }
  };
  walk(10, 16, 'STANDING');
  const prints = slots(marks).length;
  // The quads face up (front side toward the sky), whatever the heading.
  {
    const geometry = (marks.root.children[0] as T.Mesh).geometry;
    const index = geometry.index!, position = geometry.getAttribute('position');
    const a = new T.Vector3(), b = new T.Vector3(), c = new T.Vector3();
    a.fromBufferAttribute(position, index.getX(0));
    b.fromBufferAttribute(position, index.getX(1));
    c.fromBufferAttribute(position, index.getX(2));
    assert.ok(b.sub(a).cross(c.sub(a)).y > 0);
  }
  // 6 m at a 0.72 m stride.
  assert.ok(prints >= 7 && prints <= 9, 'prints ' + prints);
  walk(16, 19, 'PRONE');
  assert.ok(slots(marks).length >= prints + 6, 'drag ' + slots(marks).length);
  // A teleport (respawn, long gap) leaves no mark across the gap.
  const before = slots(marks).length;
  marks.track([{ id: 'a', x: 60, y: groundHeight(world, 60, 5), z: 5, hp: 100, life: 1, posture: posture('STANDING') }], t);
  assert.equal(slots(marks).length, before);
  // In the air or dead: nothing.
  marks.track([{ id: 'a', x: 61, y: groundHeight(world, 61, 5) + 2, z: 5, hp: 100, life: 1, posture: posture('STANDING') }], t);
  assert.equal(slots(marks).length, before);

  const plains = generateWorld('green-plains', 4242)!.world;
  const grass = new GroundMarks(plains);
  for (let x = 0; x < 8; x += .1) grass.track([{ id: 'a', x, y: groundHeight(plains, x, 0), z: 0, hp: 100, life: 1 }], 0);
  assert.equal(slots(grass).length, 0);
  assert.deepEqual(Object.keys(PRINT_GROUNDS).sort(), ['desert', 'ice']);
});

test('blasts leave soot on the ground, kills a pool of swarm blood, dried acid a burn; the slots fade by their life', () => {
  const { world } = generateWorld('desert', 4242)!;
  const marks = new GroundMarks(world);
  const y = groundHeight(world, 20, 20);
  marks.blast({ type: 'blast', tick: 1, id: 1, x: 20, y: y + .3, z: 20, radius: 6 }, 2000);
  // An air burst high above the ground leaves nothing.
  marks.blast({ type: 'blast', tick: 1, id: 2, x: 20, y: y + 9, z: 20, radius: 6 }, 2000);
  marks.blood(22, y + .5, 21, 1, 0, 2100, true, 1.3);
  marks.blood(22, y + .5, 21, 1, 0, 2200, false);
  marks.blood(22, y + .5, 21, 1, 0, 2210, false);
  marks.acid([{ kind: 'acid', x: 30, z: 30, radius: 6, startedAt: 10, until: 400 }], 2300);
  assert.equal(slots(marks, true).length, 2);
  marks.acid([], 2400);
  assert.equal(slots(marks, true).length, 3);
  // One splash: the second hit 10 ms later is rate-limited.
  assert.equal(slots(marks).length, 1);
  const material = (marks.root.children[0] as T.Mesh).material as T.MeshStandardMaterial;
  assert.ok(material.transparent && !material.depthWrite && material.polygonOffset);
  assert.ok(MARK_LIFE.scorch > MARK_LIFE.blood && MARK_LIFE.blood > MARK_LIFE.scuff);
  marks.dispose();
});

test('the far shadow cascade patch is in three\'s light chunk, blending light 0 into shadow 1 and skipping light 1', async () => {
  const { shadowCascadesInstalled, FAR_EXTENT, FAR_GRID } = await import('../src/rendering/environment/ShadowCascades.ts');
  assert.ok(shadowCascadesInstalled());
  const chunk = T.ShaderChunk.lights_fragment_begin;
  assert.match(chunk, /ffCascadeShadow\(/);
  assert.match(chunk, /UNROLLED_LOOP_INDEX == 1/);
  assert.match(T.ShaderChunk.shadowmap_pars_fragment, /float ffCascadeWeight/);
  assert.ok(FAR_EXTENT > 200 && FAR_GRID > 0);
});

test('leaf and needle cards: filled atlas, coverage kept down the mips, finite two-sided crowns', async () => {
  const { foliageCoverage, foliageTexture, broadleafCardCrown, coniferCardCrown } = await import('../src/rendering/mission/FoliageCards.ts');
  for (const kind of ['leaves', 'needles'] as const) {
    assert.ok(foliageCoverage(kind) > .15 && foliageCoverage(kind) < .6, kind + ' ' + foliageCoverage(kind));
    const texture = foliageTexture(kind);
    assert.equal(texture, foliageTexture(kind));
    assert.ok(texture.mipmaps.length > 6);
  }
  for (const geometry of [broadleafCardCrown(), coniferCardCrown()]) {
    const position = geometry.getAttribute('position');
    for (let i = 0; i < position.array.length; i++) assert.ok(Number.isFinite(position.array[i]));
    const triangles = geometry.index!.count / 3;
    assert.ok(triangles > 300 && triangles < 1400, String(triangles));
    const uv = geometry.getAttribute('uv');
    for (let i = 0; i < uv.count; i++) assert.ok(uv.getX(i) >= 0 && uv.getX(i) <= 1 && uv.getY(i) >= 0 && uv.getY(i) <= 1);
  }
});

test('quality presets: GTAO on High only, leaf cards on Medium and High, cards nearer than the crown LoD', async () => {
  const { GRAPHICS_QUALITY } = await import('../src/rendering/GraphicsQuality.ts');
  assert.deepEqual([GRAPHICS_QUALITY.low.ambientOcclusion, GRAPHICS_QUALITY.medium.ambientOcclusion, GRAPHICS_QUALITY.high.ambientOcclusion],
    [false, false, true]);
  assert.equal(GRAPHICS_QUALITY.low.foliageCards, false);
  for (const quality of [GRAPHICS_QUALITY.medium, GRAPHICS_QUALITY.high]) {
    assert.ok(quality.foliageCards && quality.foliageCardDistance > 20 && quality.foliageCardDistance < quality.environmentLodDistance);
  }
});
