import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { flowListings } from "../programListing";

const URI = "inmemory:///main.sd";

const compile = (line: string) => {
  const compiler = new SparkdownCompiler();
  const text = `scene start\n  ${line}\nend\n`;
  compiler.configure({
    files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
  });
  return compiler.compile({ textDocument: { uri: URI } }).program;
};

const listingOf = (line: string) => flowListings(compile(line).chunks).get("start") ?? [];

const tagsOf = (line: string) =>
  listingOf(line).flatMap((row) => {
    const written = / tag (\{.*\})$/.exec(row)?.[1];
    return written ? [JSON.parse(written)] : [];
  });

const diagnosticsOf = (line: string) =>
  (compile(line).diagnostics?.[URI] ?? []).map(({ code, data }) => ({ code, values: data?.values }));

const TIMES_TWO = { name: "pitch*", argument: "2", value: 2 };

const CLOSED = { name: "pitch", closes: true };

const BOLD = { name: "b", argument: "1", level: 1, className: "bold" };

const NOT_BOLD = { name: "b", closes: true };

describe("the compiled pitch and speed tags (I-4661)", () => {
  test.each([
    ["<pitch=2>", { name: "pitch", argument: "2", value: 2 }],
    ["<pitch*=2>", TIMES_TWO],
    ["<pitch*=-0.5>", { name: "pitch*", argument: "-0.5", value: -0.5 }],
    ["<pitch*>", { name: "pitch*", value: 1 }],
    ["<pitch*=>", { name: "pitch*", argument: "", value: 1 }],
    ["<pitch*=loud>", { name: "pitch*", argument: "loud", value: 1 }],
    ["</pitch>", CLOSED],
    ["</speed>", { name: "speed", closes: true }],
  ])("%s compiles without a message", (written, tag) => {
    expect(tagsOf(`Say ${written}now.`)).toEqual([tag]);
    expect(diagnosticsOf(`Say ${written}now.`)).toEqual([]);
  });

  test.each(["/pitch*", "p*=2"])("<%s> is an unknown tag", (tag) => {
    expect(diagnosticsOf(`Say <${tag}>now.`)).toEqual([{ code: "unknown-tag", values: { tag } }]);
  });

  test.each([
    ["inside", "Say <pitch*=2>*no*</pitch> now.", [TIMES_TWO, BOLD, NOT_BOLD, CLOSED]],
    ["around", "Say *oh <pitch*=2>no</pitch> no* now.", [BOLD, TIMES_TWO, CLOSED, NOT_BOLD]],
  ])("a bold span %s a multiplied range keeps its look", (_where, line, tags) => {
    expect(tagsOf(line)).toEqual(tags);
    expect(listingOf(line)).toEqual(listingOf(line.replace("*oh", "<b=1>oh").replace("no* now", "no</b> now").replace("*no*", "<b=1>no</b>")));
    expect(diagnosticsOf(line)).toEqual([]);
  });
});
