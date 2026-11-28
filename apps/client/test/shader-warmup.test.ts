import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as T from 'three';
import { ShaderWarmup } from '../src/rendering/ShaderWarmup.ts';

interface FakeProgram { readonly key: string; ready: boolean; isReady(): boolean }

/** Stand-in for WebGLRenderer.compile: one program per material type, object kind and scene state. */
class FakeRenderer {
  readonly info = { programs: [] as FakeProgram[] };
  readonly shadowMap = { enabled: true };
  readonly compiled: { material: T.Material; object: T.Object3D; target: boolean; fog: boolean; environment: string }[] = [];
  private readonly state = new Map<T.Material, { currentProgram?: FakeProgram }>();
  readonly properties = { get: (material: T.Material) => this.state.get(material) ?? this.state.set(material, {}).get(material)! };
  private target: T.WebGLRenderTarget | null = null;
  getRenderTarget() { return this.target; }
  setRenderTarget(target: T.WebGLRenderTarget | null) { this.target = target; }
  getActiveCubeFace() { return 0; }
  getActiveMipmapLevel() { return 0; }
  compile(root: T.Object3D, _camera: T.Camera, scene: T.Scene) {
    root.traverse((object) => {
      const material = (object as T.Mesh).material as T.Material | undefined;
      if (!material) return;
      const entry = { material, object, target: this.target !== null, fog: scene.fog !== null, environment: scene.environment?.uuid ?? '-' };
      this.compiled.push(entry);
      const key = [material.type, material.side, object instanceof T.InstancedMesh, entry.target, entry.fog, entry.environment].join();
      let program = this.info.programs.find((candidate) => candidate.key === key);
      if (!program) this.info.programs.push(program = { key, ready: false, isReady() { return this.ready; } });
      this.properties.get(material).currentProgram = program;
    });
  }
}

const setup = () => {
  const renderer = new FakeRenderer();
  const warmup = new ShaderWarmup(renderer as unknown as T.WebGLRenderer);
  const scene = new T.Scene();
  scene.fog = new T.FogExp2(0x808080, .01);
  return { renderer, warmup, scene, camera: new T.PerspectiveCamera() };
};
const box = new T.BoxGeometry();

test('warm-up hands the driver two new programs per step and waits until they are ready', () => {
  const { renderer, warmup, scene, camera } = setup();
  const root = new T.Group();
  for (const side of [T.FrontSide, T.BackSide, T.DoubleSide]) {
    root.add(new T.Mesh(box, new T.MeshStandardMaterial({ side })), new T.Mesh(box, new T.MeshLambertMaterial({ side })));
  }
  warmup.queue([root], { target: null });
  assert.equal(warmup.step(scene, camera), true);
  assert.equal(renderer.info.programs.length, 2);
  warmup.step(scene, camera);
  assert.equal(renderer.info.programs.length, 2, 'the next programs wait for the driver');
  for (let steps = 0; warmup.pending && steps < 10; steps++) {
    for (const program of renderer.info.programs) program.ready = true;
    warmup.step(scene, camera);
  }
  assert.equal(renderer.info.programs.length, 6);
  assert.equal(warmup.pending, false);
});

test('warm-up compiles in the queued state and restores the scene afterwards', () => {
  const { renderer, warmup, scene, camera } = setup();
  const sky = new T.DataTexture();
  const carrierSky = new T.DataTexture();
  scene.environment = carrierSky;
  const buffer = new T.WebGLRenderTarget(4, 4);
  const caster = new T.Mesh(box, new T.MeshStandardMaterial());
  caster.castShadow = true;
  warmup.queue([caster], { target: buffer, environment: sky, shadows: true });
  for (let steps = 0; warmup.pending && steps < 10; steps++) {
    for (const program of renderer.info.programs) program.ready = true;
    warmup.step(scene, camera);
  }
  const main = renderer.compiled.find(({ material }) => material === caster.material)!;
  assert.deepEqual([main.target, main.fog, main.environment], [true, true, sky.uuid]);
  // The shadow pass draws without fog into the shadow map, with the flipped side of the caster's material.
  const depth = renderer.compiled.find(({ material }) => material instanceof T.MeshDepthMaterial)!;
  assert.deepEqual([depth.target, depth.fog, depth.material.side], [true, false, T.BackSide]);
  assert.equal(scene.environment, carrierSky);
  assert.ok(scene.fog);
  assert.equal(renderer.getRenderTarget(), null);
});

test('settled unlit materials compile through a copy, hooked ones are left alone, lit ones compile themselves', () => {
  const { renderer, warmup, scene, camera } = setup();
  const plain = new T.MeshBasicMaterial();
  const hooked = new T.MeshBasicMaterial();
  hooked.onBeforeCompile = () => {};
  const lit = new T.MeshStandardMaterial();
  for (const material of [plain, hooked, lit]) renderer.properties.get(material).currentProgram = { key: 'carrier', ready: true, isReady: () => true };
  const root = new T.Group().add(new T.Mesh(box, plain), new T.Mesh(box, hooked), new T.Mesh(box, lit));
  warmup.queue([root], { target: null });
  for (let steps = 0; warmup.pending && steps < 10; steps++) {
    for (const program of renderer.info.programs) program.ready = true;
    warmup.step(scene, camera);
  }
  const materials = renderer.compiled.map(({ material }) => material);
  assert.ok(materials.includes(lit));
  assert.ok(!materials.includes(plain) && !materials.includes(hooked));
  assert.ok(materials.some((material) => material instanceof T.MeshBasicMaterial && material !== plain && material !== hooked));
  assert.equal(renderer.properties.get(plain).currentProgram?.key, 'carrier', 'the carrier keeps drawing with its program');
});

test('depth programs cover LOD batches that cast shadows only up close and custom depth materials', () => {
  const { renderer, warmup, scene, camera } = setup();
  const batch = new T.InstancedMesh(box, new T.MeshStandardMaterial({ side: T.DoubleSide }), 4);
  batch.receiveShadow = true;
  const decor = new T.Mesh(box, new T.MeshBasicMaterial());
  const rig = new T.Mesh(box, new T.MeshStandardMaterial());
  rig.castShadow = true;
  rig.customDepthMaterial = new T.MeshDepthMaterial();
  warmup.queue([new T.Group().add(batch, decor, rig)], { target: null, shadows: true });
  for (let steps = 0; warmup.pending && steps < 10; steps++) {
    for (const program of renderer.info.programs) program.ready = true;
    warmup.step(scene, camera);
  }
  const depth = renderer.compiled.filter(({ material }) => material instanceof T.MeshDepthMaterial);
  assert.equal(depth.length, 2);
  assert.ok(depth.some(({ object, material }) => object instanceof T.InstancedMesh && material.side === T.DoubleSide));
  assert.ok(depth.some(({ material }) => material === rig.customDepthMaterial));
});
