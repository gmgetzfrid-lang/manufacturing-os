// A form inside a form throws the user off the page. In Chrome and Safari
// the inner form's submit is stopped at the outer form, so it never reaches
// the app's own handler; nothing calls preventDefault and the browser sends
// the page itself: the address loses its "?tab=…" and the user lands back at
// the start. (Owner, Dec 17: adding a craft in the step-out editor "brings
// me back to the project home". Lesson 112.)
//
// So this reads every screen's JSX and fails when:
//   1. a <form> is written inside a <form>;
//   2. a piece that holds a form (itself, or anything it draws) is drawn
//      inside a <form>, also through a portal: React still carries its
//      submit up to the outer form's handler;
//   3. a <button> or shared <Button> inside a <form> (or inside a piece drawn
//      in one) has no type: with no type it is a submit button, so a
//      "Remove" or "Add another" sends the form.
// JSX kept in a name and drawn inside the form ({boxes}, {renderRow()})
// counts as inside it.

import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";
import ts from "typescript";

const ROOT = path.resolve(__dirname, "../..");
const DIRS = ["app", "components"];

type Src = { file: string; text: string };
type Use = { tag: string; line: number; inForm: boolean; under: string[] };
type Bare = { line: number; tag: string; inForm: boolean; under: string[] };
type Comp = { file: string; name: string; forms: number[]; nested: number[]; takesChildren: boolean; uses: Use[]; bare: Bare[] };
type Ref = { from: string; name: string };
type FileInfo = { comps: Map<string, Comp>; imports: Map<string, Ref>; reexports: Map<string, Ref>; defaultName?: string };

