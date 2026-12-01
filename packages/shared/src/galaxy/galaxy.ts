import data from './galaxy.json' with { type: 'json' };
import { deepFreeze } from '../balance/schema.ts';
import { WORLD_PROFILES } from '../world/PlanetProfiles.ts';

/**
 * Galaxiekarte (docs/GALAXIEKARTE.md): Bereiche, Sektoren, Planeten und Routen um Dev' Ault. Die Daten in `galaxy.json`
 * sind statisch (Phase 1, statischer Krieg) und werden von Hand gepflegt. IDs werden nie umbenannt.
 */
export type PlanetControl = 'continuance' | 'contested' | 'swarm';
/** Darstellung auf der Lagekarte: Kontrolle, dazu gedimmtes Hinterland (Bereiche B–D) und die Hauptwelt im Zentrum. */
export type MapState = PlanetControl | 'hinterland' | 'capital';
export type SectorBand = 'K' | 'M' | 'R';
export type RouteKind = 'route' | 'border' | 'core';

export interface GalaxyArea {
  readonly id: string;
  readonly name: string;
  readonly direction: string;
  /** `swarm`: Kriegsschauplatz; `hinterland`: ruhig, für spätere Fraktionen vorgesehen. */
  readonly state: 'swarm' | 'hinterland';
  /** Beginn des 90°-Viertels in Grad, gegen den Uhrzeigersinn ab Osten. */
  readonly fromAngle: number;
}
export interface GalaxySector {
  readonly id: string;
  readonly areaId: string;
  /** Keil 1 ist die Hälfte des Bereichs gegen den Uhrzeigersinn. */
  readonly wedge: 1 | 2;
  readonly band: SectorBand;
  readonly name: string;
}
export interface GalaxyPlanet {
  readonly id: string;
  readonly displayName: string;
  /** Fehlt nur bei Dev' Ault im Zentrum. */
  readonly sectorId?: string;
  /** 0 = Zentrum, 1 Kernring … 4 Randring. */
  readonly ring: number;
  /** Polarkoordinaten: Winkel in Grad gegen den Uhrzeigersinn ab Osten, Radius normiert (Randring ≈ 0,92). */
  readonly position: { readonly angle: number; readonly radius: number };
  /** Biomprofil (`WORLD_PROFILES`). Nur spielbare Planeten haben eines. */
  readonly biome?: string;
  readonly control: PlanetControl;
  /** Feste Mission (nur Dev' Ault: Operation Bodenbruch). */
  readonly mission?: string;
  readonly lore: string;
}
export interface GalaxyRoute {
  readonly id: string;
  readonly a: string;
  readonly b: string;
  /** `border`: Grenzroute zwischen zwei Bereichen; `core`: Kernroute von Dev' Ault zum Kernring. */
  readonly kind: RouteKind;
}
export interface Galaxy {
  readonly version: number;
  readonly centerId: string;
  readonly areas: readonly GalaxyArea[];
  readonly sectors: readonly GalaxySector[];
  readonly planets: readonly GalaxyPlanet[];
  readonly routes: readonly GalaxyRoute[];
}

export const GALAXY: Galaxy = deepFreeze(data as unknown as Galaxy);
export const GALAXY_AREAS: ReadonlyMap<string, GalaxyArea> = new Map(GALAXY.areas.map((area) => [area.id, area]));
export const GALAXY_SECTORS: ReadonlyMap<string, GalaxySector> = new Map(GALAXY.sectors.map((sector) => [sector.id, sector]));
export const GALAXY_PLANETS: ReadonlyMap<string, GalaxyPlanet> = new Map(GALAXY.planets.map((planet) => [planet.id, planet]));
export const SECTOR_BANDS: Readonly<Record<SectorBand, string>> = { K: 'Kern', M: 'Mitte', R: 'Rand' };
export const RING_NAMES: readonly string[] = ['Zentrum', 'Kernring', 'Innerer Ring', 'Mittelring', 'Randring'];

