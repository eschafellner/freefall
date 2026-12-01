import { useEffect, useMemo, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { GALAXY, GALAXY_AREAS, GALAXY_PLANETS, GALAXY_SECTORS, isSelectablePlanet, mapState, routeStatus } from '@freefall/shared';
import type { GalaxyPlanet, MapState } from '@freefall/shared';
import {
  BIOME_STYLES, GALAXY_VIEW, MAP_BOUNDS, RING_RADII, SECTOR_ZOOM, STATE_LABELS, SWARM_SECTORS, areaPath, clampView, creepGeometry,
  planetPoint, planetView, polar, sectorAnchor, sectorPath, sectorView, spikyPath, starfield, viewBox,
} from './galaxyView.ts';
import type { MapView } from './galaxyView.ts';

const planets = GALAXY.planets;
const selectable = planets.filter(isSelectablePlanet);
const stars = starfield();
const creep = creepGeometry();
const AREA_FILL: Record<string, string> = { swarm: '#3a1a1c', hinterland: '#0f2238' };

/** Randform je Kontrollzustand (die Farbe ist nie das einzige Merkmal). */
export function PlanetGlyph({ state, r, biome }: { state: MapState; r: number; biome?: string }) {
  const color = biome ? BIOME_STYLES[biome]?.color : undefined;
  switch (state) {
    case 'capital': return <g className="glyph capital">
      <circle r={r * 1.9} className="halo"/><circle r={r * 1.45} className="ring"/><circle r={r} className="core"/>
    </g>;
    case 'contested': return <g className="glyph contested">
      <circle r={r * 1.75} className="pulse"/><circle r={r * 1.3} className="ring"/><circle r={r} className="core" style={{ fill: color }}/>
    </g>;
    case 'swarm': return <g className="glyph swarm"><path d={spikyPath(r)}/></g>;
    case 'hinterland': return <g className="glyph hinterland"><circle r={r * .8}/></g>;
    default: return <g className="glyph continuance"><circle r={r}/></g>;
  }
}

export function BiomeSymbol({ biome, size = 16 }: { biome: string; size?: number }) {
  const style = BIOME_STYLES[biome];
  if (!style) return null;
  return <svg className="biome-symbol" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" style={{ color: style.color }}>
    <path d={style.symbol}/>
  </svg>;
}

const ease = (t: number) => 1 - (1 - t) ** 3;

/**
 * Lagekarte der Continuance Armed Forces: Galaxie → Sektor → Planet. Verschieben per Ziehen, Zoom per Mausrad oder Tasten,
 * Klick auf einen Planeten öffnet die Planetkarte (`onFocus`). `selectedId`: Planet des gewählten Auftrags.
 */
export function GalaxyMap({ focusId, selectedId, onFocus, reducedMotion = false }: {
  focusId?: string; selectedId?: string; onFocus: (id: string | undefined) => void; reducedMotion?: boolean;
}) {
  const svg = useRef<SVGSVGElement>(null);
  const [view, setView] = useState<MapView>(() => {
    const planet = GALAXY_PLANETS.get(focusId ?? selectedId ?? '');
    return planet ? planetView(planet) : GALAXY_VIEW;
  });
  const viewRef = useRef(view);
  viewRef.current = view;
  const animation = useRef(0);
  const drag = useRef<{ id: number; x: number; y: number; view: MapView; moved: boolean } | undefined>(undefined);
  const [hover, setHover] = useState<string>();
  // Pixelgröße der Karte: Schrift, Linien und Planeten werden in Bildschirmpixeln bemessen.
  const [size, setSize] = useState({ width: 900, height: 600 });
  useEffect(() => {
    const element = svg.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (width > 0 && height > 0) setSize({ width, height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const animateTo = (target: MapView) => {
    cancelAnimationFrame(animation.current);
    const start = viewRef.current, began = performance.now();
    const goal = clampView(target);
    if (reducedMotion) return setView(goal);
    const step = (now: number) => {
      const t = Math.min(1, (now - began) / 320), k = ease(t);
      // Zoom logarithmisch interpolieren, damit die Fahrt gleichmäßig wirkt.
      const zoom = start.zoom * (goal.zoom / start.zoom) ** k;
      setView({ x: start.x + (goal.x - start.x) * k, y: start.y + (goal.y - start.y) * k, zoom });
      if (t < 1) animation.current = requestAnimationFrame(step);
    };
    animation.current = requestAnimationFrame(step);
  };
  useEffect(() => () => cancelAnimationFrame(animation.current), []);

  const toMap = (clientX: number, clientY: number) => {
    const element = svg.current!;
    const point = element.createSVGPoint();
    point.x = clientX;
    point.y = clientY;
    const local = point.matrixTransform(element.getScreenCTM()!.inverse());
    return { x: local.x, y: local.y };
  };
  const zoomAt = (factor: number, clientX?: number, clientY?: number) => {
    cancelAnimationFrame(animation.current);
    const current = viewRef.current;
    const anchor = clientX === undefined ? { x: current.x, y: current.y } : toMap(clientX, clientY!);
    const zoom = Math.min(7, Math.max(.9, current.zoom * factor));
    const scale = current.zoom / zoom;
    setView(clampView({ zoom, x: anchor.x + (current.x - anchor.x) * scale, y: anchor.y + (current.y - anchor.y) * scale }));
  };
  // React meldet wheel passiv an; die Karte braucht preventDefault, damit die Seite nicht scrollt.
  useEffect(() => {
    const element = svg.current;
    if (!element) return;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      zoomAt(Math.exp(-event.deltaY * (event.deltaMode === 1 ? .05 : .0018)), event.clientX, event.clientY);
    };
    element.addEventListener('wheel', wheel, { passive: false });
    return () => element.removeEventListener('wheel', wheel);
  }, []);

  const down = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (event.button !== 0) return;
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, view: viewRef.current, moved: false };
  };
  const move = (event: ReactPointerEvent<SVGSVGElement>) => {
    const state = drag.current;
    if (!state || state.id !== event.pointerId) return;
    const dx = event.clientX - state.x, dy = event.clientY - state.y;
    if (!state.moved && Math.hypot(dx, dy) < 5) return;
    if (!state.moved) {
      state.moved = true;
      cancelAnimationFrame(animation.current);
      svg.current?.setPointerCapture(event.pointerId);
    }
    const rect = svg.current!.getBoundingClientRect();
    const unit = Math.max(MAP_BOUNDS.width / rect.width, MAP_BOUNDS.height / rect.height) / state.view.zoom;
    setView(clampView({ ...state.view, x: state.view.x - dx * unit, y: state.view.y - dy * unit }));
  };
  const up = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (drag.current?.id !== event.pointerId) return;
    if (drag.current.moved) svg.current?.releasePointerCapture(event.pointerId);
    // Ein Klick ohne Ziehen auf freie Fläche schließt die Planetkarte nicht; das übernimmt "Galaxie".
    setTimeout(() => { drag.current = undefined; });
  };
  const clicked = () => !drag.current?.moved;

  const focusPlanet = (planet: GalaxyPlanet) => {
    if (!clicked()) return;
    onFocus(planet.id);
    animateTo(planetView(planet));
  };
  useEffect(() => {
    const planet = GALAXY_PLANETS.get(focusId ?? '');
    if (planet && viewRef.current.zoom < SECTOR_ZOOM) animateTo(planetView(planet));
  }, [focusId]);

  const sectorLevel = view.zoom >= SECTOR_ZOOM;
  /** Karteneinheiten je Bildschirmpixel. */
  const unit = Math.max(MAP_BOUNDS.width / size.width, MAP_BOUNDS.height / size.height) / view.zoom;
  const focus = GALAXY_PLANETS.get(focusId ?? '');
  const focusSector = focus?.sectorId ? GALAXY_SECTORS.get(focus.sectorId) : undefined;
  const centreSector = useMemo(() => {
    if (!sectorLevel) return undefined;
    const radius = Math.hypot(view.x, view.y) / 1000;
    const angle = ((Math.atan2(-view.y, view.x) * 180 / Math.PI) % 360 + 360) % 360;
    return GALAXY.sectors.find((sector) => {
      const area = GALAXY_AREAS.get(sector.areaId)!;
      const offset = ((angle - area.fromAngle) % 360 + 360) % 360;
      const band = radius < .605 ? 'K' : radius < .82 ? 'M' : 'R';
      return offset < 90 && (offset >= 45 ? 1 : 2) === sector.wedge && band === sector.band && radius > .18;
    });
  }, [sectorLevel, view.x, view.y]);
  const crumbSector = focusSector ?? centreSector;
  const crumbArea = crumbSector && GALAXY_AREAS.get(crumbSector.areaId);

  return <div className={'galaxy-map' + (sectorLevel ? ' sector-level' : '')}>
    <div className="galaxy-viewport">
    <svg ref={svg} viewBox={viewBox(view)} role="img" aria-label="Galaxiekarte" onPointerDown={down} onPointerMove={move}
      onPointerUp={up} onPointerCancel={up} preserveAspectRatio="xMidYMid meet">
      <defs>
        <clipPath id="galaxy-creep-clip">{SWARM_SECTORS.map((sector) => <path key={sector.id} d={sectorPath(sector)}/>)}</clipPath>
        <radialGradient id="galaxy-core-glow"><stop offset="0" stopColor="#f2d27a" stopOpacity=".35"/><stop offset="1" stopColor="#f2d27a" stopOpacity="0"/></radialGradient>
      </defs>
      <g className="stars">{stars.map((star, i) => <circle key={i} cx={star.x} cy={star.y} r={star.r * unit * .8} opacity={star.o}/>)}</g>
      {GALAXY.areas.map((area) => <path key={area.id} className={'area ' + area.state} d={areaPath(area.id)} fill={AREA_FILL[area.state]}/>)}
      <g className="creep" clipPath="url(#galaxy-creep-clip)">
        {creep.blotches.map((blotch, i) => <circle key={i} cx={blotch.x} cy={blotch.y} r={blotch.r} opacity={blotch.opacity}/>)}
        {creep.veins.map((vein, i) => <path key={i} d={vein.d} strokeWidth={vein.width} opacity={vein.opacity}/>)}
      </g>
      <g className="rings">{RING_RADII.map((radius) => <circle key={radius} r={radius * 1000} strokeWidth={unit} strokeDasharray={`${1.5 * unit} ${5 * unit}`}/>)}</g>
      <g className="sectors">
        {GALAXY.sectors.map((sector) => <path key={sector.id} d={sectorPath(sector)} strokeWidth={.8 * unit}
          className={sector.id === crumbSector?.id && sectorLevel ? 'current' : undefined}
          onClick={() => { if (clicked() && !sectorLevel) animateTo(sectorView(sector)); }}/>)}
      </g>
      <g className="routes">
        {GALAXY.routes.map((route) => {
          const a = planetPoint(GALAXY_PLANETS.get(route.a)!), b = planetPoint(GALAXY_PLANETS.get(route.b)!);
          const status = route.kind === 'route' ? routeStatus(route) : route.kind;
          const width = (route.kind === 'core' ? 1.8 : route.kind === 'border' ? 1.5 : sectorLevel ? 1.4 : .9) * unit;
          return <line key={route.id} className={'route ' + status} x1={a.x} y1={a.y} x2={b.x} y2={b.y} strokeWidth={width}
            strokeDasharray={route.kind === 'border' ? `${5 * unit} ${3 * unit}` : undefined}/>;
        })}
      </g>
      <circle r={90} fill="url(#galaxy-core-glow)" className="core-glow"/>
      <g className="area-labels">
        {GALAXY.areas.map((area) => {
          // Ost und West neben der Scheibe, Nord und Süd schräg in den freien Ecken.
          const sideways = area.fromAngle % 180 !== 45;
          const point = sideways ? polar(area.fromAngle + 45, 1.13) : polar(area.fromAngle + 45 + 34, 1.1);
          return <text key={area.id} x={point.x} y={point.y} fontSize={13 * unit} className={area.state}>
            <tspan x={point.x}>{area.id} · {area.name}</tspan>
            <tspan x={point.x} dy={1.3 * 13 * unit} className="sub">{area.state === 'swarm' ? 'Schwarmgebiet' : 'Ruhiges Hinterland'}</tspan>
          </text>;
        })}
      </g>
      <g className="sector-labels">
        {GALAXY.sectors.map((sector) => {
          const point = sectorAnchor(sector);
          return <text key={sector.id} x={point.x} y={point.y} fontSize={(sectorLevel ? 11 : 9) * unit}
            opacity={sectorLevel ? .85 : .5}>{sector.id}{sectorLevel ? ' ' + sector.name : ''}</text>;
        })}
      </g>
      <g className="planets">
        {planets.map((planet) => {
          const point = planetPoint(planet);
          const state = mapState(planet);
          const deployable = isSelectablePlanet(planet);
          const r = (state === 'capital' ? 7 : deployable ? 5 : 3.4) * (sectorLevel ? 1.35 : 1) * unit;
          const labelled = sectorLevel || deployable || hover === planet.id || focusId === planet.id;
          const classes = ['planet', state, deployable && 'deployable', focusId === planet.id && 'focus', selectedId === planet.id && 'selected'];
          return <g key={planet.id} className={classes.filter(Boolean).join(' ')} transform={`translate(${point.x} ${point.y})`}
            role="button" tabIndex={deployable ? 0 : -1} aria-label={`${planet.displayName} · ${STATE_LABELS[state]}`}
            onClick={() => focusPlanet(planet)} onPointerEnter={() => setHover(planet.id)} onPointerLeave={() => setHover(undefined)}
            onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onFocus(planet.id); animateTo(planetView(planet)); } }}>
            <circle r={Math.max(r * 2.2, 10 * unit)} className="hit"/>
            {selectedId === planet.id && <circle r={r * 2.8} className="selection" strokeWidth={1.6 * unit}/>}
            {focusId === planet.id && <circle r={r * 2.2} className="focus-ring" strokeWidth={1.2 * unit} strokeDasharray={`${2.5 * unit} ${2.5 * unit}`}/>}
            <g strokeWidth={1.3 * unit}><PlanetGlyph state={state} r={r} biome={planet.biome}/></g>
            {labelled && <text y={state === 'capital' ? r * 2.9 : -r * 1.9} fontSize={(deployable || state === 'capital' ? 12 : 10.5) * unit}
              className={deployable || state === 'capital' ? 'strong' : undefined}>{planet.displayName}</text>}
            {state === 'capital' && <text y={r * 2.9 + 12 * unit} fontSize={9.5 * unit} className="sub">Operation Bodenbruch</text>}
          </g>;
        })}
      </g>
    </svg>
    <nav className="galaxy-crumbs" aria-label="Zoomstufe">
      <button type="button" onClick={() => { onFocus(undefined); animateTo(GALAXY_VIEW); }} className={!sectorLevel ? 'active' : undefined}>Galaxie</button>
      {sectorLevel && crumbArea && <span>{crumbArea.name}</span>}
      {sectorLevel && crumbSector && <button type="button" onClick={() => animateTo(sectorView(crumbSector))}>{crumbSector.id} {crumbSector.name}</button>}
      {focus && <b>{focus.displayName}</b>}
    </nav>
    <div className="galaxy-zoom">
      <button type="button" aria-label="Hineinzoomen" onClick={() => zoomAt(1.35)}>+</button>
      <button type="button" aria-label="Herauszoomen" onClick={() => zoomAt(1 / 1.35)}>−</button>
    </div>
    {!sectorLevel && <ul className="galaxy-legend" aria-label="Legende">
      {(['continuance', 'contested', 'swarm', 'hinterland'] as const).map((state) => <li key={state}>
        <svg viewBox="-12 -12 24 24" width="16" height="16" aria-hidden="true"><g strokeWidth="1.8"><PlanetGlyph state={state} r={6} biome={state === 'contested' ? 'green-plains' : undefined}/></g></svg>
        {state === 'contested' ? 'Umkämpft · Einsatz' : STATE_LABELS[state]}
      </li>)}
      <li><i className="legend-line front"/>Frontroute</li>
      <li><i className="legend-line border"/>Grenzroute</li>
    </ul>}
    </div>
    <div className="galaxy-quick" role="group" aria-label="Wählbare Einsätze">
      {selectable.map((planet) => <button key={planet.id} type="button" className={focusId === planet.id ? 'active' : undefined}
        onClick={() => { onFocus(planet.id); animateTo(planetView(planet)); }}>
        {planet.biome ? <BiomeSymbol biome={planet.biome} size={14}/> : <i className="capital-dot"/>}{planet.displayName}
      </button>)}
    </div>
  </div>;
}
