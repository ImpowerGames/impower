interface PinnedFile {
  state: string;
  pins: ReadonlySet<string>;
  bytes: number;
}

const isLoadPin = (pin: string): boolean => pin.startsWith("load:");

export const pinnedBytesExcept = (files: Iterable<PinnedFile>, pin: string): number => {
  let total = 0;
  for (const { state, pins, bytes } of files) {
    if (state === "resident" && [...pins].some((other) => other !== pin)) {
      total += bytes;
    }
  }
  return total;
};

export const loadPinnedBytesExcept = (files: Iterable<PinnedFile>, pin: string): number => {
  let total = 0;
  for (const { state, pins, bytes } of files) {
    if (state === "resident" && !pins.has(pin) && [...pins].some(isLoadPin)) {
      total += bytes;
    }
  }
  return total;
};
