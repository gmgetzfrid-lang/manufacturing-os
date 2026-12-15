// lib/siteFacts.ts: which copy of the app is answering, and when it was
// built. Pure: it only reads the variables it is handed.
//
// The build's own stamp is the one thing a caller has to hand in by name:
// Next writes a next.config `env` value into the code only where the words
// process.env.BUILD_TIME stand in full, and never puts it in process.env at
// run time. So a caller spells it out (lib/storageUsage does):
//   siteFacts({ ...process.env, BUILD_TIME: process.env.BUILD_TIME })
//
// Why it exists: Vercel runs more than one copy of the app (the live site
// and a preview of each branch) and keeps a variable only for the
// environments chosen on it. A key saved for Production never reaches a
// preview, and a key saved after a copy was built isn't in that copy until
// it is deployed again. Neither showed anywhere, so "Not connected" read as
// "the app ignores my key" (he, on the preview: "the app still doesnt
// register anything from the new api keys"). The Storage page now says
// which copy this is, when it was built, and what that means for a saved
// key (siteNote in lib/storageLimits).
//
// Read from Vercel's docs on Dec 15, 2026 (environment-variables,
// system-environment-variables, managing-deployments): VERCEL_ENV is
// production, preview or development, at build and at run time; "Changes
// to environment variables are not applied to previous deployments, they
// only apply to new deployments"; "Preview deployments use the variables
// you scope to the Preview environment"; VERCEL_GIT_COMMIT_REF is "the git
// branch of the commit the deployment was triggered by", at build and at
// run time. No Vercel variable gives the time a deployment was made, so the
// build stamps its own (next.config.ts).

/** As Vercel names the three environments. */
export type SiteKind = "production" | "preview" | "development";

export interface SiteFacts {
  /** Which copy this is: as Vercel says, or "development" for a copy run
   *  on someone's own computer. Null for any other host. */
  kind: SiteKind | null;
  /** The branch this copy was built from, when Vercel says it (a preview's
   *  redeploy step names it: Preview holds every branch's deployments). */
  branch: string | null;
  /** When this copy was built (ISO), or null when the build didn't say. */
  builtAt: string | null;
  /** The live site's host, when it is set or Vercel says it (a preview
   *  links to it). */
  liveHost: string | null;
  /** Variables this copy has under a name close to one the app reads, by
   *  the name the app reads. Names only, never a value. */
  near: Record<string, string[]>;
}

/** The two variables the hosting reads take their tokens from. */
export const TOKEN_VARS = ["SUPABASE_ACCESS_TOKEN", "CLOUDFLARE_API_TOKEN"] as const;

/** A name someone would give a variable: words of letters and digits
 *  joined by _. A token saved in the Name box by mistake is one long run,
 *  so it never passes, and is never shown. */
const NAME = /^[A-Za-z][A-Za-z0-9]{0,15}(_[A-Za-z0-9]{1,16}){0,6}$/;

/** How many letters differ, up to `max` (more comes back as max + 1). */
function lettersApart(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let least = i;
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      least = Math.min(least, row[j]);
    }
    if (least > max) return max + 1;
    prev = row;
  }
  return prev[b.length];
}

/** The names in `names` that look like a try at `wanted`: the same name in
 *  another letter case or a letter or two off, or the provider's name with
 *  "token" in it (SUPABASE_TOKEN, CF_API_TOKEN, CLOUDFLARE_API_KEY). Never
 *  `wanted` itself, and never another variable the app reads under its own
 *  name. At most three, in name order. */
export function nearNames(wanted: (typeof TOKEN_VARS)[number], names: string[]): string[] {
  const out: string[] = [];
  for (const name of names) {
    if (name === wanted || !NAME.test(name)) continue;
    const up = name.toUpperCase().replace(/^NEXT_PUBLIC_/, "");
    const words = new Set(up.split("_"));
    const has = (...w: string[]) => w.some((x) => words.has(x));
    const close = lettersApart(up, wanted, 2) <= 2;
    const meant = wanted === "SUPABASE_ACCESS_TOKEN"
      // Not the project's own keys (service role, anon, JWT secret).
      ? has("SUPABASE", "SUPA") && (has("TOKEN", "PAT") || (has("ACCESS") && !has("SERVICE", "ROLE")))
      // Not the R2 keys (R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_ACCOUNT_ID).
      : (has("CLOUDFLARE", "CF") && (has("TOKEN") || (has("API") && has("KEY")))) || (has("R2") && has("TOKEN"));
    if (close || meant) out.push(name);
  }
  return out.sort().slice(0, 3);
}

/** Which copy of the app this is, from the variables Vercel and the build
 *  set. Never a secret: a kind, a time, a host and variable names. */
export function siteFacts(env: Record<string, string | undefined> = process.env): SiteFacts {
  const v = (env.VERCEL_ENV ?? "").trim().toLowerCase();
  // A copy started for development is somebody's own computer: it reads
  // .env.local, and none of the Vercel steps apply to it. That wins over
  // VERCEL_ENV, which `vercel env pull` writes into .env.local as whatever
  // environment was pulled; on Vercel itself NODE_ENV is never development.
  const kind: SiteKind | null = env.NODE_ENV === "development" ? "development"
    : v === "production" || v === "preview" || v === "development" ? v : null;
  const branch = (env.VERCEL_GIT_COMMIT_REF ?? "").trim();
  const built = (env.BUILD_TIME ?? "").trim();
  // The live site's address, found the way the rest of the app finds it
  // (lib/publicOrigin, lib/emailUrl): the one set for it, else Vercel's.
  // The first of the two that is a real host, so a set address that isn't
  // one (a localhost line left in) doesn't hide Vercel's good one.
  const isHost = (h: string) => /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(h);
  const host = [env.NEXT_PUBLIC_SITE_URL, env.VERCEL_PROJECT_PRODUCTION_URL]
    .map((u) => (u ?? "").trim().replace(/^https?:\/\//, "").replace(/\/.*$/, ""))
    .find(isHost) ?? "";
  const names = Object.keys(env);
  const near: Record<string, string[]> = {};
  for (const wanted of TOKEN_VARS) {
    // Only where the app's own name holds nothing: with the right variable
    // in place, a second one beside it is nobody's problem.
    if ((env[wanted] ?? "").trim()) continue;
    const found = nearNames(wanted, names);
    if (found.length) near[wanted] = found;
  }
  return {
    kind,
    // A branch name as git allows it and no more: it goes into a sentence.
    branch: /^[A-Za-z0-9][A-Za-z0-9._/-]{0,99}$/.test(branch) ? branch : null,
    builtAt: built && !Number.isNaN(Date.parse(built)) ? new Date(built).toISOString() : null,
    liveHost: host ? host.toLowerCase() : null,
    near,
  };
}
