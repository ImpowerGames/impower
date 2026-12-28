import type { IMessage } from "@impower/jsonrpc/src/common/types/IMessage";
import type { RequestMessage } from "@impower/jsonrpc/src/common/types/RequestMessage";
import { mayResizeBox, resizesBox } from "../../../../spark-engine/src/game/core/utils/boxSizeStyles";
import type { TextInstruction } from "../../../../spark-engine/src/game/core/types/Instruction";
import { AnimateElementsMessage } from "../../../../spark-engine/src/game/modules/ui/classes/messages/AnimateElementsMessage";
import { PresenceElementsMessage } from "../../../../spark-engine/src/game/modules/ui/classes/messages/PresenceElementsMessage";
import type { WaitingText } from "../../../../spark-engine/src/game/modules/ui/classes/messages/StartWordsMessage";
import { StyleBendsMessage, type StylePictureChoice, type StylePictureWrite } from "../../../../spark-engine/src/game/modules/ui/classes/messages/StyleBendsMessage";
import { WriteTextMessage, type WriteTextParams } from "../../../../spark-engine/src/game/modules/ui/classes/messages/WriteTextMessage";
import { LEAVING_ATTRIBUTE } from "../../../../sparkle-style-transformer/src/utils/leavingCondition";
import { PRESENCE_ATTRIBUTE } from "../../../../sparkle-style-transformer/src/utils/sparkleSelector";
import { readCssPictureName } from "../../../../sparkle-style-transformer/src/utils/transformers";
import { probed } from "../utils/probed";
import type { BatchPage } from "./BatchPage";

const SETTLED_PX = 0.5;

const SIZES = [
  "width",
  "height",
  "paddingTop",
  "paddingRight",
  "paddingBottom",
  "paddingLeft",
  "borderTopWidth",
  "borderRightWidth",
  "borderBottomWidth",
  "borderLeftWidth",
] as const;

export interface BoxForecastHost {
  overlay(): HTMLElement | undefined;
  element(id: string): HTMLElement | undefined;
  page(): BatchPage | undefined;
  standing(id: string): string | undefined;
  write(leaf: HTMLElement, instructions: TextInstruction[]): void;
}

const requestOf = (op: IMessage) => op as RequestMessage;

const choicesOf = (op: IMessage): readonly StylePictureChoice[] => {
  const request = requestOf(op);
  return StyleBendsMessage.type.isRequest(request)
    ? request.params.choices
    : PresenceElementsMessage.type.isRequest(request)
      ? (request.params.bend?.choices ?? [])
      : [];
};

const bends = ({ instructions }: StylePictureWrite): boolean =>
  instructions.some(({ content }) => content?.morph?.plays.some(({ timing }) => timing.trigger === "change"));

const animatesSize = (op: IMessage): boolean => {
  const request = requestOf(op);
  return (
    AnimateElementsMessage.type.isRequest(request) &&
    request.params.effects.some(({ animations }) =>
      animations.some(({ keyframes }) => (keyframes ?? []).some((frame) => Object.keys(frame).some(resizesBox))),
    )
  );
};

const erases = (op: IMessage): boolean => {
  const request = requestOf(op);
  return WriteTextMessage.type.isRequest(request) && request.params.instructions.some(({ control, replace }) => control === "erase" || replace);
};

const leavesOf = (el: Element): HTMLElement[] =>
  (Array.from(el.children) as HTMLElement[]).filter(({ classList }) => classList.contains("text") || classList.contains("stroke"));

const sameSize = (before: CSSStyleDeclaration, after: CSSStyleDeclaration): boolean =>
  SIZES.every((side) => {
    const from = Number.parseFloat(before[side]);
    const to = Number.parseFloat(after[side]);
    return before[side] === after[side] || Math.abs(from - to) <= SETTLED_PX;
  });

const transitionsSize = (style: CSSStyleDeclaration): boolean =>
  /[1-9]/.test(style.transitionDuration) && mayResizeBox("transition_property", style.transitionProperty);

export class BoxForecast {
  constructor(protected readonly _host: BoxForecastHost) {}

