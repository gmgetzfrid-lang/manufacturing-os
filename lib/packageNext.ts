// lib/packageNext.ts - the one main button on a package, by where it stands.
//
// The owner (Dec 18): "the window shows buttons that you think you should
// click but then you scroll and find out that the button you really wanted
// was hiding". The big button used to say Approve on a package with no
// step-out, and File it on one with no form back yet, while the thing to do
// sat below the scroll. This is the one rule for it, used by the builder's
// footer and its steps strip alike, so the two can never disagree.

import type { PackageStatus } from "@/lib/woPackagesCore";

export type NextKind = "review" | "stepout" | "add" | "approve" | "print" | "reprint" | "signed" | "file";
export interface PackageNext {
  kind: NextKind;
  /** The button's words: the job, not "Next". */
  label: string;
  /** One short line under the steps: why this is next. */
  why: string;
}

export interface PackageStands {
  status: PackageStatus;
  /** Scans sent from the field, waiting to be accepted or rejected. */
  waiting: number;
  /** The step-out has something written. */
  stepOut: boolean;
  /** Pages in the contents list (forms, drawings, files; not the cover or the step-out). */
  items: number;
  /** Forms that come back signed, and how many are still blank. */
  forms: number;
  formsOut: number;
  /** Printed, and its pages or step-out changed since: the copy in the field is older than the package. */
  changed?: boolean;
}

/** What to do next on a package, or null when it's filed (nothing left). */
export function packageNext(x: PackageStands): PackageNext | null {
  if (x.status === "filed") return null;
  // Something from the field waits: nothing in the package changes until it's looked at.
  if (x.waiting > 0) return { kind: "review", label: x.waiting === 1 ? "Review the scan" : `Review ${x.waiting} scans`, why: x.waiting === 1 ? "A scan came in from the field. It waits until you accept or reject it." : `${x.waiting} scans came in from the field. They wait until you accept or reject them.` };
  if (x.status === "draft") {
    if (!x.stepOut) return { kind: "stepout", label: "Write the step-out", why: "Page 2 isn't written yet: the job's steps, crew and hours." };
    if (!x.items) return { kind: "add", label: "Add forms and drawings", why: "Nothing is in the package yet but its cover and step-out." };
    return { kind: "approve", label: "Approve", why: "Its cover, step-out and pages are in. Approve it so it can be printed." };
  }
  if (x.status === "approved") return { kind: "print", label: "Print for the field", why: "Approved. Print it so the crew has it." };
  // Printed, then changed: the crew's copy is out of date before anything else.
  if (x.changed) return { kind: "reprint", label: "Print again", why: "It changed after it was printed. Print it again so the crew has it as it stands." };
  // Printed: the forms come back, then it's filed.
  if (x.formsOut > 0) return { kind: "signed", label: "Add a signed copy", why: `${x.forms - x.formsOut} of ${x.forms} form${x.forms === 1 ? "" : "s"} signed back. Scan or upload the rest as they come in.` };
  return { kind: "file", label: "File it", why: x.forms ? `All ${x.forms} form${x.forms === 1 ? " is" : "s are"} signed back. File the finished package.` : "Printed. File the finished package when the job is done." };
}

export interface StripPart {
  id: "cover" | "stepout" | "pages" | "print" | "back";
  /** Two words at most: it has to fit four across a 320 px phone. */
  title: string;
  /** Where it stands, said under it. */
  meta: string;
  done: boolean;
  /** The part the main button is about. */
  here: boolean;
}

/** The package's parts in the order it's built, each with where it stands. */
export function packageStrip(x: PackageStands & { coverDone: boolean; coverWord: string; stepOutWord: string; printedWord: string | null }, next: PackageNext | null): StripPart[] {
  const at = next?.kind;
  const printed = x.status === "issued" || x.status === "filed";
  const parts: StripPart[] = [
    { id: "cover", title: "Cover", meta: x.coverWord, done: x.coverDone, here: false },
    { id: "stepout", title: "Step-out", meta: x.stepOutWord, done: x.stepOut, here: at === "stepout" },
    { id: "pages", title: "Pages", meta: x.items ? `${x.items} in it` : "None yet", done: x.items > 0, here: at === "add" },
    { id: "print", title: x.status === "draft" ? "Approve" : "Print", meta: printed ? (x.printedWord ?? "Printed") : x.status === "approved" ? "Approved, not printed" : "Not approved", done: printed && !x.changed, here: at === "approve" || at === "print" || at === "reprint" },
  ];
  // Once it's out in the field: the forms coming back are the job.
  // ("Signed": one short word, so five parts still fit across a 320 px phone.)
  if (printed && x.forms > 0) parts.push({ id: "back", title: "Signed", meta: `${x.forms - x.formsOut} of ${x.forms} forms`, done: x.formsOut === 0, here: at === "signed" || at === "review" });
  return parts;
}
