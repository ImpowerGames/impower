import { PAGE_ALIGNMENTS } from "../constants/PAGE_ALIGNMENTS";
import { PAGE_POSITIONS } from "../constants/PAGE_POSITIONS";
import { BlockLayout, DocumentSpan, PageLine } from "../types/DocumentSpan";
import { FormattedText } from "../types/FormattedText";
import { LineOptions } from "../types/LineOptions";
import { PrintProfile } from "../types/PrintProfile";
import { ScreenplayConfig } from "../types/ScreenplayConfig";
import { ScreenplayToken } from "../types/ScreenplayToken";
import {
  BlockTokenType,
  MetadataTokenType,
  ScreenplayTokenType,
} from "../types/ScreenplayTokenType";
import { TextOptions } from "../types/TextOptions";
import { markAlternativeRows } from "../utils/alternativeMarks";
import { isHiddenIdentifier } from "../utils/isHiddenIdentifier";
import { styleText } from "../utils/styleText";
import { sliceParts, styledLength, textParts } from "../utils/styledParts";
import { joinParts, plainText, type PrintedPart } from "../../../sparkdown/src/display/storyParts";

export default class ScreenplayTypesetter {
  getInfo(spans: DocumentSpan[]) {
    let title = "";
    let author = "";
    const firstToken = spans[0];
    if (firstToken?.tag === "meta" && firstToken.positions) {
      for (const positionLines of Object.values(firstToken.positions)) {
        const titleLines = positionLines.filter((l) => l.tag === "meta:title");
        title = titleLines
          .map((l) => l.content.map((c) => c.text).join("") || "")
          .join(" ");

        const authorLines = positionLines.filter(
          (l) => l.tag === "meta:author",
        );
        author = authorLines
          .map((l) => l.content.map((c) => c.text).join("") || "")
          .join(" ");
      }
    }
    return { title, author };
  }

