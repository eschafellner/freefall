import assert from 'node:assert/strict';
import test from 'node:test';
import * as T from 'three';
import { creature } from '../src/rendering/environment/Creatures.ts';
import { corpseGeometry, corpseWardrobe } from '../src/rendering/mission/OperatorCorpse.ts';
import { PropMaterials, Sculpt, frame, roundedBox } from '../src/rendering/mission/PropSculpt.ts';
import { createPlanetMaterials } from '../src/rendering/environment/PlanetMaterials.ts';
import { CONVICT_LOOKS, LOOK_PRESETS } from '../src/rendering/characters/operator/Catalog.ts';
import { GRAPHICS_QUALITY } from '../src/rendering/GraphicsQuality.ts';
import { FOG_VALLEY, updateValleyFog, valleyFloor } from '../src/rendering/environment/ValleyFog.ts';
import { generateWorld } from '@freefall/shared';
import { BIOME_GRADE, gradeDisplay, updateBiomeGrade } from '../src/rendering/ToneMapping.ts';

const finite = (geometry: T.BufferGeometry, name: string) => {
  for (const attribute of ['position', 'normal'] as const) {
    const values = geometry.getAttribute(attribute).array;
    for (const value of values) assert.ok(Number.isFinite(value), name + ' ' + attribute);
  }
};

test('fliers are smooth, animated bodies with glow markings; only insects have translucent wings', () => {
  for (const kind of ['manta', 'glider', 'quad'] as const) {
    const { body, glow, wings } = creature(kind, 0x5e4f78, 0x9a84b8, 0x5fe6d2);
    for (const [name, geometry] of [['body', body], ['glow', glow], ...(wings ? [['wings', wings]] : [])] as [string, T.BufferGeometry][]) {
      finite(geometry, kind + '/' + name);
      for (const attribute of ['span', 'tail']) {
        for (const value of geometry.getAttribute(attribute).array) assert.ok(value >= 0 && value <= 1, kind + ' ' + attribute);
      }
    }
    // Welded vertices: the body shares positions between triangles (smooth shading), within a sane budget.
    assert.ok(body.index, kind);
    const triangles = body.index!.count / 3;
    assert.ok(triangles > 1500 && triangles < 14000, kind + ' ' + triangles);
    assert.equal(!!wings, kind === 'quad');
    // Wing tips reach out sideways and carry span 1, the body centre span 0.
    const box = new T.Box3().setFromBufferAttribute(body.getAttribute('position') as T.BufferAttribute);
    assert.ok(box.max.x > 1 || kind === 'quad', kind);
  }
});

test('baked corpses wear the real looks, rest on the ground and stay within a body length', () => {
  const wardrobe = corpseWardrobe();
  for (const [look, pose] of [[LOOK_PRESETS.mittel, 'slumped'], [LOOK_PRESETS.schwer, 'supine'], [CONVICT_LOOKS[0], 'prone'],
    [CONVICT_LOOKS[1 % CONVICT_LOOKS.length], 'curled']] as const) {
    const { cloth, plate } = corpseGeometry(wardrobe, look, pose, .3);
    assert.ok(cloth && plate, pose);
    const box = new T.Box3();
    for (const geometry of [cloth!, plate!]) {
      finite(geometry, pose);
      assert.equal(geometry.getAttribute('skinIndex'), undefined);
      box.union(new T.Box3().setFromBufferAttribute(geometry.getAttribute('position') as T.BufferAttribute));
    }
    // Lying poses rest on their lowest point; the seated one on its seat (a boot may press a little into the ground).
    assert.ok(box.min.y > -(pose === 'slumped' ? .25 : .05) && box.min.y < .02, pose + ' ' + box.min.y);
    // A drawn-up leg of a lying body may point a boot upward.
    assert.ok(box.max.y < (pose === 'slumped' ? 1.3 : .9), pose + ' ' + box.max.y);
    assert.ok(Math.max(box.max.x - box.min.x, box.max.z - box.min.z) < 2.3, pose);
    cloth!.dispose();
    plate!.dispose();
  }
});

