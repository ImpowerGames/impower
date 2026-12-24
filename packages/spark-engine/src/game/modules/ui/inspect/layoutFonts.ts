import { ownEntry } from "../../../core/utils/ownEntry";
import type { ComponentNode } from "@impower/sparkdown/src/compiler/types";
import {
  identName,
  parseComponentValues,
  significant,
  splitAt,
  tokenOf,
  TokenType,
} from "../../../../../../sparkle-style-transformer/src/utils/cssSyntax";

export type FontTable = Readonly<Record<string, { readonly font_family?: string } | undefined>>;

const BODY_LISTS = ["children", "templates", "else"] as const;

const BRANCH_LISTS = ["branches", "cases"] as const;

const MAX_DEPTH = 8;

export class LayoutFontSources {
  readonly names = new Set<string>();

  readonly props: [key: string, value: string][] = [];

  protected readonly _expanded = new Set<string>();

  constructor(protected readonly _components: Readonly<Record<string, ComponentNode | undefined>>) {}

  visit(nodes: readonly unknown[] | undefined): void {
    for (const node of (nodes ?? []) as (Record<string, any> | null | undefined)[]) {
      if (!node || typeof node !== "object") {
        continue;
      }
      this.noteTag(node["tag"]);
      for (const name of [node["name"], ...(node["classes"] ?? [])]) {
        if (typeof name === "string") {
          this.names.add(name);
        }
      }
      this.noteProps(node["props"] ?? {});
      for (const list of BODY_LISTS) {
        this.visit(node[list]);
      }
      for (const list of BRANCH_LISTS) {
        for (const branch of node[list] ?? []) {
          this.visit(branch?.children);
        }
      }
    }
  }

  protected noteTag(tag: unknown): void {
    if (typeof tag !== "string") {
      return;
    }
    this.names.add(tag);
    const component = ownEntry(this._components, tag);
    if (component && !this._expanded.has(tag)) {
      this._expanded.add(tag);
      this.visit(component.children);
    }
  }

  protected noteProps(props: Record<string, { value?: unknown } | null>): void {
    for (const [key, prop] of Object.entries(props)) {
      if (typeof prop?.value === "string") {
        this.props.push([key, prop.value]);
      }
    }
  }
}

export class FontReferences {
  protected readonly _names: readonly string[];

  protected readonly _byFamily = new Map<string, string[]>();

  protected readonly _referenced = new Set<string>();

  constructor(protected readonly _fonts: FontTable) {
    this._names = Object.keys(_fonts).filter((name) => !name.startsWith("$"));
    for (const name of this._names) {
      const family = _fonts[name]?.font_family;
      if (typeof family === "string" && family) {
        const list = this._byFamily.get(family) ?? [];
        list.push(name);
        this._byFamily.set(family, list);
      }
    }
  }

  names(): string[] {
    for (const name of [...this._referenced]) {
      this.addFamily(ownEntry(this._fonts, name)?.font_family ?? "");
    }
    return [...this._referenced];
  }

  scan(value: unknown, key = "", depth = 0): void {
    if (depth > MAX_DEPTH || value == null) {
      return;
    }
    if (typeof value === "string") {
      this.scanText(value, key.includes("font"));
      return;
    }
    if (typeof value !== "object") {
      return;
    }
    const fields = value as Record<string, unknown>;
    if (fields["$type"] === "font" && typeof fields["$name"] === "string") {
      this._referenced.add(fields["$name"]);
      return;
    }
    for (const [innerKey, inner] of Object.entries(fields)) {
      this.scan(inner, Array.isArray(fields) ? key : innerKey, depth + 1);
    }
  }

  protected scanText(value: string, fontKey: boolean): void {
    if (fontKey) {
      if (this.addNamed(value) || this.addFamily(value)) {
        return;
      }
      if (value.includes(",")) {
        this.scanFamilyList(value);
      }
    }
    for (const name of this._names) {
      if (value.includes(`--font-${name}`)) {
        this._referenced.add(name);
      }
    }
  }

  protected scanFamilyList(value: string): void {
    for (const part of splitAt(parseComponentValues(value), TokenType.Comma)) {
      const nodes = significant(part);
      const only = nodes.length === 1 ? tokenOf(nodes[0]!) : undefined;
      const idents = nodes.map(identName);
      const family =
        only?.[0] === TokenType.String
          ? (only[4] as { value: string }).value
          : nodes.length > 0 && idents.every((name) => name !== undefined)
            ? idents.join(" ")
            : part.map(String).join("").trim();
      this.addNamed(family);
      this.addFamily(family);
    }
  }

  protected addNamed(name: string): boolean {
    if (!ownEntry(this._fonts, name) || name.startsWith("$")) {
      return false;
    }
    this._referenced.add(name);
    return true;
  }

  protected addFamily(family: string): boolean {
    const names = this._byFamily.get(family);
    names?.forEach((name) => this._referenced.add(name));
    return names !== undefined;
  }
}
