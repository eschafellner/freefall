// Browser-Aufnahmen der Galaxiekarte: Missionskonsole mit Lagekarte (Galaxie, Sektor, Planetkarte, Auftrag) und Hologramm.
// npm run build -w @freefall/shared && PLAYWRIGHT_MODULE=… node --conditions=development scripts/playtest-galaxy.mjs [outputDir]
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { matchMaker } from '@colyseus/core';
import { build, preview } from 'vite';
import { BODENBRUCH_ROOM } from '@freefall/shared';
import { startServer } from '../apps/server/src/server.ts';
import { AccountService } from '../apps/server/src/accounts/AccountService.ts';
import { AccountStore } from '../apps/server/src/accounts/AccountStore.ts';
import { clearMoves } from '../apps/server/src/simulation/Player.ts';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const output = process.argv[2] ?? await mkdtemp(join(tmpdir(), 'freefall-galaxy-'));
const outDir = await mkdtemp(join(tmpdir(), 'freefall-galaxy-dist-'));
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
  // Hologramm ohne gewählten Planeten: die Galaxie als Scheibe über dem Missionstisch.
  await place(2.6, 7.5, 0);
  await delay(1500);
  await shot('00-hologramm-galaxie');
  await place(1.4, 5, 0);
  await delay(1200);
  await shot('00b-hologramm-galaxie-nah');
  await place(0, 3.5, Math.PI);
  await page.getByText('Missionskonsole öffnen').waitFor();
  await page.keyboard.press('KeyE');
  await page.locator('.galaxy-map').waitFor();
  await delay(800);
  await shot('01-galaxie');
  await page.locator('.galaxy-map').screenshot({ path: join(output, '01b-galaxie-karte.png') });
  // Sektorstufe per Klick auf den Sektor Kessel von Orun (Mitte des Ringsegments).
  await page.getByRole('button', { name: 'Hineinzoomen' }).click();
  await delay(300);
  await shot('02-zoom');
  await page.locator('.galaxy-quick').getByRole('button', { name: 'Orun Prime' }).click();
  await delay(900);
  await shot('03-orun-prime');
  await page.locator('.galaxy-map').screenshot({ path: join(output, '03b-sektor-karte.png') });
  // Planetkarte eines Schwarmplaneten und eines Hinterlandplaneten.
  await page.locator('.galaxy-map .planet.swarm').first().click({ force: true });
  await delay(700);
  await shot('04-schwarmplanet');
  await page.getByRole('button', { name: 'Galaxie' }).click();
  await delay(700);
  await page.locator('.galaxy-map .planet.hinterland[aria-label^="Kordwall"]').dispatchEvent('click');
  await delay(900);
  await shot('05-hinterland');
  await page.locator('.galaxy-quick').getByRole('button', { name: 'Frostwacht' }).click();
  await delay(900);
  await page.getByRole('button', { name: 'Auftrag erzeugen' }).click();
  await until(() => mission.plan, 'Auftrag');
  await delay(1200);
  await shot('06-auftrag-frostwacht');
  await page.getByRole('button', { name: /Zurück an Deck/ }).click();
  await delay(600);
  await place(2.6, 7.5, 0);
  await delay(3500);
  await shot('07-hologramm-frostwacht');
  await place(1.4, 5, 0);
  await delay(1200);
  await shot('07b-hologramm-frostwacht-nah');
  await place(-2.6, 9, 0);
  await delay(1500);
  await shot('08-hologramm-seite');
  console.log('errors', JSON.stringify(errors.slice(0, 10)));
} catch (error) {
  console.error('Abbruch:', error);
  await page?.screenshot({ path: join(output, 'zz-abort.png') }).catch(() => {});
  console.error('errors', JSON.stringify(errors.slice(0, 10)));
} finally {
  await browser?.close();
  await web?.close();
  await server.gracefullyShutdown(false).catch(() => {});
  process.exit(0);
}
