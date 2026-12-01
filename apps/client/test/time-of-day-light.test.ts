import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as T from 'three';
import { NET, WORLD_PROFILES, generateWorld, groundHeight } from '@freefall/shared';
import { MissionAtmosphere } from '../../server/src/mission/MissionAtmosphere.ts';
import { AtmosphereController } from '../src/rendering/environment/AtmosphereController.ts';
import { SkyClock, dayMood } from '../src/rendering/environment/DayCycle.ts';
import type { DayMood } from '../src/rendering/environment/DayCycle.ts';
import { createLighting } from '../src/rendering/environment/Lighting.ts';
import { GRAPHICS_QUALITY } from '../src/rendering/GraphicsQuality.ts';

const warmth = (hex: number) => { const c = new T.Color(hex); return c.r - c.b; };
const luminance = (c: T.Color) => .2126 * c.r + .7152 * c.g + .0722 * c.b;

test('the sun rises at 06:00, stands at the profile position at noon and sets at 18:00; the moon rules the night', () => {
  const clock = new SkyClock();
  for (const { id, atmosphere } of WORLD_PROFILES.values()) {
    const noon = new T.Vector3(...atmosphere.sun.offset).normalize();
    assert.ok(clock.set(atmosphere, 12, atmosphere.night).sun.distanceTo(noon) < 1e-9, id + ' noon');
    const rise = clock.set(atmosphere, 6, atmosphere.night).sun.clone();
    const set = clock.set(atmosphere, 18, atmosphere.night).sun.clone();
    assert.ok(Math.abs(rise.y) < 1e-9 && Math.abs(set.y) < 1e-9, id + ' horizon at 6 and 18');
    assert.ok(rise.dot(set) < -.99, id + ' sunrise and sunset opposite');
    assert.ok(clock.set(atmosphere, 0, atmosphere.night).sun.y < -.5, id + ' midnight');
    for (let hour = 20; hour <= 28; hour += .5) {
      assert.ok(clock.set(atmosphere, hour % 24, atmosphere.night).moon.y > .15, `${id} moon up at ${hour % 24}`);
    }
    // Stars turn with the sun: the celestial frame maps the sun of every hour onto the noon sun.
    for (const hour of [3, 8, 15, 21]) {
      clock.set(atmosphere, hour, atmosphere.night);
      assert.ok(clock.sun.clone().applyMatrix3(clock.toCelestial).distanceTo(noon) < 1e-6, `${id} sky turns at ${hour}`);
    }
  }
});

test('the light mood changes without jumps, dawn and dusk stay warm against a cool fill', () => {
  for (const morning of [true, false]) {
    let previous: DayMood | undefined;
    for (let h = -.5; h <= .7; h += .002) {
      const mood = dayMood(h, morning, undefined);
      if (previous) for (const key of ['sun', 'fill', 'exposure', 'sky', 'glow', 'zenith', 'night', 'environment'] as const) {
        assert.ok(Math.abs(mood[key] - previous[key]) < .06, `${key} jumps at ${h.toFixed(3)}`);
      }
      previous = mood;
    }
  }
  const dawn = dayMood(.05, true), dusk = dayMood(.05, false);
  for (const low of [dawn, dusk]) {
    assert.ok(warmth(low.sunColor) > .25 && low.glow > 0 && low.zenith > 0, 'warm, coloured low sun');
    assert.ok(warmth(low.fillSky) < 0, 'cool fill against the warm key');
  }
  assert.ok(warmth(dusk.sunColor) > warmth(dawn.sunColor), 'dusk is the warmer of the two');
  assert.equal(dayMood(.6, true).night, 0);
  assert.equal(dayMood(-.4, false).night, 1);
  assert.equal(dayMood(-.4, false).sun, 0);
});

test('every hour keeps the world readable on every planet, the moon carries the night', () => {
  const scene = new T.Scene();
  const rig = createLighting(scene, false);
  const controller = new AtmosphereController(scene);
  const camera = new T.PerspectiveCamera();
  const fill = scene.children.find((child): child is T.HemisphereLight => child instanceof T.HemisphereLight)!;
  for (const { id, atmosphere } of WORLD_PROFILES.values()) {
    const { identity, world } = generateWorld(id, 63)!;
    camera.position.set(0, groundHeight(world, 0, 0) + 1.2, 0);
    camera.updateMatrixWorld();
    const weather = new MissionAtmosphere(id, identity, 11, 0, 'day');
    for (const hour of ['6:30', '9:00', '12:00', '17:30', '18:30', '19:30', '23:00', '3:00']) {
      const tick = weather.state.clockTick + NET.tickHz;
      assert.ok(weather.debugTime(tick, 'time:' + hour));
      const frame = controller.update(weather.state, world, atmosphere, tick, 1 / 60, camera, GRAPHICS_QUALITY.medium, false, 1, true, false)!;
      rig.update('surface', false, 0, 0, atmosphere, frame);
      const label = `${id} ${hour}`;
      assert.ok(Math.abs(frame.hour - Number(hour.split(':')[0]) - Number(hour.split(':')[1]) / 60) < 1e-6, label + ' clock');
      assert.ok(rig.exposure >= .84 && rig.exposure <= 1.7, label + ' exposure ' + rig.exposure);
      assert.ok(luminance(fill.color) * fill.intensity > .12, label + ' sky fill');
      assert.ok(rig.sun.position.y - rig.sun.target.position.y > 0, label + ' key light above the horizon');
      if (frame.night > .95) {
        assert.ok(frame.keyMoon && rig.sun.intensity > .5, label + ' moonlight');
        assert.ok(frame.stars > 0, label + ' stars');
      }
      if (frame.night === 0 && frame.sky.sun.y > .42) {
        assert.ok(fill.intensity >= atmosphere.fill.intensity * .75, label + ' fill');
        assert.ok(scene.environmentIntensity >= atmosphere.environmentIntensity * .7, label + ' environment');
        assert.ok(rig.sun.intensity >= atmosphere.sun.intensity * .65, label + ' sun');
      }
    }
  }
  controller.clear();
  rig.dispose();
});

test('the shadow light moves in game-minute steps', () => {
  const scene = new T.Scene();
  const rig = createLighting(scene, false);
  const controller = new AtmosphereController(scene);
  const camera = new T.PerspectiveCamera();
  const { identity, world } = generateWorld('green-plains', 63)!;
  const atmosphere = WORLD_PROFILES.get('green-plains')!.atmosphere;
  camera.position.set(0, groundHeight(world, 0, 0) + 1.2, 0);
  camera.updateMatrixWorld();
  const state = new MissionAtmosphere('steps', identity, 11, 0, 'day').state;
  const frame = (tick: number) => controller.update(state, world, atmosphere, tick, 1 / 60, camera, GRAPHICS_QUALITY.medium, false, 1, true, false)!;
  rig.update('surface', false, 0, 0, atmosphere, frame(0));
  assert.equal(rig.update('surface', false, 0, 0, atmosphere, frame(Math.round(NET.tickHz * .5))), false, 'same game minute');
  assert.equal(rig.update('surface', false, 0, 0, atmosphere, frame(NET.tickHz * 2)), true, 'next game minute');
  controller.clear();
  rig.dispose();
});
