import * as T from 'three';

/** Render state a group of objects will be drawn in later. */
export interface WarmupState {
  /** Render target of the main pass: the composer's buffer when post-processing runs, otherwise null (canvas). */
  readonly target: T.WebGLRenderTarget | null;
  /** `scene.environment` while the objects are shown; omitted keeps the current one. */
  readonly environment?: T.Texture | null;
  /** Also prepare the depth programs of the shadow pass for every shadow caster. */
  readonly shadows?: boolean;
}

/** One program-relevant combination of material and object kind, compiled on a stand-in object. */
interface Entry {
  /** The real material, so a settled one can be swapped for its twin (see `settled`). */
  readonly material?: T.Material;
  /** Builds the stand-in with `material` (default: the entry's own); for a shared custom depth material this also sets it up for the caster. */
  readonly make: (material?: T.Material) => T.Object3D;
}

interface Job {
  readonly state: WarmupState;
  readonly depth: boolean;
  readonly entries: Entry[];
}

/** three's WebGLProgram: `isReady` asks KHR_parallel_shader_compile without blocking (missing from the typings). */
interface Program { isReady(): boolean }

/** New programs per step, and the time a step may take on the main thread. */
const PROGRAMS_PER_STEP = 2;
const STEP_MS = 4;

const SHADOW_SIDE: Record<T.Side, T.Side> = { [T.FrontSide]: T.BackSide, [T.BackSide]: T.FrontSide, [T.DoubleSide]: T.DoubleSide };

const channel = (texture: T.Texture | null | undefined) => texture ? texture.channel : -1;

/** Mirrors three.js: only these materials pick a new program when the lights change. */
const litMaterial = (material: T.Material) => material instanceof T.MeshStandardMaterial || material instanceof T.MeshLambertMaterial ||
  material instanceof T.MeshPhongMaterial || material instanceof T.MeshToonMaterial || material instanceof T.ShadowMaterial ||
  (material instanceof T.ShaderMaterial && material.lights);

type Drawable = T.Mesh | T.Line | T.Points | T.Sprite;
const drawable = (object: T.Object3D): object is Drawable =>
  object instanceof T.Mesh || object instanceof T.Line || object instanceof T.Points || object instanceof T.Sprite;

/** What three.js reads from the object and its geometry when it picks a program. */
function objectKind(object: Drawable): string {
  const geometry = object.geometry as T.BufferGeometry;
  const instanced = object instanceof T.InstancedMesh;
  return [
    instanced, instanced && object.instanceColor !== null, instanced && object.morphTexture !== null, object instanceof T.SkinnedMesh,
    object instanceof T.Points, object instanceof T.Line, object instanceof T.LineSegments, object instanceof T.Sprite,
    Object.keys(geometry.attributes).sort().join('+'), geometry.attributes.color?.itemSize ?? 0,
    Object.keys(geometry.morphAttributes).sort().join('+'), geometry.morphAttributes.position?.length ?? 0,
  ].join();
}

/** An object of the same kind as `object` (instancing, skinning, morph data) that draws its geometry with `material`. */
function proxyOf(object: Drawable, material: T.Material): T.Object3D {
  if (object instanceof T.Sprite) return new T.Sprite(material as T.SpriteMaterial);
  const geometry = object.geometry as T.BufferGeometry;
  if (object instanceof T.InstancedMesh) {
    const proxy = new T.InstancedMesh(geometry, material, 1);
    proxy.instanceColor = object.instanceColor;
    proxy.morphTexture = object.morphTexture;
    return proxy;
  }
  if (object instanceof T.SkinnedMesh) return new T.SkinnedMesh(geometry, material);
  if (object instanceof T.Points) return new T.Points(geometry, material);
  if (object instanceof T.LineSegments) return new T.LineSegments(geometry, material);
  if (object instanceof T.Line) return new T.Line(geometry, material);
  return new T.Mesh(geometry, material);
}

