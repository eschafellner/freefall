// Browser check of the staged objectives (8.4A) on the stage testfield: prompts, overlay, carry item, uplink alerts.
// PLAYWRIGHT_MODULE=… node --conditions=development scripts/playtest-stages.mjs [outputDir]
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { matchMaker } from '@colyseus/core';
import { build, preview } from 'vite';
import { BODENBRUCH_ROOM, STAGE_TESTFIELD } from '@freefall/shared';
import { clearMoves } from '../apps/server/src/simulation/Player.ts';
import { startServer } from '../apps/server/src/server.ts';
import { AccountService } from '../apps/server/src/accounts/AccountService.ts';
import { AccountStore } from '../apps/server/src/accounts/AccountStore.ts';

process.env.FREEFALL_MISSION_DEBUG = '1';
process.env.FREEFALL_STAGE_TESTFIELD = '1';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const angle = process.env.FREEFALL_BROWSER_ANGLE ?? 'swiftshader';
const output = process.argv[2] ?? await mkdtemp(join(tmpdir(), 'freefall-stages-'));
const outDir = await mkdtemp(join(tmpdir(), 'freefall-stages-dist-'));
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
  if (mission.definition.id !== STAGE_TESTFIELD.id) throw new Error('Kein Testgelände: ' + mission.definition.id);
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
  const relay = STAGE_TESTFIELD.objectives[0];

  await stand(relay, 9);
  await shot('01-anlage');
  await at({ x: -97.5, z: 34 });
  report.diagnosePrompt = await prompt();
  await shot('02-diagnose-hinweis');
  report.diagnose = press();
  await delay(800);
  report.stage = objective().stage;
  await tab('03-overlay-instandsetzen');

  await stand({ x: -118, z: 30 }, 3.5, 1800);
  await shot('04-brennstoffzelle-am-boden');
  await at({ x: -118, z: 30 });
  report.pickupPrompt = await prompt();
  report.pickup = press();
  await delay(1500);
  report.carry = operator.carry;
  await stand({ x: -110, z: 30 }, 0, 1500);
  await shot('05-traegt-brennstoffzelle');
  await at({ x: -101.5, z: 36.5 });
  report.deliverPrompt = await prompt();
  report.deliver = press();
  await delay(900);

  await at({ x: -104, z: 30 });
  report.repairPrompt = await prompt();
  report.repairStart = press();
  await delay(2000);
  report.repairRunning = await prompt();
  await shot('06-schaltkasten-haltezeit');
  await delay(2600);

  await at({ x: -94, z: 31 }, 600);
  report.sync1 = press();
  await at({ x: -106, z: 37.5 }, 600);
  report.syncPrompt = await prompt();
  report.sync2 = press();
  await delay(900);
  report.stageAfterRepair = objective().stage;

  await at({ x: -100, z: 37 });
  report.uplinkPrompt = await prompt();
  report.uplink = press();
  await delay(2500);
  await shot('07-uplink-laeuft');
  await tab('08-overlay-uplink');
  mission.structures.damage('mast', 10000, mission.tick);
  await delay(1500);
  await shot('09-mast-ausgefallen');
  await at({ x: -100, z: 35.5 });
  report.mastPrompt = await prompt();
  report.mastRepair = press();
  await delay(7000);
  report.afterRepair = mission.snapshot().structures?.[0];
  report.uplinkTask = objective().tasks?.[0];
  await shot('10-nach-reparatur');
  report.errors = errors;
} finally {
  console.log(JSON.stringify(report, null, 2));
  if (current && report.errors === undefined) await current.screenshot({ path: join(output, 'error.png') }).catch(() => {});
  await browser?.close();
  await web?.close();
  await server.gracefullyShutdown(false).catch(() => {});
  process.exit(0);
}
