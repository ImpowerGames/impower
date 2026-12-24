import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { kindLayoutDocumentation } from "../../src/utils/providers/kindLayoutHelp";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const DOCS = resolve(ROOT, "packages/sparkdown/docs");
const PROVIDERS = resolve(ROOT, "packages/sparkdown-language-server/src/utils/providers");
const BLOB = "https://github.com/ImpowerGames/impower/blob/main/";

const slug = (heading: string) =>
  heading
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N} _-]/gu, "")
    .replace(/ /g, "-");

const prose = (file: string) => readFileSync(file, "utf8").replace(/^ *```[\s\S]*?^ *```$/gm, "");

const anchorsOf = (file: string): Set<string> => {
  const seen = new Map<string, number>();
  const anchors = new Set<string>();
  for (const [, heading] of prose(file).matchAll(/^#{1,6} +(.+?) *$/gm)) {
    const name = slug(heading!);
    const count = seen.get(name) ?? 0;
    seen.set(name, count + 1);
    anchors.add(count === 0 ? name : `${name}-${count}`);
  }
  return anchors;
};

const brokenTarget = (file: string, anchor: string | undefined): string | null => {
  if (!existsSync(file)) return `no file ${relative(ROOT, file)}`;
  if (anchor && !anchorsOf(file).has(anchor)) return `no heading #${anchor} in ${relative(ROOT, file)}`;
  return null;
};

const hoverLinks = (text: string) =>
  [...text.matchAll(/https:\/\/github\.com\/ImpowerGames\/impower\/blob\/main\/([^)"#\s]+\.md)(?:#([^)"\s]+))?/g)].map(
    ([, path, anchor]) => ({ file: resolve(ROOT, path!), anchor }),
  );

describe("links to the guide (#3769)", () => {
  const guide = resolve(DOCS, "guide");

  test.each(readdirSync(guide).filter((name) => name.endsWith(".md")))("every guide link in %s resolves", (name) => {
    const file = resolve(guide, name);
    const broken = [...prose(file).matchAll(/\]\(((?:\.[^)#\s]*\.md)?)(?:#([^)\s]+))?\)/g)]
      .map(([, path, anchor]) => brokenTarget(path ? resolve(guide, path) : file, anchor))
      .filter(Boolean);
    expect(broken).toEqual([]);
  });

  test("every guide link a language server provider holds resolves", () => {
    const links = readdirSync(PROVIDERS)
      .filter((name) => name.endsWith(".ts"))
      .flatMap((name) => hoverLinks(readFileSync(resolve(PROVIDERS, name), "utf8")));
    expect(links.length).toBeGreaterThan(0);
    expect(links.map(({ file, anchor }) => brokenTarget(file, anchor)).filter(Boolean)).toEqual([]);
  });

  test.each(["dialogue", "choices"])("the hover on `%s` links to the chapter on layouts", (name) => {
    const text = kindLayoutDocumentation(name);
    expect(text).toContain(BLOB);
    expect(hoverLinks(text).map(({ file }) => basename(file))).toEqual(["Layouts.md"]);
  });
});
