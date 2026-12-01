import * as T from 'three';
import { NET, groundHeight, resolveWeather, sampleWind, weatherEase, weatherLerp, weatherProgress } from '@freefall/shared';
import type { AtmosphereState, PlanetAtmosphereProfile, TimeOfDay, WeatherProfile, WindSample, WorldDefinition } from '@freefall/shared';
import { missionHour } from '@freefall/shared';
import { OVERCAST, SkyClock, dayMood } from './DayCycle.ts';
import type { DayMood } from './DayCycle.ts';
import { VegetationWind } from './VegetationWind.ts';
import { WeatherParticles } from './WeatherParticles.ts';
import type { GraphicsQuality } from '../GraphicsQuality.ts';

export class AtmosphereLighting {
  readonly fog = new T.Color();
  readonly skyTint = new T.Color();
  readonly sunTint = new T.Color();
  fogDensity = 0;
  skyAmount = 0;
  skyBrightness = 1;
  sun = 1;
  fill = 1;
  exposure = 1;
  environment = 1;
  readonly fillSky = new T.Color();
  readonly fillGround = new T.Color();
  readonly glow = new T.Color();
  glowAmount = 0;
  readonly zenith = new T.Color();
  zenithAmount = 0;
  /** Ortszeit (Stunden) und Laufzeit des Einsatzes (Sekunden, für Polarlicht und Wolkenzug). */
  hour = 12;
  time = 0;
  /** Sonne, Mond und Himmelsdrehung zur Ortszeit (stetig, für den Himmel). */
  readonly sky = new SkyClock();
  /**
   * Richtung des Schattenlichts: tags die Sonne, nachts der Mond. In Spielminuten gerastert, damit die Schattenkarte nur
   * alle zwei Sekunden neu entsteht.
   */
  readonly key = new T.Vector3(0, 1, 0);
  keyMoon = false;
  /** Stärke und Farbe des Mondlichts. */
  moon = 0;
  readonly moonColor = new T.Color();
  /** 0 Tag … 1 Nacht. */
  night = 0;
  stars = 0;
  aurora = 0;
  /** Sichtbarkeit der Mondscheibe (Wolken, Bedeckung). */
  moonDisc = 1;
  /** Bewölkung 0 … 1 und Zug der Wolkendecke (Deckkoordinaten, mit dem Wind). */
  cloud = 0;
  readonly cloudDrift = new T.Vector2();
}

/** Schattenlicht nie flacher als ~7°: sonst zerfällt die Schattenkarte; Himmel und Scheibe nutzen die echte Höhe. */
const MIN_KEY_HEIGHT = .12;
/** Raster der Schattenrichtung in Stunden (eine Spielminute = zwei Sekunden Echtzeit). */
const KEY_STEP = 1 / 60;

export class AtmosphereController {
  readonly wind = new VegetationWind();
  private readonly lighting = new AtmosphereLighting();
  private readonly haze = new T.Color();
  private readonly target = new T.Color();
  private readonly keyClock = new SkyClock();
  private readonly mood: DayMood = dayMood(1, true);
  private readonly windSample: WindSample = { x: 0, z: 0, direction: 0, strength: 0, gust: 0, turbulence: 0 };
  private particles?: WeatherParticles;
  private cached?: { state: AtmosphereState; current: WeatherProfile; target: WeatherProfile };
  private run?: string;
  private phaseTick = 0;
  private cameraHeight = 0;
  private ground = 0;
  private groundX = Infinity;
  private groundZ = Infinity;
  private snapshot?: {
    planet: string; profile: string; version: number; revision: number; current: string; timeOfDay: TimeOfDay;
    audio: string; target?: string; targetAudio?: string; seed: number; startTick: number; durationTicks: number;
  };
  private progress = 0;
  private updateMs = 0;
  private particlesMs = 0;
  private quality = 0;

  private readonly scene: T.Scene;

  constructor(scene: T.Scene) { this.scene = scene; }

