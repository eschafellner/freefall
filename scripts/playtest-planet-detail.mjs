// Planetengrafik: landet auf jedem Biom und fotografiert Weitblick (LoD), Points of Interest, Fundstücke, Relaisstation
// und Himmel; optional GPU-Zeiten aus der Telemetrie (F2).
// PLAYWRIGHT_MODULE=… FREEFALL_BROWSER_ANGLE=gl node --conditions=development scripts/playtest-planet-detail.mjs [outDir] [planets]
// DETAIL_QUALITY=high|medium|low · DETAIL_PERF=1 · DETAIL_SKIP_BUILD=1 (vorhandenen Build nutzen) · DETAIL_POIS=3
// DETAIL_QUERY=ao=off (Anhang an die Spiel-URL, Vergleichsaufnahmen) · DETAIL_WEATHER=clear (Wetterprofil nach der Landung)
// DETAIL_TIME=06:40 (Ortszeit für Weitblick/Boden) · DETAIL_FIRE=1: Feuerstoß mit Serienaufnahmen (Leuchtspuren aus der Mündung) · DETAIL_DAWN=1: Sonnenaufgang aus dem
// Albatross in die Sonne (Lichtstrahlen nur aus offenem Himmel)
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
const output = process.argv[2] ?? await mkdtemp(join(tmpdir(), 'freefall-detail-'));
const planets = (process.argv[3] ?? 'green-plains,desert,ice,forest').split(',');
const outDir = process.env.DETAIL_DIST ?? await mkdtemp(join(tmpdir(), 'freefall-detail-dist-'));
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
    page.on('console', (entry) => { if (entry.type() === 'error') errors.push(entry.text()); });
    await page.goto(site + (process.env.DETAIL_QUERY ? '/?' + process.env.DETAIL_QUERY : ''));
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
    // DETAIL_TIME=06:40: Ortszeit für Weitblick und Boden (Morgendunst in den Senken).
    if (process.env.DETAIL_TIME) mission.debug(operator.id, 'time:' + process.env.DETAIL_TIME);
    if (process.env.DETAIL_WEATHER && !mission.debug(operator.id, 'weather:' + process.env.DETAIL_WEATHER)) console.log('Wetter unbekannt', process.env.DETAIL_WEATHER);
    if (process.env.DETAIL_FIRE) {
      // Feuerstoß: Leuchtspuren müssen an der Mündung der gehaltenen Waffe beginnen.
      const f = forward();
      visit(lz.x + f.x * 22, lz.z + f.z * 22);
      await delay(1200);
      await page.mouse.down();
      for (let i = 0; i < 14; i++) await page.screenshot({ path: join(output, planetId + '-feuer' + i + '.png') });
      await page.mouse.up();
      await page.mouse.down({ button: 'right' });
      await delay(700);
      await page.mouse.down();
      for (let i = 0; i < 14; i++) await page.screenshot({ path: join(output, planetId + '-feuer-zielen' + i + '.png') });
      await page.mouse.up();
      await page.mouse.up({ button: 'right' });
    }
    if (process.env.DETAIL_DAWN) {
      // Im Albatross stehend in die aufgehende Sonne blicken: Lampen und Rumpf dürfen keine Strahlen werfen.
      for (const [time, spot] of [['06:25', 0], ['06:25', 6], ['06:50', 14], ['09:00', 14]]) {
        mission.debug(operator.id, 'time:' + time);
        visit(lz.x, lz.z + spot);
        await delay(800);
        const [h, m] = time.split(':').map(Number);
        const atmosphere = WORLD_PROFILES.get(planetId).atmosphere;
        const sun = new SkyClock().set(atmosphere, h + m / 60, atmosphere.night).sun;
        const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
        const yaw = wrap(Math.atan2(sun.x, -sun.z) - operator.yaw), pitch = Math.asin(sun.y) + .1 - (operator.pitch ?? -.12);
        await look(yaw / .00235, -pitch / .00235);
        await shot('morgen-' + time.replace(':', '') + '-' + spot, 1500);
        await look(-yaw / .00235, pitch / .00235);
      }
      mission.debug(operator.id, 'time:10:00');
    }
    if (process.env.DETAIL_ONLY_FIRE) { await context.close(); continue; }
    // Weitblick vor dem Landeplatz: Gelände, Felsen, Bäume, Mid-Props auf Entfernung.
    { const f = forward(); visit(lz.x + f.x * 22, lz.z + f.z * 22); }
    await shot('weit', 2500);
    await look(0, -90);
    await shot('weit-hoch', 800);
    await look(0, 90);
    // Boden aus der Nähe: Texturauflösung und Nahdetail.
    await look(0, 260);
    await shot('boden', 800);
    await look(0, -260);
    if (process.env.DETAIL_ONLY_GROUND) { await context.close(); continue; }
    const world = mission.surface;
    const points = [...world.pointsOfInterest].sort((a, b) => Number(b.prominent) - Number(a.prominent));
    for (const poi of points.slice(0, Number(process.env.DETAIL_POIS ?? 3))) {
      const f = forward(), distance = poi.radius + 6;
      visit(poi.x - f.x * distance, poi.z - f.z * distance);
      await shot('poi-' + poi.kind, 2200);
    }
    const pickups = mission.pickupSystem.snapshot();
    for (const kind of ['tissue', 'artifact', 'rock']) {
      const item = pickups.find((pickup) => pickup.kind === kind);
      if (!item) continue;
      const f = forward();
      visit(item.x - f.x * 1.7, item.z - f.z * 1.7);
      await look(0, 120);
      await shot('fund-' + kind, 1200);
      await look(0, -120);
    }
    const relay = mission.definition.objectives.find((objective) => objective.kind === 'staged' && objective.site?.layout === 'relay');
    if (relay) {
      const f = forward();
      visit(relay.x - f.x * 16, relay.z - f.z * 16);
      await look(0, -60);
      await shot('relais', 2200);
      await look(0, 60);
    }
    // Himmel mit Fliegern: Rundblick leicht nach oben.
    visit(0, 3);
    await look(0, -200);
    for (let i = 0; i < 3; i++) {
      await shot('himmel' + i, 900);
      await look(1337 / 1.5, 0);
    }
    if (process.env.DETAIL_PERF) {
      // GPU-Zeiten erst am Ende, damit die Telemetrie die Aufnahmen nicht verdeckt.
      await page.keyboard.press('F2');
      await look(0, 200);
      { const f = forward(); visit(lz.x + f.x * 22, lz.z + f.z * 22); }
      await delay(1500);
      await gpu('weit');
      const poi = points[0], f = forward();
      visit(poi.x - f.x * (poi.radius + 6), poi.z - f.z * (poi.radius + 6));
      await delay(1500);
      await gpu('poi-' + poi.kind);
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
