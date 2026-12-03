"use client";

// Home. Today first (components/home/TodayHome): what needs you as one
// ring and the one thing to do first, then the next ones, Ask, setup,
// your projects, the team and the documents to jump back into.
// ?view=widgets is the customizable widget grid (add, arrange, resize,
// settings), one tap away from Today.

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import DashboardGrid from "@/components/dashboard/DashboardGrid";
import TodayHome from "@/components/home/TodayHome";

function HomeView() {
  const view = useSearchParams()?.get("view");
  return view === "widgets" ? <DashboardGrid /> : <TodayHome />;
}

export default function DashboardPage() {
  return (
    <Suspense fallback={null}>
      <HomeView />
    </Suspense>
  );
}
