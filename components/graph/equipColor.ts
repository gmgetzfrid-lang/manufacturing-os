// What a piece of equipment is, as every map draws it: its symbol from its
// type ("Pumps", "Towers / Columns"), and its type's color (graphTheme
// EQUIP). The same reading as the site map (lib/estate3d), so a pump is the
// pump's blue on Home, on the Full map and in their lists.

import type { GraphNode } from "@/lib/orgGraph";
import { categoryOf } from "@/lib/estateTree";
import { iconForCategory, type MapIcon } from "@/components/graph/mapSymbols";
import { markHex, nodeColorFor } from "@/components/graph/graphTheme";

type Rec = Pick<GraphNode, "type" | "label" | "sub" | "category">;

/** A piece of equipment's symbol, from its type. */
export function equipIconOf(n: Pick<GraphNode, "label" | "sub" | "category">): MapIcon {
  return iconForCategory(categoryOf(n.label, n.sub, n.category));
}

/** A record's fill on a map: equipment in its type's color, the rest in
 *  their kind's (graphTheme KIND). */
export function graphNodeColor(n: Rec, dark: boolean): string {
  return n.type === "asset" ? markHex("asset", equipIconOf(n), dark) : nodeColorFor(n.type, dark);
}
