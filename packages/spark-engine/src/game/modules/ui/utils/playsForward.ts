export const playsForward = (direction: string | undefined, iteration: number): boolean =>
  direction === "reverse"
    ? false
    : direction === "alternate"
      ? iteration % 2 === 0
      : direction === "alternate-reverse"
        ? iteration % 2 === 1
        : true;
