export const enqueueInOrder = <T>(
  queue: T[],
  entry: T,
  compare: (a: T, b: T) => number,
): void => {
  let lo = 0;
  let hi = queue.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (compare(queue[mid]!, entry) <= 0) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  queue.splice(lo, 0, entry);
};
