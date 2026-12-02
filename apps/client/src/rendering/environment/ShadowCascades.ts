import * as T from 'three';

/**
 * Two shadow cascades for the key light (sun by day, moon by night).
 *
 * The near cascade is the existing shadow of `Lighting.sun`: a box of about ±80 m around the camera, snapped to a
 * 24 m grid. The far cascade is a second directional light (`createFarCascade`) with the same direction, no light of its
 * own (intensity 0) and a shadow box of ±270 m that covers almost the whole map; it is re-rendered only when the
 * light steps or the camera crosses its coarser grid. Both maps update as rarely as before, so the far cascade costs a
 * shadow pass now and then, not every frame.
 *
 * The lighting chunk is patched once for every program: with two directional shadows, shadow 1 is the far cascade of
 * shadow 0. The key light samples the near map inside its box and fades to the far map toward the box edge (and to no
 * shadow at the far box edge); the far light itself is skipped. Without shadows (Low) or with one shadowed light the
 * chunk behaves as before. three.js sorts shadow-casting lights first and keeps the scene order among them, so the
 * sun must be added to the scene before the far cascade (see `createLighting`).
 */
export const FAR_EXTENT = 270;
/** Grid the far box snaps to (metres). */
export const FAR_GRID = 48;
/** Distance of the far light from its target and depth of its box. */
export const FAR_DISTANCE = 420;

const CASCADE_GLSL = /* glsl */ `
#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 1
  #if defined( SHADOWMAP_TYPE_PCF )
    #define FF_SHADOW_SAMPLER sampler2DShadow
  #else
    #define FF_SHADOW_SAMPLER sampler2D
  #endif
  // 1 well inside a cascade box, 0 outside; fades over the outer part of the box.
  float ffCascadeWeight( vec4 coord, float inner, float outer ) {
    vec3 p = coord.xyz / coord.w;
    vec2 e = abs( p.xy * 2.0 - 1.0 );
    return ( 1.0 - smoothstep( inner, outer, max( e.x, e.y ) ) ) * step( 0.0, p.z ) * step( p.z, 1.0 );
  }
  float ffCascadeShadow( FF_SHADOW_SAMPLER nearMap, DirectionalLightShadow nearShadow, vec4 nearCoord,
      FF_SHADOW_SAMPLER farMap, DirectionalLightShadow farShadow, vec4 farCoord ) {
    float nearWeight = ffCascadeWeight( nearCoord, .78, .95 );
    float nearShadowValue = 1.0, farShadowValue = 1.0;
    if ( nearWeight > 0.0 ) {
      nearShadowValue = getShadow( nearMap, nearShadow.shadowMapSize, nearShadow.shadowIntensity, nearShadow.shadowBias,
        nearShadow.shadowRadius, nearCoord );
    }
    if ( nearWeight < 1.0 ) {
      float farWeight = ffCascadeWeight( farCoord, .85, .98 );
      if ( farWeight > 0.0 ) {
        farShadowValue = mix( 1.0, getShadow( farMap, farShadow.shadowMapSize, farShadow.shadowIntensity, farShadow.shadowBias,
          farShadow.shadowRadius, farCoord ), farWeight );
      }
    }
    return mix( farShadowValue, nearShadowValue, nearWeight );
  }
#endif
`;

const SHADOW_LINE = 'directLight.color *= ( directLight.visible && receiveShadow ) ? getShadow( directionalShadowMap[ i ], ' +
  'directionalLightShadow.shadowMapSize, directionalLightShadow.shadowIntensity, directionalLightShadow.shadowBias, ' +
  'directionalLightShadow.shadowRadius, vDirectionalShadowCoord[ i ] ) : 1.0;';
const CASCADE_LINE = `#if ( NUM_DIR_LIGHT_SHADOWS > 1 ) && ( UNROLLED_LOOP_INDEX == 0 )
\t\tdirectLight.color *= ( directLight.visible && receiveShadow ) ? ffCascadeShadow( directionalShadowMap[ i ], directionalLightShadow,
\t\t\tvDirectionalShadowCoord[ i ], directionalShadowMap[ 1 ], directionalLightShadows[ 1 ], vDirectionalShadowCoord[ 1 ] ) : 1.0;
\t\t#else
\t\t${SHADOW_LINE}
\t\t#endif`;
const DIRECT_LINE = 'RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );';
const SKIP_FAR = `#if !( defined( USE_SHADOWMAP ) && ( NUM_DIR_LIGHT_SHADOWS > 1 ) && ( UNROLLED_LOOP_INDEX == 1 ) )
\t\t${DIRECT_LINE}
\t\t#endif`;

let installed = false;
/** Patches the shadow and lighting chunks once, before any material compiles. */
export function installShadowCascades(): void {
  if (installed) return;
  const chunk = T.ShaderChunk;
  const lights = chunk.lights_fragment_begin;
  const start = lights.indexOf('#if ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )');
  const end = lights.indexOf('#pragma unroll_loop_end', start);
  const section = start < 0 || end < 0 ? '' : lights.slice(start, end);
  if (!section.includes(SHADOW_LINE) || !section.includes(DIRECT_LINE)) {
    // A three.js update changed the chunk: keep one cascade rather than break every program.
    console.warn('Shadow cascades: lighting chunk not recognised, far cascade off');
    return;
  }
  installed = true;
  chunk.lights_fragment_begin = lights.slice(0, start) + section.replace(SHADOW_LINE, CASCADE_LINE).replace(DIRECT_LINE, SKIP_FAR) +
    lights.slice(end);
  chunk.shadowmap_pars_fragment += CASCADE_GLSL;
}
installShadowCascades();

/** Whether the chunks carry the cascade blend (tests, and the far light stays off without it). */
export function shadowCascadesInstalled(): boolean { return installed; }

/**
 * The far cascade: a directional light without light of its own that only renders a shadow map. Added to the scene
 * after the sun. Follows the key direction in `placeFarCascade`.
 */
export function createFarCascade(): T.DirectionalLight {
  const light = new T.DirectionalLight(0xffffff, 0);
  light.name = 'Key light far cascade';
  const shadow = light.shadow;
  shadow.camera.left = shadow.camera.bottom = -FAR_EXTENT;
  shadow.camera.right = shadow.camera.top = FAR_EXTENT;
  shadow.camera.near = 1;
  shadow.camera.far = FAR_DISTANCE * 2;
  shadow.camera.updateProjectionMatrix();
  // Texels are ~26 cm (2048) or ~53 cm (1024): a larger offset keeps the far ground free of acne.
  shadow.bias = -0.0008;
  shadow.normalBias = .32;
  shadow.radius = 1;
  shadow.autoUpdate = false;
  return light;
}

/**
 * Moves the far box with the camera on a coarse grid and turns it with the key light. Returns whether the far map
 * needs a new render.
 */
export function placeFarCascade(light: T.DirectionalLight, key: T.Vector3, x: number, z: number, planet: boolean): boolean {
  const tx = planet ? Math.round(x / FAR_GRID) * FAR_GRID : 0, tz = planet ? Math.round(z / FAR_GRID) * FAR_GRID : 0;
  const { target, position } = light;
  const nx = tx + key.x * FAR_DISTANCE, ny = key.y * FAR_DISTANCE, nz = tz + key.z * FAR_DISTANCE;
  if (target.position.x === tx && target.position.z === tz && position.x === nx && position.y === ny && position.z === nz) return false;
  target.position.set(tx, 0, tz);
  position.set(nx, ny, nz);
  target.updateMatrixWorld();
  light.updateMatrixWorld();
  return true;
}
