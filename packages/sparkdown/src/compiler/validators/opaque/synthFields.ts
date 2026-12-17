import type { Tree } from "@lezer/common";
import type { SparkdownDocument } from "../../classes/SparkdownDocument";
import { DiagnosticSeverity } from "../../types/SparkDiagnostic";
import type { SparkProgram } from "../../types/SparkProgram";
import { inheritDefaults } from "../../utils/applyBuiltinDefaults";
import { buildDefinesContext, readProgramDefine } from "../../utils/buildContextFromStory";
import { defineDeclarationAt } from "../../utils/definitionDeclarationAt";
import { defineNodeAt } from "../../utils/definitionFieldSources";
import { getContextEntry } from "../../utils/getContextEntry";
import { LANGUAGE_NAME } from "../../utils/languageName";
import type { PassWorkCounter } from "../../utils/passWork";
import { profile } from "../../utils/profile";
import { asSynthDeclaration, SYNTH_TYPE, type SynthDeclaration } from "../../utils/synthDeclarationAt";
import { defineError, invalidSynth, synthBinding, synthParentBinding, type SynthHost } from "../../utils/synthInspection";

export interface SynthFieldsHost extends SynthHost {
  passWork: PassWorkCounter;
  preludeUri: string;
  runtimeDefines(program: SparkProgram): Parameters<typeof buildDefinesContext>[0] | undefined;
  profilerId: string | undefined;
}

export function checkSynthFields(host: SynthFieldsHost, program: SparkProgram): void {
  const uri = program.uri;
  profile("start", host.profilerId, "validateSynthFields", uri);
  const bindings = program.defineBindings;
  const reachesSynth = (parent: string) => {
    const visited = new Set<string>();
    for (let type: string | undefined = parent; type && !visited.has(type); type = bindings?.get(type)?.parent) {
      if (type === SYNTH_TYPE) return true;
      visited.add(type);
    }
    return false;
  };
  host.passWork.pass("validateSynthFields", "keys").evaluated += bindings?.size ?? 0;
  const sites = [...(bindings?.values() ?? [])].filter(({ parent }) => reachesSynth(parent)).map(({ site }) => site);
  const declarations: { declaration: SynthDeclaration; document: SparkdownDocument; tree: Tree }[] = [];
  for (const site of [program.authoredDefaultSynth, ...sites]) {
    if (!site || site.uri === host.preludeUri) continue;
    const document = host.documents.get(site.uri);
    const tree = host.documents.tree(site.uri);
    const declaration = document && tree ? asSynthDeclaration(defineDeclarationAt(document, tree, site.line), program) : null;
    if (declaration && document && tree && declaration.range.start.line === site.line) {
      declarations.push({ declaration, document, tree });
    }
  }
  const defines = declarations.length > 0 ? host.runtimeDefines(program) : undefined;
  if (defines) {
    const defaults = inheritDefaults(getContextEntry(buildDefinesContext(defines, SYNTH_TYPE), SYNTH_TYPE, "$default"), host.defaults());
    const resolve = (binding: string) => (binding === "$default" ? defaults : readProgramDefine(defines, program, binding, defaults));
    for (const { declaration, document, tree } of declarations) {
      if (defineError(host, declaration, document, program)) continue;
      const binding = synthBinding(declaration, program);
      const synth = binding ? resolve(binding) : undefined;
      const message = synth ? invalidSynth(host, synth) : undefined;
      if (!message) continue;
      const parentBinding = declaration.defaultSynth ? undefined : synthParentBinding(declaration.parent!, program);
      const parentSynth = parentBinding ? resolve(parentBinding) : undefined;
      if (parentSynth && invalidSynth(host, parentSynth) === message) continue;
      const header = defineNodeAt(tree, document, declaration.range.start.line)?.getChild("LuauDefine_begin");
      ((program.diagnostics ??= {})[document.uri] ??= []).push({
        range: header ? document.range(header.from, header.to) : declaration.range,
        severity: DiagnosticSeverity.Error,
        message,
        source: LANGUAGE_NAME,
      });
    }
  }
  profile("end", host.profilerId, "validateSynthFields", uri);
}
