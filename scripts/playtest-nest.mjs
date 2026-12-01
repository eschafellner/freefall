// Browser check of the nest anatomy (8.4C) and the nest look on each planet: mound near and far, seed, burrow with creep,
// open vents, heart and acid, collapse. 'bodenbruch' is the old fixed map.
// PLAYWRIGHT_MODULE=… node --conditions=development scripts/playtest-nest.mjs [outputDir] [planets,comma,separated]
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { matchMaker } from '@colyseus/core';
import { build, preview } from 'vite';
import { BODENBRUCH_ROOM, PROCEDURAL_CONTRACT_ID, LEGACY_PLANET_ALIASES } from '@freefall/shared';
import { clearMoves } from '../apps/server/src/simulation/Player.ts';
import { startServer } from '../apps/server/src/server.ts';
import { AccountService } from '../apps/server/src/accounts/AccountService.ts';
import { AccountStore } from '../apps/server/src/accounts/AccountStore.ts';

process.env.FREEFALL_MISSION_DEBUG = '1';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const angle = process.env.FREEFALL_BROWSER_ANGLE ?? 'swiftshader';
const output = process.argv[2] ?? await mkdtemp(join(tmpdir(), 'freefall-nest-'));
const planets = (process.argv[3] ?? 'desert,green-plains,ice,forest,bodenbruch').split(',');
const outDir = await mkdtemp(join(tmpdir(), 'freefall-nest-dist-'));
console.log('Aufnahmen', output);
const server = await startServer(0, '127.0.0.1', false, { accounts: new AccountService(new AccountStore(':memory:')) });
const url = 'http://127.0.0.1:' + server.transport.server.address().port;
const report = {};
let web, browser, current;

async function until(predicate, label, ms = 15000) {
  const deadline = performance.now() + ms;
  while (!(await predicate())) {
    if (performance.now() > deadline) throw new Error('Zeitlimit: ' + label);
    await delay(30);
  }
}

