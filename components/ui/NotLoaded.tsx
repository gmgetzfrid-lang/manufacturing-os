"use client";

// A part of a page whose code can't be fetched (no signal, or a new version
// went up after this page was opened). Thrown, the failure took the whole
// page down to "This view stopped." and Try again threw it again, because a
// failed download stays failed until the page is reloaded. So it is said in
// the part's place, the rest of the page stays up, and the way out is a
// reload. One piece for every part that loads when it is first shown
// (next/dynamic, React.lazy): wrap its loader in orNotLoaded().

import { useEffect, useRef, type ComponentType } from "react";
import { ErrorNote } from "@/components/ui/ErrorNote";
import { appAlert } from "@/components/providers/DialogProvider";

/** In the part's place on the page. */
export function NotLoaded() {
  return <ErrorNote title="This part of the page didn't load." next="Check your connection, then reload the page." onRetry={() => window.location.reload()} retryLabel="Reload the page" />;
}

/** For something that opens over the page (a dialog, a viewer, a form to
 *  fill): said once, and closed by the close it was given. */
export function OverlayNotLoaded({ onClose, onBack }: { onClose?: () => void; onBack?: () => void }) {
  const said = useRef(false);
  useEffect(() => {
    if (said.current) return;
    said.current = true;
    void appAlert({ title: "That didn't open.", message: "Check your connection, then reload the page." });
    (onClose ?? onBack)?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when it is shown
  }, []);
  return null;
}

type Part<P> = { default: ComponentType<P> };
/** A loader that answers with the note when the code can't be fetched. */
export function orNotLoaded<P>(l: () => Promise<Part<P>>, Note: ComponentType<P> = NotLoaded): () => Promise<Part<P>> {
  return () => l().catch(() => ({ default: Note }));
}
