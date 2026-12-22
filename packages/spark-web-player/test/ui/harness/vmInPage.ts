import { VM_SETTING } from "@impower/sparkdown/test/vmUnderTest";

export const VM_IN_PAGE = { [`process.env.${VM_SETTING}`]: JSON.stringify(process.env[VM_SETTING] ?? "") };