const LAZY = /\bimport\(\s*["']([^"']+)["']\s*\)(?:\s*\.then\(\s*\(?\s*(\w+)\s*\)?\s*=>\s*\(?\s*(?:\{\s*default:\s*)?\2\.(\w+))?/;

function readFile(src: Src, resolve: (from: string, spec: string) => string | null): FileInfo {
  const sf = ts.createSourceFile(src.file, src.text, ts.ScriptTarget.Latest, true, src.file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const info: FileInfo = { comps: new Map(), imports: new Map(), reexports: new Map() };
  const lineOf = (n: ts.Node) => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
  const defs: Array<[string, ts.Node]> = [];

  sf.forEachChild((n) => {
    if (ts.isImportDeclaration(n) && ts.isStringLiteral(n.moduleSpecifier) && n.importClause) {
      const from = resolve(src.file, n.moduleSpecifier.text);
      if (!from) return;
      if (n.importClause.name) info.imports.set(n.importClause.name.text, { from, name: "default" });
      const named = n.importClause.namedBindings;
      if (named && ts.isNamedImports(named)) for (const e of named.elements) info.imports.set(e.name.text, { from, name: (e.propertyName ?? e.name).text });
    } else if (ts.isExportDeclaration(n) && n.moduleSpecifier && ts.isStringLiteral(n.moduleSpecifier) && n.exportClause && ts.isNamedExports(n.exportClause)) {
      const from = resolve(src.file, n.moduleSpecifier.text);
      if (from) for (const e of n.exportClause.elements) info.reexports.set(e.name.text, { from, name: (e.propertyName ?? e.name).text });
    } else if (ts.isFunctionDeclaration(n) && n.body) {
      const name = n.name?.text ?? "default";
      defs.push([name, n]);
      if (n.modifiers?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword)) info.defaultName = name;
    } else if (ts.isVariableStatement(n)) {
      for (const d of n.declarationList.declarations) {
        if (!ts.isIdentifier(d.name) || !d.initializer || !/^[A-Z]/.test(d.name.text)) continue;
        // A piece loaded on demand: dynamic(() => import("…")), React.lazy(…).
        const lazy = LAZY.exec(d.initializer.getText(sf));
        const from = lazy ? resolve(src.file, lazy[1]) : null;
        if (lazy) { if (from) info.imports.set(d.name.text, { from, name: lazy[3] ?? "default" }); }
        else defs.push([d.name.text, d.initializer]);
      }
    } else if (ts.isExportAssignment(n) && ts.isIdentifier(n.expression)) info.defaultName = n.expression.text;
  });

  for (const [name, node] of defs) {
    const comp: Comp = { file: src.file, name, forms: [], nested: [], takesChildren: false, uses: [], bare: [] };
    // What the piece keeps in a name: a list of JSX, a helper that draws.
    const locals = new Map<string, ts.Node>();
    const collect = (n: ts.Node) => {
      if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer) locals.set(n.name.text, n.initializer);
      else if (ts.isFunctionDeclaration(n) && n.name && n !== node) locals.set(n.name.text, n);
      ts.forEachChild(n, collect);
    };
    collect(node);

    const done = new Set<string>();
    const open = new Set<string>();
    const named =(n: ts.Node, out: string[]) => {
      // (JSX inside the expression is walked on its own.)
      if (ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n) || ts.isJsxFragment(n)) return;
      if (ts.isIdentifier(n) && !(ts.isPropertyAccessExpression(n.parent) && n.parent.name === n)) out.push(n.text);
      ts.forEachChild(n, (c) => named(c, out));
    };
    const visit = (n: ts.Node, inForm: boolean, under: string[]) => {
      const el = ts.isJsxElement(n) ? n.openingElement : ts.isJsxSelfClosingElement(n) ? n : null;
      let nowForm = inForm, nowUnder = under;
      if (el) {
        const tag = el.tagName.getText(sf);
        const has = new Set<string>();
        let spread = false;
        for (const p of el.attributes.properties) { if (ts.isJsxAttribute(p)) has.add(p.name.getText(sf)); else spread = true; }
        if (tag === "form") { comp.forms.push(lineOf(el)); if (inForm) comp.nested.push(lineOf(el)); nowForm = true; }
        else if (/^[A-Z]/.test(tag)) { comp.uses.push({ tag, line: lineOf(el), inForm, under }); nowUnder = [...under, tag]; }
        // (A spread may carry the type: not judged.)
        if ((tag === "button" || tag === "Button") && !has.has("type") && !spread) comp.bare.push({ line: lineOf(el), tag, inForm, under });
      }
      if (ts.isJsxExpression(n) && n.expression) {
        if (inForm && /^(props\.)?children$/.test(n.expression.getText(sf))) comp.takesChildren = true;
        if (inForm || under.length) {
          const ids: string[] = [];
          named(n.expression, ids);
          for (const id of ids) {
            const local = locals.get(id);
            const key = `${id}|${inForm}|${under.join(">")}`;
            // (A name that draws itself is opened once.)
            if (!local || done.has(key) || open.has(id)) continue;
            done.add(key);
            open.add(id);
            visit(local, inForm, under);
            open.delete(id);
          }
        }
      }
      ts.forEachChild(n, (c) => visit(c, nowForm, nowUnder));
    };
    visit(node, false, []);
    info.comps.set(name, comp);
  }
  return info;
}

/** Every trap in these sources, one line each ([] when clean). */
function formTraps(sources: Src[]): string[] {
  const names = new Set(sources.map((s) => s.file));
  const resolve = (from: string, spec: string): string | null => {
    const base = spec.startsWith("@/") ? spec.slice(2) : spec.startsWith(".") ? path.posix.join(path.posix.dirname(from), spec) : null;
    if (base == null) return null;
    for (const c of [base, `${base}.tsx`, `${base}.ts`, `${base}/index.tsx`, `${base}/index.ts`]) if (names.has(c)) return c;
    return null;
  };
  const infos = new Map(sources.map((s) => [s.file, readFile(s, resolve)] as const));

  const exported = (file: string, name: string, hops = 0): Comp | null => {
    const fi = infos.get(file);
    if (!fi || hops > 5) return null;
    const n = name === "default" ? fi.defaultName ?? "default" : name;
    const own = fi.comps.get(n);
    if (own) return own;
    const next = fi.reexports.get(name) ?? fi.imports.get(n);
    return next ? exported(next.from, next.name, hops + 1) : null;
  };
  const lookup = (file: string, tag: string): Comp | null => {
    const head = tag.split(".")[0];
    const fi = infos.get(file);
    if (!fi) return null;
    const own = fi.comps.get(head);
    if (own) return own;
    const imp = fi.imports.get(head);
    return imp ? exported(imp.from, imp.name) : null;
  };
  /** The chain down to a form this piece holds, or null. */
  const holdsForm = (c: Comp, seen = new Set<Comp>()): string[] | null => {
    if (c.forms.length) return [`${c.name} (${c.file}:${c.forms[0]})`];
    if (seen.has(c)) return null;
    seen.add(c);
    for (const u of c.uses) {
      const k = lookup(c.file, u.tag);
      const r = k ? holdsForm(k, seen) : null;
      if (r) return [c.name, ...r];
    }
    return null;
  };
  /** Untyped buttons a piece brings with it (its own, and three levels down). */
  const bareIn = (c: Comp, depth = 0, seen = new Set<Comp>()): string[] => {
    if (seen.has(c) || depth > 3) return [];
    seen.add(c);
    const out = c.bare.map((b) => `${c.file}:${b.line}`);
    for (const u of c.uses) { const k = lookup(c.file, u.tag); if (k) out.push(...bareIn(k, depth + 1, seen)); }
    return out;
  };

  const out = new Set<string>();
  for (const fi of infos.values()) for (const c of fi.comps.values()) {
    // Drawn as the children of a piece whose form takes children: inside that form.
    const inForm = (x: { inForm: boolean; under: string[] }) => x.inForm || x.under.some((t) => lookup(c.file, t)?.takesChildren);
    for (const line of c.nested) out.add(`${c.file}:${line} a <form> inside a <form>: make the inner one a plain wrapper with a type="button" button and an Enter key handler`);
    for (const u of c.uses) {
      if (!inForm(u)) continue;
      const k = lookup(c.file, u.tag);
      if (!k) continue;
      const chain = holdsForm(k);
      if (chain) out.add(`${c.file}:${u.line} <${u.tag}> is inside a <form> and holds a form itself (${chain.join(" > ")}): draw it outside the form, or take its form away`);
      for (const b of new Set(bareIn(k))) out.add(`${b} a button with no type, drawn inside the <form> at ${c.file}:${u.line} (<${u.tag}>): say type="button" (or "submit" if sending the form is its job)`);
    }
    for (const b of c.bare) if (inForm(b)) out.add(`${c.file}:${b.line} <${b.tag}> inside a <form> with no type: say type="button" (or "submit" if sending the form is its job)`);
  }
  return [...out].sort();
}

function appSources(): Src[] {
  const out: Src[] = [];
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (e.name !== "node_modules" && !e.name.startsWith(".")) walk(p); }
      else if (/\.tsx?$/.test(e.name) && !e.name.endsWith(".d.ts")) out.push({ file: path.relative(ROOT, p).split(path.sep).join("/"), text: fs.readFileSync(p, "utf8") });
    }
  };
  for (const d of DIRS) walk(path.join(ROOT, d));
  return out;
}

