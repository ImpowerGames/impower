type TickerCallback = (time: Clock) => void;

const FRAME_CREDIT_TOLERANCE = 0.05;

const FRAME_RESERVE_LIMIT = 1;

const FRAME_START_CREDIT = 0.25;

const FRAME_MIN_SPACING_FRACTION = 0.5;

export interface FrameRequestCallback {
  (): void;
}

export interface ClockSource {
  currentTime: number;
}

export class Clock {
  protected _speed = 1;
  get speed() {
    return this._speed;
  }
  set speed(value: number) {
    this._speed = value;
  }

  protected _maxFPS = 60;
  get maxFPS() {
    return this._maxFPS;
  }
  set maxFPS(value: number) {
    this._maxFPS = value;
  }

  protected _running = false;
  get running() {
    return this._running;
  }

  protected _startTime = 0;
  get startTime() {
    return this._startTime;
  }

  protected _prevTime = 0;
  get prevTime() {
    return this._prevTime;
  }

  protected _deltaTime = 0;
  get deltaTime() {
    return this._deltaTime;
  }

  get deltaMS() {
    return this._deltaTime * 1000;
  }

  protected _elapsedTime = 0;
  get elapsedTime() {
    return this._elapsedTime;
  }

  protected _elapsedFrames = 0;
  get elapsedFrames() {
    return this._elapsedFrames;
  }

  get currentFPS() {
    return 1 / (this._elapsedTime / this._elapsedFrames);
  }

  get deltaFrames(): number {
    return this._deltaTime * this.maxFPS;
  }

  protected _clock: ClockSource;

  protected _frameClock: ClockSource;

  protected _prevFrameTime = 0;

  protected _frameReserveSeconds = 0;

  protected _tickedSinceStart = false;

  protected _requestFrame: (callback: FrameRequestCallback) => number;

  protected _timeOffset = 0;

  protected _callbacks = new Set<TickerCallback>();

  protected _generation = 0;

  constructor(
    clock: ClockSource,
    requestFrame: (callback: FrameRequestCallback) => number,
  ) {
    this._clock = clock;
    this._frameClock = clock;
    this._requestFrame = requestFrame;
  }

  add(callback: TickerCallback) {
    this._callbacks.add(callback);
  }

  remove(callback: TickerCallback) {
    this._callbacks.delete(callback);
  }

  dispose() {
    this._callbacks.clear();
  }

  protected getCurrentTime(): number {
    return this._clock.currentTime + this._timeOffset;
  }

  syncToClock(clock: ClockSource) {
    const oldEffective = this.getCurrentTime();
    this._clock = clock;
    this._timeOffset = oldEffective - clock.currentTime;
  }

  protected getFrameInterval(): number {
    return this._maxFPS > 0 ? 1 / this._maxFPS : 0;
  }

  start() {
    this._running = true;
    const now = this.getCurrentTime();
    this._prevTime = now;
    this._startTime = now;
    this._prevFrameTime = this._frameClock.currentTime;
    this._frameReserveSeconds = FRAME_START_CREDIT * this.getFrameInterval();
    this._tickedSinceStart = false;
    const generation = ++this._generation;
    const frame = () => {
      if (!this._running || generation !== this._generation) {
        return;
      }
      this.tick();
      this._requestFrame(frame);
    };
    frame();
  }

  stop() {
    this._running = false;
  }

  protected tick(): void {
    const frameInterval = this.getFrameInterval();
    const frameTime = this._frameClock.currentTime;
    if (!Number.isFinite(frameTime)) {
      return;
    }
    if (!(frameTime >= this._prevFrameTime)) {
      this._prevFrameTime = frameTime - frameInterval;
    }
    const frameElapsed = frameTime - this._prevFrameTime;
    let frameCredit = 0;
    if (frameInterval > 0) {
      frameCredit = (this._frameReserveSeconds + frameElapsed) / frameInterval;
      if (
        !(frameCredit >= 1 - FRAME_CREDIT_TOLERANCE) ||
        !(frameElapsed >= frameInterval * FRAME_MIN_SPACING_FRACTION)
      ) {
        return;
      }
    }

    const currentTime = this.getCurrentTime();
    if (!Number.isFinite(this._prevTime)) {
      this._prevTime = currentTime;
      return;
    }
    const rawDeltaTime = currentTime - this._prevTime;
    if (!(rawDeltaTime > 0)) {
      return;
    }

    const reserve = this._tickedSinceStart
      ? frameCredit - 1
      : Math.max(frameCredit - 1, FRAME_START_CREDIT);
    this._frameReserveSeconds =
      Math.min(Math.max(reserve, 0), FRAME_RESERVE_LIMIT) * frameInterval;
    this._tickedSinceStart = true;
    this._prevFrameTime = frameTime;
    this._prevTime = currentTime;
    this._deltaTime = rawDeltaTime * this._speed;
    if (this._speed !== 0) {
      this._elapsedTime += this._deltaTime;
      this._elapsedFrames += 1;
    }
    this._callbacks.forEach((callback) => {
      callback(this);
    });
  }
}