  update(state: AtmosphereState | undefined, world: WorldDefinition | undefined, profile: PlanetAtmosphereProfile | undefined,
    tick: number, dt: number, camera: T.Camera, quality: GraphicsQuality, reduced: boolean, pixelRatio: number,
    visible: boolean, debug: boolean): AtmosphereLighting | undefined {
    if (!state || !world || state.worldId !== world.id || profile?.id !== state.profileId) {
      this.clear();
      return;
    }
    if (state.instanceId !== this.run) {
      this.clear();
      this.run = state.instanceId;
      this.phaseTick = tick;
    }
    const started = debug ? performance.now() : 0;
    const altitude = this.altitude(world, camera, dt);
    if (this.cached?.state !== state) {
      const current = resolveWeather(state.biome, state.current.weather)!;
      const target = resolveWeather(state.biome, state.target?.weather) ?? current;
      this.cached = { state, current, target: state.target ? target : current };
      this.snapshot = {
        planet: state.biome, profile: state.profileId, version: state.version, revision: state.revision,
        current: current.id, target: state.target && target.id, timeOfDay: state.timeOfDay,
        audio: current.audio, targetAudio: state.target ? target.audio : undefined, seed: state.seed,
        startTick: state.startTick, durationTicks: state.durationTicks,
      };
    }
    const { current: a, target: b } = this.cached;
    this.phaseTick = Math.max(this.phaseTick, tick);
    this.progress = weatherProgress(state, this.phaseTick);
    const mix = weatherEase(this.progress);
    const time = Math.max(0, (this.phaseTick - state.originTick) / NET.tickHz);
    sampleWind(state, this.phaseTick, mix, this.windSample);
    const wind = this.windSample;
    const motion = reduced ? 0 : 1;
    const response = weatherLerp(a.vegetation, b.vegetation, mix) * quality.vegetationMotion * motion;
    this.wind.flow.value.set(wind.x * response, wind.z * response, time * 1.52, wind.turbulence * response);

    const hour = missionHour(state, this.phaseTick);
    const light = this.lighting;
    const night = profile.night;
    light.hour = hour;
    light.time = time;
    const sky = light.sky.set(profile, hour, night);
    const day = dayMood(sky.sun.y, hour < 12, this.mood);
    const dark = day.night;
    const overcast = state.timeOfDay === 'overcast-day' ? 1 : 0;
    const cloud = Math.max(weatherLerp(a.cloud, b.cloud, mix), overcast * .55);
    const haze = weatherLerp(a.hazeMix, b.hazeMix, mix);
    const mist = weatherLerp(a.groundMist, b.groundMist, mix);
    if (overcast) {
      // Graue Decke: nimmt der Sonne Kraft und Farbe, hebt das Fülllicht, zieht den Himmel ins Grau.
      const w = 1 - dark;
      day.sun *= OVERCAST.sun;
      day.sunColor = this.mixHex(day.sunColor, OVERCAST.sunColor, .6);
      day.fill *= 1 + (OVERCAST.fill - 1) * w;
      day.fillSky = this.mixHex(day.fillSky, OVERCAST.fillSky, .5 * w);
      day.fillGround = this.mixHex(day.fillGround, OVERCAST.fillGround, .5 * w);
      day.fillMix = Math.max(day.fillMix, OVERCAST.fillMix * w);
      day.environment *= 1 + (OVERCAST.environment - 1) * w;
      day.exposure *= 1 + (OVERCAST.exposure - 1) * w;
      day.sky *= OVERCAST.sky;
      day.desaturate = Math.max(day.desaturate, OVERCAST.desaturate * (1 - dark * .5));
      day.glow *= .35;
      day.zenith = Math.max(day.zenith, OVERCAST.zenith * w);
      day.zenithColor = this.mixHex(day.zenithColor, OVERCAST.zenithColor, .7 * w);
      day.fogColor = this.mixHex(day.fogColor, OVERCAST.fogColor, .7 * w);
      day.fogMix = Math.max(day.fogMix, OVERCAST.fogMix * w);
    }
    this.haze.setHex(a.hazeColor);
    if (a.hazeColor !== b.hazeColor) this.haze.lerp(light.skyTint.setHex(b.hazeColor), mix);
    // Nachtfarben des Bioms ersetzen die Platzhalter der Nachtstimmung; in der blauen Stunde mischen sie sich ein.
    this.target.setHex(day.fogColor).lerp(light.sunTint.setHex(night.horizon), dark);
    light.fog.setHex(profile.fog.color).lerp(this.haze, haze * (1 - dark * .6)).lerp(this.target, Math.max(day.fogMix, dark));
    const mistLayer = 1 - T.MathUtils.smoothstep(altitude, .8, 8);
    const sheet = .83 + motion * .14 * Math.sin(time * .15 + camera.position.x * .046 + camera.position.z * .036);
    light.fogDensity = Math.min(.0081, weatherLerp(a.fogDensity, b.fogDensity, mix) + mist * mistLayer * sheet);
    light.fill = day.fill * (1 + (night.fill.intensity - 1) * dark) * (1 + cloud * .075);
    light.sun = day.sun * (1 - cloud * .31);
    light.exposure = day.exposure * (1 + (night.exposure - 1) * dark) * (1 - cloud * .033);
    light.environment = day.environment;
    light.skyTint.copy(this.haze).lerp(light.fog, Math.max(day.fogMix, dark));
    light.skyAmount = Math.min(.58, cloud * .42 + haze * .24 + day.desaturate);
    light.skyBrightness = day.sky * (1 - cloud * .115);
    // Clouds and haze mute the colour of the low sun and of the sky glow.
    const muted = 1 - Math.min(.6, cloud * .45 + haze * .25);
    light.sunTint.setHex(0xffffff).lerp(this.haze.setHex(day.sunColor), muted);
    this.target.setHex(day.fillSky).lerp(this.haze.setHex(night.fill.sky), dark);
    light.fillSky.setHex(profile.fill.sky).lerp(this.target, day.fillMix);
    this.target.setHex(day.fillGround).lerp(this.haze.setHex(night.fill.ground), dark);
    light.fillGround.setHex(profile.fill.ground).lerp(this.target, day.fillMix);
    light.glow.setHex(day.glowColor);
    light.glowAmount = day.glow * muted;
    light.zenith.setHex(day.zenithColor).lerp(this.target.setHex(night.zenith), dark);
    light.zenithAmount = day.zenith * (1 - cloud * .5 * (1 - dark));

    light.cloud = cloud;
    // Wolken ziehen mit dem Wind (Reduced Motion: stehen).
    light.cloudDrift.x = (light.cloudDrift.x - wind.x * dt * .012 * motion) % 1000;
    light.cloudDrift.y = (light.cloudDrift.y - wind.z * dt * .012 * motion) % 1000;
    // Nacht: Mondlicht, sobald die Sonne weg ist, Sterne und Polarlicht hinter Wolken.
    const clear = 1 - Math.min(1, cloud * 1.15);
    light.night = dark;
    light.moonDisc = 1 - Math.min(.85, cloud * .9);
    light.moon = night.moon.intensity * dark ** 1.5 * T.MathUtils.smoothstep(sky.moon.y, -.02, .22) * (1 - cloud * .45);
    light.moonColor.setHex(night.moon.color);
    light.stars = night.stars * T.MathUtils.smoothstep(dark, .25, .9) * clear;
    light.aurora = night.aurora * T.MathUtils.smoothstep(dark, .5, 1) * (1 - Math.min(.85, cloud));
    if (light.aurora > 0) light.fillSky.lerp(this.haze.setHex(night.auroraColor), .07 * light.aurora);
    const keyHour = Math.round(hour / KEY_STEP) * KEY_STEP;
    const keyed = this.keyClock.set(profile, keyHour, night);
    light.keyMoon = keyed.sun.y < -.04;
    light.key.copy(light.keyMoon ? keyed.moon : keyed.sun);
    if (light.key.y < MIN_KEY_HEIGHT) {
      const flat = Math.hypot(light.key.x, light.key.z) || 1;
      const scale = Math.sqrt(1 - MIN_KEY_HEIGHT ** 2) / flat;
      light.key.set(light.key.x * scale, MIN_KEY_HEIGHT, light.key.z * scale);
    }

    const particleStart = debug ? performance.now() : 0;
    const density = weatherLerp(a.density, b.density, mix) * motion;
    // Im Anflug (Bremsphase) gilt schon das Licht der Ortszeit, Wetterpartikel erst am Boden.
    const count = visible ? quality.weatherParticles * density * (1 - T.MathUtils.smoothstep(altitude, 7, 17)) : 0;
    const particle = a.particle === 'none' ? b.particle : a.particle;
    if (count > 0 && !this.particles) this.particles = new WeatherParticles(this.scene, state.seed);
    const velocity = a.density && b.density ? weatherLerp(a.velocity, b.velocity, mix) : a.velocity || b.velocity;
    if (visible) this.particles?.update(world, camera, particle, count, velocity, dt, wind.x, wind.z, wind.gust, pixelRatio);
    else if (this.particles) this.particles.points.visible = false;
    this.particlesMs = debug ? performance.now() - particleStart : 0;
    this.updateMs = debug ? performance.now() - started : 0;
    this.quality = quality.weatherParticles;
    return light;
  }

