import { useEffect, useMemo, useRef } from 'react';
import { BODENBRUCH, TEAM_COLORS, formatClock } from '@freefall/shared';
import type { MissionSnapshot } from '@freefall/shared';
import type { GameStatus } from '../game/Game.ts';
import { reliefCanvas } from './mapRelief.ts';
import { minimapPoint, tacticalMapModel } from './tacticalMap.ts';
import type { MapMarkerState, MapPose, PoseSource, TacticalMapModel } from './tacticalMap.ts';

/** Sichtweite der Minimap: Radius in Metern. */
export const MINIMAP_RANGE = 80;

const COLORS = { primary: '#f2b464', secondary: '#8fd3e6', extraction: '#9fe0bf', grey: '#5b6461', greyEdge: '#2a3230', edge: '#050a0b',
  lost: '#ff9a7a', down: '#d0705a' } as const;
const hex = (color: number) => `#${color.toString(16).padStart(6, '0')}`;

/** Milliseconds a new ping flashes on the minimap. */
const PING_FLASH = 1600;

/** Map pin of a squad ping: the tip marks the point, the head carries the team colour. */
function pin(context: CanvasRenderingContext2D, x: number, y: number, s: number, color: string): void {
  const head = y - 7 * s;
  context.beginPath();
  context.arc(x, head, 4.3 * s, Math.PI / 2 + .62, Math.PI / 2 - .62);
  context.lineTo(x, y);
  context.closePath();
  context.fillStyle = color;
  context.fill();
  context.lineWidth = 1.3 * s;
  context.lineJoin = 'round';
  context.strokeStyle = COLORS.edge;
  context.stroke();
  context.beginPath();
  context.arc(x, head, 1.5 * s, 0, Math.PI * 2);
  context.fillStyle = COLORS.edge;
  context.fill();
}

interface Paint { fill: string; stroke: string; alpha: number }
function paint(state: MapMarkerState, color: string): Paint {
  if (state === 'inactive' || state === 'lost') return { fill: COLORS.grey, stroke: COLORS.greyEdge, alpha: .8 };
  if (state === 'done') return { fill: COLORS.extraction, stroke: COLORS.edge, alpha: .72 };
  return { fill: color, stroke: COLORS.edge, alpha: 1 };
}

