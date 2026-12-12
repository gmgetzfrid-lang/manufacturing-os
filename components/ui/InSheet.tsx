"use client";

// InSheet: tells a form it is drawn inside a FormSheet (a dialog about
// 470 px wide on a computer), so a row made for the full page width lays
// its boxes out to fit instead of running off the side.

import React from "react";

const InSheetContext = React.createContext(false);

export function InSheet({ children }: { children: React.ReactNode }) {
  return <InSheetContext.Provider value={true}>{children}</InSheetContext.Provider>;
}

export function useInSheet(): boolean {
  return React.useContext(InSheetContext);
}
