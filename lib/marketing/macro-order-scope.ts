// Macroalgae Farms opted into forward-only recovery plus one prior order,
// #1463. This is an import boundary, not a campaign attribution override.
export const macroOrderStart = Date.parse("2026-12-15T19:20:37Z");
const forwardFrom = Date.parse("2026-12-15T19:35:00Z");

export function inMacroOrderScope(id: string, createdAt: number) {
  return createdAt >= forwardFrom || (id === "7511461822723" && createdAt >= macroOrderStart);
}
