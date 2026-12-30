import { expect, test } from "vitest";
import { Element } from "../../src/game/modules/ui/classes/helpers/Element";
import { GroupTurn } from "../../src/game/modules/ui/compose/GroupTurn";
import { SwapGroups, type SwapComposer, type SwapGroupsPort } from "../../src/game/modules/ui/compose/SwapGroups";

test("an old element goes after the batch of the group around it when the page was not sent the new one yet (#3805)", () => {
  const log: string[] = [];
  const group = new GroupTurn();
  const composer = {
    group,
    holds: { entered: () => [] },
    enterGroup: (work: () => unknown, _time: number, _number?: number, entered: () => void = () => {}) => {
      const enter = () => {
        work();
        entered();
      };
      if (group.open) {
        enter();
        return;
      }
      group.run(enter);
      log.push("sent");
      group.runFollowers();
    },
  } as unknown as SwapComposer;
  const port = { attached: () => true, shownNow: () => 0, transitionsLayout: () => false, update: () => {} } as unknown as SwapGroupsPort;
  const swaps = new SwapGroups(composer, { forget: () => {}, report: () => {} }, port);
  const holder = new Element(null, "holder", "div", "holder");
  const old = new Element(holder, "badge-0", "div", "badge");
  const back = new Element(holder, "badge-1", "div", "badge");
  swaps.note(holder, { props: { swap: { kind: "literal", value: "wait" } } } as never, {} as never);
  const turn = swaps.leave(old)!;
  swaps.arrive([back]);
  swaps.hold();
  expect(swaps.afterEntry(back, () => log.push("old gone"))).toBe(true);
  composer.enterGroup(() => {
    turn.ended(() => log.push("ended"));
    return [];
  }, 0);
  expect(log).toEqual(["ended", "sent", "old gone"]);
  expect(swaps.waits(back)).toBe(false);
});
