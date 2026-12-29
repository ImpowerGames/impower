import type { Element } from "../classes/helpers/Element";
import type { StylePictureChoice, StylePictureWrite } from "../classes/messages/StyleBendsMessage";
import type { StyleImageRecord } from "../state/UIStateStore";
import type { ImageState } from "../types/ImageState";
import { showOf } from "../utils/styleImageRecords";
import { styleImageTarget } from "../utils/styleSubjects";
import type { PresenceBlock, StylePictureChannel } from "./StyleImagePort";

export interface StyleChoiceImages {
  changesStyleImage(element: Element, picture: string): boolean;
  heldRecord(element: Element): StyleImageRecord | undefined;
  presenceImages(element: Element): ReadonlySet<PresenceBlock>;
  shownOn(element: Element): ImageState[];
  styleImageSeen(element: Element): boolean;
  stylePicturesOf(element: Element, presence?: PresenceBlock): ReadonlySet<string>;
}

export interface StyleChoicePort {
  empty(element: Element): boolean;
  keptHidden(element: Element): boolean;
  image(): Pick<StylePictureChannel, "shownIn" | "styleInstructions">;
  moving(): boolean;
}

export class StyleChoices {
  constructor(
    protected readonly _images: StyleChoiceImages,
    protected readonly _port: StyleChoicePort,
  ) {}

  line(element: Element, unreported: boolean): StylePictureChoice {
    if (this._port.keptHidden(element)) {
      return this.choice(element, []);
    }
    const unknown = (unreported || !this._images.styleImageSeen(element)) && this._port.moving() && !this._images.heldRecord(element);
    return this.choice(element, [...this.next(element), ...(unknown ? this.bent(element, this._images.stylePicturesOf(element)) : [])]);
  }

  arrival(element: Element, returns: boolean): StylePictureChoice {
    if (this._port.keptHidden(element)) {
      return this.choice(element, []);
    }
    const presence = this._images.presenceImages(element);
    const writes = this.next(element, presence.has("show") && !presence.has("initial"));
    const block = returns ? "hide" : "initial";
    if (!presence.has(block)) {
      return this.choice(element, writes);
    }
    const held = this._images.heldRecord(element);
    const starts = new Set(
      [...this._images.stylePicturesOf(element, presence.has("show") ? undefined : block)].filter(
        (picture) => !held || this._images.changesStyleImage(element, picture),
      ),
    );
    const before = this._images.shownOn(element);
    return {
      ...this.choice(element, [...writes, ...this.bent(element, starts)]),
      initial: [...starts].map((picture) => this.write(element, picture, before, true)),
    };
  }

  departure(element: Element, before: ImageState[] | undefined): StylePictureChoice {
    if (!before || this._port.keptHidden(element)) {
      return this.choice(element, []);
    }
    const shown = this._port.image().shownIn(before)?.assets.join(" ");
    const pictures = [...this._images.stylePicturesOf(element)].filter((picture) => picture !== shown);
    return this.choice(element, this._port.moving() ? pictures.map((picture) => this.write(element, picture, before, false)) : []);
  }

  protected choice(element: Element, writes: StylePictureWrite[]): StylePictureChoice {
    return { element: element.id, target: styleImageTarget(element), writes };
  }

  protected next(element: Element, instant = false): StylePictureWrite[] {
    const seen = this._images.styleImageSeen(element);
    if (seen && this._port.empty(element)) {
      return [];
    }
    const before = this._images.shownOn(element);
    return [...this._images.stylePicturesOf(element)]
      .filter((picture) => this._images.changesStyleImage(element, picture))
      .map((picture) => this.write(element, picture, before, instant || !seen || !this._port.moving()));
  }

  protected bent(element: Element, starts: ReadonlySet<string>): StylePictureWrite[] {
    const pictures = [...this._images.stylePicturesOf(element)];
    return [...starts].flatMap((from) =>
      pictures
        .filter((picture) => picture !== from)
        .map((picture) => ({ ...this.write(element, picture, [showOf(from)], !this._port.moving()), from })),
    );
  }

  protected write(element: Element, picture: string, before: ImageState[], instant: boolean): StylePictureWrite {
    return { picture, instructions: this._port.image().styleInstructions(element, picture, before, instant), instant };
  }
}
