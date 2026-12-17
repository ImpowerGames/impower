import { InspectDefinitionMessage } from "@impower/sparkdown/src/compiler/classes/messages/InspectDefinitionMessage";
import type { InspectSynthResponse } from "@impower/sparkdown/src/compiler/utils/synthInspection";
import { vi } from "vitest";
import type { MessageConnection } from "@impower/jsonrpc/src/browser/classes/MessageConnection";
import type { Port1MessageConnection } from "@impower/jsonrpc/src/browser/classes/Port1MessageConnection";
import { installWorkspaceWorker } from "../../src/main/workers/installWorkspaceWorker";
import type { createPlayerHarness } from "./playerHarness";

type Player = Awaited<ReturnType<typeof createPlayerHarness>>;

export const installWorkspaceAdapter = (player: Player, connection: MessageConnection = player.page) => {
  vi.stubGlobal("Worker", class { postMessage() {} addEventListener() {} removeEventListener() {} });
  vi.stubGlobal("URL", class extends URL { static override createObjectURL() { return "blob:test"; } });
  const adapter = (() => {
    try {
      return installWorkspaceWorker(connection, Promise.resolve()).workspace;
    } finally {
      vi.unstubAllGlobals();
    }
  })();
  (Reflect.get(adapter, "_compilerChannelConnection") as Port1MessageConnection).close();
  Object.assign(adapter, {
    compilerReady: async () => {},
    gameLink: player.link,
    _compilerChannelConnection: player.page,
  });
  const versions = Reflect.get(adapter, "_documentVersions") as Map<string, number>;
  return { adapter, versions };
};

export const holdInspection = (player: Player, count = 1) => {
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  let arrive!: () => void;
  const reached = new Promise<void>((resolve) => { arrive = resolve; });
  const request = player.link.request.bind(player.link);
  const responses: InspectSynthResponse[] = [];
  const spy = vi.spyOn(player.link, "request").mockImplementation(async (method, params) => {
    const response = await request(method, params);
    if (method === InspectDefinitionMessage) {
      responses.push(response as InspectSynthResponse);
      if (responses.length <= count) {
        if (responses.length === count) arrive();
        await held;
      }
    }
    return response;
  });
  return { reached, release, responses, restore: () => { release(); spy.mockRestore(); } };
};
