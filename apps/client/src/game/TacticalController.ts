import { DEFAULT_TACTICAL, DESIGNATOR, NET, SQUAD_TACTICAL, TACTICAL, TACTICAL_FEEDBACK, matchPattern } from '@freefall/shared';
import type { MissionSnapshot, PlayerState, SupportKind, SupportSnapshot, TacticalCommand, TacticalId, TacticalState } from '@freefall/shared';
import type { PointerCapture } from '../input/DesktopInput.ts';
import { TacticalPad } from '../ui/TacticalPad.ts';
import type { PadEntry } from '../ui/TacticalPad.ts';

/**
 * Taktikausrüstung im Client: STRG öffnet und schließt das Eingabefeld, das Muster geht an den Server, seine Rückmeldung
 * schließt das Feld (OBD-7 gezogen) oder zeigt den Fehler. Der Server bleibt maßgeblich; der Snapshot gleicht den
 * lokalen Zustand ab, falls eine Rückmeldung fehlt (Verbindungsabbruch, Tod, Ablauf).
 */
export type TacticalMode = 'idle' | 'pad' | 'armed';

/** Gerät im HUD und in der Liste des Felds. */
export interface TacticalEntry extends PadEntry {
  readonly seconds?: number;
  readonly charges?: number;
}

export interface TacticalHud {
  readonly mode: TacticalMode;
  readonly entries: readonly TacticalEntry[];
  /** Gezogene OBD-7: Gerät, Sekunden bis zum Wegstecken, schussbereit. */
  readonly armed?: { readonly name: string; readonly seconds: number; readonly ready: boolean };
  /** Eigene Verstärkung im freien Fall: Sekunden bis zur Landung. */
  readonly drop?: { readonly seconds: number };
  /** Selbst gefallen, Kameraden leben: sie können die Verstärkung rufen. */
  readonly fallen?: { readonly pattern: readonly number[] };
}

const clock = (seconds: number): string => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

/**
 * Eigene Geräte (Cooldown), Teamgeräte (gemeinsamer Countdown) und der Truppvorrat (Ladungen aus Relaiszielen), wie sie
 * das Feld und das HUD zeigen. `fallen`: gefallene Operator des Trupps (Verstärkung).
 */
export function tacticalEntries(state: TacticalState | undefined, support: Pick<SupportSnapshot, 'charges' | 'cooldowns'> | undefined,
  tick: number, fallen = 0): TacticalEntry[] {
  const entries: TacticalEntry[] = [];
  const timed = (id: TacticalId, until: number, idle = 'bereit', usable = true) => {
    const seconds = Math.max(0, Math.ceil((until - tick) / NET.tickHz));
    entries.push({ id, name: TACTICAL[id].displayName, pattern: TACTICAL[id].pattern, ready: !seconds && usable,
      status: seconds ? clock(seconds) : idle, ...(seconds && { seconds }) });
  };
  for (const id of DEFAULT_TACTICAL) timed(id, state?.cooldowns?.[id] ?? 0);
  for (const id of SQUAD_TACTICAL) {
    const definition = TACTICAL[id];
    if (definition.pool === 'team') {
      const reinforcement = definition.effect.kind === 'reinforcement';
      timed(id, support?.cooldowns?.[id] ?? 0, reinforcement ? fallen ? `${fallen} gefallen` : 'kein Bedarf' : 'bereit', !reinforcement || fallen > 0);
      continue;
    }
    const count = support?.charges?.[id as SupportKind] ?? 0;
    entries.push({ id, name: definition.displayName, pattern: definition.pattern, ready: count > 0,
      status: count ? `×${count}` : 'keine Ladung', charges: count });
  }
  return entries;
}

