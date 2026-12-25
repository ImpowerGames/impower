import { describe, expect, it } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { compileTyped } from "../typecheck/compiledTypes";

const SNIPPET_URI = "inmemory:///snip.luau";
const source = "do ".repeat(595) + "local a = 1" + " end".repeat(595);

function configureCompiler(text: string) {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [
      {
        uri: "inmemory:///main.sd",
        type: "script",
        name: "main",
        ext: "sd",
        text: `run "snip"\n`,
        version: 1,
        languageId: "sparkdown",
      },
      {
        uri: SNIPPET_URI,
        type: "script",
        name: "snip",
        ext: "luau",
        text,
        version: 1,
        languageId: "sparkdown",
      },
    ],
  } as never);
  return compiler;
}

async function compile() {
  return (await compileTyped(configureCompiler(source), "inmemory:///main.sd")).program;
}

describe("595 nested do blocks (#1688)", () => {
  it("report CodeTooComplex", async () => {
    const program = await compile();
    const messages = (program.diagnostics?.[SNIPPET_URI] ?? []).map((d) =>
      typeof d.message === "string" ? d.message : d.message.value,
    );
    expect(messages).toEqual([
      "Code is too complex to typecheck! Consider simplifying the code around this area",
    ]);
  });

  it("avoids per-node BufferNode cursor and Tree.resolve walks when annotating nested do blocks", () => {
    const nested = "do ".repeat(80) + "local a = 1" + " end".repeat(80);
    const compiler = configureCompiler(nested);
    const doc = compiler.documents.get(SNIPPET_URI)!;
    const sampleTree = compiler.documents.parserFor(SNIPPET_URI).parse(doc);
    const treeProto = Object.getPrototypeOf(sampleTree);
    const topProto = Object.getPrototypeOf(sampleTree.topNode);
    let sampleBuf = sampleTree.topNode.firstChild;
    while (sampleBuf && Object.getPrototypeOf(sampleBuf) === topProto) {
      sampleBuf = sampleBuf.firstChild;
    }
    expect(sampleBuf).not.toBeNull();
    const bufProto = Object.getPrototypeOf(sampleBuf);

    let resolveCalls = 0;
    let bufCursorCalls = 0;
    let bufGetChildCalls = 0;
    const origResolve = treeProto.resolve;
    const origCursor = bufProto.cursor;
    const origGetChild = bufProto.getChild;
    treeProto.resolve = function (...args: unknown[]) {
      resolveCalls++;
      return origResolve.apply(this, args);
    };
    bufProto.cursor = function (...args: unknown[]) {
      bufCursorCalls++;
      return origCursor.apply(this, args);
    };
    bufProto.getChild = function (...args: unknown[]) {
      bufGetChildCalls++;
      return origGetChild.apply(this, args);
    };
    try {
      compiler.documents.tree(SNIPPET_URI);
    } finally {
      treeProto.resolve = origResolve;
      bufProto.cursor = origCursor;
      bufProto.getChild = origGetChild;
    }

    expect(resolveCalls).toBe(0);
    expect(bufCursorCalls).toBeLessThan(200);
    expect(bufGetChildCalls).toBeLessThan(50);
  });
});