/**
 * Compiles shader programs before their objects first appear. three.js otherwise compiles a material on its first draw
 * and holds the frame until the driver is done; on the first drop that was every planet material at once when the
 * landing burn revealed the surface.
 *
 * A program is shared by every material with the same cache key, and the key depends on the scene state at draw time:
 * the visible lights, fog, `scene.environment`, and whether the pass renders into a render target (tone mapping and
 * output colour space). `queue` therefore takes the state the objects will be drawn in; during `step` the caller sets
 * the light visibility to match. Shadow casters are also compiled with the depth material the shadow pass will pick.
 *
 * `step` runs once per frame and hands the driver only a couple of programs at a time, the next ones once
 * KHR_parallel_shader_compile reports the previous ones done. A long queue would otherwise make the next synchronous
 * GL call on the page (any program used for the first time) wait for all of it, and drivers that compile partly on
 * the GPU process's main thread would hold up the frames on the carrier.
 *
 * Unlit materials that already have a program are compiled through a copy: compiling the material itself would hand
 * it the new program (three.js keeps an unlit material's program when only the lights change), and the next frame on
 * the carrier would have to wait for it. The copy puts the program into the shared cache, where the material finds it
 * once it is drawn in the new state. Materials with their own shader hooks are not copied (the hook may keep
 * references to the uniforms it sees); lit materials switch back to their carrier program by themselves.
 */
export class ShaderWarmup {
  /** Stand-ins for the shadow pass's own depth material, one per variant. Kept, so their programs stay in the cache. */
  private readonly depthMaterials = new Map<string, T.MeshDepthMaterial>();
  private readonly renderer: T.WebGLRenderer;
  private readonly empty = new T.Object3D();
  private jobs: Job[] = [];
  private waiting: Program[] = [];
  /** Copies of settled materials; they hold their programs until the next mission. */
  private readonly twins = new Map<T.Material, T.Material | null>();
  private depthTarget?: T.WebGLRenderTarget;

  constructor(renderer: T.WebGLRenderer) {
    this.renderer = renderer;
  }

  /** True while queued programs remain or the last ones are still compiling. */
  get pending(): boolean {
    return this.jobs.length > 0 || this.waiting.length > 0;
  }

