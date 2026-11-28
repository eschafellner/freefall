/**
 * Missionsstrukturen gestufter Ziele (8.4A): Antennenmast, Generator und Ähnliches. Eine Struktur hat Lebenspunkte und
 * fällt bei 0 aus, wird aber nie endgültig zerstört (Entscheidung 28.11.2026): Eine Reparatur stellt einen Anteil der
 * Lebenspunkte wieder her. Der Schwarm greift nur Strukturen an, die gerade exponiert sind (laufender Uplink).
 */
import type { MissionEvent, StructureDefinition, StructureSnapshot } from '@freefall/shared';
import type { MeleeObject } from '../systems/combat.ts';

/** Abstand der Angriffspunkte vor der Oberfläche, damit die Nahkampfreichweite die Struktur von außen erreicht. */
const STRIKE_OFFSET = .35;

export interface MissionStructure extends StructureSnapshot {
  readonly definition: StructureDefinition;
  readonly strikePoints: readonly MeleeObject[];
}

export class MissionStructures {
  readonly entries = new Map<string, MissionStructure>();
  /** Angriffspunkte aller exponierten, intakten Strukturen (für die Zielwahl der Gegner). */
  readonly targets: MeleeObject[] = [];
  revision = 0;
  private readonly emit: (event: MissionEvent) => void;

  constructor(definitions: readonly StructureDefinition[], emit: (event: MissionEvent) => void) {
    this.emit = emit;
    for (const definition of definitions) {
      if (this.entries.has(definition.id)) throw new Error('Doppelte Struktur-ID ' + definition.id);
      const strikePoints: MeleeObject[] = [];
      const structure: MissionStructure = {
        definition, id: definition.id, x: definition.x, z: definition.z, hp: definition.maxHp, maxHp: definition.maxHp,
        state: 'INTACT', exposed: false, lastHitAt: 0, strikePoints,
      };
      const reach = definition.radius + STRIKE_OFFSET;
      strikePoints.push(...[[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dz]) => ({
        x: definition.x + dx * reach, z: definition.z + dz * reach,
        get hp() { return structure.exposed && structure.state !== 'DISABLED' ? structure.hp : 0; },
        damage: (amount: number, tick: number) => { this.damage(structure.id, amount, tick); },
      })));
      this.entries.set(definition.id, structure);
    }
  }

  get size(): number { return this.entries.size; }
  get(id: string): MissionStructure | undefined { return this.entries.get(id); }

  setExposed(id: string, exposed: boolean): void {
    const structure = this.entries.get(id);
    if (!structure || structure.exposed === exposed) return;
    structure.exposed = exposed;
    this.targets.length = 0;
    for (const entry of this.entries.values()) if (entry.exposed) this.targets.push(...entry.strikePoints);
    this.revision++;
  }

  damage(id: string, amount: number, tick: number): boolean {
    const structure = this.entries.get(id);
    if (!structure || structure.state === 'DISABLED' || !Number.isFinite(amount) || amount <= 0) return false;
    structure.hp = Math.max(0, structure.hp - amount);
    structure.lastHitAt = tick;
    structure.state = structure.hp ? 'DAMAGED' : 'DISABLED';
    this.revision++;
    if (!structure.hp) this.emit({ type: 'StructureDisabled', tick, structureId: id });
    return true;
  }

  /** Repariert eine ausgefallene Struktur auf `repairRestore` ihrer Lebenspunkte. */
  repair(id: string, operatorId: string, tick: number): boolean {
    const structure = this.entries.get(id);
    if (!structure || structure.state !== 'DISABLED') return false;
    structure.hp = Math.max(1, Math.round(structure.maxHp * structure.definition.repairRestore));
    structure.state = structure.hp >= structure.maxHp ? 'INTACT' : 'DAMAGED';
    this.revision++;
    this.emit({ type: 'StructureRepaired', tick, structureId: id, operatorId, hp: structure.hp });
    return true;
  }

  snapshot(): StructureSnapshot[] {
    return [...this.entries.values()].map(({ id, x, z, hp, maxHp, state, exposed, lastHitAt }) => ({ id, x, z, hp, maxHp, state, exposed, lastHitAt }));
  }
}
