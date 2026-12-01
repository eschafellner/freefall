import { useState } from 'react';
import { DIFFICULTIES, GALAXY_AREAS, GALAXY_PLANETS, MISSION_MODIFIERS, MISSION_REGISTRY, MISSION_TEMPLATES, NET, PLANET_MISSION_PROFILES,
  PLANET_REGISTRY, PROCEDURAL_CONTRACT_ID, RING_NAMES, SECTOR_BANDS, TIME_OF_DAY, TIME_OF_DAY_START, formatClock, galaxyNeighbours, isAttackable, isThreatened, isTimeOfDay,
  isWorldSeed, mapState, planetArea, planetDisplayName, planetSector } from '@freefall/shared';
import type { GalaxyPlanet, MissionGenerationSelection, MissionSnapshot, TimeOfDay } from '@freefall/shared';
import type { GameStatus } from '../game/Game.ts';
import { bindings } from '../input/Bindings.ts';
import { BiomeSymbol, GalaxyMap, PlanetGlyph } from './GalaxyMap.tsx';
import { BIOME_STYLES, STATE_LABELS } from './galaxyView.ts';
import { Terminal } from './Terminal.tsx';

export function OperatorManifest({ mission, status }: { mission: MissionSnapshot; status: GameStatus }) {
  return <ol className="carrier-manifest" aria-label="Operator-Status">
    {mission.operators.map((operator) => {
      const player = status.players.find(({ id }) => id === operator.id);
      const state = !operator.connected ? 'offline' : operator.ready ? 'ready' : operator.boarded ? 'boarded' : '';
      return <li key={operator.id} className={state}>
        <i aria-hidden="true"/>
        <span>{status.roster.find(({ id }) => id === operator.id)?.name ?? (operator.id === status.ownId ? 'Du' : `Operator ${(player?.slot ?? 0) + 1}`)}</span>
        <strong>{!operator.connected ? 'Verbindung unterbrochen' : operator.ready ? 'Bereit' : operator.boarded ? 'An Bord' : 'Auf dem Carrier'}</strong>
      </li>;
    })}
  </ol>;
}

/** Einsatzbeginn mit Ortszeit, ab der der Tag-Nacht-Wechsel läuft (2 min Echtzeit je Spielstunde). */
export const startLabel = (time: TimeOfDay) => `${TIME_OF_DAY[time]} · ${formatClock(TIME_OF_DAY_START[time])}`;

/** Eckdaten des gewählten Auftrags als Liste (Missionskonsole und TAB-Einsatzinfo am Carrier). */
export function missionParams(mission: MissionSnapshot): [string, string][] {
  const chosen = mission.selection;
  const plan = mission.plan;
  if (!chosen) return [];
  const params: [string, string][] = [
    ['Planet', planetDisplayName(chosen.planetId) ?? '–'],
    ['Schwierigkeit', DIFFICULTIES.find(({ id }) => id === chosen.difficultyId)?.displayName ?? '–'],
  ];
  if (plan?.world) params.push(['Einsatzbeginn', startLabel(plan.timeOfDay ?? 'day')]);
  if (plan) {
    params.push(['Gegnerlimit', String(plan.encounter.maxActiveEnemies)]);
    params.push(['Erste Verstärkung', `nach ${Math.ceil(plan.encounter.firstExtractionPressureTicks / NET.tickHz)} s`]);
    if (plan.modifiers.length) params.push(['Modifikatoren', plan.modifiers.map((id) => MISSION_MODIFIERS.get(id)?.displayName ?? id).join(', ')]);
    params.push(['Sammelpunkt', plan.extraction.balloon.label]);
    if (mission.debug) {
      params.push(['Missions-Seed', `${plan.seed} · v${plan.generatorVersion}`]);
      if (plan.world) params.push(['Welt-Seed', `${plan.world.seed} · v${plan.world.generatorVersion}`]);
    }
  }
  return params;
}

export function missionTitle(mission: MissionSnapshot): string | undefined {
  const chosen = mission.selection;
  return chosen && (mission.plan?.displayName ?? MISSION_REGISTRY.get(chosen.missionId)?.displayName);
}

