// The document scanner (camera, page finding, flattening: about 40 KB of
// picture code), loaded when someone scans, not with the page that offers
// it. warmScanner() fetches it ahead while the browser is idle, so the tap
// on Scan opens at once.

import { warm } from "@/lib/warm";

// The page gets a stand-in that fetches the code, says "Opening the camera"
// when that takes a moment, and says so when it doesn't come
// (components/scan/ScannerLoader).
export { default as DocScanner } from "@/components/scan/ScannerLoader";

export function warmScanner(): void {
  warm("scanner", () => import("@/components/scan/DocScanner"));
}
