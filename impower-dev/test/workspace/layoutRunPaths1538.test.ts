import { zipSync } from "fflate";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  copyingRenames,
  listMemory,
  memoryLocks,
  MemoryDirectory,
  MemoryFile,
  memoryRoot,
  writeMemoryFile,
} from "../../../packages/opfs-workspace/test/memoryOpfs";

vi.setConfig({ testTimeout: 200_000 });

const PROJECT = "local";
const enc = new TextEncoder();
const JOURNAL = ".layoutMigration";

const settings = {
  scriptFiles: "*.{sd,luau}",
  imageFiles: "*.{png,svg}",
  audioFiles: "*.{mp3}",
  videoFiles: "*.{mp4}",
  fontFiles: "*.{ttf}",
};

let workers: { deliver(message: unknown): void }[] = [];

const underway = new Set<Promise<void>>();

const deliver = (task: () => unknown) => {
  const delivery = new Promise<void>((resolve, reject) => {
    setTimeout(() => Promise.resolve().then(task).then(() => resolve(), reject), 0);
  }).finally(() => underway.delete(delivery));
  underway.add(delivery);
};

const storageIdle = async () => {
  while (underway.size > 0) await Promise.all(underway);
};

afterEach(async () => {
  await storageIdle();
  workers = [];
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete (navigator as { storage?: unknown }).storage;
  delete (navigator as { locks?: unknown }).locks;
});

type Sent = { method?: string; params?: any };

async function open(root: MemoryDirectory, dies: (sent: Sent) => boolean = () => false) {
  await storageIdle();
  workers = [];
  vi.resetModules();
  Object.defineProperty(navigator, "storage", { configurable: true, value: { getDirectory: async () => root } });
  Object.defineProperty(navigator, "locks", { configurable: true, value: memoryLocks() });
  const sent: Sent[] = [];
  let closed!: () => void;
  const tabClosed = new Promise<"closed">((resolve) => (closed = () => resolve("closed")));
  let dead = false;
  class LoopbackWorker {
    listeners: ((event: { data: unknown }) => void)[] = [];
    onerror = null;
    constructor() {
      workers.push(this);
    }
    addEventListener(_type: string, listener: (event: { data: unknown }) => void) {
      this.listeners.push(listener);
    }
    postMessage(message: unknown) {
      const data = structuredClone(message) as Sent;
      if (dead || dies(data)) {
        dead = true;
        closed();
        return;
      }
      sent.push(data);
      deliver(() => (globalThis as any).onmessage({ data }));
    }
    deliver(message: unknown) {
      const data = structuredClone(message);
      deliver(() => this.listeners.forEach((listener) => listener({ data })));
    }
  }
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {} });
  vi.stubGlobal(
    "URL",
    Object.assign(class extends URL {}, { createObjectURL: () => "blob:test", revokeObjectURL: () => {} }),
  );
  vi.stubGlobal("Worker", LoopbackWorker);
  vi.stubGlobal("BroadcastChannel", class { onmessage = null; postMessage() {} close() {} });
  vi.stubGlobal("postMessage", (message: unknown) => workers.forEach((worker) => worker.deliver(message)));
  vi.spyOn(console, "log").mockImplementation(() => {});
  await import("../../../packages/opfs-workspace/src/opfs-workspace");
  await (globalThis as any).onmessage({
    data: { jsonrpc: "2.0", method: "workspace/didChangeConfiguration", params: { settings } },
  });
  const { default: WorkspaceFileSystem } = await import(
    "../../src/modules/spark-editor/workspace/WorkspaceFileSystem"
  );
  const ls = { connection: { onRequest() {}, sendNotification() {} }, start: async () => {} };
  const fs = new WorkspaceFileSystem(ls as never, { settings, onDidChange: () => () => {} } as never);
  const outcome = await Promise.race([fs.getFiles(PROJECT).then(() => "opened" as const), tabClosed]);
  return { fs, sent, outcome };
}

const seed = (files: Record<string, string>) => {
  const root = memoryRoot();
  for (const [path, text] of Object.entries(files)) {
    writeMemoryFile(root, `${PROJECT}/${path}`, enc.encode(text));
  }
  return root;
};

