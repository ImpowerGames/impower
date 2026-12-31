import type { WriteImageInstruction } from "../../../../spark-engine/src/game/modules/ui/classes/messages/WriteImageMessage";

export function shownPicture(property: string, content: NonNullable<WriteImageInstruction["content"]>): string {
  const { enterAnimations, exitAnimations: _exit, previousHideAnimations: _hide, morph, ...drawn } = content;
  const entrance = enterAnimations?.length
    ? enterAnimations.map((animation) => ({
        ...animation,
        timing: { ...animation.timing, delay: undefined, duration: undefined },
      }))
    : null;
  return JSON.stringify([property, drawn, morph ? { ...morph, epoch: undefined } : null, entrance]);
}

export interface ShownPicture {
  key: string;
  write: { count: number; owner: object };
}

export function shownOf(el: Element): ShownPicture | undefined {
  return (el as Element & { __sdShows?: ShownPicture }).__sdShows;
}

export function setShown(el: Element, shown: ShownPicture | undefined) {
  const holder = el as Element & { __sdShows?: ShownPicture };
  if (shown) {
    holder.__sdShows = shown;
  } else {
    delete holder.__sdShows;
  }
}
