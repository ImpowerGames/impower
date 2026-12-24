const refusedProjectDirectories = new Set(["node_modules", "dist"]);

export function isRefusedProjectDirectory(name) {
  return refusedProjectDirectories.has(name.toLowerCase());
}