describe("a form is never inside a form", () => {
  const PICKER = `
    import { Button } from "@/components/ui/Button";
    export function Picker() {
      return <form onSubmit={(e) => e.preventDefault()}><input /><Button type="submit">Add</Button></form>;
    }
    export function Chips() { return <div><button onClick={() => 1}>Remove</button></div>; }
    export default function Dialog() { return <div><Picker /></div>; }`;
  const BUTTON = `export function Button(props: object) { return <button {...props} />; }`;
  const screen = (body: string, imports = "") => [
    { file: "components/ui/Button.tsx", text: BUTTON },
    { file: "components/demo/Picker.tsx", text: PICKER },
    { file: "components/demo/Screen.tsx", text: `import { Button } from "@/components/ui/Button";\nimport { Picker, Chips } from "./Picker";\n${imports}\n${body}` },
  ];

  it("finds a form written inside a form", () => {
    const hits = formTraps(screen(`export function Screen() { return <form><div><form><input /></form></div></form>; }`));
    expect(hits).toHaveLength(1);
    expect(hits[0]).toContain("components/demo/Screen.tsx:4 a <form> inside a <form>");
  });

  it("finds a form brought in by a piece, however deep, and by a name", () => {
    expect(formTraps(screen(`export function Screen() { return <form><section><Picker /></section></form>; }`))[0]).toContain("<Picker> is inside a <form> and holds a form itself");
    // Loaded on demand, default export, one level down.
    const lazy = formTraps(screen(`const Dialog = dynamic(() => import("./Picker"), { ssr: false });\nexport function Screen() { return <form><Dialog /></form>; }`));
    expect(lazy).toHaveLength(1);
    expect(lazy[0]).toContain("Dialog > Picker (components/demo/Picker.tsx:4)");
    // Kept in a name, or drawn by a helper, then put inside the form.
    expect(formTraps(screen(`export function Screen() { const crew = <Picker />; return <form>{crew}</form>; }`))).toHaveLength(1);
    expect(formTraps(screen(`export function Screen() { function row() { return <Picker />; } return <form>{[1].map(row)}</form>; }`))).toHaveLength(1);
  });

  it("finds a form handed to a piece whose own form takes children", () => {
    const hits = formTraps(screen(
      `export function Screen() { return <Sheet><Picker /></Sheet>; }`,
      `function Sheet({ children }: { children: React.ReactNode }) { return <form>{children}</form>; }`,
    ));
    expect(hits).toHaveLength(1);
    expect(hits[0]).toContain("<Picker> is inside a <form>");
  });

  it("finds a button with no type inside a form, its own or a piece's", () => {
    const own = formTraps(screen(`export function Screen() { return <form><Button onClick={() => 1}>Cancel</Button><button>More</button><Button type="submit">Save</Button></form>; }`));
    expect(own).toHaveLength(2);
    expect(own.join("\n")).toContain("<Button> inside a <form> with no type");
    expect(own.join("\n")).toContain("<button> inside a <form> with no type");
    const child = formTraps(screen(`export function Screen() { return <form><Chips /><Button type="submit">Save</Button></form>; }`));
    expect(child).toHaveLength(1);
    expect(child[0]).toContain("components/demo/Picker.tsx:6 a button with no type");
  });

  it("leaves forms side by side, and typed buttons, alone", () => {
    expect(formTraps(screen(`export function Screen() { const [open] = [true]; return <div><form><input /><Button type="submit">Save</Button><Button type="button">Cancel</Button></form>{open && <Picker />}<Chips /></div>; }`))).toEqual([]);
  });

  it("holds on every screen in the app", () => {
    expect(formTraps(appSources())).toEqual([]);
  }, 60_000);
});
