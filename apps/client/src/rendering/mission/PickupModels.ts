import * as T from 'three';
import type { PickupKind } from '@freefall/shared';
import { Sculpt, frame } from './PropSculpt.ts';
import type { PropMaterials } from './PropSculpt.ts';

/**
 * Pickups at the points of interest: samples, artefacts, the mission mark and the supply boxes. Each model is about
 * 0.3–0.6 m, built from rounded parts in the shared prop channels, with a soft light pool on the ground so finds stand
 * out from close by. Named children animate: `float` (artefact crystal), `beam` (mark), `pulse` (sample glow).
 */
export const PICKUP_GLOW: Readonly<Record<PickupKind, number>> = {
  tissue: 0xe0384f, rock: 0x9fd0ff, artifact: 0xb48cff, mark: 0xffe08a, ammo: 0xd9e7c0, stims: 0xd9e7c0, grenades: 0xd9e7c0,
};

const OLIVE = 0x4d5638, OLIVE_DARK = 0x353c29, STEEL = 0x7b817c, GUNMETAL = 0x34393a, RUBBER = 0x1f2322, HAZARD = 0xc08a2e;

let pool: T.Texture | undefined;
/** Radial light pool shared by every pickup (canvas gradient, additive). */
function poolTexture(): T.Texture {
  if (pool) return pool;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const context = canvas.getContext('2d')!;
  const gradient = context.createRadialGradient(64, 64, 0, 64, 64, 64);
  gradient.addColorStop(0, 'rgba(255,255,255,1)');
  gradient.addColorStop(.35, 'rgba(255,255,255,.45)');
  gradient.addColorStop(1, 'rgba(255,255,255,0)');
  context.fillStyle = gradient;
  context.fillRect(0, 0, 128, 128);
  pool = new T.CanvasTexture(canvas);
  pool.name = 'pickup-pool';
  return pool;
}

function star(outer: number, inner: number, depth: number): T.BufferGeometry {
  const shape = new T.Shape();
  for (let i = 0; i < 10; i++) {
    const r = i % 2 ? inner : outer, a = Math.PI / 2 + i * Math.PI / 5;
    if (i) shape.lineTo(Math.cos(a) * r, Math.sin(a) * r); else shape.moveTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  shape.closePath();
  return new T.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelSize: depth * .4, bevelThickness: depth * .4, bevelSegments: 1 })
    .translate(0, 0, -depth / 2);
}

/** Six-sided bipyramid with a slight twist: a cut alien crystal. */
function crystal(radius: number, top: number, bottom: number, twist = .35): T.BufferGeometry {
  const upper = new T.ConeGeometry(radius, top, 6, 3).translate(0, top / 2, 0);
  const lower = new T.ConeGeometry(radius, bottom, 6, 2).rotateX(Math.PI).translate(0, -bottom / 2, 0);
  const geometry = new T.BufferGeometry();
  const parts = [upper.toNonIndexed(), lower.toNonIndexed()];
  const positions = parts.flatMap((part) => [...(part.getAttribute('position').array as Float32Array)]);
  geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  const p = geometry.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i), a = y * twist;
    const x = p.getX(i), z = p.getZ(i);
    p.setXYZ(i, x * Math.cos(a) - z * Math.sin(a), y, x * Math.sin(a) + z * Math.cos(a));
  }
  geometry.computeVertexNormals();
  return geometry;
}

