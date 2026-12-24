import { ownEntry } from "../../../core/utils/ownEntry";
import type { SparkProgram } from "@impower/sparkdown/src/compiler/types";
import type { ChangeShare } from "@impower/sparkdown/src/morph/channel";
import { morphOverlaps, parseMorphRecipe } from "@impower/sparkdown/src/morph/recipe";
import type { MorphRef } from "@impower/sparkdown/src/morph/types";
import type { MorphStillParams } from "../classes/messages/MorphStillMessage";

const STILL_REASONS: Record<MorphStillParams["reason"], (params: MorphStillParams) => string> = {
  animated: () => "is animated, so its layers cannot be drawn together faithfully",
  profile: () => "carries a colour profile wider than sRGB, so its layers cannot be drawn together faithfully",
  unsized: () => "is an SVG with neither a viewBox nor a width and height of its own, so it cannot be fitted to the picture",
  undrawn: () => "is an SVG the browser would not draw at the picture's size",
  late: () => "was not drawn before the line's wait for it ran out",
  styled: ({ declaration }) =>
    `is an SVG whose root is styled with \`${declaration ?? "an unknown declaration"}\`, which the player only draws faithfully for colour and stroke properties and a width and height`,
  unlisted: () => "is shown in a picture with a layer that is not an image file, so the player cannot draw the picture on a canvas",
  unread: () => "could not be read to check that it is a still sRGB image",
};

const quote = (names: readonly string[]): string => names.map((name) => `\`${name}\``).join(", ");

const plural = (names: readonly string[], one: string, many: string): string => (names.length > 1 ? many : one);

export interface MorphReportsPort {
  morphs(): SparkProgram["morphs"];
  warn(message: string): void;
}

export class MorphReports {
  protected readonly _stills = new Set<string>();

  protected readonly _conflicts = new Set<string>();

  constructor(protected readonly _port: MorphReportsPort) {}

  still(params: MorphStillParams): void {
    const { image, file, reason } = params;
    if (!this.first(this._stills, JSON.stringify([image, file, reason, params.declaration ?? "", params.placeholder ?? false]))) {
      return;
    }
    const why = (STILL_REASONS[reason] ?? STILL_REASONS.unread)(params);
    if (params.placeholder) {
      this._port.warn(`\`${image}\` is not drawn: its file \`${file}\` ${why}. The previews show a placeholder in its place, and an exported game shows nothing there.`);
      return;
    }
    if (reason === "late") {
      this._port.warn(`\`${image}\` was drawn late: its morph's drawing was not ready before the line's wait for it ran out, so the line showed its still picture until it was.`);
      return;
    }
    this._port.warn(`\`${image}\` stays still: its layer file \`${file}\` ${why}, and no morph plays on it.`);
  }

  conflict(image: string, refs: readonly MorphRef[]): void {
    const names = refs.flatMap((ref) => ref.morphs).sort();
    if (!this.first(this._conflicts, `${image}\n${names.join("\n")}`)) {
      return;
    }
    const recipes = refs
      .flatMap((ref) =>
        ref.morphs.flatMap((name) => {
          const recipe = parseMorphRecipe(ownEntry(ref.recipes, name) ?? ownEntry(this._port.morphs()?.recipes, name) ?? "");
          return recipe ? [recipe] : [];
        }),
      )
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    const shares = morphOverlaps(recipes).map(({ morphs, groups, moved, clips }) => {
      const what = [
        ...(groups.length ? [`${plural(groups, "group", "groups")} ${quote(groups)}`] : []),
        ...(moved.length ? [`moved ${plural(moved, "label", "labels")} ${quote(moved)}`] : []),
        ...(clips.length ? [`clip ${plural(clips, "label", "labels")} ${quote(clips)}`] : []),
      ];
      return `${quote(morphs)} share ${what.join(" and ")}`;
    });
    this._port.warn(
      `\`${image}\` stays still: ${quote(names)} play on it, and ${shares.join("; ")}. Morphs play together on one image only where they drive different groups, move different labels and name different clip labels.`,
    );
  }

  share(image: string, share: ChangeShare): void {
    if (!this.first(this._conflicts, JSON.stringify(["share", image, share.morphs, share.groups]))) {
      return;
    }
    const groups = `${plural(share.groups, "group", "groups")} ${quote(share.groups)}`;
    this._port.warn(
      `\`${image}\` cuts ${groups} on this change: ${quote(share.morphs)} share ${groups}, and none of them names the change more exactly than the others. A change morph plays on a group only when it is the one most specific change morph for that group's change.`,
    );
  }

  protected first(seen: Set<string>, key: string): boolean {
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  }
}