  compose(
    tokens: ScreenplayToken[],
    config?: ScreenplayConfig,
    profile?: PrintProfile,
    scenesBefore = 0,
  ): DocumentSpan[] {
    let spans: DocumentSpan[] = [];
    const metadata: Record<string, PageLine[]> = {};
    const metadataTags = Object.keys(PAGE_POSITIONS);
    let sceneIndex = scenesBefore;

    for (const token of tokens) {
      const t =
        token.styled != null ? { ...token, text: token.styled } : token;
      if (metadataTags.includes(t.tag)) {
        const position = PAGE_POSITIONS[t.tag as MetadataTokenType];
        const align = PAGE_ALIGNMENTS[position];
        metadata[t.tag] = this.format(
          t.tag,
          t.text,
          profile,
          { prefix: t.prefix, suffix: t.suffix },
          { align },
          { source: t.source },
          t.at,
          t.alternative,
        );
      } else if (t.tag === "page_break") {
        const prevSpan = spans.at(-1);
        if (prevSpan && prevSpan.tag !== "page_break") {
          spans.push({ tag: t.tag });
        }
      } else if (t.tag === "separator") {
        const prevSpan = spans.at(-1);
        if (prevSpan && prevSpan.tag !== "separator") {
          spans.push({ tag: t.tag, from: t.from });
        }
      } else if (t.tag === "function") {
        if (isHiddenIdentifier(t.tag, config)) {
          continue;
        }
        const level = 0;
        const lines = this.format(
          t.tag,
          t.text || "",
          profile,
          { prefix: t.prefix, suffix: t.suffix },
          undefined,
          {
            level,
          },
        );
        if (lines.length > 0) {
          spans.push({ tag: t.tag, lines, from: t.from });
        }
      } else if (t.tag === "scene") {
        const level = 0;
        const lines = this.format(
          t.tag,
          t.text || "",
          profile,
          { prefix: t.prefix, suffix: t.suffix },
          undefined,
          {
            level,
          },
        );
        if (lines.length > 0) {
          spans.push({ tag: t.tag, lines, from: t.from });
        }
      } else if (t.tag === "branch") {
        const level = 1;
        const lines = this.format(
          t.tag,
          t.text,
          profile,
          { prefix: t.prefix, suffix: t.suffix },
          undefined,
          {
            level,
          },
        );
        if (lines.length > 0) {
          spans.push({ tag: t.tag, lines, from: t.from });
        }
      } else if (t.tag === "knot") {
        const level = 0;
        const lines = this.format(
          t.tag,
          t.text || "",
          profile,
          { prefix: t.prefix, suffix: t.suffix },
          undefined,
          {
            level,
          },
        );
        if (lines.length > 0) {
          spans.push({ tag: t.tag, lines });
        }
      } else if (t.tag === "stitch") {
        const level = 1;
        const lines = this.format(
          t.tag,
          t.text,
          profile,
          { prefix: t.prefix, suffix: t.suffix },
          undefined,
          {
            level,
          },
        );
        if (lines.length > 0) {
          spans.push({ tag: t.tag, lines });
        }
      } else if (t.tag === "title") {
        const lines = this.format(
          t.tag,
          t.text,
          profile,
          { prefix: t.prefix, suffix: t.suffix },
          undefined,
          { source: t.source },
          t.at,
          t.alternative,
        );
        if (lines.length > 0) {
          spans.push({ tag: t.tag, lines });
        }
      } else if (t.tag === "heading") {
        const style = config?.screenplay_print_headings_bold
          ? { bold: true }
          : undefined;
        const lines = this.format(
          t.tag,
          t.text,
          profile,
          { prefix: t.prefix, suffix: t.suffix },
          style,
          { source: t.source },
          t.at,
          t.alternative,
        );
        if (lines.length > 0 && t.continued) {
          spans.push({ tag: t.tag, lines });
        } else if (lines.length > 0) {
          const scene = t.scene ?? sceneIndex + 1;
          lines[0]!.scene = scene;
          if (style?.bold) lines[0]!.sceneBold = true;
          spans.push({ tag: t.tag, lines });
          sceneIndex++;
        }
      } else if (t.tag === "transitional") {
        const style = { align: "right" };
        const lines = this.format(
          t.tag,
          t.text,
          profile,
          { prefix: t.prefix, suffix: t.suffix },
          style,
          { source: t.source },
          t.at,
          t.alternative,
        );
        if (lines.length > 0) {
          spans.push({ tag: t.tag, lines });
        }
      } else if (t.tag === "action") {
        const lines = this.format(
          t.tag,
          t.text,
          profile,
          { prefix: t.prefix, suffix: t.suffix },
          undefined,
          {
            canSplitAfter: 3,
            source: t.source,
            ...(t.row ? { row: t.row } : {}),
          },
          t.at,
          t.alternative,
        );
        if (lines.length > 0) {
          spans.push({ tag: t.tag, lines });
        }
      } else if (
        t.tag === "dialogue_character" ||
        t.tag === "dialogue_parenthetical" ||
        t.tag === "dialogue_content"
      ) {
        const lineOptions: LineOptions | undefined = t.position
          ? { position: t.position, source: t.source }
          : {
              source: t.source,
              canSplitAfter:
                t.tag === "dialogue_content" &&
                config?.screenplay_print_dialogue_split_across_pages
                  ? 1
                  : undefined,
              repeatAfterSplit: t.tag === "dialogue_character",
            };
        const lines = this.format(
          t.tag,
          t.text,
          profile,
          { prefix: t.prefix, suffix: t.suffix },
          undefined,
          lineOptions,
          t.at,
          t.alternative,
        );
        if (lines.length > 0) {
          if (t.position === "l" || t.position === "r") {
            let dualIdx = -1;
            for (let i = spans.length - 1; i >= 0; i--) {
              const s = spans[i]!;
              if (s.tag === "dual") {
                dualIdx = i;
                break;
              }
              if (s.tag !== "separator") {
                break;
              }
            }
            const dualSpan = dualIdx >= 0 ? spans[dualIdx] : undefined;
            if (t.tag === "dialogue_character" && t.position === "l") {
              spans.push({
                tag: "dual",
                positions: {
                  [t.position]: lines,
                },
              });
            } else if (dualSpan?.tag === "dual") {
              if (dualIdx < spans.length - 1) {
                spans.length = dualIdx + 1;
              }
              dualSpan.positions ??= {};
              dualSpan.positions[t.position] ??= [];
              dualSpan.positions[t.position]!.push(...lines);
            }
          } else {
            if (t.tag === "dialogue_character") {
              spans.push({ tag: "dialogue", lines });
            } else {
              const prevSpan = spans.at(-1);
              if (prevSpan?.tag === "dialogue") {
                prevSpan.lines.push(...lines);
              } else if (
                prevSpan?.tag === "separator" &&
                spans.at(-2)?.tag === "dialogue"
              ) {
                spans.push({ tag: "dialogue", lines });
              }
            }
          }
        }
      } else if (t.tag === "choice") {
        const lines = this.format(
          t.tag,
          t.text,
          profile,
          { prefix: t.prefix, suffix: t.suffix },
          undefined,
          { source: t.source },
          t.at,
          t.alternative,
        );
        if (lines.length > 0) {
          spans.push({ tag: t.tag, lines });
        }
      }
    }

    const metadataSpan: DocumentSpan = { tag: "meta", positions: {} };
    for (const [t, lines] of Object.entries(metadata)) {
      const tag = t as MetadataTokenType;
      const position = PAGE_POSITIONS[tag];
      if (position) {
        metadataSpan.positions[position] ??= [];
        metadataSpan.positions[position].push(...lines);
        metadataSpan.positions[position].push(this.line(tag));
      }
    }

    while (spans.at(0)?.tag === "page_break") {
      spans.shift();
    }
    while (spans.at(-1)?.tag === "page_break") {
      spans.pop();
    }

    while (spans.at(0)?.tag === "separator") {
      spans.shift();
    }
    while (spans.at(-1)?.tag === "separator") {
      spans.pop();
    }

    return [metadataSpan, ...spans];
  }

