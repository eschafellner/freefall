import * as T from 'three';
import { groundHeight, poiToWorld } from '@freefall/shared';
import type { OperatorLook, PickupKind, PickupSnapshot, PointOfInterest, WorldDefinition } from '@freefall/shared';
import { randomSource } from '../environment/noise.ts';
import { CONVICT_LOOKS, LOOK_PRESETS } from '../characters/operator/Catalog.ts';
import type { ModelParts } from '../ModelParts.ts';
import { createKestrel } from '../weapons/Kestrel.ts';
import { corpseGeometry, corpseWardrobe } from './OperatorCorpse.ts';
import type { CorpsePose } from './OperatorCorpse.ts';
import { PropMaterials, Sculpt, dishGeometry, frame, roundedBox, shadeHex } from './PropSculpt.ts';
import type { SculptChannel } from './PropSculpt.ts';
import { pickupTemplate } from './PickupModels.ts';
import { SmokeColumns } from './SmokeColumns.ts';

/**
 * Points of Interest: biomneutrale Bauteile (Wracks, Gefallene, Kisten, Sandsäcke, Monolith) und die aufnehmbaren
 * Gegenstände. Felsen eines PoI rendert das Biom selbst; die metallischen Kollider (`debris`) bekommen hier ihr Modell.
 *
 * Alle Modelle sind prozedural: abgerundete Teile aus `ModelParts`, je Materialkanal zu einem Mesh zusammengeführt
 * (`Sculpt`), mit Gebrauchsspuren im Shader. Gefallene tragen die echten Rüstungen der Operator und Convicts, einmal
 * in Pose gebacken. Brandflecken folgen dem Gelände, Wracks und Feuerstellen rauchen.
 */

// Farben der Bauteile.
const HULL = 0x5f6851, HULL_DARK = 0x3a413a, STEEL = 0x6d736e, GUNMETAL = 0x363b3c, HAZARD = 0xb08332, SCORCH = 0x1e1b19;
const CONCRETE = 0x8a877c, CONCRETE_DARK = 0x6e6b62, SAND = 0x8f7d5a, CANVAS = 0x5c5f48, WOOD = 0x6b5134, RUBBER = 0x202423;
const CHITIN = 0x2b211c, RESIN = 0x5a1a3a, EMBER = 0xff6a1e, LAMP = 0xd9e7c0, OBSIDIAN = 0x15121b, RUNE = 0x8a5cff, BRASS = 0xb08a46;

type Decal = 'burn' | 'stain' | 'ash';
let decalTextures: Record<Decal, T.Texture> | undefined;

/** Ground decal textures: scorch with a ragged rim and cracks, a dark stain, a pale ash ring. */
function decals(): Record<Decal, T.Texture> {
  if (decalTextures) return decalTextures;
  const make = (kind: Decal) => {
    const size = 256, canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const context = canvas.getContext('2d')!;
    const random = randomSource(kind === 'burn' ? 71 : kind === 'stain' ? 113 : 157);
    const image = context.createImageData(size, size);
    const lobes = Array.from({ length: 7 }, () => [random() * 6.28, .05 + random() * .08, 2 + Math.floor(random() * 5)]);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const dx = x / size * 2 - 1, dy = y / size * 2 - 1;
      const angle = Math.atan2(dy, dx);
      let rim = .8;
      for (const [phase, amount, count] of lobes) rim += Math.sin(angle * count + phase) * amount;
      const r = Math.hypot(dx, dy) / rim;
      const grain = random();
      let alpha: number;
      if (kind === 'ash') alpha = Math.max(0, 1 - Math.abs(r - .7) / .3) * .7 * (.7 + .3 * grain);
      else alpha = Math.max(0, Math.min(1, (1 - r) * 3)) * (kind === 'burn' ? .92 : .75) * (.75 + .25 * grain);
      const i = (y * size + x) * 4;
      const tone = kind === 'ash' ? 150 + grain * 40 : kind === 'stain' ? 40 + grain * 20 : 18 + grain * 26;
      image.data.set([tone, tone * (kind === 'stain' ? .55 : .95), tone * (kind === 'stain' ? .5 : .9), alpha * 255], i);
    }
    context.putImageData(image, 0, 0);
    if (kind === 'burn') {
      // Dunkle Risse und ein glühfreier Ruß-Rand.
      context.strokeStyle = 'rgba(5,4,3,.55)';
      for (let k = 0; k < 14; k++) {
        context.lineWidth = 1 + random() * 2.5;
        context.beginPath();
        let px = 128, py = 128;
        context.moveTo(px, py);
        const a = random() * 6.28;
        for (let step = 0; step < 6; step++) {
          px += Math.cos(a + (random() - .5) * 1.2) * 14;
          py += Math.sin(a + (random() - .5) * 1.2) * 14;
          context.lineTo(px, py);
        }
        context.stroke();
      }
    }
    const texture = new T.CanvasTexture(canvas);
    texture.colorSpace = T.SRGBColorSpace;
    texture.name = 'poi-decal-' + kind;
    return texture;
  };
  decalTextures = { burn: make('burn'), stain: make('stain'), ash: make('ash') };
  return decalTextures;
}

interface PoiContext {
  readonly poi: PointOfInterest;
  readonly world: WorldDefinition;
  readonly sculpt: Sculpt;
  readonly root: T.Group;
  readonly random: () => number;
  readonly materials: PropMaterials;
  readonly decalMaterials: Record<Decal, T.Material>;
  readonly corpses: CorpseMaker;
  readonly rifle: T.BufferGeometry;
  readonly smoke: SmokeColumns;
}

/** Ground height in PoI-local coordinates, relative to the PoI's base height. */
function ground(c: PoiContext, lx: number, lz: number): number {
  const at = poiToWorld(c.poi, lx, lz);
  return groundHeight(c.world, at.x, at.z) - c.poi.ground;
}

/** Frame of a sub-assembly standing on the ground at a local position. */
function at(c: PoiContext, lx: number, lz: number, lift = 0, yaw = 0, pitch = 0, roll = 0, scale = 1): T.Matrix4 {
  return frame(lx, ground(c, lx, lz) + lift, lz, yaw, pitch, roll, scale);
}

/** Terrain-following decal (burn mark, stain, ash ring). */
function decal(c: PoiContext, lx: number, lz: number, radius: number, kind: Decal = 'burn', turn = 0): void {
  const cells = Math.max(4, Math.min(20, Math.round(radius * 2.4)));
  const geometry = new T.PlaneGeometry(radius * 2, radius * 2, cells, cells).rotateX(-Math.PI / 2).rotateY(turn);
  const positions = geometry.getAttribute('position');
  for (let i = 0; i < positions.count; i++) {
    const x = positions.getX(i) + lx, z = positions.getZ(i) + lz;
    positions.setXYZ(i, x, ground(c, x, z) + .035, z);
  }
  geometry.computeVertexNormals();
  const mesh = new T.Mesh(geometry, c.decalMaterials[kind]);
  mesh.receiveShadow = true;
  mesh.renderOrder = 1;
  mesh.name = 'PoI decal ' + kind;
  c.root.add(mesh);
}

/** Bakes corpses once per look and pose; a corpse is two geometries (cloth, armour) in model space. */
class CorpseMaker {
  add(c: PoiContext, look: OperatorLook, pose: CorpsePose, placement: T.Matrix4): void {
    const { cloth, plate } = corpseGeometry(corpseWardrobe(), look, pose, c.random());
    if (cloth) c.sculpt.geometry('fabric', cloth, placement);
    if (plate) c.sculpt.geometry('paint', plate, placement);
  }
}

/** Coiled barbed wire between two posts: a stretched helix. */
function concertina(x0: number, y0: number, z: number, x1: number, y1: number, radius: number): T.BufferGeometry {
  const points: T.Vector3[] = [];
  const turns = 9, steps = turns * 10;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps, a = t * turns * Math.PI * 2;
    points.push(new T.Vector3(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t + Math.sin(a) * radius, z + Math.cos(a) * radius));
  }
  return new T.TubeGeometry(new T.CatmullRomCurve3(points), steps * 2, .006, 3, false);
}

