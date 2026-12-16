import { Coordinator } from "@impower/spark-engine/src/game/core/classes/Coordinator";
import { EventMessage } from "@impower/spark-engine/src/game/core/classes/messages/EventMessage";
import { describe, expect, test } from "vitest";
import { Application } from "../../src/app/Application";
import { getEventData } from "../../src/app/utils/getEventData";
import { createDOMHarness, flushMicrotasks } from "./domTestHarness";

interface FlatRule {
  selector: string;
  pointerEvents: string;
  order: number;
}

function splitTopLevelCommas(input: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (ch === "(" || ch === "[") depth += 1;
    else if (ch === ")" || ch === "]") depth = Math.max(0, depth - 1);
    else if (ch === "," && depth === 0) {
      parts.push(input.slice(start, i).trim());
      start = i + 1;
    }
  }
  const tail = input.slice(start).trim();
  if (tail) parts.push(tail);
  return parts;
}

function combineSelectors(parents: string[], children: string[]): string[] {
  if (parents.length === 0) return children;
  const out: string[] = [];
  for (const p of parents) {
    for (const c of children) {
      out.push(c.includes("&") ? c.replace(/&/g, p) : `${p} ${c}`);
    }
  }
  return out;
}

function parsePointerEventRules(css: string): FlatRule[] {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const out: FlatRule[] = [];
  let order = 0;

  function walk(text: string, parents: string[], skipAt: boolean) {
    let i = 0;
    while (i < text.length) {
      while (i < text.length && /\s/.test(text[i]!)) i += 1;
      if (i >= text.length) break;
      const start = i;
      let brace = -1;
      let semi = -1;
      let paren = 0;
      let bracket = 0;
      let quote: string | null = null;
      while (i < text.length) {
        const ch = text[i]!;
        if (quote) {
          if (ch === "\\") {
            i += 2;
            continue;
          }
          if (ch === quote) quote = null;
        } else if (ch === '"' || ch === "'") {
          quote = ch;
        } else if (ch === "(") paren += 1;
        else if (ch === ")") paren = Math.max(0, paren - 1);
        else if (ch === "[") bracket += 1;
        else if (ch === "]") bracket = Math.max(0, bracket - 1);
        else if (paren === 0 && bracket === 0) {
          if (ch === "{") {
            brace = i;
            break;
          }
          if (ch === ";") {
            semi = i;
            break;
          }
        }
        i += 1;
      }
      if (semi >= 0) {
        const decl = text.slice(start, semi).trim();
        if (!skipAt && parents.length > 0) {
          const m = decl.match(/^pointer-events\s*:\s*([^;!]+)/i);
          if (m) {
            for (const selector of parents) {
              out.push({ selector, pointerEvents: m[1]!.trim(), order: order++ });
            }
          }
        }
        i = semi + 1;
      } else if (brace >= 0) {
        const header = text.slice(start, brace).trim();
        let depth = 1;
        let j = brace + 1;
        let q: string | null = null;
        while (j < text.length && depth > 0) {
          const ch = text[j]!;
          if (q) {
            if (ch === "\\") {
              j += 2;
              continue;
            }
            if (ch === q) q = null;
          } else if (ch === '"' || ch === "'") {
            q = ch;
          } else if (ch === "{") depth += 1;
          else if (ch === "}") depth -= 1;
          j += 1;
        }
        const body = text.slice(brace + 1, j - 1);
        if (header.startsWith("@")) {
          walk(body, parents, true);
        } else {
          const nextParents = combineSelectors(parents, splitTopLevelCommas(header));
          walk(body, nextParents, skipAt);
        }
        i = j;
      } else {
        break;
      }
    }
  }

  walk(clean, [], false);
  return out;
}

type Specificity = [number, number, number];