try {
  process.env.VITE_FREEFALL_SERVER = url;
  const config = { root: fileURLToPath(new URL('../apps/client', import.meta.url)), build: { outDir }, logLevel: 'error' };
  await build(config);
  web = await preview({ ...config, preview: { host: '127.0.0.1', port: 0, strictPort: true } });
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE, chromiumSandbox: false,
    args: ['--use-gl=angle', '--use-angle=' + angle, '--enable-gpu', '--ignore-gpu-blocklist',
      ...(angle === 'swiftshader' ? ['--enable-unsafe-swiftshader'] : [])] });
  const site = 'http://127.0.0.1:' + web.httpServer.address().port;
  const errors = [];
  for (const [n, planetId] of planets.entries()) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    await context.addInitScript(() => localStorage.setItem('freefall.graphicsQuality', 'high'));
    const page = await context.newPage();
    current = page;
    page.on('pageerror', (error) => errors.push(planetId + ': ' + error.message));
    page.on('console', (entry) => { if (entry.type() === 'error') errors.push(planetId + ': ' + entry.text()); });
    const shot = async (name) => { await page.screenshot({ path: join(output, planetId + '-' + name + '.png') }); console.log('shot', planetId, name); };
    await page.goto(site);
    await page.getByLabel('Operatorname').fill('Nest' + n);
    await page.getByLabel('Passwort').fill('geheimes-passwort-1');
    await page.getByRole('button', { name: 'Anmelden' }).click();
    await page.getByRole('button', { name: 'Operator anlegen' }).click();
    await page.getByRole('button', { name: 'Weiter zur Einsatzleitstelle' }).click();
    const known = new Set((await matchMaker.query({ name: BODENBRUCH_ROOM })).map(({ roomId }) => roomId));
    await page.getByRole('button', { name: 'Raum erstellen', exact: true }).click();
    let found;
    await until(async () => (found = (await matchMaker.query({ name: BODENBRUCH_ROOM })).find(({ roomId }) => !known.has(roomId))), 'Raum');
    const mission = matchMaker.getLocalRoomById(found.roomId).arena;
    await until(() => mission.players[0], 'Operator');
    const operator = mission.players[0];
    if (planetId !== 'bodenbruch') {
      Object.assign(operator, { x: 0, z: 3 });
      if (!mission.select(operator.id, { planetId: LEGACY_PLANET_ALIASES.get(planetId) ?? planetId, missionId: PROCEDURAL_CONTRACT_ID, difficultyId: 'normal', seed: 11, worldSeed: 4242, timeOfDay: 'day' }, true)) throw new Error('Auswahl');
    }
    mission.debug(operator.id, 'land');
    await until(() => mission.state === 'ACTIVE_MISSION', 'Landung', 30000);
    await delay(2500);
    const nests = mission.director.nests;
    const quiet = () => {
      mission.director.halt?.(mission.tick);
      while (mission.horde.count) mission.horde.despawn(mission.horde.active[mission.horde.count - 1]);
    };
    const stand = async (point, distance, wait = 1800) => {
      const f = { x: -Math.sin(operator.yaw), z: -Math.cos(operator.yaw) };
      Object.assign(operator, { x: point.x - f.x * distance, z: point.z - f.z * distance, protectedUntil: Infinity, life: operator.life + 1 });
      clearMoves(operator);
      quiet();
      await delay(wait);
      quiet();
    };
    // Hügel (Startnest) nah mit offenem Schlund und von weitem.
    const mound = [...nests.active.values()][0];
    for (const other of nests.active.values()) other.spawnCooldown = mission.tick + 99999;
    await stand(mound, 40, 2600);
    await shot('01-huegel-fern');
    await stand(mound, 14, 2200);
    mound.spawnCooldown = mission.tick + 20;
    await delay(400);
    report[planetId] = { moundVents: nests.vents(mound, mission.tick) };
    await shot('02-huegel-offener-schlund');
    mound.spawnCooldown = mission.tick + 99999;
    await stand(mound, 6, 1600);
    await shot('03-huegel-nah');
    // Keim aus einem Durchbruch, dann Wachstum zum Bau.
    const seed = nests.create({ x: mound.x + 26, z: mound.z + 6 }, mission.tick);
    seed.stage = 'seed'; seed.exits = 1; seed.maxHp = seed.hp = Math.round(seed.maxHp * .4); seed.growsAt = mission.tick + 99999;
    seed.spawnCooldown = mission.tick + 99999;
    await stand(seed, 9, 2400);
    await shot('04-keim');
    seed.growsAt = mission.tick + 1;
    await delay(600);
    seed.growsAt = mission.tick + 1;
    await delay(1200);
    seed.spawnCooldown = mission.tick + 99999;
    report[planetId].grown = seed.stage;
    await stand(seed, 17, 9000);
    await shot('05-bau');
    // Phasen: Schrei und Säure mit freiliegendem Herz.
    nests.hit(seed.id, seed.maxHp * .4, mission.tick, operator.id, false);
    nests.hit(seed.id, seed.maxHp * .3, mission.tick, operator.id, false);
    await delay(1600);
    quiet();
    report[planetId].hazards = mission.snapshot().hazards.length;
    await shot('06-saeure-herz');
    nests.hit(seed.id, seed.maxHp, mission.tick, operator.id, false);
    await delay(3200);
    quiet();
    report[planetId].tissue = mission.snapshot().pickups.filter(({ kind, x, z }) => kind === 'tissue' && (x - seed.x) ** 2 + (z - seed.z) ** 2 < 30).length;
    await shot('07-kollaps-gewebe');
    await context.close();
  }
  report.errors = errors;
} finally {
  console.log(JSON.stringify(report, null, 2));
  if (current && report.errors === undefined) await current.screenshot({ path: join(output, 'error.png') }).catch(() => {});
  await browser?.close();
  await web?.close();
  await server.gracefullyShutdown(false).catch(() => {});
  process.exit(0);
}