/** Sandbag wall: pillow-shaped bags in staggered rows, each settled on the ground below it. */
function sandbags(c: PoiContext, lx: number, lz: number, length: number, rows: number, alongX: boolean, color = SAND): void {
  const base = ground(c, lx, lz);
  const wall = frame(lx, base, lz, alongX ? 0 : Math.PI / 2);
  const bag = roundedBox(.56, .2, .33, .085), tie = roundedBox(.04, .12, .2, .015);
  const bags = Math.max(1, Math.round(length / .6));
  for (let row = 0; row < rows; row++) for (let k = 0; k < bags; k++) {
    const offset = -length / 2 + (k + .5 + (row % 2) * .5) * (length / bags);
    if (offset > length / 2) continue;
    const wx = alongX ? lx + offset : lx, wz = alongX ? lz : lz + offset;
    const lift = Math.max(0, ground(c, wx, wz) - base);
    const tone = shadeHex(color, .82 + c.random() * .3);
    const y = lift + .11 + row * .2;
    const tilt = (c.random() - .5) * .12;
    const at = wall.clone().multiply(frame(offset, y, (c.random() - .5) * .06, (c.random() - .5) * .15, tilt, (c.random() - .5) * .1));
    c.sculpt.shape('fabric', bag, at, tone);
    c.sculpt.shape('fabric', tie, at.clone().multiply(frame(.25, .02, 0)), shadeHex(tone, .7));
  }
}

/** Scattered fragments: bent plates, chunks or concrete bits around a centre. */
function debris(c: PoiContext, channel: SculptChannel, count: number, from: number, spread: number, colors: readonly number[], size = 1): void {
  c.sculpt.part(channel, frame(0, 0, 0), (m) => {
    for (let k = 0; k < count; k++) {
      const angle = c.random() * 6.28, r = from + c.random() * spread;
      const x = Math.cos(angle) * r, z = Math.sin(angle) * r;
      const w = (.15 + c.random() * .55) * size, d = (.12 + c.random() * .45) * size, h = (.03 + c.random() * .1) * size;
      m.box(colors[k % colors.length], x, ground(c, x, z) + h * .3, z, w, h, d, 0,
        (c.random() - .5) * .7, (c.random() - .5) * .7, c.random() * 6.28);
    }
  }, .01);
}

/** Spent cartridge cases around a position. */
function casings(c: PoiContext, lx: number, lz: number, count: number, spread: number, big = false): void {
  c.sculpt.part('metal', frame(0, 0, 0), (m) => {
    m.gloss = .4;
    for (let k = 0; k < count; k++) {
      const x = lx + (c.random() - .5) * spread * 2, z = lz + (c.random() - .5) * spread * 2;
      m.tube(BRASS, x, ground(c, x, z) + (big ? .045 : .008), z, big ? .04 : .006, big ? .04 : .006, big ? .3 : .045, Math.PI / 2, 0, big ? 10 : 6);
    }
  });
}

function rifle(c: PoiContext, lx: number, lz: number, yaw: number): void {
  c.sculpt.geometry('metal', c.rifle.clone(), at(c, lx, lz, .045, yaw, 0, Math.PI / 2 - .12));
}

/** Leaning or standing crate with lid rim and stencil band. */
function crate(m: ModelParts, x: number, y: number, z: number, w: number, h: number, d: number, color: number, yaw = 0): void {
  m.box(color, x, y + h / 2, z, w, h, d, .02, 0, 0, yaw);
  m.box(shadeHex(color, .7), x, y + h + .015, z, w * 1.03, .03, d * 1.03, .01, 0, 0, yaw);
  m.box(HAZARD, x, y + h * .62, z, w * 1.005, h * .12, d * 1.005, .004, 0, 0, yaw);
}

function rockOperator(c: PoiContext): void {
  c.corpses.add(c, LOOK_PRESETS.mittel, 'slumped', at(c, -.1, .85, 0, Math.PI + .15));
  rifle(c, 1.0, 1.7, .8);
  c.sculpt.part('paint', at(c, -1.1, 1.5, 0, .6), (m) => {
    // Abgelegter Rucksack und Helmstück.
    m.box(0x4a5240, 0, .18, 0, .38, .34, .22, .05, -.3);
    m.box(0x3a4134, 0, .22, .13, .3, .2, .06, .03, -.3);
    m.box(RUBBER, .12, .05, -.05, .08, .1, .3, .02);
  });
  c.sculpt.part('paint', at(c, .6, 2.3, .02, 1.2), (m) => {
    for (let k = 0; k < 3; k++) m.box(0x2c302d, k * .06, .015, 0, .03, .03, .19, .006, 0, Math.PI / 2, (k - 1) * .3);
  });
  c.sculpt.part('metal', at(c, -.8, 1.9, .03, .4), (m) => {
    m.tube(0xc23020, 0, 0, 0, .025, .025, .2, 0, Math.PI / 2, 8);
    m.glow = 3;
    m.tube(EMBER, .11, 0, 0, .018, .022, .03, 0, Math.PI / 2, 8);
  });
  c.smoke.add(poiToWorld(c.poi, -.69, 1.9), c.poi.ground + ground(c, -.69, 1.9) + .05, { rate: .5, size: .35, rise: 2.2, color: 0xc85040, life: 5 });
  casings(c, .6, 1.7, 14, .9);
  decal(c, .2, 1.4, 1.1, 'stain');
}

function ruin(c: PoiContext): void {
  const wall = (lx: number, lz: number, length: number, high: number, alongX: boolean, window = false) => {
    const base = ground(c, lx, lz);
    c.sculpt.part('concrete', frame(lx, base, lz, alongX ? 0 : Math.PI / 2), (m) => {
      const segments = Math.round(length / .5);
      for (let k = 0; k < segments; k++) {
        const offset = -length / 2 + (k + .5) * (length / segments);
        const wx = alongX ? lx + offset : lx, wz = alongX ? lz : lz + offset;
        const sink = ground(c, wx, wz) - base;
        // Abgebrochene Oberkante: nach außen hin niedriger, mit Ausreißern.
        const edge = 1 - Math.abs(offset) / (length / 2);
        let h = high * (.35 + .45 * edge + c.random() * .3);
        if (window && Math.abs(offset - length * .12) < .55) {
          m.box(CONCRETE, offset, sink + .45 - .2, 0, length / segments + .01, .9, .42, .02);
          if (h > 1.8) m.box(CONCRETE, offset, sink + 1.75 + (h - 1.8) / 2, 0, length / segments + .01, h - 1.8, .42, .02);
          continue;
        }
        h = Math.max(.4, h);
        m.box(k % 3 ? CONCRETE : shadeHex(CONCRETE, .93), offset, sink + h / 2 - .2, 0, length / segments + .01, h, .42, .02);
        // Putzband und Sockel.
        m.box(CONCRETE_DARK, offset, sink + .1, .22, length / segments + .01, .3, .04, .01);
        if (c.random() < .55) {
          // Bewehrungseisen ragen aus dem Bruch.
          for (let r = 0; r < 2; r++) m.box(0x5a3a28, offset + (r - .5) * .18, sink + h - .2 + .18, (c.random() - .5) * .2, .022, .45 + c.random() * .3, .022,
            0, (c.random() - .5) * .6, (c.random() - .5) * .6);
        }
      }
    });
  };
  wall(-3.2, 0, 6, 2.6, false, true);
  wall(0, -3.2, 6, 2.1, true);
  wall(2.8, 2.6, 2.2, 1.3, false);
  // Bodenplatte in verschobenen Stücken.
  c.sculpt.part('concrete', null, (m) => {
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
      const x = -1.9 + i * 1.9, z = -1.9 + j * 1.9;
      m.box(shadeHex(CONCRETE, .85 + c.random() * .15), x, ground(c, x, z) + .03 + c.random() * .04, z, 1.84, .12, 1.84, .02,
        (c.random() - .5) * .05, (c.random() - .5) * .05, (c.random() - .5) * .06);
    }
  });
  // Eingestürzte Deckenplatte, an der Wand lehnend.
  c.sculpt.part('concrete', at(c, -1.9, -1.2, 0, .35, 0, -.55), (m) => {
    m.box(CONCRETE_DARK, 0, .9, 0, 2.2, .16, 1.8, .03);
    for (let k = 0; k < 4; k++) m.box(0x5a3a28, -.9 + k * .6, .9, .95, .022, .022, .4, 0);
  });
  c.sculpt.part('metal', at(c, .4, -.6, .8, .5, .25, .15), (m) => {
    m.box(0x4f4740, 0, 0, 0, .2, .02, 4.2, .005);
    m.box(0x4f4740, 0, .09, 0, .02, .18, 4.2, .005);
    m.box(0x4f4740, 0, -.09, 0, .2, .02, 4.2, .005);
  });
  // Türrahmen und verbogenes Schild.
  c.sculpt.part('metal', at(c, 1.6, -3.2, 0), (m) => {
    m.box(0x55584f, -.5, 1, 0, .08, 2, .12, .01);
    m.box(0x55584f, .5, .8, 0, .08, 1.6, .12, .01, 0, .2);
    m.box(0x7a7f6c, 0, 1.55, .25, .7, .35, .02, .01, .15, .1);
    m.glow = .15;
    m.box(HAZARD, 0, 1.55, .262, .55, .08, .005, .001, .15, .1);
  });
  for (const [x, z, n] of [[-2.6, -2.4, 9], [2.1, 2.2, 6], [-2.6, 1.8, 7]] as const) {
    c.sculpt.part('concrete', null, (m) => {
      for (let k = 0; k < n; k++) {
        const px = x + (c.random() - .5) * 1.6, pz = z + (c.random() - .5) * 1.6, s = .15 + c.random() * .4;
        m.box(c.random() < .5 ? CONCRETE : CONCRETE_DARK, px, ground(c, px, pz) + s * .3, pz, s * 1.2, s * .8, s, .03,
          c.random(), c.random(), c.random() * 6);
      }
    });
  }
  debris(c, 'concrete', 16, 3.5, 2.5, [CONCRETE, CONCRETE_DARK], .8);
  decal(c, .6, .8, 2.4, 'burn', .7);
  decal(c, -1.2, -1.5, 1.6, 'ash');
}

