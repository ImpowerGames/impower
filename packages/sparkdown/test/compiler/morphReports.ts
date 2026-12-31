import coverage from "../../src/compiler/morph/morphCoverageWarnings.diagnostics";
import inheritance from "../../src/compiler/morph/morphInheritance.diagnostics";
import parents from "../../src/compiler/morph/collectMorphDiagnostics.diagnostics";
import schema from "../../src/compiler/morph/morphSchema.diagnostics";
import rules from "../../src/compiler/morph/morphValidationRules.diagnostics";
import morphs from "../../src/compiler/morph/validateMorph.diagnostics";
import bodies from "../../src/compiler/morph/validateMorphBody.diagnostics";
import effective from "../../src/compiler/morph/validateMorphEffective.diagnostics";
import poseStates from "../../src/compiler/syntax/morphPoseStates.diagnostics";
import motion from "../../src/morph/motion.diagnostics";

const MORPH_CODES: ReadonlySet<string> = new Set(
  [bodies, coverage, effective, inheritance, morphs, motion, parents, poseStates, rules, schema].flatMap((table) => Object.keys(table)),
);

export const isMorphReport = ({ code }: { code?: unknown }): boolean => code === "keyframe-position-out-of-range" || MORPH_CODES.has(String(code));
