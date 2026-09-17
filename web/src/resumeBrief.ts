import type { Scene } from "./tldrawToScene";

const MAX_CHARS = 3_800;

export function buildResumeBrief(scene: Scene, lines: string[]): string {
  const nodes = scene.nodes
    .slice(0, 50)
    .map((n) => `- ${n.label}${n.kind && n.kind !== n.label ? ` [${n.kind}]` : ""}`)
    .join("\n");
  const edges = scene.edges
    .slice(0, 50)
    .map((e) => {
      const from = scene.nodes.find((n) => n.id === e.from)?.label ?? e.from;
      const to = scene.nodes.find((n) => n.id === e.to)?.label ?? e.to;
      return `- ${from} -> ${to}${e.label ? ` (${e.label})` : ""}`;
    })
    .join("\n");
  const talk = lines.slice(-40).join("\n");
  const parts = [
    "The candidate paused to think. Continue the same interview.",
    talk ? `What was said:\n${talk}` : "No transcript yet.",
    nodes ? `Board boxes:\n${nodes}` : "Board was empty of labeled boxes.",
    edges ? `Arrows:\n${edges}` : "",
  ].filter(Boolean);
  let text = parts.join("\n\n");
  if (text.length > MAX_CHARS) text = text.slice(text.length - MAX_CHARS);
  return text;
}