  private mixHex(a: number, b: number, t: number): number {
    return this.haze.setHex(a, T.LinearSRGBColorSpace).lerp(this.target.setHex(b, T.LinearSRGBColorSpace), t).getHex(T.LinearSRGBColorSpace);
  }

  private altitude(world: WorldDefinition, camera: T.Camera, dt: number): number {
    // Sample operator-relative relief for mist and weather volume gating without creating geometry.
    const { x, y, z } = camera.position;
    if (Math.abs(x - this.groundX) + Math.abs(z - this.groundZ) > .25) {
      this.groundX = x;
      this.groundZ = z;
      this.ground = world.terrain ? groundHeight(world, x, z) : 0;
    }
    const height = Math.max(0, y - this.ground);
    this.cameraHeight += (height - this.cameraHeight) * (1 - Math.exp(-dt * 9));
    return this.cameraHeight;
  }

  metrics() {
    return this.snapshot && { ...this.snapshot, progress: this.progress, ...this.windSample, hour: this.lighting.hour, night: this.lighting.night,
      particles: this.particles?.points.visible ? this.particles.count : 0,
      cap: this.quality, particleMs: this.particlesMs, updateMs: this.updateMs };
  }

  finish(instanceId: string | undefined): AtmosphereLighting | undefined {
    if (!this.cached || this.run !== instanceId) return;
    // Keep the last exposure and fog on the result backdrop while stopping cosmetic motion.
    this.particles?.dispose();
    this.particles = this.snapshot = undefined;
    this.wind.flow.value.setScalar(0);
    return this.lighting;
  }

  clear(): void {
    if (!this.run) return;
    this.particles?.dispose();
    this.particles = this.cached = this.snapshot = this.run = undefined;
    this.groundX = this.groundZ = Infinity;
    this.cameraHeight = 0;
    this.wind.flow.value.setScalar(0);
  }
}
