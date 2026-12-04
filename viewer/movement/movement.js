import { MovementClock } from './timer.js';
import { calculateMoveVector } from './input.js';

/**
 * Movement helpers extracted from the tick simulation. The old viewer keeps
 * its proven collision/step/fluid code, while these helpers own the
 * input -> acceleration -> jump path from LivingEntity.travel.
 */
export class MovementEngine {
  constructor(options = {}) {
    this.clock = new MovementClock(options.maxCatchUp ?? 10);
    this.walkingSpeed = options.walkingSpeed ?? 0.1;
    this.sprintMultiplier = 1.3;
    this.airSpeed = 0.02;
    this.sprintAirSpeed = 0.026;
    this.jumpVelocity = 0.42;
    this.sprintJumpBoost = 0.2;
  }

  moveVector(input) {
    return calculateMoveVector(input.forward, input.back, input.left, input.right);
  }

  /**
   * Adds the yaw-rotated movement input to velocity. Uses the old viewer's
   * yaw convention: forward = (-sin(yaw), 0, -cos(yaw)).
   */
  accelerate(player, inputX, inputZ, acceleration) {
    if (!inputX && !inputZ) return;
    const length = Math.max(1, Math.hypot(inputX, inputZ));
    const scale = acceleration / length;
    const sinYaw = Math.sin(player.yaw);
    const cosYaw = Math.cos(player.yaw);
    player.vel.x += (-sinYaw * inputZ + cosYaw * inputX) * scale;
    player.vel.z += (-cosYaw * inputZ - sinYaw * inputX) * scale;
  }

  /** LivingEntity.jumpFromGround with the sprint impulse. */
  jump(player, jumpPower = 1) {
    if (!(jumpPower > 1e-5)) return;
    player.vel.y = this.jumpVelocity * jumpPower;
    if (player.sprinting) {
      player.vel.x += -Math.sin(player.yaw) * this.sprintJumpBoost;
      player.vel.z += -Math.cos(player.yaw) * this.sprintJumpBoost;
    }
  }

  airSpeedFor(sprinting) {
    return sprinting ? this.sprintAirSpeed : this.airSpeed;
  }

  resetClock(nowMs = performance.now()) {
    this.clock.reset(nowMs);
  }
}

export { MovementClock };
