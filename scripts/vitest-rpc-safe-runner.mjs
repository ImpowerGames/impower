import { VitestTestRunner } from "vitest/runners";
import { rpcSafeRunner } from "./vitest-rpc-safe-runner-base.mjs";

export default rpcSafeRunner(VitestTestRunner);