  keepsSize(texts: readonly WaitingText[], sent: readonly IMessage[], plan: ReadonlyMap<IMessage, string>): boolean {
    const ops = sent.filter((op) => plan.get(op) !== "skip" && plan.get(op) !== "same");
    const page = this._host.page();
    if (!page || ops.some((op) => animatesSize(op) || erases(op))) {
      return false;
    }
    return (
      probed(this._host.overlay(), page, (_, view) => {
        for (const op of ops) {
          page.apply(op);
          this.settle(page, op, plan.get(op) === "rebuild");
        }
        const arriving = this.arriving(ops, page);
        return (
          !ops.flatMap(choicesOf).some((choice) => this.bendsPicture(choice, page, view)) &&
          texts.every((text) => !this.arrivesAnew(text, page, arriving) && this.keeps(text, page, view))
        );
      }) ?? false
    );
  }

  protected settle(page: BatchPage, op: IMessage, rewrites: boolean): void {
    const request = requestOf(op);
    if (WriteTextMessage.type.isRequest(request)) {
      this.write(page, request.params, rewrites);
    }
    if (!PresenceElementsMessage.type.isRequest(request)) {
      return;
    }
    for (const { element, presence, lifts, stays, arrival } of request.params.effects) {
      const twin = page.byId(element);
      if (!twin || arrival != null) {
        continue;
      }
      if (presence === "show") {
        twin.removeAttribute(PRESENCE_ATTRIBUTE);
      } else if (lifts && !stays) {
        twin.style.setProperty("display", "none", "important");
      } else {
        twin.setAttribute(PRESENCE_ATTRIBUTE, presence);
      }
    }
  }

  protected write(page: BatchPage, { target, elements, instructions }: Pick<WriteTextParams, "target" | "elements" | "instructions">, rewrites: boolean): void {
    for (const twin of page.targets(target, elements)) {
      for (const leaf of leavesOf(twin)) {
        if (instructions.length === 0 || rewrites) {
          leaf.replaceChildren();
        }
        this._host.write(leaf, instructions);
      }
    }
  }

  protected arriving(ops: readonly IMessage[], page: BatchPage): HTMLElement[] {
    return ops.flatMap((op) => {
      const request = requestOf(op);
      return PresenceElementsMessage.type.isRequest(request)
        ? request.params.effects.flatMap(({ element, presence, arrival }) => (presence === "show" && arrival == null ? (page.byId(element) ?? []) : []))
        : [];
    });
  }

  protected arrivesAnew({ arrives, elements }: WaitingText, page: BatchPage, arriving: readonly HTMLElement[]): boolean {
    return (
      arrives === true &&
      elements.some((id) => {
        const el = page.byId(id);
        return el !== undefined && arriving.some((root) => root.contains(el));
      })
    );
  }

  protected bendsPicture({ element, initial, writes }: StylePictureChoice, page: BatchPage, view: Window): boolean {
    const twin = page.byId(element);
    if (!twin?.isConnected || twin.closest(`[${LEAVING_ATTRIBUTE}]`)) {
      return false;
    }
    const picture = readCssPictureName(view.getComputedStyle(twin).getPropertyValue("--image"));
    return (
      initial !== undefined ||
      (this.liveOf(twin) !== undefined &&
        (this._host.standing(element) ?? "") !== picture &&
        writes.some((write) => write.picture === picture && bends(write)))
    );
  }

  protected keeps({ elements, until, arrives }: WaitingText, page: BatchPage, view: Window): boolean {
    const ends = until.flatMap((id) => page.byId(id) ?? []);
    return elements.every((id) => {
      const el = page.byId(id);
      const end = el && ends.find((each) => each.contains(el));
      if (!el || !end) {
        return el === undefined;
      }
      for (let at: HTMLElement | null = el; at; at = at === end ? null : at.parentElement) {
        const live = this.liveOf(at);
        const style = view.getComputedStyle(at);
        const stood = live && view.getComputedStyle(live);
        const resizes = stood
          ? !sameSize(stood, style) || stood.animationName !== style.animationName
          : style.animationName !== "none" || (arrives === true && transitionsSize(style));
        if (resizes) {
          return false;
        }
      }
      return true;
    });
  }

  protected liveOf(twin: HTMLElement): HTMLElement | undefined {
    const id = (twin as { __sdId?: string }).__sdId;
    const live = id ? this._host.element(id) : undefined;
    return live?.isConnected ? live : undefined;
  }
}
