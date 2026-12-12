"use client";

// The scanner's code comes when someone scans (components/scan/lazy). On
// site signal that can take a few seconds, or not come at all. This stands
// in for the scanner until it has come: after a moment it says the camera
// is opening, and when the code doesn't come it says so, with Try again, in
// place of a tap that looks dead or a page that stops.

import React from "react";
import dynamic from "next/dynamic";
import { Modal, ModalBody } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { Spinner } from "@/components/ui/Spinner";
import type { DocScannerProps } from "@/components/scan/DocScanner";

const Scanner = dynamic(() => import("@/components/scan/DocScanner"), { ssr: false });

export default function ScannerLoader(props: DocScannerProps): React.JSX.Element | null {
  const { open, onClose } = props;
  // "coming" until the code is here (at once when it was fetched ahead);
  // "failed" when it didn't come.
  const [code, setCode] = React.useState<"coming" | "here" | "failed">("coming");
  // Said only when it takes a moment: fetched ahead it is there at once, and
  // a layer would only flash.
  const [slow, setSlow] = React.useState(false);
  React.useEffect(() => {
    if (!open || code !== "coming") return;
    let alive = true;
    const t = window.setTimeout(() => { if (alive) setSlow(true); }, 300);
    import("@/components/scan/DocScanner").then(
      () => { if (alive) setCode("here"); },
      () => { if (alive) setCode("failed"); },
    );
    return () => { alive = false; window.clearTimeout(t); };
  }, [open, code]);

  if (!open) return null;
  if (code === "here") return <Scanner {...props} />;
  if (code === "coming" && !slow) return null;
  return (
    <Modal onClose={onClose} size="sm" zIndex={450} label={code === "failed" ? "The scanner did not open" : props.firstFile ? "Opening the scanner" : "Opening the camera"}>
      <ModalBody className="grid gap-3">
        {code === "failed" ? (
          <>
            <p role="alert" className="text-reading text-[var(--color-text)]">Could not open the scanner. Check the signal and try again.</p>
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="secondary" onClick={onClose}>Close</Button>
              <Button onClick={() => setCode("coming")}>Try again</Button>
            </div>
          </>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p role="status" className="flex items-center gap-2 text-reading text-[var(--color-text)]"><Spinner size="sm" className="shrink-0" />{props.firstFile ? "Opening the scanner" : "Opening the camera"}</p>
            <Button variant="secondary" onClick={onClose}>Cancel</Button>
          </div>
        )}
      </ModalBody>
    </Modal>
  );
}
