import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NET, TACTICAL } from '@freefall/shared';
import type { MissionSnapshot, PlayerState, TacticalCommand } from '@freefall/shared';
import { TacticalController, tacticalEntries } from '../src/game/TacticalController.ts';
import { PAD_HIT_RADIUS, padPoint, strokeHits } from '../src/ui/TacticalPad.ts';
import { stagedAlerts } from '../src/ui/objectiveStages.ts';

/** Kleinster DOM-Ersatz für das Eingabefeld (Elemente, Attribute, Klassen). */
class FakeElement {
  readonly children: FakeElement[] = [];
  readonly attributes = new Map<string, string>();
  readonly style: Record<string, string> = {};
  hidden = false;
  className = '';
  textContent = '';
  innerHTML = '';
  parent?: FakeElement;
  readonly classList = {
    set: new Set<string>(),
    add: (...names: string[]) => { for (const name of names) this.classList.set.add(name); },
    remove: (...names: string[]) => { for (const name of names) this.classList.set.delete(name); },
    toggle: (name: string, on?: boolean) => { if (on ?? !this.classList.set.has(name)) this.classList.set.add(name); else this.classList.set.delete(name); },
    contains: (name: string) => this.classList.set.has(name),
  };
  setAttribute(key: string, value: string): void { this.attributes.set(key, value); }
  getAttribute(key: string): string | null { return this.attributes.get(key) ?? null; }
  append(...children: FakeElement[]): void { for (const child of children) { child.parent = this; this.children.push(child); } }
  appendChild(child: FakeElement): FakeElement { this.append(child); return child; }
  replaceChildren(...children: FakeElement[]): void { this.children.length = 0; this.append(...children); }
  remove(): void { this.parent?.children.splice(this.parent.children.indexOf(this), 1); }
}

function withDom<T>(run: () => T): T {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', { configurable: true, value: {
    createElement: () => new FakeElement(), createElementNS: () => new FakeElement(),
  } });
  try { return run(); } finally {
    if (original) Object.defineProperty(globalThis, 'document', original);
    else Reflect.deleteProperty(globalThis, 'document');
  }
}

test('a stroke selects every point it touches, in order, even when it races across one', () => {
  // Straight up the left column in one fast movement: 7, then 4, then 1.
  assert.deepEqual(strokeHits(padPoint(7), padPoint(1), []), [7, 4, 1]);
  assert.deepEqual(strokeHits(padPoint(7), padPoint(1), [7]), [4, 1], 'selected points do not count twice');
  assert.deepEqual(strokeHits(padPoint(1), padPoint(9), [1]), [5, 9], 'the diagonal passes the centre');
  // Between two rows, clear of the circles: nothing.
  const between = { x: padPoint(1).x, y: (padPoint(1).y + padPoint(4).y) / 2 };
  assert.deepEqual(strokeHits(between, { x: padPoint(3).x, y: between.y }, []), []);
  // Just inside the hit radius counts.
  const near = { x: padPoint(5).x + PAD_HIT_RADIUS - 1, y: padPoint(5).y };
  assert.deepEqual(strokeHits(near, near, []), [5]);
});

test('the device list shows the own cooldown and the squad charges', () => {
  const ready = tacticalEntries(undefined, undefined, 100);
  assert.deepEqual(ready.map(({ id, status, ready: on }) => [id, status, on]),
    [['orbital-strike', 'bereit', true], ['supply', 'keine Ladung', false], ['barrage', 'keine Ladung', false]]);
  const cooling = tacticalEntries({ cooldowns: { 'orbital-strike': 100 + 72 * NET.tickHz } }, { supply: 2 }, 100);
  assert.equal(cooling[0].status, '1:12');
  assert.equal(cooling[0].ready, false);
  assert.equal(cooling[1].status, '×2');
  assert.ok(cooling[1].ready);
});

