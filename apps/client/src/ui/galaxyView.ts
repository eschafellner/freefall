import { GALAXY, GALAXY_AREAS, GALAXY_PLANETS, GALAXY_SECTORS, WORLD_PROFILES } from '@freefall/shared';
import type { GalaxyPlanet, GalaxySector, MapState } from '@freefall/shared';

/**
 * Geometrie der Lagekarte (docs/GALAXIEKARTE.md, Abschnitt 8): Kartenkoordinaten in Einheiten von 1/1000 des normierten
 * Radius, y nach unten (SVG). Konsole und Hologramm verwenden dieselben Helfer.
 */
export const MAP_SCALE = 1000;
/** Bandgrenzen der Sektoren (normiert): innen, Kern/Mitte, Mitte/Rand, außen. */
export const BAND_RADII = { K: [.182, .605], M: [.605, .82], R: [.82, 1.063] } as const;
/** Mittlere Ringradien für die gestrichelten Ringlinien. */
export const RING_RADII = [.288, .489, .709, .92] as const;

export interface BiomeStyle { readonly color: string; readonly symbol: string; readonly label: string; readonly atmosphere: string }
/** Biomfarbe, Symbol (Ähre, Düne, Kristall, Baum) und Kurzbeschreibung der Atmosphäre. Die Farbe ist nie das einzige Merkmal. */
export const BIOME_STYLES: Readonly<Record<string, BiomeStyle>> = {
  'green-plains': { color: '#7fc45a', label: WORLD_PROFILES.get('green-plains')!.displayName, atmosphere: 'Tageslicht, Ringplanet am Himmel',
    symbol: 'M12 22V5 M12 8 8.5 5.5 M12 8l3.5-2.5 M12 12.5 8.5 10 M12 12.5l3.5-2.5 M12 17l-3.5-2.5 M12 17l3.5-2.5 M12 5V2' },
  desert: { color: '#d9a648', label: WORLD_PROFILES.get('desert')!.displayName, atmosphere: 'Drei Sonnen, trockener Dunst',
    symbol: 'M2 19c3.5-5 7.5-5.5 11-2.5 2.5 2 5.5 2.5 9 .5 M5 13c2.5-3.5 5.5-4 8.5-1.5 M16 9.5a2.5 2.5 0 1 0 0-.01' },
  ice: { color: '#9fe3f2', label: WORLD_PROFILES.get('ice')!.displayName, atmosphere: 'Kleine, ferne Sonne, klare Kälte',
    symbol: 'M12 2 18.5 9 12 22 5.5 9Z M5.5 9h13 M12 2 9.5 9 12 22 M12 2l2.5 7' },
  forest: { color: '#2f7d4a', label: WORLD_PROFILES.get('forest')!.displayName, atmosphere: 'Gefiltertes Tageslicht, zwei Monde',
    symbol: 'M12 2 18.5 11H15l4.5 7h-15L9 11H5.5Z M12 18v4' },
};

export const STATE_LABELS: Readonly<Record<MapState, string>> = {
  continuance: 'Continuance', contested: 'Umkämpft', swarm: 'Schwarm', hinterland: 'Hinterland', capital: 'Hauptwelt',
};

export interface MapPoint { readonly x: number; readonly y: number }

export function polar(angle: number, radius: number): MapPoint {
  const a = angle * Math.PI / 180;
  return { x: Math.cos(a) * radius * MAP_SCALE, y: -Math.sin(a) * radius * MAP_SCALE };
}

export function planetPoint(planet: GalaxyPlanet): MapPoint {
  return polar(planet.position.angle, planet.position.radius);
}

/** Winkelbereich eines Sektors in Grad (gegen den Uhrzeigersinn ab Osten). Keil 1 ist die Hälfte gegen den Uhrzeigersinn. */
export function sectorAngles(sector: GalaxySector): readonly [from: number, to: number] {
  const from = GALAXY_AREAS.get(sector.areaId)!.fromAngle + (sector.wedge === 1 ? 45 : 0);
  return [from, from + 45];
}

const f = (value: number) => Math.round(value * 10) / 10;

