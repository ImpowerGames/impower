import { LSPClient, RequestTimeoutError } from "./client";

export const DEFAULT_BACKGROUND_PULL_DELAY = 250;

const scheduledByClient = new WeakMap<
  LSPClient,
  Map<string, ReturnType<typeof setTimeout>>
>();

function timerKey(key: string, uri: string): string {
  return `${key}\0${uri}`;
}

export function cancelBackgroundPull(
  client: LSPClient,
  uri: string,
  key: string,
): void {
  const timers = scheduledByClient.get(client);
  if (!timers) return;
  const fullKey = timerKey(key, uri);
  const timer = timers.get(fullKey);
  if (timer !== undefined) {
    clearTimeout(timer);
    timers.delete(fullKey);
  }
}

export function cancelBackgroundPullsForUri(
  client: LSPClient,
  uri: string,
): void {
  const timers = scheduledByClient.get(client);
  if (!timers) return;
  const suffix = `\0${uri}`;
  for (const [fullKey, timer] of timers) {
    if (fullKey.endsWith(suffix)) {
      clearTimeout(timer);
      timers.delete(fullKey);
    }
  }
}

export function cancelAllBackgroundPulls(client: LSPClient): void {
  const timers = scheduledByClient.get(client);
  if (!timers) return;
  for (const timer of timers.values()) {
    clearTimeout(timer);
  }
  timers.clear();
}

export function pullInBackground(
  client: LSPClient,
  uri: string,
  pull: () => Promise<unknown>,
  attempts = 3,
): void {
  const version = client.workspace.getFile(uri)?.version;
  pull().catch((err) => {
    if (err instanceof RequestTimeoutError) {
      if (client.workspace.getFile(uri)?.version !== version) {
        return;
      }
      if (attempts > 1) {
        pullInBackground(client, uri, pull, attempts - 1);
      } else {
        console.warn("LSP pull still unanswered after retrying:", err);
      }
      return;
    }
    console.error("LSP pull failed:", err);
  });
}

export function scheduleBackgroundPull(
  client: LSPClient,
  uri: string,
  key: string,
  pull: () => Promise<unknown>,
): void {
  const delay = client.config.backgroundPullDelay ?? DEFAULT_BACKGROUND_PULL_DELAY;
  cancelBackgroundPull(client, uri, key);
  if (delay <= 0) {
    pullInBackground(client, uri, pull);
    return;
  }
  let timers = scheduledByClient.get(client);
  if (!timers) {
    timers = new Map();
    scheduledByClient.set(client, timers);
  }
  const fullKey = timerKey(key, uri);
  const timer = setTimeout(() => {
    timers.delete(fullKey);
    pullInBackground(client, uri, pull);
  }, delay);
  timers.set(fullKey, timer);
}
