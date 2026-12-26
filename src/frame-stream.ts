/** Latest-frame capture stream with single-flight capture and dropped-tick accounting. */
export interface FrameStreamOptions {
  /** Desired interval between completed captures, in milliseconds. */
  intervalMs: number
  /** Per-capture deadline. */
  timeoutMs: number
}

/**
 * Continuously refreshes one latest value without queueing stale ticks.
 *
 * A tick that arrives while a capture is in flight is dropped (`dropped`), so a slow
 * compositor cannot build an unbounded backlog. `pause()` waits for the current
 * capture to settle and postpones the next tick while a caller performs an action.
 */
export class FrameStream<T> {
  private timer: ReturnType<typeof setTimeout> | undefined
  private inFlight = false
  private paused = false
  private stopped = false
  private frame: T | undefined
  private failure: unknown
  captures = 0
  dropped = 0

  constructor(private readonly capture: (signal: AbortSignal) => Promise<T>, private readonly options: FrameStreamOptions) {}

  get latest(): T | undefined { return this.frame }
  get error(): unknown { return this.failure }
  get isStopped(): boolean { return this.stopped }

  /** Capture the first frame, then keep the latest frame refreshed. */
  async start(signal: AbortSignal): Promise<T> {
    this.stopped = false
    this.frame = await this.capture(signal)
    this.captures++
    this.schedule()
    return this.frame
  }

  private schedule(): void {
    if (this.stopped || this.paused) return
    this.timer = setTimeout(() => { void this.tick() }, this.options.intervalMs)
    this.timer.unref?.()
  }

  private async tick(): Promise<void> {
    if (this.stopped || this.paused) return
    if (this.inFlight) { this.dropped++; this.schedule(); return }
    this.inFlight = true
    try {
      this.frame = await this.capture(AbortSignal.timeout(this.options.timeoutMs))
      this.captures++
      this.failure = undefined
    } catch (error) {
      this.failure = error
    } finally {
      this.inFlight = false
      this.schedule()
    }
  }

  /** Capture now unless a scheduled capture is already in flight. */
  async refresh(signal: AbortSignal): Promise<T> {
    if (this.inFlight) {
      while (this.inFlight) await new Promise<void>(resolve => setTimeout(resolve, 5))
      if (this.frame !== undefined) return this.frame
    }
    this.inFlight = true
    try {
      this.frame = await this.capture(signal)
      this.captures++
      this.failure = undefined
      return this.frame
    } finally {
      this.inFlight = false
    }
  }

  /** Stop scheduling and wait for an in-flight capture to settle. */
  async pause(): Promise<void> {
    this.paused = true
    if (this.timer) { clearTimeout(this.timer); this.timer = undefined }
    while (this.inFlight) await new Promise<void>(resolve => setTimeout(resolve, 5))
  }

  resume(): void {
    if (this.stopped) return
    this.paused = false
    this.schedule()
  }

  stop(): void {
    this.stopped = true
    this.paused = true
    if (this.timer) { clearTimeout(this.timer); this.timer = undefined }
  }
}
