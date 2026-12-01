// Browser-Spieltest MULE und Verstärkung: STRG, Muster 1-4-7-8-9, der Pfeil markiert den Abwurf, der Container fällt,
// zerquetscht Schaben, klappt auf, E füllt auf. Dann fällt der Operator und springt als Verstärkung ab (Bremsjetpack).
// PLAYWRIGHT_MODULE=… node --conditions=development scripts/playtest-drops.mjs [outputDir] [planet]
// ANGLE=gl nutzt die echte GPU (Effekte in Echtzeit), Standard ist SwiftShader.
// Vorher: npm run build -w @freefall/shared
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { matchMaker } from '@colyseus/core';
import { build, preview } from 'vite';
import { BODENBRUCH_ROOM, LEGACY_PLANET_ALIASES, PROCEDURAL_CONTRACT_ID, SCHABE_TYPE, groundHeight } from '@freefall/shared';
import { clearMoves } from '../apps/server/src/simulation/Player.ts';
import { startServer } from '../apps/server/src/server.ts';
import { AccountService } from '../apps/server/src/accounts/AccountService.ts';
import { AccountStore } from '../apps/server/src/accounts/AccountStore.ts';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const output = process.argv[2] ?? await mkdtemp(join(tmpdir(), 'freefall-drops-'));
const planetId = process.argv[3] ?? 'green-plains';
const outDir = await mkdtemp(join(tmpdir(), 'freefall-drops-dist-'));
console.log('Aufnahmen', output);
const server = await startServer(0, '127.0.0.1', false, { accounts: new AccountService(new AccountStore(':memory:')) });
const url = 'http://127.0.0.1:' + server.transport.server.address().port;
let web, browser, page;
const errors = [];

async function until(predicate, label, ms = 15000) {
  const deadline = performance.now() + ms;
  while (!(await predicate())) {
    if (performance.now() > deadline) throw new Error('Zeitlimit: ' + label);
    await delay(15);
  }
}

/** Mittelpunkt eines Punkts im Feld (wie `padPoint`, 264 px). */
const padPoint = (point) => ({ x: (((point - 1) % 3) + .5) * 88, y: (Math.floor((point - 1) / 3) + .5) * 88 });