function tissue(materials: PropMaterials): T.Group {
  const s = new Sculpt(materials);
  // Sealed bio canister: armoured base, glass tube in a cage, fluid with a lump of swarm tissue, screw cap with handle.
  s.part('metal', null, (m) => {
    m.gloss = .7;
    m.tube(GUNMETAL, 0, .035, 0, .118, .13, .07, 0, 0, 20);
    m.tube(HAZARD, 0, .074, 0, .121, .121, .012, 0, 0, 20);
    m.tube(GUNMETAL, 0, .4, 0, .112, .106, .06, 0, 0, 20);
    m.tube(STEEL, 0, .438, 0, .07, .08, .02, 0, 0, 16);
    for (let k = 0; k < 4; k++) {
      const a = k / 4 * Math.PI * 2 + Math.PI / 4;
      m.box(STEEL, Math.cos(a) * .107, .24, Math.sin(a) * .107, .018, .31, .018, .004, 0, 0, -a);
    }
    for (let k = 0; k < 12; k++) {
      const a = k / 12 * Math.PI * 2;
      m.box(RUBBER, Math.cos(a) * .126, .036, Math.sin(a) * .126, .012, .05, .02, .003, 0, 0, -a);
    }
    m.custom(new T.TorusGeometry(.052, .009, 6, 16, Math.PI).translate(0, .45, 0), STEEL);
    m.gloss = .5;
    m.glow = 2.2;
    m.box(0x4dff8a, .085, .41, .06, .018, .012, .01, .002, 0, 0, -.6);
    m.glow = 0;
    m.box(0xe9e4d4, 0, .095, .122, .1, .03, .006, .002);
  });
  s.part('glass', null, (m) => {
    m.gloss = .3;
    m.tube(0xd8f0ff, 0, .24, 0, .092, .092, .3, 0, 0, 24);
    m.glow = .35;
    m.tube(0xff6a74, 0, .215, 0, .084, .084, .23, 0, 0, 20);
  });
  s.part('organic', null, (m) => {
    m.gloss = .45;
    m.glow = .55;
    m.oval(0x9a1f35, 0, .22, 0, .1, .13, .09, .3, .2, 1);
    m.oval(0x6e1a3a, .025, .27, .015, .07, .08, .06, 0, .5, 1);
    m.oval(0xc23a4a, -.02, .18, -.01, .06, .06, .07, .2, 0, .8);
    m.glow = 1.1;
    for (let k = 0; k < 5; k++) m.segment(0xff5a6a, [Math.sin(k) * .03, .16 + k * .02, Math.cos(k * 2) * .03],
      [Math.sin(k + 2) * .045, .2 + k * .025, Math.cos(k * 2 + 1) * .04], .006, .003, 5, false);
  });
  const group = s.build('pickup/tissue');
  group.rotation.z = .22;
  group.position.y = .02;
  const root = new T.Group();
  root.add(group);
  return root;
}

function rock(materials: PropMaterials): T.Group {
  const s = new Sculpt(materials);
  // Drill core case: a rugged tray with three clear core tubes, layered stone inside, lid hinged open.
  s.part('paint', null, (m) => {
    m.gloss = .85;
    m.box(OLIVE_DARK, 0, .04, 0, .5, .08, .26, .02);
    m.box(OLIVE, 0, .085, 0, .46, .012, .22, .004);
    for (const x of [-.18, 0, .18]) m.box(RUBBER, x, .09, 0, .025, .02, .21, .004);
    m.box(OLIVE_DARK, 0, .19, -.15, .5, .25, .025, .015, -.5);
    m.box(HAZARD, -.17, .2, -.142, .12, .035, .006, .002, -.5);
    m.box(0xe9e4d4, .12, .21, -.137, .16, .05, .004, .002, -.5);
    for (const x of [-.23, .23]) m.box(RUBBER, x, .03, .13, .05, .06, .02, .008);
  });
  s.part('metal', null, (m) => {
    m.gloss = .6;
    for (const x of [-.24, .24]) m.box(STEEL, x, .09, .135, .03, .03, .012, .004);
    m.tube(STEEL, 0, .095, -.135, .012, .012, .46, 0, Math.PI / 2, 8);
    for (const z of [-.065, 0, .065]) for (const x of [-.205, .205]) m.tube(GUNMETAL, x, .13, z, .036, .036, .03, 0, Math.PI / 2, 14);
    m.glow = 1.6;
    m.box(0x9fd0ff, .2, .088, .125, .05, .01, .006, .002);
  });
  s.part('stone', null, (m) => {
    const strata = [[0x6a5240, 0x4a4038, 0x8c6a48, 0x3c3530], [0x5d5348, 0x9a7650, 0x423a32, 0x7a5a3c], [0x7c6a58, 0x463c34, 0x5c4a38, 0xa07a50]];
    for (const [row, z] of [-.065, 0, .065].entries()) {
      let x = -.19;
      for (const [k, color] of strata[row].entries()) {
        const length = .07 + ((row * 3 + k) % 3) * .03;
        m.tube(color, x + length / 2, .13, z, .028, .028, length - .004, 0, Math.PI / 2, 12);
        x += length;
        if (x > .17) break;
      }
    }
  });
  s.part('glass', null, (m) => {
    for (const z of [-.065, 0, .065]) m.tube(0x9fb4bc, 0, .13, z, .033, .033, .38, 0, Math.PI / 2, 16);
  });
  const root = new T.Group();
  root.add(s.build('pickup/rock'));
  return root;
}

