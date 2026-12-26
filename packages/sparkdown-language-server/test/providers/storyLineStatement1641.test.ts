import { describe, expect, test } from "vitest";
import { complete } from "./completionHarness";

const PRELUDE = `store total = 0
function bump()
  total += 1
end
`;

const MARKED = complete(`${PRELUDE}scene start\n  local start_count = 1\n  & b@1\nend\n`);

describe("a statement after a `;` on a story line completes as a marked statement does (I-1641)", () => {
  test.each([
    ["after an assignment", "total = 1; b@1"],
    ["after a declaration", "local a = 1; b@1"],
    ["after another call", "total = 1; bump(); b@1"],
    ["between two statements", "total = 1; b@1; total = 2"],
  ])("%s", (_name, line) => {
    const { labels } = complete(`${PRELUDE}scene start\n  local start_count = 1\n  ${line}\nend\n`);
    expect(labels).toContain("bump");
    expect(labels).toContain("start_count");
    expect(MARKED.labels.filter((label) => !labels.includes(label))).toEqual([]);
  });
});
