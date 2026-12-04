// The nightly storage notice never calls a paid plan "critical" against the
// free plan's number: with no plan limits set, it says what it measured and
// asks for the real limit.

import { describe, it, expect } from "vitest";
import { platformAlerts } from "../storageUsage";

const MiB = 1024 * 1024;
const GiB = 1024 * MiB;
const r2ok = { bytes: 2 * GiB, objects: 900, truncated: false, segments: [], newest: null, limitBytes: 10 * GiB, pct: 20, band: "ok" as const };

describe("platformAlerts", () => {
  it("with no plan set, asks for the real limit instead of raising an alarm", () => {
    const [a, ...more] = platformAlerts({
      r2: r2ok,
      db: { bytes: 1452 * MiB, limitBytes: 500 * MiB, pct: 290, band: "crit" },
      limitsSource: "default",
    });
    expect(more).toHaveLength(0);
    expect(a.key).toBe("platform_db");
    expect(a.title).toBe("Database: 1,452 MB. Set your plan's limit");
    expect(a.title).not.toMatch(/critical|%/);
    expect(a.body).toContain("doesn't know your Supabase plan");
    expect(a.body).toContain("Admin → Storage → Hosting plan limits");
  });

  it("with the plan set, over its limit is critical and says over", () => {
    const [a] = platformAlerts({
      r2: r2ok,
      db: { bytes: 9 * GiB, limitBytes: 8 * GiB, pct: 113, band: "crit" },
      limitsSource: "settings",
    });
    expect(a.title).toBe("Database critical - 113% of plan");
    expect(a.body).toContain("9,216 MB of the plan's 8,192 MB. Over the plan's limit");
  });

  it("with the plan set and room left, sends nothing", () => {
    expect(platformAlerts({
      r2: r2ok,
      db: { bytes: 1452 * MiB, limitBytes: 8 * GiB, pct: 18, band: "ok" },
      limitsSource: "settings",
    })).toEqual([]);
  });
});
