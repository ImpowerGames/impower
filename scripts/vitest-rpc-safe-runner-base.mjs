import { setImmediate as realSetImmediate } from "node:timers";

const realHrtime = process.hrtime.bigint.bind(process);
const YIELD_INTERVAL_NS = 200_000_000n;

function yieldEventLoop() {
  return new Promise((resolve) => {
    realSetImmediate(() => {
      realSetImmediate(resolve);
    });
  });
}

export function rpcSafeRunner(VitestTestRunner) {
  return class RpcSafeTestRunner extends VitestTestRunner {
    _lastYieldNs = realHrtime();
    _pendingTaskUpdates = new Set();
    _trackingTaskUpdates = false;

    onBeforeRunFiles(files) {
      super.onBeforeRunFiles?.(files);
      if (!this._trackingTaskUpdates && typeof this.onTaskUpdate === "function") {
        this._trackingTaskUpdates = true;
        const sendUpdate = this.onTaskUpdate.bind(this);
        this.onTaskUpdate = (...args) => {
          const pending = Promise.resolve(sendUpdate(...args));
          this._pendingTaskUpdates.add(pending);
          const clear = () => {
            this._pendingTaskUpdates.delete(pending);
          };
          pending.then(clear, clear);
          return pending;
        };
      }
    }

    async onBeforeRunTask(test) {
      const initial = this._pendingTaskUpdates.size > 0 ? [...this._pendingTaskUpdates] : null;
      await super.onBeforeRunTask(test);
      if (test.mode !== "run" && test.mode !== "queued") {
        return;
      }
      if (initial) {
        await Promise.all(initial);
        await yieldEventLoop();
        this._lastYieldNs = realHrtime();
      } else if (this._pendingTaskUpdates.size === 0 && realHrtime() - this._lastYieldNs >= YIELD_INTERVAL_NS) {
        await yieldEventLoop();
        this._lastYieldNs = realHrtime();
      }
      while (this._pendingTaskUpdates.size > 0) {
        await Promise.all([...this._pendingTaskUpdates]);
        await yieldEventLoop();
        this._lastYieldNs = realHrtime();
      }
    }
  };
}