function addSpec(a: Specificity, b: Specificity): Specificity {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

function compareSpec(a: Specificity, b: Specificity): number {
  if (a[0] !== b[0]) return a[0] - b[0];
  if (a[1] !== b[1]) return a[1] - b[1];
  return a[2] - b[2];
}

function findBalancedParen(s: string, openIdx: number): number {
  let depth = 0;
  for (let i = openIdx; i < s.length; i += 1) {
    if (s[i] === "(") depth += 1;
    else if (s[i] === ")") {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return s.length - 1;
}

function selectorSpecificity(sel: string): Specificity {
  let spec: Specificity = [0, 0, 0];
  let rest = "";
  let i = 0;
  while (i < sel.length) {
    const m = sel.slice(i).match(/^:(where|is|not)\(/i);
    if (m) {
      const fn = m[1]!.toLowerCase();
      const open = i + m[0].length - 1;
      const close = findBalancedParen(sel, open);
      const inner = sel.slice(open + 1, close);
      if (fn !== "where") {
        let best: Specificity = [0, 0, 0];
        for (const arg of splitTopLevelCommas(inner)) {
          const s = selectorSpecificity(arg);
          if (compareSpec(s, best) > 0) best = s;
        }
        spec = addSpec(spec, best);
      }
      i = close + 1;
    } else {
      rest += sel[i];
      i += 1;
    }
  }
  const attrRemoved = rest.replace(/\[[^\]]*\]/g, () => {
    spec = addSpec(spec, [0, 1, 0]);
    return "";
  });
  const pseudoElRemoved = attrRemoved.replace(/::[A-Za-z_-][A-Za-z0-9_-]*/g, () => {
    spec = addSpec(spec, [0, 0, 1]);
    return "";
  });
  const idRemoved = pseudoElRemoved.replace(/#[A-Za-z_-][A-Za-z0-9_-]*/g, () => {
    spec = addSpec(spec, [1, 0, 0]);
    return "";
  });
  const classRemoved = idRemoved.replace(/\.[A-Za-z_-][A-Za-z0-9_-]*/g, () => {
    spec = addSpec(spec, [0, 1, 0]);
    return "";
  });
  const pseudoClassRemoved = classRemoved.replace(/:[A-Za-z_-][A-Za-z0-9_-]*(?:\([^)]*\))?/g, () => {
    spec = addSpec(spec, [0, 1, 0]);
    return "";
  });
  for (const token of pseudoClassRemoved.split(/[\s>+~]+/)) {
    const t = token.trim();
    if (t && t !== "*") spec = addSpec(spec, [0, 0, 1]);
  }
  return spec;
}

function spliceIntoCompound(before: string, arg: string, after: string): string {
  const tagMatch = arg.match(/^([A-Za-z][A-Za-z0-9_-]*)(.*)$/);
  if (tagMatch && before.length > 0 && !/[\s>+~]$/.test(before)) {
    const compoundStart = before.search(/[^\s>+~]+$/);
    if (compoundStart >= 0) {
      return `${before.slice(0, compoundStart)}${tagMatch[1]}${before.slice(compoundStart)}${tagMatch[2]}${after}`;
    }
  }
  return `${before}${arg}${after}`;
}

function expandWhere(selector: string): string[] {
  const m = selector.match(/:where\(/i);
  if (!m || m.index === undefined) return [selector];
  const open = m.index + m[0].length - 1;
  const close = findBalancedParen(selector, open);
  const before = selector.slice(0, m.index);
  const inner = selector.slice(open + 1, close);
  const after = selector.slice(close + 1);
  const out: string[] = [];
  for (const arg of splitTopLevelCommas(inner)) {
    for (const expanded of expandWhere(spliceIntoCompound(before, arg, after))) {
      out.push(expanded);
    }
  }
  return out;
}

function matchesSelector(el: Element, selector: string): boolean {
  if (selector.includes("::")) return false;
  for (const candidate of expandWhere(selector)) {
    try {
      if (el.matches(candidate)) return true;
    } catch {
      continue;
    }
  }
  return false;
}

function computePointerEvents(el: HTMLElement, rules: FlatRule[], overlayRoot: HTMLElement): string {
  const inline = el.style.pointerEvents;
  if (inline && inline !== "inherit") return inline;

  if (!inline) {
    let winner: { spec: Specificity; order: number; value: string } | null = null;
    for (const rule of rules) {
      if (!matchesSelector(el, rule.selector)) continue;
      const spec = selectorSpecificity(rule.selector);
      if (
        !winner ||
        compareSpec(spec, winner.spec) > 0 ||
        (compareSpec(spec, winner.spec) === 0 && rule.order >= winner.order)
      ) {
        winner = { spec, order: rule.order, value: rule.pointerEvents };
      }
    }
    if (winner && winner.value !== "inherit") {
      return winner.value;
    }
  }

  if (el === overlayRoot) return "none";
  const parent = el.parentElement;
  if (!parent) return "auto";
  return computePointerEvents(parent, rules, overlayRoot);
}

function ruleBlock(css: string, selector: string): string | undefined {
  const prefix = `spark-web-player #game ${selector} {\n`;
  const start = css.indexOf(prefix);
  if (start < 0) return undefined;
  let depth = 0;
  for (let i = start; i < css.length; i += 1) {
    const ch = css[i];
    if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return css.slice(start, i + 1);
    }
  }
  return undefined;
}

async function renderInPlayerHost(source: string) {
  const h = createDOMHarness(source, 0, { reactive: true });
  await h.ready;
  await flushMicrotasks(20);
  const doc = h.overlay.ownerDocument;
  const player = doc.createElement("spark-web-player");
  const game = doc.createElement("div");
  game.id = "game";
  h.overlay.id = "game-ui";
  game.appendChild(h.overlay);
  player.appendChild(game);
  doc.body.appendChild(player);
  const css = [...h.overlay.querySelectorAll("style")]
    .map((s) => s.textContent ?? "")
    .join("\n");
  const rules = parsePointerEventRules(css);
  return {
    h,
    css,
    rules,
    pe: (el: HTMLElement) => computePointerEvents(el, rules, h.overlay),
  };
}

describe("builtin pointer-events inheritance", () => {
  test("display primitives, cutscene_video, option, stroke, screen, and file_input drop obsolete pointer-events rules", async () => {
    const { h, css } = await renderInPlayerHost(`layout main {
  text "Plain"
  stroke "Outline"
  image
  mask
  dropdown #disabled=true {
    option "A"
  }
  input.file_input #type="file" #disabled=true
}
`);
    const styles = (h.game.context as any)?.style;
    expect(styles?.option).toBeDefined();
    expect(styles?.option?.pointer_events).toBeUndefined();
    expect(styles?.text?.pointer_events).toBeUndefined();
    expect(styles?.image?.pointer_events).toBeUndefined();
    expect(styles?.mask?.pointer_events).toBeUndefined();
    expect(styles?.cutscene_video?.pointer_events).toBeUndefined();
    expect(styles?.cutscene?.pointer_events).toBe("auto");

    for (const sel of [".text", ".image", ".mask", ".cutscene_video", ".stroke", ".screen", ".file_input"]) {
      const block = ruleBlock(css, sel);
      expect(block, sel).toBeDefined();
      expect(block, sel).not.toMatch(/pointer-events:/);
    }
    const optionBlock = ruleBlock(css, ".option");
    if (optionBlock !== undefined) {
      expect(optionBlock).not.toMatch(/pointer-events:/);
    }
  });

  test("labelled-input widget styles declare pointer-events: auto once at the root and rely on inheritance", async () => {
    const { css } = await renderInPlayerHost(`layout main {
  column {
    checkbox "C"
    input "I"
    radio "R"
    switch "S"
    slider "V"
  }
}
`);
    for (const name of ["checkbox", "input", "radio", "switch", "slider"]) {
      const block = ruleBlock(css, `.${name}`);
      expect(block, name).toBeDefined();
      const autoMatches = block!.match(/pointer-events:\s*auto;/g) ?? [];
      expect(autoMatches, `${name}:\n${block}`).toHaveLength(1);
      expect(block, name).toMatch(
        new RegExp(`spark-web-player #game \\.${name} \\{\\n  pointer-events: auto;`),
      );
      expect(block, name).not.toMatch(/pointer-events:\s*inherit;/);
      expect(block, name).not.toContain("data-widget-control");
      const noneMatches = block!.match(/pointer-events:\s*none;/g) ?? [];
      expect(noneMatches, `${name}:\n${block}`).toHaveLength(1);
    }
  });

  test("unhandled display elements and disabled options compute pointer-events: none while handled, tooltipped, and cutscene elements compute auto", async () => {
    const { h, pe } = await renderInPlayerHost(`store n = 0
layout hud {
  column {
    text.plain_text "Plain"
    text.handled_text "Click" @click={ n = n + 1 }
    text.tipped_text "Tip" #tooltip="Info"
    image.plain_image
    image.handled_image @click={ n = n + 1 }
    mask.plain_mask
    mask.tipped_mask #tooltip="Mask"
    stroke.plain_stroke "S"
    stroke.handled_stroke "S" @click={ n = n + 1 }
    screen.handled_screen @click={ n = n + 1 }
    dropdown.disabled_dropdown #disabled=true {
      option "Disabled opt"
    }
    dropdown.enabled_dropdown {
      option "Enabled opt"
    }
  }
}
`);
    for (const sel of [
      ".backdrop > .image",
      ".portrait > .image",
      ".main > .screen",
      ".dialogue > .text",
      ".dialogue > .stroke",
      ".plain_text",
      ".plain_image",
      ".plain_mask",
      ".plain_stroke",
      ".disabled_dropdown",
      ".disabled_dropdown option",
    ]) {
      const el = h.overlay.querySelector<HTMLElement>(sel);
      expect(el, sel).not.toBeNull();
      expect(pe(el!), sel).toBe("none");
    }

    for (const sel of [
      ".handled_text",
      ".tipped_text",
      ".handled_image",
      ".tipped_mask",
      ".handled_stroke",
      ".handled_screen",
      ".enabled_dropdown",
      ".enabled_dropdown option",
    ]) {
      const el = h.overlay.querySelector<HTMLElement>(sel);
      expect(el, sel).not.toBeNull();
      expect(pe(el!), sel).toBe("auto");
    }

    const cutscene = h.overlay.ownerDocument.createElement("div");
    cutscene.className = "cutscene";
    const video = h.overlay.ownerDocument.createElement("video");
    video.className = "object cutscene_video";
    cutscene.appendChild(video);
    h.overlay.appendChild(cutscene);
    expect(pe(cutscene)).toBe("auto");
    expect(pe(video)).toBe("auto");
  });

  test("all five labelled-input widgets cascade pointer-events across prop locks, class locks, tooltips, handlers, and disabled states", async () => {
    const { h, pe } = await renderInPlayerHost(`store v = false
store s = "x"
store n = 50
style locked {
  interactable = false
}
layout main {
  column {
    checkbox.prop_lock_checkbox "PL" #interactable=false #tooltip="Tip" @change={ v = event.checked }
    checkbox.class_lock_checkbox.locked "CL" #tooltip="Tip" @change={ v = event.checked }
    checkbox.open_checkbox "Open" @change={ v = event.checked }
    checkbox.bare_checkbox @change={ v = event.checked }
    checkbox.disabled_labelled_checkbox "Dis" #disabled=true
    checkbox.disabled_bare_checkbox #disabled=true

    input.prop_lock_input "PL" #interactable=false #tooltip="Tip" @change={ s = event.value }
    input.class_lock_input.locked "CL" #tooltip="Tip" @change={ s = event.value }
    input.open_input "Open" @change={ s = event.value }
    input.bare_input @change={ s = event.value }
    input.disabled_bare_input #disabled=true
    input.file_input.disabled_file_input #type="file" #disabled=true

    radio.prop_lock_radio "PL" #interactable=false #tooltip="Tip" @change={ v = event.checked }
    radio.class_lock_radio.locked "CL" #tooltip="Tip" @change={ v = event.checked }
    radio.open_radio "Open" @change={ v = event.checked }
    radio.bare_radio @change={ v = event.checked }
    radio.disabled_bare_radio #disabled=true

    switch.prop_lock_switch "PL" #interactable=false #tooltip="Tip" @change={ v = event.checked }
    switch.class_lock_switch.locked "CL" #tooltip="Tip" @change={ v = event.checked }
    switch.open_switch "Open" @change={ v = event.checked }
    switch.bare_switch @change={ v = event.checked }
    switch.disabled_bare_switch #disabled=true

    slider.prop_lock_slider "PL" #interactable=false #tooltip="Tip" @input={ n = event.value }
    slider.class_lock_slider.locked "CL" #tooltip="Tip" @input={ n = event.value }
    slider.open_slider "Open" @input={ n = event.value }
    slider.bare_slider @input={ n = event.value }
    slider.disabled_bare_slider #disabled=true

    label.author_locked_label #interactable=false {
      box.control.author_tipped "Tipped" #tooltip="Help"
      box.control.author_plain "Plain"
    }
  }
}
`);
    for (const kind of ["checkbox", "input", "radio", "switch", "slider"]) {
      for (const prefix of ["prop_lock", "class_lock"]) {
        const label = h.overlay.querySelector<HTMLElement>(`label.${prefix}_${kind}`);
        const control = label?.querySelector<HTMLElement>("input[data-widget-control]");
        expect(label, `${prefix}_${kind} label`).not.toBeNull();
        expect(control, `${prefix}_${kind} control`).not.toBeNull();
        expect(pe(label!), `${prefix}_${kind} label`).toBe("none");
        expect(pe(control!), `${prefix}_${kind} control`).toBe("none");
      }

      const openLabel = h.overlay.querySelector<HTMLElement>(`label.open_${kind}`);
      const openControl = openLabel?.querySelector<HTMLElement>("input[data-widget-control]");
      expect(openLabel, `open_${kind} label`).not.toBeNull();
      expect(openControl, `open_${kind} control`).not.toBeNull();
      expect(pe(openLabel!), `open_${kind} label`).toBe("auto");
      expect(pe(openControl!), `open_${kind} control`).toBe("auto");

      const bare = h.overlay.querySelector<HTMLElement>(`input.bare_${kind}`);
      expect(bare, `bare_${kind}`).not.toBeNull();
      expect(pe(bare!), `bare_${kind}`).toBe("auto");

      const disabledBare = h.overlay.querySelector<HTMLElement>(`input.disabled_bare_${kind}`);
      expect(disabledBare, `disabled_bare_${kind}`).not.toBeNull();
      expect(pe(disabledBare!), `disabled_bare_${kind}`).toBe("none");
    }

    const disLabelledInput = h.overlay.querySelector<HTMLElement>(
      "label.disabled_labelled_checkbox input[data-widget-control]",
    );
    expect(disLabelledInput).not.toBeNull();
    expect(pe(disLabelledInput!)).toBe("none");

    const disFile = h.overlay.querySelector<HTMLElement>("input.disabled_file_input");
    expect(disFile).not.toBeNull();
    expect(pe(disFile!)).toBe("none");

    const authorTipped = h.overlay.querySelector<HTMLElement>(".author_tipped");
    const authorPlain = h.overlay.querySelector<HTMLElement>(".author_plain");
    expect(authorTipped).not.toBeNull();
    expect(authorPlain).not.toBeNull();
    expect(pe(authorTipped!)).toBe("auto");
    expect(pe(authorPlain!)).toBe("none");
  });
});

describe("Application view pointer binding", () => {
  test("binds view listeners to _view so clicks outside an unsized _canvas emit EventMessage and settle a preview replay", async () => {
    const h = createDOMHarness(
      `scene start
  ALICE: First line.
  BOB: Second line.
end
`,
      0,
      { compose: true },
    );
    await h.ready;
    const doc = h.overlay.ownerDocument;
    const win = doc.defaultView as any;
    const view = doc.createElement("div");
    view.id = "game-view";
    const canvas = doc.createElement("canvas");
    view.appendChild(canvas);
    doc.body.appendChild(view);

    const received: any[] = [];
    let replaySettled = false;
    h.jumpTo("start");
    const beat = h.nextBeat()!;
    const coordinator = new Coordinator(h.game, beat, {
      played: () => {
        replaySettled = true;
      },
    });

    const app = Object.create(Application.prototype) as Application;
    const forward = (event: Event) => {
      app.emit(EventMessage.type.notification(getEventData(event)));
    };
    Object.assign(app, {
      _view: view,
      _canvas: canvas,
      _overlay: h.overlay,
      _game: {
        connect: async () => {},
        receive: (msg: any) => {
          received.push(msg);
          coordinator.onMessage(msg);
        },
      },
      onPointerDownView: forward,
      onPointerUpView: forward,
      onClickView: forward,
      onPointerDownOverlay: forward,
      onPointerUpOverlay: forward,
      onClickOverlay: forward,
      onKeyDown: () => {},
    });

    app.bind();
    try {
      expect(replaySettled).toBe(false);
      for (const type of ["pointerdown", "pointerup", "click"]) {
        view.dispatchEvent(new win.MouseEvent(type, { bubbles: true, button: 0 }));
      }
      expect(received.map((m) => [m.params?.type, m.params?.targetId, m.params?.currentTargetId])).toEqual([
        ["pointerdown", "game-view", "game-view"],
        ["pointerup", "game-view", "game-view"],
        ["click", "game-view", "game-view"],
      ]);
      expect(replaySettled).toBe(true);

      received.length = 0;
      canvas.dispatchEvent(new win.MouseEvent("pointerdown", { bubbles: true, button: 0 }));
      expect(received.map((m) => [m.params?.type, m.params?.currentTargetId])).toEqual([
        ["pointerdown", "game-view"],
      ]);

      received.length = 0;
      app.unbind();
      view.dispatchEvent(new win.MouseEvent("pointerdown", { bubbles: true, button: 0 }));
      canvas.dispatchEvent(new win.MouseEvent("click", { bubbles: true, button: 0 }));
      expect(received).toEqual([]);
    } finally {
      app.unbind();
    }
  });
});
