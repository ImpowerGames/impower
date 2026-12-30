import type { IMessage } from "@impower/jsonrpc/src/common/types/IMessage";
import type { RequestMessage } from "@impower/jsonrpc/src/common/types/RequestMessage";
import type { SparkProgram } from "@impower/sparkdown/src/compiler/types";
import type { Element } from "../classes/helpers/Element";
import { PresenceElementsMessage } from "../classes/messages/PresenceElementsMessage";
import { StyleBendsMessage, type StyleBendsParams } from "../classes/messages/StyleBendsMessage";
import { WriteImageMessage } from "../classes/messages/WriteImageMessage";
import type { MorphCoordinator } from "../media/MorphCoordinator";
import type { StyleImageController } from "../media/StyleImageController";
import type { StylePictureChannel } from "../media/StyleImagePort";
import type { UIStateStore } from "../state/UIStateStore";
import { styleImageTarget } from "../utils/styleSubjects";
import type { BeatWait } from "./Composition";

export interface SettledPicturePort {
  program(): SparkProgram | undefined;
  image(): Pick<StylePictureChannel, "shownIn" | "styleInstructions">;
  moving(): boolean;
  attached(element: Element): boolean;
  keptHidden(element: Element): boolean;
  hiddenOnceSettled(beat: BeatWait): (element: Element) => boolean;
}

const bendsOf = (message: IMessage): StyleBendsParams | undefined => {
  const request = message as RequestMessage<string, any>;
  if (StyleBendsMessage.type.isRequest(request)) {
    return request.params;
  }
  return PresenceElementsMessage.type.isRequest(request) ? request.params.bend : undefined;
};

export const carriedBends = (messages: readonly IMessage[]): Set<string> =>
  new Set(messages.flatMap((message) => bendsOf(message)?.choices.map(({ element }) => element) ?? []));

export class SettledPictures {
  constructor(
    protected readonly _store: UIStateStore,
    protected readonly _styleImages: Pick<
      StyleImageController<BeatWait>,
      "changedOnceSettled" | "nameShownOn" | "stylePicturesOf" | "styleImageSeen"
    >,
    protected readonly _morphs: Pick<MorphCoordinator, "withoutChange">,
    protected readonly _port: SettledPicturePort,
  ) {}

  afterBeat(beat: BeatWait, bending: readonly Element[], sent: readonly IMessage[]): IMessage[] {
    if (!this._port.program()?.styleImages) {
      return [];
    }
    const carried = carriedBends(sent);
    const changing = this._styleImages.changedOnceSettled(bending.filter(({ id }) => !carried.has(id)));
    if (changing.length === 0) {
      return [];
    }
    const hidden = this._port.hiddenOnceSettled(beat);
    return this.candidates(
      changing.filter((element) => !hidden(element)),
      false,
    );
  }

  now(elements: readonly Element[]): IMessage[] {
    return this.candidates(
      elements.filter((element) => this._port.attached(element)),
      true,
    );
  }

  protected candidates(elements: readonly Element[], instant: boolean): IMessage[] {
    if (!this._port.program()?.styleImages || elements.length === 0) {
      return [];
    }
    const writes: IMessage[] = [];
    for (const element of elements.filter((each) => !this._port.keptHidden(each))) {
      const before = this._store.state.styleImage?.[element.id]?.shows ?? this._styleImages.nameShownOn(element);
      const shown = instant ? undefined : this._port.image().shownIn(before)?.assets.join(" ");
      for (const picture of this._styleImages.stylePicturesOf(element)) {
        if (!instant && picture === shown) {
          continue;
        }
        const instructions = this._morphs.withoutChange(() =>
          this._port
            .image()
            .styleInstructions(
              element,
              picture,
              before,
              instant || !this._styleImages.styleImageSeen(element) || !this._port.moving(),
            ),
        );
        writes.push(
          WriteImageMessage.type.request({
            target: styleImageTarget(element),
            instructions,
            instant,
            elements: [element.id],
          }),
        );
      }
    }
    return writes;
  }
}
