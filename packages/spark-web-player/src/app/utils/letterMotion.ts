type Written = Element & { __sdWait?: globalThis.Animation; __sdReveal?: globalThis.Animation };

const LETTERS = ".textletter, .textphase";

export const movesLetters = (animation: globalThis.Animation): boolean => {
  const target = (animation.effect as KeyframeEffect | null)?.target as Written | null | undefined;
  return (
    !target ||
    target.__sdWait === animation ||
    target.__sdReveal === animation ||
    target.closest(LETTERS) !== null
  );
};
