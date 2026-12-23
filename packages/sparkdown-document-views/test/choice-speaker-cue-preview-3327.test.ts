import { describe, expect, it } from "vitest";
import { renderPreview } from "./helpers/renderPreview";

const script = (before: string, option: string, after: string) =>
  `scene start\n  ${before}\n  choose\n    ${option}\n  end\n  ${after}\nend\n`;

const rendered = (source: string) =>
  renderPreview(source).contentHTML.replace(/<img class="cm-widgetBuffer"[^>]*>/g, "");

const CASES: [string, string, string][] = [
  ["RAFFLES: Hello.", "BUNNY [<]: ", "RAFFLES: Fine."],
  ["RAFFLES [<]: Hello.", "BUNNY [>]: ", "BUNNY [>]: Fine."],
  ["RAFFLES [<]: Hello.", "BUNNY: ", "BUNNY [>]: Fine."],
  ["RAFFLES: Hello.", "BUNNY (O.S.): ", "BUNNY [>]: Fine."],
];

describe("a choice option's speaker cue leaves the screenplay preview's dialogue alone (I-3327)", () => {
  it.each(CASES)(
    "after %s, an option cued %s renders the lines around it as the option without its cue does",
    (before, cue, after) => {
      const cued = rendered(script(before, `* ${cue}Pick the lock`, after));
      const plain = rendered(script(before, "* Pick the lock", after));
      const shown = cue.replace("<", "&lt;").replace(">", "&gt;");
      expect(cued).toContain(`* ${shown}Pick the lock`);
      expect(cued.replace(`* ${shown}Pick the lock`, "* Pick the lock")).toBe(plain);
    },
  );
});
