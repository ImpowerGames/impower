import { RangeSet } from "@codemirror/state";
import { Tree } from "@lezer/common";
import { readFileSync } from "fs";
import { resolve } from "path";
import { type Position, type Range, type TextEdit } from "vscode-languageserver";
import { afterEach, describe, expect, test, vi } from "vitest";
import { getFormatting } from "../../src/utils/providers/getDocumentFormattingEdits";
import { editsOf, readSource } from "./formatSource";

type Script = ReturnType<typeof readSource>;

const TIMEOUT_MS = 120_000;

const FIXTURE = resolve(__dirname, "../../../sparkdown-document-views/test/fixtures/large-screenplay.sd");

const fixtureLines = readFileSync(FIXTURE, "utf8").replace(/\r\n|\r/g, "\n").split("\n");

const sceneHeaders = fixtureLines.flatMap((line, i) => (/^scene\b/.test(line) ? [i] : []));

const loosenedLines = (): string[] => {
  const lines = [...fixtureLines];
  for (const header of sceneHeaders) {
    const first = lines.findIndex((line, i) => i > header && line.trim() !== "");
    lines[header] = lines[header]!.replace("scene ", "scene   ");
    lines[first] = `   ${lines[first]}  `;
  }
  return lines;
};

const scriptsByName = new Map<string, Script>();

const scriptNamed = (name: string, lines: () => string[]): Script => {
  const script = scriptsByName.get(name) ?? readSource(lines().join("\n"));
  scriptsByName.set(name, script);
  return script;
};

const loosened = (): Script => scriptNamed("loosened", loosenedLines);

const cutTo = (length: number): Script => scriptNamed(`${length}`, () => fixtureLines.slice(0, length));

const lastLineOfScene = (index: number): number => (sceneHeaders[index + 1] ?? fixtureLines.length) - 1;

const lineEnd = ({ document }: Script, line: number): Position => ({
  line,
  character: document.getLineText(line).replace(/\n$/, "").length,
});

const wholeLines = (script: Script, from: number, to = from): Range => ({
  start: { line: from, character: 0 },
  end: lineEnd(script, to),
});

const written = ({ range: { start, end }, newText }: TextEdit): string => {
  const to = end.line === start.line ? end.character : `${end.line + 1}:${end.character}`;
  return `${start.line + 1}:${start.character}-${to}${newText && ` ${JSON.stringify(newText)}`}`;
};

const SELECTED_SCENE_EDITS: Readonly<Record<number, string>> = {
  27: '27:5-8 " ", 28:0-5 "  ", 28:14-16',
  31: '31:5-8 " ", 33:0-5 "  "',
  282: '282:5-8 " ", 284:0-5 "  ", 304:10-16, 378:19-22, 381:65-68, 398:16-19, 408:22-25, 424:10-13, 435:28-30, 498:29-31, 573:26-29, 586:26-29, 587:20-23, 654:19-22, 741:33-35, 835:13-16',
  1096: '1096:5-8 " ", 1098:0-5 "  ", 1155:20-23, 1156:27-30, 1176:23-25, 1267:32-34, 1369:18-20, 1446:17-20, 1447:11-14, 1465:24-27, 1477:102-104, 1478:106-108, 1573:12-15, 1623:23-26, 1772:33-35, 1792:33-36, 1801:50-52, 1914:29-31, 1915:42-44, 1966:20-23, 2146:41-44, 2149:24-27, 2175:23-26, 2192:32-34, 2293:16-18, 2338:25-28, 2379:21-24, 2488:33-35, 2496:35-37, 2538:36-38, 2564:10-13, 2605:43-45, 2617:16-19, 2780:31-34, 2908:14-16, 2934:17-20, 2957:13-15, 3054:32-35',
  3113: '3113:5-8 " ", 3115:0-5 "  ", 3202:15-17, 3291:19-22, 3454:19-21, 3491:30-32, 3550:20-23, 3835:27-29, 3900:33-35, 3910:33-35, 3982:23-26, 3997:11-14, 4019:39-41, 4032:17-20, 4038:63-64, 4089:19-22, 4148:10-13',
  4159: '4159:5-8 " ", 4161:0-5 "  ", 4208:26-29, 4285:33-35, 4286:49-52, 4290:14-16, 4381:30-33, 4390:29-32, 4405:30-32, 4406:25-27, 4410:15-17, 4414:27-29, 4419:15-16, 4420:28-30, 4425:31-33, 4477:32-34, 4496:172-175, 4497:104-107, 4520:14-16, 4532:34-36, 4558:19-21, 4561:28-31, 4572:14-16, 4599:16-18, 4602:86-89, 4603:100-103, 4757:18-21, 4773:9-11, 4789:28-31, 4803:25-27, 4823:23-26, 4839:54-57, 4848:27-30, 4937:8-10, 4945:13-16, 5010:22-25, 5129:25-28, 5189:17-19, 5202:52-53, 5247:11-13, 5300:30-32, 5348:21-24, 5522:44-47, 5681:23-26, 5812:35-37',
  5912: '5912:5-8 " ", 5913:0-5 "  ", 5913:43-45, 5953:25-28, 5954:20-23, 6011:26-29, 6274:110-113, 6287:44-47, 6338:28-31, 6349:19-22, 6356:33-36, 6510:187-190, 6637:32-34, 6656:21-24, 6677:23-26, 6785:29-32, 6834:37-40, 6845:36-38, 6863:30-32, 6867:25-27, 6931:13-15, 6949:16-18, 6950:29-32, 6957:32-34, 6961:11-14, 6962:32-34, 6976:46-49, 6984:28-31',
  7139: '7139:5-8 " ", 7140:0-5 "  ", 7140:37-39',
};