const bytesOf = (root: MemoryDirectory, path: string) => {
  const entry = `${PROJECT}/${path}`
    .split("/")
    .reduce<any>((at, name) => (at as MemoryDirectory | undefined)?.entries.get(name), root);
  return (entry as MemoryFile | undefined)?.bytes;
};

const textOf = (root: MemoryDirectory, path: string) =>
  new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytesOf(root, path));

const stored = (root: MemoryDirectory) =>
  listMemory(root, PROJECT).filter((path) => !path.startsWith(".trash") && !path.endsWith("/"));

const lines = (...text: string[]) => [...text, ""].join("\n");

const HELPER = 'print("hi")\n';

const TICKET = {
  "main.sd": lines('run "my helper"', 'run "a/helper"', 'run "b dir/helper"', "run helper"),
  "my helper.luau": HELPER,
  "a/helper.luau": HELPER,
  "b dir/helper.luau": HELPER,
  "helper.luau": HELPER,
};

const TICKET_REPAIRED = lines(
  'run "scripts/my helper"',
  'run "scripts/a/helper"',
  'run "scripts/b dir/helper"',
  "run helper",
);

const TICKET_FILES = [
  ".folders",
  ".layout",
  "main.sd",
  "scripts/a/helper.luau",
  "scripts/b dir/helper.luau",
  "scripts/helper.luau",
  "scripts/my helper.luau",
];

const migrated = async (files: Record<string, string>) => {
  const root = seed(files);
  expect((await open(root)).outcome).toBe("opened");
  return root;
};

describe("the layout migration keeps quoted run paths working", () => {
  it("repairs main's quoted paths to the Luau files it moves under scripts/", async () => {
    const root = await migrated(TICKET);
    expect(stored(root)).toEqual(TICKET_FILES);
    expect(textOf(root, "main.sd")).toBe(TICKET_REPAIRED);
  });

  it("hands the editor the repaired text on the same open", async () => {
    const { fs } = await open(seed(TICKET));
    expect((await fs.getFiles(PROJECT))[fs.getFileUri(PROJECT, "main.sd")]!.text).toBe(TICKET_REPAIRED);
  });

  it("changes nothing on a second open", async () => {
    const root = await migrated(TICKET);
    const { sent } = await open(root);
    expect(textOf(root, "main.sd")).toBe(TICKET_REPAIRED);
    expect(stored(root)).toEqual(TICKET_FILES);
    expect(sent.map((message) => message.method)).not.toContain("workspace/willWriteFiles");
    expect(sent.map((message) => message.method)).not.toContain("workspace/willCreateFiles");
    expect(sent.map((message) => message.method)).not.toContain("workspace/willRenameFiles");
  });

  it("leaves a project that already has the layout marker alone", async () => {
    const root = await migrated({ ...TICKET, ".layout": "1", ".folders": "1" });
    expect(textOf(root, "main.sd")).toBe(TICKET["main.sd"]);
    expect(stored(root)).toContain("a/helper.luau");
  });

  it("leaves a script that moves together with its Luau file as it was", async () => {
    const script = lines("scene part", '  run "helper"', '  run "./helper"', '  run "../util"', "end");
    const root = await migrated({
      "main.sd": "",
      "chapters/part.sd": script,
      "chapters/helper.luau": HELPER,
      "util.luau": HELPER,
    });
    expect(textOf(root, "scripts/chapters/part.sd")).toBe(script);
  });

  it("repairs a script other than main whose Luau file moves differently", async () => {
    const root = await migrated({
      "main.sd": "",
      "assets/part.sd": lines("scene part", '  run "../tools/h"', "end"),
      "tools/h.luau": HELPER,
    });
    expect(textOf(root, "scripts/part.sd")).toBe(lines("scene part", '  run "tools/h"', "end"));
  });

  it("repairs a path inside a scene's nested block", async () => {
    const root = await migrated({
      "main.sd": lines("scene start", "  if true then", '    run "a/h"', "  end", "end"),
      "a/h.luau": HELPER,
    });
    expect(textOf(root, "main.sd")).toBe(
      lines("scene start", "  if true then", '    run "scripts/a/h"', "  end", "end"),
    );
  });

  it("keeps how the author wrote the path", async () => {
    const root = await migrated({
      "main.sd": lines('run "./a/h"', "run 'a/h'", 'run "a/h.luau"', "run './a/h.luau'"),
      "a/h.luau": HELPER,
    });
    expect(textOf(root, "main.sd")).toBe(
      lines('run "./scripts/a/h"', "run 'scripts/a/h'", 'run "scripts/a/h.luau"', "run './scripts/a/h.luau'"),
    );
  });

  it("changes only run statements, not a path that names nothing or the same words elsewhere", async () => {
    const kept = [
      'run "nowhere"',
      'run "A/h"',
      '-- run "a/h"',
      "function f()",
      "  --[[",
      '  run "a/h"',
      "  ]]",
      "end",
      "scene start",
      '  She said run "a/h" twice.',
      '  local line = "run \'a/h\'"',
      "end",
    ];
    const root = await migrated({ "main.sd": lines(...kept, 'run "a/h"'), "a/h.luau": HELPER });
    expect(textOf(root, "main.sd")).toBe(lines(...kept, 'run "scripts/a/h"'));
  });

  it("keeps a byte order mark, CRLF and mixed line endings, and trailing spaces", async () => {
    const bom = String.fromCharCode(0xfeff);
    const text = (path: string) => `${bom}-- caf\u00e9\r\nrun "${path}"  \r\n\nrun "${path}"\r\n-- end`;
    const root = await migrated({ "main.sd": text("a/h"), "a/h.luau": HELPER });
    expect(textOf(root, "main.sd")).toBe(text("scripts/a/h"));
  });

  it("repairs an imported project that carries no layout marker, on the reload", async () => {
    const root = seed({ "main.sd": "old", ".layout": "1", ".folders": "1" });
    const { fs } = await open(root);
    const zip = zipSync(
      {
        ...Object.fromEntries(Object.entries(TICKET).map(([path, text]) => [path, enc.encode(text)])),
        [JOURNAL]: enc.encode("{}"),
      },
      { level: 0 },
    );
    await fs.writeProjectZip(PROJECT, zip.buffer as ArrayBuffer);
    expect(stored(root)).not.toContain(JOURNAL);
    await open(root);
    expect(stored(root)).toEqual(TICKET_FILES);
    expect(textOf(root, "main.sd")).toBe(TICKET_REPAIRED);
  });
});

