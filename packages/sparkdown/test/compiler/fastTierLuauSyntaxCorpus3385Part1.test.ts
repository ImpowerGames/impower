import { describe } from "vitest";
import { corpusPartOf } from "./luauSyntaxCorpusParts";

describe("the fast tier reports the Luau syntax errors validateTypes reported, for each case of the VM corpus (I-3385)", () => {
  corpusPartOf(import.meta.url);
});