interface Work {
  marks: number;
  nodes: number;
}

function workOf(format: () => unknown): Work {
  const work: Work = { marks: 0, nodes: 0 };
  const { iter, between } = RangeSet.prototype;
  const { iterate } = Tree.prototype;
  vi.spyOn(RangeSet.prototype, "iter").mockImplementation(function (this: RangeSet<any>, from) {
    const cursor = iter.call(this, from);
    const next = cursor.next.bind(cursor);
    work.marks += 1;
    cursor.next = () => {
      work.marks += 1;
      next();
    };
    return cursor;
  });
  vi.spyOn(RangeSet.prototype, "between").mockImplementation(function (this: RangeSet<any>, from, to, read) {
    between.call(this, from, to, (...mark) => {
      work.marks += 1;
      return read(...mark);
    });
  });
  vi.spyOn(Tree.prototype, "iterate").mockImplementation(function (this: Tree, spec) {
    iterate.call(this, {
      ...spec,
      enter: (node) => {
        work.nodes += 1;
        return spec.enter(node);
      },
    });
  });
  format();
  vi.restoreAllMocks();
  return work;
}

function expectWorkToFollowTheScene(format: (script: Script, line: number) => unknown): void {
  const workAt = (length: number): Work => {
    const script = cutTo(length);
    return workOf(() => format(script, length >> 1));
  };
  const shorter = workAt(1789);
  const longer = workAt(7155);
  expect(shorter.marks).toBeGreaterThan(0);
  expect(shorter.nodes).toBeGreaterThan(0);
  expect(longer.marks / shorter.marks).toBeLessThan(2);
  expect(longer.nodes / shorter.nodes).toBeLessThan(2);
}

function nodeCount(tree: Tree): number {
  let count = 0;
  tree.cursor().iterate(() => {
    count += 1;
  });
  return count;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("a selection", () => {
  test.each(sceneHeaders.map((header, i) => [header + 1, i] as const))(
    "of the scene at line %i gets that scene's edits",
    (line, index) => {
      const script = loosened();
      const edits = editsOf(script, { range: wholeLines(script, line - 1, lastLineOfScene(index)) });
      expect(edits.map(written).join(", ")).toBe(SELECTED_SCENE_EDITS[line]);
    },
    TIMEOUT_MS,
  );

  test("of one line costs the work of its scene, not of the script", () => {
    expectWorkToFollowTheScene((script, line) => editsOf(script, { range: wholeLines(script, line) }));
  }, TIMEOUT_MS);
});

describe("a typed line", () => {
  test.each(sceneHeaders.map((header, i) => [header + 1, i] as const))(
    "in the scene at line %i gets that scene's edits and no others",
    (line, index) => {
      const script = loosened();
      const edits = editsOf(script, { typedAt: lineEnd(script, line) });
      const inScene = editsOf(script).filter(
        ({ range }) => range.start.line >= line - 1 && range.end.line <= lastLineOfScene(index),
      );
      expect(edits.length).toBeGreaterThan(0);
      expect(edits.map(written)).toEqual(inScene.map(written));
    },
    TIMEOUT_MS,
  );

  test("costs the work of its scene, not of the script", () => {
    expectWorkToFollowTheScene((script, line) => editsOf(script, { typedAt: lineEnd(script, line) }));
  }, TIMEOUT_MS);

  const TOP_LEVEL_BLOCKS = `store  trust = 5

function tally(a, b)
    return a+b
end

define character.nova {
name = "NOVA"
}

  scene intro
HERO: Hello.
  done
end

scene outro
HERO: Goodbye.
  done
end
`;

  test.each([
    ["before every block", 0, ['1:5-7 " "']],
    ["in a function", 3, ['4:0-4 "  "', '4:12-12 " "', '4:13-13 " "']],
    ["in a define", 7, ['8:0-0 "  "']],
    ["in a scene with an indented header", 11, ["11:0-2", '12:0-0 "  "']],
    ["on an indented scene header", 10, ["11:0-2", '12:0-0 "  "']],
    ["in the last scene", 16, ['17:0-0 "  "']],
  ])("%s formats that block alone", (_where, line, expected) => {
    const script = readSource(TOP_LEVEL_BLOCKS);
    expect(editsOf(script, { typedAt: lineEnd(script, line) }).map(written)).toEqual(expected);
  });
});

test("the rewrites enter each node of a whole script once", () => {
  const { document, tree, annotations } = cutTo(1789);
  const { nodes } = workOf(() =>
    getFormatting(document, tree, annotations, { tabSize: 2, insertSpaces: true }, () => []),
  );
  expect(nodes).toBe(nodeCount(tree));
}, TIMEOUT_MS);
