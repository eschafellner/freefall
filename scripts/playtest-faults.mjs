// Browser check of the relay faults Datensperre and Unterhöhlt and of the creep around a burrow (Operation Bodenbruch, Schwer).
// PLAYWRIGHT_MODULE=… node --conditions=development scripts/playtest-faults.mjs [outputDir]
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
const output = process.argv[2] ?? await mkdtemp(join(tmpdir(), 'freefall-faults-'));
const outDir = await mkdtemp(join(tmpdir(), 'freefall-faults-dist-'));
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
    const at = async (point, wait = 1200) => {
    Object.assign(operator, { x: point.x, z: point.z, y: 0, protectedUntil: Infinity, life: operator.life + 1 });
    clearMoves(operator);
    await delay(wait);
  };
  const press = () => { mission.lastInteraction?.delete?.(operator); return mission.interact(operator.id); };
  const state = (id) => mission.snapshot().objectives.find((entry) => entry.id === id);
  const alerts = async () => (await page.locator('.alert-stack, .field-alerts, [class*=alert]').allTextContents()).join(' | ');
  const [alpha, bravo] = BODENBRUCH.objectives;
  const A = relayCompound(alpha, alpha.site.turn), B = relayCompound(bravo, bravo.site.turn);
  // Schwer für die Zielstufen (der Raum startet auf Normal): die Stufenlogik liest die Schwierigkeit beim Stufenwechsel.
  for (const runtime of Reflect.get(Reflect.get(mission, 'objectives'), 'staged').values()) Reflect.get(runtime, 'services').difficultyLevel = 4;
  // Alpha per Debug abschließen, damit Bravo frei wird.
  await at(A.console);
  report.alphaDiagnose = press();
  for (let i = 0; i < 3 && state('alpha').state !== 'complete'; i++) { mission.debug(operator.id, 'objective-stage'); await delay(200); }
  report.alpha = state('alpha').state;
  await at(B.console);
  report.bravoDiagnose = press();
  await delay(800);
  report.bravo = state('bravo');
  const card = mission.snapshot().carryItems?.find(({ kind }) => kind === 'code-card');
  report.card = card;
  if (card) {
    await at({ x: card.x - 40, z: card.z });
    report.signalFar = await alerts();
    await shot('01-signalpeiler-fern');
    await at({ x: card.x - 6, z: card.z });
    report.signalNear = await alerts();
    await stand(card, 5, 2000);
    await shot('02-codekarte-fundort');
    await at(card);
    report.pickUp = press();
    await delay(600);
    report.carry = operator.carry;
    report.slot = operator.equipment.slot;
    await at(B.console);
    report.readIn = press();
    await delay(600);
    report.datalock = state('bravo').tasks?.find(({ id }) => id === 'datalock');
  }
  // Unterhöhlt: Keimnest unter Alpha, dann Wachstum zum Bau mit Kriechgeflecht.
  const director = Reflect.get(mission, 'director');
  const seed = director.emerge(A.nest, mission.tick);
  await delay(3500);
  await stand(A.nest, 12, 1500);
  await shot('03-unterhoehlt-keim');
  seed.growsAt = mission.tick + 1;
  await delay(600);
  seed.growsAt = mission.tick + 1;
  await delay(1200);
  report.grown = seed.stage;
  seed.spawnBudget = 0;
  await stand(A.nest, 16, 9000);
  await shot('04-kriechgeflecht');
  // Ohne Gegner und aus der Nähe: das Geflecht unter den Füßen des Operators.
  const horde = mission.horde;
  while (horde.count) horde.despawn(horde.active[horde.count - 1]);
  await stand(A.nest, 7, 1500);
  while (horde.count) horde.despawn(horde.active[horde.count - 1]);
  await delay(300);
  await shot('04b-kriechgeflecht-nah');
  report.creepAlert = await page.locator('.field-alerts').innerText().catch((error) => String(error));
  await page.keyboard.down('Tab');
  await delay(500);
  await shot('04d-karte-geflecht');
  report.mapCreep = await page.locator('.map-creep circle').count();
  await page.keyboard.up('Tab');
  // Hörtest in den Audio-Einstellungen des Pausenmenüs.
  try {
    await page.keyboard.press('Escape');
    const audition = page.getByRole('button', { name: /Zielklänge anhören/ });
    await audition.first().click({ timeout: 4000 });
    await delay(800);
    report.audition = await page.locator('.audio-audition').first().innerText();
    await shot('04e-hoertest');
  } catch (error) { report.audition = String(error).slice(0, 300); }
  await stand({ x: A.nest.x + 14, z: A.nest.z + 14 }, 0, 300);
  await stand(A.nest, 11, 1500);
  while (horde.count) horde.despawn(horde.active[horde.count - 1]);
  await delay(300);
  await shot('04c-kriechgeflecht-seite');
  report.creep = Reflect.get(mission, 'creep');
  director.nests.destroy(seed, mission.tick, operator.id);
  await delay(2000);
  await shot('05-geflecht-welkt');
  report.errors = errors;
} finally {
  console.log(JSON.stringify(report, null, 2));
  if (current && report.errors === undefined) await current.screenshot({ path: join(output, 'error.png') }).catch(() => {});
  await browser?.close();
  await web?.close();
  await server.gracefullyShutdown(false).catch(() => {});
  process.exit(0);
}
