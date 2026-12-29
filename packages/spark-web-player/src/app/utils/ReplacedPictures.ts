import type { WriteImageInstruction } from "../../../../spark-engine/src/game/modules/ui/classes/messages/WriteImageMessage";

const underExit = (picture: HTMLElement): ((opacity: number) => void) => {
  const effect = new KeyframeEffect(picture, [], { duration: 0, fill: "both" });
  const animation = new Animation(effect);
  return (opacity) => {
    const own = Number(picture.ownerDocument.defaultView?.getComputedStyle(picture).opacity || 1);
    effect.setKeyframes([{ opacity: String(own * opacity) }]);
    animation.play();
  };
};

export class ReplacedPictures {
  protected _seen: number | undefined;

  protected _waiting = new Map<HTMLElement, (opacity: number) => void>();

  constructor(
    protected instruction: Pick<WriteImageInstruction, "content" | "targetAnimations">,
    protected remove: (picture: HTMLElement) => void,
  ) {
    this._seen = instruction.targetAnimations?.some(({ releases }) => releases) ? undefined : 1;
  }

  get forContent(): this | undefined {
    return this.instruction.content ? this : undefined;
  }

  leaveFrom(opacity: number): void {
    this._seen = opacity;
    for (const [picture, hold] of this._waiting) {
      if (opacity === 0) {
        this.remove(picture);
      } else if (opacity < 1) {
        hold(opacity);
      }
    }
    this._waiting.clear();
  }

  *leaving(pictures: readonly HTMLElement[]): Generator<HTMLElement> {
    for (const picture of pictures) {
      if (this.leaves(picture)) {
        yield picture;
      }
    }
  }

  protected leaves(picture: HTMLElement): boolean {
    if (this._seen === 0) {
      this.remove(picture);
      return false;
    }
    if (this._seen === undefined) {
      this._waiting.set(picture, underExit(picture));
    } else if (this._seen < 1) {
      underExit(picture)(this._seen);
    }
    return true;
  }
}
