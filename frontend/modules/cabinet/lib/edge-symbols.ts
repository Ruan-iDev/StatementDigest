/** Marks the floor can put on a cut edge. The same set is used for timber and stone. */

export const EDGE_SYMBOLS = [
  { id: "polish", label: "Polish", mark: "P", color: "#1d4ed8" },
  { id: "arris", label: "Arris", mark: "A", color: "#0f766e" },
  { id: "bullnose", label: "Bullnose", mark: "B", color: "#7c3aed" },
  { id: "mitre", label: "Mitre", mark: "M", color: "#c2410c" },
  { id: "join", label: "Join", mark: "J", color: "#a16207" },
  { id: "saw", label: "Saw", mark: "S", color: "#334155" },
  { id: "edge", label: "Edge band", mark: "E", color: "#be123c" },
  { id: "profile", label: "Profile", mark: "R", color: "#0e7490" },
] as const;

export type EdgeSymbolId = (typeof EDGE_SYMBOLS)[number]["id"];

export function symbolOf(id: string) {
  return EDGE_SYMBOLS.find((item) => item.id === id) ?? null;
}