function albatrossWreck(c: PoiContext): void {
  decal(c, 0, 0, 7.5, 'burn');
  decal(c, 0, -2, 9.5, 'ash', 1.3);
  const hull = at(c, 0, 0, .55, .08, 0, .22);
  c.sculpt.part('paint', hull, (m) => {
    m.gloss = .85;
    // Rumpf: Kabine, Dachplatte, Seitenpanzer mit Fugen.
    m.box(HULL, 0, .95, -.4, 3.6, 1.9, 8.8, .12);
    m.box(shadeHex(HULL, .9), 0, 2.0, -.6, 2.8, .32, 7.6, .08);
    m.box(HULL_DARK, 0, 2.2, -.9, 1.8, .16, 5.2, .05);
    for (const side of [-1, 1]) {
      m.box(shadeHex(HULL, .82), side * 1.86, .95, -.4, .2, 1.4, 8.4, .05);
      for (let k = 0; k < 7; k++) m.box(HULL_DARK, side * 1.97, .95, -3.9 + k * 1.2, .03, 1.36, .05, .005);
      for (let k = 0; k < 6; k++) m.box(HAZARD, side * 1.975, .32, -3.5 + k * .5, .02, .12, .28, .004);
      m.box(HULL_DARK, side * 1.99, 1.45, -.4, .03, .08, 8.2, .005);
    }
    // Bug mit Cockpitrahmen.
    m.box(HULL, 0, .78, 4.6, 3.0, 1.5, 1.6, .2, -.22);
    m.box(HULL_DARK, 0, 1.28, 5.05, 2.4, .1, .9, .03, -.55);
    for (const x of [-1.15, 0, 1.15]) m.box(HULL_DARK, x, 1.3, 5.05, .1, .55, .1, .02, -.55);
    // Rampe hinten, halb offen.
    m.box(HULL_DARK, 0, .45, -5.3, 3.2, .16, 2.2, .04, .9);
    m.box(HAZARD, 0, .6, -5.95, 3.0, .02, .25, .003, .9);
  });
  c.sculpt.part('glass', hull, (m) => {
    m.gloss = .2;
    m.box(0x6d8a8a, -.6, 1.3, 5.05, 1.0, .5, .05, 0, -.55);
    m.box(0x6d8a8a, .7, 1.15, 5.1, .7, .3, .05, 0, -.4, .4);
  });
  c.sculpt.part('metal', hull, (m) => {
    // Aufgerissene Flanke: Spanten, verbogene Platten, Kabel.
    for (let k = 0; k < 5; k++) m.box(GUNMETAL, -1.7, .95, -.6 + k * .55, .12, 1.7, .08, .02, 0, (k - 2) * .05);
    for (let k = 0; k < 3; k++) m.box(GUNMETAL, -1.55, .3 + k * .6, .5, .1, .06, 3, .02);
    m.box(shadeHex(HULL, .6), -2.15, 1.5, .9, .05, .9, 1.4, .01, .2, -.7);
    m.box(shadeHex(HULL, .6), -2.0, .6, -.4, .05, .7, 1.1, .01, -.3, .9);
    for (let k = 0; k < 6; k++) {
      const z = -.3 + k * .3, sag = .4 + c.random() * .5;
      m.segment(k % 2 ? 0x8a2a22 : 0x22262a, [-1.7, 1.75, z], [-2.05, 1.75 - sag, z + .2], .018, .018, 5, false);
      m.segment(k % 2 ? 0x8a2a22 : 0x22262a, [-2.05, 1.75 - sag, z + .2], [-2.1, .3, z + .1 + c.random() * .3], .018, .018, 5, false);
    }
    // Triebwerksgondel rechts noch dran, Düse geschwärzt.
    m.box(GUNMETAL, 2.6, 1.6, 1.6, 1.6, .6, 1.3, .1);
    m.tube(GUNMETAL, 3.3, 1.2, 1.6, .55, .45, 1.3, 0, 0, 18);
    m.tube(SCORCH, 3.3, .5, 1.6, .5, .6, .3, 0, 0, 18);
    m.glow = 1.6;
    m.box(EMBER, -1.75, .25, .9, .4, .08, 1.2, .03);
  });
  c.sculpt.part('stone', hull, (m) => {
    m.gloss = .9;
    m.box(SCORCH, -1.2, 1.2, 1.2, 1.3, 1.5, 3.4, .1, 0, -.3);
    m.box(SCORCH, .4, 2.15, -2.5, 1.8, .2, 2.4, .05);
  });
  // Abgerissener Flügel mit Pylon.
  c.sculpt.part('paint', at(c, 3.9, .8, .4, -.3, 0, -.35), (m) => {
    m.box(HULL, 0, 0, 0, 3.2, .24, 1.8, .06);
    m.box(HULL_DARK, -.3, .13, 0, 2.4, .04, .08, .01);
    m.box(SCORCH, 1.45, .02, 0, .6, .28, 1.72, .04);
    m.box(HAZARD, -1.2, .13, .5, .6, .02, .25, .003);
  });
  // Heckflosse mit Kennung.
  c.sculpt.part('paint', at(c, -.6, -7.2, 0, .4, -.35), (m) => {
    m.box(HULL, 0, 1.3, 0, .38, 2.8, 2.3, .08);
    m.box(HULL_DARK, 0, 2.7, 0, .42, .2, 2.4, .04);
    m.box(HAZARD, .2, 2.1, 0, .02, .5, 1.2, .004);
    m.box(SCORCH, 0, .2, 0, .44, .4, 2.4, .05);
  });
  // Weggeschleuderte Triebwerksdüse.
  c.sculpt.part('metal', at(c, -4.2, 4.4, .45, 1.1, 1.3, .3), (m) => {
    m.tube(GUNMETAL, 0, 0, 0, .55, .45, 1.2, 0, 0, 18);
    m.tube(SCORCH, 0, -.7, 0, .48, .58, .25, 0, 0, 18);
    for (let k = 0; k < 8; k++) m.box(STEEL, Math.cos(k * .785) * .5, .1, Math.sin(k * .785) * .5, .05, 1.0, .05, .01, 0, 0, -k * .785);
  });
  c.sculpt.part('metal', null, (m) => {
    // Glutnester: verkohlte Brocken, deren Kanten noch glühen.
    for (const [x, z] of [[-1.2, 2.8], [1.4, -2.4], [3.2, 2.4], [-2.6, -1.0]]) {
      for (let k = 0; k < 5; k++) {
        const px = x + (c.random() - .5) * .8, pz = z + (c.random() - .5) * .8, s = .08 + c.random() * .14;
        m.glow = k % 2 ? 1.8 : 0;
        m.custom(new T.IcosahedronGeometry(s, 0).rotateX(c.random() * 3).translate(px, ground(c, px, pz) + s * .5, pz), k % 2 ? EMBER : SCORCH);
      }
    }
    m.glow = 0;
  });
  debris(c, 'paint', 22, 2.5, 7.5, [HULL, HULL_DARK, shadeHex(HULL, .7)], 1.2);
  debris(c, 'stone', 10, 1.5, 6, [SCORCH], 1);
  for (const [x, z, rate] of [[-1.5, .6, 1], [3.3, 1.7, .6], [1.4, -2.4, .4]] as const) {
    c.smoke.add(poiToWorld(c.poi, x, z), c.poi.ground + ground(c, x, z) + 1, { rate, size: 1.4, rise: 9, color: 0x3a3836, life: 9 });
  }
}

