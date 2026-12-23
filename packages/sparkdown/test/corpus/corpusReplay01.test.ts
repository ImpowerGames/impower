import { describe } from "vitest";
import { replayShardOf } from "./replayShards";

describe("the VM corpus replays through pack, load and the surface", () => {
  replayShardOf(import.meta.url);
});
