// Exact Timer.advanceGameTime / DeltaTracker behavior used by the 26.3 client.
export class Timer {
  constructor(msPerTick = 50) {
    this.msPerTick = msPerTick;
    this.lastMs = performance.now();
    this.deltaTicks = 0;
    this.deltaTickResidual = 0;
    this.frozen = false;
    this.paused = false;
    this.pausedDeltaTickResidual = 0;
  }

  advanceGameTime(nowMs) {
    this.deltaTicks = (nowMs - this.lastMs) / this.msPerTick;
    this.lastMs = nowMs;
    this.deltaTickResidual += this.deltaTicks;
    const ticks = Math.trunc(this.deltaTickResidual);
    this.deltaTickResidual -= ticks;
    return ticks;
  }

  getGameTimeDeltaPartialTick(ignoreFrozenGame = false) {
    if (!ignoreFrozenGame && this.frozen) return 1;
    return this.paused ? this.pausedDeltaTickResidual : this.deltaTickResidual;
  }

  getGameTimeDeltaTicks() { return this.deltaTicks; }
  getRealtimeDeltaTicks() { return this.deltaTicks; }
}

/**
 * Tick scheduler with the same 20 TPS and 10-tick catch-up cap as the client.
 * It keeps the residual in the Timer so camera interpolation is smooth.
 */
export class MovementClock {
  constructor(maxCatchUp = 10) {
    this.maxCatchUp = maxCatchUp;
    this.timer = new Timer(50);
    this.simulatedTicks = 0;
  }

  reset(nowMs = performance.now()) {
    this.timer.lastMs = nowMs;
    this.timer.deltaTicks = 0;
    this.timer.deltaTickResidual = 0;
  }

  advance(nowMs, tick) {
    let ticks = this.timer.advanceGameTime(nowMs);
    if (ticks > this.maxCatchUp) ticks = this.maxCatchUp;
    for (let i = 0; i < Math.max(0, ticks); i++) {
      tick();
      this.simulatedTicks++;
    }
    return {
      ticks: Math.max(0, ticks),
      partial: this.timer.getGameTimeDeltaPartialTick(false),
    };
  }
}
