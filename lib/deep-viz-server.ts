import "server-only";
import { deepResearchData } from "./deep-research-data";
import knowledge from "./deep-knowledge-data.json";
import { buildViz, type RawKnowledge, type VizPayload } from "./deep-viz";

let cached: VizPayload | null = null;
/** Built once per server process; the layout is deterministic. */
export function getViz(): VizPayload {
  cached ??= buildViz(deepResearchData, knowledge as unknown as RawKnowledge);
  return cached;
}
