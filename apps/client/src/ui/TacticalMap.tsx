import { useEffect, useMemo, useRef } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { BODENBRUCH, TEAM_COLORS } from '@freefall/shared';
import type { MissionSnapshot } from '@freefall/shared';
import type { GameStatus } from '../game/Game.ts';
import { bindings } from '../input/Bindings.ts';
import { reliefImage } from './mapRelief.ts';
import { tacticalMapModel } from './tacticalMap.ts';
import type { MapExtraction, MapMarkerState, MapOperator, PoseSource } from './tacticalMap.ts';

/** Nominale Kartenbreite in Pixeln: Symbole und Schrift sind in diesen Einheiten gezeichnet und skalieren mit. */
const NOMINAL = 320;
const hex = (color: number) => `#${color.toString(16).padStart(6, '0')}`;

function Pin({ x, z, k, state, label, half, className, children }: { x: number; z: number; k: number; state: MapMarkerState; label?: string;
  half: number; className: string; children: ReactNode }) {
  const px = Math.max(-half + 6 * k, Math.min(half - 6 * k, x));
  const pz = Math.max(-half + 6 * k, Math.min(half - 6 * k, z));
  const left = px > half * .4;
  return <g className={`map-pin ${className} ${state}`} transform={`translate(${px} ${pz}) scale(${k})`}>
    {(state === 'live' || state === 'active') && <circle className="map-pulse" r="9"/>}
    {children}
    {label && <text x={left ? -10 : 10} y="3.2" textAnchor={left ? 'end' : 'start'}>{label}</text>}
  </g>;
}

function Zone({ site, k }: { site: MapExtraction; k: number }) {
  if (site.state === 'inactive' || site.state === 'lost') return null;
  return <circle className={`map-zone ${site.state}`} cx={site.x} cy={site.z} r={Math.max(site.radius, 7 * k)}/>;
}

const operatorTransform = (operator: Pick<MapOperator, 'x' | 'z' | 'own'>, half: number, k: number) =>
  `translate(${Math.max(-half, Math.min(half, operator.x))} ${Math.max(-half, Math.min(half, operator.z))}) scale(${k * (operator.own ? 1.25 : 1)})`;

/**
 * Lagekarte im TAB-Overlay, nordweisend (−z oben). Grau: noch nicht aktiv. Der eigene Operator folgt jedem Frame der
 * Prediction (`pose`), alle anderen den Server-Snapshots.
 */