/** Ringsegment als SVG-Pfad (Winkel in Grad, Radien normiert). */
export function annulusPath(from: number, to: number, inner: number, outer: number): string {
  const a = polar(from, outer), b = polar(to, outer), c = polar(to, inner), d = polar(from, inner);
  const large = to - from > 180 ? 1 : 0;
  const R = outer * MAP_SCALE, r = inner * MAP_SCALE;
  return `M${f(a.x)},${f(a.y)} A${f(R)},${f(R)} 0 ${large} 0 ${f(b.x)},${f(b.y)} L${f(c.x)},${f(c.y)} A${f(r)},${f(r)} 0 ${large} 1 ${f(d.x)},${f(d.y)} Z`;
}

export function sectorPath(sector: GalaxySector): string {
  const [from, to] = sectorAngles(sector);
  const [inner, outer] = BAND_RADII[sector.band];
  return annulusPath(from, to, inner, outer);
}

export function areaPath(areaId: string): string {
  const from = GALAXY_AREAS.get(areaId)!.fromAngle;
  return annulusPath(from, from + 90, BAND_RADII.K[0], BAND_RADII.R[1]);
}

/** Ankerpunkt für die Beschriftung eines Sektors: mittig am Außenrand des Bands, abseits der Ringe mit den Planeten. */
export function sectorAnchor(sector: GalaxySector): MapPoint {
  const [from, to] = sectorAngles(sector);
  const outer = BAND_RADII[sector.band][1];
  return polar((from + to) / 2, outer - .035);
}

export interface MapView { readonly x: number; readonly y: number; readonly zoom: number }
export const MAP_BOUNDS = { width: 2300, height: 2160 } as const;
export const GALAXY_VIEW: MapView = { x: 0, y: 0, zoom: 1 };
export const ZOOM_LIMITS = [.9, 7] as const;
/** Ab diesem Zoom zeigt die Karte die Sektorstufe: alle Planetennamen und Routen mit Status. */
export const SECTOR_ZOOM = 1.9;

export function viewBox(view: MapView): string {
  const w = MAP_BOUNDS.width / view.zoom, h = MAP_BOUNDS.height / view.zoom;
  return `${f(view.x - w / 2)} ${f(view.y - h / 2)} ${f(w)} ${f(h)}`;
}

export function clampView(view: MapView): MapView {
  const zoom = Math.min(ZOOM_LIMITS[1], Math.max(ZOOM_LIMITS[0], view.zoom));
  const reach = MAP_SCALE * 1.05;
  return { zoom, x: Math.max(-reach, Math.min(reach, view.x)), y: Math.max(-reach, Math.min(reach, view.y)) };
}

/** Ansicht, die einen Sektor mit etwas Rand füllt. */
export function sectorView(sector: GalaxySector): MapView {
  const [from, to] = sectorAngles(sector);
  const [inner, outer] = BAND_RADII[sector.band];
  const points = [0, .25, .5, .75, 1].flatMap((t) => [polar(from + (to - from) * t, inner), polar(from + (to - from) * t, outer)]);
  const xs = points.map(({ x }) => x), ys = points.map(({ y }) => y);
  const width = Math.max(...xs) - Math.min(...xs), height = Math.max(...ys) - Math.min(...ys);
  const zoom = Math.min(MAP_BOUNDS.width / (width * 1.35), MAP_BOUNDS.height / (height * 1.35));
  return clampView({ x: (Math.max(...xs) + Math.min(...xs)) / 2, y: (Math.max(...ys) + Math.min(...ys)) / 2, zoom: Math.max(SECTOR_ZOOM, zoom) });
}

export function planetView(planet: GalaxyPlanet): MapView {
  const sector = planet.sectorId ? GALAXY_SECTORS.get(planet.sectorId) : undefined;
  if (!sector) return { x: 0, y: 0, zoom: 3 };
  const base = sectorView(sector), point = planetPoint(planet);
  // Sektor bleibt im Bild, der Planet rückt Richtung Mitte.
  return clampView({ x: (base.x + point.x) / 2, y: (base.y + point.y) / 2, zoom: base.zoom });
}

/** Sektoren, deren Planeten überwiegend der Schwarm hält: Hier liegt das Kriechgeflecht. */
export const SWARM_SECTORS: readonly GalaxySector[] = GALAXY.sectors.filter((sector) => {
  const members = GALAXY.planets.filter(({ sectorId }) => sectorId === sector.id);
  return members.filter(({ control }) => control === 'swarm').length * 2 > members.length;
});