function artifact(materials: PropMaterials): T.Group {
  const base = new Sculpt(materials);
  // Broken pedestal of black stone with glowing grooves, a ring of light, the crystal floating above.
  base.part('stone', null, (m) => {
    m.gloss = .35;
    m.tube(0x1b1722, 0, .045, 0, .2, .26, .09, 0, 0, 8);
    m.tube(0x241f2c, 0, .11, 0, .15, .19, .05, 0, 0, 8);
    m.box(0x1b1722, .2, .04, .12, .14, .07, .1, .02, .2, .3, .5);
    m.box(0x241f2c, -.24, .03, -.05, .1, .05, .12, .015, -.1, .2, 1.2);
    m.glow = 1.3;
    for (let k = 0; k < 8; k++) {
      const a = k / 8 * Math.PI * 2 + Math.PI / 8;
      m.box(0x8a5cff, Math.cos(a) * .215, .05, Math.sin(a) * .215, .006, .05, .04, 0, 0, 0, -a);
    }
    m.custom(new T.TorusGeometry(.12, .006, 4, 32).rotateX(Math.PI / 2).translate(0, .138, 0), 0xb48cff);
  });
  const float = new Sculpt(materials);
  float.part('metal', null, (m) => {
    m.gloss = .25;
    m.glow = 1.4;
    m.custom(crystal(.11, .3, .18), 0x9c72ff);
    m.glow = 3;
    m.custom(crystal(.045, .2, .12, -.5), 0xe6d8ff);
  });
  float.part('metal', null, (m) => {
    m.gloss = .3;
    m.glow = 1.8;
    for (let k = 0; k < 3; k++) {
      const a = k / 3 * Math.PI * 2;
      m.custom(crystal(.03, .08, .05).rotateZ(.5).rotateY(a).translate(Math.cos(a) * .2, .02 + k * .04, Math.sin(a) * .2), 0xb48cff);
    }
  });
  const root = new T.Group();
  root.add(base.build('pickup/artifact'));
  const crystalGroup = float.build('pickup/artifact-crystal', false);
  crystalGroup.name = 'float';
  crystalGroup.position.y = .62;
  root.add(crystalGroup);
  return root;
}

