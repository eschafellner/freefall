import * as T from 'three';
import { NET, SUPPORT, TACTICAL, groundHeight } from '@freefall/shared';
import type { StrikeEffect } from '@freefall/shared';
import { TACTICAL_RENDER_ORDER } from './TacticalView.ts';
import type { SupportSnapshot, WorldDefinition } from '@freefall/shared';

/**
 * Unterstützung über Funk (8.4B) und Orbitalschlag (Taktikausrüstung): Warnkreis am Ziel, die fallende Nachschubkapsel mit
 * Rauchfahne und die gelandete Kapsel; beim Orbitalschlag ein Leitstrahl vom Ziel in den Himmel und das anfliegende Geschoss.
 * Die Einschläge zeichnet die Explosionsdarstellung der Granaten (`blast`-Ereignisse), den Orbitalschlag zusätzlich
 * `TacticalView`.
 */
const DROP_HEIGHT = 140;
/** Die Kapsel ist in den letzten Sekunden vor der Landung zu sehen. */
const FALL_SECONDS = 2.4;
/** Orbitalschlag: Höhe, aus der das Geschoss sichtbar anfliegt, und seine letzte Flugzeit. */
const STRIKE_HEIGHT = 320;
const STRIKE_SECONDS = .55;
const STRIKE = TACTICAL['orbital-strike'].effect as StrikeEffect;

interface Call {
  readonly group: T.Group;
  readonly ring: T.Mesh<T.RingGeometry, T.MeshBasicMaterial>;
  readonly pod?: T.Group;
  readonly inner?: T.Mesh<T.RingGeometry, T.MeshBasicMaterial>;
  readonly beam?: T.Mesh<T.CylinderGeometry, T.MeshBasicMaterial>;
  readonly shell?: T.Mesh<T.CylinderGeometry, T.MeshBasicMaterial>;
}

export class SupportView {
  readonly root = new T.Group();
  private readonly world: WorldDefinition;
  private readonly calls = new Map<number, Call>();
  private readonly hull = new T.MeshStandardMaterial({ color: 0x5d6656, roughness: .6, metalness: .5 });
  private readonly band = new T.MeshStandardMaterial({ color: 0xe6e0d0, emissive: 0x4ab0ff, emissiveIntensity: .8 });
  private readonly trail = new T.MeshBasicMaterial({ color: 0xd8d2c4, transparent: true, opacity: .35, depthWrite: false });

  constructor(world: WorldDefinition) {
    this.world = world;
    this.root.name = 'Unterstützung';
  }

  private pod(): T.Group {
    const pod = new T.Group();
    const body = new T.Mesh(new T.CylinderGeometry(.75, .95, 2.6, 10), this.hull);
    body.position.y = 1.3;
    body.castShadow = true;
    const band = new T.Mesh(new T.CylinderGeometry(.78, .78, .25, 10), this.band);
    band.position.y = 1.9;
    const cap = new T.Mesh(new T.ConeGeometry(.78, .9, 10), this.hull);
    cap.position.y = 3.05;
    const trail = new T.Mesh(new T.CylinderGeometry(.35, .9, 18, 8, 1, true), this.trail);
    trail.name = 'trail';
    trail.position.y = 12;
    pod.add(body, band, cap, trail);
    return pod;
  }

  update(support: SupportSnapshot | undefined, tick: number, now: number, reducedMotion: boolean): void {
    const seen = new Set<number>();
    for (const call of support?.calls ?? []) {
      seen.add(call.id);
      let view = this.calls.get(call.id);
      if (!view) {
        const group = new T.Group();
        const barrage = call.kind === 'barrage';
        const strike = call.kind === 'orbital-strike';
        const radius = strike ? STRIKE.outerRadius : barrage ? SUPPORT.barrage.radius : SUPPORT.supply.crushRadius + .6;
        const ring = new T.Mesh(new T.RingGeometry(radius - (barrage || strike ? .35 : .2), radius, 64),
          new T.MeshBasicMaterial({ color: barrage || strike ? 0xff4a2a : 0x4ab0ff, transparent: true, opacity: .7, depthWrite: false, side: T.DoubleSide }));
        ring.rotation.x = -Math.PI / 2;
        ring.position.y = .06;
        group.add(ring);
        const pod = call.kind === 'supply' ? this.pod() : undefined;
        if (pod) group.add(pod);
        let inner: Call['inner'], beam: Call['beam'], shell: Call['shell'];
        if (strike) {
          const glow = (color: number, opacity: number) => new T.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false,
            blending: T.AdditiveBlending, side: T.DoubleSide, toneMapped: false });
          inner = new T.Mesh(new T.RingGeometry(STRIKE.innerRadius - .2, STRIKE.innerRadius, 40), glow(0xff3020, .5));
          inner.rotation.x = -Math.PI / 2;
          inner.position.y = .07;
          // Leitstrahl: vom Ziel senkrecht in den Himmel, sichtbar für den ganzen Trupp.
          beam = new T.Mesh(new T.CylinderGeometry(.16, .16, STRIKE_HEIGHT, 8, 1, true), glow(0xff3a24, .25));
          beam.position.y = STRIKE_HEIGHT / 2;
          shell = new T.Mesh(new T.CylinderGeometry(.45, .2, 28, 10, 1, true), glow(0xfff0d8, .95));
          shell.visible = false;
          beam.renderOrder = shell.renderOrder = inner.renderOrder = TACTICAL_RENDER_ORDER;
          group.add(inner, beam, shell);
        }
        const y = call.y ?? groundHeight(this.world, call.x, call.z);
        group.position.set(call.x, y, call.z);
        this.root.add(group);
        view = { group, ring, pod, inner, beam, shell };
        this.calls.set(call.id, view);
      }
      const until = (call.arrivesAt - tick) / NET.tickHz;
      const landed = until <= 0;
      const end = call.kind === 'barrage' ? SUPPORT.barrage.spanSeconds : 0;
      view.ring.visible = until > -end;
      view.ring.material.opacity = reducedMotion ? .6 : .45 + .3 * Math.abs(Math.sin(now / (until < 2 ? 90 : 220)));
      if (view.beam && view.shell && view.inner) {
        const delay = TACTICAL[call.kind].delaySeconds;
        const charge = 1 - Math.max(0, Math.min(1, until / delay));
        view.inner.visible = view.beam.visible = until > 0;
        view.beam.material.opacity = (.14 + .4 * charge) * (reducedMotion ? 1 : .75 + .25 * Math.sin(now / 60));
        view.beam.scale.set(1 + 1.5 * charge, 1, 1 + 1.5 * charge);
        // Das Geschoss stürzt in der letzten halben Sekunde aus dem Orbit herab.
        const falling = until > 0 && until <= STRIKE_SECONDS;
        view.shell.visible = falling;
        if (falling) view.shell.position.y = 14 + (until / STRIKE_SECONDS) ** 1.15 * STRIKE_HEIGHT;
      }
      if (view.pod) {
        const falling = !landed && until <= FALL_SECONDS;
        view.pod.visible = landed || falling;
        view.pod.position.y = landed ? 0 : (until / FALL_SECONDS) ** 1.6 * DROP_HEIGHT;
        const trail = view.pod.getObjectByName('trail')!;
        trail.visible = falling || (landed && until > -1.5);
      }
    }
    for (const [id, view] of this.calls) if (!seen.has(id)) { view.group.removeFromParent(); this.calls.delete(id); }
  }
}
