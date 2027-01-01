import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/documents";
import { isLuauName, selectorKeyRefusals } from "@impower/sparkdown/src/compiler/syntax";
import { type SparkdownNodeName } from "@impower/sparkdown/src/compiler/types";
import { getStack } from "@impower/textmate-grammar-tree/src/tree/utils/getStack";

const SCRATCH_URI = "scratch:///rule.sd";

const COLOR_SCHEMES = ["attribute", "media"] as const;

export const ruleHeader = (key: string): string => `(${key})`;

export const isRuleKey = (key: string, headersAround: readonly string[]): boolean => {
  if (isLuauName(key)) return false;
  const above = ["define style.scratch", ...headersAround].map((header) => `${header} {\n`).join("");
  const text = `${above}${ruleHeader(key)} {\n${"}\n".repeat(headersAround.length + 2)}`;
  const documents = new SparkdownDocumentRegistry(["validations"]);
  documents.set({ textDocument: { uri: SCRATCH_URI, text, version: 1, languageId: "sparkdown" } });
  const read = (from: number, to: number) => text.slice(from, to);
  const keyNode = getStack<SparkdownNodeName>(documents.tree(SCRATCH_URI)!, above.length + 1, 1).find(
    ({ name }) => name === "LuauDefineParenKeyText",
  );
  return (
    keyNode !== undefined &&
    read(keyNode.from, keyNode.to) === key &&
    key.trim() === key &&
    documents.annotations(SCRATCH_URI).validations.size === 0 &&
    COLOR_SCHEMES.every((colorScheme) => selectorKeyRefusals(keyNode, read, { colorScheme }).length === 0)
  );
};
