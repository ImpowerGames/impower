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
    waitsForShow: boolean,
    protected remove: (picture: HTMLElement) => void,
  ) {
    this._seen = waitsForShow ? undefined : 1;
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

  leaves(picture: HTMLElement): boolean {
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
