import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { ALBATROSS, BALLOON, BOARDING_TICKS, DEPLOYMENT_PHASES, LANDING_STAGE_TICKS, NET, RESULT_TICKS } from '@freefall/shared';
import type { MissionSnapshot } from '@freefall/shared';
import { MUSIC_TRACKS, musicCue, swellAt } from '../src/audio/Music.ts';
import { DROP, dropPose } from '../src/rendering/mission/DropChoreography.ts';

const here = import.meta.url;
const snapshot = (patch: Partial<MissionSnapshot>) => ({
  state: 'CARRIER_HUB', phase: 'DOCKED', phaseAt: 0, phaseUntil: 0, boardingUntil: 0, ...patch,
}) as MissionSnapshot;

test('the drop lasts about twenty seconds and keeps its phase order', () => {
  assert.deepEqual(DEPLOYMENT_PHASES.map(([phase]) => phase), ['LOCKED', 'DROPPING', 'ATMOSPHERIC_ENTRY', 'BRAKING', 'TOUCHDOWN']);
  assert.ok(LANDING_STAGE_TICKS / NET.tickHz >= 18 && LANDING_STAGE_TICKS / NET.tickHz <= 24);
});

test('drop score starts once every operator is ready and follows the flight for late joiners', () => {
  assert.equal(musicCue(snapshot({}), 10), undefined, 'quiet in the hub before a mission is selected');
  assert.deepEqual(musicCue(snapshot({ state: 'MISSION_SELECTION' }), 10), { track: 'briefing', offset: 0 });
  assert.deepEqual(musicCue(snapshot({ state: 'BOARDING' }), 10), { track: 'briefing', offset: 0 }, 'briefing bed until everyone reported ready');
  assert.equal(MUSIC_TRACKS.briefing.level, .3, '30 % of the master level');
  assert.ok(MUSIC_TRACKS.briefing.loop);
  const countdown = musicCue(snapshot({ state: 'BOARDING', boardingUntil: 100 + BOARDING_TICKS }), 100);
  assert.deepEqual(countdown, { track: 'drop', offset: 0 });
  // Mid re-entry: countdown + LOCKED + DROPPING + 30 ticks.
  const phaseAt = 500;
  const entry = musicCue(snapshot({ state: 'DEPLOYMENT', phase: 'ATMOSPHERIC_ENTRY', phaseAt, phaseUntil: phaseAt + 180 }), phaseAt + 30)!;
  assert.equal(entry.track, 'drop');
  assert.ok(Math.abs(entry.offset - (BOARDING_TICKS + 75 + 105 + 30) / NET.tickHz) < 1e-9);
  // After touchdown the score only continues for its tail when it is already playing.
  const deployed = snapshot({ state: 'ACTIVE_MISSION', phase: 'DEPLOYED', phaseAt: 1000 });
  assert.equal(musicCue(deployed, 1010), undefined);
  assert.equal(musicCue(deployed, 1010, 'drop')?.track, 'drop');
  // Touchdown happened one TOUCHDOWN phase before DEPLOYED; the fade starts 15 s after it.
  const touchdown = 1000 - DEPLOYMENT_PHASES.find(([phase]) => phase === 'TOUCHDOWN')![1];
  assert.equal(MUSIC_TRACKS.drop.tail, 15);
  assert.equal(musicCue(deployed, touchdown + 15 * NET.tickHz - 1, 'drop')?.track, 'drop');
  assert.equal(musicCue(deployed, touchdown + 15 * NET.tickHz, 'drop'), undefined, 'fades 15 s after touchdown');
});

test('balloon extraction plays Last Stand from activation until the result', () => {
  const extraction = (phase: 'COUNTDOWN' | 'APPROACH' | 'LIFT') => ({ method: 'balloon', phase, phaseAt: 2000 });
  const state = (phase: 'COUNTDOWN' | 'APPROACH' | 'LIFT') => snapshot({ state: 'EXTRACTION_IN_PROGRESS', phase: 'DEPLOYED',
    extraction: extraction(phase) as MissionSnapshot['extraction'] });
  assert.deepEqual(musicCue(state('COUNTDOWN'), 2000), { track: 'balloon', offset: 0 });
  assert.equal(musicCue(state('APPROACH'), 2030)!.offset, (BALLOON.countdownTicks + 30) / NET.tickHz);
  assert.equal(musicCue(state('LIFT'), 2000)!.offset, (BALLOON.countdownTicks + BALLOON.approachTicks) / NET.tickHz);
  assert.equal(musicCue({ ...state('LIFT'), result: { primaryObjectivesCompleted: true }, resultUntil: 2100 + RESULT_TICKS } as MissionSnapshot, 2100)?.track,
    'victory', 'the result score takes over');
});

