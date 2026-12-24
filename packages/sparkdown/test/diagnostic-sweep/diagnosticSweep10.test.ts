import { describe } from "vitest";
import { sweepShardOf } from "./sweepShards";

describe("every diagnostic of a committed script has a position in it and names nothing generated", () => {
  sweepShardOf(import.meta.url);
});
