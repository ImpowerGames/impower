import { VitestTestRunner } from "vitest/runners";
import { rpcSafeRunner } from "../../scripts/vitest-rpc-safe-runner-base.mjs";

export default rpcSafeRunner(VitestTestRunner);
