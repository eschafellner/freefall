#!/usr/bin/env node
/**
 * Galaxiekarte: erzeugt packages/shared/src/galaxy/galaxy.json (docs/GALAXIEKARTE.md, Abschnitt 4.5 und 9).
 *
 * Das organische Routennetz wurde einmal mit Seed 42 nach Abschnitt 4.5 erzeugt und als Skizze
 * docs/galaxy/galaxiekarte-entwurf.svg freigegeben. Dieses Skript friert genau diese Skizze ein: Es liest Planetenpositionen,
 * Kontrollzustände und Routen aus der SVG, ordnet Ringe, Bereiche und Sektoren zu und vergibt stabile IDs, Namen und Lorezeilen.
 * Danach wird galaxy.json von Hand gepflegt. Ein zweiter Lauf überschreibt die Datei nur mit --force.
 *
 *   node scripts/galaxy-generate.mjs [--force]
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const target = join(root, 'packages/shared/src/galaxy/galaxy.json');
if (existsSync(target) && !process.argv.includes('--force')) {
  console.error('galaxy.json existiert schon und wird von Hand gepflegt. Mit --force neu erzeugen.');
  process.exit(1);
}
const svg = readFileSync(join(root, 'docs/galaxy/galaxiekarte-entwurf.svg'), 'utf8');
const attr = (element, name) => element.match(new RegExp(' ' + name + '="([^"]*)"'))?.[1];

// Skizze: Zentrum (700, 600), Ring IV bei rund 480 px = Radius 0,92.
const CX = 700, CY = 600, PX_PER_UNIT = 522;
const BIOME_FILL = { '#7fc45a': 'green-plains', '#d9a648': 'desert', '#9fe3f2': 'ice', '#2f7d4a': 'forest' };
const circles = [...svg.matchAll(/<circle[^>]*>/g)].map(([element]) => element)
  .filter((element) => attr(element, 'stroke-width') === '1.8' || (attr(element, 'r') === '10' && BIOME_FILL[attr(element, 'fill')]));
const raw = circles.map((element) => {
  const x = Number(attr(element, 'cx')), y = Number(attr(element, 'cy'));
  const fill = attr(element, 'fill'), stroke = attr(element, 'stroke');
  return { x, y, biome: BIOME_FILL[fill], swarm: stroke === '#ff5a3c' };
});
if (raw.length !== 128) throw new Error('128 Planeten erwartet, gefunden: ' + raw.length);

const AREAS = [
  { id: 'A', name: 'Vesperweite', direction: 'Ost', state: 'swarm', from: -45 },
  { id: 'D', name: 'Ostra-Tiefe', direction: 'Nord', state: 'hinterland', from: 45 },
  { id: 'C', name: 'Solmund-Grenze', direction: 'West', state: 'hinterland', from: 135 },
  { id: 'B', name: 'Harrow-Kette', direction: 'Süd', state: 'hinterland', from: 225 },
];
const SECTOR_NAMES = {
  A1K: 'Aldric', A2K: 'Brem', A1M: 'Kessel von Orun', A2M: 'Saumfeld', A1R: 'Narbenrand', A2R: 'Wucherschlund',
  B1K: 'Lysander', B2K: 'Meridia', B1M: 'Kordon', B2M: 'Pallas', B1R: 'Ferrum', B2R: 'Nachtsee',
  C1K: 'Solmund', C2K: 'Arvel', C1M: 'Kaltwasser', C2M: 'Glutsaum', C1R: 'Weißer Gürtel', C2R: 'Stille Weite',
  D1K: 'Ostra', D2K: 'Vigil', D1M: 'Thalassa', D2M: 'Kronfeld', D1R: 'Tiefrand', D2R: 'Dunkelhof',
};
const START_PLANETS = {
  'green-plains': { name: 'Orun Prime', lore: 'Agrarwelt und Kornkammer der Vesperweite. Die Felder reichen bis an die Schwarmfront.' },
  desert: { name: 'Kessa Dun', lore: 'Bergbauwelt unter drei Sonnen. Ihre Erzzüge versorgen die Werften des Kernrings.' },
  ice: { name: 'Frostwacht', lore: 'Horchposten der Continuance Armed Forces am Rand des Saumfelds.' },
  forest: { name: 'Hainmark', lore: 'Forschungswelt. Hier tauchten die ersten Schwarmproben auf.' },
};
// Namen je Bereich und Band in Reihenfolge Ring, dann Winkel gegen den Uhrzeigersinn. Die Startplaneten sind ausgenommen.
const NAMES = {
  AK: ['Vesper Primus', 'Aldwacht', 'Brenngard', 'Tessaly', 'Kalvar', 'Morrin', 'Selvig', 'Ostwind', 'Lunemark', 'Corvel', 'Isenhal', 'Veyra'],
  AM: ['Orun Secundus', 'Kessa Vel', 'Saumtor', 'Rabenfurt', 'Graufeld', 'Dornau'],
  AR: ['Schwelgrund', 'Aschfall', 'Wucherfeld', 'Splittermoor', 'Faulgrat', 'Rotsenke', 'Nesselbruch', 'Kahlbrand', 'Schorfwald', 'Madenhöhe'],
  BK: ['Harrowmark', 'Lysa', 'Meridel', 'Cantor', 'Pellam', 'Ravell', 'Tovar', 'Sirmund', 'Albrun', 'Gessa', 'Venn', 'Odrin'],
  BM: ['Kordwall', 'Pallas Nova', 'Brisant', 'Ilmar', 'Vaskor', 'Tenebra', 'Quellstein', 'Helmar', 'Aurin', 'Seravin'],
  BR: ['Ferrumtiefe', 'Rostmark', 'Nachtfels', 'Schlackenhalde', 'Erzweite', 'Mirrin', 'Dunmar', 'Keldar', 'Obsid', 'Grauhafen'],
  CK: ['Solgard', 'Arvelon', 'Sunnhal', 'Meerwacht', 'Tarrow', 'Lindhal', 'Brisk', 'Hollin', 'Varga', 'Eldmark', 'Kestrin', 'Ambra'],
  CM: ['Kaltquell', 'Glutstein', 'Eisenbucht', 'Feuerlee', 'Nebelhorn', 'Silberau', 'Weidmark', 'Carrow', 'Talvik', 'Brachfeld'],
  CR: ['Weißgipfel', 'Stillwasser', 'Leerau', 'Fahlstern', 'Ödmark', 'Firnhall', 'Bleichsand', 'Sternbruch', 'Kalthafen', 'Sennor'],
  DK: ['Ostrin', 'Vigilia', 'Wachtstein', 'Hesper', 'Calder', 'Brannoc', 'Mirel', 'Thoren', 'Ulmar', 'Saeva', 'Corwyn', 'Nordhal'],
  DM: ['Thalis', 'Kronwald', 'Seegrund', 'Perlmut', 'Tidenhall', 'Marisol', 'Wellbruch', 'Korallin', 'Brandung', 'Nerith'],
  DR: ['Tiefwacht', 'Dunkelmoor', 'Schattenhof', 'Abyssum', 'Lichtfern', 'Nachtmar', 'Endrin', 'Grenzlicht', 'Ferngrund', 'Letzthafen'],
};
const LORE = {
  1: ['Kernwelt der Continuance mit Werften und Garnisonen.', 'Dicht besiedelte Kernwelt, Sitz einer Bereichsverwaltung.',
    'Kernwelt mit den Ausbildungslagern der Continuance Armed Forces.', 'Alte Siedlerwelt, eine der ersten der Continuance.'],
  2: ['Versorgungswelt mit Lagerhallen und Raumdocks.', 'Industriewelt, die Munition und Ersatzteile an die Front liefert.',
    'Versorgungswelt mit weiten Hydrokulturen.', 'Umschlagplatz für Nachschubkonvois.', 'Raffineriewelt mit Treibstoffdepots.'],
  3: ['Grenzwelt mit befestigten Siedlungen.', 'Dünn besiedelte Welt mit Erzminen und Wetterstationen.',
    'Kolonie im Aufbau, abhängig vom Nachschub aus dem Kern.', 'Agrarwelt mit wenigen, weit verstreuten Höfen.'],
  4: ['Randwelt mit Außenposten und Funkfeuern.', 'Kaum erforschte Randwelt jenseits der Konvoirouten.',
    'Randwelt, auf der nur Wartungsmannschaften leben.', 'Abgelegene Welt mit einem verlassenen Bergbaulager.'],
  swarm: ['Vom Schwarm überwuchert. Seit Monaten kein Funkkontakt.', 'Vom Schwarm gehalten. Kriechgeflecht bedeckt die Kontinente.',
    'Gefallene Kolonie. Die letzten Signale meldeten Brutstätten.', 'Vom Schwarm besetzt. Aufklärer melden Nester in den Tälern.'],
};

const ring = (radius) => radius < .39 ? 1 : radius < .6 ? 2 : radius < .82 ? 3 : 4;
const band = (r) => r <= 2 ? 'K' : r === 3 ? 'M' : 'R';
const norm = (angle) => ((angle % 360) + 360) % 360;
const slug = (name) => name.toLowerCase().replaceAll('ä', 'ae').replaceAll('ö', 'oe').replaceAll('ü', 'ue').replaceAll('ß', 'ss')
  .replaceAll("'", '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const round = (value, digits) => Math.round(value * 10 ** digits) / 10 ** digits;

const planets = raw.map((planet) => {
  const dx = planet.x - CX, dy = planet.y - CY;
  const radius = Math.hypot(dx, dy) / PX_PER_UNIT;
  const angle = norm(Math.atan2(-dy, dx) * 180 / Math.PI);
  const area = AREAS.find(({ from }) => norm(angle - from) < 90);
  // Keil 1 ist die Hälfte gegen den Uhrzeigersinn (A1 nördlich der Ostachse, B1 östlich der Südachse, …).
  const wedge = norm(angle - area.from) >= 45 ? 1 : 2;
  const r = ring(radius);
  return { ...planet, radius, angle, area, ring: r, sectorId: area.id + wedge + band(r) };
});
for (const area of AREAS) for (const b of ['K', 'M', 'R']) {
  const list = planets.filter((planet) => planet.area === area && band(planet.ring) === b)
    .sort((p, q) => p.ring - q.ring || norm(p.angle - area.from) - norm(q.angle - area.from));
  const names = [...NAMES[area.id + b]];
  let loreIndex = 0;
  for (const planet of list) {
    const start = planet.biome && START_PLANETS[planet.biome];
    planet.displayName = start ? start.name : names.shift();
    if (!planet.displayName) throw new Error('Zu wenige Namen für ' + area.id + b);
    planet.control = start ? 'contested' : planet.swarm ? 'swarm' : 'continuance';
    const pool = LORE[planet.control === 'swarm' ? 'swarm' : planet.ring];
    planet.lore = start ? start.lore : pool[(loreIndex++ * 3 + planet.ring) % pool.length];
  }
  if (names.length) throw new Error('Unbenutzte Namen in ' + area.id + b + ': ' + names.join(', '));
}

const SECTOR_ORDER = ['A', 'B', 'C', 'D'].flatMap((area) => [1, 2].flatMap((wedge) => ['K', 'M', 'R'].map((b) => area + wedge + b)));
planets.sort((p, q) => SECTOR_ORDER.indexOf(p.sectorId) - SECTOR_ORDER.indexOf(q.sectorId) || p.ring - q.ring ||
  norm(p.angle - p.area.from) - norm(q.angle - q.area.from));
const ids = new Set();
const out = planets.map((planet) => {
  const id = 'planet.' + slug(planet.displayName);
  if (ids.has(id)) throw new Error('Doppelte ID ' + id);
  ids.add(id);
  planet.id = id;
  return {
    id, displayName: planet.displayName, sectorId: planet.sectorId, ring: planet.ring,
    position: { angle: round(planet.angle, 1), radius: round(planet.radius, 3) },
    ...(planet.biome && { biome: planet.biome }), control: planet.control, lore: planet.lore,
  };
});
const devAult = { id: 'dev-ault', displayName: "Dev' Ault", ring: 0, position: { angle: 0, radius: 0 }, control: 'continuance',
  mission: 'mission.operation_bodenbruch', lore: 'Künftige Hauptwelt der Continuance. Operation Bodenbruch hält die Landezone frei.' };

const KIND = { '#6f8bb8': 'route', '#c24a2e': 'route', '#e0e6f0': 'border', '#f2d27a': 'core' };
const nearest = (x, y) => {
  if (Math.hypot(x - CX, y - CY) < 31) return devAult.id;
  const hit = planets.find((planet) => Math.hypot(planet.x - x, planet.y - y) < 1);
  if (!hit) throw new Error('Routenende ohne Planet bei ' + x + ', ' + y);
  return hit.id;
};
const order = [devAult.id, ...planets.map(({ id }) => id)];
const lines = [...svg.matchAll(/<line[^>]*>/g)].map(([element]) => element)
  .filter((element) => attr(element, 'opacity') !== undefined && KIND[attr(element, 'stroke')]);
const routes = lines.map((element) => {
  const ends = [nearest(+attr(element, 'x1'), +attr(element, 'y1')), nearest(+attr(element, 'x2'), +attr(element, 'y2'))]
    .sort((a, b) => order.indexOf(a) - order.indexOf(b));
  return { kind: KIND[attr(element, 'stroke')], a: ends[0], b: ends[1] };
}).sort((p, q) => ['core', 'border', 'route'].indexOf(p.kind) - ['core', 'border', 'route'].indexOf(q.kind) ||
  order.indexOf(p.a) - order.indexOf(q.a) || order.indexOf(p.b) - order.indexOf(q.b))
  .map((route, i) => ({ id: 'route.' + String(i + 1).padStart(3, '0'), ...route }));
if (routes.length !== 223) throw new Error('223 Routen erwartet, gefunden: ' + routes.length);

// Nacharbeit: Der Seed-42-Generator hat die Kernrouten zuletzt ohne Kreuzungsprüfung ergänzt. Eine Kernroute, die eine andere
// Route kreuzt, führt stattdessen zum nächsten freien Planeten des Kernrings im selben Bereich, dessen Kernroute frei bleibt.
const byId = new Map(planets.map((planet) => [planet.id, planet]));
const xy = (id) => id === devAult.id ? [0, 0] : [byId.get(id).x - CX, CY - byId.get(id).y];
const side = (a, b, c) => Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
const crosses = (a, b, route) => {
  if ([route.a, route.b].some((id) => id === a || id === b)) return false;
  const [p, q, r, s] = [a, b, route.a, route.b].map(xy);
  return side(p, q, r) * side(p, q, s) < 0 && side(r, s, p) * side(r, s, q) < 0;
};
for (const core of routes.filter(({ kind }) => kind === 'core')) {
  if (!routes.some((route) => route.kind !== 'core' && crosses(core.a, core.b, route))) continue;
  const from = byId.get(core.b);
  const taken = new Set(routes.filter(({ kind }) => kind === 'core').map(({ b }) => b));
  const options = planets.filter((planet) => planet.ring === 1 && planet.area === from.area && !taken.has(planet.id) &&
    !routes.some((route) => route.kind !== 'core' && crosses(devAult.id, planet.id, route)))
    .sort((p, q) => Math.abs(norm(p.angle - from.angle + 180) - 180) - Math.abs(norm(q.angle - from.angle + 180) - 180));
  if (!options.length) throw new Error('Keine kreuzungsfreie Kernroute für ' + from.id);
  console.log('Kernroute %s: %s → %s', core.id, from.displayName, options[0].displayName);
  core.b = options[0].id;
}

const galaxy = {
  version: 1,
  source: 'docs/galaxy/galaxiekarte-entwurf.svg (Seed 42), eingefroren mit scripts/galaxy-generate.mjs',
  centerId: devAult.id,
  areas: [...AREAS].sort((p, q) => p.id.localeCompare(q.id)).map(({ id, name, direction, state, from }) => ({ id, name, direction, state, fromAngle: from })),
  sectors: SECTOR_ORDER.map((id) => ({ id, areaId: id[0], wedge: Number(id[1]), band: id[2], name: SECTOR_NAMES[id] })),
  planets: [devAult, ...out],
  routes,
};
mkdirSync(dirname(target), { recursive: true });
writeFileSync(target, JSON.stringify(galaxy, null, 2) + '\n');
console.log('galaxy.json: %d Planeten, %d Sektoren, %d Routen', galaxy.planets.length, galaxy.sectors.length, routes.length);
