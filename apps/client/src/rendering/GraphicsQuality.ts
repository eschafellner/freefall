export const GRAPHICS_QUALITY = {
  low: {
    resolutionScale: 0.68, maxPixelRatio: 1, shadowMapSize: 0, gravelDistance: 13, brushDistance: 0,
    enemyNear: 12, enemyFar: 30, enemyShadowDistance: 10, effectSlots: 20, impactParticles: 3, fxaa: false,
    muzzleFlashes: 6, shellCasings: 4, muzzleLight: 0, muzzleDistance: 26, casingDistance: 0,
    explosionSlots: 4, explosionSmoke: 4, explosionDust: 8, explosionDebris: 6, explosionShards: 8, explosionLight: 0,
    explosionFire: 5, explosionSparks: 8,
    environmentDetailDensity: .30, environmentDetailDistance: 26, terrainTextureDistance: 52, environmentLodDistance: 45,
    midPropDensity: .45, midPropDistance: 58, midPropShadows: false,
    weatherParticles: 64, vegetationMotion: .58, carrierBloom: 0,
  },
  medium: {
    resolutionScale: 0.9, maxPixelRatio: 1.3, shadowMapSize: 1024, gravelDistance: 23, brushDistance: 20,
    enemyNear: 21, enemyFar: 48, enemyShadowDistance: 23, effectSlots: 36, impactParticles: 6, fxaa: false,
    muzzleFlashes: 10, shellCasings: 16, muzzleLight: 0, muzzleDistance: 42, casingDistance: 13,
    explosionSlots: 8, explosionSmoke: 7, explosionDust: 14, explosionDebris: 12, explosionShards: 16, explosionLight: 18,
    explosionFire: 9, explosionSparks: 18,
    environmentDetailDensity: .72, environmentDetailDistance: 48, terrainTextureDistance: 100, environmentLodDistance: 69,
    midPropDensity: .82, midPropDistance: 92, midPropShadows: false,
    weatherParticles: 176, vegetationMotion: .84, carrierBloom: .38,
  },
  high: {
    resolutionScale: 1, maxPixelRatio: 1.65, shadowMapSize: 2048, gravelDistance: 38, brushDistance: 44,
    enemyNear: 31, enemyFar: 67, enemyShadowDistance: 33, effectSlots: 56, impactParticles: 9, fxaa: true,
    muzzleFlashes: 16, shellCasings: 32, muzzleLight: 3.5, muzzleDistance: 58, casingDistance: 22,
    explosionSlots: 12, explosionSmoke: 10, explosionDust: 20, explosionDebris: 20, explosionShards: 24, explosionLight: 32,
    explosionFire: 14, explosionSparks: 30,
    environmentDetailDensity: 1, environmentDetailDistance: 66, terrainTextureDistance: 142, environmentLodDistance: 92,
    midPropDensity: 1, midPropDistance: 125, midPropShadows: true,
    weatherParticles: 320, vegetationMotion: 1, carrierBloom: .48,
  },
} as const;

export type QualityName = keyof typeof GRAPHICS_QUALITY;
export type GraphicsQuality = (typeof GRAPHICS_QUALITY)[QualityName];

const storageKey = 'freefall.graphicsQuality';

export function initialQuality(): QualityName {
  try {
    const saved = localStorage.getItem(storageKey);
    if (saved === 'low' || saved === 'medium' || saved === 'high') return saved;
  } catch {
    // A browser may block storage in private or embedded contexts.
  }
  return matchMedia('(pointer: coarse)').matches ? 'low' : 'medium';
}

export function rememberQuality(quality: QualityName): void {
  try {
    localStorage.setItem(storageKey, quality);
  } catch {
    // The profile still applies to the current session.
  }
}