const neighbours = new Map<string, string[]>(GALAXY.planets.map(({ id }) => [id, []]));
for (const { a, b } of GALAXY.routes) {
  neighbours.get(a)?.push(b);
  neighbours.get(b)?.push(a);
}

/** Planeten, die über eine Route mit `id` verbunden sind. */
export function galaxyNeighbours(id: string): readonly GalaxyPlanet[] {
  return (neighbours.get(id) ?? []).map((other) => GALAXY_PLANETS.get(other)!);
}

export function planetSector(planet: GalaxyPlanet): GalaxySector | undefined {
  return planet.sectorId ? GALAXY_SECTORS.get(planet.sectorId) : undefined;
}

export function planetArea(planet: GalaxyPlanet): GalaxyArea | undefined {
  const sector = planetSector(planet);
  return sector && GALAXY_AREAS.get(sector.areaId);
}

export function mapState(planet: GalaxyPlanet): MapState {
  if (planet.id === GALAXY.centerId) return 'capital';
  if (planetArea(planet)?.state === 'hinterland') return 'hinterland';
  return planet.control;
}

/**
 * Wählbar in Phase 1: umkämpfte Planeten mit Biom und Planeten mit fester Mission (Dev' Ault). Jede Schwierigkeitsstufe ist
 * überall erlaubt.
 */
export function isSelectablePlanet(planet: GalaxyPlanet): boolean {
  return (planet.control === 'contested' && !!planet.biome && WORLD_PROFILES.has(planet.biome)) || !!planet.mission;
}

/**
 * Biomprofil, aus dem die Welt eines Planeten entsteht. Eine bloße Biom-ID (`green-plains`, …) steht für eine Biom-Prüfwelt:
 * Tests, Benchmarks und Balance-Skripte erzeugen damit Welten ohne Galaxieplanet. Am Missionstisch wählbar ist sie nicht.
 */
export function planetBiome(id: string): string | undefined {
  const biome = GALAXY_PLANETS.get(id)?.biome ?? id;
  return WORLD_PROFILES.has(biome) ? biome : undefined;
}

/** Ältere Einträge der Dienstakte verwenden die Biom-IDs als Planet-ID. */
export const LEGACY_PLANET_ALIASES: ReadonlyMap<string, string> = new Map(GALAXY.planets.flatMap(({ id, biome }) =>
  biome ? [[biome, id] as const] : []));

export function planetDisplayName(id: string): string | undefined {
  return GALAXY_PLANETS.get(LEGACY_PLANET_ALIASES.get(id) ?? id)?.displayName;
}

/** Phase-2-Regeln (Abschnitt 4.5): Ein Schwarmplanet mit Route zur Continuance ist angreifbar. */
export function isAttackable(planet: GalaxyPlanet): boolean {
  return planet.control !== 'continuance' && galaxyNeighbours(planet.id).some(({ control }) => control === 'continuance');
}

/** Ein Planet der Continuance mit Route ins Schwarmgebiet ist bedroht. */
export function isThreatened(planet: GalaxyPlanet): boolean {
  return planet.control === 'continuance' && galaxyNeighbours(planet.id).some(({ control }) => control !== 'continuance');
}

/** Ein Schwarmplanet ohne Route zu anderem Schwarmgebiet ist abgeschnitten. */
export function isCutOff(planet: GalaxyPlanet): boolean {
  return planet.control === 'swarm' && !galaxyNeighbours(planet.id).some(({ control }) => control === 'swarm');
}

/** Status einer Route für die Sektoransicht: zwischen eigenen Welten, an der Front oder im Schwarmgebiet. */
export function routeStatus(route: GalaxyRoute): 'secure' | 'front' | 'swarm' {
  const a = GALAXY_PLANETS.get(route.a)!.control, b = GALAXY_PLANETS.get(route.b)!.control;
  if (a === 'continuance' && b === 'continuance') return 'secure';
  return a === 'swarm' && b === 'swarm' ? 'swarm' : 'front';
}
