// The full-size viewer's code (pdf.js, the markup tools) fetched before it
// is asked for, so opening a drawing does not wait on a download. Called
// when a document is picked or pointed at; once per session, when the
// browser is idle, so it never holds up what is being drawn right now
// (lib/warm).

import { warm } from "@/lib/warm";

export function warmViewer() {
  warm("viewer", () => import("@/components/viewers/FullScreenViewer"));
}
