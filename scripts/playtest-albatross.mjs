// Browser-Aufnahmen der Albatross-Startsequenz: Countdown, Gegner an den Triebwerken, Warnleuchten und Zündung zehn Sekunden
// vor dem Start, letzter Aufruf für den Operator draußen, Abheben mit einer letzten Düse und ein zweiter Einsatz, in dem alle
// Düsen fallen (Abbruch, nur Ballon).
// PLAYWRIGHT_MODULE=… node --conditions=development scripts/playtest-albatross.mjs [outputDir] [planet]
// Vorher: npm run build -w @freefall/shared
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { matchMaker } from '@colyseus/core';
import { build, preview } from 'vite';
import { ALBATROSS, BODENBRUCH_ROOM, NET, PROCEDURAL_CONTRACT_ID, SCHABE_TYPE, groundHeight, thrusterStrikePoints, LEGACY_PLANET_ALIASES } from '@freefall/shared';
import { clearMoves } from '../apps/server/src/simulation/Player.ts';
import { startServer } from '../apps/server/src/server.ts';
import { AccountService } from '../apps/server/src/accounts/AccountService.ts';
import { AccountStore } from '../apps/server/src/accounts/AccountStore.ts';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const output = process.argv[2] ?? await mkdtemp(join(tmpdir(), 'freefall-albatross-'));
const planetId = process.argv[3] ?? 'green-plains';
const outDir = await mkdtemp(join(tmpdir(), 'freefall-albatross-dist-'));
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

