import { describe, expect, test } from "vitest";
import { builtins } from "../src/runtime/builtins";
import type { VElement, VNode } from "../src/runtime/vnode";

function collectClasses(node: VNode): string[] {
  if (typeof node === "string") return [];
  const el = node as VElement;
  const classes = (el.props?.["class"] ?? "").split(/\s+/).filter(Boolean);
  for (const child of el.children ?? []) {
    classes.push(...collectClasses(child));
  }
  return classes;
}

describe("screen-preview builtin widget classes", () => {
  test("uses lowercasealltogether widget sub-element class names", () => {
    expect(collectClasses(builtins.get("button")!.vnode)).toContain("style");

    const inputClasses = collectClasses(builtins.get("input")!.vnode);
    expect(inputClasses).toContain("inputlabel");
    expect(inputClasses).toContain("inputfield");
    expect(inputClasses).not.toContain("input_label");
    expect(inputClasses).not.toContain("input_field");

    const sliderClasses = collectClasses(builtins.get("slider")!.vnode);
    expect(sliderClasses).toContain("sliderlabel");
    expect(sliderClasses).toContain("sliderfield");
    expect(sliderClasses).not.toContain("slider_label");
    expect(sliderClasses).not.toContain("slider_field");

    const checkboxClasses = collectClasses(builtins.get("checkbox")!.vnode);
    expect(checkboxClasses).toContain("checkboxlabel");
    expect(checkboxClasses).toContain("checkboxfield");
    expect(checkboxClasses).not.toContain("checkbox_label");
    expect(checkboxClasses).not.toContain("checkbox_field");

    const dropdownClasses = collectClasses(builtins.get("dropdown")!.vnode);
    expect(dropdownClasses).toContain("dropdownlabel");
    expect(dropdownClasses).toContain("dropdownarrow");
    expect(dropdownClasses).toContain("dropdownfield");
    expect(dropdownClasses).not.toContain("dropdown_label");
    expect(dropdownClasses).not.toContain("dropdown_arrow");
    expect(dropdownClasses).not.toContain("dropdown_field");
  });
});