function convictRemains(c: PoiContext): void {
  const looks = CONVICT_LOOKS;
  c.corpses.add(c, looks[0], 'slumped', at(c, -.9, .45, 0, Math.PI + .3));
  c.corpses.add(c, looks[1 % looks.length], 'curled', at(c, 1.2, .9, 0, -.6));
  c.corpses.add(c, looks[2 % looks.length], 'prone', at(c, .1, 2.8, 0, 1.9));
  rifle(c, .6, 1.6, 2.2);
  c.sculpt.part('paint', at(c, 2.4, 1.6, 0, .4), (m) => crate(m, 0, 0, 0, .55, .42, .4, HULL));
  // Fußfesseln mit Kette.
  c.sculpt.part('metal', at(c, -.2, 1.5, .02, .9), (m) => {
    m.gloss = .5;
    for (const x of [-.2, .2]) m.custom(new T.TorusGeometry(.06, .012, 6, 14).rotateX(Math.PI / 2 - .2).translate(x, .015, 0), STEEL);
    for (let k = 0; k < 6; k++) m.custom(new T.TorusGeometry(.018, .005, 4, 8).rotateY(k % 2 ? Math.PI / 2 : 0).translate(-.15 + k * .06, .01, .02), STEEL);
  });
  casings(c, 0, 1.6, 10, 1.2);
  decal(c, 0, 1.5, 1.6, 'stain', .4);
}

function trench(c: PoiContext): void {
  sandbags(c, -2.6, -1.9, 4, 3, true);
  sandbags(c, 2.6, 1.9, 4, 3, true);
  // Grabenboden: Laufroste auf Kanthölzern, Erdwälle als Brandspur.
  decal(c, 0, 0, 3.2, 'ash', .3);
  c.sculpt.part('wood', null, (m) => {
    for (let k = -3; k <= 3; k++) {
      const x = k * 1.2, y = ground(c, x, 0);
      m.box(0x4f3c25, x, y + .05, -.35, 1.15, .08, .08, .01);
      m.box(0x4f3c25, x, y + .05, .35, 1.15, .08, .08, .01);
      for (let s = 0; s < 4; s++) m.box(shadeHex(WOOD, .8 + c.random() * .3), x - .43 + s * .29, y + .11, 0, .2, .04, .9, .008, 0, 0, (c.random() - .5) * .08);
    }
    // Pfosten der Verschalung hinter den Sandsäcken.
    for (const [x, z] of [[-4.4, -2.2], [-2.6, -2.2], [-.8, -2.2], [.8, 2.2], [2.6, 2.2], [4.4, 2.2]]) m.box(0x4a3822, x, ground(c, x, z) + .55, z, .1, 1.1, .1, .01);
  });
  c.sculpt.part('metal', null, (m) => {
    // Wellblech als Unterstand.
    for (let k = 0; k < 6; k++) m.tube(0x6e6f66, 3.6, ground(c, 3.6, -.3) + .95, -.6 + k * .12, .06, .06, 1.6, 0, Math.PI / 2, 8);
    for (const z of [-.7, .1]) m.box(0x4a3822, 4.3, ground(c, 4.3, z) + .45, z, .08, .9, .08, .01);
    // Stacheldraht vor dem Graben.
    for (let k = 0; k < 4; k++) {
      const x = -3.6 + k * 2.4, z = 3.1, y = ground(c, x, z);
      m.box(0x4a3822, x, y + .5, z, .06, 1, .06, .01, .1);
      if (k < 3) m.custom(concertina(x, y + .36, z, x + 2.4, ground(c, x + 2.4, z) + .36, .34), 0x5d5a52);
    }
  });
  c.corpses.add(c, LOOK_PRESETS.schwer, 'supine', at(c, -.6, -.2, .12, 1.4));
  rifle(c, .9, -.7, 2.6);
  c.sculpt.part('paint', at(c, 3.6, -.3, 0), (m) => {
    crate(m, 0, 0, 0, .55, .35, .38, HULL);
    crate(m, .05, .36, 0, .5, .25, .35, HULL_DARK, .3);
  });
  c.sculpt.part('paint', at(c, -3.4, .4, .3), (m) => {
    // Helm auf einem Pfahl.
    m.box(0x4a3822, 0, .3, 0, .05, 1.2, .05, .01);
    m.dome(0x4a5240, 0, .95, 0, .3, .26, .34, .55);
  });
  casings(c, -1.5, -1.2, 20, 1.4);
}

function dropPod(c: PoiContext): void {
  decal(c, 0, 0, 4.8, 'burn', .5);
  // Aufgeworfener Kraterrand.
  c.sculpt.part('stone', null, (m) => {
    for (let k = 0; k < 18; k++) {
      const a = k / 18 * 6.28 + c.random() * .3, r = 2.2 + c.random() * .9, x = Math.cos(a) * r, z = Math.sin(a) * r, s = .25 + c.random() * .4;
      m.custom(new T.IcosahedronGeometry(1, 0).scale(s * .9, s * .45, s * .7).rotateY(a).rotateZ(c.random() * .5)
        .translate(x, ground(c, x, z) + s * .12, z), shadeHex(0x4a423a, .8 + c.random() * .4));
    }
  });
  const pod = at(c, 0, 0, 1.0, .6, .35);
  const profile = [[0, -1.5], [.55, -1.5], [.95, -1.25], [1.1, -.9], [1.08, .6], [.95, 1.1], [.7, 1.45], [.3, 1.62], [0, 1.65]]
    .map(([x, y]) => new T.Vector2(x, y));
  c.sculpt.part('paint', pod, (m) => {
    m.gloss = .85;
    m.custom(new T.LatheGeometry(profile, 24), HULL);
    for (let k = 0; k < 4; k++) {
      const a = k / 4 * Math.PI * 2 + Math.PI / 4;
      // Stabilisierungsflossen.
      m.box(HULL_DARK, Math.cos(a) * 1.15, -.7, Math.sin(a) * 1.15, .1, 1.3, .5, .03, 0, 0, -a);
    }
    for (const y of [-.6, .1, .8]) m.tube(HULL_DARK, 0, y, 0, 1.11, 1.11, .07, 0, 0, 24);
    m.box(HAZARD, 0, -.95, 1.08, .9, .14, .05, .01);
    m.box(0x1b1f1f, 0, .2, 1.06, .85, 1.3, .08, .04);
  });
  c.sculpt.part('stone', pod, (m) => {
    m.gloss = .8;
    m.tube(SCORCH, 0, -1.55, 0, .58, .3, .2, 0, 0, 20);
    m.tube(0x2a2420, 0, -1.25, 0, .97, .58, .35, 0, 0, 24);
  });
  c.sculpt.part('metal', pod, (m) => {
    // Sitz im offenen Einstieg, Antenne, Lampen.
    m.box(GUNMETAL, 0, .1, .7, .5, .08, .4, .02);
    m.box(GUNMETAL, 0, .45, .55, .5, .7, .08, .02);
    for (const x of [-.2, .2]) m.box(0x8a2a22, x, .45, .6, .05, .65, .02, .005);
    m.tube(STEEL, .5, 1.9, 0, .015, .02, .7, 0, .2, 6);
    m.glow = 2;
    m.box(LAMP, .55, .9, .9, .14, .08, .05, .01);
    m.box(0xff5030, -.55, .9, .9, .14, .08, .05, .01);
  });
  c.sculpt.part('paint', at(c, 1.9, .9, .06, -.6, 0, .05), (m) => {
    m.box(HULL, 0, 0, 0, .9, .08, 1.4, .03);
    m.box(0x1b1f1f, 0, .05, 0, .7, .02, 1.1, .01);
    m.box(HAZARD, 0, .05, .6, .6, .01, .1, .002);
  });
  debris(c, 'stone', 12, 1.8, 2.6, [SCORCH, 0x3b342e], .8);
  c.smoke.add(poiToWorld(c.poi, -.2, .3), c.poi.ground + ground(c, 0, 0) + .3, { rate: .7, size: .9, rise: 6, color: 0x46423e, life: 8 });
}