try {
  process.env.VITE_FREEFALL_SERVER = url;
  const config = { root: fileURLToPath(new URL('../apps/client', import.meta.url)), build: { outDir }, logLevel: 'error' };
  await build(config);
  web = await preview({ ...config, preview: { host: '127.0.0.1', port: 0, strictPort: true } });
  const angle = process.env.ANGLE ?? 'swiftshader';
  browser = await chromium.launch({ chromiumSandbox: false,
    args: ['--use-gl=angle', '--use-angle=' + angle, '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  await context.addInitScript((quality) => localStorage.setItem('freefall.graphicsQuality', quality), angle === 'gl' ? 'high' : 'medium');
  page = await context.newPage();
  // Das Titelvideo bringt den GPU-Prozess im Headless-Betrieb zum Absturz (siehe perf-mission-start.mjs).
  if (angle === 'gl') await page.route('**/*.mp4', (route) => route.abort());
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (entry) => { if (entry.type() === 'error') errors.push(entry.text()); });
  await page.goto('http://127.0.0.1:' + web.httpServer.address().port);
  await page.getByLabel('Operatorname').fill('Zielmarker');
  await page.getByLabel('Passwort').fill('geheimes-passwort-1');
  await page.getByRole('button', { name: 'Anmelden' }).click();
  await page.getByRole('button', { name: 'Operator anlegen' }).click();
  await page.getByRole('button', { name: 'Weiter zur Einsatzleitstelle' }).click();
  await page.getByRole('button', { name: 'Raum erstellen', exact: true }).click();
  let found;
  await until(async () => (found = (await matchMaker.query({ name: BODENBRUCH_ROOM }))[0]), 'Raum');
  const mission = matchMaker.getLocalRoomById(found.roomId).arena;
  await until(() => mission.players[0], 'Operator');
  const operator = mission.players[0];
  const feedback = [];
  const drain = mission.drainFeedback.bind(mission);
  mission.drainFeedback = () => { const list = drain(); feedback.push(...list.map(({ code }) => code)); return list; };
  const clear = () => { while (mission.horde.count) mission.horde.despawn(mission.horde.active[mission.horde.count - 1]); };
  const shot = async (name) => {
    await page.screenshot({ path: join(output, name + '.png') });
    console.log('shot', name, mission.tick, JSON.stringify(mission.tacticalState(operator) ?? {}), 'darts', mission.dartStates()?.length ?? 0,
      'feedback', feedback.join(','));
  };
  /** Synthetische Mausbewegung über der erfassten Zeichenfläche (Pointer Lock liefert nur movementX/Y). */
  const move = async (dx, dy, steps = 8) => {
    for (let i = 0; i < steps; i++) {
      await page.evaluate(([x, y]) => document.querySelector('canvas').dispatchEvent(new MouseEvent('mousemove', { movementX: x, movementY: y, bubbles: true })),
        [dx / steps, dy / steps]);
      await delay(16);
    }
  };
  let cursor = padPoint(5);
  const goTo = async (point) => {
    const target = padPoint(point);
    await move(target.x - cursor.x, target.y - cursor.y);
    cursor = target;
  };
  /** Synthetische Maustaste (echte Klicks liefern unter Pointer Lock in Playwright einen Sprung der Mausposition). */
  const button = (type) => page.evaluate((kind) => window.dispatchEvent(new MouseEvent(kind, { button: 0, bubbles: true })), type);
  const draw = async (pattern) => {
    await goTo(pattern[0]);
    await button('mousedown');
    for (const point of pattern.slice(1)) await goTo(point);
    await button('mouseup');
  };

  mission.addPlayer('mate');
  Object.assign(operator, { x: 0, z: 3 });
  if (!mission.select(operator.id, { planetId: LEGACY_PLANET_ALIASES.get(planetId) ?? planetId, missionId: PROCEDURAL_CONTRACT_ID,
    difficultyId: 'normal', seed: 7, worldSeed: 4242, timeOfDay: 'day' }, true)) throw new Error('Auswahl');
  mission.debug(operator.id, 'land');
  await until(() => mission.state === 'ACTIVE_MISSION', 'Landung', 40000);
  await delay(2500);
  mission.director.halt?.(mission.tick);
  clear();
  console.log('pointer lock', await page.evaluate(() => !!document.pointerLockElement));
  // Freie Fläche vor dem Operator.
  const surface = Reflect.get(mission, 'surface');
  const spot = (() => {
    for (let r = 20; r < 300; r += 8) for (let k = 0; k < 16; k++) {
      const x = Math.sin(k / 16 * Math.PI * 2) * r, z = Math.cos(k / 16 * Math.PI * 2) * r;
      if (surface.obstacles.every((o) => Math.abs(o.x - x) > o.halfX + 30 || Math.abs(o.z - z) > o.halfZ + 30)) return { x, z };
    }
  })();
  Object.assign(operator, { x: spot.x, z: spot.z, y: groundHeight(surface, spot.x, spot.z), protectedUntil: Infinity, life: operator.life + 1 });
  clearMoves(operator);
  await delay(1500);
  clear();

  // Kamerad (nur am Server) für die Verstärkung: lebt, ruft, steht abseits.
  const mate = Reflect.get(mission, 'players').find((player) => player?.id === 'mate');
  if (mate) Object.assign(mate, { x: spot.x + 30, z: spot.z + 30, y: groundHeight(surface, spot.x + 30, spot.z + 30), protectedUntil: Infinity });
  console.log('mate', !!mate, 'roster', Reflect.get(mission, 'roster').has('mate'));

  // MULE: STRG, Muster 1-4-7-8-9, Pfeil rund 25 m voraus.
  await page.keyboard.press('Control');
  await delay(400);
  cursor = padPoint(5);
  await draw([1, 4, 7, 8, 9]);
  await until(() => mission.tacticalState(operator)?.mode === 'armed', 'OBD-7 gezogen');
  await delay(700);
  await shot('01-mule-obd7');
  const step = mission.step.bind(mission);
  let stopAt = Infinity;
  mission.step = () => { if (mission.tick < stopAt) step(); };
  const frozen = async (name, tick, wait = 1200) => {
    stopAt = tick;
    await until(() => mission.tick >= tick, name, 20000);
    await delay(wait);
    await shot(name);
  };
  await move(0, -20, 4);
  await delay(300);
  await button('mousedown');
  await delay(120);
  await button('mouseup');
  await until(() => mission.snapshot().support?.calls.some(({ kind }) => kind === 'supply'), 'Abruf', 5000).catch(() => {});
  const call = mission.snapshot().support?.calls.find(({ kind }) => kind === 'supply');
  console.log('call', JSON.stringify(call), 'feedback', feedback.join(','));
  if (!call) throw new Error('Kein MULE: ' + feedback.join(','));
  stopAt = mission.tick + 1;
  const victims = [];
  for (const [dx, dz] of [[1, 0], [-3, .5], [4, -.5], [0, 4.5]]) {
    const [x, z] = call.axis === 'x' ? [call.x + dx * 1.2, call.z + dz * .3] : [call.x + dz * .3, call.z + dx * 1.2];
    victims.push(mission.horde.id[mission.horde.spawn(x, z, SCHABE_TYPE)]);
  }
  mission.director.halt?.(mission.tick);
  await frozen('02-mule-grundflaeche', call.calledAt + 30);
  await frozen('03-mule-sturz', call.arrivesAt - 10);
  await frozen('04-mule-kurz-vor-aufschlag', call.arrivesAt - 3);
  stopAt = Infinity;
  await until(() => mission.tick > call.arrivesAt, 'Aufschlag');
  await delay(150);
  await shot('05-mule-aufschlag');
  await delay(900);
  await shot('06-mule-waende');
  await delay(1600);
  await shot('07-mule-offen');
  const alive = new Set(mission.horde.active.slice(0, mission.horde.count).map((slot) => mission.horde.id[slot]));
  console.log('crushed', JSON.stringify(victims.map((id) => !alive.has(id))), 'mules', JSON.stringify(mission.snapshot().support?.mules));
  // An die Längsseite stellen, Vorräte leeren, E drücken.
  const mule = mission.snapshot().support.mules[0];
  const side = mule.axis === 'x' ? { x: mule.x, z: mule.z + 3.2 } : { x: mule.x + 3.2, z: mule.z };
  Object.assign(operator, { x: side.x, z: side.z, y: groundHeight(surface, side.x, side.z) });
  Object.assign(operator.equipment, { grenades: 0, stims: 0, magazines: { primary: 1, secondary: 0 } });
  clearMoves(operator);
  await delay(800);
  await shot('08-mule-hinweis');
  await page.keyboard.press('e');
  await delay(2500);
  await shot('09-mule-aufgefuellt');
  console.log('equipment', JSON.stringify(operator.equipment.magazines), operator.equipment.grenades, operator.equipment.stims);

  // Verstärkung: Operator fällt, der Kamerad ruft ihn zurück.
  clear();
  operator.protectedUntil = 0;
  operator.hp = 0;
  await delay(1500);
  await shot('10-gefallen');
  const support = Reflect.get(mission, 'support');
  const target = { x: spot.x + 8, z: spot.z - 8 };
  const drop = support.call('mate', 'reinforcement', target, mission.tick, { operators: [operator.id] });
  Reflect.apply(Reflect.get(mission, 'reinforce'), mission, [drop, mission.tick]);
  console.log('drop', JSON.stringify(operator.drop), 'life', operator.life, 'hp', operator.hp);
  await delay(1000);
  await shot('11-fall-hoch');
  await move(0, 160, 8);
  await delay(800);
  await shot('12-fall-blick-nach-unten');
  for (const [dx, dz] of [[1.2, 0], [0, -1.5], [-1, 1]]) mission.horde.spawn(operator.x + dx, operator.z + dz, SCHABE_TYPE);
  mission.director.halt?.(mission.tick);
  await until(() => mission.tick >= drop.arrivesAt - Math.round(.7 * 30), 'Bremsen', 10000);
  await shot('13-jetpack-bremst');
  await move(0, -120, 6);
  await until(() => mission.tick >= drop.arrivesAt + 8, 'Landung', 10000);
  await shot('14-gelandet');
  await delay(1200);
  await shot('15-jetpack-am-boden');
  console.log('after', JSON.stringify(operator.drop), 'horde', mission.horde.count, 'kills', operator.kills);
  // Von außen: Der Kamerad fällt 14 m vor dem Operator.
  mate.protectedUntil = 0;
  mate.hp = 0;
  operator.protectedUntil = Infinity;
  const yaw2 = operator.yaw;
  const front = { x: operator.x + Math.sin(yaw2) * 7, z: operator.z - Math.cos(yaw2) * 7 };
  await delay(400);
  const drop2 = support.call(operator.id, 'reinforcement', front, mission.tick, { operators: ['mate'] });
  Reflect.apply(Reflect.get(mission, 'reinforce'), mission, [drop2, mission.tick]);
  console.log('pitch', operator.pitch);
  await move(0, -90, 6);
  await delay(300);
  console.log('pitch up', operator.pitch);
  const step2 = mission.step.bind(mission);
  for (const [name, offset] of [['16-kamerad-bremst-10m', -20], ['17-kamerad-bremst-5m', -14], ['18-kamerad-kurz-vor-boden', -6]]) {
    stopAt = drop2.arrivesAt + offset;
    await until(() => mission.tick >= stopAt, name, 15000);
    await delay(900);
    await shot(name);
  }
  await move(0, 70, 5);
  for (const [name, offset] of [['19-kamerad-gelandet', 4], ['20-jetpack-faellt-ab', 10], ['21-jetpack-liegt', 45]]) {
    stopAt = drop2.arrivesAt + offset;
    await until(() => mission.tick >= stopAt, name, 15000);
    await delay(900);
    await shot(name);
  }
  stopAt = Infinity;
  void step2;
  console.log('mate', JSON.stringify(mate.drop), mate.hp);
  console.log('final feedback', feedback.join(','));
} catch (error) {
  console.log('FEHLER', error?.message ?? error);
} finally {
  if (errors.length) console.log('errors', JSON.stringify(errors.slice(0, 10)));
  await browser?.close();
  await web?.close();
  await server.gracefullyShutdown?.(false).catch(() => {});
  process.exit(0);
}
