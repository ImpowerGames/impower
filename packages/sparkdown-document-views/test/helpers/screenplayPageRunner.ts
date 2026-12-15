export interface ViewportSize {
  width: number;
  height: number;
}

export interface ManagedPage {
  setViewportSize(size: ViewportSize): Promise<void>;
  close(): Promise<void>;
}

export interface PageRunnerOptions<TPage extends ManagedPage> {
  openPage: (viewport: ViewportSize) => Promise<TPage>;
  resetPage: (page: TPage) => Promise<void>;
  attemptTimeoutMs?: number;
  closeTimeoutMs?: number;
  maxAttempts?: number;
}

class AttemptTimeoutError extends Error {
  constructor(label: string, timeoutMs: number, attempt: number, maxAttempts: number) {
    super(`Screenplay page operation "${label}" timed out after ${timeoutMs}ms (attempt ${attempt}/${maxAttempts})`);
    this.name = "AttemptTimeoutError";
  }
}

const withTimeout = <T>(promise: Promise<T>, timeoutMs: number, onTimeout: () => Error): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(onTimeout()), timeoutMs);
  });
  promise.catch(() => undefined);
  return Promise.race([promise, timeout]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
};

const closeSafely = async (page: ManagedPage, closeTimeoutMs: number): Promise<void> => {
  try {
    await withTimeout(
      page.close(),
      closeTimeoutMs,
      () => new Error(`Page close timed out after ${closeTimeoutMs}ms`),
    );
  } catch {
  }
};

export const createScreenplayPageRunner = <TPage extends ManagedPage>({
  openPage,
  resetPage,
  attemptTimeoutMs = 45_000,
  closeTimeoutMs = 5_000,
  maxAttempts = 2,
}: PageRunnerOptions<TPage>) => {
  let sharedPage: TPage | undefined;
  let sharedViewport: ViewportSize | undefined;
  let queue: Promise<unknown> = Promise.resolve();

  const discardPage = async () => {
    const page = sharedPage;
    sharedPage = undefined;
    sharedViewport = undefined;
    if (page) await closeSafely(page, closeTimeoutMs);
  };

  const execute = async <T>(
    label: string,
    viewport: ViewportSize,
    operation: (page: TPage) => Promise<T>,
  ): Promise<T> => {
    let lastError: unknown;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      let abandoned = false;
      try {
        return await withTimeout(
          (async () => {
            let page = sharedPage;
            if (!page) {
              const opened = await openPage(viewport);
              if (abandoned) {
                await closeSafely(opened, closeTimeoutMs);
                return undefined as T;
              }
              sharedPage = opened;
              sharedViewport = { ...viewport };
              page = opened;
            } else {
              if (sharedViewport?.width !== viewport.width || sharedViewport?.height !== viewport.height) {
                await page.setViewportSize(viewport);
                if (abandoned) return undefined as T;
                sharedViewport = { ...viewport };
              }
              await resetPage(page);
              if (abandoned) return undefined as T;
            }
            return await operation(page);
          })(),
          attemptTimeoutMs,
          () => {
            abandoned = true;
            return new AttemptTimeoutError(label, attemptTimeoutMs, attempt, maxAttempts);
          },
        );
      } catch (error) {
        abandoned = true;
        lastError = error;
        await discardPage();
        if (!(error instanceof AttemptTimeoutError) || attempt === maxAttempts) {
          throw error;
        }
      }
    }
    throw lastError;
  };

  return {
    run<T>(label: string, viewport: ViewportSize, operation: (page: TPage) => Promise<T>): Promise<T> {
      const next = queue.then(() => execute(label, viewport, operation));
      queue = next.catch(() => undefined);
      return next;
    },
    async close(): Promise<void> {
      await queue;
      await discardPage();
    },
  };
};
