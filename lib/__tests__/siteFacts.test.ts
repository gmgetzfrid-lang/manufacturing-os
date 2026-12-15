// Which copy of the app is answering (the live site or a preview), when it
// was built, and whether a key sits in Vercel under a name the app doesn't
// read. Names only: nothing here may ever show a value.

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { siteFacts, nearNames, TOKEN_VARS } from "../siteFacts";

// A made-up value in a token's shape. Not a real token.
const TOKEN = `sbp_${"0f".repeat(20)}`;

describe("siteFacts", () => {
  it("reads the kind Vercel gives, and nothing else as a kind", () => {
    expect(siteFacts({ VERCEL_ENV: "production" }).kind).toBe("production");
    expect(siteFacts({ VERCEL_ENV: " Preview " }).kind).toBe("preview");
    expect(siteFacts({ VERCEL_ENV: "development" }).kind).toBe("development");
    expect(siteFacts({ VERCEL_ENV: "staging" }).kind).toBeNull();
    expect(siteFacts({}).kind).toBeNull();
  });

  it("off Vercel, a copy started for development is a local copy; any other is unknown", () => {
    expect(siteFacts({ NODE_ENV: "development" }).kind).toBe("development");
    expect(siteFacts({ NODE_ENV: "production" }).kind).toBeNull();
    expect(siteFacts({ NODE_ENV: "test" }).kind).toBeNull();
    // A copy started for development is local whatever VERCEL_ENV says: "vercel env pull"
    // writes VERCEL_ENV into .env.local, and on Vercel NODE_ENV is never development.
    expect(siteFacts({ NODE_ENV: "development", VERCEL_ENV: "preview" }).kind).toBe("development");
    expect(siteFacts({ NODE_ENV: "development", VERCEL_ENV: "production" }).kind).toBe("development");
    expect(siteFacts({ NODE_ENV: "production", VERCEL_ENV: "production" }).kind).toBe("production");
    expect(siteFacts({ NODE_ENV: "production", VERCEL_ENV: "preview" }).kind).toBe("preview");
  });

  it("the branch is a branch name or nothing: it goes into a sentence", () => {
    expect(siteFacts({ VERCEL_GIT_COMMIT_REF: "feature/new-thing" }).branch).toBe("feature/new-thing");
    expect(siteFacts({ VERCEL_GIT_COMMIT_REF: " release-1.2_x " }).branch).toBe("release-1.2_x");
    for (const bad of ["", "   ", "x <b>y</b>", "a b", "-rf", "/lead", "x;rm", "x\ny", `a${"b".repeat(100)}`]) {
      expect(siteFacts({ VERCEL_GIT_COMMIT_REF: bad }).branch, bad).toBeNull();
    }
    expect(siteFacts({}).branch).toBeNull();
  });

  it("the build time is a real time or nothing", () => {
    expect(siteFacts({ BUILD_TIME: "2026-12-15T16:38:36.000Z" }).builtAt).toBe("2026-12-15T16:38:36.000Z");
    expect(siteFacts({ BUILD_TIME: "2026-12-15T08:38:36-08:00" }).builtAt).toBe("2026-12-15T16:38:36.000Z");
    expect(siteFacts({ BUILD_TIME: "soon" }).builtAt).toBeNull();
    expect(siteFacts({ BUILD_TIME: "" }).builtAt).toBeNull();
    expect(siteFacts({}).builtAt).toBeNull();
  });

  it("the live site's host is a host or nothing", () => {
    expect(siteFacts({ VERCEL_PROJECT_PRODUCTION_URL: "app.example.com" }).liveHost).toBe("app.example.com");
    expect(siteFacts({ VERCEL_PROJECT_PRODUCTION_URL: "https://App.Example.com/path" }).liveHost).toBe("app.example.com");
    expect(siteFacts({ VERCEL_PROJECT_PRODUCTION_URL: "javascript:alert(1)" }).liveHost).toBeNull();
    expect(siteFacts({ VERCEL_PROJECT_PRODUCTION_URL: "app.example.com?x=<script>" }).liveHost).toBeNull();
    expect(siteFacts({ VERCEL_PROJECT_PRODUCTION_URL: "http://app.example.com" }).liveHost).toBe("app.example.com");
    // The address set for the app comes first, as everywhere else in the app (lib/publicOrigin).
    expect(siteFacts({ NEXT_PUBLIC_SITE_URL: "https://plant.example.com/", VERCEL_PROJECT_PRODUCTION_URL: "project.example.com" }).liveHost).toBe("plant.example.com");
    expect(siteFacts({ NEXT_PUBLIC_SITE_URL: "  ", VERCEL_PROJECT_PRODUCTION_URL: "project.example.com" }).liveHost).toBe("project.example.com");
    expect(siteFacts({ NEXT_PUBLIC_SITE_URL: "not a host" }).liveHost).toBeNull();
    // A set address that isn't a real host doesn't hide Vercel's good one.
    expect(siteFacts({ NEXT_PUBLIC_SITE_URL: "http://localhost:3000", VERCEL_PROJECT_PRODUCTION_URL: "project.example.com" }).liveHost).toBe("project.example.com");
    expect(siteFacts({ NEXT_PUBLIC_SITE_URL: "not a host", VERCEL_PROJECT_PRODUCTION_URL: "project.example.com" }).liveHost).toBe("project.example.com");
    // The whole value has to be a host: nothing before it, nothing after it.
    for (const bad of ["x@app.example.com", "a b.example.com", "localhost", "localhost:3000", "app.example.com:8080", ".com", "app.example.c"]) {
      expect(siteFacts({ VERCEL_PROJECT_PRODUCTION_URL: bad }).liveHost, bad).toBeNull();
    }
    expect(siteFacts({}).liveHost).toBeNull();
  });

  it("looks for a near name only where the app's own name holds nothing", () => {
    expect(siteFacts({ SUPABASE_TOKEN: TOKEN }).near).toEqual({ SUPABASE_ACCESS_TOKEN: ["SUPABASE_TOKEN"] });
    expect(siteFacts({ SUPABASE_TOKEN: TOKEN, SUPABASE_ACCESS_TOKEN: "   " }).near).toEqual({ SUPABASE_ACCESS_TOKEN: ["SUPABASE_TOKEN"] });
    expect(siteFacts({ SUPABASE_TOKEN: TOKEN, SUPABASE_ACCESS_TOKEN: TOKEN }).near).toEqual({});
    expect(siteFacts({ CF_API_TOKEN: "x", SUPABASE_ACCESS_TOKEN: TOKEN }).near).toEqual({ CLOUDFLARE_API_TOKEN: ["CF_API_TOKEN"] });
  });

  it("never carries a value, whatever is saved", () => {
    const env = { SUPABASE_TOKEN: TOKEN, CLOUDFLARE_TOKEN: `cfut_${"Ab1".repeat(14)}`, VERCEL_ENV: "preview", BUILD_TIME: "2026-12-15T16:38:36Z", VERCEL_PROJECT_PRODUCTION_URL: "app.example.com" };
    const out = JSON.stringify(siteFacts(env));
    expect(out).not.toContain(TOKEN);
    expect(out).not.toContain("0f0f0f");
    expect(out).not.toContain("Ab1Ab1");
  });
});

