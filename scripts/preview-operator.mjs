// Vergleichsbilder aller Rüstungen nebeneinander, ohne Spielserver (Maßstab für neue Rüstungen, siehe
// docs/OPERATOR_MODELL.md, „Bauplan: neue Rüstung“). Pro Lauf: Aufstellung von vorn, Dreiviertel, Seite und hinten,
// kniend (vorn, Seite, im Anschlag),
// dazu je Rüstung Helm und Hände in Nahaufnahme; mit --night alles zusätzlich bei Nacht.
//
// PLAYWRIGHT_MODULE=… node --conditions=development scripts/preview-operator.mjs [Ausgabeordner]
//   [--armors=fr7,kr12]   nur diese Rüstungen (Standard: alle aus dem Katalog außer Häftlingen)
//   [--convicts]          Häftlingslooks anhängen
//   [--pack=funk]         Rucksack für alle Looks
//   [--night]             zusätzlich Nachtbeleuchtung
//   [--no-closeups]       nur die Aufstellungen
import { mkdir, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const args = process.argv.slice(2);
const flag = (name) => args.includes('--' + name);
const option = (name) => args.find((arg) => arg.startsWith('--' + name + '='))?.slice(name.length + 3);
const output = args.find((arg) => !arg.startsWith('--')) ?? await mkdtemp(join(tmpdir(), 'freefall-preview-'));
await mkdir(output, { recursive: true });
const setup = { armors: option('armors')?.split(','), convicts: flag('convicts'), pack: option('pack') ?? 'funk' };
const lighting = flag('night') ? [false, true] : [false];

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = fileURLToPath(new URL('./preview-operator', import.meta.url));
const server = await createServer({
  root, configFile: false, logLevel: 'error',
  server: { host: '127.0.0.1', port: 0, fs: { allow: [fileURLToPath(new URL('..', import.meta.url))] } },
  resolve: { conditions: ['development'] },
});
await server.listen();
const browser = await chromium.launch({ chromiumSandbox: false,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });
const errors = [];
const files = [];
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (entry) => { if (entry.type() === 'error') errors.push(entry.text()); });
  await page.goto('http://127.0.0.1:' + server.httpServer.address().port + '/index.html');
  await page.waitForFunction(() => window.ready, null, { timeout: 120000 });
  const names = await page.evaluate((options) => window.preview.setup(options), setup);
  console.log('Looks', names.join(', '));
  const save = async (name) => {
    const path = join(output, name + '.png');
    await page.locator('#c').screenshot({ path });
    files.push(path);
  };
  const views = [['vorn', 0], ['dreiviertel', -Math.PI / 4], ['seite', -Math.PI / 2], ['hinten', Math.PI],
    ['kniend-vorn', 0, { kneel: true }], ['kniend-seite', -Math.PI / 2, { kneel: true }],
    ['kniend-anschlag', -Math.PI / 4, { kneel: true, aim: true }]];
  for (const night of lighting) {
    const suffix = night ? '-nacht' : '';
    for (const [name, turn, pose] of views) {
      await page.evaluate(([t, n, p]) => window.preview.lineup(t, n, p), [turn, night, pose ?? {}]);
      await save('aufstellung-' + name + suffix);
    }
    if (flag('no-closeups')) continue;
    for (const [i, look] of names.entries()) for (const part of ['helmet', 'hands']) {
      await page.evaluate(([index, p, n]) => window.preview.closeUp(index, p, n), [i, part, night]);
      await save(look.replace(/[|]/g, '_') + '-' + (part === 'helmet' ? 'helm' : 'haende') + suffix);
    }
  }
} finally {
  await browser.close();
  await server.close();
}
console.log('Bilder', output);
for (const path of files) console.log(' ', path);
if (errors.length) {
  console.error('Fehler im Browser:', errors);
  process.exit(1);
}
