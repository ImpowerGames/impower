import { describe, expect, it } from "vitest";
import ScreenplayParser from "../../sparkdown-screenplay/src/classes/ScreenplayParser";
import ScreenplayTypesetter from "../../sparkdown-screenplay/src/classes/ScreenplayTypesetter";
import { generateScreenplayReadingCopy } from "../../sparkdown-screenplay/src/utils/generateScreenplayReadingCopy";

const SCRIPT = `---\ntitle: The Heist\ntypecheck: strict\nauthor: A. J. Raffles\n---\n\nHe walks into the room.\n`;

describe("the typecheck front matter field", () => {
  it("is not among the title page's metadata", () => {
    const tags = new ScreenplayParser().parse(SCRIPT).map((t) => t.tag);
    expect(tags).toContain("meta:title");
    expect(tags).toContain("meta:author");
    expect(tags).not.toContain("meta:typecheck");
  });

  it("is left out of the reading copy's front matter", () => {
    const out = generateScreenplayReadingCopy(new ScreenplayParser().parse(SCRIPT));
    expect(out).toContain("title: The Heist\n");
    expect(out).toContain("author: A. J. Raffles\n");
    expect(out).not.toContain("typecheck");
  });
});

describe("a front matter keyword in another case", () => {
  const written = (convert: (keyword: string) => string) =>
    SCRIPT.replace(/^(title|typecheck|author)(?=:)/gm, convert);
  const capitalized = written((keyword) => keyword[0]!.toUpperCase() + keyword.slice(1));
  const upper = written((keyword) => keyword.toUpperCase());

  it.each([
    ["capitalized", capitalized],
    ["upper case", upper],
  ])("exports as the lower case one does: %s", (_, script) => {
    const exported = (source: string) => {
      const tokens = new ScreenplayParser().parse(source);
      return {
        metadata: tokens.filter((t) => t.tag.startsWith("meta:")).map((t) => `${t.tag}=${t.text?.trim()}`),
        info: new ScreenplayTypesetter().getInfo(new ScreenplayTypesetter().compose(tokens)),
        copy: generateScreenplayReadingCopy(tokens),
      };
    };
    expect(exported(script)).toEqual(exported(SCRIPT));
    expect(exported(script).metadata).toEqual(["meta:title=The Heist", "meta:author=A. J. Raffles"]);
  });
});
