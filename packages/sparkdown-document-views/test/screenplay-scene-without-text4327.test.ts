import { language } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { decorate, SCREENPLAY_LANGUAGE_SUPPORT } from "../src/modules/screenplay-preview/utils/screenplayFormatting";
import { screenplayConfigField } from "../src/modules/screenplay-preview/utils/screenplaySettings";

const drawn = (doc: string, names: boolean) => {
  const config = { screenplay_print_scene_identifiers: names, screenplay_print_branch_identifiers: names };
  const state = EditorState.create({
    doc,
    extensions: [language.of(SCREENPLAY_LANGUAGE_SUPPORT.language), screenplayConfigField.init(() => config)],
  });
  const tree = SCREENPLAY_LANGUAGE_SUPPORT.language.parser.parse(doc);
  return decorate(state, 0, doc.length, tree)
    .filter(({ value }) => value.spec.widget)
    .map(({ from, value }) => `${value.spec.widget.constructor.name} ${doc.slice(from).split("\n")[0]!.trim()}`);
};

describe("a scene that prints no text", () => {
  it.each([
    ["scene kitchen(guest)\nend", ["scene kitchen(guest)"]],
    ["scene kitchen\n  branch tea\n  end\nend", ["scene kitchen", "branch tea"]],
  ])("prints the names of %j", (doc, headers) => {
    expect(drawn(doc, true).filter((widget) => widget.startsWith("NameWidget"))).toEqual(headers.map((header) => `NameWidget ${header}`));
  });

  it("begins a page where its name is not printed", () => {
    expect(drawn("scene kitchen(guest)\nend", false)).toEqual(["PageBreakWidget scene kitchen(guest)", "HiddenLineWidget end"]);
  });
});