function random(seed: number): () => number {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
}

export interface CreepVein { readonly d: string; readonly width: number; readonly opacity: number }

/**
 * Kriechgeflecht über den Schwarmsektoren: verzweigte Adern als feste Pfade (einmal berechnet, beim Zoomen nur skaliert)
 * und Wucherflecken. Die Adern wachsen von den Schwarmplaneten aus und reichen leicht über die Sektorgrenze hinaus;
 * die Karte schneidet sie an den Sektoren ab.
 */
export function creepGeometry(seed = 4242): { veins: CreepVein[]; blotches: { x: number; y: number; r: number; opacity: number }[] } {
  const next = random(seed);
  const veins: CreepVein[] = [];
  const blotches: { x: number; y: number; r: number; opacity: number }[] = [];
  const swarm = GALAXY.planets.filter(({ control, sectorId }) => control === 'swarm' && SWARM_SECTORS.some(({ id }) => id === sectorId));
  for (const planet of swarm) {
    const origin = planetPoint(planet);
    blotches.push({ ...origin, r: 26 + next() * 18, opacity: .22 });
    for (let k = 0; k < 9; k++) {
      let { x, y } = origin;
      let heading = next() * Math.PI * 2;
      let width = 2.6 + next() * 2.2;
      const points = [[x, y]];
      const steps = 6 + Math.floor(next() * 6);
      for (let s = 0; s < steps; s++) {
        heading += (next() - .5) * 1.1;
        const step = 10 + next() * 14;
        x += Math.cos(heading) * step;
        y += Math.sin(heading) * step;
        points.push([x, y]);
        if (next() < .18) blotches.push({ x, y, r: 5 + next() * 9, opacity: .12 + next() * .1 });
      }
      veins.push({ d: 'M' + points.map(([px, py]) => f(px) + ',' + f(py)).join(' L'), width, opacity: .5 });
      // Feine Seitenäste.
      for (let b = 1; b < points.length - 1; b += 2) {
        const [bx, by] = points[b];
        const turn = heading + (next() < .5 ? -1 : 1) * (.8 + next() * .6);
        width *= .8;
        const end = [bx + Math.cos(turn) * (12 + next() * 16), by + Math.sin(turn) * (12 + next() * 16)];
        veins.push({ d: `M${f(bx)},${f(by)} Q${f((bx + end[0]) / 2 + (next() - .5) * 14)},${f((by + end[1]) / 2 + (next() - .5) * 14)} ${f(end[0])},${f(end[1])}`,
          width: Math.max(.9, width * .45), opacity: .38 });
      }
    }
  }
  // Streuflecken in der Fläche der Schwarmsektoren.
  for (const sector of SWARM_SECTORS) {
    const [from, to] = sectorAngles(sector);
    const [inner, outer] = BAND_RADII[sector.band];
    for (let k = 0; k < 30; k++) {
      const point = polar(from + next() * (to - from), inner + next() * (outer - inner));
      blotches.push({ ...point, r: 8 + next() * 18, opacity: .07 + next() * .1 });
    }
  }
  return { veins, blotches };
}

/** Zacken-Rand für Schwarmplaneten (eigene Randform neben der Farbe). */
export function spikyPath(r: number, points = 9): string {
  const corners = Array.from({ length: points * 2 }, (_, i) => {
    const radius = i % 2 ? r * .68 : r * 1.18;
    const angle = i / (points * 2) * Math.PI * 2 - Math.PI / 2;
    return f(Math.cos(angle) * radius) + ',' + f(Math.sin(angle) * radius);
  });
  return 'M' + corners.join(' L') + ' Z';
}

/** Deterministische Sterne im Hintergrund. */
export function starfield(count = 260, seed = 9): { x: number; y: number; r: number; o: number }[] {
  const next = random(seed);
  return Array.from({ length: count }, () => ({
    x: (next() * 2 - 1) * MAP_BOUNDS.width * .62, y: (next() * 2 - 1) * MAP_BOUNDS.height * .62,
    r: .8 + next() ** 3 * 2.6, o: .15 + next() * .45,
  }));
}

export function planetById(id: string | undefined): GalaxyPlanet | undefined {
  return id ? GALAXY_PLANETS.get(id) : undefined;
}
