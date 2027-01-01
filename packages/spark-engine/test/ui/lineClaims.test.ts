import type { IfNode } from "@impower/sparkdown/src/compiler/types";
import { describe, expect, test } from "vitest";
import { LineClaims } from "../../src/game/modules/ui/navigation/LineClaims";
import type { MountedLayout } from "../../src/game/modules/ui/navigation/MountedLayouts";
import type { ScopeEnv } from "../../src/game/modules/ui/utils/templatedScopes";
import { layoutRecords } from "./harness/layoutRecords";
import { open } from "./harness/showings";

const RADIO = `store on_air = true
layout poll {
  if on_air then
    content #kind=dialogue #variant=receive { text }
  else
    content #kind=dialogue #variant=send { text }
  end
  if on_air then
    content #kind=action #variant=loud { text }
  else
    content #kind=action #variant=loud { text }
  end
}
replace layout main {
  content #kind=dialogue { text }
}
`;

function claimsOf(source = RADIO) {
  const records = layoutRecords(source);
  const asked: string[] = [];
  const envs = new Set<string>();
  const replayed = new Map<unknown, number>();
  const claims = new LineClaims(
    {
      replayed: { has: (_showing, node) => replayed.has(node), branchOf: (_showing, node) => replayed.get(node) },
      showings: records.showings,
      layouts: records.layouts,
      scopes: {
        branchOf: (showing, _node, mounted) => {
          asked.push(showing);
          return mounted();
        },
        labelOf: (_showing, template, key, envOf) => {
          const prop = template.props[key];
          if (prop && prop.kind !== "literal") {
            envs.add(JSON.stringify(envOf()));
            return "mia";
          }
          return prop && String(prop.value);
        },
      },
    },
    { sparkle: records.sparkle, envOf: (showing) => ({ showing }) as unknown as ScopeEnv },
  );
  const standsOn = (showing: MountedLayout, active: number) => {
    const node = records.sparkle()!.layouts!["poll"]!.children.find((child) => child.kind === "if") as IfNode;
    showing.scope.regions = [{ kind: "cond", node, active, scope: { regions: [], streams: [], casts: [] } }] as never;
  };
  return { ...records, claims, asked, envs, standsOn, replayed };
}

describe("LineClaims", () => {
  test("a mounted layout holds the lines of the branch it shows", () => {
    const { claims, mount, standsOn } = claimsOf();
    const radio = mount("poll");
    standsOn(radio, 0);
    expect(claims.holds("poll", "dialogue", { variant: "receive" })).toBe(true);
    expect(claims.holds("poll", "dialogue", { variant: "send" })).toBe(false);
    standsOn(radio, 1);
    expect(claims.holds("poll", "dialogue", { variant: "receive" })).toBe(false);
    expect(claims.holds("poll", "dialogue", { variant: "send" })).toBe(true);
  });

  test("a layout followed through a replay holds the lines of the branch it showed there, mounted or not", () => {
    const { claims, mount, standsOn, replayed, sparkle } = claimsOf();
    const node = sparkle()!.layouts!["poll"]!.children.find((child) => child.kind === "if");
    replayed.set(node, -1);
    expect(claims.holds("poll", "dialogue", { variant: "send" })).toBe(true);
    standsOn(mount("poll"), 0);
    expect(claims.holds("poll", "dialogue", { variant: "send" })).toBe(true);
    replayed.clear();
    expect(claims.holds("poll", "dialogue", { variant: "send" })).toBe(false);
  });

  test("a closed layout claims the lines that each of its branches shows, and nobody asks which one it shows", () => {
    const { claims, asked } = claimsOf();
    expect(claims.claims("poll", "action", { variant: "loud" })).toBe(true);
    expect(claims.claims("poll", "action", {})).toBe(false);
    expect(claims.claims("poll", "dialogue", { variant: "receive" })).toBe(false);
    expect(claims.claims("poll", "dialogue", { variant: "send" })).toBe(false);
    expect(asked).toEqual([]);
  });

  test("a layout that is open or mounted claims only the lines of the branch it shows", () => {
    const { claims, showings, mount, standsOn, asked } = claimsOf();
    showings.record([open("poll")]);
    claims.claims("poll", "dialogue", { variant: "send" });
    expect(new Set(asked)).toEqual(new Set(["poll"]));
    standsOn(mount("poll"), 0);
    expect(claims.claims("poll", "dialogue", { variant: "send" })).toBe(false);
    expect(claims.claims("poll", "dialogue", { variant: "receive" })).toBe(true);
  });

  test("reads a template's live label in the scope of its showing, or in an empty one while the layout is closed", () => {
    const { claims, mount, envs } = claimsOf(`store who = "mia"
layout phone {
  stream.chat_look {
    template.line #kind=dialogue #variant=receive #speaker={who} { text }
  }
}
replace layout main {
  content #kind=dialogue { text }
}
`);
    const line = { variant: "receive", speaker: "mia" };
    expect(claims.claims("phone", "dialogue", line)).toBe(true);
    expect([...envs]).toEqual(["{}"]);
    envs.clear();
    mount("phone");
    expect(claims.claims("phone", "dialogue", line)).toBe(true);
    expect(claims.holds("phone", "dialogue", line)).toBe(true);
    expect([...envs]).toEqual(['{"showing":"phone"}']);
  });
});
