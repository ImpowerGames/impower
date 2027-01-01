import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { asScript, guideChapters, guideExamples, withChapterLayouts } from "./guideExamples";

const REPOSITORY = join(dirname(fileURLToPath(import.meta.url)), "../../../..");

const scriptsBelow = (folder: string): string[] =>
  readdirSync(join(REPOSITORY, folder), { recursive: true, encoding: "utf8" })
    .filter((name) => name.endsWith(".sd"))
    .map((name) => readFileSync(join(REPOSITORY, folder, name), "utf8").replaceAll("\r\n", "\n"));

const corpusScripts = (holding: RegExp): string[] => {
  const folder = join(REPOSITORY, "corpus/cases");
  const texts = readdirSync(folder)
    .filter((name) => name.endsWith(".jsonl"))
    .flatMap((name) => readFileSync(join(folder, name), "utf8").trimEnd().split("\n"))
    .map((line) => (JSON.parse(line) as { text?: string }).text ?? "");
  return texts.filter((text) => holding.test(text));
};

const chapterScripts = (chapter: string): string[] => {
  const examples = guideExamples(chapter).map(({ code }) => code);
  return examples.map((code) => withChapterLayouts(asScript(code), examples));
};

export const shippedScripts = (emptyProject: string, inCorpus: RegExp): [name: string, scripts: () => string[]][] => [
  ["the guide", () => guideChapters().flatMap(chapterScripts)],
  ["the samples", () => scriptsBelow("packages/sparkdown/docs/samples")],
  ["the showcase", () => scriptsBelow("docs/sparkle")],
  ["the corpus", () => corpusScripts(inCorpus)],
  ["an empty project, which holds the prelude alone", () => [emptyProject]],
];
