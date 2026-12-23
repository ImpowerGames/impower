import type { Binding, ContentPart, PropValue } from "@impower/sparkdown/src/compiler/types";
import { shownText } from "@impower/sparkdown/src/display/storyParts";
import { richTextWriter, storyTextSegments, type RichTextSegment } from "../utils/parseRichText";
import {
  isStoryRef,
  isStoryTextRef,
  type ReactiveDeps,
  type ReactiveEnv,
  type StoryTextRef,
} from "./storyValues";
import type { VmBindingRuntime } from "./VmBindingRuntime";

export const isTruthy = (value: unknown): boolean => value != null && value !== false;

export const contentHasBinding = (content: ContentPart[]): boolean => content.some((p) => p.kind === "binding");

export const isReactiveProp = (propValue: PropValue): boolean =>
  propValue.kind === "binding" || propValue.kind === "content";

export class PropResolver {
  constructor(protected readonly _bindings: VmBindingRuntime) {}

  resolveShown(propValue: PropValue, env: ReactiveEnv): unknown {
    const value = this.resolveProp(propValue, env);
    const binding = propValue.kind === "binding" ? propValue.binding : undefined;
    return isStoryRef(value) ? this.textOf(value, binding) : value;
  }

  resolveProp(propValue: PropValue, env: ReactiveEnv): unknown {
    if (propValue.kind === "literal") {
      return propValue.value;
    }
    if (propValue.kind === "content") {
      return this.resolveContent(propValue.content, env);
    }
    return this._bindings.evaluate(propValue.binding, env);
  }

  propToAttr(resolved: unknown, boolean: boolean): string | null {
    if (boolean) {
      return isTruthy(resolved) ? "" : null;
    }
    if (resolved == null) {
      return null;
    }
    return typeof resolved === "number" ? this.textOf(resolved) : String(resolved);
  }

  resolveContent(content: ContentPart[], env: ReactiveEnv): string {
    let text = "";
    for (const part of content) {
      if (part.kind === "literal") {
        text += part.text;
      } else {
        const value = this._bindings.evaluate(part.binding, env);
        text += this.textOf(value, part.binding);
      }
    }
    return text;
  }

  resolveContentTracked(
    content: ContentPart[],
    env: ReactiveEnv,
  ): { text: string; segments: RichTextSegment[]; deps: ReactiveDeps } {
    const { value, deps } = this._bindings.tracked(() => this.resolveContentSegments(content, env));
    return { ...value, deps };
  }

  textOf(value: unknown, binding?: Binding): string {
    if (value === undefined) {
      return "";
    }
    if (value === null) {
      return "nil";
    }
    if (isStoryTextRef(value)) {
      return shownText(value.text);
    }
    return typeof value === "number" || isStoryRef(value)
      ? this._bindings.writtenText(value, binding)
      : String(value);
  }

  protected resolveContentSegments(
    content: ContentPart[],
    env: ReactiveEnv,
  ): { text: string; segments: RichTextSegment[] } {
    const key: (string | { readonly text: StoryTextRef["text"] })[] = [];
    const writer = richTextWriter();
    for (const part of content) {
      if (part.kind === "literal") {
        key.push(part.text);
        writer.write(part.text);
        continue;
      }
      const value = this._bindings.evaluate(part.binding, env);
      if (isStoryTextRef(value)) {
        writer.insert(storyTextSegments(value.text));
        key.push({ text: value.text });
      } else {
        const text = this.textOf(value, part.binding);
        key.push(text);
        if (text) {
          writer.insert([{ text }]);
        }
      }
    }
    return { text: JSON.stringify(key), segments: writer.finish() };
  }
}
