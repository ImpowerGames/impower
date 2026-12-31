const domWindow = (globalThis as { jsdom?: { window: Window & typeof globalThis } }).jsdom?.window;

if (domWindow) {
  for (const key of ["Storage", "localStorage", "sessionStorage"] as const) {
    Object.defineProperty(globalThis, key, {
      value: domWindow[key],
      configurable: true,
      writable: true,
    });
  }
}

if (typeof window !== "undefined" && !window.matchMedia) {
  window.matchMedia = (query: string) =>
    ({
      matches: true,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }) as unknown as MediaQueryList;
}

if (!(globalThis as { Worker?: unknown }).Worker) {
  (globalThis as { Worker?: unknown }).Worker = class {
    postMessage() {}
    terminate() {}
    addEventListener() {}
    removeEventListener() {}
  };
}
