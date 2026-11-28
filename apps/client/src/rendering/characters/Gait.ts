/**
 * Gait model shared by the rendered leg cycle (CharacterAnimation) and the footstep audio (MovementAudio),
 * so heard foot contacts follow the same cadence as the visible strides.
 */
function smoothstep(x: number, min: number, max: number): number {
  if (x <= min) return 0;
  if (x >= max) return 1;
  const t = (x - min) / (max - min);
  return t * t * (3 - 2 * t);
}

/** Fraction of the cycle a foot is planted: double support while walking, short contacts while sprinting. */
export function gaitStance(speed: number): number {
  const run = smoothstep(speed, 1.6, 4.4);
  return .6 + (.3 - .6) * run - .07 * smoothstep(speed, 5.8, 9.2);
}

/** Full leg cycles per second at a ground speed in m/s. Every cycle has two foot contacts. */
export function gaitCadence(speed: number, stance = gaitStance(speed)): number {
  return Math.max(.9 + speed * .118, speed * stance / 1.1);
}