/** Meldungen zu den Rückmeldecodes, im Feld (`pad`) oder als Hinweis. */
const PAD_ERRORS: Readonly<Record<string, string>> = {
  [TACTICAL_FEEDBACK.wrong]: 'Falsches Muster · erneut zeichnen',
  [TACTICAL_FEEDBACK.cooldown]: 'Gerät lädt noch',
  [TACTICAL_FEEDBACK.noCharge]: 'Keine Ladung verfügbar',
  [TACTICAL_FEEDBACK.radioBusy]: 'Funk belegt · gleich erneut',
  [TACTICAL_FEEDBACK.teamCooldown]: 'Teamcountdown läuft',
  [TACTICAL_FEEDBACK.noFallen]: 'Keine Verstärkung nötig',
};
const NOTICES: Readonly<Record<string, string>> = {
  [TACTICAL_FEEDBACK.busy]: 'Taktikausrüstung: erst die laufende Aktion beenden',
  [TACTICAL_FEEDBACK.unavailable]: 'Taktikausrüstung nur im Einsatz am Boden',
  [TACTICAL_FEEDBACK.expired]: 'OBD-7 weggesteckt · kein Ziel markiert',
  [TACTICAL_FEEDBACK.miss]: 'Pfeil ohne Ziel · Ausrüstung bleibt bereit',
  [TACTICAL_FEEDBACK.noSky]: 'Kein freier Himmel über dem Ziel · Ausrüstung bleibt bereit',
  [TACTICAL_FEEDBACK.noCharge]: 'Keine Ladung mehr · der Trupp hat sie verbraucht',
  [TACTICAL_FEEDBACK.radioBusy]: 'Funk belegt · gleich erneut',
  [TACTICAL_FEEDBACK.noGround]: 'Kein ebener, freier Platz am Ziel · Ausrüstung bleibt bereit',
  [TACTICAL_FEEDBACK.noFallen]: 'Keine Verstärkung nötig · Ausrüstung bleibt bereit',
  [TACTICAL_FEEDBACK.teamCooldown]: 'Teamcountdown läuft',
};

export interface TacticalHooks {
  /** Einmaliger Befehl für den nächsten Input. */
  command(command: TacticalCommand): void;
  /** Mauserfassung an das Feld geben bzw. zurück an die Kamera. */
  capture(capture: PointerCapture | undefined): void;
  submit(pattern: number[]): void;
  notice(text: string, now: number): void;
}

/** Nach so vielen ms ohne passenden Serverzustand gilt der Snapshot. */
const SYNC_GRACE_MS = 600;

export class TacticalController {
  mode: TacticalMode = 'idle';
  /** Gerät der gezogenen OBD-7 und lokal geschätzter Bereitschaftszeitpunkt. */
  equipment?: TacticalId;
  private armedAt = 0;
  private changedAt = 0;
  private submitted?: TacticalId;
  /** Nach dem Pfeil feuert ein weiter gehaltener Abzug nicht die Waffe (wie am Server), bis er losgelassen wird. */
  latched = false;
  /** Letzte Geräteliste (Restzeit in der Cooldown-Meldung). */
  private entries: readonly TacticalEntry[] = [];
  readonly pad: TacticalPad;
  private readonly hooks: TacticalHooks;

  constructor(parent: HTMLElement, hooks: TacticalHooks) {
    this.hooks = hooks;
    this.pad = new TacticalPad(parent);
    this.pad.onSubmit = (pattern) => {
      this.submitted = matchPattern(pattern);
      hooks.submit(pattern);
    };
  }

  private set(mode: TacticalMode, now: number): void {
    this.mode = mode;
    this.changedAt = now;
    if (mode === 'pad') {
      this.pad.show('LMB halten und Muster ziehen · STRG schließt');
      this.hooks.capture(this.pad);
    } else {
      this.pad.hide();
      this.hooks.capture(undefined);
    }
    if (mode !== 'armed') this.equipment = undefined;
    // Das Fadenkreuz stört über dem Feld; mit gezogener OBD-7 zielt es wieder.
    globalThis.document?.body?.classList.toggle('tactical-pad-open', mode === 'pad');
  }

  /** STRG. `blocked`: Grund, warum gerade keine Taktikausrüstung möglich ist. */
  toggle(now: number, blocked?: string): void {
    if (this.mode === 'idle') {
      if (blocked) { this.hooks.notice(blocked, now); return; }
      this.hooks.command('open');
      this.set('pad', now);
    } else {
      this.hooks.command('close');
      this.set('idle', now);
    }
  }

