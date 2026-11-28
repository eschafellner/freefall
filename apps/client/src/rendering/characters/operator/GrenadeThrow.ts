import * as T from 'three';

/**
 * Overhand grenade throw with the support (left) hand while the right hand keeps the lowered weapon. Keyed over the
 * progress of the server throw action; the release key sits on the release tick. Hand targets are fist centres in the
 * weapon frame of the chest (−Z forward, +Y up, −X left), so the shoulder turn carries the arm. Per key: hand target,
 * hand orientation, elbow pole (chest frame), chest yaw (+ turns the left shoulder back), lean (+ back), roll
 * (+ towards the left) and the hip shift along Z (+ back).
 */
interface ThrowKey {
  hand: T.Vector3;
  turn: T.Quaternion;
  pole: T.Vector3;
  body: readonly [yaw: number, pitch: number, roll: number, shift: number];
}

const key = (hand: [number, number, number], euler: [number, number, number], pole: [number, number, number],
  body: ThrowKey['body']): ThrowKey => ({
  hand: new T.Vector3(...hand), turn: new T.Quaternion().setFromEuler(new T.Euler(...euler)), pole: new T.Vector3(...pole), body,
});

/** Grab from the chest pouch, cock behind the head, whip forward over the shoulder, follow through across the body. */
const KEYS = [
  key([-.13, -.03, -.13], [.35, .2, .9], [-.83, -1, .36], [.06, -.05, 0, 0]),
  key([-.24, .56, .12], [2.55, .25, .35], [-1, .12, .5], [.5, .1, .08, .035]),
  key([-.3, .5, -.3], [1.55, 0, .3], [-.85, .05, -.25], [-.24, -.12, -.1, -.03]),
  key([-.02, .04, -.42], [.95, -.25, .55], [-.5, -.9, -.1], [-.44, -.2, -.13, -.055]),
] as const;

/** Key times as fractions of the throw for a release at `release`. */
function times(release: number): [number, number, number, number] {
  const grab = Math.min(.1, release * .25);
  return [grab, Math.max(grab + .08, release - .14), release, Math.min(.9, release + .17)];
}

const smooth = (t: number) => t * t * (3 - 2 * t);

/** Blend weight of the throw pose: in while reaching for the pouch, out after the follow-through. */
export function throwWeight(progress: number, release: number): number {
  if (progress < 0) return 0;
  const [grab, , , follow] = times(release);
  return T.MathUtils.smoothstep(progress, 0, grab) * (1 - T.MathUtils.smoothstep(progress, follow, Math.min(1, follow + .32)));
}

/** Fraction of the throw before which the grenade is still in the pouch. */
export function grenadeInHand(progress: number, release: number): boolean {
  return progress >= times(release)[0] * .6;
}

export interface ThrowPose {
  hand: T.Vector3;
  turn: T.Quaternion;
  pole: T.Vector3;
  yaw: number;
  pitch: number;
  roll: number;
  shift: number;
}

const hermite = (p0: number, p1: number, m0: number, m1: number, t: number, span: number) => {
  const t2 = t * t, t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * p0 + (t3 - 2 * t2 + t) * span * m0 + (-2 * t3 + 3 * t2) * p1 + (t3 - t2) * span * m1;
};

/** Samples the keyed throw at `progress` into `out` (Catmull-Rom over the key times, so the hand never stops between keys). */
export function sampleThrow(progress: number, release: number, out: ThrowPose): ThrowPose {
  const at = times(release);
  let k = 0;
  while (k < at.length - 2 && progress > at[k + 1]) k++;
  const span = at[k + 1] - at[k];
  const t = T.MathUtils.clamp((progress - at[k]) / span, 0, 1);
  const slope = (i: number, value: (key: ThrowKey) => number) => {
    const a = Math.max(0, i - 1), b = Math.min(at.length - 1, i + 1);
    return a === b ? 0 : (value(KEYS[b]) - value(KEYS[a])) / (at[b] - at[a]);
  };
  const curve = (value: (key: ThrowKey) => number) =>
    hermite(value(KEYS[k]), value(KEYS[k + 1]), slope(k, value), slope(k + 1, value), t, span);
  out.hand.set(curve((q) => q.hand.x), curve((q) => q.hand.y), curve((q) => q.hand.z));
  out.turn.slerpQuaternions(KEYS[k].turn, KEYS[k + 1].turn, smooth(t));
  out.pole.lerpVectors(KEYS[k].pole, KEYS[k + 1].pole, smooth(t));
  out.yaw = curve((q) => q.body[0]);
  out.pitch = curve((q) => q.body[1]);
  out.roll = curve((q) => q.body[2]);
  out.shift = curve((q) => q.body[3]);
  return out;
}