  protected block = (
    tag: BlockTokenType,
    text: string,
    profile?: PrintProfile,
    affixOptions: { prefix?: string; suffix?: string } = {},
    textOptions: TextOptions = {},
  ): BlockLayout => {
    return {
      tag,
      lines: this.format(tag, text, profile, affixOptions, textOptions),
    };
  };

  protected format(
    tag: ScreenplayTokenType,
    text: string | readonly PrintedPart[] = "",
    profile?: PrintProfile,
    affixOptions: { prefix?: string; suffix?: string } = {},
    textOptions: TextOptions = {},
    lineOptions: LineOptions = {},
    at?: number[],
    alternative?: readonly boolean[],
  ): PageLine[] {
    const lines = this.formatLines(tag, text, profile, affixOptions, textOptions, lineOptions, at);
    if (alternative?.length) {
      const markStyle = this.style(tag, " ", textOptions, profile)[0] ?? { text: "" };
      markAlternativeRows(lines, alternative, markStyle);
    }
    return lines;
  }

  protected formatLines(
    tag: ScreenplayTokenType,
    text: string | readonly PrintedPart[] = "",
    profile?: PrintProfile,
    affixOptions: { prefix?: string; suffix?: string } = {},
    textOptions: TextOptions = {},
    lineOptions: LineOptions = {},
    at?: number[],
  ): PageLine[] {
    const affixed = joinParts(
      textParts(affixOptions.prefix ?? ""),
      typeof text === "string" ? textParts(text) : text,
      textParts(affixOptions.suffix ?? ""),
    );
    const affixedText = plainText(affixed);
    const pageLines: PageLine[] = [];
    let start = 0;
    for (const lineBreak of [...affixedText.matchAll(/\r\n|\r|\n/g), undefined]) {
      const end = lineBreak?.index ?? affixedText.length;
      const textLine = sliceParts(affixed, start, end);
      if (styledLength(textLine) > 0) {
        pageLines.push(
          this.line(tag, textLine, profile, textOptions, lineOptions, at?.slice(start, end)),
        );
      }
      start = end + (lineBreak?.[0].length ?? 0);
    }
    return pageLines;
  }

  protected line(
    tag: ScreenplayTokenType,
    text: readonly PrintedPart[] = [],
    profile?: PrintProfile,
    textOptions: TextOptions = {},
    lineOptions: LineOptions = {},
    at?: number[],
  ): PageLine {
    const styledContent = this.style(tag, text, textOptions, profile, at);
    const content = this.consolidateContent(styledContent);
    return {
      tag,
      content,
      ...lineOptions,
    };
  }

  protected style(
    tag: ScreenplayTokenType,
    text: string | readonly PrintedPart[] | undefined,
    textOptions: TextOptions = {},
    profile?: PrintProfile,
    at?: number[],
  ): FormattedText[] {
    if (text == null) {
      return [];
    }
    const runs = typeof text === "string" ? textParts(text) : text;
    if (styledLength(runs) === 0) {
      return [{ text: "" }];
    }
    const defaultTextSettings: TextOptions = {};
    const settings = profile?.settings?.[tag as keyof PrintProfile["settings"]];
    if (settings?.color) {
      defaultTextSettings.color = settings?.color;
    }
    if (settings?.italic) {
      defaultTextSettings.italic = settings?.italic;
    }
    if (settings?.align) {
      defaultTextSettings.align = settings?.align;
    }
    return styleText(runs, { ...defaultTextSettings, ...textOptions }, at);
  }

  protected consolidateContent(content: FormattedText[] | undefined) {
    const consolidatedContent: FormattedText[] = [];
    if (content) {
      for (const c of content) {
        const prev = consolidatedContent.at(-1);
        if (
          prev &&
          c.bold === prev.bold &&
          c.italic === prev.italic &&
          c.underline === prev.underline &&
          c.strike === prev.strike &&
          c.align === prev.align &&
          c.color === prev.color &&
          c.highlight === prev.highlight &&
          c.highlightColor === prev.highlightColor
        ) {
          prev.text += c.text;
          if (prev.at && c.at) prev.at.push(...c.at);
        } else {
          consolidatedContent.push(c);
        }
      }
    }
    return consolidatedContent;
  }
}