test('Albatross takeoff plays Last Stand as one tension curve from the start request to liftoff', () => {
  const takeoff = (phase: 'COUNTDOWN' | 'LIFT', phaseAt: number) => snapshot({ state: 'EXTRACTION_IN_PROGRESS', phase: 'DEPLOYED',
    extraction: { method: 'albatross', phase, startedAt: 2000, phaseAt } as MissionSnapshot['extraction'] });
  assert.deepEqual(musicCue(takeoff('COUNTDOWN', 2000), 2000), { track: 'albatross', offset: 0 });
  assert.equal(musicCue(takeoff('COUNTDOWN', 2000), 2000 + 45 * NET.tickHz)!.offset, 45, 'late joiners enter the curve where it is');
  const liftAt = 2000 + ALBATROSS.launchTicks;
  assert.equal(musicCue(takeoff('LIFT', liftAt), liftAt + 15)!.offset, (ALBATROSS.launchTicks + 15) / NET.tickHz, 'no jump at liftoff');
  assert.equal(MUSIC_TRACKS.albatross.file, MUSIC_TRACKS.balloon.file);
  // Muffled and quieter at the request, rising steadily, fully open exactly at liftoff.
  const spec = MUSIC_TRACKS.albatross;
  const curve = [0, 15, 30, 45, 60].map((second) => swellAt(spec, second));
  for (let i = 1; i < curve.length; i++) assert.ok(curve[i].level > curve[i - 1].level && curve[i].cutoff > curve[i - 1].cutoff);
  assert.ok(curve[0].level < spec.level * .5 && curve[0].cutoff <= 1000);
  assert.equal(spec.swell.seconds, ALBATROSS.launchTicks / NET.tickHz);
  assert.deepEqual(swellAt(spec, 61), { level: spec.level, cutoff: 20_000 });
  assert.ok(MUSIC_TRACKS.victory.takeover < spec.fadeOut, 'the result score cuts in after the departure');
});

test('result score: victory for completed primary objectives (extracted or not), defeat otherwise, faded on the Carrier', () => {
  const result = (primaryObjectivesCompleted: boolean, extractionSucceeded: boolean) =>
    ({ primaryObjectivesCompleted, extractionSucceeded }) as MissionSnapshot['result'];
  const resultUntil = 3000 + RESULT_TICKS;
  const at = (patch: Partial<MissionSnapshot>, tick: number) => musicCue(snapshot({ state: 'MISSION_RESULTS', phase: 'DEPLOYED', resultUntil, ...patch }), tick);
  assert.deepEqual(at({ result: result(true, true) }, 3000), { track: 'victory', offset: 0 });
  assert.equal(at({ result: result(true, false) }, 3000)?.track, 'victory', 'objectives done, squad lost: still a success');
  assert.equal(at({ result: result(false, true) }, 3000)?.track, 'defeat');
  assert.equal(at({ result: result(false, false) }, 3000)?.track, 'defeat');
  // Late in the result screen and during the return the score continues where it is.
  assert.deepEqual(at({ result: result(true, true) }, 3000 + 6 * NET.tickHz), { track: 'victory', offset: 6 });
  assert.equal(at({ state: 'RETURN_TO_CARRIER', result: result(false, false) }, 3000 + 13 * NET.tickHz)?.offset, 13);
  // Back on the Carrier: no cue, the player fades the score (5 s / 6 s), well before the 30 s masters end.
  assert.equal(musicCue(snapshot({ state: 'CARRIER_HUB' }), 4000), undefined);
  assert.ok(MUSIC_TRACKS.victory.fadeOut <= 6 && MUSIC_TRACKS.defeat.fadeOut <= 6 && !MUSIC_TRACKS.victory.loop && !MUSIC_TRACKS.defeat.loop);
  assert.ok(RESULT_TICKS / NET.tickHz + 1 + MUSIC_TRACKS.defeat.fadeOut < 29.6, 'the fade ends before the master does');
  assert.ok(MUSIC_TRACKS.victory.takeover < MUSIC_TRACKS.balloon.fadeOut, 'cuts in over Last Stand');
});

test('the score files are the documented, project-owned masters', () => {
  const dir = new URL('../public/music/', here);
  const manifest = JSON.parse(readFileSync(new URL('../../../docs/music-sources.json', here), 'utf8')) as
    { id: string; sha256: Record<string, string>; rights: string }[];
  const expected: string[] = [];
  for (const { id, sha256, rights } of manifest) {
    assert.ok(rights.length > 0);
    for (const extension of ['ogg', 'mp3']) {
      expected.push(id + '.' + extension);
      assert.equal(createHash('sha256').update(readFileSync(new URL(id + '.' + extension, dir))).digest('hex'), sha256[extension]);
    }
  }
  assert.deepEqual(readdirSync(dir).sort(), expected.sort());
  // Cues may share a master; every file must be documented and used.
  assert.deepEqual([...new Set(Object.values(MUSIC_TRACKS).map(({ file }) => file))].sort(), manifest.map(({ id }) => id).sort());
});

test('the lander brakes from altitude, slams onto its gear and settles', () => {
  const at = (phase: 'BRAKING' | 'TOUCHDOWN' | 'ATMOSPHERIC_ENTRY' | 'DROPPING', e: number, s = 0) => dropPose(phase, e, s, 0);
  assert.equal(at('BRAKING', 0).height, DROP.brakeHeight);
  let previous = Infinity;
  for (let e = 0; e <= 1.0001; e += .02) {
    const { height } = at('BRAKING', e);
    assert.ok(height <= previous + 1e-9, 'never climbs while braking');
    previous = height;
  }
  assert.ok(Math.abs(at('BRAKING', 1).height) < 1e-9, 'touches down exactly when the server phase changes');
  assert.ok(at('BRAKING', .7).gear > .8 && at('DROPPING', .6).gear === 0, 'gear deploys late in the burn');
  const slam = at('TOUCHDOWN', 0, 0);
  assert.ok(slam.compression > .4 && slam.shake > 1.3, 'hard impact');
  const settled = at('TOUCHDOWN', 1, 3);
  assert.ok(Math.abs(settled.compression) < .01 && settled.shake < .01, 'suspension settles');
  assert.ok(at('ATMOSPHERIC_ENTRY', .5).heat > .9, 'heat peaks in re-entry');
});
