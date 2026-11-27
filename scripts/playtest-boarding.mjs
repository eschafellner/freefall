// Boarding-Ablauf an der Missionskonsole: Auftrag wählen, Boarding freigeben (direkt zurück ins Spiel, kein Raummenü),
// Ausrüstung während des Boardings öffnen, im Albatross bereit melden, Konsole erneut öffnen und das Boarding abbrechen.
// PLAYWRIGHT_MODULE=… node --conditions=development scripts/playtest-boarding.mjs [outputDir]
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { matchMaker } from '@colyseus/core';
import { build, preview } from 'vite';
import { BODENBRUCH_ROOM, CARRIER_ROOMS, CARRIER_SHIP } from '@freefall/shared';
import { startServer } from '../apps/server/src/server.ts';
import { AccountService } from '../apps/server/src/accounts/AccountService.ts';
import { AccountStore } from '../apps/server/src/accounts/AccountStore.ts';
import { clearMoves } from '../apps/server/src/simulation/Player.ts';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const output = process.argv[2] ?? await mkdtemp(join(tmpdir(), 'freefall-boarding-'));
const outDir = await mkdtemp(join(tmpdir(), 'freefall-boarding-dist-'));
console.log('Aufnahmen', output);
const server = await startServer(0, '127.0.0.1', false, { accounts: new AccountService(new AccountStore(':memory:')) });
const url = 'http://127.0.0.1:' + server.transport.server.address().port;
let web, browser, page;
const errors = [];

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
  browser = await chromium.launch({ chromiumSandbox: false,
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });
  page = await (await browser.newContext({ viewport: { width: 1600, height: 900 } })).newPage();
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
  await page.locator('.in-game').waitFor();
  let found;
  await until(async () => (found = (await matchMaker.query({ name: BODENBRUCH_ROOM }))[0]), 'Raum');
  const mission = matchMaker.getLocalRoomById(found.roomId).arena;
  await until(() => mission.players[0], 'Operator');
  const operator = mission.players[0];
  const place = async (x, z, yaw) => {
    Object.assign(operator, { x, z, yaw, protectedUntil: Infinity, life: operator.life + 1 });
    clearMoves(operator);
    await delay(900);
  };
  await place(0, 3.5, Math.PI);
  await page.getByText('Missionskonsole öffnen').waitFor();
  await page.keyboard.press('KeyE');
  await page.getByRole('button', { name: /Auftrag erzeugen|Auftrag auswählen/ }).first().click();
  await page.getByRole('button', { name: /Boarding freigeben/ }).waitFor();
  await shot('01-console-plan');
  await page.getByRole('button', { name: /Boarding freigeben/ }).click();
  await until(() => mission.state === 'BOARDING', 'BOARDING');
  await page.locator('.in-game').waitFor();
  await delay(1200);
  if (await page.locator('.terminal').count()) throw new Error('Nach der Freigabe ist noch ein Terminal offen');
  if (await page.getByRole('button', { name: /Carrier betreten/ }).count()) throw new Error('Dritte Bestätigung sichtbar');
  console.log('nach Freigabe direkt im Spiel, state', mission.state);
  await shot('02-boarding-im-spiel');
  const locker = CARRIER_ROOMS.find(({ label }) => label === 'AUSRÜSTUNG');
  await place(locker.x, locker.z, -Math.PI / 2);
  await page.getByText('Ausrüstung öffnen').waitFor();
  await page.keyboard.press('KeyE');
  await page.getByRole('heading', { name: 'Ausrüstung' }).waitFor();
  await delay(500);
  await shot('02b-ausruestung-boarding');
  await page.keyboard.press('KeyE');
  await page.locator('.terminal').waitFor({ state: 'detached' });
  await page.locator('.in-game').waitFor();
  console.log('Ausrüstung während des Boardings geöffnet und geschlossen');
  await place(CARRIER_SHIP.x, CARRIER_SHIP.z + 1, Math.PI);
  await page.locator('.interact-hint', { hasText: 'Bereit melden' }).waitFor();
  await page.keyboard.press('KeyE');
  await until(() => mission.snapshot(false).operators.some(({ ready }) => ready), 'Bereit');
  console.log('im Albatross bereit gemeldet');
  await place(0, 3.5, Math.PI);
  await page.getByText('Missionskonsole öffnen').waitFor();
  await page.keyboard.press('KeyE');
  await page.getByRole('button', { name: 'Boarding abbrechen' }).waitFor();
  await shot('03-console-boarding');
  await page.getByRole('button', { name: 'Boarding abbrechen' }).click();
  await until(() => mission.state === 'MISSION_SELECTION', 'MISSION_SELECTION');
  await page.getByRole('button', { name: /Boarding freigeben/ }).waitFor();
  console.log('abgebrochen, state', mission.state);
  await shot('04-console-nach-abbruch');
  await page.keyboard.press('KeyE');
  await page.locator('.terminal').waitFor({ state: 'detached' });
  await page.locator('.in-game').waitFor();
  console.log('OK');
  console.log('errors', JSON.stringify(errors.slice(0, 10)));
} catch (error) {
  console.error('Abbruch:', error);
  await page?.screenshot({ path: join(output, 'zz-abort.png') }).catch(() => {});
  console.error('buttons', await page?.getByRole('button').allInnerTexts().catch(() => []));
} finally {
  await browser?.close();
  await web?.close();
  await server.gracefullyShutdown(false).catch(() => {});
  process.exit(0);
}
