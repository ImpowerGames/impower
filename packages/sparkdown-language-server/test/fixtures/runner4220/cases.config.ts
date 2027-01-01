import packageConfig from "../../../vitest.config";

export default {
  ...packageConfig,
  test: { ...packageConfig.test, include: ["test/fixtures/runner4220/*.case.ts"] },
};
