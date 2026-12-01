// Messung des Missionsstarts: Framezeiten, Shader-Kompilierungen, synchrone GL-Wartezeiten sowie Textur- und
// Puffer-Uploads je Frame, von der Titelseite über Auftragswahl, Drop und Landung bis 20 s am Boden. Jeder weitere
// Planet in der Liste ist ein weiterer Einsatz im selben Tab (warme Caches). Siehe docs/SHADER_WARMUP.md.
//
// PLAYWRIGHT_MODULE=… node --conditions=development scripts/perf-mission-start.mjs [out.json] [planet,planet2] [quality]
// Vorher: npm run build -w @freefall/shared. ANGLE=gl (Standard) rendert auf der echten GPU, ANGLE=swiftshader in Software.
// HEADED=1 öffnet ein sichtbares Fenster.
//
// Kalter Start wie beim ersten Spiel: frisches Browserprofil, Chromes GPU-Programmcache auf der Platte und Mesas
// Shader-Cache sind abgeschaltet. Das Titelvideo wird blockiert: es bringt den GPU-Prozess im Headless-Betrieb mit
// ANGLE/GL zum Absturz, und nach dem Kontextverlust kompiliert three.js alles noch einmal (verfälscht die Messung).
import { writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { matchMaker } from '@colyseus/core';
import { build, preview } from 'vite';
import { BODENBRUCH_ROOM, PROCEDURAL_CONTRACT_ID, LEGACY_PLANET_ALIASES } from '@freefall/shared';
import { startServer } from '../apps/server/src/server.ts';
import { AccountService } from '../apps/server/src/accounts/AccountService.ts';
import { AccountStore } from '../apps/server/src/accounts/AccountStore.ts';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const out = process.argv[2];
const planets = (process.argv[3] ?? 'green-plains,green-plains').split(',');
const quality = process.argv[4] ?? 'high';
const angle = process.env.ANGLE || 'gl';
const outDir = await mkdtemp(join(tmpdir(), 'freefall-mission-start-'));
const server = await startServer(0, '127.0.0.1', false, { accounts: new AccountService(new AccountStore(':memory:')) });
const url = 'http://127.0.0.1:' + server.transport.server.address().port;
let web, browser, page;
const errors = [];
const marks = [];
const mark = (label) => { marks.push({ t: performance.timeOrigin + performance.now(), label }); console.log('  ·', label); };
const phaseAt = (t) => { let label = ''; for (const m of marks) if (m.t <= t) label = m.label; return label; };

async function until(predicate, label, ms = 20000) {
  const deadline = performance.now() + ms;
  while (!(await predicate())) {
    if (performance.now() > deadline) throw new Error('Zeitlimit: ' + label);
    await delay(15);
  }
}

/** Läuft im Browser vor dem Spiel: zählt GL-Aufrufe je Frame und hält jedes gelinkte Programm fest. */
function instrument(quality) {
  localStorage.setItem('freefall.graphicsQuality', quality);
  const frames = [], links = [], slow = [], texts = {};
  const c = { link: 0, syncMs: 0, tex: 0, texBytes: 0, texMs: 0, mipMs: 0, bufBytes: 0, bufMs: 0 };
  const sources = new WeakMap(), attached = new WeakMap(), names = new WeakMap();
  const proto = WebGL2RenderingContext.prototype;
  const wrap = (name, before, timed) => {
    const original = proto[name];
    proto[name] = function (...args) {
      if (before) before(args);
      if (!timed) return original.apply(this, args);
      const start = performance.now();
      try { return original.apply(this, args); } finally {
        const ms = performance.now() - start;
        c[timed] += ms;
        if (ms > 3) slow.push({ t: performance.timeOrigin + start, call: name, ms, program: names.get(args[0]) });
      }
    };
  };
  wrap('shaderSource', ([shader, source]) => sources.set(shader, source));
  wrap('attachShader', ([program, shader]) => attached.set(program, [...(attached.get(program) ?? []), shader]));
  const hash = (text) => { let h = 2166136261; for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619); return (h >>> 0).toString(16); };
  wrap('linkProgram', ([program]) => {
    c.link++;
    const [vs = '', fs = ''] = (attached.get(program) ?? []).map((shader) => sources.get(shader) ?? '');
    const key = hash(vs + '\n----\n' + fs);
    const name = /#define SHADER_NAME (.+)/.exec(vs + fs)?.[1]?.trim() || /#define SHADER_TYPE (.+)/.exec(vs + fs)?.[1]?.trim() || 'raw';
    texts[key] ??= { vs, fs };
    names.set(program, name);
    links.push({ t: performance.timeOrigin + performance.now(), key, name });
  });
  // Diese Aufrufe warten, bis der GPU-Prozess alles Vorherige abgearbeitet hat (z. B. eine laufende Kompilierung).
  for (const name of ['getProgramParameter', 'getShaderParameter', 'getProgramInfoLog', 'getShaderInfoLog', 'getActiveUniform',
    'getUniformLocation', 'getAttribLocation', 'getActiveAttrib', 'getUniformBlockIndex']) wrap(name, undefined, 'syncMs');
  const bytes = (args) => {
    for (const arg of args) if (arg && typeof arg === 'object') {
      if (ArrayBuffer.isView(arg)) return arg.byteLength;
      if ('width' in arg && 'height' in arg) return arg.width * arg.height * 4;
    }
    return 0;
  };
  for (const name of ['texImage2D', 'texSubImage2D', 'texImage3D', 'texSubImage3D', 'compressedTexImage2D'])
    wrap(name, (args) => { c.tex++; c.texBytes += bytes(args); }, 'texMs');
  wrap('generateMipmap', undefined, 'mipMs');
  for (const name of ['bufferData', 'bufferSubData'])
    wrap(name, ([, data]) => { c.bufBytes += typeof data === 'number' ? data : data?.byteLength ?? 0; }, 'bufMs');
  const native = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = (callback) => native((ts) => {
    const start = performance.now();
    callback(ts);
    frames.push({ t: performance.timeOrigin + ts, work: performance.now() - start, ...c });
    for (const key in c) c[key] = 0;
  });
  window.__perf = { stop: () => ({ frames, links, slow, texts }) };
}