function draw(context: CanvasRenderingContext2D, size: number, dpr: number, relief: HTMLCanvasElement | null, half: number,
  model: TacticalMapModel, pose: MapPose, now: number, seen: Map<string, number>): void {
  const r = size / 2;
  const u = dpr * Math.max(.85, Math.min(1.25, size / dpr / 180));
  const inner = r - 2 * dpr;
  const scale = inner / MINIMAP_RANGE;
  const cos = Math.cos(-pose.yaw), sin = Math.sin(-pose.yaw);
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.clearRect(0, 0, size, size);
  context.save();
  context.beginPath();
  context.arc(r, r, inner, 0, Math.PI * 2);
  context.clip();
  context.fillStyle = '#0b1314';
  context.fillRect(0, 0, size, size);
  // Gelände und Zonen in Weltkoordinaten.
  context.setTransform(scale * cos, scale * sin, -scale * sin, scale * cos,
    r - scale * (cos * pose.x - sin * pose.z), r - scale * (sin * pose.x + cos * pose.z));
  if (relief) {
    context.globalAlpha = 1;
    context.drawImage(relief, -half, -half, half * 2, half * 2);
    context.globalAlpha = 1;
  }
  const balloon = model.balloon;
  if (balloon && (balloon.state === 'active' || balloon.state === 'live')) {
    context.beginPath();
    context.arc(balloon.x, balloon.z, Math.max(balloon.radius, 7 * u / scale), 0, Math.PI * 2);
    context.fillStyle = balloon.state === 'live' ? '#9fe0bf26' : '#9fe0bf14';
    context.fill();
    context.setLineDash([4 * u / scale, 3 * u / scale]);
    context.lineWidth = u / scale;
    context.strokeStyle = COLORS.extraction;
    context.stroke();
    context.setLineDash([]);
  }
  context.setTransform(1, 0, 0, 1, 0, 0);
  // Blickfeld und Entfernungsring (40 m).
  context.beginPath();
  context.moveTo(r, r);
  context.arc(r, r, inner, -Math.PI / 2 - .6, -Math.PI / 2 + .6);
  context.closePath();
  context.fillStyle = '#ffffff0c';
  context.fill();
  context.beginPath();
  context.arc(r, r, inner / 2, 0, Math.PI * 2);
  context.strokeStyle = '#ffffff16';
  context.lineWidth = dpr;
  context.stroke();

  const rim = inner - 8 * u;
  /** Ziele und Extraktion außerhalb der Reichweite hängen am Rand, solange sie aktiv sind. */
  const place = (x: number, z: number, clampToRim: boolean) => {
    const p = minimapPoint(pose, x, z, scale);
    const distance = Math.hypot(p.x, p.y);
    if (distance <= rim) return { x: r + p.x, y: r + p.y, edge: false };
    if (!clampToRim) return undefined;
    return { x: r + p.x * rim / distance, y: r + p.y * rim / distance, edge: true };
  };
  const pulse = (x: number, y: number, color: string) => {
    const t = (now % 1400) / 1400;
    context.globalAlpha = .9 * (1 - t);
    context.beginPath();
    context.arc(x, y, (5.4 + 9.9 * t) * u, 0, Math.PI * 2);
    context.strokeStyle = color;
    context.lineWidth = u;
    context.stroke();
    context.globalAlpha = 1;
  };
  const glyph = (x: number, y: number, s: number, color: string, check: boolean) => {
    context.beginPath();
    if (check) { context.moveTo(x - 2.6 * s, y + .2 * s); context.lineTo(x - .8 * s, y + 2 * s); context.lineTo(x + 2.8 * s, y - 1.8 * s); }
    else { context.moveTo(x - 2.4 * s, y - 2.4 * s); context.lineTo(x + 2.4 * s, y + 2.4 * s); context.moveTo(x + 2.4 * s, y - 2.4 * s); context.lineTo(x - 2.4 * s, y + 2.4 * s); }
    context.strokeStyle = color;
    context.lineWidth = 1.6 * s;
    context.lineCap = 'round';
    context.stroke();
  };
  const reachable = (state: MapMarkerState) => state === 'active' || state === 'live';

  for (const objective of model.objectives) {
    const at = place(objective.x, objective.z, reachable(objective.state));
    if (!at) continue;
    const color = objective.primary ? COLORS.primary : COLORS.secondary;
    const look = paint(objective.state, color);
    const s = u * (at.edge ? .8 : 1);
    if (objective.state === 'live') pulse(at.x, at.y, color);
    const d = (objective.primary ? 6.4 : 5.1) * s;
    context.globalAlpha = look.alpha;
    context.beginPath();
    context.moveTo(at.x, at.y - d); context.lineTo(at.x + d, at.y); context.lineTo(at.x, at.y + d); context.lineTo(at.x - d, at.y);
    context.closePath();
    const hollow = !objective.primary && objective.state !== 'done';
    context.fillStyle = hollow ? '#0b1314' : look.fill;
    context.fill();
    context.lineWidth = (hollow ? 2 : 1.3) * s;
    context.strokeStyle = hollow ? look.fill : look.stroke;
    context.stroke();
    if (objective.state === 'done') glyph(at.x, at.y, s, '#061012', true);
    if (objective.state === 'lost') glyph(at.x, at.y, s, COLORS.lost, false);
    context.globalAlpha = 1;
  }

  const ship = model.albatross;
  const shipAt = ship && place(ship.x, ship.z, reachable(ship.state));
  if (ship && shipAt) {
    const look = paint(ship.state, COLORS.extraction);
    const s = u * (shipAt.edge ? .8 : 1);
    if (ship.state === 'live') pulse(shipAt.x, shipAt.y, COLORS.extraction);
    context.globalAlpha = look.alpha;
    // Rundes Abzeichen, damit der Albatross am Rand nicht wie ein Operatorpfeil aussieht.
    context.beginPath();
    context.arc(shipAt.x, shipAt.y, 7.5 * s, 0, Math.PI * 2);
    context.fillStyle = '#0b1314';
    context.fill();
    context.lineWidth = 1.5 * s;
    context.strokeStyle = look.fill;
    context.stroke();
    context.beginPath();
    context.moveTo(shipAt.x, shipAt.y - 4.6 * s); context.lineTo(shipAt.x + 4 * s, shipAt.y + 3.6 * s);
    context.lineTo(shipAt.x, shipAt.y + 1.7 * s); context.lineTo(shipAt.x - 4 * s, shipAt.y + 3.6 * s);
    context.closePath();
    context.fillStyle = look.fill;
    context.fill();
    if (ship.state === 'lost') glyph(shipAt.x, shipAt.y, s * 1.3, COLORS.lost, false);
    context.globalAlpha = 1;
  }

  const balloonAt = balloon && place(balloon.x, balloon.z, reachable(balloon.state));
  if (balloon && balloonAt) {
    const look = paint(balloon.state, COLORS.extraction);
    const s = u * (balloonAt.edge ? .8 : 1);
    if (balloon.state === 'live') pulse(balloonAt.x, balloonAt.y, COLORS.extraction);
    context.globalAlpha = look.alpha;
    context.beginPath();
    context.moveTo(balloonAt.x, balloonAt.y + 1.5 * s); context.lineTo(balloonAt.x, balloonAt.y + 7 * s);
    context.strokeStyle = look.fill;
    context.lineWidth = 1.2 * s;
    context.stroke();
    context.beginPath();
    context.ellipse(balloonAt.x, balloonAt.y - 2.5 * s, 4.2 * s, 5 * s, 0, 0, Math.PI * 2);
    context.fillStyle = look.fill;
    context.fill();
    context.lineWidth = 1.3 * s;
    context.strokeStyle = look.stroke;
    context.stroke();
    context.globalAlpha = 1;
  }

  // Markierungen hängen immer am Rand, wenn sie außer Reichweite liegen; neue pulsieren kurz in der Teamfarbe.
  for (const ping of model.pings) {
    const at = place(ping.x, ping.z, true)!;
    const color = hex(TEAM_COLORS[ping.slot] ?? 0xffffff);
    const s = u * (at.edge ? .85 : 1);
    // Schon ältere Markierungen (z. B. beim Einblenden der Minimap) blinken nicht mehr auf.
    if (!seen.has(ping.key)) seen.set(ping.key, ping.fresh ? now : -Infinity);
    const age = now - seen.get(ping.key)!;
    if (age < PING_FLASH) {
      const t = (age % (PING_FLASH / 2)) / (PING_FLASH / 2);
      context.globalAlpha = 1 - t;
      context.beginPath();
      context.arc(at.x, at.y - 3.5 * s, (5 + 11 * t) * u, 0, Math.PI * 2);
      context.strokeStyle = color;
      context.lineWidth = 1.4 * u;
      context.stroke();
      context.globalAlpha = 1;
    }
    pin(context, at.x, at.y, s, color);
  }
  for (const key of seen.keys()) if (!model.pings.some((ping) => ping.key === key)) seen.delete(key);

  const arrow = (x: number, y: number, angle: number, s: number, fill: string, stroke: string, width: number) => {
    context.save();
    context.translate(x, y);
    context.rotate(angle);
    context.beginPath();
    context.moveTo(0, -6.5 * s); context.lineTo(4.6 * s, 4.8 * s); context.lineTo(0, 2.4 * s); context.lineTo(-4.6 * s, 4.8 * s);
    context.closePath();
    context.fillStyle = fill;
    context.fill();
    context.lineWidth = width * s;
    context.lineJoin = 'round';
    context.strokeStyle = stroke;
    context.stroke();
    context.restore();
  };
  for (const operator of model.operators) {
    if (operator.own) continue;
    const at = place(operator.x, operator.z, !operator.offline && !operator.down);
    if (!at) continue;
    const s = u * (at.edge ? .8 : 1);
    context.globalAlpha = operator.offline ? .35 : 1;
    if (operator.down) glyph(at.x, at.y, s * 1.45, COLORS.down, false);
    else arrow(at.x, at.y, operator.yaw - pose.yaw, s, hex(TEAM_COLORS[operator.slot] ?? 0xffffff), COLORS.edge, 1.2);
    context.globalAlpha = 1;
  }
  const own = model.operators.find((operator) => operator.own);
  if (own?.down) glyph(r, r, u * 1.6, COLORS.down, false);
  else arrow(r, r, 0, u * 1.3, own ? hex(TEAM_COLORS[own.slot] ?? 0xffffff) : '#ffffff', '#ffffff', 1.4);
  context.restore();

  // Rand, Nordmarke und Kursmarke oben.
  context.beginPath();
  context.arc(r, r, inner, 0, Math.PI * 2);
  context.strokeStyle = '#ffffff38';
  context.lineWidth = 1.5 * dpr;
  context.stroke();
  context.beginPath();
  context.moveTo(r, 1.5 * dpr); context.lineTo(r, 7 * u);
  context.strokeStyle = COLORS.primary;
  context.lineWidth = 2 * dpr;
  context.stroke();
  const north = minimapPoint(pose, pose.x, pose.z - 1, 1);
  const nx = r + north.x * (inner - 9 * u), ny = r + north.y * (inner - 9 * u);
  context.font = `600 ${Math.round(9 * u)}px "IBM Plex Mono", ui-monospace, monospace`;
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.lineWidth = 3 * dpr;
  context.strokeStyle = '#050a0b';
  context.strokeText('N', nx, ny);
  context.fillStyle = '#eef1e8';
  context.fillText('N', nx, ny);
}

