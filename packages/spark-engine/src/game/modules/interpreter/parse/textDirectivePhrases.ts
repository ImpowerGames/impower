import type {
  CompiledDirective,
  StoryPart,
} from "@impower/sparkdown/src/display/storyParts";
import type { InstructionOptions } from "../types/InstructionOptions";
import type { Phrase } from "../types/Phrase";
import type { Typewriter } from "../types/Typewriter";

export function buildTextDirectivePhrases(
  directive: CompiledDirective,
  parse: (
    parts: readonly StoryPart[],
    target: string,
    options?: InstructionOptions,
  ) => { phrases: Phrase[] },
  typewriterFor: (target: string) => Typewriter | undefined,
): Phrase[] {
  const target = directive.target;
  if (!target) return [];
  if (directive.control === "erase") {
    return [
      {
        target,
        writeDirective: true,
        chunks: [{ tag: "text", control: "erase", target, duration: 0, speed: 1 }],
      },
    ];
  }
  const body = directive.text;
  if (!body?.length) return [];
  const base = parse(body, target, { playsDirectives: false });
  if (!base.phrases.some((p) => (p.chunks ?? []).some((c) => c.text != null))) {
    return [];
  }
  const tw = typewriterFor(target);
  const prefix = tw?.prefix ?? "";
  const suffix = tw?.suffix ?? "";
  const parsed =
    prefix || suffix
      ? parse(body, target, {
          playsDirectives: false,
          ...(prefix ? { prefix } : {}),
          ...(suffix ? { suffix } : {}),
        })
      : base;
  let markedStart = false;
  for (const phrase of parsed.phrases) {
    phrase.writeDirective = true;
    if (!markedStart && (phrase.chunks ?? []).some((c) => c.text != null)) {
      phrase.writeStart = true;
      markedStart = true;
    }
  }
  return parsed.phrases;
}

export function buildInlineTextDirectivePhrases(
  directive: CompiledDirective,
  outerTarget: string,
  parse: (
    parts: readonly StoryPart[],
    target: string,
    options?: InstructionOptions,
  ) => { phrases: Phrase[] },
  typewriterFor: (target: string) => Typewriter | undefined,
): Phrase[] {
  const body = directive.text;
  if (!body?.length) return [];
  const typewriterTarget = directive.target || "parenthetical";
  const base = parse(body, typewriterTarget, { playsDirectives: false });
  if (!base.phrases.some((p) => (p.chunks ?? []).some((c) => c.text != null))) {
    return [];
  }
  const tw = typewriterFor(typewriterTarget);
  const prefix = tw?.prefix ?? "";
  const suffix = tw?.suffix ?? "";
  const parsed =
    prefix || suffix
      ? parse(body, typewriterTarget, {
          playsDirectives: false,
          ...(prefix ? { prefix } : {}),
          ...(suffix ? { suffix } : {}),
        })
      : base;
  for (const phrase of parsed.phrases) {
    phrase.target = outerTarget;
    phrase.typewriterTarget = typewriterTarget;
    phrase.unvoiced = true;
  }
  return parsed.phrases;
}