function fieldCamp(c: PoiContext): void {
  for (const [i, [x, z]] of [[-2.7, 0], [2.7, .9]].entries()) {
    const base = at(c, x, z, 0, Math.PI / 2 + (i ? .05 : -.04));
    c.sculpt.part('fabric', base, (m) => {
      // Satteldachzelt: zwei Planen, Giebel, Bodenwanne.
      for (const side of [-1, 1]) m.box(i ? CANVAS : shadeHex(CANVAS, .9), side * .72, .82, 0, .04, 2.0, 3.3, .02, 0, side * .72);
      for (const end of [-1, 1]) {
        if (i && end > 0) continue;
        m.custom(new T.CylinderGeometry(1.45, 1.45, .03, 3, 1).rotateX(Math.PI / 2).rotateZ(Math.PI / 2).scale(1, .99, 1).translate(0, .73, end * 1.64), shadeHex(CANVAS, .8));
      }
      m.box(0x2c2f26, 0, .02, 0, 2.3, .04, 3.4, .01);
      // Eingang offen: zurückgerollte Plane.
      if (i) m.capsule(shadeHex(CANVAS, .85), 0, 1.4, 1.65, .12, 1.2, 0, Math.PI / 2);
    });
    c.sculpt.part('metal', base, (m) => {
      m.tube(STEEL, 0, 1.56, 0, .025, .025, 3.6, Math.PI / 2, 0, 6);
      for (const end of [-1.7, 1.7]) m.tube(STEEL, 0, .78, end, .025, .025, 1.56, 0, 0, 6);
      for (const [px, pz] of [[-1.6, -1.9], [1.6, -1.9], [-1.6, 1.9], [1.6, 1.9]]) {
        m.segment(0x9c9478, [0, 1.5, Math.sign(pz) * 1.6], [px, .03, pz], .006, .006, 4, false);
        m.box(STEEL, px, .08, pz, .03, .18, .03, .005);
      }
    });
  }
  // Feuerstelle mit Steinring, Scheiten, Topf am Dreibein.
  const fire = at(c, .2, 1.8, 0);
  c.sculpt.part('stone', fire, (m) => {
    for (let k = 0; k < 9; k++) {
      const a = k / 9 * 6.28;
      m.oval(shadeHex(0x5c5650, .8 + c.random() * .4), Math.cos(a) * .55, .08, Math.sin(a) * .55, .26, .18, .22);
    }
  });
  c.sculpt.part('wood', fire, (m) => {
    for (let k = 0; k < 4; k++) m.tube(0x2a2018, Math.cos(k * 1.6) * .15, .1, Math.sin(k * 1.6) * .15, .045, .05, .7, 0, Math.PI / 2 - .2, 7);
    m.glow = 2.4;
    m.oval(EMBER, 0, .06, 0, .5, .1, .45);
  });
  c.sculpt.part('metal', fire, (m) => {
    for (let k = 0; k < 3; k++) {
      const a = k / 3 * 6.28;
      m.segment(GUNMETAL, [Math.cos(a) * .55, 0, Math.sin(a) * .55], [0, 1.1, 0], .015, .015, 5, false);
    }
    m.segment(GUNMETAL, [0, 1.1, 0], [0, .65, 0], .006, .006, 4, false);
    m.tube(0x2a2d2c, 0, .55, 0, .16, .13, .2, 0, 0, 14);
  });
  c.smoke.add(poiToWorld(c.poi, .2, 1.8), c.poi.ground + ground(c, .2, 1.8) + .2, { rate: .6, size: .5, rise: 4, color: 0x8a8680, life: 7 });
  // Klapptisch mit Funkgerät, Stühle, Kanister, Laterne, Antennenmast.
  c.sculpt.part('metal', at(c, 1.0, -1.4, 0, .3), (m) => {
    m.box(0x5a5e55, 0, .74, 0, 1.0, .04, .6, .01);
    for (const [x, z] of [[-.45, -.25], [.45, -.25], [-.45, .25], [.45, .25]]) m.box(STEEL, x, .37, z, .03, .74, .03, .005);
    m.box(0x2e3430, -.15, .88, 0, .4, .24, .3, .02);
    m.box(0x1c2120, -.15, .9, .152, .3, .14, .01, .004);
    m.glow = 1.6;
    m.box(0x5fd88a, -.25, .95, .158, .06, .02, .004, .001);
    m.box(EMBER, -.05, .95, .158, .03, .02, .004, .001);
    m.glow = 0;
    m.tube(STEEL, -.3, 1.2, -.1, .006, .006, .6, 0, .15, 5);
    // Laterne.
    m.tube(GUNMETAL, .3, .79, 0, .06, .07, .03, 0, 0, 10);
    m.tube(GUNMETAL, .3, .97, 0, .045, .06, .03, 0, 0, 10);
    m.glow = 2.5;
    m.tube(0xffd9a0, .3, .88, 0, .045, .045, .15, 0, 0, 10);
  });
  c.sculpt.part('fabric', at(c, 1.0, -2.1, 0, -.2), (m) => {
    m.box(0x3d4436, 0, .45, 0, .45, .04, .42, .01);
    m.box(0x3d4436, 0, .7, -.2, .45, .45, .04, .01, -.15);
  });
  c.sculpt.part('paint', at(c, 0, -2.8, 0), (m) => {
    crate(m, 0, 0, 0, .7, .55, .5, HULL);
    crate(m, .7, 0, .35, .45, .35, .4, HAZARD, .5);
    crate(m, -.05, .565, 0, .5, .3, .4, HULL_DARK, -.2);
    // Kanister.
    for (const [x, z] of [[-.75, -.2], [-.75, .15]]) {
      m.box(0x6a4a2a, x, .25, z, .18, .48, .32, .03);
      m.box(GUNMETAL, x, .52, z - .08, .04, .06, .04, .01);
    }
  });
  c.sculpt.part('metal', at(c, -.8, -3.6, 0), (m) => {
    m.tube(STEEL, 0, 1.6, 0, .035, .055, 3.2, 0, 0, 8);
    for (let k = 0; k < 3; k++) m.segment(0x9c9478, [0, 2.6, 0], [Math.cos(k * 2.1) * 1.4, -.0, Math.sin(k * 2.1) * 1.4], .004, .004, 3, false);
    m.box(GUNMETAL, 0, 3.25, 0, .4, .04, .04, .01);
    m.glow = 2;
    m.box(0xff4030, 0, 3.3, 0, .06, .06, .06, .01);
  });
  c.sculpt.part('fabric', at(c, -2.6, 2.4, .04, .4), (m) => m.capsule(0x4b4f3e, 0, 0, 0, .12, 1.6, 0, Math.PI / 2));
  decal(c, .2, 1.8, 1.3, 'ash');
}

function burntNest(c: PoiContext): void {
  decal(c, 0, 0, 6.5, 'burn');
  decal(c, .5, -.4, 7.5, 'ash', 2);
  // Verkohlte Hügel aus Chitinplatten, eingestürzte Röhren, aufgeplatzte Brutsäcke.
  for (let k = 0; k < 7; k++) {
    const angle = k / 7 * 6.28, r = k ? 1.6 + c.random() * .6 : 0;
    const x = Math.cos(angle) * r, z = Math.sin(angle) * r, s = 1 + c.random() * 1.1;
    c.sculpt.part('organic', at(c, x, z, 0, c.random() * 6.28), (m) => {
      m.gloss = .9;
      m.oval(k % 3 ? CHITIN : SCORCH, 0, 0, 0, s * 2, s * (.9 + c.random() * .5), s * (1.6 + c.random() * .6), 0, 0, 1);
      for (let p = 0; p < 6; p++) {
        const a = p / 6 * 6.28 + c.random();
        m.box(shadeHex(CHITIN, .6 + c.random() * .5), Math.cos(a) * s * .7, s * .25, Math.sin(a) * s * .6, s * .7, .05, s * .45, .02,
          (c.random() - .5) * .8, Math.cos(a) * .6, -a);
      }
    });
  }
  c.sculpt.part('organic', null, (m) => {
    m.gloss = .7;
    for (let k = 0; k < 4; k++) {
      const a = k * 1.7 + .4, x = Math.cos(a) * 2.9, z = Math.sin(a) * 2.9, y = ground(c, x, z);
      // Röhre, schräg eingesunken und oben abgebrochen.
      m.segment(SCORCH, [x, y - .2, z], [x + Math.cos(a) * .8, y + 1.6 + c.random(), z + Math.sin(a) * .8], .32, .2, 9, false);
      // Aufgeplatzte Brutsäcke: halbe Schalen.
      const ex = Math.cos(a + .8) * 3.6, ez = Math.sin(a + .8) * 3.6;
      m.dome(0x3a2a24, ex, ground(c, ex, ez) - .05, ez, .7, .6, .6, .55, c.random() * .6, c.random() * .6, 12);
    }
    // Tote Schwarmkörper: Panzer und gekrümmte Beine.
    for (let k = 0; k < 5; k++) {
      const a = c.random() * 6.28, x = Math.cos(a) * 4.4, z = Math.sin(a) * 4.4, y = ground(c, x, z);
      m.oval(CHITIN, x, y + .15, z, .7, .3, 1.1, 0, .1, .6);
      for (let l = 0; l < 3; l++) for (const side of [-1, 1]) {
        const lz = z - .3 + l * .3;
        m.segment(0x241b17, [x + side * .3, y + .15, lz], [x + side * .75, y + .35, lz + .1], .04, .03, 5, false);
        m.segment(0x241b17, [x + side * .75, y + .35, lz + .1], [x + side * .9, y + .02, lz + .2], .03, .015, 5, false);
      }
    }
    // Harzadern mit letzter Glut.
    m.glow = .45;
    for (let k = 0; k < 10; k++) {
      const a = c.random() * 6.28, r0 = 1.5 + c.random(), r1 = r0 + 1.2 + c.random() * 1.5;
      const x0 = Math.cos(a) * r0, z0 = Math.sin(a) * r0, x1 = Math.cos(a + .2) * r1, z1 = Math.sin(a + .2) * r1;
      m.segment(RESIN, [x0, ground(c, x0, z0) + .04, z0], [x1, ground(c, x1, z1) + .04, z1], .05, .025, 5, false);
    }
    m.glow = 1.8;
    for (let k = 0; k < 6; k++) {
      const a = c.random() * 6.28, r = 1 + c.random() * 2.5, x = Math.cos(a) * r, z = Math.sin(a) * r;
      m.oval(EMBER, x, ground(c, x, z) + .05, z, .25, .08, .2);
    }
  });
  c.smoke.add(poiToWorld(c.poi, .3, -.2), c.poi.ground + ground(c, 0, 0) + 1.2, { rate: .5, size: 1.1, rise: 7, color: 0x2e2a28, life: 9 });
}