function mark(materials: PropMaterials): T.Group {
  const s = new Sculpt(materials);
  // Open medal case: dark shell, blue lining, the mark standing in it with a striped ribbon.
  s.part('paint', null, (m) => {
    m.gloss = .5;
    m.box(0x1c2124, 0, .035, 0, .24, .07, .17, .012);
    m.box(0x243a63, 0, .068, 0, .21, .012, .14, .003);
    m.box(0x1c2124, 0, .12, -.1, .24, .14, .03, .012, -.35);
    m.box(0x243a63, 0, .12, -.083, .21, .11, .006, .002, -.35);
    m.box(0xc9a24a, 0, .025, .087, .04, .014, .006, .002);
  });
  s.part('fabric', frame(0, .1, -.01, 0, -.35), (m) => {
    m.box(0x2f5fa8, 0, .1, 0, .07, .1, .006, .001);
    m.box(0xf0ece0, 0, .1, .001, .02, .1, .006, .001);
    m.box(0xb8323a, -.026, .1, .001, .01, .1, .006, .001);
    m.box(0xb8323a, .026, .1, .001, .01, .1, .006, .001);
  });
  s.part('metal', frame(0, .1, 0, 0, -.35), (m) => {
    m.gloss = .35;
    m.tube(0xd8b458, 0, .03, .006, .06, .06, .014, Math.PI / 2, 0, 28);
    m.tube(0xa88a3c, 0, .03, .012, .05, .05, .004, Math.PI / 2, 0, 28);
    m.glow = .25;
    m.custom(star(.038, .016, .008).translate(0, .03, .016), 0xfff0b8);
    m.glow = 0;
    m.box(0xd8b458, 0, .098, .004, .03, .014, .01, .003);
  });
  const root = new T.Group();
  root.add(s.build('pickup/mark'));
  const beam = new T.Mesh(new T.CylinderGeometry(.025, .06, 3.2, 12, 1, true),
    new T.MeshBasicMaterial({ color: 0xffe08a, transparent: true, opacity: .2, depthWrite: false, toneMapped: false, blending: T.AdditiveBlending }));
  beam.position.y = 1.75;
  beam.name = 'beam';
  root.add(beam);
  return root;
}

function ammo(materials: PropMaterials): T.Group {
  const s = new Sculpt(materials);
  // Ammo can with folded handle, latch and stencils; two rifle magazines leaning against it.
  s.part('paint', null, (m) => {
    m.gloss = .85;
    m.box(OLIVE, 0, .11, 0, .4, .2, .2, .012);
    m.box(OLIVE_DARK, 0, .222, 0, .42, .035, .22, .01);
    for (const x of [-.19, .19]) m.box(OLIVE_DARK, x, .11, 0, .022, .2, .21, .006);
    for (const x of [-.12, -.04, .04, .12]) m.box(shade(OLIVE, .9), x, .11, .102, .055, .16, .006, .003);
    m.box(HAZARD, 0, .16, .104, .3, .028, .004, .001);
    m.glow = .3;
    m.box(0xe0c45a, -.1, .085, .106, .1, .022, .003, .001);
    m.box(0xe0c45a, .06, .085, .106, .05, .022, .003, .001);
  });
  s.part('metal', null, (m) => {
    m.gloss = .55;
    m.box(STEEL, 0, .25, -.02, .16, .016, .03, .006);
    for (const x of [-.07, .07]) m.box(STEEL, x, .245, -.02, .016, .02, .024, .004);
    m.box(GUNMETAL, .19, .2, 0, .02, .06, .08, .006);
  });
  // Magazines lean against the front of the can (curved box mags, the top round showing).
  for (const [x, yaw, lean] of [[-.08, .15, -.32], [.08, -.2, -.42]] as const) {
    s.part('paint', frame(x, 0, .185, yaw, lean), (m) => {
      m.gloss = .7;
      m.box(0x2c302d, 0, .1, 0, .075, .2, .028, .006, .08);
      m.box(0x1f2321, 0, .012, .004, .085, .022, .034, .005);
      m.box(0xb89a5a, 0, .203, -.004, .012, .012, .02, .003, Math.PI / 2);
    });
  }
  const root = new T.Group();
  root.add(s.build('pickup/ammo'));
  return root;
}

function shade(hex: number, factor: number): number { return new T.Color(hex).multiplyScalar(factor).getHex(); }

