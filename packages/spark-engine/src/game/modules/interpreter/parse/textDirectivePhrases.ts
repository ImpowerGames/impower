import type {
  CompiledDirective,
  StoryPart,
} from "@impower/sparkdown/src/display/storyParts";
import type { InstructionOptions } from "../types/InstructionOptions";
import type { Phrase } from "../types/Phrase";
import type { Typewriter } from "../types/Typewriter";

function parseTextDirectiveBody(
  body: readonly StoryPart[] | undefined,
  typewriterTarget: string,
  parse: (
    parts: readonly StoryPart[],
    target: string,
    options?: InstructionOptions,
  ) => { phrases: Phrase[] },
  typewriterFor: (target: string) => Typewriter | undefined,
): Phrase[] {
  if (!body?.length) return [];
  const base = parse(body, typewriterTarget, { playsDirectives: false });
  if (!base.phrases.some((p) => (p.chunks ?? []).some((c) => c.text != null))) {
    return [];
  }
  const tw = typewriterFor(typewriterTarget);
  const prefix = tw?.prefix ?? "";
  const suffix = tw?.suffix ?? "";
  if (!prefix && !suffix) return base.phrases;
  return parse(body, typewriterTarget, {
    playsDirectives: false,
    ...(prefix ? { prefix } : {}),
    ...(suffix ? { suffix } : {}),
  }).phrases;
}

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
  const phrases = parseTextDirectiveBody(
    directive.text,
    target,
    parse,
    typewriterFor,
  );
  let markedStart = false;
  if (phrases[0]) {
    phrases[0].writeOpens = true;
  }
  for (const phrase of phrases) {
    phrase.writeDirective = true;
    if (!markedStart && (phrase.chunks ?? []).some((c) => c.text != null)) {
      phrase.writeStart = true;
      markedStart = true;
    }
  }
  return phrases;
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
  const typewriterTarget = directive.target || "parenthetical";
  const phrases = parseTextDirectiveBody(
    directive.text,
    typewriterTarget,
    parse,
    typewriterFor,
  );
  for (const phrase of phrases) {
    phrase.target = outerTarget;
    phrase.typewriterTarget = typewriterTarget;
    phrase.unvoiced = true;
  }
  return phrases;
}
