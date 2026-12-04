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

  /**
   * Player.travel's swimming look assist. The old viewer stores pitch with the
   * opposite sign to Minecraft xRot, so the vertical look component is
   * +sin(pitch) rather than -sin(xRot).
   *
   * v += (lookY - v) * (lookY < -0.2 ? 0.085 : 0.06)
   *
   * It only runs while the swimming flag is set and the head-space probe is
   * fluid (or the player is jumping / looking down or level).
   */
  applySwimLook(player, flag = {}) {
    if (!player.swimming || player.flying) return 0;
    const lookY = Math.sin(player.pitch);
    const multiplier = lookY < -0.2 ? 0.085 : 0.06;
    const apply = lookY <= 0.0 || flag.jumping || flag.fluidAtHead;
    if (!apply) return lookY;
    player.vel.y += (lookY - player.vel.y) * multiplier;
    return lookY;
  }

  /**
   * LivingEntity.jumpOutOfFluid: if a horizontal collision occurred and there
   * is room above, pop the player upward at 0.3 blocks/tick.
   */
  jumpOutOfFluid(player, collidesAt) {
    if (!player.collidedHorizontally) return false;
    if (collidesAt(player.pos.x, player.pos.y + 0.6, player.pos.z)) return false;
    player.vel.y = 0.3;
    return true;
  }

  resetClock(nowMs = performance.now()) {
    this.clock.reset(nowMs);
  }
}

export { MovementClock };