describe("nearNames", () => {
  it("finds the same name in another case or a letter or two off", () => {
    expect(nearNames("SUPABASE_ACCESS_TOKEN", ["supabase_access_token"])).toEqual(["supabase_access_token"]);
    expect(nearNames("SUPABASE_ACCESS_TOKEN", ["SUPABASE_ACCES_TOKEN", "SUPBASE_ACCESS_TOKEN", "SUPABASE_ACCESS_TOKENS"]))
      .toEqual(["SUPABASE_ACCESS_TOKENS", "SUPABASE_ACCES_TOKEN", "SUPBASE_ACCESS_TOKEN"]);
    expect(nearNames("CLOUDFLARE_API_TOKEN", ["CLOUDFARE_API_TOKEN", "Cloudflare_Api_Token"])).toEqual(["CLOUDFARE_API_TOKEN", "Cloudflare_Api_Token"]);
  });

  it("two letters off is a near miss, three is another name", () => {
    // Names the word rules don't catch, so only the spelling is judged.
    expect(nearNames("SUPABASE_ACCESS_TOKEN", ["SUPABXXE_ACCESS_TOKEN"])).toEqual(["SUPABXXE_ACCESS_TOKEN"]);
    expect(nearNames("SUPABASE_ACCESS_TOKEN", ["SUPXXXSE_ACCESS_TOKEN"])).toEqual([]);
    expect(nearNames("CLOUDFLARE_API_TOKEN", ["CLOUDFLXXE_API_TOKEN"])).toEqual(["CLOUDFLXXE_API_TOKEN"]);
    expect(nearNames("CLOUDFLARE_API_TOKEN", ["CLOUDXXXRE_API_TOKEN"])).toEqual([]);
    // Two letters short or long counts the same.
    expect(nearNames("CLOUDFLARE_API_TOKEN", ["CLOUDFLA_API_TOKEN", "CLOUDFLAREXX_API_TOKEN"])).toEqual(["CLOUDFLAREXX_API_TOKEN", "CLOUDFLA_API_TOKEN"]);
    expect(nearNames("CLOUDFLARE_API_TOKEN", ["CLOUDFL_API_TOKEN", "CLOUDFLAREXXX_API_TOKEN"])).toEqual([]);
  });

  it("each word rule finds its name alone, and stops at the app's other secrets", () => {
    for (const name of ["SUPA_TOKEN", "SUPABASE_PAT", "SUPABASE_ACCESS_KEY", "SUPABASE_MGMT_TOKEN", "NEXT_PUBLIC_SUPABASE_TOKEN"]) {
      expect(nearNames("SUPABASE_ACCESS_TOKEN", [name]), name).toEqual([name]);
      expect(nearNames("CLOUDFLARE_API_TOKEN", [name]), name).toEqual([]);
    }
    for (const name of ["SUPABASE_SERVICE_ACCESS_KEY", "SUPABASE_ROLE_ACCESS", "SUPABASE_KEY", "SUPABASE_DB_PASSWORD", "TOKEN", "ACCESS_TOKEN", "PAT"]) {
      expect(nearNames("SUPABASE_ACCESS_TOKEN", [name]), name).toEqual([]);
    }
    for (const name of ["CF_API_TOKEN", "CF_TOKEN", "CLOUDFLARE_TOKEN", "CLOUDFLARE_API_KEY", "CF_API_KEY", "R2_TOKEN", "R2_API_TOKEN", "NEXT_PUBLIC_CF_TOKEN"]) {
      expect(nearNames("CLOUDFLARE_API_TOKEN", [name]), name).toEqual([name]);
      expect(nearNames("SUPABASE_ACCESS_TOKEN", [name]), name).toEqual([]);
    }
    for (const name of ["CF_KEY", "R2_API_KEY", "CLOUDFLARE_ZONE_ID", "CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_API_BASE", "API_TOKEN", "R2"]) {
      expect(nearNames("CLOUDFLARE_API_TOKEN", [name]), name).toEqual([]);
    }
  });

  it("no variable the app's own example file names is a near miss", () => {
    // Names only, from the file every setup starts with (set or commented out).
    const names = [...readFileSync(join(process.cwd(), ".env.example"), "utf8").matchAll(/^#?\s*([A-Z][A-Z0-9_]*)=/gm)].map((m) => m[1]);
    expect(names).toEqual(expect.arrayContaining([...TOKEN_VARS, "SUPABASE_SERVICE_ROLE_KEY", "R2_SECRET_ACCESS_KEY"]));
    for (const wanted of TOKEN_VARS) expect(nearNames(wanted, names), wanted).toEqual([]);
    // So a copy set up from that file, with both tokens left empty, points at nothing.
    expect(siteFacts(Object.fromEntries(names.map((n) => [n, TOKEN_VARS.includes(n as (typeof TOKEN_VARS)[number]) ? "" : "x"]))).near).toEqual({});
  });

  it("finds the provider's name with token in it", () => {
    expect(nearNames("SUPABASE_ACCESS_TOKEN", ["SUPABASE_TOKEN", "SUPABASE_PAT", "SUPABASE_ACCESS_KEY", "NEXT_PUBLIC_SUPABASE_ACCESS_TOKEN"]))
      .toEqual(["NEXT_PUBLIC_SUPABASE_ACCESS_TOKEN", "SUPABASE_ACCESS_KEY", "SUPABASE_PAT"]);
    expect(nearNames("CLOUDFLARE_API_TOKEN", ["CF_API_TOKEN", "CLOUDFLARE_TOKEN", "CLOUDFLARE_API_KEY", "R2_API_TOKEN"]))
      .toEqual(["CF_API_TOKEN", "CLOUDFLARE_API_KEY", "CLOUDFLARE_TOKEN"]);
    expect(nearNames("CLOUDFLARE_API_TOKEN", ["R2_TOKEN"])).toEqual(["R2_TOKEN"]);
  });

  it("is never the name itself, and never one of the app's other variables", () => {
    const own = [
      "SUPABASE_ACCESS_TOKEN", "CLOUDFLARE_API_TOKEN", "SUPABASE_SERVICE_ROLE_KEY", "NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_ANON_KEY",
      "SUPABASE_URL", "SUPABASE_PROJECT_REF", "SUPABASE_JWT_SECRET", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_ACCOUNT_ID", "R2_BUCKET",
      "VERCEL_ENV", "CRON_SECRET", "PATH", "HOME", "NODE_ENV", "CLOUDFLARE_API_BASE", "ACCESS_TOKEN",
    ];
    expect(nearNames("SUPABASE_ACCESS_TOKEN", own)).toEqual([]);
    expect(nearNames("CLOUDFLARE_API_TOKEN", own)).toEqual([]);
  });

  it("never shows a token that was saved in the Name box", () => {
    // Each of these is a legal variable name in Vercel.
    const asNames = [TOKEN, `SUPABASE_ACCESS_TOKEN_${TOKEN}`, `cfut_${"Ab1".repeat(14)}`, `SUPABASE_${"a".repeat(40)}_TOKEN`];
    expect(nearNames("SUPABASE_ACCESS_TOKEN", asNames)).toEqual([]);
    expect(nearNames("CLOUDFLARE_API_TOKEN", asNames)).toEqual([]);
  });

  it("stops at three names", () => {
    expect(nearNames("SUPABASE_ACCESS_TOKEN", ["SUPABASE_TOKEN", "SUPABASE_PAT", "SUPABASE_TOKEN_2", "SUPABASE_API_TOKEN", "SUPA_TOKEN"])).toHaveLength(3);
  });
});