/** Kurzlage eines Planeten: Kontrolle, Lage an der Front und Hinweis, warum (k)ein Einsatz möglich ist. */
function planetSituation(planet: GalaxyPlanet): string {
  const state = mapState(planet);
  if (state === 'capital') return 'Hauptwelt der Continuance. Operation Bodenbruch sichert die Landezone.';
  if (state === 'hinterland') return 'Ruhiges Hinterland ohne Feindkontakt. Kein Einsatz möglich.';
  if (state === 'contested') return 'Umkämpfte Front. Einsätze auf allen Schwierigkeitsstufen möglich.';
  if (state === 'swarm') return isAttackable(planet)
    ? 'Vom Schwarm gehalten. Grenzt an die Front, ist aber noch nicht freigegeben.'
    : 'Tief im Schwarmgebiet. Kein Einsatz möglich.';
  return isThreatened(planet) ? 'Welt der Continuance an der Front. Kein Einsatz nötig.' : 'Sichere Welt der Continuance. Kein Einsatz nötig.';
}

/** Planetkarte (Zoomstufe Planet): Name, Sektor, Kontrolle, Biom, Atmosphäre, Aufträge, Routen und Lorezeile. */
function PlanetCard({ planet }: { planet: GalaxyPlanet }) {
  const state = mapState(planet);
  const sector = planetSector(planet);
  const area = planetArea(planet);
  const biome = planet.biome ? BIOME_STYLES[planet.biome] : undefined;
  const neighbours = galaxyNeighbours(planet.id);
  const swarmRoutes = neighbours.filter(({ control }) => control === 'swarm').length;
  const deployable = PLANET_REGISTRY.get(planet.id);
  const contracts = deployable ? [...deployable.missions.map((id) => MISSION_REGISTRY.get(id)?.displayName ?? id),
    ...(deployable.biome || PLANET_MISSION_PROFILES.has(planet.id) ? [...MISSION_TEMPLATES.values()].map(({ displayName }) => displayName) : [])] : [];
  return <article className={'planet-card ' + state}>
    <header>
      <svg viewBox="-16 -16 32 32" width="30" height="30" aria-hidden="true"><g strokeWidth="1.8"><PlanetGlyph state={state} r={7} biome={planet.biome}/></g></svg>
      <div><strong>{planet.displayName}</strong>
        <span>{sector ? `${sector.id} ${sector.name} · ${area?.name}` : 'Zentrum der Galaxie'}</span></div>
    </header>
    <p className="planet-lore">{planet.lore}</p>
    <dl className="intel-params">
      <div><dt>Kontrolle</dt><dd>{STATE_LABELS[state]}{state === 'hinterland' && ' · Continuance'}</dd></div>
      <div><dt>Lage</dt><dd>{RING_NAMES[planet.ring]}{sector ? ' · Band ' + SECTOR_BANDS[sector.band] : ''}</dd></div>
      <div><dt>Biom</dt><dd>{biome ? <span className="biome-name"><BiomeSymbol biome={planet.biome!}/>{biome.label}</span>
        : planet.id === 'dev-ault' ? 'Felsiger Außenposten' : 'Nicht erkundet'}</dd></div>
      {biome && <div><dt>Atmosphäre</dt><dd>{biome.atmosphere}</dd></div>}
      <div><dt>Routen</dt><dd>{neighbours.length}{swarmRoutes ? ` · ${swarmRoutes} ins Schwarmgebiet` : ''}</dd></div>
      {contracts.length > 0 && <div><dt>Aufträge</dt><dd>{contracts.join(', ')}</dd></div>}
    </dl>
    <p className={'planet-situation ' + state}>{planetSituation(planet)}</p>
  </article>;
}

/**
 * Carrier-Station "Missionskonsole": links die Lagekarte der Continuance Armed Forces (Galaxie → Sektor → Planet), rechts die
 * Planetkarte mit der Auftragswahl (nur Host), das Lagebild des gewählten Auftrags und der Trupp.
 */
