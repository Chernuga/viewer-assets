import * as THREE from 'three';

const CAMERA_DISTANCE = 4.0;
const EYE_SMOOTH = 0.5;
const FOV_SMOOTH = 0.5;

function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
function lerp(t, a, b) { return a + (b - a) * t; }

/**
 * Camera engine following the 26.3 Camera source:
 * - eye height is smoothed by 0.5 per tick and interpolated per frame
 * - FOV modifier is smoothed per tick and interpolated per frame
 * - third person uses CAMERA_DISTANCE = 4 and the 8-ray getMaxZoom clip
 * - first person uses the player's yaw/pitch directly
 *
 * The old viewer stores yaw/pitch as radians with its existing three.js
 * convention; this engine deliberately keeps that convention so it can be
 * dropped into the renderer without changing every camera control.
 */
export class CameraEngine {
  constructor(camera, options = {}) {
    this.camera = camera;
    this.isVisualBlockWorld = options.isVisualBlockWorld || (() => false);
    this.baseFov = options.baseFov ?? 70;
    this.walkingSpeed = options.walkingSpeed ?? 0.1;
    this.sprintMultiplier = options.sprintMultiplier ?? 1.3;
    this.distance = options.distance ?? CAMERA_DISTANCE;
    this.thirdPerson = 0;
    this.eyeHeight = 1.62;
    this.eyeHeightOld = 1.62;
    this.fovModifier = 1;
    this.oldFovModifier = 1;
    this.depthFar = options.depthFar ?? 1000;
    this.fovEffectScale = options.fovEffectScale ?? 1;
    this.getFluidAt = options.getFluidAt || (() => null);
    this._base = new THREE.Vector3();
    this._eye = new THREE.Vector3();
    this._forward = new THREE.Vector3();
    this._offset = new THREE.Vector3();
    this._target = new THREE.Vector3();
  }

  setThirdPerson(view) {
    this.thirdPerson = ((Number(view) % 3) + 3) % 3;
    return this.thirdPerson;
  }

  setBaseFov(value) {
    this.baseFov = clamp(Math.round(Number(value) || 70), 30, 110);
  }

  /**
   * Called once per client tick.
   * `flags` may include flying, sprinting, inWater, inLava.
   */
  tick(player, flags = {}) {
    this.eyeHeightOld = this.eyeHeight;
    this.eyeHeight += (player.eyeHeight - this.eyeHeight) * EYE_SMOOTH;

    // AbstractClientPlayer.getFieldOfViewModifier + Abilities walking speed.
    // Sprinting's +30% movement-speed attribute is a multiplier on the
    // movement-speed attribute; the resulting speed factor is averaged with 1.
    let modifier = 1.0;
    if (flags.flying) modifier *= 1.1;
    if (this.walkingSpeed !== 0) {
      const movementSpeed = this.walkingSpeed * (flags.sprinting ? this.sprintMultiplier : 1);
      const speedFactor = movementSpeed / this.walkingSpeed;
      modifier *= (speedFactor + 1.0) / 2.0;
    }
    const target = lerp(this.fovEffectScale, 1.0, modifier);
    this.oldFovModifier = this.fovModifier;
    this.fovModifier += (target - this.fovModifier) * FOV_SMOOTH;
    this.fovModifier = clamp(this.fovModifier, 0.1, 1.5);
  }

