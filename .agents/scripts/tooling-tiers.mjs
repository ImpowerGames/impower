export const DRIVER_TEST_PREFIXES = [".agents/test/skills/clean-worktrees/", ".agents/test/skills/drive-vscode-web/", ".agents/test/skills/drive-web-editor/", ".agents/test/scripts/"];

export const tierOf = (file) => (DRIVER_TEST_PREFIXES.some((prefix) => file.startsWith(prefix)) ? "drivers" : "skills");
