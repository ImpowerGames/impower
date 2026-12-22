import Ajv2020 from "ajv/dist/2020";
import marksSchema from "../../../../corpus/schema/case.schema.json";
import exemptionSchema from "../../../../corpus/schema/exemption.schema.json";
import recordSchema from "../../../../corpus/schema/record.schema.json";
import stepsSchema from "../../../../corpus/schema/steps.schema.json";
import unrecordedSchema from "../../../../corpus/schema/unrecorded.schema.json";
import valueSchema from "../../../../corpus/schema/value.schema.json";
import vmTieSchema from "../../../../corpus/schema/vm-tie.schema.json";
import type { CaseMarks, Exemption, Step, StepRecord, UnrecordedTest, VmTie } from "./caseFormat";

const ajv = new Ajv2020({ allowUnionTypes: true, strictTypes: false, strictTuples: false }).addSchema(valueSchema);

const checker = <T>(schema: object, what: string) => {
  const validate = ajv.compile(schema);
  return (value: unknown, where: string): T => {
    if (!validate(value)) {
      throw new Error(`${where} is not ${what}: ${ajv.errorsText(validate.errors)}.`);
    }
    return value as T;
  };
};

export const checkedMarks = checker<CaseMarks>(marksSchema, "the marks of a corpus case");

export const checkedSteps = checker<readonly Step[]>(stepsSchema, "the steps of a corpus case");

export const checkedRecord = checker<StepRecord>(recordSchema, "an expected record of a corpus case");

export const checkedExemption = checker<Exemption>(exemptionSchema, "an exemption of the corpus");

export const checkedUnrecorded = checker<UnrecordedTest>(unrecordedSchema, "a line of the list of unrecorded tests");

export const checkedVmTie = checker<VmTie>(vmTieSchema, "a line of the list of tests tied to the TypeScript VM");