  /** Queues the programs of `roots` (scene children without lights) for `state`. */
  queue(roots: readonly T.Object3D[], state: WarmupState): void {
    const seen = new Set<string>();
    const entries: Entry[] = [];
    for (const root of roots) root.traverse((object) => {
      if (!drawable(object) || !object.material) return;
      const kind = objectKind(object);
      for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
        if (!material || seen.has(material.uuid + kind)) continue;
        seen.add(material.uuid + kind);
        entries.push({ material, make: (twin = material) => proxyOf(object, twin) });
      }
    });
    if (entries.length) this.jobs.push({ state, depth: false, entries });
    if (state.shadows && this.renderer.shadowMap.enabled) this.jobs.push({ state, depth: true, entries: this.depthEntries(roots) });
  }

  /** Drops queued work and the copies of the last mission (a new mission replaces the objects, or the context was lost). */
  clear(): void {
    this.jobs = [];
    this.waiting = [];
    for (const twin of this.twins.values()) twin?.dispose();
    this.twins.clear();
  }

  /**
   * Compiles the next entries once the previous programs are done, up to two new programs or a few milliseconds.
   * Returns whether work remains. The caller has set the light visibility of the queued state and calls
   * `settleLights` afterwards.
   */
  step(scene: T.Scene, camera: T.Camera): boolean {
    this.waiting = this.waiting.filter((program) => !program.isReady());
    if (this.waiting.length) return true;
    const job = this.jobs[0];
    if (!job) return false;
    const { renderer } = this;
    const programs = (renderer.info.programs ?? []) as unknown as Program[];
    const before = programs.length;
    const started = performance.now();
    const target = renderer.getRenderTarget();
    const activeCubeFace = renderer.getActiveCubeFace();
    const activeMipmapLevel = renderer.getActiveMipmapLevel();
    const { environment, fog } = scene;
    try {
      // The shadow pass draws into the shadow map (no tone mapping), without the scene's fog and environment.
      renderer.setRenderTarget(job.depth ? job.state.target ?? (this.depthTarget ??= new T.WebGLRenderTarget(1, 1)) : job.state.target);
      if (job.state.environment !== undefined && !job.depth) scene.environment = job.state.environment;
      if (job.depth) scene.fog = null;
      while (job.entries.length && programs.length - before < PROGRAMS_PER_STEP && performance.now() - started < STEP_MS) {
        const entry = job.entries.shift()!;
        const settled = entry.material && this.settled(entry.material) ? this.twin(entry.material) : undefined;
        if (settled === null) continue;
        renderer.compile(entry.make(settled), camera, scene);
      }
    } finally {
      scene.fog = fog;
      scene.environment = environment;
      renderer.setRenderTarget(target, activeCubeFace, activeMipmapLevel);
    }
    if (!job.entries.length) this.jobs.shift();
    this.waiting = programs.slice(before);
    return this.pending;
  }

  /**
   * Sets the scene's light state back to the lights visible now. three.js renders the shadow map before it sets up the
   * frame's lights, so the next shadow pass would otherwise draw with the light state of the last `step`.
   */
  settleLights(scene: T.Scene, camera: T.Camera): void {
    this.renderer.compile(this.empty, camera, scene);
  }

  private settled(material: T.Material): boolean {
    return !litMaterial(material) && (this.renderer.properties.get(material) as { currentProgram?: unknown }).currentProgram !== undefined;
  }

  /** A copy that compiles to the same programs, or null when copying could change them or the material's hooks. */
  private twin(material: T.Material): T.Material | null {
    let twin = this.twins.get(material);
    if (twin === undefined) {
      // clone() drops hooks and the defines of built-in materials, and serialises userData.
      const plain = material.onBeforeCompile === T.Material.prototype.onBeforeCompile &&
        material.customProgramCacheKey === T.Material.prototype.customProgramCacheKey &&
        (material instanceof T.ShaderMaterial || !(material as T.Material & { defines?: unknown }).defines) &&
        !Object.keys(material.userData).length;
      this.twins.set(material, twin = plain ? material.clone() : null);
    }
    return twin;
  }

  /** One entry per depth program the shadow pass will need, mirroring WebGLShadowMap.getDepthMaterial (PCF shadows). */
  private depthEntries(roots: readonly T.Object3D[]): Entry[] {
    const seen = new Set<string>();
    const entries: Entry[] = [];
    for (const root of roots) root.traverse((object) => {
      // LOD batches switch castShadow on with distance; the ones that may cast also receive shadows all along.
      if (!(object.castShadow || object.receiveShadow) || !drawable(object) || object instanceof T.Sprite || !object.material) return;
      const kind = objectKind(object);
      for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
        if (!material) continue;
        const custom = object.customDepthMaterial as T.Material | undefined;
        const side = material.shadowSide ?? SHADOW_SIDE[material.side];
        const alphaTest = material.alphaToCoverage ? .5 : material.alphaTest;
        const source = material as T.Material & Partial<Pick<T.MeshStandardMaterial, 'map' | 'alphaMap' | 'displacementMap'>>;
        const map = source.map ?? null, alphaMap = source.alphaMap ?? null, displacementMap = source.displacementMap ?? null;
        const variant = [custom?.uuid ?? 'depth', side, channel(map), channel(alphaMap), alphaTest > 0, channel(displacementMap), kind].join('|');
        if (seen.has(variant)) continue;
        seen.add(variant);
        const depth = custom ?? this.depthMaterial(variant);
        // The settings the shadow pass copies from the caster's material, on custom depth materials too.
        const settings = { side, alphaTest, map, alphaMap, displacementMap };
        entries.push({ material: custom, make: (twin = depth) => proxyOf(object, Object.assign(twin, settings)) });
      }
    });
    return entries;
  }

  private depthMaterial(variant: string): T.MeshDepthMaterial {
    let material = this.depthMaterials.get(variant);
    if (!material) this.depthMaterials.set(variant, material = new T.MeshDepthMaterial());
    return material;
  }

  dispose(): void {
    this.clear();
    for (const material of this.depthMaterials.values()) material.dispose();
    this.depthMaterials.clear();
    this.depthTarget?.dispose();
    this.depthTarget = undefined;
  }
}