export function CarrierConsole({ mission, status, select, start, cancel, close, fault, reducedMotion = false }: {
  mission: MissionSnapshot; status: GameStatus; select: (value: MissionGenerationSelection) => void; start: () => void;
  /** Host: Boarding abbrechen, zurück zur Auftragswahl. */
  cancel: () => void; close: () => void; fault?: string; reducedMotion?: boolean;
}) {
  const plan = mission.plan;
  const chosen = mission.selection;
  const [focusId, setFocus] = useState<string | undefined>(chosen?.planetId);
  const [contract, setContract] = useState(plan || mission.fallback ? PROCEDURAL_CONTRACT_ID : chosen?.missionId ?? PROCEDURAL_CONTRACT_ID);
  const [difficultyId, setDifficulty] = useState(chosen?.difficultyId ?? mission.difficultyId);
  const [templateId, setTemplate] = useState(plan?.requestedTemplateId ?? '');
  const [seed, setSeed] = useState('');
  const [timeOfDay, setTimeOfDay] = useState<TimeOfDay>(plan?.timeOfDay ?? 'day');
  const [worldSeed, setWorldSeed] = useState('');
  const focus = focusId ? GALAXY_PLANETS.get(focusId) : undefined;
  const planet = focusId ? PLANET_REGISTRY.get(focusId) : undefined;
  const worldSelection = !!planet?.biome;
  const hasProcedural = worldSelection || (!!planet && PLANET_MISSION_PROFILES.has(planet.id));
  const templates = (planet && PLANET_MISSION_PROFILES.get(planet.id)?.templateIds) ?? [...MISSION_TEMPLATES.keys()];
  const generated = contract === PROCEDURAL_CONTRACT_ID;
  const focusPlanet = (id: string | undefined) => {
    setFocus(id);
    const next = id ? PLANET_REGISTRY.get(id) : undefined;
    if (!next || next.id === planet?.id) return;
    setTemplate('');
    setContract(next.biome || PLANET_MISSION_PROFILES.has(next.id) ? PROCEDURAL_CONTRACT_ID : next.missions[0]);
  };
  const commit = () => planet && select({ planetId: planet.id, missionId: contract, difficultyId,
    ...(worldSelection && timeOfDay !== 'day' ? { timeOfDay } : {}),
    ...(worldSelection && worldSeed !== '' ? { worldSeed: Number(worldSeed) } : {}),
    ...(generated && templateId ? { templateId } : {}), ...(generated && seed !== '' && mission.debug ? { seed: Number(seed) } : {}) });
  const seedValid = (seed === '' || isWorldSeed(Number(seed))) && (!worldSelection || worldSeed === '' || isWorldSeed(Number(worldSeed)));
  const title = missionTitle(mission);
  const params = missionParams(mission);
  const ready = mission.operators.filter(({ ready }) => ready).length;
  const boarding = mission.state === 'BOARDING';
  const front = GALAXY_AREAS.get('A');

  return <Terminal kicker="Skyfall Carrier · Missionskonsole" title="Lagekarte · Continuance Armed Forces" className="console-terminal galaxy-console"
    state={status.host ? 'Einsatzleitung' : 'Truppansicht'} onClose={close} closeKey={bindings.label('INTERACT')} fault={fault}
    actions={boarding
      ? status.host
        ? <button className="secondary" type="button" onClick={cancel}>Boarding abbrechen</button>
        : <p className="terminal-note">Boarding läuft · Die Einsatzleitung kann es an dieser Konsole abbrechen.</p>
      : status.host && chosen
        ? <button className="primary" type="button" onClick={start}>Boarding freigeben<span aria-hidden="true">↗</span></button>
        : <p className="terminal-note">{status.host ? 'Wähle einen umkämpften Planeten und erzeuge einen Auftrag, um das Boarding freizugeben.' : 'Die Einsatzleitung wählt den Auftrag und gibt das Boarding frei.'}</p>}>
    <div className="terminal-column galaxy-column">
      <GalaxyMap focusId={focusId} selectedId={chosen?.planetId} onFocus={focusPlanet} reducedMotion={reducedMotion}/>
    </div>
    <div className="terminal-column galaxy-side">
      {focus ? <PlanetCard planet={focus}/> : <article className="planet-card overview">
        <header><div><strong>Lage der Galaxie</strong><span>Statischer Krieg · Phase 1</span></div></header>
        <p className="planet-lore">Der Schwarm hält die äußeren Ringe der {front?.name}. Vier Welten an der Front sind umkämpft, die übrigen Bereiche sind ruhiges Hinterland.</p>
        <p className="terminal-note">Wähle einen Planeten auf der Karte oder einen Einsatz unter der Karte.</p>
      </article>}
      {status.host && !boarding && planet && <div className="galaxy-order">
        <h3>Auftrag für {planet.displayName}</h3>
        <div className="terminal-fields">
          <label className="wide">Auftrag
            <select value={contract} onChange={(event) => setContract(event.target.value)}>
              {hasProcedural && <option value={PROCEDURAL_CONTRACT_ID}>Prozeduraler Auftrag</option>}
              {planet.missions.map((id) => <option key={id} value={id}>{MISSION_REGISTRY.get(id)?.displayName}</option>)}
            </select>
          </label>
          <label>Schwierigkeit
            <select value={difficultyId} onChange={(event) => setDifficulty(event.target.value)}>
              {DIFFICULTIES.map(({ id, level, displayName }) => <option key={id} value={id}>{level} · {displayName}</option>)}
            </select>
          </label>
          {worldSelection && <label>Einsatzbeginn
            <select aria-label="Einsatzbeginn" value={timeOfDay} onChange={(event) => {
              if (isTimeOfDay(event.target.value)) setTimeOfDay(event.target.value);
            }}>
              {Object.keys(TIME_OF_DAY).filter(isTimeOfDay).map((id) => <option key={id} value={id}>{startLabel(id)}</option>)}
            </select>
          </label>}
          {generated && <label className="wide">Vorlage
            <select value={templateId} onChange={(event) => setTemplate(event.target.value)}>
              <option value="">Zufällig</option>
              {templates.map((id) => <option key={id} value={id}>{MISSION_TEMPLATES.get(id)?.displayName}</option>)}
            </select>
          </label>}
        </div>
        {(worldSelection || (generated && mission.debug)) && <details className="terminal-advanced">
          <summary>Erweitert</summary>
          <div className="terminal-fields">
            {worldSelection && <label>Welt-Seed
              <input type="number" min="0" max="4294967295" step="1" placeholder="Zufällig" value={worldSeed}
                onChange={(event) => setWorldSeed(event.target.value)}/>
            </label>}
            {generated && mission.debug && <label>Missions-Seed
              <input type="number" min="0" max="4294967295" step="1" placeholder="Zufällig" value={seed} onChange={(event) => setSeed(event.target.value)}/>
            </label>}
          </div>
        </details>}
        <button className="secondary" type="button" disabled={generated && !seedValid} onClick={commit}>
          {generated ? 'Auftrag erzeugen' : 'Auftrag auswählen'}
        </button>
      </div>}
      <h3>Lagebild</h3>
      {chosen ? <div className="terminal-brief">
        <strong>{title}</strong>
        {mission.fallback && <p role="status" className="terminal-warn">Ersatzauftrag · Generierung fehlgeschlagen (Seed {mission.fallback.seed}).</p>}
        <p>{plan?.briefing ?? MISSION_REGISTRY.get(chosen.missionId)?.briefing}</p>
        <dl className="intel-params">{params.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      </div> : <p className="terminal-empty">Noch kein Auftrag gewählt.</p>}
      {status.notice && <p className="terminal-warn" role="status">{status.notice}</p>}
      <h3>Trupp <b>{ready}/{mission.operators.length} bereit</b></h3>
      <OperatorManifest mission={mission} status={status}/>
    </div>
  </Terminal>;
}