function surveyRig(c: PoiContext): void {
  c.sculpt.part('paint', at(c, 0, 0, 0), (m) => {
    // Bohrturm: drei Gitterbeine mit Streben, Kopf mit Antrieb, Gestänge.
    for (let k = 0; k < 3; k++) {
      const a = k / 3 * 6.28;
      const foot: [number, number, number] = [Math.cos(a) * 1.05, 0, Math.sin(a) * 1.05];
      const top: [number, number, number] = [Math.cos(a) * .25, 4.8, Math.sin(a) * .25];
      m.segment(HAZARD, foot, top, .07, .05, 8, false);
      m.box(GUNMETAL, foot[0], .08, foot[2], .4, .16, .4, .03);
      const b = (k + 1) / 3 * 6.28;
      for (const h of [.25, .5, .75]) {
        const ya = h * 4.8, ra = 1.05 - .8 * h;
        m.segment(shadeHex(HAZARD, .8), [Math.cos(a) * ra, ya, Math.sin(a) * ra], [Math.cos(b) * ra, ya, Math.sin(b) * ra], .025, .025, 5, false);
      }
    }
    m.box(HAZARD, 0, 4.95, 0, .8, .45, .8, .05);
    m.box(GUNMETAL, 0, 4.55, 0, .55, .35, .55, .04);
    m.box(HULL_DARK, .5, 4.95, 0, .35, .3, .5, .03);
  });
  c.sculpt.part('metal', at(c, 0, 0, 0), (m) => {
    m.gloss = .5;
    m.tube(STEEL, 0, 2.4, 0, .08, .08, 4.8, 0, 0, 10);
    for (const y of [.8, 1.8, 2.8, 3.8]) m.tube(GUNMETAL, 0, y, 0, .12, .12, .14, 0, 0, 10);
    m.tube(GUNMETAL, 0, .25, 0, .4, .5, .5, 0, 0, 16);
    m.glow = 2.2;
    m.box(LAMP, 0, 5.22, 0, .16, .1, .16, .02);
    m.glow = 0;
    // Kabeltrommel.
    m.tube(GUNMETAL, -1.6, .45, .9, .45, .45, .06, Math.PI / 2, 0, 18);
    m.tube(GUNMETAL, -1.6, .45, 1.3, .45, .45, .06, Math.PI / 2, 0, 18);
    m.tube(0x1d2120, -1.6, .45, 1.1, .3, .3, .38, Math.PI / 2, 0, 16);
    m.segment(0x1d2120, [-1.6, .75, 1.1], [0, .4, .2], .03, .03, 5, false);
  });
  // Tank auf Sätteln mit Leitern und Ventilen.
  c.sculpt.part('paint', at(c, 2.6, 0, 0), (m) => {
    m.gloss = .8;
    m.capsule(0x6f7566, 0, .8, 0, .62, 2.6, Math.PI / 2);
    for (const z of [-.8, .8]) m.box(GUNMETAL, 0, .3, z, 1.1, .35, .2, .03);
    m.box(HAZARD, 0, .8, 0, 1.27, .14, .14, .02);
    m.box(0xe9e4d4, .63, .95, .5, .02, .25, .7, .005);
  });
  c.sculpt.part('metal', at(c, 2.6, 0, 0), (m) => {
    m.tube(STEEL, 0, 1.5, .6, .08, .08, .25, 0, 0, 10);
    m.custom(new T.TorusGeometry(.12, .02, 6, 14).rotateX(Math.PI / 2).translate(0, 1.65, .6), 0xa23a2a);
    m.segment(STEEL, [0, 1.3, -.9], [-1.2, .4, -.9], .05, .05, 8, false);
    m.segment(STEEL, [-1.2, .4, -.9], [-2.2, .4, -.3], .05, .05, 8, false);
  });
  // Bohrkernkisten.
  c.sculpt.part('wood', at(c, -.6, -1.9, 0, .1), (m) => {
    for (let k = 0; k < 3; k++) {
      m.box(WOOD, 0, .06 + k * .13, 0, 1.2, .12, .5, .01, 0, 0, k * .05);
      for (let r = 0; r < 4; r++) m.tube(shadeHex(0x8a7a66, .7 + c.random() * .5), 0, .13 + k * .13, -.18 + r * .12, .045, .045, 1.1, 0, Math.PI / 2, 8);
    }
  });
  debris(c, 'metal', 8, 1.5, 3.5, [STEEL, GUNMETAL], .6);
  decal(c, 0, 0, 2.2, 'stain');
}

function gunEmplacement(c: PoiContext): void {
  sandbags(c, 0, -2.5, 4, 4, true);
  sandbags(c, -2.5, 0, 3.2, 4, false);
  sandbags(c, 2.5, 0, 3.2, 4, false);
  decal(c, 0, 0, 2.6, 'burn', .8);
  const mount = at(c, 0, 0, 0, .5);
  c.sculpt.part('paint', mount, (m) => {
    m.gloss = .8;
    // Lafette mit Drehkranz, verbogenem Schutzschild, Munitionszuführung.
    m.tube(HULL_DARK, 0, .15, 0, .75, .85, .3, 0, 0, 20);
    m.box(HULL, 0, .55, 0, 1.1, .5, 1.2, .08);
    m.box(HULL, 0, 1.05, .55, 1.5, .9, .1, .04, .25, .12);
    m.box(SCORCH, .4, 1.2, .6, .6, .5, .12, .03, .3, .3);
    m.box(HULL_DARK, -.7, .75, -.1, .35, .5, .6, .04);
    m.box(HAZARD, -.88, .75, -.1, .02, .1, .5, .003);
  });
  c.sculpt.part('metal', mount, (m) => {
    m.gloss = .5;
    m.box(GUNMETAL, 0, .95, -.1, .5, .45, .9, .05);
    m.tube(GUNMETAL, -.12, 1.1, 1.4, .07, .09, 2.4, Math.PI / 2 - .3, 0, 12);
    // Zweites Rohr geknickt.
    m.tube(GUNMETAL, .14, 1.05, .8, .07, .09, 1.1, Math.PI / 2 - .2, 0, 12);
    m.tube(GUNMETAL, .3, .9, 1.65, .065, .07, .9, Math.PI / 2 + .5, -.5, 12);
    m.tube(SCORCH, -.12, 1.45, 2.55, .1, .1, .3, Math.PI / 2 - .3, 0, 12);
    for (let k = 0; k < 7; k++) m.box(BRASS, -.75, .5 - k * .07, .25 + k * .05, .14, .04, .05, .01, .3);
  });
  c.sculpt.part('paint', at(c, -1.4, -1.6, 0, .3), (m) => { crate(m, 0, 0, 0, .7, .35, .45, HULL); crate(m, .1, .36, .02, .65, .3, .42, HULL_DARK, .1); });
  casings(c, 0, -.6, 9, 1.4, true);
  debris(c, 'paint', 10, 1.2, 3, [HULL, SCORCH], .7);
  c.smoke.add(poiToWorld(c.poi, .1, .2), c.poi.ground + ground(c, 0, 0) + 1.2, { rate: .35, size: .7, rise: 5, color: 0x3a3836, life: 7 });
}