export function TacticalMap({ mission, status, pose }: { mission: MissionSnapshot; status: GameStatus; pose?: PoseSource }) {
  const world = status.missionWorld ?? BODENBRUCH.world;
  const half = world.half;
  const k = half * 2 / NOMINAL;
  const relief = useMemo(() => reliefImage(world), [world]);
  const finds = useMemo(() => (world.pointsOfInterest ?? []).map(({ x, z }) => ({ x, z })), [world]);
  const model = tacticalMapModel(mission, status.players, status.ownId, finds);
  const ownMarker = useRef<SVGGElement>(null);
  const ownArrow = useRef<SVGPathElement>(null);
  const local = pose?.();
  useEffect(() => {
    if (!pose) return;
    let frame = requestAnimationFrame(function follow() {
      frame = requestAnimationFrame(follow);
      const current = pose();
      if (!current || !ownMarker.current || !ownArrow.current) return;
      ownMarker.current.setAttribute('transform', operatorTransform({ ...current, own: true }, half, k));
      ownArrow.current.setAttribute('transform', `rotate(${current.yaw * 180 / Math.PI})`);
    });
    return () => cancelAnimationFrame(frame);
  }, [pose, half, k]);
  const grid: number[] = [];
  for (let line = Math.ceil(-half / 100) * 100; line < half; line += 100) if (line > -half) grid.push(line);
  return <figure className="tactical-map">
    <svg viewBox={`${-half} ${-half} ${half * 2} ${half * 2}`} role="img" aria-label="Lagekarte">
      {relief && <image href={relief} x={-half} y={-half} width={half * 2} height={half * 2} preserveAspectRatio="none"/>}
      <g className="map-grid">
        {grid.map((line) => <path key={line} d={`M${line} ${-half}V${half}M${-half} ${line}H${half}`}/>)}
      </g>
      {model.creep && <g className="map-creep">
        {model.creep.map((zone, i) => <circle key={i} cx={zone.x} cy={zone.z} r={zone.radius}/>)}
      </g>}
      {model.intel && <g className="map-intel">
        {model.intel.areas.map((area, i) => <circle key={'a' + i} className="map-intel-area" cx={area.x} cy={area.z} r={area.radius}/>)}
        {model.intel.finds.map((find, i) => <circle key={'f' + i} className="map-intel-find" cx={find.x} cy={find.z} r={3.2 * k}/>)}
        {model.intel.nests.map((nest, i) => <path key={'n' + i} className="map-intel-nest"
          d={`M${nest.x - 3.5 * k} ${nest.z - 3.5 * k}L${nest.x + 3.5 * k} ${nest.z + 3.5 * k}M${nest.x + 3.5 * k} ${nest.z - 3.5 * k}L${nest.x - 3.5 * k} ${nest.z + 3.5 * k}`}/>)}
      </g>}
      {model.balloon && <Zone site={model.balloon} k={k}/>}
      {model.objectives.map((objective) => <Pin key={objective.id} x={objective.x} z={objective.z} k={k} half={half} state={objective.state}
        label={objective.label} className={objective.primary ? 'objective primary' : 'objective secondary'}>
        <rect className="map-shape" x={objective.primary ? -4.5 : -3.6} y={objective.primary ? -4.5 : -3.6} width={objective.primary ? 9 : 7.2}
          height={objective.primary ? 9 : 7.2} transform="rotate(45)"/>
        {objective.state === 'done' && <path className="map-glyph" d="M-2.6 .2 -.8 2 2.8-1.8"/>}
        {objective.state === 'lost' && <path className="map-glyph" d="M-2.4-2.4 2.4 2.4M2.4-2.4-2.4 2.4"/>}
      </Pin>)}
      {model.albatross && <Pin x={model.albatross.x} z={model.albatross.z} k={k} half={half} state={model.albatross.state}
        label={model.albatross.label} className="extraction albatross">
        <circle className="map-badge" r="7.5"/>
        <path className="map-shape" d="M0-4.6 4 3.6 0 1.7-4 3.6Z"/>
        {model.albatross.state === 'lost' && <path className="map-glyph" d="M-3.4-3.4 3.4 3.4M3.4-3.4-3.4 3.4"/>}
      </Pin>}
      {model.balloon && <Pin x={model.balloon.x} z={model.balloon.z} k={k} half={half} state={model.balloon.state}
        label={model.balloon.label} className="extraction balloon">
        <path className="map-tether" d="M0 1.5V7"/>
        <ellipse className="map-shape" cy="-2.5" rx="4.2" ry="5"/>
      </Pin>}
      {model.operators.map((operator) => {
        const followed = operator.own && !operator.down && local ? { ...operator, ...local } : operator;
        return <g key={operator.id} ref={followed !== operator ? ownMarker : undefined}
          className={`map-operator ${operator.own ? 'own' : ''} ${operator.down ? 'down' : ''} ${operator.offline ? 'offline' : ''}`}
          style={{ '--slot-color': hex(TEAM_COLORS[operator.slot] ?? 0xffffff) } as CSSProperties} transform={operatorTransform(followed, half, k)}>
          {operator.down
            ? <path className="map-glyph" d="M-3.5-3.5 3.5 3.5M3.5-3.5-3.5 3.5"/>
            : <path ref={followed !== operator ? ownArrow : undefined} d="M0-6.5 4.6 4.8 0 2.4-4.6 4.8Z" transform={`rotate(${followed.yaw * 180 / Math.PI})`}/>}
        </g>;
      })}
      {/* Markierungen über den Operatorn: eine nahe Markierung bleibt neben dem eigenen Pfeil sichtbar. */}
      {model.pings.map((ping) => <g key={ping.key} className={`map-ping${ping.own ? ' own' : ''}`}
        style={{ '--slot-color': hex(TEAM_COLORS[ping.slot] ?? 0xffffff) } as CSSProperties}
        transform={`translate(${Math.max(-half, Math.min(half, ping.x))} ${Math.max(-half, Math.min(half, ping.z))}) scale(${k})`}>
        {ping.fresh && <circle className="map-ping-flash" cy="-3.5" r="6"/>}
        <path d="M0 0-2.5-3.5A4.3 4.3 0 1 1 2.5-3.5Z"/>
        <circle className="map-ping-dot" cy="-7" r="1.5"/>
      </g>)}
      <g className="map-frame" transform={`translate(${-half} ${-half}) scale(${k})`}>
        <text x={NOMINAL - 10} y="16" textAnchor="end">N ▲</text>
        <path d={`M10 ${NOMINAL - 10}h${100 / k}`}/>
        <text x="10" y={NOMINAL - 15}>100 m</text>
      </g>
    </svg>
    <figcaption className="map-legend">
      <span className="legend-primary"><i/>Hauptziel</span>
      <span className="legend-secondary"><i/>Nebenziel</span>
      <span className="legend-extraction"><i/>Extraktion</span>
      <span className="legend-inactive"><i/>Noch nicht aktiv</span>
      {model.creep && <span className="legend-creep"><i/>Kriechgeflecht</span>}
      <span className="legend-ping"><i/>Markierung · {bindings.label('PING')}</span>
    </figcaption>
  </figure>;
}
