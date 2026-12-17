import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import {
  COLOR_RENAMES,
  EASE_RENAMES,
  migrateBuiltinNames,
  migrateMarkdownBuiltinNames,
  migrateScriptBuiltinNames,
} from "../../../../scripts/migrate-builtin-names/migrateBuiltinNames";

const REPO_ROOT = path.resolve(__dirname, "../../../..");
const SCRIPT_PATH = path.join(REPO_ROOT, "scripts/migrate-builtin-names.mjs");

describe("migrate-builtin-names (#3593)", () => {
  it("covers all 247 color shades and 24 directional easings", () => {
    expect(Object.keys(COLOR_RENAMES)).toHaveLength(247);
    expect(COLOR_RENAMES["sky_40"]).toBe("sky40");
    expect(COLOR_RENAMES["slate_45"]).toBe("slate45");
    expect(COLOR_RENAMES["neutral_0"]).toBe("neutral0");
    expect(COLOR_RENAMES["neutral_100"]).toBe("neutral100");
    expect(Object.keys(EASE_RENAMES)).toHaveLength(24);
    expect(EASE_RENAMES["in_sine"]).toBe("insine");
    expect(EASE_RENAMES["in_out_cubic"]).toBe("inoutcubic");
    expect(EASE_RENAMES["out_back"]).toBe("outback");
  });

  it("rewrites --group kinds in .sd while leaving fields, attributes, states, and user assets untouched", () => {
    const input = [
      "define layered_image {",
      "  assets = { image.none }",
      "}",
      "",
      "define layered_image.my_portrait_kit {",
      "  assets = { image.my_hero_base, filtered_image.mia@party }",
      "}",
      "",
      "define filtered_image.mia@party {",
      "  image = layered_image.my_portrait_kit",
      '  attributes = { "happy" }',
      "}",
      "",
      "define layered_audio.bg_theme_loop {",
      "  assets = { audio.theme_piano }",
      "  loop_start = 0",
      "  loop_end = 10",
      "}",
      "",
      "define style.character_name {",
      '  text_color = "sky_40"',
      "  (@screen_size(sm)) {",
      '    margin_bottom = "8px"',
      "  }",
      "}",
    ].join("\n");

    const result = migrateBuiltinNames(input, { group: "kinds" });
    expect(result.text).toBe(
      [
        "define layeredimage {",
        "  assets = { image.none }",
        "}",
        "",
        "define layeredimage.my_portrait_kit {",
        "  assets = { image.my_hero_base, filteredimage.mia@party }",
        "}",
        "",
        "define filteredimage.mia@party {",
        "  image = layeredimage.my_portrait_kit",
        '  attributes = { "happy" }',
        "}",
        "",
        "define layeredaudio.bg_theme_loop {",
        "  assets = { audio.theme_piano }",
        "  loop_start = 0",
        "  loop_end = 10",
        "}",
        "",
        "define style.character_name {",
        '  text_color = "sky_40"',
        "  (@screen_size(sm)) {",
        '    margin_bottom = "8px"',
        "  }",
        "}",
      ].join("\n"),
    );
  });

  it("rewrites --group ui in .sd including elements, classes, colors, easings, framings, animations, and __theme refs", () => {
    const input = [
      "define style.my_panel as overflow_auto {",
      '  text_color = "sky_40"',
      '  background_color = "var(__theme_color_slate_80)"',
      '  animation = "tooltip_slide 0.2s in_out_cubic"',
      '  framing = "top_left"',
      "  (@focus_visible) {",
      "    border_color = color.red_50",
      "    ease = ease.in_out_sine",
      "  }",
      "}",
      "",
      "layout roster {",
      '  ordered_list .file_input .input_label #child_gap=8 #text_color="neutral_100" {',
      '    item "First"',
      "  }",
      "  table {",
      "    table_header { table_row { head \"Name\" } }",
      "    table_body { table_row { cell \"Mia\" } }",
      "    table_footer { table_row { cell \"1\" } }",
      "  }",
      "  foldout {",
      '    foldout_label "More"',
      "  }",
      "}",
    ].join("\n");

    const result = migrateBuiltinNames(input, { group: "ui" });
    expect(result.text).toBe(
      [
        "define style.my_panel as overflowauto {",
        '  text_color = "sky40"',
        '  background_color = "var(__theme_color_slate80)"',
        '  animation = "tooltipin 0.2s inoutcubic"',
        '  framing = "topleft"',
        "  (@focus_visible) {",
        "    border_color = color.red50",
        "    ease = ease.inoutsine",
        "  }",
        "}",
        "",
        "layout roster {",
        '  orderedlist .fileinput .inputlabel #child_gap=8 #text_color="neutral100" {',
        '    item "First"',
        "  }",
        "  table {",
        "    tablehead { tablerow { head \"Name\" } }",
        "    tablebody { tablerow { cell \"Mia\" } }",
        "    tablefoot { tablerow { cell \"1\" } }",
        "  }",
        "  foldout {",
        '    foldoutlabel "More"',
        "  }",
        "}",
      ].join("\n"),
    );
  });

  it("rewrites --group targets in .sd including speaker/prompt targets, typewriters, wrappers, and sub-styles", () => {
    const input = [
      "define typewriter.character_name {",
      "  letter_pause = 0.02",
      "}",
      "",
      "define style.character_parenthetical as textbox_content {",
      '  display_target = "character_name"',
      "  (&.end_mark) {",
      '    text_color = "sky_40"',
      "  }",
      "}",
      "",
      "screen textbox {",
      "  textbox {",
      "    textbox_background",
      "    textbox_content { slot }",
      '    continue_indicator { text "v" }',
      "  }",
      "}",
      "",
      "layout dialogue in textbox {",
      "  character_info .layout_dialogue .text_line {",
      "    character_name { text }",
      "    character_parenthetical { text }",
      "  }",
      "}",
    ].join("\n");

    const result = migrateBuiltinNames(input, { group: "targets" });
    expect(result.text).toBe(
      [
        "define typewriter.speakername {",
        "  letter_pause = 0.02",
        "}",
        "",
        "define style.speakerparen as textboxcontent {",
        '  display_target = "speakername"',
        "  (&.endmark) {",
        '    text_color = "sky_40"',
        "  }",
        "}",
        "",
        "screen textbox {",
        "  textbox {",
        "    textboxbackground",
        "    textboxcontent { slot }",
        '    continuemark { text "v" }',
        "  }",
        "}",
        "",
        "layout dialogue in textbox {",
        "  speakerinfo .layoutdialogue .textline {",
        "    speakername { text }",
        "    speakerparen { text }",
        "  }",
        "}",
      ].join("\n"),
    );
  });

  it("rewrites fenced sparkdown blocks in .md while leaving prose and non-sparkdown fences untouched", () => {
    const input = [
      "# Guide",
      "",
      "Prose mentioning layered_image and sky_40 stays untouched.",
      "",
      "```sparkdown",
      "define layered_image.kit {",
      "  assets = { image.bg }",
      "}",
      "```",
      "",
      "```ts",
      'const kind = "layered_image";',
      "```",
    ].join("\n");

    const result = migrateMarkdownBuiltinNames(input, { group: "all" });
    expect(result.text).toBe(
      [
        "# Guide",
        "",
        "Prose mentioning layered_image and sky_40 stays untouched.",
        "",
        "```sparkdown",
        "define layeredimage.kit {",
        "  assets = { image.bg }",
        "}",
        "```",
        "",
        "```ts",
        'const kind = "layered_image";',
        "```",
      ].join("\n"),
    );
  });

  it("rewrites Sparkdown template and line-array strings in .ts without touching TypeScript identifiers", () => {
    const input = [
      "const layered_image = 1;",
      "const sky_40 = 'not sparkdown';",
      "const script = `",
      "define filtered_image.mia@party {",
      "  image = layered_image.kit",
      "}",
      "define style.character_name {",
      '  text_color = "sky_40"',
      "}",
      "`;",
      "const lines = [",
      '  "define layered_audio.theme {",',
      '  "  assets = { audio.piano }",',
      '  "}",',
      "];",
    ].join("\n");

    const result = migrateScriptBuiltinNames(input, ts, "sample.test.ts", { group: "all" });
    expect(result.text).toBe(
      [
        "const layered_image = 1;",
        "const sky_40 = 'not sparkdown';",
        "const script = `",
        "define filteredimage.mia@party {",
        "  image = layeredimage.kit",
        "}",
        "define style.speakername {",
        '  text_color = "sky40"',
        "}",
        "`;",
        "const lines = [",
        '  "define layeredaudio.theme {",',
        '  "  assets = { audio.piano }",',
        '  "}",',
        "];",
      ].join("\n"),
    );
  });

  it("CLI --check exits non-zero when rewrites remain and 0 after migrating", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "migrate-builtin-cli-"));
    try {
      const file = path.join(tmp, "sample.sd");
      fs.writeFileSync(file, "define layered_image.kit {\n  assets = { image.bg }\n}\n");

      let checkFailed = false;
      try {
        execFileSync(process.execPath, [SCRIPT_PATH, "--group", "kinds", "--check", file], {
          encoding: "utf8",
          stdio: "pipe",
        });
      } catch (err: any) {
        checkFailed = err.status === 1;
      }
      expect(checkFailed).toBe(true);

      execFileSync(process.execPath, [SCRIPT_PATH, "--group", "kinds", file], {
        encoding: "utf8",
        stdio: "pipe",
      });
      expect(fs.readFileSync(file, "utf8")).toBe(
        "define layeredimage.kit {\n  assets = { image.bg }\n}\n",
      );

      execFileSync(process.execPath, [SCRIPT_PATH, "--group", "kinds", "--check", file], {
        encoding: "utf8",
        stdio: "pipe",
      });
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("preserves user asset and morph strings inside config defines and counts edits without duplication", () => {
    const input = [
      "define style.banner {",
      '  image = "top_left"',
      '  text_color = "sky_40"',
      "}",
      "",
      "define morph.glance {",
      '  when = { "character_name" }',
      '  rest = { "look.bottom_right" }',
      "}",
    ].join("\n");

    const result = migrateBuiltinNames(input, { group: "all" });
    expect(result.migrated).toBe(1);
    expect(result.text).toBe(
      [
        "define style.banner {",
        '  image = "top_left"',
        '  text_color = "sky40"',
        "}",
        "",
        "define morph.glance {",
        '  when = { "character_name" }',
        '  rest = { "look.bottom_right" }',
        "}",
      ].join("\n"),
    );
  });

  it("rewrites paired style selectors, __theme declarations/overrides, unquoted props, animation_name, and story directives", () => {
    const input = [
      "define style.f {",
      "  (> foldout_label) { opacity = 0.8 }",
      "  (&:is(table_header, foldout_label)) { opacity = 0.9 }",
      "  (&:where(#data_display_target~=character_name)) { opacity = 1 }",
      '  __theme_color_sky_40 = "#fff"',
      '  animation_name = "tooltip_slide"',
      "}",
      "",
      "layout main {",
      '  box #__theme_color_sky_40="#ff0000" #text_color=sky_40 #display_target=character_name',
      "}",
      "",
      "scene start",
      "  [[animate backdrop to bottom_right over 1s with in_out_cubic]]",
      "end",
    ].join("\n");

    const result = migrateBuiltinNames(input, { group: "all" });
    expect(result.text).toBe(
      [
        "define style.f {",
        "  (> foldoutlabel) { opacity = 0.8 }",
        "  (&:is(tablehead, foldoutlabel)) { opacity = 0.9 }",
        "  (&:where(#data_display_target~=speakername)) { opacity = 1 }",
        '  __theme_color_sky40 = "#fff"',
        '  animation_name = "tooltipin"',
        "}",
        "",
        "layout main {",
        '  box #__theme_color_sky40="#ff0000" #text_color=sky40 #display_target=speakername',
        "}",
        "",
        "scene start",
        "  [[animate backdrop to bottomright over 1s with inoutcubic]]",
        "end",
      ].join("\n"),
    );

    const tsInput = 'const s = `scene start\n  [[animate backdrop to bottom_right over 1s with in_out_cubic]]\nend`;';
    const tsResult = migrateScriptBuiltinNames(tsInput, ts, "scene.test.ts", { group: "ui" });
    expect(tsResult.text).toBe(
      'const s = `scene start\n  [[animate backdrop to bottomright over 1s with inoutcubic]]\nend`;',
    );
  });

  it("handles inline #prop=KIND.NAME, new expressions, keyword brace blocks, tables, quoted selector attrs, and builtins.sd", () => {
    const inlineInput = [
      "component card {",
      '  panel #background_image=layered_image.kit #image=filtered_image.mia@party #text-color="sky_40" {',
      "    slot",
      "  }",
      "}",
      "scene start",
      "  & local x = new layered_image.kit",
      "  & local y = new style.overflow_auto",
      "  [[show continue_indicator ui_arrow]]",
      "  [[hide character_info]]",
      "end",
      "style character_name as textbox_content {",
      "  background_image = layered_image.kit",
      '  text_color = "sky_40"',
      "}",
      "define animation.pulse {",
      '  timing = { delay = 0, duration = 0.25, easing = "in_out_cubic" }',
      "}",
      "define style.card {",
      '  (> text.label) = { color = "sky_40" }',
      '  ["text_color"] = "slate_80"',
      '  (&#data_display_target="character_name") { opacity = 1 }',
      '  (&#text_color="sky_40") { opacity = 1 }',
      '  (@showing(continue_indicator)) { opacity = 1 }',
      '  border_top = "1px solid slate_30"',
      "}",
    ].join("\n");

    const result = migrateBuiltinNames(inlineInput, { group: "all" });
    expect(result.text).toBe(
      [
        "component card {",
        '  panel #background_image=layeredimage.kit #image=filteredimage.mia@party #text-color="sky40" {',
        "    slot",
        "  }",
        "}",
        "scene start",
        "  & local x = new layeredimage.kit",
        "  & local y = new style.overflowauto",
        "  [[show continuemark ui_arrow]]",
        "  [[hide speakerinfo]]",
        "end",
        "style speakername as textboxcontent {",
        "  background_image = layeredimage.kit",
        '  text_color = "sky40"',
        "}",
        "define animation.pulse {",
        '  timing = { delay = 0, duration = 0.25, easing = "inoutcubic" }',
        "}",
        "define style.card {",
        '  (> text.label) = { color = "sky40" }',
        '  ["text_color"] = "slate80"',
        '  (&#data_display_target="speakername") { opacity = 1 }',
        '  (&#text_color="sky40") { opacity = 1 }',
        '  (@showing(continuemark)) { opacity = 1 }',
        '  border_top = "1px solid slate30"',
        "}",
      ].join("\n"),
    );

    const maskedTs = [
      'const field = "when";',
      "const s = `define morph.glance {",
      '  ${field} = "top_left"',
      "}`;",
    ].join("\n");
    const maskedResult = migrateScriptBuiltinNames(maskedTs, ts, "masked.test.ts", { group: "all" });
    expect(maskedResult.text).toBe(maskedTs);
    expect(maskedResult.migrated).toBe(0);

    const arrayTs = [
      "const lines = [",
      '  "scene start",',
      '  "  [[animate backdrop to bottom_right over 1s with in_out_cubic]]",',
      '  "end",',
      "];",
    ].join("\n");
    const arrayResult = migrateScriptBuiltinNames(arrayTs, ts, "array.test.ts", { group: "ui" });
    expect(arrayResult.migrated).toBe(2);
    expect(arrayResult.text).toContain("to bottomright over 1s with inoutcubic");

    const builtinsPath = path.join(REPO_ROOT, "packages/sparkdown/src/compiler/builtins/builtins.sd");
    const migratedBuiltins = migrateBuiltinNames(fs.readFileSync(builtinsPath, "utf8"), { group: "all" });
    expect(migratedBuiltins.text).toContain('border_top = "1px solid slate30"');
    expect(migratedBuiltins.text).not.toContain("slate_30");

    const protoInput = 'define style.constructor {\n  text_color = "toString"\n}\nlayout main {\n  toString .valueOf #text_color=constructor\n}\n';
    const protoResult = migrateBuiltinNames(protoInput, { group: "all" });
    expect(protoResult.text).toBe(protoInput);
    expect(protoResult.migrated).toBe(0);
  });

  it("handles chat_text, unquoted keyword-block values, call-expression line lists, @-parent / with-form hints, and CSS/file token boundaries", () => {
    const builtinsPath = path.join(REPO_ROOT, "packages/sparkdown/src/compiler/builtins/builtins.sd");
    const migratedBuiltins = migrateBuiltinNames(fs.readFileSync(builtinsPath, "utf8"), { group: "all" });
    expect(migratedBuiltins.text).toContain("chattext {");
    expect(migratedBuiltins.text).not.toContain("chat_text");

    const unquotedBlock = [
      "style character_name as textbox_content {",
      "  text_color = sky_40",
      "  border_top = 1px solid slate_30",
      "  animation = tooltip_slide 0.2s in_out_cubic",
      "  framing = top_left",
      "  display_target = character_name",
      "}",
      "animation pulse {",
      "  timing {",
      "    duration = 0.25",
      "    easing = in_out_cubic",
      "  }",
      "}",
    ].join("\n");
    expect(migrateBuiltinNames(unquotedBlock, { group: "all" }).text).toBe(
      [
        "style speakername as textboxcontent {",
        "  text_color = sky40",
        "  border_top = 1px solid slate30",
        "  animation = tooltipin 0.2s inoutcubic",
        "  framing = topleft",
        "  display_target = speakername",
        "}",
        "animation pulse {",
        "  timing {",
        "    duration = 0.25",
        "    easing = inoutcubic",
        "  }",
        "}",
      ].join("\n"),
    );

    const callHelperTs = [
      "const text = lines(",
      '  "define filtered_image.warm {",',
      '  "  image = layered_image.kit",',
      '  "}",',
      ");",
      'const atParent = `define filtered_image.mia@vip as mia@party {\n  image = layered_image.kit\n}`;',
      'const withLayout = `layout dialogue with\n  character_name { text }\nend`;',
    ].join("\n");
    const callRes = migrateScriptBuiltinNames(callHelperTs, ts, "helpers.test.ts", { group: "all" });
    expect(callRes.text).toContain('"define filteredimage.warm {"');
    expect(callRes.text).toContain('"  image = layeredimage.kit"');
    expect(callRes.text).toContain("define filteredimage.mia@vip as mia@party");
    expect(callRes.text).toContain("speakername { text }");

    const cssBoundary = [
      "define style.card {",
      '  border_color = "var(--custom-sky_40)"',
      '  animation_name = "custom-tooltip_slide"',
      '  filter = "url(top_left.svg#mask)"',
      "}",
    ].join("\n");
    const cssRes = migrateBuiltinNames(cssBoundary, { group: "ui" });
    expect(cssRes.text).toBe(cssBoundary);
    expect(cssRes.migrated).toBe(0);
  });

  it("preserves morph/theme keys and trailing comments while migrating component as-parents, compound StylingValues, rich-text tags, paren inline props, and Sparkle color shorthands", () => {
    const morphAndTheme = [
      "define morph.glance {",
      '  blend = "morph"',
      '  method = "bend"',
      "  layers {",
      '    (character_name) { fallback = "scale" }',
      '    (ordered_list) { fallback = "fade" }',
      "  }",
      "}",
      "theme dusk {",
      "  ordered_list = 1",
      '  chat_window { primary = "#112233" }',
      "}",
    ].join("\n");
    expect(migrateBuiltinNames(morphAndTheme, { group: "all" }).text).toBe(morphAndTheme);

    const compInherit = [
      "component custom_list(items) as ordered_list {",
      "  slot",
      "}",
      "component speaker_chip as character_name {",
      "  text",
      "}",
    ].join("\n");
    expect(migrateBuiltinNames(compInherit, { group: "all" }).text).toBe(
      [
        "component custom_list(items) as orderedlist {",
        "  slot",
        "}",
        "component speaker_chip as speakername {",
        "  text",
        "}",
      ].join("\n"),
    );

    const commentsAndCompound = [
      "style card {",
      '  text_color = "white" -- was sky_40 before',
      "  border_color = #fff // fallback for slate_80",
      "  display_target = character_name -- replaces continue_indicator",
      "  animation = tooltip_slide 0.2s ease.in_out_cubic",
      "  background_color = color-mix(in srgb, color.sky_40, slate_80)",
      "}",
    ].join("\n");
    expect(migrateBuiltinNames(commentsAndCompound, { group: "all" }).text).toBe(
      [
        "style card {",
        '  text_color = "white" -- was sky_40 before',
        "  border_color = #fff // fallback for slate_80",
        "  display_target = speakername -- replaces continue_indicator",
        "  animation = tooltipin 0.2s ease.inoutcubic",
        "  background_color = color-mix(in srgb, color.sky40, slate80)",
        "}",
      ].join("\n"),
    );

    const richAndParen = [
      "layout main {",
      '  text "<color=sky_60>Hello</color> <mark=amber_60>world</mark>"',
      "  box #text_color=var(__theme_color_sky_40) #background_color=color-mix(in_srgb,sky_40,white)",
      "}",
      "scene start",
      "  <color=sky_60>Hi</color> <mark=amber_60>there</mark>",
      "end",
    ].join("\n");
    expect(migrateBuiltinNames(richAndParen, { group: "ui" }).text).toBe(
      [
        "layout main {",
        '  text "<color=sky60>Hello</color> <mark=amber60>world</mark>"',
        "  box #text_color=var(__theme_color_sky40) #background_color=color-mix(in_srgb,sky40,white)",
        "}",
        "scene start",
        "  <color=sky60>Hi</color> <mark=amber60>there</mark>",
        "end",
      ].join("\n"),
    );

    const shorthands = [
      "define style.card {",
      '  background_image = "linear-gradient(to right, sky_60, #fff)"',
      '  bg_image = "radial-gradient(slate_80, sky_40)"',
      '  bg = "sky_40"',
      '  shadow_inset = "0 2px 4px slate_80"',
      '  b_color_t = "sky_60"',
      '  b_t = "1px solid slate_30"',
      '  border_x = "1px solid slate_30"',
      '  border_inline_start = "1px solid slate_30"',
      '  border_block_end = "1px solid slate_30"',
      "}",
    ].join("\n");
    expect(migrateBuiltinNames(shorthands, { group: "ui" }).text).toBe(
      [
        "define style.card {",
        '  background_image = "linear-gradient(to right, sky60, #fff)"',
        '  bg_image = "radial-gradient(slate80, sky40)"',
        '  bg = "sky40"',
        '  shadow_inset = "0 2px 4px slate80"',
        '  b_color_t = "sky60"',
        '  b_t = "1px solid slate30"',
        '  border_x = "1px solid slate30"',
        '  border_inline_start = "1px solid slate30"',
        '  border_block_end = "1px solid slate30"',
        "}",
      ].join("\n"),
    );
  });
});
