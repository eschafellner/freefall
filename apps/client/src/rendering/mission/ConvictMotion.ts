import { NET } from '@freefall/shared';

/** Beyond this jump (metres) a convict is placed directly instead of walking there (first sighting, teleport). */
const SNAP_DISTANCE = 6;
/**
 * Segments run slightly longer than the snapshot interval. A convict on the move is then still walking when the next
 * snapshot arrives instead of stopping for a few frames, and the remainder folds into the next segment.
 */
const STRETCH = 1.08;

interface Track { fromX: number; fromZ: number; toX: number; toZ: number; start: number; x: number; z: number; valid: boolean }

/**
 * Smooth convict positions between mission snapshots. Mission state arrives at only `NET.missionHz` (5 Hz), so a
 * running convict jumps about a metre per snapshot. Easing towards every new snapshot made the speed pulse between a
 * sprint and a standstill five times a second, which the gait read as stilted, stuttering steps. Here each snapshot
 * starts a linear segment from the shown position to the new one over the measured snapshot interval: the shown speed
 * is the real walking speed and stays constant while the convict moves.
 */
export class ConvictMotion {
  private readonly tracks: Track[] = [];
  private snapshot?: object;
  private arrived = -1;
  /** Time of the previous frame: a new segment starts there, so the arrival frame already moves. */
  private previous = -1;
  private last = -1;
  /** Measured time between snapshots in ms. */
  interval = 1000 / NET.missionHz;

  /** Call once per frame with the snapshot array; a new array (by reference) is a new snapshot. */
  frame(snapshot: object, now: number): boolean {
    if (now !== this.last) {
      this.previous = this.last;
      this.last = now;
    }
    if (snapshot === this.snapshot) return false;
    if (this.arrived >= 0) {
      const gap = now - this.arrived;
      if (gap > 20 && gap < 1000) this.interval += (gap - this.interval) * .2;
    }
    this.snapshot = snapshot;
    this.arrived = now;
    return true;
  }

  /** Shown position of one convict; `fresh` is true in the frame its snapshot arrived. */
  position(slot: number, x: number, z: number, now: number, fresh: boolean): { x: number; z: number } {
    const track = this.tracks[slot] ??= { fromX: x, fromZ: z, toX: x, toZ: z, start: now, x, z, valid: false };
    if (!track.valid || Math.hypot(x - track.x, z - track.z) > SNAP_DISTANCE) {
      track.fromX = track.toX = track.x = x;
      track.fromZ = track.toZ = track.z = z;
      track.start = now;
      track.valid = true;
      return track;
    }
    if (fresh && (x !== track.toX || z !== track.toZ)) {
      track.fromX = track.x;
      track.fromZ = track.z;
      track.toX = x;
      track.toZ = z;
      track.start = this.previous >= 0 && now - this.previous < 100 ? this.previous : now;
    }
    const t = Math.min(1, Math.max(0, (now - track.start) / (this.interval * STRETCH)));
    track.x = track.fromX + (track.toX - track.fromX) * t;
    track.z = track.fromZ + (track.toZ - track.fromZ) * t;
    return track;
  }

  /** Forget every track (convicts hidden): the next sighting places them directly. */
  reset(): void {
    for (const track of this.tracks) if (track) track.valid = false;
    this.snapshot = undefined;
    this.arrived = this.previous = this.last = -1;
  }
}