  /**
   * Per-frame update. `partial` is the tick interpolation alpha.
   * Uses the old viewer's yaw convention:
   *   forward = (-sin(yaw)cos(pitch), sin(pitch), -cos(yaw)cos(pitch))
   */
  update(player, partial, thirdPerson = this.thirdPerson) {
    const yaw = player.yaw;
    const pitch = player.pitch;
    const x = lerp(partial, player.prevPos.x, player.pos.x);
    const y = lerp(partial, player.prevPos.y, player.pos.y);
    const z = lerp(partial, player.prevPos.z, player.pos.z);
    const eyeY = y + lerp(partial, this.eyeHeightOld, this.eyeHeight);

    this._eye.set(x, eyeY, z);
    this._forward.set(
      -Math.sin(yaw) * Math.cos(pitch),
      Math.sin(pitch),
      -Math.cos(yaw) * Math.cos(pitch),
    ).normalize();

    this.thirdPerson = ((Number(thirdPerson) % 3) + 3) % 3;
    this.camera.position.copy(this._eye);
    if (this.thirdPerson === 0) {
      this.camera.rotation.set(pitch, yaw, 0, 'YXZ');
    } else {
      const sign = this.thirdPerson === 1 ? -1 : 1; // back / front
      this._offset.copy(this._forward).multiplyScalar(sign);
      const distance = this.getMaxZoom(this._eye, this._offset, this.distance);
      this.camera.position.addScaledVector(this._offset, distance);
      this.camera.lookAt(this._eye);
    }

    // Projection / FOV. Camera.getFluidInCamera tests water in the camera's
    // block (up to the water surface) and lava at the near-plane center and
    // four corners, after the third-person offset has been applied.
    let fov = Math.trunc(this.baseFov) * lerp(partial, this.oldFovModifier, this.fovModifier);
    const fluid = this.getFluidInCamera();
    if (fluid === 'water' || fluid === 'lava') {
      fov *= lerp(this.fovEffectScale, 1.0, 0.85714287);
    }
    if (Math.abs(this.camera.fov - fov) > 0.001) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }
    this.camera.near = 0.05;
    this.camera.far = this.depthFar;
    this.camera.updateProjectionMatrix();
  }

  getFluidInCamera() {
    const cam = this.camera;
    const pos = cam.position;
    const blockY = Math.floor(pos.y);
    // Water is checked only in the camera's own block, up to the fluid surface.
    const cameraBlockWater = this.getFluidAt(
      Math.floor(pos.x) + 0.5, blockY + 0.5, Math.floor(pos.z) + 0.5) === 'water';
    if (cameraBlockWater && pos.y < blockY + 1) return 'water';

    cam.updateMatrixWorld();
    const e = cam.matrixWorld.elements;
    const fx = -e[8], fy = -e[9], fz = -e[10];
    const rx = e[0], ry = e[1], rz = e[2];
    const ux = e[4], uy = e[5], uz = e[6];
    const near = 0.05;
    const halfHeight = Math.tan(Math.trunc(this.baseFov) * Math.PI / 360) * near;
    const halfWidth = halfHeight * cam.aspect;
    const px = pos.x + fx * near, py = pos.y + fy * near, pz = pos.z + fz * near;
    const points = [
      [px, py, pz],
      [px + rx * halfWidth + ux * halfHeight, py + ry * halfWidth + uy * halfHeight, pz + rz * halfWidth + uz * halfHeight],
      [px + rx * halfWidth - ux * halfHeight, py + ry * halfWidth - uy * halfHeight, pz + rz * halfWidth - uz * halfHeight],
      [px - rx * halfWidth + ux * halfHeight, py - ry * halfWidth + uy * halfHeight, pz - rz * halfWidth + uz * halfHeight],
      [px - rx * halfWidth - ux * halfHeight, py - ry * halfWidth - uy * halfHeight, pz - rz * halfWidth - uz * halfHeight],
    ];
    for (const [x, y, z] of points) {
      const by = Math.floor(y);
      const fluid = this.getFluidAt(
        Math.floor(x) + 0.5, by + 0.5, Math.floor(z) + 0.5);
      if (fluid === 'lava' && y <= by + 1) return 'lava';
    }
    return null;
  }

  /**
   * Camera.getMaxZoom: eight rays from +-0.1 offsets toward the camera's
   * backward direction. Only visual blocks shorten the boom.
   */
  getMaxZoom(base, direction, distance) {
    let best = distance;
    for (let i = 0; i < 8; i++) {
      const ox = ((i & 1) * 2 - 1) * 0.1;
      const oy = (((i >> 1) & 1) * 2 - 1) * 0.1;
      const oz = (((i >> 2) & 1) * 2 - 1) * 0.1;
      const from = this._target.set(base.x + ox, base.y + oy, base.z + oz);
      const hit = this.clip(from, direction, distance);
      if (hit !== null && hit < best) best = hit;
    }
    return best;
  }

  clip(from, direction, distance) {
    const steps = Math.ceil(distance / 0.2);
    for (let i = 1; i <= steps; i++) {
      const d = (i / steps) * distance;
      const x = from.x + direction.x * d;
      const y = from.y + direction.y * d;
      const z = from.z + direction.z * d;
      if (this.isVisualBlockWorld(x, y, z)) return d;
    }
    return null;
  }
}

export { CAMERA_DISTANCE };
