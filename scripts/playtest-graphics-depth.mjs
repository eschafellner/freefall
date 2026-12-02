// Grafiktiefe: Schattenkaskaden, Umgebungsverdeckung, Blattkarten, Fußspuren, Einschlagspuren (Ruß, Schwarmblut).
// Landet auf jedem Biom bei klarem Himmel und fotografiert gezielt: Weitblick quer zur Sonne (ferne Schatten), PoI aus
// der Nähe (Verdeckung an Kontaktstellen), Baumkrone von unten, eigene Spuren nach Laufen und Hechtsprung (Schnee/Sand),
// Granatenruß und erlegte Schaben.
// PLAYWRIGHT_MODULE=… FREEFALL_BROWSER_ANGLE=gl node --conditions=development scripts/playtest-graphics-depth.mjs [outDir] [planets]
// DETAIL_QUALITY=high|medium|low · DETAIL_QUERY=ao=off&cascade=off (Vergleich) · DEPTH_TIME=15:30 · DETAIL_PERF=1
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { matchMaker } from '@colyseus/core';
import { build, preview } from 'vite';
import { BODENBRUCH_ROOM, PROCEDURAL_CONTRACT_ID, LEGACY_PLANET_ALIASES, WORLD_PROFILES, groundHeight as heightAt } from '@freefall/shared';
import { SkyClock } from '../apps/client/src/rendering/environment/DayCycle.ts';
import { clearMoves } from '../apps/server/src/simulation/Player.ts';
import { startServer } from '../apps/server/src/server.ts';
import { AccountService } from '../apps/server/src/accounts/AccountService.ts';
import { AccountStore } from '../apps/server/src/accounts/AccountStore.ts';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const angle = process.env.FREEFALL_BROWSER_ANGLE ?? 'swiftshader';
const output = process.argv[2] ?? await mkdtemp(join(tmpdir(), 'freefall-depth-'));
const planets = (process.argv[3] ?? 'green-plains,forest,ice,desert').split(',');
const CLEAR = { 'green-plains': 'clear', forest: 'forest-calm', ice: 'clear-cold', desert: 'dry-clear' };
const outDir = process.env.DETAIL_DIST ?? await mkdtemp(join(tmpdir(), 'freefall-depth-dist-'));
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
  if (!process.env.DETAIL_SKIP_BUILD) await build(config);
  web = await preview({ ...config, preview: { host: '127.0.0.1', port: 0, strictPort: true } });
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE, chromiumSandbox: false,
    args: ['--use-gl=angle', '--use-angle=' + angle, '--enable-gpu', '--ignore-gpu-blocklist',
      ...(angle === 'swiftshader' ? ['--enable-unsafe-swiftshader'] : [])] });
  const site = 'http://127.0.0.1:' + web.httpServer.address().port;
  for (const [n, planetId] of planets.entries()) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    await context.addInitScript((quality) => localStorage.setItem('freefall.graphicsQuality', quality), process.env.DETAIL_QUALITY ?? 'high');
    // The title video crashes the headless GPU process.
    await context.route('**/*.mp4', (route) => route.abort());
    const errors = [];
    const page = await context.newPage();
    current = page;
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (entry) => {
      if (entry.type() === 'error') errors.push(entry.text());
      if (process.env.DEPTH_CONSOLE && ['error', 'warning'].includes(entry.type())) {
        console.log('[browser]', entry.text().slice(0, 400));
        for (const arg of entry.args()) arg.evaluate((value) => value?.stack).then((stack) => stack && console.log('[stack]', stack)).catch(() => {});
      }
    });
    await page.goto(site);
    await page.getByLabel('Operatorname').fill('Detail' + n);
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
      difficultyId: 'nightmare', seed: 11, worldSeed: 4242, timeOfDay: 'day' }, true)) throw new Error('Auswahl');
    mission.debug(operator.id, 'land');
    await until(() => mission.state === 'ACTIVE_MISSION', 'Landung', 30000);
    await delay(3000);
    mission.director.halt?.(mission.tick);
    const horde = mission.horde;
    const clearHorde = () => { while (horde.count) horde.despawn(horde.active[horde.count - 1]); };
    clearHorde();
    await page.mouse.click(640, 360);
    await delay(400);
    const look = async (dx, dy) => {
      await page.evaluate(([dx, dy]) => {
        const canvas = document.querySelector('canvas');
        for (let i = 0; i < 40; i++) canvas.dispatchEvent(new MouseEvent('mousemove', { movementX: dx / 40, movementY: dy / 40, bubbles: true }));
      }, [dx, dy]);
    };
    const gpu = async (label) => {
      if (!process.env.DETAIL_PERF) return;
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
    const visit = (x, z) => {
      Object.assign(operator, { x, z, protectedUntil: Infinity, life: operator.life + 1 });
      clearMoves(operator);
    };
    const forward = () => ({ x: -Math.sin(operator.yaw), z: -Math.cos(operator.yaw) });
    const shot = async (name, wait = 1500) => {
      clearHorde();
      await delay(wait);
      await page.screenshot({ path: join(output, planetId + '-' + name + '.png') });
    };
    const lz = mission.definition.world.deployment;
    const world = mission.surface;
    mission.debug(operator.id, 'time:' + (process.env.DEPTH_TIME ?? '15:30'));
    mission.debug(operator.id, 'weather:' + (CLEAR[planetId] ?? 'clear'));
    const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
    const hour = (process.env.DEPTH_TIME ?? '15:30').split(':').map(Number);
    const atmosphere = WORLD_PROFILES.get(planetId).atmosphere;
    const sun = new SkyClock().set(atmosphere, hour[0] + hour[1] / 60, atmosphere.night).sun;
    const sunYaw = Math.atan2(sun.x, -sun.z);
    // Blickrichtung setzen: yaw absolut (Vorwärts = sin/−cos), pitch relativ zur Waagrechten (positiv nach oben).
    let heading = 0;
    const face = async (yaw, pitch = -.12) => {
      heading = yaw;
      await look(wrap(yaw - operator.yaw) / .00235, -(pitch - (operator.pitch ?? -.12)) / .00235);
      await delay(250);
    };
    const toward = (x, z, from = operator) => Math.atan2(x - from.x, -(z - from.z));
    const groundAt = (x, z) => { let h = 0; try { h = heightAt(world, x, z); } catch { h = 0; } return h; };

    // 1 · Weitblick quer zur Sonne vom höchsten Punkt nahe der Landezone: ferne Felsen und Bäume werfen Schatten.
    let best = { x: lz.x, z: lz.z, h: -1e9 };
    for (let i = -8; i <= 8; i++) for (let j = -8; j <= 8; j++) {
      const x = lz.x + i * 14, z = lz.z + j * 14;
      if (Math.abs(x) > world.half - 30 || Math.abs(z) > world.half - 30) continue;
      const h = groundAt(x, z);
      if (h > best.h) best = { x, z, h };
    }
    visit(best.x, best.z);
    await delay(800);
    const across = [sunYaw + Math.PI / 2, sunYaw - Math.PI / 2].sort((a, b) => Math.abs(wrap(a - toward(0, 0, best))) - Math.abs(wrap(b - toward(0, 0, best))))[0];
    await face(across, -.1);
    await shot('weit-seite', 2600);
    await face(across + .9, -.08);
    await shot('weit-seite2', 1200);

    // 2 · PoI aus der Nähe, Sonne im Rücken-seitlich.
    const points = [...world.pointsOfInterest].sort((a, b) => Number(b.prominent) - Number(a.prominent));
    for (const poi of points.slice(0, Number(process.env.DETAIL_POIS ?? 2))) {
      const yaw = sunYaw + Math.PI + .6, distance = poi.radius + 3.5;
      visit(poi.x - Math.sin(yaw) * distance, poi.z + Math.cos(yaw) * distance);
      await delay(600);
      await face(toward(poi.x, poi.z), -.3);
      await shot('poi-' + poi.kind, 1800);
    }

    // 3 · Baumkrone von unten und von der Seite.
    const trees = world.obstacles.filter((o) => o.kind === 'tree');
    if (trees.length) {
      const tree = trees.slice().sort((a, b) => Math.hypot(a.x - lz.x, a.z - lz.z) - Math.hypot(b.x - lz.x, b.z - lz.z))[0];
      const yaw = sunYaw + 2.2;
      visit(tree.x - Math.sin(yaw) * 9, tree.z + Math.cos(yaw) * 9);
      await delay(600);
      await face(toward(tree.x, tree.z), .32);
      await shot('krone', 1600);
      visit(tree.x - Math.sin(yaw) * 4, tree.z + Math.cos(yaw) * 4);
      await delay(600);
      await face(toward(tree.x, tree.z), .75);
      await shot('krone-unten', 1400);
    }

    // 4 · Spuren: laufen, Hechtsprung, kriechen, aufstehen, umdrehen.
    {
      const start = { x: lz.x + 14, z: lz.z + 14 };
      visit(start.x, start.z);
      await delay(700);
      await face(sunYaw + Math.PI / 2, -.12);
      await page.keyboard.down('KeyW');
      await delay(2600);
      await page.keyboard.press('KeyX');
      await delay(900);
      await delay(1300);
      await page.keyboard.up('KeyW');
      await page.keyboard.press('Space');
      await delay(1500);
      await face(heading + Math.PI, -.5);
      await shot('spuren', 900);
    }

    // 5 · Einschläge: Granate, dann Schaben vor dem Operator erlegen.
    {
      const start = { x: lz.x - 16, z: lz.z + 10 };
      visit(start.x, start.z);
      await delay(700);
      await face(sunYaw + Math.PI * .5, -.05);
      await page.keyboard.press('KeyG');
      await delay(3500);
      const along = heading, f = { x: Math.sin(along), z: -Math.cos(along) };
      for (const [ahead, side] of [[9, -1.2], [10, 1.4], [8, .2]]) horde.spawn(operator.x + f.x * ahead - f.z * side, operator.z + f.z * ahead + f.x * side, 0);
      await delay(400);
      await face(along, -.2);
      await page.mouse.down();
      await delay(2200);
      await page.mouse.up();
      await delay(1200);
      await face(along, -.42);
      await shot('einschlag', 400);
    }

    if (process.env.DETAIL_PERF) {
      await page.keyboard.press('F2');
      visit(best.x, best.z);
      await delay(600);
      await face(across, -.1);
      await delay(1500);
      await gpu('weit-seite');
      const poi = points[0], yaw = sunYaw + Math.PI + .6;
      visit(poi.x - Math.sin(yaw) * (poi.radius + 3.5), poi.z + Math.cos(yaw) * (poi.radius + 3.5));
      await delay(600);
      await face(toward(poi.x, poi.z), -.3);
      await delay(1500);
      await gpu('poi-nah');
      if (trees.length) {
        const tree = trees[0];
        visit(tree.x - 9, tree.z);
        await delay(600);
        await face(toward(tree.x, tree.z), .3);
        await delay(1500);
        await gpu('krone');
      }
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