test('a sculpt merges its parts into one mesh per material channel and shares repeated shapes', () => {
  const materials = new PropMaterials();
  const sculpt = new Sculpt(materials);
  sculpt.part('paint', frame(1, 0, 0, .3), (m) => { m.box(0x556655, 0, .5, 0, 1, 1, 1, .05); m.tube(0x333333, 0, 1.2, 0, .1, .1, .4); });
  sculpt.part('paint', null, (m) => m.box(0x445544, 0, .2, 2, .5, .4, .5, .03));
  const bag = roundedBox(.56, .2, .33, .085);
  assert.equal(roundedBox(.56, .2, .33, .085), bag);
  for (let k = 0; k < 5; k++) sculpt.shape('fabric', bag, frame(k * .6, .1, -2), 0x8f7d5a);
  const group = sculpt.build('test');
  assert.deepEqual(group.children.map((child) => child.name).sort(), ['test/fabric', 'test/paint']);
  for (const mesh of group.children as T.Mesh[]) {
    assert.ok(mesh.geometry.getAttribute('color') && mesh.geometry.getAttribute('surface'));
    assert.equal(mesh.material, materials.channels[mesh.name.split('/')[1] as 'paint' | 'fabric']);
  }
  assert.ok(sculpt.empty);
  materials.dispose();
});

test('terrain tiles follow the quality size and higher qualities see further', () => {
  for (const size of [256, 512]) {
    const { textures, ground } = createPlanetMaterials('green-plains', 7, 4, size);
    const atlas = textures[0] as T.DataArrayTexture;
    assert.deepEqual([atlas.image.width, atlas.image.height], [size, size]);
    for (const texture of textures) texture.dispose();
    ground.dispose();
  }
  const { low, medium, high } = GRAPHICS_QUALITY;
  for (const key of ['environmentLodDistance', 'midPropDistance', 'environmentDetailDistance', 'terrainTextureDistance', 'terrainNearDistance'] as const) {
    assert.ok(low[key] < medium[key] && medium[key] < high[key], key);
  }
  assert.ok(high.environmentLodDistance >= 150 && high.midPropDistance >= 190);
});

test('valley fog extends every fogged material through one shared uniform and follows the time of day', () => {
  assert.match(T.ShaderChunk.fog_fragment, /fogValley/);
  assert.match(T.ShaderChunk.fog_vertex, /vFogHeight/);
  const a = T.UniformsUtils.clone(T.ShaderLib.standard.uniforms), b = T.UniformsUtils.clone(T.ShaderLib.basic.uniforms);
  assert.equal(a.fogValley.value, FOG_VALLEY);
  assert.equal(b.fogValley.value, FOG_VALLEY);
  const { world } = generateWorld('green-plains', 4242)!;
  const floor = valleyFloor(world);
  assert.ok(Number.isFinite(floor));
  updateValleyFog(floor, 'green-plains', 1, 0, 0);
  const dawn = FOG_VALLEY.z;
  updateValleyFog(floor, 'green-plains', 0, 0, 0);
  assert.ok(dawn > FOG_VALLEY.z * 3 && FOG_VALLEY.z > 0 && FOG_VALLEY.x > floor);
  updateValleyFog(undefined, undefined, 1, 1, 1);
  assert.equal(FOG_VALLEY.z, 0);
});

test('medium and high anti-alias through a multisampled composer, sharpen and keep the glow effects on high', () => {
  const { low, medium, high } = GRAPHICS_QUALITY;
  assert.equal(low.msaa, 0);
  assert.ok(medium.msaa >= 4 && high.msaa >= 4 && !high.fxaa);
  assert.ok(high.sharpen > medium.sharpen && low.sharpen === 0);
  assert.ok(high.surfaceGlow && !medium.surfaceGlow && high.textureAnisotropy === 16);
});

test('each biome grades its colours: cool ice, warm desert, neutral off the planet and half strength at night', () => {
  const sample = () => gradeDisplay(new T.Color(.45, .45, .45));
  for (let i = 0; i < 200; i++) updateBiomeGrade('ice', 0, .1);
  const ice = sample();
  assert.ok(ice.b > ice.r + .02, 'ice is cooler');
  for (let i = 0; i < 200; i++) updateBiomeGrade('desert', 0, .1);
  const desert = sample();
  assert.ok(desert.r > desert.b + .02, 'desert is warmer');
  const day = BIOME_GRADE.a.x;
  for (let i = 0; i < 200; i++) updateBiomeGrade('desert', 1, .1);
  assert.ok(Math.abs(BIOME_GRADE.a.x - day / 2) < 1e-3);
  for (let i = 0; i < 200; i++) updateBiomeGrade(undefined, 0, .1);
  const neutral = sample();
  assert.ok(Math.abs(neutral.r - .45) < 1e-3 && Math.abs(neutral.b - .45) < 1e-3);
  assert.match(T.ShaderChunk.tonemapping_pars_fragment, /toneGradeA/);
  assert.equal(T.UniformsUtils.clone(T.ShaderLib.standard.uniforms).toneGradeA.value, BIOME_GRADE.a);
});
