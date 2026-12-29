import { describe, expect, test } from "vitest";
import { CreateElementMessage } from "../../../spark-engine/src/game/modules/ui/classes/messages/CreateElementMessage";
import { UpdateElementMessage } from "../../../spark-engine/src/game/modules/ui/classes/messages/UpdateElementMessage";
import { createDOMHarness, flushMicrotasks } from "./domTestHarness";

const V1 = `replace layout stage {
  backdrop #clear {
    image
  }
  portrait #clear {
    image
  }
}
layout main {
  textbox {
    content #kind=dialogue #clear {
      text
    }
  }
}
`;

const PLACED = V1.replace("stage {", 'stage #position="absolute" #display="flex" {');

const V2 = `replace layout stage {
  backdrop #clear {
    image
  }
}
layout main {
  textbox {
    content #kind=dialogue #clear {
      text
    }
  }
}
`;

const BTN = `store hp = 100
function heal()
  hp = hp + 5
end
layout main {
  button "Heal" @click=heal
}
`;

describe("UIManager reconcile (live-preview DOM patching)", () => {
  test("an identical re-render reuses every node in place (no teardown)", async () => {
    const h = createDOMHarness(V1, 0, { reactive: true });
    await h.ready;
    await flushMicrotasks();
    const backdrop = h.overlay.querySelector(".main .backdrop");
    const portrait = h.overlay.querySelector(".main .portrait");
    const dialogue = h.overlay.querySelector(".main .content[data-kind=dialogue]");
    expect(backdrop && portrait && dialogue).toBeTruthy();

    await h.rerender(V1);

    expect(h.overlay.querySelector(".main .backdrop")).toBe(backdrop);
    expect(h.overlay.querySelector(".main .portrait")).toBe(portrait);
    expect(h.overlay.querySelector(".main .content[data-kind=dialogue]")).toBe(dialogue);
    expect(h.overlay.querySelectorAll(".main .backdrop").length).toBe(1);
    expect(h.overlay.querySelectorAll(".main .content[data-kind=dialogue]").length).toBe(1);
  });

  test("a structural edit reuses unchanged nodes and sweeps the removed one", async () => {
    const h = createDOMHarness(V1, 0, { reactive: true });
    await h.ready;
    await flushMicrotasks();
    const backdrop = h.overlay.querySelector(".main .backdrop");
    const dialogue = h.overlay.querySelector(".main .content[data-kind=dialogue]");
    expect(h.overlay.querySelector(".main .portrait")).toBeTruthy();

    await h.rerender(V2);

    expect(h.overlay.querySelector(".main .backdrop")).toBe(backdrop);
    expect(h.overlay.querySelector(".main .content[data-kind=dialogue]")).toBe(dialogue);
    expect(h.overlay.querySelector(".main .portrait")).toBeNull();
    expect(h.overlay.querySelectorAll(".main .backdrop").length).toBe(1);
  });

  test("an added element appears while its siblings are reused", async () => {
    const h = createDOMHarness(V2, 0, { reactive: true });
    await h.ready;
    await flushMicrotasks();
    const backdrop = h.overlay.querySelector(".main .backdrop");
    expect(h.overlay.querySelector(".main .portrait")).toBeNull();

    await h.rerender(V1);

    expect(h.overlay.querySelector(".main .backdrop")).toBe(backdrop);
    expect(h.overlay.querySelector(".main .portrait")).toBeTruthy();
    expect(h.overlay.querySelectorAll(".main .portrait").length).toBe(1);
  });

  test("a resent create writes back the content a ui/update replaced on the reused node (#1223)", async () => {
    const SRC = `store mode = false
layout main {
  badge {
    text "{mode}"
  }
}
`;
    const h = createDOMHarness(SRC, 0, { reactive: true });
    await h.ready;
    await flushMicrotasks();
    const span = () => h.overlay.querySelector(".main .badge span") as HTMLElement;
    const node = span();
    expect(node.textContent).toBe("false");
    const id = (node as any).__sdId as string;

    await h.ui.onReceiveRequest({
      jsonrpc: "2.0",
      id: "u1",
      method: "ui/update",
      params: { element: id, content: { text: "changed-by-update" } },
    } as any);
    expect(node.textContent).toBe("changed-by-update");

    await h.rerender(SRC);

    expect(span()).toBe(node);
    expect(node.textContent).toBe("false");
  });

  test("a resent create takes back the style a ui/update gave the reused node (I-3673)", async () => {
    const h = createDOMHarness(PLACED, 0, { reactive: true });
    await h.ready;
    await flushMicrotasks();
    const stage = h.overlay.querySelector(".stage") as HTMLElement;
    const backdrop = h.overlay.querySelector(".main .backdrop") as HTMLElement;
    const created = stage.style.cssText;
    expect(created).toContain("position: absolute");
    const update = (el: HTMLElement, style: Record<string, string | null>) =>
      h.ui.onReceiveRequest({
        jsonrpc: "2.0",
        id: "u1",
        method: "ui/update",
        params: { element: (el as any).__sdId, style },
      } as any);
    await update(stage, { position: "relative", display: null, opacity: "0.5" });
    await update(backdrop, { display: "none", background_color: "red" });
    backdrop.style.setProperty("z-index", "3");
    expect(stage.style.position).toBe("relative");
    expect(backdrop.style.display).toBe("none");

    await h.rerender(PLACED);

    expect(h.overlay.querySelector(".stage")).toBe(stage);
    expect(h.overlay.querySelector(".main .backdrop")).toBe(backdrop);
    expect(stage.style.position).toBe("absolute");
    expect(stage.style.display).toBe("flex");
    expect(stage.style.opacity).toBe("");
    expect(backdrop.style.backgroundColor).toBe("");
    expect(backdrop.style.zIndex).toBe("3");
  });

  test("the page a batch is measured on takes back an updated style as the real page does (I-3673)", async () => {
    const h = createDOMHarness(PLACED, 0, { reactive: true });
    await h.ready;
    await flushMicrotasks();
    const stage = h.overlay.querySelector(".stage") as HTMLElement;
    const element = (stage as any).__sdId as string;
    const [, type, name, , style] = JSON.parse((stage as any).__sdCreate);
    await h.ui.onReceiveRequest({
      jsonrpc: "2.0",
      id: "u1",
      method: "ui/update",
      params: { element, style: { display: "none", opacity: "0.5" } },
    } as any);
    const page = (h.ui as any).batchPage(true);
    expect(page.cloneRoot().querySelector(".stage").style.display).toBe("none");

    page.apply(
      CreateElementMessage.type.request({
        parent: (stage.parentElement as any).__sdId,
        element,
        type,
        name,
        style,
        breakpoints: {},
      }),
    );

    expect(page.byId(element).style.display).toBe("flex");
    expect(page.byId(element).style.opacity).toBe("");
    expect(stage.style.display).toBe("none");
  });

  test.each([
    { name: "an updated style shows", created: undefined, updated: { display: "none" }, touched: true },
    { name: "an update took off a created style", created: { displayed: "flex" }, updated: { display: null }, touched: true },
    { name: "an update wrote what the create wrote", created: { display: "flex" }, updated: { display: "flex" }, touched: false },
    { name: "an update took off a style the create does not have", created: undefined, updated: { display: null }, touched: false },
  ])("a resent create counts as a change to the page only where it changes the style: $name (I-3673)", async ({ created, updated, touched }) => {
    const h = createDOMHarness(V1, 0, { reactive: true });
    await h.ready;
    await flushMicrotasks();
    const ui = h.ui as any;
    const parent = h.overlay.querySelector(".main") as any;
    const create = CreateElementMessage.type.request({
      parent: parent.__sdId,
      element: "own",
      type: "div",
      name: "own",
      ...(created ? { style: created } : {}),
      breakpoints: {},
    } as any);
    await ui.onReceiveRequest(create);
    await ui.onReceiveRequest(UpdateElementMessage.type.request({ element: "own", style: updated, breakpoints: {} } as any));
    const node = ui.getElement("own") as HTMLElement;
    const before = node.style.cssText;
    ui._placeCursor.set(parent, node.previousElementSibling);

    expect(ui.touchesOf(create)).toEqual(touched ? [[parent, false, node]] : []);
    expect(node.style.cssText).toBe(before);

    await ui.onReceiveRequest(create);
    expect(node.style.cssText !== before).toBe(touched);
  });

  test("repeated re-renders don't leak DOM (element count stays stable)", async () => {
    const h = createDOMHarness(V1, 0, { reactive: true });
    await h.ready;
    await flushMicrotasks();
    const count = () =>
      Array.from(h.overlay.querySelectorAll("*")).filter((el) => (el as any).__sdId).length;
    await h.rerender(V1);
    const steady = count();
    expect(steady).toBeGreaterThan(0);
    for (let i = 0; i < 3; i += 1) {
      await h.rerender(V1);
    }
    expect(count()).toBe(steady);
  });

  test("a reused observed element isn't double-bound after re-observe", async () => {
    const h = createDOMHarness(BTN, 0, { reactive: true });
    await h.ready;
    await flushMicrotasks();
    const button = h.overlay.querySelector(".main .button") as HTMLElement | null;
    expect(button).toBeTruthy();

    await h.rerender(BTN);
    expect(h.overlay.querySelector(".main .button")).toBe(button);

    let emits = 0;
    (h.ui as any).app.emit = () => {
      emits += 1;
    };
    button!.click();
    expect(emits).toBe(1);
  });
});