/**
 * Dauerhafte Minimap oben rechts: kursfest (Blickrichtung oben), 80 m Radius, gleiche Symbole und Zustände wie die
 * Lagekarte auf TAB. Gezeichnet wird je Frame in ein Canvas, ohne React-Renderings: die eigene Position kommt aus der
 * Prediction, Operator, Ziele und Extraktion aus dem letzten Status.
 */
export function Minimap({ mission, status, pose }: { mission: MissionSnapshot; status: GameStatus; pose?: PoseSource }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const world = status.missionWorld ?? BODENBRUCH.world;
  const model = useMemo(() => tacticalMapModel(mission, status.players, status.ownId), [mission, status.players, status.ownId]);
  const latest = useRef(model);
  latest.current = model;
  const fallback = useRef<MapPose>({ x: 0, z: 0, yaw: 0 });
  const ownSnapshot = model.operators.find((operator) => operator.own);
  if (ownSnapshot) fallback.current = ownSnapshot;

  useEffect(() => {
    const element = canvas.current;
    const context = element?.getContext('2d');
    if (!element || !context) return;
    const relief = reliefCanvas(world);
    let size = 0, dpr = 1;
    const seen = new Map<string, number>();
    const resize = () => {
      dpr = Math.min(2, window.devicePixelRatio || 1);
      size = Math.round(element.clientWidth * dpr);
      if (element.width !== size) element.width = element.height = size;
    };
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    resize();
    let frame = requestAnimationFrame(function paintFrame(now) {
      frame = requestAnimationFrame(paintFrame);
      if (size > 0) draw(context, size, dpr, relief, world.half, latest.current, pose?.() ?? fallback.current, now, seen);
    });
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [world, pose]);

  const hour = status.weather?.hour;
  // Ortszeit unter der Karte: ein Blick genügt, um zu sehen, wann es dunkel wird.
  return <div className="minimap" aria-hidden="true"><canvas ref={canvas}/>
    {hour !== undefined && <span className="minimap-clock">{formatClock(hour)}</span>}</div>;
}
