// @vitest-environment node
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { architectureSvg, Diagram, drawArchitecture, SVG_PATH } from "./draw-architecture";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
// Folders in src that hold no part of the running app's structure.
const SRC_FOLDERS_NOT_SHOWN: string[] = [];

function filesUnder(dir: string, base = ""): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    const rel = base ? `${base}/${name}` : name;
    return statSync(path).isDirectory() ? filesUnder(path, rel) : [rel];
  });
}

const svgText = () => [...architectureSvg().matchAll(/>([^<]*)</g)].map(([, text]) => text).join("\n");

describe("architecture diagram", () => {
  it("has no layout problems", () => {
    expect(drawArchitecture().problems()).toEqual([]);
  });

  it("is up to date in docs/architecture.svg (run npm run draw:architecture)", () => {
    expect(readFileSync(SVG_PATH, "utf8")).toBe(architectureSvg());
  });

  it("names only files that exist", () => {
    const existing = filesUnder(join(ROOT, "src"));
    const named = svgText().match(/[\w/-]+\.tsx?\b/g) ?? [];
    expect(named.filter((file) => !existing.some((path) => path === file || path.endsWith(`/${file}`)))).toEqual([]);
  });

  it("shows every folder in src", () => {
    const text = svgText();
    const folders = readdirSync(join(ROOT, "src")).filter(
      (name) => statSync(join(ROOT, "src", name)).isDirectory() && !SRC_FOLDERS_NOT_SHOWN.includes(name),
    );
    const shown = (folder: string) =>
      filesUnder(join(ROOT, "src", folder)).some((file) => !file.includes(".test.") && text.includes(file.split("/").at(-1)!));
    expect(folders.filter((folder) => !shown(folder))).toEqual([]);
    expect(SRC_FOLDERS_NOT_SHOWN.filter((folder) => !existsSync(join(ROOT, "src", folder)))).toEqual([]);
  });
});

describe("Diagram.problems", () => {
  it("finds a label sitting on an arrow", () => {
    const g = new Diagram(400, 200);
    g.comp(10, 10, 100, 50, "a");
    g.comp(10, 120, 100, 50, "b");
    g.path("M60 62 V118");
    g.label(50, 95, "reads");
    expect(g.problems()).toEqual([`"reads" overlaps path "M60 62 V118"`]);
  });

  it("finds an arrow that stops short of a box, or hides its head under one", () => {
    const g = new Diagram(400, 200);
    g.comp(10, 10, 100, 50, "a");
    g.comp(200, 10, 100, 50, "b");
    g.path("M112 35 H190");
    g.path("M60 30 H198", { start: true });
    expect(g.problems()).toEqual([
      `path "M60 30 H198" crosses a`,
      `path "M112 35 H190": its end (190,35) doesn't touch a box; end it within 4px of one`,
      `path "M60 30 H198": arrowhead at its start is hidden under a`,
    ]);
  });

  it("finds text too long for its box", () => {
    const g = new Diagram(400, 200);
    g.comp(10, 10, 100, 50, "a", ["a line much too long for this box"]);
    expect(g.problems()).toEqual([`"a line much too long for this box" doesn't fit in a: widen or heighten it, or shorten the text`]);
  });
});
