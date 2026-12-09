import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, expect, it, vi } from "vitest";

const uri = "file:///main.sd";
const source = "define coin as synth with\n  envelope = { attack = 0.010, release = 0.005 * 2 }\nend\nscene start\n  A coin lands.\nend\n";
const attack = source.indexOf("0.010");
const dialogue = source.indexOf("A coin");

vi.mock("@impower/codemirror-vscode-lsp-client/src", async (importOriginal) => {
  const original = await importOriginal<typeof import("@impower/codemirror-vscode-lsp-client/src")>();
  const plugin = {
    uri: "file:///main.sd",
    fromPosition: (position: { line: number; character: number }, doc: EditorState["doc"]) =>
      doc.line(position.line + 1).from + position.character,
    client: {
      request: async () => ({
        version: 0,
        fields: [
          {
            name: "coin", line: 0, path: "envelope.attack", text: "0.010", value: 0.01, min: 0, max: 1, step: 0.001,
            range: { start: { line: 1, character: 24 }, end: { line: 1, character: 29 } },
          },
          {
            name: "coin", line: 0, path: "envelope.release", text: "0.005 * 2", value: null, min: 0, max: 1, step: 0.001,
            range: { start: { line: 1, character: 41 }, end: { line: 1, character: 50 } }, calculated: true,
          },
        ],
      }),
    },
  };
  return { ...original, LSPPlugin: { get: () => plugin } };
});

const { versioning } = await import("@impower/codemirror-vscode-lsp-client/src");
const { scrubValue, synthScrubbing } = await import("../src/cm-synth-scrub/synthScrub");
type Event = Parameters<Parameters<typeof synthScrubbing>[0]>[0];

Range.prototype.getClientRects ??= function () {
  return [] as unknown as DOMRectList;
};
Range.prototype.getBoundingClientRect ??= function () {
  return new DOMRect();
};

const views: EditorView[] = [];
afterEach(() => {
  for (const view of views.splice(0)) view.destroy();
});

async function open(caret: number) {
  const events: Event[] = [];
  const view = new EditorView({
    state: EditorState.create({
      doc: source,
      selection: { anchor: caret },
      extensions: [versioning(0), synthScrubbing((event) => events.push(event))],
    }),
    parent: document.body,
  });
  views.push(view);
  await vi.waitFor(() => expect(view.dom.querySelectorAll(".cm-synth-value")).toHaveLength(1));
  vi.spyOn(view, "posAtCoords").mockReturnValue(attack + 2);
  return { view, events };
}

const press = (view: EditorView) =>
  view.contentDOM.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, clientX: 100, clientY: 10, button: 0, detail: 1 }));
const move = (x: number) => window.dispatchEvent(new MouseEvent("mousemove", { cancelable: true, clientX: x, clientY: 10, buttons: 1 }));
const release = (x: number) => window.dispatchEvent(new MouseEvent("mouseup", { cancelable: true, clientX: x, clientY: 10 }));

it("marks only literal synth numbers as draggable", async () => {
  const { view } = await open(0);
  expect([...view.dom.querySelectorAll(".cm-synth-value")].map((node) => node.textContent)).toEqual(["0.010"]);
});

it("drafts without editing, then writes one edit on release", async () => {
  const { view, events } = await open(dialogue);
  press(view);
  expect(view.state.doc.lineAt(view.state.selection.main.head).number).toBe(2);
  move(110);
  move(120);
  expect(view.state.doc.toString()).toBe(source);
  expect(view.dom.querySelector(".cm-synth-value-draft")?.textContent).toBe("0.020");
  release(120);
  expect(view.state.doc.toString()).toBe(source.replace("0.010", "0.020"));
  expect(events.map((event) => event.kind)).toEqual(["draft", "draft", "commit"]);
  expect(events.at(-1)).toEqual({ kind: "commit", uri, line: 1, path: "envelope.attack", value: 0.02, version: 1 });
});

it("cancels on Escape and on a release back at the start value", async () => {
  const { view, events } = await open(0);
  press(view);
  move(120);
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
  release(120);
  press(view);
  move(120);
  move(100);
  release(100);
  expect(view.state.doc.toString()).toBe(source);
  expect(events.map((event) => event.kind)).toEqual(["draft", "cancel", "draft", "draft", "cancel"]);
});

it("writes nothing when the script changes during the drag", async () => {
  const { view, events } = await open(0);
  press(view);
  move(120);
  const name = source.indexOf("coin");
  view.dispatch({ changes: { from: name, to: name + 4, insert: "bell" } });
  release(140);
  expect(view.state.doc.toString()).toBe(source.replace("coin", "bell"));
  expect(events.some((event) => event.kind === "commit")).toBe(false);
});

it("does not scrub a number whose field list predates an edit", async () => {
  const { view, events } = await open(0);
  const line = source.indexOf("  envelope");
  view.dispatch({ changes: { from: line, insert: "--" } });
  press(view);
  move(120);
  release(120);
  expect(events).toEqual([]);
  expect(view.state.doc.toString()).toBe(source.slice(0, line) + "--" + source.slice(line));
});

it("ends a scrub on pointer cancellation so a later mouseup writes nothing", async () => {
  const { view, events } = await open(0);
  press(view);
  move(120);
  window.dispatchEvent(new Event("pointercancel"));
  release(120);
  expect(view.state.doc.toString()).toBe(source);
  expect(events.map((event) => event.kind)).toEqual(["draft", "cancel"]);
});

it("returns the exact starting value when the pointer is back at its start", () => {
  const field = { from: 0, to: 4, text: "1e-4", path: "envelope.attack", value: 0.0001, step: 0.001, min: 0, max: 1 };
  expect(scrubValue(field, 1)).toBe(0.0001);
  expect(scrubValue(field, 2)).toBe(0.0011);
  expect(scrubValue(field, -40)).toBe(0);
  const precise = { ...field, value: 0.010123456789123, text: "0.010123456789123" };
  expect(scrubValue(precise, 1)).toBe(0.010123456789123);
});

it("places the caret without editing on a plain click", async () => {
  const { view, events } = await open(dialogue);
  press(view);
  release(100);
  expect(view.state.selection.main.head).toBe(attack + 2);
  expect(view.state.doc.toString()).toBe(source);
  expect(events).toEqual([]);
});