try {
  process.env.VITE_FREEFALL_SERVER = url;
  const config = { root: fileURLToPath(new URL('../apps/client', import.meta.url)), build: { outDir, minify: false }, logLevel: 'error' };
  await build(config);
  web = await preview({ ...config, preview: { host: '127.0.0.1', port: 0, strictPort: true } });
  browser = await chromium.launch({ chromiumSandbox: false, headless: !process.env.HEADED,
    env: { ...process.env, MESA_SHADER_CACHE_DISABLE: 'true' },
    args: ['--use-gl=angle', '--use-angle=' + angle, '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader',
      '--disable-gpu-shader-disk-cache', '--autoplay-policy=no-user-gesture-required'] });
  const context = await browser.newContext({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 });
  await context.addInitScript(instrument, quality);
  page = await context.newPage();
  if (angle === 'gl') await page.route('**/*.mp4', (route) => route.abort());
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (entry) => {
    if (entry.type() === 'error' || /THREE|WebGL|CONTEXT_LOST/.test(entry.text())) errors.push(phaseAt(Infinity) + ' ' + entry.type() + ': ' + entry.text().slice(0, 300));
  });
  mark('title');
  await page.goto('http://127.0.0.1:' + web.httpServer.address().port);
  await page.locator('canvas').first().waitFor();
  const gpu = await page.evaluate(() => {
    const gl = document.querySelector('canvas').getContext('webgl2');
    const info = gl?.getExtension('WEBGL_debug_renderer_info');
    return { renderer: info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : 'unknown', parallel: Boolean(gl?.getExtension('KHR_parallel_shader_compile')) };
  });
  console.log('Chromium', browser.version(), '·', gpu.renderer, '· Qualität', quality, '· KHR_parallel_shader_compile', gpu.parallel);
  await page.getByLabel('Operatorname').fill('Messcrew');
  await page.getByLabel('Passwort').fill('geheimes-passwort-1');
  await page.getByRole('button', { name: 'Anmelden' }).click();
  await page.getByRole('button', { name: 'Operator anlegen' }).click();
  await page.getByRole('button', { name: 'Weiter zur Einsatzleitstelle' }).click();
  mark('room');
  await page.getByRole('button', { name: 'Raum erstellen', exact: true }).click();
  let found;
  await until(async () => (found = (await matchMaker.query({ name: BODENBRUCH_ROOM }))[0]), 'Raum');
  const mission = matchMaker.getLocalRoomById(found.roomId).arena;
  await until(() => mission.players[0], 'Operator');
  const operator = mission.players[0];
  await page.locator('.in-game').waitFor();
  await delay(6000);
  for (const [index, planetId] of planets.entries()) {
    const run = index + 1;
    Object.assign(operator, { x: 0, z: 3, protectedUntil: Infinity });
    mark(run + ':select ' + planetId);
    if (!mission.select(operator.id, { planetId: LEGACY_PLANET_ALIASES.get(planetId) ?? planetId, missionId: PROCEDURAL_CONTRACT_ID, difficultyId: 'normal', seed: 11 + index,
      worldSeed: 4242 + index * 17, timeOfDay: 'day' }, true)) throw new Error('Auswahl');
    await delay(6000);
    mark(run + ':deploy');
    if (!mission.debug(operator.id, 'deploy')) throw new Error('Deploy');
    let phase = '';
    const watch = setInterval(() => {
      const now = mission.state + '/' + mission.phase;
      if (now !== phase) { phase = now; mark(run + ':' + now); }
      operator.protectedUntil = Infinity;
    }, 10);
    await until(() => mission.state === 'ACTIVE_MISSION', 'Landung', 60000);
    // Am Boden: laufen, sprinten, umsehen und feuern, damit Gegner, Details, Wetter und Waffeneffekte ins Bild kommen.
    for (let i = 0; i < 20 * 30; i++) {
      const t = i / 30;
      mission.receiveInput(operator.id, { seq: operator.input.seq + 1, life: operator.life, forward: t > 3 && t < 12 ? 1 : 0, strafe: 0,
        yaw: operator.yaw + (t > 12 ? .02 : 0), pitch: 0, sprint: t > 6 && t < 12, fire: t > 14 && t < 16 });
      await delay(1000 / 30);
    }
    clearInterval(watch);
    mark(run + ':end');
    mission.pendingEvents = [];
    mission.reset();
    await until(() => mission.state === 'CARRIER_HUB', 'Carrier');
    await delay(4000);
  }
  const { frames, links, slow, texts } = await page.evaluate(() => window.__perf.stop());
  const phases = new Map();
  for (let i = 1; i < frames.length; i++) {
    // Die Frame-Dauer gehört zum Frame, dessen Arbeit sie verursacht hat (die Pause folgt auf den Frame).
    const f = frames[i - 1], dt = frames[i].t - f.t;
    const p = phases.get(phaseAt(f.t)) ?? { frames: 0, over25: 0, over50: 0, over100: 0, maxMs: 0, stallMs: 0, programs: 0, syncMs: 0, texMB: 0, bufMB: 0 };
    p.frames++;
    p.stallMs += Math.max(0, dt - 1000 / 60);
    if (dt > 25) p.over25++;
    if (dt > 50) p.over50++;
    if (dt > 100) p.over100++;
    p.maxMs = Math.max(p.maxMs, dt);
    p.programs += f.link;
    p.syncMs += f.syncMs;
    p.texMB += f.texBytes / 2 ** 20;
    p.bufMB += f.bufBytes / 2 ** 20;
    phases.set(phaseAt(f.t), p);
  }
  const round = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'number' ? +v.toFixed(1) : v]));
  console.log('\nPhase · Frames · über 25/50/100 ms · längster Frame · Zeit über 60 Hz · neue Programme · synchrones Warten · Uploads');
  for (const [phase, p] of phases) console.log(phase.padEnd(32), JSON.stringify(round(p)));
  console.log('\nNeue Programme ab der Auftragswahl:');
  for (const link of links) {
    const phase = phaseAt(link.t);
    if (/^\d+:(?!select)/.test(phase)) console.log(' ', phase.padEnd(32), link.name);
  }
  console.log('\nSynchrones Warten über 20 ms:');
  for (const entry of slow) if (entry.ms > 20 && !/title|room/.test(phaseAt(entry.t))) console.log(' ', phaseAt(entry.t).padEnd(32), entry.call, entry.ms.toFixed(0), 'ms', entry.program ?? '');
  console.log('\nFehler', JSON.stringify(errors.slice(0, 10)));
  if (out) writeFileSync(out, JSON.stringify({ chromium: browser.version(), ...gpu, quality, marks, frames, links, slow, texts, errors }, null, 1));
} catch (error) {
  console.error('Abbruch:', error);
} finally {
  await browser?.close();
  await web?.close();
  await server.gracefullyShutdown(false).catch(() => {});
  await rm(outDir, { recursive: true, force: true });
  process.exit(0);
}
