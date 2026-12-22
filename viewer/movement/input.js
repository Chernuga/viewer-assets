const PITCH_LIMIT = Math.PI / 2 - 0.001;

function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

/**
 * Mouse sensitivity from MouseHandler: f = sensitivity*0.6+0.2,
 * sensitivity modifier = f^3*8. Entity.turn receives those deltas and scales
 * by 0.15 degrees per unit before applying them to the view rotation.
 */
export class LookEngine {
  degreesPerPixel(sensitivity = 0.5) {
    const f = sensitivity * 0.6 + 0.2;
    return f * f * f * 8 * 0.15;
  }

  /** Applies a pointer-lock mouse delta to the old viewer's player state.
   *  The player stores yaw/pitch in radians, so the documented per-pixel
   *  degrees are converted before being applied. */
  turn(player, movementX, movementY, sensitivity = 0.5) {
    // MouseHandler accumulates raw pointer-lock deltas and turns the player
    // without a per-event clamp or dropped spikes. Apply the full delta here;
    // dropping or limiting fast flicks makes the camera visibly stutter.
    const dx = Number(movementX) || 0;
    const dy = Number(movementY) || 0;
    const radiansPerPixel = this.degreesPerPixel(sensitivity) * Math.PI / 180;
    player.yaw -= dx * radiansPerPixel;
    player.pitch = clamp(player.pitch - dy * radiansPerPixel, -PITCH_LIMIT, PITCH_LIMIT);
    return { dx, dy };
  }
}

/** KeyboardInput.tick's normalized move vector. */
export function calculateMoveVector(forward, backward, left, right) {
  const f = (forward ? 1 : 0) - (backward ? 1 : 0);
  const s = (right ? 1 : 0) - (left ? 1 : 0);
  const length = Math.hypot(s, f);
  if (length === 0) return { x: 0, y: 0 };
  return { x: s / length, y: f / length };
}