function relayDebris(c: PoiContext): void {
  // Umgestürzter Gittermast mit Diagonalen, Fundament mit abgerissenem Stumpf, Schaltschrank, Schüssel.
  c.sculpt.part('concrete', at(c, 0, -4.6, 0), (m) => {
    m.box(CONCRETE, 0, .2, 0, 1.6, .5, 1.6, .05);
    for (const [x, z] of [[-.55, -.55], [.55, -.55], [-.55, .55], [.55, .55]]) m.box(0x5a3a28, x, .6, z, .1, .5 + c.random() * .4, .1, .01, c.random() * .3);
  });
  const mast = at(c, 0, 0, .38, 0, 0, Math.PI / 2 - .1);
  c.sculpt.part('metal', mast, (m) => {
    for (const [x, y] of [[-.3, -.3], [.3, -.3], [-.3, .3], [.3, .3]]) m.box(STEEL, x, y, 0, .07, .07, 8, .01);
    for (let z = -3.8; z <= 3.8; z += 1.1) {
      for (const y of [-.3, .3]) m.box(STEEL, 0, y, z, .62, .05, .05, .005);
      for (const x of [-.3, .3]) m.box(STEEL, x, 0, z, .05, .62, .05, .005);
      if (z < 3.5) for (const y of [-.3, .3]) m.box(shadeHex(STEEL, .85), 0, y, z + .55, .05, .05, 1.28, .005, 0, 0, Math.atan2(.6, 1.1) * (y > 0 ? 1 : -1));
    }
    m.box(0x8a2a22, .35, .35, 0, .04, .04, 7.4, .005);
    // Abgebrochene Antennenelemente an der Spitze.
    for (let k = 0; k < 4; k++) m.tube(STEEL, (k - 1.5) * .25, .5, 3.9, .015, .015, 1.2, .4 * (k - 1.5), 0, 6);
  });
  c.sculpt.part('paint', at(c, 1.6, 2.2, 0, .3), (m) => {
    m.box(HULL, 0, .8, 0, 1.1, 1.6, .7, .05);
    m.box(HULL_DARK, 0, 1.62, 0, 1.15, .06, .75, .02);
    // Tür aufgerissen, Platinen sichtbar.
    m.box(HULL, -.7, .8, .55, .04, 1.4, .9, .02, 0, 0, -.9);
    m.box(0x1a2a22, 0, .85, .32, .95, 1.3, .04, .01);
    m.glow = 1.4;
    for (let k = 0; k < 5; k++) m.box(k % 2 ? 0x5fd88a : EMBER, -.3 + k * .15, 1.3, .35, .03, .02, .01, .002);
    m.glow = 0;
    for (let k = 0; k < 3; k++) m.box(0x2d4a3a, 0, .55 + k * .3, .34, .8, .22, .02, .005);
  });
  // Abgestürzte Schüssel, auf der Kante liegend; Rückseite mit Halterung, das Speisehorn abgeknickt.
  c.sculpt.part('metal', at(c, -2, 2.4, .9, .4, 0, 1.25), (m) => {
    m.gloss = .7;
    m.custom(dishGeometry(1.4, .27), 0x929386);
    m.tube(GUNMETAL, 0, -.12, 0, .12, .16, .25, 0, 0, 10);
    m.box(GUNMETAL, 0, -.3, 0, .3, .12, .3, .02);
    m.segment(GUNMETAL, [0, .05, 0], [.3, .7, .1], .02, .02, 5, false);
  });
  c.sculpt.part('metal', null, (m) => {
    for (let k = 0; k < 4; k++) {
      const x0 = 1.6, z0 = 2.2, x1 = -1 + k * .5, z1 = -1 + k * .3;
      m.segment(k % 2 ? 0x1d2120 : 0x8a2a22, [x0, ground(c, x0, z0) + .05, z0], [x1, ground(c, x1, z1) + .05, z1], .025, .025, 5, false);
    }
  });
  debris(c, 'metal', 10, 1.5, 3.5, [STEEL, GUNMETAL], .6);
  decal(c, 1.4, 2, 1.4, 'burn');
}

function monolith(c: PoiContext): void {
  decal(c, 0, 0, 5, 'burn');
  // Gestufter Monolith aus Obsidian mit leuchtenden Fugen, darüber ein schwebender Deckstein.
  const segments = [[0, 1.8, 1.05, .95], [1.9, 1.6, .92, .8], [3.6, 1.5, .78, .66], [5.2, 1.3, .64, .52]] as const;
  c.sculpt.part('stone', at(c, 0, 0, -.3, .3, .04, -.03), (m) => {
    m.gloss = .3;
    for (const [y, h, bottom, top] of segments) m.tube(OBSIDIAN, 0, y + h / 2, 0, top, bottom, h, 0, 0, 5);
    for (let k = 0; k < 5; k++) {
      const a = k / 5 * Math.PI * 2 + Math.PI / 5;
      for (const [y, h, bottom] of segments) {
        // Eingravierte Rillen in jeder Fläche.
        m.box(0x0b090f, Math.cos(a) * bottom * .78, y + h * .5, Math.sin(a) * bottom * .78, .1, h * .7, .04, .01, 0, 0, -a + Math.PI / 2);
      }
    }
  });
  c.sculpt.part('metal', at(c, 0, 0, -.3, .3, .04, -.03), (m) => {
    m.gloss = .2;
    m.glow = 1.3;
    for (const [y] of segments.slice(1)) m.tube(RUNE, 0, y - .02, 0, .9, .9, .06, 0, 0, 5);
    for (let k = 0; k < 5; k++) {
      const a = k / 5 * Math.PI * 2 + Math.PI / 5;
      for (const [s, [y, h, bottom]] of segments.entries()) {
        if ((k + s) % 2) continue;
        m.box(RUNE, Math.cos(a) * bottom * .8, y + h * (.3 + c.random() * .4), Math.sin(a) * bottom * .8, .05, h * (.3 + c.random() * .3), .05, .01, 0, 0, -a + Math.PI / 2);
      }
    }
  });
  c.sculpt.part('stone', at(c, 0, 0, 7.4, 1.1), (m) => {
    m.gloss = .3;
    m.custom(new T.OctahedronGeometry(.7, 0).scale(1, 1.4, 1), OBSIDIAN);
    m.glow = 3;
    m.custom(new T.OctahedronGeometry(.25, 0).scale(1, 1.6, 1).translate(0, 0, 0), RUNE);
  });
  // Schwebende Bruchstücke und Bodensplitter.
  c.sculpt.part('stone', null, (m) => {
    m.gloss = .3;
    for (let k = 0; k < 7; k++) {
      const a = k / 7 * 6.28, r = 1.8 + c.random() * .6, y = 2.5 + c.random() * 4;
      m.custom(new T.OctahedronGeometry(.18 + c.random() * .2, 0).scale(1, 1.8, 1).rotateZ(c.random()).translate(Math.cos(a) * r, y, Math.sin(a) * r), OBSIDIAN);
    }
    for (let k = 0; k < 11; k++) {
      const a = k / 11 * 6.28, r = 2.6 + c.random() * 2.6, x = Math.cos(a) * r, z = Math.sin(a) * r;
      m.glow = k % 3 ? 0 : 1.1;
      m.custom(new T.OctahedronGeometry(.25 + c.random() * .35, 0).scale(1, 2 + c.random() * 2, 1)
        .rotateX((c.random() - .5) * .8).rotateZ((c.random() - .5) * .8).translate(x, ground(c, x, z) + .3, z), k % 3 ? OBSIDIAN : RUNE);
    }
    m.glow = 1.6;
    m.custom(new T.TorusGeometry(2.1, .03, 4, 48).rotateX(Math.PI / 2).translate(0, ground(c, 0, 0) + .08, 0), RUNE);
  });
}

const BUILD: Readonly<Record<PointOfInterest['kind'], (c: PoiContext) => void>> = {
  'rock-operator': rockOperator, ruin, 'albatross-wreck': albatrossWreck, 'convict-remains': convictRemains, trench,
  'drop-pod': dropPod, 'field-camp': fieldCamp, 'burnt-nest': burntNest, 'survey-rig': surveyRig, 'gun-emplacement': gunEmplacement,
  'relay-debris': relayDebris, monolith,
};

/** Cell size of the clutter grid (metres). */
const CELL = .2;

/**
 * Height of the PoI's own geometry above the ground per cell (structures, debris, sandbags), so pickups that the server
 * placed beside the colliders do not end up inside decorative parts. Triangles with a real footprint are sampled at the
 * cell centres they cover; steep triangles (walls, posts) mark their whole footprint with their top.
 */
class ClutterGrid {
  readonly size: number;
  readonly heights: Float32Array;
  private readonly poi: PointOfInterest;
  private readonly world: WorldDefinition;
  constructor(poi: PointOfInterest, root: T.Object3D, world: WorldDefinition) {
    this.poi = poi;
    this.world = world;
    const reach = poi.radius + 3;
    this.size = Math.ceil(reach * 2 / CELL);
    this.heights = new Float32Array(this.size * this.size);
    root.updateWorldMatrix(true, true);
    const a = new T.Vector3(), b = new T.Vector3(), c = new T.Vector3();
    root.traverse((object) => {
      if (!(object instanceof T.Mesh) || object.name.startsWith('PoI decal')) return;
      const positions = object.geometry.getAttribute('position');
      const index = object.geometry.index;
      const count = index ? index.count : positions.count;
      for (let i = 0; i < count; i += 3) {
        const ia = index ? index.getX(i) : i, ib = index ? index.getX(i + 1) : i + 1, ic = index ? index.getX(i + 2) : i + 2;
        a.fromBufferAttribute(positions, ia).applyMatrix4(object.matrixWorld);
        b.fromBufferAttribute(positions, ib).applyMatrix4(object.matrixWorld);
        c.fromBufferAttribute(positions, ic).applyMatrix4(object.matrixWorld);
        this.triangle(a, b, c);
      }
    });
  }