try {
  process.env.VITE_FREEFALL_SERVER = url;
  const config = { root: fileURLToPath(new URL('../apps/client', import.meta.url)), build: { outDir }, logLevel: 'error' };
  await build(config);
  web = await preview({ ...config, preview: { host: '127.0.0.1', port: 0, strictPort: true } });
  browser = await chromium.launch({ chromiumSandbox: false,
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  await context.addInitScript(() => localStorage.setItem('freefall.graphicsQuality', 'high'));
  page = await context.newPage();
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (entry) => { if (entry.type() === 'error') errors.push(entry.text()); });
  await page.goto('http://127.0.0.1:' + web.httpServer.address().port);
  await page.getByLabel('Operatorname').fill('Startcrew');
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
  const shot = async (name) => {
    await page.screenshot({ path: join(output, name + '.png') });
    const ship = mission.snapshot().albatross;
    console.log('shot', name, mission.tick, mission.state, mission.extraction.current?.phase ?? '-',
      ship?.thrusters.map(({ health }) => Math.round(health)).join('/'), 'hud:', JSON.stringify(await page.locator('.alert-stack, .field-alerts').first().innerText().catch(() => '')));
  };
  const clear = () => { while (mission.horde.count) mission.horde.despawn(mission.horde.active[mission.horde.count - 1]); };
  const visit = async (x, z, wait = 600) => {
    Object.assign(operator, { x, z, y: groundHeight(mission.surface, x, z), protectedUntil: Infinity, life: operator.life + 1 });
    clearMoves(operator);
    await delay(wait);
  };
  const forward = () => ({ x: Math.sin(operator.yaw), z: -Math.cos(operator.yaw) });
  // Stands the operator so the camera looks at the ship from the given side at the given distance.
  const overlook = async (ship, distance, wait = 1400) => {
    const f = forward();
    await visit(ship.x - f.x * distance, ship.z - f.z * distance, wait);
  };
  const step = mission.step.bind(mission);
  let stopAt = Infinity;
  mission.step = () => { if (mission.tick < stopAt) step(); };
  const frozen = async (name, tick) => {
    stopAt = tick;
    await until(() => mission.tick >= tick, name, 20000);
    const reached = mission.tick;
    await delay(1500);
    if (mission.tick !== reached || reached !== tick) console.log('freeze', name, JSON.stringify({ target: tick, reached, now: mission.tick }));
    await shot(name);
  };
  const land = async (seed) => {
    Object.assign(operator, { x: 0, z: 3 });
    if (!mission.select(operator.id, { planetId: LEGACY_PLANET_ALIASES.get(planetId) ?? planetId, missionId: PROCEDURAL_CONTRACT_ID, difficultyId: 'normal', seed, worldSeed: 4242, timeOfDay: 'day' }, true)) throw new Error('Auswahl');
    mission.debug(operator.id, 'land');
    await until(() => mission.state === 'ACTIVE_MISSION', 'Landung', 30000);
    await delay(3000);
    mission.director.halt?.(mission.tick);
    clear();
    if (!mission.debug(operator.id, 'objectives')) throw new Error('Ziele');
    await until(() => mission.state === 'EXTRACTION_AVAILABLE', 'Extraktion verfügbar');
    return mission.snapshot().albatross;
  };
  const request = async (ship) => {
    await visit(ship.x, ship.z + 1, 900);
    if (!mission.interact(operator.id)) throw new Error('Startanforderung ' + JSON.stringify(mission.drainFeedback()));
    await until(() => mission.extraction.current?.method === 'albatross', 'Countdown');
  };

  // Einsatz 1: Countdown, Angriff auf die Backborddüsen, drei Düsen fallen, Hochlauf und Abheben mit der letzten.
  let ship = await land(11);
  await request(ship);
  await delay(1200);
  await shot('01-countdown-kabine');
  // Solid pods: walking into the front port pod from outboard stops at the housing.
  const [port] = ALBATROSS.thrusters;
  await visit(ship.x + port.x - 3.2, ship.z + port.z, 300);
  operator.yaw = Math.PI / 2;
  for (let i = 0; i < 60; i++) {
    mission.receiveInput(operator.id, { seq: operator.input.seq + 1, life: operator.life, forward: 1, strafe: 0, yaw: Math.PI / 2, pitch: 0, sprint: false, fire: false });
    await delay(34);
  }
  console.log('pod-contact', JSON.stringify({ gap: +(operator.x - (ship.x + port.x - ALBATROSS.pod.half)).toFixed(3) }));
  await overlook(ship, 9);
  await shot('02-zuendflammen');
  await overlook(ship, 16);
  for (const index of [0, 1]) for (const point of thrusterStrikePoints(index)) {
    const slot = mission.horde.spawn(ship.x + point.x * 1.08, ship.z + point.z * 1.04, SCHABE_TYPE);
    mission.horde.yaw[slot] = Math.atan2(-point.x, point.z);
  }
  await delay(2200);
  await shot('03-triebwerke-unter-angriff');
  clear();
  // Three thrusters fall; the front port pod facing the camera keeps firing.
  for (const index of [1, 2, 3]) mission.albatross.damage(ALBATROSS.thrusterHealth, mission.tick, index);
  await delay(1600);
  await shot('04-letzte-duese');
  // Skip to the last ten seconds and watch from outside: warning lamps, ignition, then the last call because the operator
  // is still outside. The simulation is frozen for each shot; the operator boards during the last call.
  mission.debug(operator.id, 'takeoff');
  const countdownEnd = mission.extraction.current.endsAt;
  await overlook(ship, 15, 300);
  await frozen('05-warnleuchten', countdownEnd - Math.round(7 * NET.tickHz));
  await frozen('06-zuendung', countdownEnd - Math.round(1 * NET.tickHz));
  await frozen('07-letzter-aufruf', countdownEnd + Math.round(1.5 * NET.tickHz));
  console.log('last-call', JSON.stringify({ lastCallAt: mission.extraction.current?.lastCallAt, endsAt: mission.extraction.current?.endsAt }));
  await visit(ship.x, ship.z + 1, 0);
  const liftAt = mission.extraction.current.endsAt;
  await frozen('08-abheben', liftAt + Math.round(.8 * NET.tickHz));
  stopAt = Infinity;
  await until(() => mission.state === 'MISSION_RESULTS', 'Ergebnis', 20000);
  console.log('result-1', JSON.stringify({ extracted: mission.snapshot().result?.extractedOperatorIds.length, outcome: mission.snapshot().result?.outcome }));
  await delay(1500);
  await shot('09-ergebnis');

  // Einsatz 2: niemand steigt ein. Nach dem letzten Aufruf fliegt der Albatross leer ab, nur der Ballon bleibt.
  mission.debug(operator.id, 'carrier');
  await until(() => mission.state === 'CARRIER_HUB', 'Carrier');
  await delay(1500);
  ship = await land(12);
  await request(ship);
  mission.debug(operator.id, 'takeoff');
  const emptyEnd = mission.extraction.current.endsAt;
  await overlook(ship, 18, 300);
  await frozen('10-leer-letzter-aufruf', emptyEnd + Math.round(1.5 * NET.tickHz));
  await frozen('11-leer-abflug', emptyEnd + ALBATROSS.lastCallTicks + Math.round(1 * NET.tickHz));
  stopAt = Infinity;
  await until(() => mission.snapshot().albatross?.lifecycleState === 'DEPARTED', 'Abflug ohne Trupp');
  await delay(1500);
  await shot('12-landestelle-leer');
  // Walk through where the hull stood.
  await visit(ship.x + 1, ship.z - 2.9, 300);
  for (let i = 0; i < 45; i++) {
    mission.receiveInput(operator.id, { seq: operator.input.seq + 1, life: operator.life, forward: 1, strafe: 0, yaw: -Math.PI / 2, pitch: 0, sprint: false, fire: false });
    await delay(34);
  }
  console.log('departed', JSON.stringify({ state: mission.snapshot().albatross?.lifecycleState, albatross: mission.action(operator.id, 'albatross'),
    walkedThrough: +(operator.x - ship.x).toFixed(2) }));
  console.log(JSON.stringify({ errors: errors.slice(0, 10) }));
} catch (error) {
  console.error('Abbruch:', error);
  await page?.screenshot({ path: join(output, 'zz-abort.png') }).catch(() => {});
  console.log(JSON.stringify({ errors: errors.slice(0, 10) }));
} finally {
  await browser?.close();
  await web?.close();
  await server.gracefullyShutdown(false).catch(() => {});
  process.exit(0);
}
