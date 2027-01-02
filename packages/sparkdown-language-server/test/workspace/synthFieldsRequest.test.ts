import { describe, expect, test, vi } from "vitest";
vi.mock("@impower/sparkdown/src/worker/sparkdown.worker", () => ({ default: "" }));
import { getSynthFields } from "../../src/utils/providers/getSynthFields";
import { quietly, silentConnection, TestWorkspace } from "./languageServerWorker";

vi.setConfig({ testTimeout: 600_000 });

const MAIN = "file:///project/main.sd";
const PALETTE = "file:///project/palette.sd";

const SCENE = "scene start\n  A coin drops.\nend\n\n";
const BASE = "define synth.base {\n  envelope = { attack = 0.020, release = 0.080 }\n}\n\n";
const DING = "define synth.ding as base {\n  envelope = { release = 0.050 }\n}\n";

async function setup(texts: Record<string, string>) {
  vi.stubGlobal("self", globalThis);
  const ws = new TestWorkspace(silentConnection);
  vi.spyOn(ws, "sendNotification").mockImplementation(() => undefined as never);
  const files = Object.entries(texts).map(([uri, text]) => ({
    uri,
    text,
    type: "script",
    name: uri.split("/").at(-1)!.slice(0, -3),
    ext: "sd",
    languageId: "sparkdown",
    version: 1,
  }));
  Object.assign(ws as any, { _scriptFilePattern: /\.sd$/, _projectLoaded: true });
  for (const file of files) {
    (ws as any)._watchedFiles.set(file.uri, file);
    (ws as any)._documentVersions.set(file.uri, 1);
  }
  ws.loadDocuments({ files });
  await quietly(() =>
    ws.loadCompiler({
      files,
      workspace: "file:///project",
      useBuiltinsPrelude: true,
      definitions: { schemas: { synth: { $schema: { envelope: { attack: [0.001, 0, 1], release: [0.001, 0, 1] } } } } },
    } as never),
  );
  return ws;
}

const paths = (result: Awaited<ReturnType<typeof getSynthFields>>) =>
  result?.fields.map(({ name, path, text }) => `${name} ${path} ${text}`);

describe("listing a script's synth numbers", () => {
  test("lists a child of a user-defined synth before any compile has run", async () => {
    const ws = await setup({ [MAIN]: SCENE + BASE + DING });
    expect(ws.program(MAIN)).toBeUndefined();
    const result = await quietly(() => getSynthFields(ws, MAIN));
    expect(result?.version).toBe(ws.document(MAIN)?.version);
    expect(paths(result)).toEqual([
      "base envelope.attack 0.020",
      "base envelope.release 0.080",
      "ding envelope.release 0.050",
    ]);
  });

  test("lists a child in a script outside the main program", async () => {
    const scratch = "file:///project/.scratch/palette.sd";
    const ws = await setup({ [MAIN]: SCENE, [scratch]: BASE + DING });
    const result = await quietly(() => getSynthFields(ws, scratch));
    expect(paths(result)).toEqual([
      "base envelope.attack 0.020",
      "base envelope.release 0.080",
      "ding envelope.release 0.050",
    ]);
  });

  test("lists a child in a script that is not the compile entry", async () => {
    const ws = await setup({ [MAIN]: SCENE, [PALETTE]: BASE + DING });
    const result = await quietly(() => getSynthFields(ws, PALETTE));
    expect(paths(result)).toContain("ding envelope.release 0.050");
  });
});
