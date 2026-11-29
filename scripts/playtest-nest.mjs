// Browser check of the nest anatomy (8.4C) in Operation Bodenbruch: seed, mound and burrow, open vents, heart and acid.
// PLAYWRIGHT_MODULE=… node --conditions=development scripts/playtest-nest.mjs [outputDir]
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { matchMaker } from '@colyseus/core';
import { build, preview } from 'vite';
import { BODENBRUCH_ROOM, NET } from '@freefall/shared';
import { clearMoves } from '../apps/server/src/simulation/Player.ts';
import { startServer } from '../apps/server/src/server.ts';
import { AccountService } from '../apps/server/src/accounts/AccountService.ts';
import { AccountStore } from '../apps/server/src/accounts/AccountStore.ts';

process.env.FREEFALL_MISSION_DEBUG = '1';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const angle = process.env.FREEFALL_BROWSER_ANGLE ?? 'swiftshader';
const output = process.argv[2] ?? await mkdtemp(join(tmpdir(), 'freefall-nest-'));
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
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const errors = [];
  const page = await context.newPage();
  current = page;
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (entry) => { if (entry.type() === 'error') errors.push(entry.text()); });
  const shot = async (name) => { await page.screenshot({ path: join(output, name + '.png') }); console.log('shot', name); };
  await page.goto('http://127.0.0.1:' + web.httpServer.address().port);
  await page.getByLabel('Operatorname').fill('Testoperator');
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
  mission.debug(operator.id, 'land');
  await until(() => mission.state === 'ACTIVE_MISSION', 'Landung', 30000);
  await delay(2500);
  const nests = mission.director.nests;
  const stand = async (point, distance, wait = 1800) => {
    const f = { x: -Math.sin(operator.yaw), z: -Math.cos(operator.yaw) };
    Object.assign(operator, { x: point.x - f.x * distance, z: point.z - f.z * distance, y: 0, protectedUntil: Infinity, life: operator.life + 1 });
    clearMoves(operator);
    await delay(wait);
  };
  // Hügel (Startnest) mit offenem Schlund.
  const mound = [...nests.active.values()][0];
  await stand(mound, 14, 2200);
  mound.spawnCooldown = mission.tick + 20;
  await delay(400);
  report.moundVents = nests.vents(mound, mission.tick);
  await shot('01-huegel-offener-schlund');
  // Keim aus einem Durchbruch, dann Wachstum zum Bau.
  const seed = nests.create({ x: mound.x + 26, z: mound.z + 6 }, mission.tick);
  seed.stage = 'seed'; seed.exits = 1; seed.maxHp = seed.hp = Math.round(seed.maxHp * .4); seed.growsAt = mission.tick + 99999;
  await stand(seed, 9, 2000);
  await shot('02-keim');
  seed.growsAt = mission.tick + 1;
  await delay(600);
  seed.growsAt = mission.tick + 1;
  await delay(1200);
  report.grown = seed.stage;
  await stand(seed, 15, 2000);
  await shot('03-bau');
  // Phasen: Schrei und Säure mit freiliegendem Herz.
  nests.hit(seed.id, seed.maxHp * .4, mission.tick, operator.id, false);
  nests.hit(seed.id, seed.maxHp * .3, mission.tick, operator.id, false);
  await delay(1600);
  report.hazards = mission.snapshot().hazards;
  await shot('04-saeure-herz');
  nests.hit(seed.id, seed.maxHp, mission.tick, operator.id, false);
  await delay(2400);
  report.tissue = mission.snapshot().pickups.filter(({ kind, x, z }) => kind === 'tissue' && (x - seed.x) ** 2 + (z - seed.z) ** 2 < 30).length;
  await shot('05-kollaps-gewebe');
  report.errors = errors;
} finally {
  console.log(JSON.stringify(report, null, 2));
  if (current && report.errors === undefined) await current.screenshot({ path: join(output, 'error.png') }).catch(() => {});
  await browser?.close();
  await web?.close();
  await server.gracefullyShutdown(false).catch(() => {});
  process.exit(0);
}