  private cell(x: number, z: number): number {
    const half = this.size * CELL / 2;
    const i = Math.floor((x - this.poi.x + half) / CELL), j = Math.floor((z - this.poi.z + half) / CELL);
    return i < 0 || j < 0 || i >= this.size || j >= this.size ? -1 : j * this.size + i;
  }

  private mark(x: number, z: number, y: number): void {
    const k = this.cell(x, z);
    if (k < 0) return;
    const rise = y - groundHeight(this.world, x, z);
    if (rise > this.heights[k]) this.heights[k] = rise;
  }

  private triangle(a: T.Vector3, b: T.Vector3, c: T.Vector3): void {
    const minX = Math.min(a.x, b.x, c.x), maxX = Math.max(a.x, b.x, c.x), minZ = Math.min(a.z, b.z, c.z), maxZ = Math.max(a.z, b.z, c.z);
    const area = ((b.x - a.x) * (c.z - a.z) - (c.x - a.x) * (b.z - a.z)) / 2;
    const top = Math.max(a.y, b.y, c.y);
    const footprint = (maxX - minX) * (maxZ - minZ);
    if (Math.abs(area) < footprint * .15 || footprint < CELL * CELL) {
      // Steep or tiny: the whole footprint counts with the top of the triangle.
      for (let x = minX; x <= maxX + CELL; x += CELL) for (let z = minZ; z <= maxZ + CELL; z += CELL) this.mark(Math.min(x, maxX), Math.min(z, maxZ), top);
      return;
    }
    for (let x = Math.floor(minX / CELL) * CELL + CELL / 2; x <= maxX; x += CELL) {
      for (let z = Math.floor(minZ / CELL) * CELL + CELL / 2; z <= maxZ; z += CELL) {
        const w1 = ((b.x - x) * (c.z - z) - (c.x - x) * (b.z - z)) / 2 / area;
        const w2 = ((c.x - x) * (a.z - z) - (a.x - x) * (c.z - z)) / 2 / area;
        const w3 = 1 - w1 - w2;
        if (w1 < -.05 || w2 < -.05 || w3 < -.05) continue;
        this.mark(x, z, a.y * w1 + b.y * w2 + c.y * w3);
      }
    }
    for (const p of [a, b, c]) this.mark(p.x, p.z, p.y);
  }

  /** Clutter height above the ground under a pickup's footprint (about 0,5 m across). */
  rise(x: number, z: number): number {
    let high = 0;
    for (let dx = -.2; dx <= .2001; dx += CELL) for (let dz = -.2; dz <= .2001; dz += CELL) {
      const k = this.cell(x + dx, z + dz);
      if (k >= 0) high = Math.max(high, this.heights[k]);
    }
    return high;
  }
}

/** Clutter flatter than this is stepped over: the pickup rests on it (floor slabs, planks, flat debris). */
const REST_ON = .45;
/** At most this far (metres) a pickup is shown beside its server position; pickup range is 1,8 m. */
const NUDGE = 1.3;

export class PointsOfInterestView {
  readonly root = new T.Group();
  private readonly sites: { poi: PointOfInterest; root: T.Group; grid?: ClutterGrid }[] = [];
  private readonly world: WorldDefinition;
  private readonly materials = new PropMaterials();
  private readonly smoke = new SmokeColumns();
  private readonly templates = new Map<PickupKind, T.Group>();
  private readonly items = new Map<string, T.Group>();
  private readonly pickupRoot = new T.Group();
  private readonly decalMaterials: Record<Decal, T.MeshStandardMaterial>;
  private last?: readonly PickupSnapshot[];

  constructor(world: WorldDefinition) {
    this.world = world;
    this.root.name = 'Points of Interest';
    const textures = decals();
    const decal = (map: T.Texture, color: number) => new T.MeshStandardMaterial({ map, color, roughness: 1, metalness: 0, transparent: true,
      depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    this.decalMaterials = { burn: decal(textures.burn, 0xffffff), stain: decal(textures.stain, 0xffffff), ash: decal(textures.ash, 0xbdb8ae) };
    const corpses = new CorpseMaker();
    const kestrel = createKestrel();
    for (const poi of world.pointsOfInterest ?? []) {
      const root = new T.Group();
      root.position.set(poi.x, poi.ground, poi.z);
      root.rotation.y = -poi.turn * Math.PI / 2;
      root.name = 'PoI ' + poi.kind;
      const sculpt = new Sculpt(this.materials);
      const context: PoiContext = { poi, world, sculpt, root, materials: this.materials, decalMaterials: this.decalMaterials, corpses,
        rifle: kestrel.body, smoke: this.smoke, random: randomSource(Math.round(poi.x * 31 + poi.z * 17) >>> 0) };
      BUILD[poi.kind](context);
      root.add(sculpt.build('PoI ' + poi.kind));
      this.root.add(root);
      this.sites.push({ poi, root });
    }
    for (const geometry of [kestrel.body, kestrel.optic, kestrel.magazine, kestrel.pistol.body, kestrel.pistol.optic, kestrel.pistol.magazine]) geometry.dispose();
    kestrel.pistol.slide?.dispose();
    kestrel.finish.dispose();
    this.root.add(this.smoke.points);
    // Vorlagen hängen unsichtbar im Baum, damit die Entsorgung der Mission sie mit erfasst.
    const library = new T.Group();
    library.visible = false;
    for (const kind of ['tissue', 'rock', 'artifact', 'mark', 'ammo', 'stims', 'grenades'] as const) {
      const template = pickupTemplate(kind, this.materials);
      this.templates.set(kind, template);
      library.add(template);
    }
    this.root.add(library, this.pickupRoot);
  }

  /**
   * Places a pickup so the PoI's decorative parts do not hide it: on top of low clutter, or up to `NUDGE` metres beside
   * a taller part (still inside the server's pickup range). Dropped samples away from any PoI stay where they are.
   */
  private settle(item: T.Object3D, x: number, z: number): void {
    const site = this.sites.find(({ poi }) => (poi.x - x) ** 2 + (poi.z - z) ** 2 < (poi.radius + 2.5) ** 2);
    let px = x, pz = z, rise = 0;
    if (site) {
      const grid = site.grid ??= new ClutterGrid(site.poi, site.root, this.world);
      rise = grid.rise(x, z);
      if (rise > REST_ON) {
        let best = Infinity;
        for (let r = .3; r <= NUDGE + 1e-6 && best > REST_ON; r += .2) {
          for (let k = 0; k < 12; k++) {
            const a = k / 12 * Math.PI * 2 + r;
            const cx = x + Math.cos(a) * r, cz = z + Math.sin(a) * r;
            const h = grid.rise(cx, cz);
            if (h < best) { best = h; px = cx; pz = cz; }
          }
        }
        rise = best <= REST_ON ? best : grid.rise(x, z);
        if (best > REST_ON) { px = x; pz = z; }
      }
    }
    item.position.set(px, groundHeight(this.world, px, pz) + Math.max(0, rise), pz);
  }

  /** Gleicht die Gegenstände mit dem Snapshot ab und animiert Artefakte, Markenstrahlen und Rauch. */
  update(pickups: readonly PickupSnapshot[] | undefined, now: number, reducedMotion = false): void {
    this.pickupRoot.visible = !!pickups;
    this.smoke.update(now);
    if (pickups && pickups !== this.last) {
      this.last = pickups;
      const seen = new Set<string>();
      for (const pickup of pickups) {
        seen.add(pickup.id);
        if (this.items.has(pickup.id)) continue;
        const item = this.templates.get(pickup.kind)!.clone();
        this.settle(item, pickup.x, pickup.z);
        item.rotation.y = (pickup.x * 13.7 + pickup.z * 7.1) % 6.28;
        item.userData.kind = pickup.kind;
        this.pickupRoot.add(item);
        this.items.set(pickup.id, item);
      }
      for (const [id, item] of this.items) if (!seen.has(id)) { item.removeFromParent(); this.items.delete(id); }
    }
    if (reducedMotion) return;
    const t = now / 1000;
    for (const item of this.items.values()) {
      const kind = item.userData.kind as PickupKind;
      if (kind === 'artifact') {
        const shard = item.getObjectByName('float');
        if (shard) { shard.position.y = .62 + Math.sin(t * 1.6 + item.position.x) * .07; shard.rotation.y = t * .9; }
      } else if (kind === 'mark') {
        const beam = item.getObjectByName('beam') as T.Mesh | undefined;
        if (beam) (beam.material as T.MeshBasicMaterial).opacity = .2 + Math.sin(t * 2.4) * .08;
      }
    }
  }
}
