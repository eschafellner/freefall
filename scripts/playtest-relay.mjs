// Browser check of the relay stations (8.4A/B) in Operation Bodenbruch: compound, faults, uplink, overload, mast failure,
// radio window (recon map, supply drop, barrage).
// PLAYWRIGHT_MODULE=… node --conditions=development scripts/playtest-relay.mjs [outputDir]
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { matchMaker } from '@colyseus/core';
import { build, preview } from 'vite';
import { BODENBRUCH, BODENBRUCH_ROOM, relayCompound } from '@freefall/shared';
import { clearMoves } from '../apps/server/src/simulation/Player.ts';
import { startServer } from '../apps/server/src/server.ts';
import { AccountService } from '../apps/server/src/accounts/AccountService.ts';
import { AccountStore } from '../apps/server/src/accounts/AccountStore.ts';

process.env.FREEFALL_MISSION_DEBUG = '1';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const angle = process.env.FREEFALL_BROWSER_ANGLE ?? 'swiftshader';
const output = process.argv[2] ?? await mkdtemp(join(tmpdir(), 'freefall-relay-'));
const outDir = await mkdtemp(join(tmpdir(), 'freefall-relay-dist-'));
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
  const site = 'http://127.0.0.1:' + web.httpServer.address().port;
  await page.goto(site);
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
  const objective = () => mission.snapshot().objectives.find(({ id }) => id === 'relay');
  // Stand the operator so that the point lies ahead of the camera (yaw from the client) at the given distance.
  const stand = async (point, distance = 4, wait = 1600) => {
    const f = { x: -Math.sin(operator.yaw), z: -Math.cos(operator.yaw) };
    Object.assign(operator, { x: point.x - f.x * distance, z: point.z - f.z * distance, y: 0, protectedUntil: Infinity, life: operator.life + 1 });
    clearMoves(operator);
    await delay(wait);
  };
  const at = async (point, wait = 1200) => {
    Object.assign(operator, { x: point.x, z: point.z, y: 0, protectedUntil: Infinity, life: operator.life + 1 });
    clearMoves(operator);
    await delay(wait);
  };
  const press = () => { mission.lastInteraction?.delete?.(operator); return mission.interact(operator.id); };
  const prompt = async () => (await page.locator('.interact-hint').allTextContents()).join(' | ');
  const tab = async (name) => { await page.keyboard.down('Tab'); await delay(700); await shot(name); await page.keyboard.up('Tab'); };
  const alpha = BODENBRUCH.objectives[0], bravo = BODENBRUCH.objectives[1];
  const siteOf = (objective) => relayCompound(objective, objective.site.turn);
  const A = siteOf(alpha), B = siteOf(bravo);
  const objectiveState = (id) => mission.snapshot().objectives.find((entry) => entry.id === id);
  report.faults = alpha.stages[1].tasks.map(({ id, minLevel }) => id + '@' + (minLevel ?? 1));

  await stand(A.center, 17, 2200);
  await shot('01-relaisstation-alpha');
  await stand(A.center, 7, 1800);
  await shot('02-mast-nah');
  await at(A.console);
  report.diagnosePrompt = await prompt();
  report.diagnose = press();
  await delay(1000);
  report.stage = objectiveState('alpha').stage;
  await tab('03-overlay-instandsetzen');
  const growths = mission.snapshot().growths ?? [];
  report.growths = growths.length;
  if (growths.length) {
    await stand(A.center, 6, 2000);
    await shot('04-wucherungen');
    for (const growth of growths) Reflect.get(mission, 'growths').hit(growth.id, 10000, mission.tick, operator.id);
    await delay(800);
  }
  const item = mission.snapshot().carryItems?.[0];
  if (item) {
    report.fuelSource = item;
    await stand(item, 4, 1800);
    await shot('04-brennstoffzelle');
  }
  if (objectiveState('alpha').stage === 1) mission.debug(operator.id, 'objective-stage');
  await delay(500);
  await at(A.console);
  report.uplinkPrompt = await prompt();
  report.uplink = press();
  await delay(2500);
  await shot('05-uplink-laeuft');
  // Überlast sofort auslösen, um den glühenden Schaltkasten zu sehen.
  const task = mission.snapshot().objectives[0].tasks?.[0];
  if (task) {
    const runtime = Reflect.get(Reflect.get(mission, 'objectives'), 'staged').get('alpha');
    for (const entry of Reflect.get(runtime, 'tasks')) entry.nextOverloadAt = mission.tick;
  }
  await delay(1200);
  report.overload = mission.snapshot().objectives[0].tasks?.[0];
  const overloadPoint = report.overload?.overload !== undefined ? A.switches[report.overload.overload] : undefined;
  if (overloadPoint) {
    await stand(overloadPoint, 4, 1500);
    await shot('06-ueberlast');
    await at(overloadPoint);
    report.overloadPrompt = await prompt();
    press();
    await delay(2600);
  }
  Reflect.get(mission, 'structures').damage('alpha-mast', 1e6, mission.tick);
  await stand(A.center, 9, 1500);
  await shot('07-mast-ausgefallen');
  mission.debug(operator.id, 'objective-stage');
  await delay(1200);
  report.support = mission.snapshot().support;
  await tab('08-karte-aufklaerung');
  const target = { x: A.center.x + 16, z: A.center.z + 16 };
  mission.ping(operator.id, target);
  await delay(400);
  report.supplyCall = mission.requestSupport(operator.id, 'supply');
  await delay(1500);
  await shot('09-funkfenster-hinweis');
  await stand(target, 14, 2600);
  await shot('10-kapsel-faellt');
  await delay(2600);
  await shot('11-kapsel-gelandet');
  // Bravo: Sperrfeuer.
  await at(B.console);
  press();
  mission.debug(operator.id, 'objective-stage');
  mission.debug(operator.id, 'objective-stage');
  await delay(800);
  const impact = { x: B.center.x + 34, z: B.center.z };
  await delay(1600);
  mission.ping(operator.id, impact);
  await delay(2200);
  report.barrageCall = mission.requestSupport(operator.id, 'barrage');
  await stand(impact, 26, 2500);
  await shot('12-sperrfeuer-warnkreis');
  await delay(4200);
  await shot('13-sperrfeuer-einschlag');
  report.errors = errors;
} finally {
  console.log(JSON.stringify(report, null, 2));
  if (current && report.errors === undefined) await current.screenshot({ path: join(output, 'error.png') }).catch(() => {});
  await browser?.close();
  await web?.close();
  await server.gracefullyShutdown(false).catch(() => {});
  process.exit(0);
}
