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
