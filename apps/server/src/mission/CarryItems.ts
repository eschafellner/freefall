/**
 * Tragegegenstände gestufter Ziele (8.4A): Brennstoffzelle, Ladung, Datenkern, Flugschreiber. Ein Operator trägt höchstens
 * einen Gegenstand. Solange er trägt, ist er langsamer, sprintet und hechtet nicht und benutzt nur die Sekundärwaffe
 * (`SimPlayer.carry`, `carryMobility`). Fällt er oder trennt er die Verbindung, liegt der Gegenstand an seiner Position.
 */
import { STAGE_RULES } from '@freefall/shared';
import type { CarryItemSnapshot, CarryKind, PositionXZ } from '@freefall/shared';
import type { SimPlayer } from '../simulation/Player.ts';

interface CarryItem extends PositionXZ {
  readonly id: string;
  readonly kind: CarryKind;
  carrier?: SimPlayer;
}

export class CarrySystem {
  private readonly items = new Map<string, CarryItem>();
  private serial = 0;
  /** Steigt bei jeder Änderung, damit der Raum einen neuen Zustand sendet. */
  revision = 0;

  get size(): number { return this.items.size; }

  spawn(kind: CarryKind, position: PositionXZ): string {
    const id = 'carry/' + ++this.serial;
    this.items.set(id, { id, kind, x: position.x, z: position.z });
    this.revision++;
    return id;
  }

  has(id: string): boolean { return this.items.has(id); }

  /** Entfernt Gegenstände einer erledigten Aufgabe (auch aus den Händen ihres Trägers). */
  remove(ids: readonly string[]): void {
    for (const id of ids) {
      const item = this.items.get(id);
      if (!item) continue;
      if (item.carrier) item.carrier.carry = undefined;
      this.items.delete(id);
      this.revision++;
    }
  }

  carriedBy(player: SimPlayer): CarryItem | undefined {
    if (!player.carry) return undefined;
    for (const item of this.items.values()) if (item.carrier === player) return item;
    return undefined;
  }

  /** Nimmt den nächsten Gegenstand am Boden auf. */
  pickUp(player: SimPlayer): CarryItem | undefined {
    if (player.carry || player.hp <= 0) return undefined;
    let best: CarryItem | undefined, range = STAGE_RULES.carryPickupRange ** 2;
    for (const item of this.items.values()) {
      if (item.carrier) continue;
      const distance = (item.x - player.x) ** 2 + (item.z - player.z) ** 2;
      if (distance <= range) { range = distance; best = item; }
    }
    if (!best) return undefined;
    best.carrier = player;
    player.carry = best.kind;
    this.revision++;
    return best;
  }

  /** Legt den getragenen Gegenstand an der Position des Operators ab. */
  drop(player: SimPlayer): CarryItem | undefined {
    const item = this.carriedBy(player);
    player.carry = undefined;
    if (!item) return undefined;
    item.carrier = undefined;
    item.x = Math.round(player.x * 100) / 100;
    item.z = Math.round(player.z * 100) / 100;
    this.revision++;
    return item;
  }

  /** Gibt den getragenen Gegenstand ab (er verschwindet). */
  consume(player: SimPlayer): CarryItem | undefined {
    const item = this.carriedBy(player);
    if (!item) return undefined;
    this.items.delete(item.id);
    player.carry = undefined;
    this.revision++;
    return item;
  }

  snapshot(): CarryItemSnapshot[] {
    return [...this.items.values()].map(({ id, kind, x, z, carrier }) => carrier
      ? { id, kind, x: Math.round(carrier.x * 100) / 100, z: Math.round(carrier.z * 100) / 100, carrier: carrier.id }
      : { id, kind, x, z });
  }
}