test('STRG opens the pad, a drawn pattern goes to the server, its answer arms the OBD-7 or reports the error', () => withDom(() => {
  const commands: TacticalCommand[] = [];
  const submitted: number[][] = [];
  const notices: string[] = [];
  let capture: unknown;
  const parent = new FakeElement() as unknown as HTMLElement;
  const controller = new TacticalController(parent, {
    command: (command) => commands.push(command), capture: (next) => { capture = next; },
    submit: (pattern) => submitted.push(pattern), notice: (text) => notices.push(text),
  });
  controller.toggle(0, 'Taktikausrüstung nur im Einsatz');
  assert.equal(controller.mode, 'idle', 'blocked outside a mission');
  assert.deepEqual(notices, ['Taktikausrüstung nur im Einsatz']);

  controller.toggle(0);
  assert.equal(controller.mode, 'pad');
  assert.deepEqual(commands, ['open']);
  assert.equal(capture, controller.pad);
  // Draw 7-4-1-2-3: the cursor starts in the centre (point 5) – move off it first, then press and stroke.
  const pad = controller.pad;
  const to = (point: number, from: { x: number; y: number }) => {
    const target = padPoint(point);
    pad.move(target.x - from.x, target.y - from.y);
    return target;
  };
  let at = { x: padPoint(5).x, y: padPoint(5).y };
  pad.move(-40, 40);
  at = { x: at.x - 40, y: at.y + 40 };
  at = to(7, at);
  pad.down();
  for (const point of [4, 1, 2, 3]) at = to(point, at);
  pad.up();
  assert.deepEqual(submitted, [[7, 4, 1, 2, 3]]);

  assert.ok(controller.feedback('tactical-wrong', 10));
  assert.equal(controller.mode, 'pad', 'a wrong pattern keeps the pad open');
  assert.ok(controller.feedback('tactical-armed', 20));
  assert.equal(controller.mode, 'armed');
  assert.equal(controller.equipment, 'orbital-strike');
  assert.equal(capture, undefined, 'the mouse aims again');
  controller.trigger(100);
  assert.equal(controller.mode, 'armed', 'still drawing the pistol');
  controller.trigger(1000);
  assert.equal(controller.mode, 'idle');
  assert.ok(controller.latched, 'a held trigger does not fire the weapon afterwards');

  controller.toggle(2000);
  controller.feedback('tactical-armed', 2000);
  controller.toggle(2100);
  assert.equal(controller.mode, 'idle');
  assert.equal(commands.at(-1), 'close', 'STRG puts the OBD-7 away');
  assert.equal(controller.feedback('mission-other', 0), false, 'other codes are not tactical');
}));

test('the snapshot corrects a lost answer: armed on the server, closed pad, death', () => withDom(() => {
  const commands: TacticalCommand[] = [];
  const controller = new TacticalController(new FakeElement() as unknown as HTMLElement, {
    command: (command) => commands.push(command), capture: () => {}, submit: () => {}, notice: () => {},
  });
  const own = (tactical?: PlayerState['tactical'], hp = 100) => ({ id: 'a', hp, tactical }) as PlayerState;
  controller.sync(own({ mode: 'armed', equipment: 'orbital-strike', until: 500 }), 1000);
  assert.equal(controller.mode, 'armed');
  controller.toggle(5000);
  controller.feedback('tactical-armed', 5000);
  controller.toggle(5000);
  controller.toggle(5000);
  assert.equal(controller.mode, 'pad');
  controller.sync(own(undefined), 5100);
  assert.equal(controller.mode, 'pad', 'within the grace period the local pad stays');
  controller.sync(own(undefined), 6000);
  assert.equal(controller.mode, 'idle', 'the server never opened it');
  controller.sync(own({ mode: 'pad' }), 7000);
  assert.equal(commands.at(-1), 'close', 'a pad left open on the server is closed again');
  controller.toggle(8000);
  controller.sync(own(undefined, 0), 8100);
  assert.equal(controller.mode, 'idle', 'death closes everything');
}));

test('HUD lines name the incoming Orbitalschlag and the squad devices on STRG', () => {
  const mission = {
    tick: 1000, objectives: [], nests: [], missionId: 'bodenbruch', state: 'ACTIVE_MISSION', phase: 'DEPLOYED',
    support: { charges: { supply: 1, barrage: 2 }, intel: [],
      calls: [{ id: 1, kind: 'orbital-strike', operatorId: 'a', x: 0, z: 0, calledAt: 950, arrivesAt: 1060 }] },
  } as unknown as MissionSnapshot;
  const alerts = stagedAlerts(mission, 1000);
  assert.ok(alerts.some(({ label, value }) => label === TACTICAL['orbital-strike'].displayName && value === 'Einschlag in 2 s'));
  assert.ok(alerts.some(({ label, value }) => label === 'Funkfenster' && value?.includes('Nachschubabwurf ×1 · Sperrfeuer ×2 · STRG Taktikausrüstung')));
});
