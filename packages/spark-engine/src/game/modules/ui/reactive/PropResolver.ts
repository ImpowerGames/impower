import { isPictureValue, stylePictureName } from "@impower/sparkdown/src/compiler/syntax";
import type { Binding, ContentPart, PictureValue, PropValue } from "@impower/sparkdown/src/compiler/types";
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

export type PictureBackground = (name: string) => string;

export class PropResolver {
  constructor(
    protected readonly _bindings: VmBindingRuntime,
    protected readonly _pictureBackground: PictureBackground = (name) => name,
  ) {}

  resolveStyle(prop: string, propValue: PropValue, env: ReactiveEnv): string | null {
    const property = stylePictureName(prop);
    const value = this.resolveProp(propValue, env);
    const picture = property && this.pictureIn(value);
    if (picture) {
      return property === "image" ? picture.$name : this._pictureBackground(picture.$name);
    }
    const binding = propValue.kind === "binding" ? propValue.binding : undefined;
    const shown = isStoryRef(value) ? this.textOf(value, binding) : value;
    return shown == null ? null : String(shown);
  }

  resolveImage(propValue: PropValue, env: ReactiveEnv): PictureValue | string | undefined {
    const value = this.resolveProp(propValue, env);
    if (value == null || typeof value === "boolean") {
      return undefined;
    }
    return this.pictureIn(value) ?? this.textOf(value, propValue.kind === "binding" ? propValue.binding : undefined);
  }

  protected pictureIn(value: unknown): PictureValue | undefined {
    const named = isStoryRef(value) ? this._bindings.namesOf(value) : value;
    return isPictureValue(named) ? { $type: named.$type, $name: named.$name } : undefined;
  }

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
