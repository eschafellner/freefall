// Tag-Nacht-Wechsel: landet auf jedem Planeten und fotografiert Boden- und Himmelsansichten zu mehreren Ortszeiten.
// PLAYWRIGHT_MODULE=… FREEFALL_BROWSER_ANGLE=gl node --conditions=development scripts/playtest-daycycle.mjs [outDir] [planets] [hours]
// DAYCYCLE_WEATHER=clear (Wetterlage, 2 s Übergang) · DAYCYCLE_VIEWS=ground,sky,back,sun,around · DAYCYCLE_PERF=1 (GPU-Zeit aus F2) · DAYCYCLE_QUALITY=medium · DAYCYCLE_PRESET=overcast-day
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { matchMaker } from '@colyseus/core';
import { build, preview } from 'vite';
import { BODENBRUCH_ROOM, PROCEDURAL_CONTRACT_ID, LEGACY_PLANET_ALIASES, WORLD_PROFILES } from '@freefall/shared';
import { SkyClock } from '../apps/client/src/rendering/environment/DayCycle.ts';
import { clearMoves } from '../apps/server/src/simulation/Player.ts';
import { startServer } from '../apps/server/src/server.ts';
import { AccountService } from '../apps/server/src/accounts/AccountService.ts';
import { AccountStore } from '../apps/server/src/accounts/AccountStore.ts';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const angle = process.env.FREEFALL_BROWSER_ANGLE ?? 'swiftshader';
const output = process.argv[2] ?? await mkdtemp(join(tmpdir(), 'freefall-daycycle-'));
const planets = (process.argv[3] ?? 'green-plains,desert,ice,forest').split(',');
const hours = (process.argv[4] ?? '6:20,9:00,17:40,18:25,19:10,23:00').split(',');
const views = (process.env.DAYCYCLE_VIEWS ?? 'ground,sky,back').split(',');
const outDir = await mkdtemp(join(tmpdir(), 'freefall-daycycle-dist-'));
console.log('Aufnahmen', output);
const store = new AccountStore(':memory:');
const server = await startServer(0, '127.0.0.1', false, { accounts: new AccountService(store) });
const url = 'http://127.0.0.1:' + server.transport.server.address().port;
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
  if (!process.env.DAYCYCLE_SKIP_BUILD) await build(config);
  web = await preview({ ...config, preview: { host: '127.0.0.1', port: 0, strictPort: true } });
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE, chromiumSandbox: false,
    args: ['--use-gl=angle', '--use-angle=' + angle, '--enable-gpu', '--ignore-gpu-blocklist',
      ...(angle === 'swiftshader' ? ['--enable-unsafe-swiftshader'] : [])] });
  const site = 'http://127.0.0.1:' + web.httpServer.address().port;
  for (const [n, planetId] of planets.entries()) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    await context.addInitScript((quality) => localStorage.setItem('freefall.graphicsQuality', quality), process.env.DAYCYCLE_QUALITY ?? 'high');
    // The title video crashes the headless GPU process.
    await context.route('**/*.mp4', (route) => route.abort());
    const errors = [];
    const page = await context.newPage();
    current = page;
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (entry) => { if (entry.type() === 'error') errors.push(entry.text()); });
    await page.goto(site);
    await page.getByLabel('Operatorname').fill('Daycycle' + n);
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
    Object.assign(operator, { x: 0, z: 3 });
    if (!mission.select(operator.id, { planetId: LEGACY_PLANET_ALIASES.get(planetId) ?? planetId, missionId: PROCEDURAL_CONTRACT_ID,
      difficultyId: 'normal', seed: 11, worldSeed: 4242, timeOfDay: process.env.DAYCYCLE_PRESET ?? 'day' }, true)) throw new Error('Auswahl');
    mission.debug(operator.id, 'land');
    await until(() => mission.state === 'ACTIVE_MISSION', 'Landung', 30000);
    await delay(3000);
    mission.director.halt?.(mission.tick);
    const horde = mission.horde;
    while (horde.count) horde.despawn(horde.active[horde.count - 1]);
    const [px, pz] = (process.env.DAYCYCLE_SPOT ?? '30,-40').split(',').map(Number);
    Object.assign(operator, { x: px, z: pz, protectedUntil: Infinity, life: operator.life + 1 });
    clearMoves(operator);
    await page.mouse.click(640, 360);
    await delay(500);
    const locked = await page.evaluate(() => !!document.pointerLockElement);
    if (process.env.DAYCYCLE_PERF) await page.keyboard.press('F2');
    // GPU-Zeit aus der Telemetrie (F2), Mittel über einige Lesungen.
    const gpu = async (label) => {
      if (!process.env.DAYCYCLE_PERF) return;
      const values = [];
      for (let i = 0; i < 8; i++) {
        await delay(400);
        const text = await page.evaluate(() => [...document.querySelectorAll('dt')].find((dt) => dt.textContent === 'CPU / GPU')?.nextElementSibling?.textContent ?? '');
        const [cpu, gpuMs] = text.replace(' ms', '').split('/').map((value) => Number(value.trim()));
        if (Number.isFinite(gpuMs)) values.push([cpu, gpuMs]);
      }
      const mean = (k) => values.length ? (values.reduce((sum, v) => sum + v[k], 0) / values.length).toFixed(2) : '–';
      console.log('perf', planetId, label, 'cpu', mean(0), 'gpu', mean(1));
    };
    console.log(planetId, 'pointer lock', locked);
    // A Schabe and a Jäger in view for readability.
    const look = async (dx, dy) => {
      // Small synthetic pointer-lock deltas (the input ignores large jumps right after locking).
      await page.evaluate(([dx, dy]) => {
        const canvas = document.querySelector('canvas');
        for (let i = 0; i < 40; i++) canvas.dispatchEvent(new MouseEvent('mousemove', { movementX: dx / 40, movementY: dy / 40, bubbles: true }));
      }, [dx, dy]);
    };
    for (const time of hours) {
      if (!mission.debug(operator.id, 'time:' + time)) throw new Error('time ' + time);
      if (process.env.DAYCYCLE_WEATHER && !mission.debug(operator.id, 'weather:' + process.env.DAYCYCLE_WEATHER)) throw new Error('weather');
      while (horde.count) horde.despawn(horde.active[horde.count - 1]);
      const f = { x: -Math.sin(operator.yaw), z: -Math.cos(operator.yaw) };
      for (const [side, ahead, type] of [[1.6, 7, 0], [-2.4, 11, 1]]) {
        const slot = horde.spawn(operator.x + f.x * ahead - f.z * side, operator.z + f.z * ahead + f.x * side, type);
        horde.yaw[slot] = Math.atan2(-f.x, f.z);
      }
      await delay(process.env.DAYCYCLE_WEATHER ? 3000 : 1500);
      const tag = time.replace(':', '');
      if (views.includes('ground')) { await page.screenshot({ path: join(output, planetId + '-' + tag + '-boden.png') }); await gpu(time + ' boden'); }
      if (views.includes('sky')) {
        await look(0, -330);
        await delay(700);
        await page.screenshot({ path: join(output, planetId + '-' + tag + '-himmel.png') });
        await gpu(time + ' himmel');
        await look(0, 330);
      }
      if (views.includes('back')) {
        await look(1337, 0);
        await delay(700);
        await page.screenshot({ path: join(output, planetId + '-' + tag + '-gegen.png') });
        await look(-1337, 0);
      }
      if (views.includes('sun')) {
        // Blick in die Sonne (Lichtstrahlen, Sonnenhof): Richtung aus derselben Himmelsmechanik wie im Client.
        const [h, m = '0'] = time.split(':');
        const atmosphere = WORLD_PROFILES.get(planetId).atmosphere;
        const sun = new SkyClock().set(atmosphere, Number(h) + Number(m) / 60, atmosphere.night).sun;
        const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
        const yaw = wrap(Math.atan2(sun.x, -sun.z) - operator.yaw), pitch = Math.asin(sun.y) + .1 - (operator.pitch ?? -.12);
        await look(yaw / .00235, -pitch / .00235);
        await delay(800);
        await page.screenshot({ path: join(output, planetId + '-' + tag + '-sonne.png') });
        await look(-yaw / .00235, pitch / .00235);
        await delay(300);
      }
      if (views.includes('around')) {
        // Rundblick leicht nach oben: vier Himmelsrichtungen.
        await look(0, -150);
        for (let i = 0; i < 4; i++) {
          await delay(500);
          await page.screenshot({ path: join(output, planetId + '-' + tag + '-rund' + i + '.png') });
          await look(1337 / 2, 0);
        }
        await look(0, 150);
      }
      console.log('shot', planetId, time);
    }
    console.log(planetId, 'errors', JSON.stringify(errors.slice(0, 6)));
    await context.close();
  }
} catch (error) {
  console.error('Abbruch:', error);
  await current?.screenshot({ path: join(output, 'zz-abort.png') }).catch(() => {});
} finally {
  await browser?.close();
  await web?.close();
  await server.gracefullyShutdown(false).catch(() => {});
  process.exit(0);
}