  /** Schließt ohne Befehl an den Server (Einsatzende, Tod, Verbindungsabbruch) oder mit (Mauserfassung verloren). */
  close(now: number, tellServer = false): void {
    if (this.mode === 'idle') return;
    if (tellServer) this.hooks.command('close');
    this.set('idle', now);
  }

  /** Rückmeldung des Servers. Liefert true, wenn der Code zur Taktikausrüstung gehört. */
  feedback(code: string, now: number): boolean {
    if (!code.startsWith('tactical-')) return false;
    if (code === TACTICAL_FEEDBACK.armed) {
      this.set('armed', now);
      this.equipment = this.submitted;
      this.armedAt = now;
      return true;
    }
    if (this.mode === 'pad' && PAD_ERRORS[code]) {
      const entry = this.entries.find(({ id }) => id === this.submitted);
      const waiting = (code === TACTICAL_FEEDBACK.cooldown || code === TACTICAL_FEEDBACK.teamCooldown) && entry?.seconds;
      this.pad.reject(waiting ? `${entry.name} ${code === TACTICAL_FEEDBACK.teamCooldown ? 'Teamcountdown' : 'lädt noch'} · ${entry.status}` : PAD_ERRORS[code], now);
      return true;
    }
    if (code === TACTICAL_FEEDBACK.busy || code === TACTICAL_FEEDBACK.unavailable) this.set('idle', now);
    if (code === TACTICAL_FEEDBACK.expired && this.mode === 'armed') this.set('idle', now);
    if (code === TACTICAL_FEEDBACK.called) return true;
    const text = NOTICES[code];
    if (text) this.hooks.notice(text, now);
    return true;
  }

  /** Abzug bei gezogener OBD-7: Der Pfeil fliegt (der Server bestätigt mit dem Snapshot), die Waffe kehrt zurück. */
  trigger(now: number): void {
    if (this.mode !== 'armed' || now - this.armedAt < DESIGNATOR.drawSeconds * 1000) return;
    this.set('idle', now);
    this.latched = true;
  }

  /** Abgleich mit dem eigenen Snapshot. */
  sync(own: PlayerState | undefined, now: number): void {
    const server = own && own.hp > 0 ? own.tactical?.mode : undefined;
    if (own && own.hp <= 0) { this.close(now); return; }
    if (now - this.changedAt < SYNC_GRACE_MS) return;
    const local = this.mode === 'idle' ? undefined : this.mode;
    if (server === local) return;
    if (!local && server === 'pad') {
      // Der Server hält das Feld noch offen, lokal ist es zu: erneut schließen.
      this.hooks.command('close');
      this.changedAt = now;
    } else if (!server) this.set('idle', now);
    else if (server === 'armed') {
      this.set('armed', now);
      this.equipment = own?.tactical?.equipment;
      this.armedAt = now - DESIGNATOR.drawSeconds * 1000;
    }
  }

  /** HUD und Geräteliste. */
  hud(own: PlayerState | undefined, mission: MissionSnapshot | undefined, tick: number, now: number, fallen = 0, alive = 0): TacticalHud {
    const entries = tacticalEntries(own?.tactical, mission?.support, tick, fallen);
    this.entries = entries;
    if (this.mode === 'pad') this.pad.setEntries(entries);
    const until = own?.tactical?.mode === 'armed' ? own.tactical.until : undefined;
    const id = this.equipment ?? own?.tactical?.equipment;
    const drop = own?.drop && own.hp > 0 && tick < own.drop.land ? { seconds: Math.max(0, Math.ceil((own.drop.land - tick) / NET.tickHz)) } : undefined;
    return {
      mode: this.mode, entries, ...(drop && { drop }),
      ...(own && own.hp <= 0 && alive > 0 && !mission?.result && { fallen: { pattern: TACTICAL.reinforcement.pattern } }),
      ...(this.mode === 'armed' && id && { armed: {
        name: TACTICAL[id].displayName,
        seconds: until ? Math.max(0, Math.ceil((until - tick) / NET.tickHz)) : DESIGNATOR.armedSeconds,
        ready: now - this.armedAt >= DESIGNATOR.drawSeconds * 1000,
      } }),
    };
  }

  update(now: number): void { this.pad.update(now); }

  dispose(): void { this.pad.dispose(); }
}