function stims(materials: PropMaterials): T.Group {
  const s = new Sculpt(materials);
  // Hard medical case: light shell, raised red cross, rubber corners, latches; two injectors beside it.
  s.part('paint', null, (m) => {
    m.gloss = .6;
    m.box(0xd8d6cf, 0, .085, 0, .36, .15, .25, .02);
    m.box(0xbdbab0, 0, .085, 0, .365, .012, .255, .004);
    for (const [x, z] of [[-.17, -.115], [.17, -.115], [-.17, .115], [.17, .115]]) m.box(RUBBER, x, .085, z, .04, .16, .04, .01);
    m.glow = .5;
    m.box(0xc8282e, 0, .163, 0, .15, .01, .045, .003);
    m.box(0xc8282e, 0, .163, 0, .045, .01, .15, .003);
    m.glow = 0;
    m.box(0x3a3d3b, 0, .13, .128, .09, .02, .012, .004);
  });
  s.part('metal', null, (m) => {
    for (const x of [-.1, .1]) m.box(STEEL, x, .1, .128, .035, .04, .012, .004);
  });
  for (const [i, [x, z, yaw]] of [[.3, .02, .4], [.34, .16, -.3]].entries()) {
    s.part('paint', frame(x, .018, z, yaw, 0, Math.PI / 2), (m) => {
      m.gloss = .5;
      m.box(0xc2c1a7, 0, 0, 0, .034, .12, .034, .008);
      m.box(i ? 0x2e8b57 : 0x67362c, 0, .045, 0, .037, .014, .037, .004);
      m.tube(0x232726, 0, .07, 0, .009, .012, .025, 0, 0, 8);
    });
  }
  const root = new T.Group();
  root.add(s.build('pickup/stims'));
  return root;
}

function grenades(materials: PropMaterials): T.Group {
  const s = new Sculpt(materials);
  // Grenade crate: wooden box with rope handles and a slid-back lid; four grenades in the foam tray.
  s.part('wood', null, (m) => {
    m.gloss = .95;
    for (const y of [.035, .105, .175]) {
      m.box(0x6b5636, 0, y, .145, .46, .065, .02, .004);
      m.box(0x67512f, 0, y, -.145, .46, .065, .02, .004);
      m.box(0x6f5838, .22, y, 0, .02, .065, .27, .004);
      m.box(0x6a5332, -.22, y, 0, .02, .065, .27, .004);
    }
    for (const x of [-.2, .2]) for (const z of [-.13, .13]) m.box(0x5a4629, x, .11, z, .04, .2, .04, .004);
    m.box(0x6b5636, .17, .225, 0, .4, .02, .3, .004, 0, 0, .05);
  });
  s.part('paint', null, (m) => {
    m.box(0x2a2e28, 0, .14, 0, .42, .02, .25, .004);
    m.box(0xa8581e, .17, .236, 0, .3, .003, .05, .001, 0, 0, .05);
  });
  s.part('fabric', null, (m) => {
    for (const x of [-.235, .235]) m.custom(new T.TorusGeometry(.035, .007, 5, 10, Math.PI).rotateY(Math.PI / 2).translate(x, .13, 0), 0x9c8a62);
  });
  s.part('metal', null, (m) => {
    m.gloss = .7;
    for (const [x, z] of [[-.165, -.065], [-.165, .065], [-.085, -.065], [-.085, .065]]) {
      m.oval(0x3f4a34, x, .19, z, .075, .09, .075);
      m.box(0x6b7568, x + .012, .23, z, .014, .05, .02, .004);
      m.tube(STEEL, x - .012, .238, z, .008, .008, .012, 0, 0, 8);
      m.custom(new T.TorusGeometry(.012, .002, 4, 8).translate(x - .025, .245, z), 0xb0b4ad);
    }
  });
  const root = new T.Group();
  root.add(s.build('pickup/grenades'));
  return root;
}

const BUILDERS: Readonly<Record<PickupKind, (materials: PropMaterials) => T.Group>> = { tissue, rock, artifact, mark, ammo, stims, grenades };

/** A template for one pickup kind; clones share geometry and materials. */
export function pickupTemplate(kind: PickupKind, materials: PropMaterials): T.Group {
  const root = BUILDERS[kind](materials);
  root.name = 'Pickup ' + kind;
  const sample = kind === 'tissue' || kind === 'rock' || kind === 'artifact';
  const halo = new T.Mesh(new T.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new T.MeshBasicMaterial({
    color: PICKUP_GLOW[kind], map: poolTexture(), transparent: true, opacity: sample ? .5 : .3, depthWrite: false, toneMapped: false,
    blending: T.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -2 }));
  halo.scale.setScalar(sample ? 1.3 : .95);
  halo.position.y = .02;
  halo.name = 'halo';
  root.add(halo);
  return root;
}