describe("an interrupted layout migration finishes on the next open", () => {
  const changesStorage = ({ method, params }: Sent) =>
    /^workspace.will(Write|Create|Delete|Rename)Files$/.test(method ?? "") ||
    (method === "workspace/directories" && params.action === "delete");

  const STEPS = [
    "the journal",
    "the moves",
    "the note that the moves are done",
    "the emptied folders",
    "the repaired script",
    "the layout marker",
    "the folders marker",
    "the journal's removal",
    "the note's removal",
  ];

  it("changes storage in the steps the next test stops at", async () => {
    const { sent } = await open(seed(TICKET));
    expect(sent.filter(changesStorage)).toHaveLength(STEPS.length);
  });

  it.each(STEPS.map((step, stop) => ({ step, stop })))(
    "repairs the paths when the tab closed before $step",
    async ({ stop }) => {
      const root = seed(TICKET);
      let seen = 0;
      const first = await open(root, (message) => changesStorage(message) && seen++ === stop);
      expect(first.outcome).toBe("closed");
      await open(root);
      expect(stored(root)).toEqual(TICKET_FILES);
      expect(textOf(root, "main.sd")).toBe(TICKET_REPAIRED);
    },
  );

  const FOLDER_AT_THE_MARKER = {
    "main.sd": lines('run "a/h"'),
    "a/h.luau": HELPER,
    ".layout/readme.txt": "mine",
  };

  const TWO_BATCHES = {
    "main.sd": lines('run "a/h"', 'run "b/h"'),
    "a/h.luau": HELPER,
    "b/h.luau": HELPER,
    "scripts/a": "a file in the way of the first move",
  };

  const WIDER = [
    {
      name: "a project with a folder at the marker's path",
      files: FOLDER_AT_THE_MARKER,
      steps: 8,
      main: lines('run "scripts/a/h"'),
      after: [".folders", ".layout/readme.txt", "main.sd", "scripts/a/h.luau"],
    },
    {
      name: "a migration in two batches",
      files: TWO_BATCHES,
      steps: 11,
      main: lines('run "scripts/a/h"', 'run "scripts/b/h"'),
      after: [".folders", ".layout", "assets/a", "main.sd", "scripts/a/h.luau", "scripts/b/h.luau"],
    },
  ];

  it.each(WIDER)("changes storage in $steps steps for $name", async ({ files, steps, main, after }) => {
    const root = seed(files);
    const { sent } = await open(root);
    expect(sent.filter(changesStorage)).toHaveLength(steps);
    expect(stored(root)).toEqual(after);
    expect(textOf(root, "main.sd")).toBe(main);
  });

  it.each(WIDER.flatMap((project) => Array.from({ length: project.steps }, (_, stop) => ({ ...project, stop }))))(
    "repairs $name when the tab closed before change $stop",
    async ({ files, stop, main, after }) => {
      const root = seed(files);
      let seen = 0;
      const first = await open(root, (message) => changesStorage(message) && seen++ === stop);
      expect(first.outcome).toBe("closed");
      await open(root);
      expect(stored(root)).toEqual(after);
      expect(textOf(root, "main.sd")).toBe(main);
    },
  );

  it.each([JOURNAL, `${JOURNAL}.0`])("opens and migrates a project that has a folder named %s", async (folder) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const root = await migrated({ ...TICKET, [`${folder}/notes.txt`]: "mine" });
    expect(stored(root)).toEqual([`assets/${folder}/notes.txt`, ...TICKET_FILES].sort());
    expect(textOf(root, "main.sd")).toBe(TICKET["main.sd"]);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining(`${folder} is a folder`));
  });

  it("keeps a file whose name only begins like the journal's", async () => {
    const root = await migrated({ ...TICKET, [`${JOURNAL}.txt`]: "mine" });
    expect(textOf(root, `${JOURNAL}.txt`)).toBe("mine");
    expect(textOf(root, "main.sd")).toBe(TICKET_REPAIRED);
  });

  const interruptedAtTheMoves = async () => {
    const root = seed(TICKET);
    await open(root, (message) => message.method === "workspace/willRenameFiles");
    expect(stored(root)).toContain(JOURNAL);
    return root;
  };

  it("finishes when only some files of the batch had moved", async () => {
    const root = await interruptedAtTheMoves();
    const local = root.entries.get(PROJECT) as MemoryDirectory;
    writeMemoryFile(root, `${PROJECT}/scripts/a/helper.luau`, enc.encode(HELPER));
    (local.entries.get("a") as MemoryDirectory).entries.delete("helper.luau");
    await open(root);
    expect(stored(root)).toEqual(TICKET_FILES);
    expect(textOf(root, "main.sd")).toBe(TICKET_REPAIRED);
  });

  it("replaces a half-written copy, in an engine that moves by copying", async () => {
    const root = await interruptedAtTheMoves();
    writeMemoryFile(root, `${PROJECT}/scripts/a/helper.luau`, enc.encode("pri"));
    copyingRenames(root);
    await open(root);
    expect(stored(root)).toEqual(TICKET_FILES);
    expect(textOf(root, "scripts/a/helper.luau")).toBe(HELPER);
    expect(textOf(root, "main.sd")).toBe(TICKET_REPAIRED);
  });

  it.each(["", 'run "scr'])("finishes a script whose repair was cut short at %j", async (cut) => {
    const root = await interruptedAtTheMoves();
    writeMemoryFile(root, `${PROJECT}/main.sd`, enc.encode(cut));
    await open(root);
    expect(textOf(root, "main.sd")).toBe(TICKET_REPAIRED);
  });

  it("plans again when the journal itself was cut short, since no file had moved", async () => {
    const root = seed({ ...TICKET, [JOURNAL]: '{"batches":[[{"from":"a/hel' });
    await open(root);
    expect(stored(root)).toEqual(TICKET_FILES);
    expect(textOf(root, "main.sd")).toBe(TICKET_REPAIRED);
  });
});
