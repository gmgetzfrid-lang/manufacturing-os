// lib/orFilter.ts — "any of these columns contains the typed text", safe for
// PostgREST's .or() syntax.
//
// Inside .or() a comma, a dot, a colon or a parenthesis is syntax: searching
// "EP 5-3-10 (A)" or "Smith, J" unquoted is a 400. PostgREST's rule is to
// double-quote such values, escaping " and \ inside with a backslash.

import { tagPattern } from "@/lib/fuzzySearch";

const quoted = (value: string) => `"${value.replace(/[\\"]/g, (m) => `\\${m}`)}"`;

export function orIlike(columns: string[], term: string): string {
  const like = quoted(`%${term}%`);
  return columns.map((c) => `${c}.ilike.${like}`).join(",");
}

/** Any of these columns starts with the typed text. */
export function orStartsWith(columns: string[], term: string): string {
  const like = quoted(`${term}%`);
  return columns.map((c) => `${c}.ilike.${like}`).join(",");
}

/** Any of these columns holds the tag that was typed, however it's written
 *  there ("v4" finds "V-4", "V 4" and "V-04", and not V-41 or "Rev 4";
 *  lib/fuzzySearch tagPattern). Null when no tag was typed. */
export function orTag(columns: string[], term: string): string | null {
  const re = tagPattern(term);
  if (!re) return null;
  const match = quoted(re);
  return columns.map((c) => `${c}.imatch.${match}`).join(",");
}

/** orIlike for text a person typed to search by: everything the plain
 *  "contains" found is still found, and a tag in it is also found however
 *  it's written in the database. Every search of typed text that the
 *  database runs over names, numbers or titles goes through this, so a tag
 *  typed without its dash is never a miss in one box and a hit in the next. */
export function orTyped(columns: string[], term: string): string {
  const tag = orTag(columns, term);
  return tag ? `${orIlike(columns, term)},${tag}` : orIlike(columns, term);
}

/** What a typed search asks the database when the read is capped, as
 *  separate reads: the tag however it's written (when a tag was typed),
 *  then the text as typed. */
export const typedFilters = (columns: string[], term: string): Array<string | null> => [orTag(columns, term), orIlike(columns, term)];

/** One read per filter, each with its own cap, joined into one list (the
 *  first filter's rows first, a row once). A tag's rows and the rows that
 *  only hold the letters typed ("Rev4" for "v4", E-101 to E-109 for "e-10")
 *  must not share one capped read: the loose rows can fill it before the
 *  tag's own rows are reached. `read` must build a new query each time it's
 *  called. A read that fails gives no rows. */
export async function readEach<T extends { id: unknown }>(filters: Array<string | null>, read: (filter: string) => PromiseLike<{ data: unknown }>): Promise<T[]> {
  const lists = await Promise.all(filters.filter((f): f is string => !!f).map((f) => read(f)));
  const out = new Map<string, T>();
  for (const { data } of lists) for (const r of (Array.isArray(data) ? data : []) as T[]) if (!out.has(String(r.id))) out.set(String(r.id), r);
  return [...out.values()];
}
