export const GRAPHICS_QUALITY = {
  low: {
    resolutionScale: 0.68, maxPixelRatio: 1, shadowMapSize: 0, gravelDistance: 17, brushDistance: 0,
    enemyNear: 14, enemyFar: 36, enemyShadowDistance: 10, effectSlots: 20, impactParticles: 3, fxaa: false,
    muzzleFlashes: 6, shellCasings: 4, muzzleLight: 0, muzzleDistance: 26, casingDistance: 0,
    explosionSlots: 4, explosionSmoke: 4, explosionDust: 8, explosionDebris: 6, explosionShards: 8, explosionLight: 0,
    explosionFire: 5, explosionSparks: 8,
    environmentDetailDensity: .30, environmentDetailDistance: 34, terrainTextureDistance: 72, environmentLodDistance: 60,
    terrainNearDistance: 115, terrainTextureSize: 256, textureAnisotropy: 2,
    midPropDensity: .45, midPropDistance: 76, midPropShadows: false,
    weatherParticles: 64, vegetationMotion: .58, carrierBloom: 0,
    msaa: 0, sharpen: 0, surfaceGlow: false, ambientOcclusion: false, foliageCards: false, foliageCardDistance: 0,
  },
  medium: {
    resolutionScale: 0.9, maxPixelRatio: 1.3, shadowMapSize: 1024, gravelDistance: 32, brushDistance: 28,
    enemyNear: 26, enemyFar: 62, enemyShadowDistance: 23, effectSlots: 36, impactParticles: 6, fxaa: false,
    muzzleFlashes: 10, shellCasings: 16, muzzleLight: 0, muzzleDistance: 42, casingDistance: 13,
    explosionSlots: 8, explosionSmoke: 7, explosionDust: 14, explosionDebris: 12, explosionShards: 16, explosionLight: 18,
    explosionFire: 9, explosionSparks: 18,
    environmentDetailDensity: .72, environmentDetailDistance: 68, terrainTextureDistance: 150, environmentLodDistance: 105,
    terrainNearDistance: 175, terrainTextureSize: 512, textureAnisotropy: 4,
    midPropDensity: .82, midPropDistance: 135, midPropShadows: false,
    weatherParticles: 176, vegetationMotion: .84, carrierBloom: .38,
    msaa: 4, sharpen: .2, surfaceGlow: false, ambientOcclusion: false, foliageCards: true, foliageCardDistance: 40,
  },
  high: {
    resolutionScale: 1, maxPixelRatio: 1.65, shadowMapSize: 2048, gravelDistance: 55, brushDistance: 62,
    enemyNear: 40, enemyFar: 90, enemyShadowDistance: 33, effectSlots: 56, impactParticles: 9, fxaa: false,
    muzzleFlashes: 16, shellCasings: 32, muzzleLight: 3.5, muzzleDistance: 58, casingDistance: 22,
    explosionSlots: 12, explosionSmoke: 10, explosionDust: 20, explosionDebris: 20, explosionShards: 24, explosionLight: 32,
    explosionFire: 14, explosionSparks: 30,
    environmentDetailDensity: 1, environmentDetailDistance: 95, terrainTextureDistance: 215, environmentLodDistance: 150,
    terrainNearDistance: 240, terrainTextureSize: 512, textureAnisotropy: 16,
    midPropDensity: 1, midPropDistance: 190, midPropShadows: true,
    weatherParticles: 320, vegetationMotion: 1, carrierBloom: .48,
    msaa: 4, sharpen: .3, surfaceGlow: true, ambientOcclusion: true, foliageCards: true, foliageCardDistance: 55,
  },
} as const;

/*
 * msaa: samples of the composer's scene buffer (Medium and High render the surface through the composer; replaces FXAA).
 * sharpen: strength of the contrast-adaptive sharpening after tone mapping (0 off).
 * surfaceGlow: light shafts and night bloom on the planet surface (High).
 * foliageCards: near tree crowns from cut-out leaf and needle cards (FoliageCards.ts; Low keeps the closed shells, fill rate).
 * foliageCardDistance: tree groups closer than this (m) show the cards; up to environmentLodDistance the closed shells.
 * ambientOcclusion: GTAO from the composer's depth on the planet surface (AmbientOcclusion.ts, High).
 */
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
