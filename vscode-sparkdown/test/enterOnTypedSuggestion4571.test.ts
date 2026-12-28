import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const { contributes } = JSON.parse(
  readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "package.json"), "utf8"),
);

const SETTING = "editor.acceptSuggestionOnEnter";

const LANGUAGES: string[] = contributes.languages
  .map(({ id }: { id: string }) => id)
  .filter((id: string) => id.startsWith("sparkdown"));

const enterClause: string = contributes.keybindings
  .find(({ command }: { command: string }) => command === "sparkdown.extension.onEnterKey")
  .when.split(" && ")
  .find((clause: string) => clause.includes("suggestWidgetVisible"));

const takesEnter = (suggestWidgetVisible: boolean, suggestionMakesTextEdit: boolean, setting: string) =>
  new Function(
    "suggestWidgetVisible",
    "suggestionMakesTextEdit",
    "config",
    `return ${enterClause}`,
  )(suggestWidgetVisible, suggestionMakesTextEdit, { editor: { acceptSuggestionOnEnter: setting } });

describe("Enter on an open suggestion list in VS Code (I-4571)", () => {
  it.each(LANGUAGES)(
    "accepts only a suggestion that changes the text in a %s document",
    (language) => {
      expect(contributes.configurationDefaults[`[${language}]`]?.[SETTING]).toBe("smart");
    },
  );

  it.each([
    ["with the list closed", false, true, "smart", true],
    ["on a suggestion that changes the text", true, true, "smart", false],
    ["on the word already typed", true, false, "smart", true],
    ["on any suggestion when Enter never accepts", true, true, "off", true],
    ["on any suggestion when Enter always accepts", true, true, "on", false],
  ])("the extension's own Enter runs %s: %s, %s, %s", (_name, visible, makesEdit, setting, expected) => {
    expect(takesEnter(visible, makesEdit, setting)).toBe(expected);
  });
});
