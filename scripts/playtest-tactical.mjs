// Browser-Spieltest der Taktikausrüstung: STRG öffnet das Feld, ein falsches und ein richtiges Muster (7-4-1-2-3) werden
// mit der Maus gezogen, die OBD-7 markiert das Ziel, 3 s später schlägt der Orbitalschlag ein.
// PLAYWRIGHT_MODULE=… node --conditions=development scripts/playtest-tactical.mjs [outputDir] [planet]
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
const output = process.argv[2] ?? await mkdtemp(join(tmpdir(), 'freefall-tactical-'));
const planetId = process.argv[3] ?? 'green-plains';
const outDir = await mkdtemp(join(tmpdir(), 'freefall-tactical-dist-'));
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

  await page.keyboard.press('Control');
  await delay(500);
  await shot('01-feld-offen');
  await draw([3, 2, 1, 4, 7]);
  await delay(350);
  await shot('02-falsches-muster');
  await delay(700);
  await draw([7, 4, 1, 2, 3]);
  await until(() => mission.tacticalState(operator)?.mode === 'armed', 'OBD-7 gezogen');
  await delay(700);
  await shot('03-obd7-gezogen');
  // Simulation für die Aufnahmen anhalten können; Explosionen mitschreiben.
  const step = mission.step.bind(mission);
  let stopAt = Infinity;
  const blasts = [];
  mission.step = () => {
    if (mission.tick >= stopAt) return;
    step();
    blasts.push(...mission.combatEvents.filter((event) => event.type === 'blast'));
  };
  const frozen = async (name, tick, wait = 1200) => {
    stopAt = tick;
    await until(() => mission.tick >= tick, name, 20000);
    await delay(wait);
    await shot(name);
  };
  // Etwas nach oben zielen: das Ziel liegt rund 25 m vor dem Operator, der Einschlag ist ganz im Bild.
  await move(0, -20, 4);
  await delay(300);
  const yaw = operator.yaw;
  const ahead = (d) => ({ x: operator.x + Math.sin(yaw) * d, z: operator.z - Math.cos(yaw) * d });
  await button('mousedown');
  await delay(120);
  await button('mouseup');
  await until(() => mission.snapshot().support?.calls.some(({ kind }) => kind === 'orbital-strike'), 'Abruf', 5000).catch(() => {});
  stopAt = mission.tick + 1;
  const call = mission.snapshot().support?.calls.find(({ kind }) => kind === 'orbital-strike');
  console.log('call', JSON.stringify(call), 'operator', operator.x.toFixed(1), operator.z.toFixed(1), 'ahead', JSON.stringify(ahead(20)));
  if (!call) throw new Error('Kein Abruf: ' + feedback.join(','));
  const victims = [];
  for (const [dx, dz] of [[1.5, 0], [-2, 1], [6, 4], [-8, -5], [11, 0], [15, 3]]) {
    victims.push(mission.horde.id[mission.horde.spawn(call.x + dx, call.z + dz, SCHABE_TYPE)]);
  }
  mission.director.halt?.(mission.tick);
  await frozen('04-leuchtmarke-leitstrahl', call.calledAt + 20);
  await frozen('05-anflug', call.arrivesAt - 7);
  stopAt = Infinity;
  await until(() => blasts.length, 'Einschlag', 20000);
  // Die Darstellung des Einschlags läuft in Echtzeit; mit der GPU passen die Abstände, mit SwiftShader kommen sie später.
  await delay(120);
  await shot('06-einschlag');
  await delay(450);
  await shot('07-feuerkuppel');
  await delay(1400);
  await shot('08-rauchpilz');
  await delay(2000);
  await shot('08b-cooldown');
  const alive = new Set(mission.horde.active.slice(0, mission.horde.count).map((slot) => mission.horde.id[slot]));
  console.log('blasts', JSON.stringify(blasts.map(({ radius, grenade, x, z }) => ({ radius, grenade, x: +x.toFixed(1), z: +z.toFixed(1) }))));
  console.log('victims', JSON.stringify(victims.map((id, i) => ({ id, distance: [1.5, 2.2, 7.2, 9.4, 11, 15.3][i], alive: alive.has(id) }))));
  console.log('hud', JSON.stringify(await page.locator('.tactical-kit').innerText().catch(() => '')));
  // Cooldown: das richtige Muster wird abgelehnt.
  await page.keyboard.press('Control');
  await delay(400);
  cursor = padPoint(5);
  await draw([7, 4, 1, 2, 3]);
  await delay(400);
  await shot('09-cooldown-im-feld');
  await page.keyboard.press('Control');
  await delay(300);
  console.log('final', JSON.stringify(mission.tacticalState(operator)), 'feedback', feedback.join(','));
} catch (error) {
  console.log('FEHLER', error?.message ?? error);
} finally {
  if (errors.length) console.log('errors', JSON.stringify(errors.slice(0, 10)));
  await browser?.close();
  await web?.close();
  await server.gracefullyShutdown?.(false).catch(() => {});
  process.exit(0);
}
