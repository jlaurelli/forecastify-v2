// Draws docs/architecture.svg, the diagram in the README. The code is the
// source of truth: edit the layout in drawArchitecture() to match it, then run
// `npm run draw:architecture`. `-- --preview` also renders a PNG (macOS only).
// scripts/draw-architecture.test.ts fails on layout problems, a stale SVG,
// file names that don't exist, and a src folder the diagram leaves out.
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const SVG_PATH = join(dirname(fileURLToPath(import.meta.url)), "..", "docs", "architecture.svg");
const W = 1420;
const H = 760;

type Box = { x0: number; y0: number; x1: number; y1: number };
type Shape = Box & { name: string };
type Text = Shape & { owner: Shape | null };
type Point = { x: number; y: number };
type Line = { d: string; points: Point[]; start: boolean; end: boolean };

// Rough glyph widths and font sizes per text class, matching STYLE below.
const FONTS: Record<string, { size: number; char: number }> = {
  t: { size: 13, char: 7.9 },
  s: { size: 11.5, char: 6.1 },
  lbl: { size: 11.5, char: 6.1 },
  zone: { size: 11.5, char: 8.4 },
};
/** An arrow end this close to a box's edge, from outside, touches it. */
const TOUCH = 4;

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const overlaps = (a: Box, b: Box) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
const inside = (p: Point, b: Box) => p.x > b.x0 && p.x < b.x1 && p.y > b.y0 && p.y < b.y1;
const distance = (p: Point, b: Box) => Math.hypot(Math.max(b.x0 - p.x, 0, p.x - b.x1), Math.max(b.y0 - p.y, 0, p.y - b.y1));
const shrink = (b: Box, n: number): Box => ({ x0: b.x0 + n, y0: b.y0 + n, x1: b.x1 - n, y1: b.y1 - n });

/** Collects the SVG and the geometry of each shape, so the layout can check itself. */
export class Diagram {
  readonly out: string[] = [];
  readonly comps: Shape[] = [];
  readonly texts: Text[] = [];
  readonly lines: Line[] = [];

  readonly width: number;
  readonly height: number;

  constructor(width = W, height = H) {
    this.width = width;
    this.height = height;
  }

  raw = (s: string) => {
    this.out.push(s);
  };

  private text(x: number, y: number, text: string, cls: string, anchor: string, owner: Shape | null) {
    const font = FONTS[cls];
    if (!font) throw new Error(`no font metrics for class ${cls}`);
    const w = text.length * font.char;
    const x0 = anchor === "end" ? x - w : anchor === "middle" ? x - w / 2 : x;
    this.texts.push({ name: text, owner, x0, x1: x0 + w, y0: y - 0.75 * font.size, y1: y + 0.22 * font.size });
    this.raw(`<text class="${cls}"${anchor === "start" ? "" : ` text-anchor="${anchor}"`} x="${x}" y="${y}">${esc(text)}</text>`);
  }

  /** A component: mono title, then muted lines. kind: comp | root | ext | data */
  comp = (x: number, y: number, w: number, h: number, title: string, subs: string[] = [], { kind = "comp", dashed = false } = {}) => {
    const shape = { name: title, x0: x, y0: y, x1: x + w, y1: y + h };
    this.comps.push(shape);
    this.raw(`<g class="${kind}${dashed ? " dashed" : ""}"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="7"/>`);
    this.text(x + 12, y + 21, title, "t", "start", shape);
    subs.forEach((s, i) => this.text(x + 12, y + 38 + 16 * i, s, "s", "start", shape));
    this.raw(`</g>`);
  };

  zone = (x: number, y: number, w: number, h: number, label: string, cls: string) => {
    this.raw(`<rect class="${cls}" x="${x}" y="${y}" width="${w}" height="${h}" rx="14"/>`);
    this.text(x + 18, y + 24, label, "zone", "start", null);
  };

  /** An arrow drawn with M, H and V commands only. */
  path = (d: string, { cls = "flow", start = false, end = true } = {}) => {
    const points: Point[] = [];
    for (const [, cmd, a, b] of d.matchAll(/([A-Za-z])\s*(-?[\d.]+)(?:\s+(-?[\d.]+))?/g)) {
      const last = points.at(-1);
      if (cmd === "M" && !last && b !== undefined) points.push({ x: +a, y: +b });
      else if (cmd === "H" && last) points.push({ x: +a, y: last.y });
      else if (cmd === "V" && last) points.push({ x: last.x, y: +a });
      else throw new Error(`path "${d}": use one M, then H and V only`);
    }
    this.lines.push({ d, points, start, end });
    const m = cls.includes("flow") ? "f" : "u";
    this.raw(`<path class="${cls}" d="${d}"${start ? ` marker-start="url(#ah-${m})"` : ""}${end ? ` marker-end="url(#ah-${m})"` : ""}/>`);
  };

  label = (x: number, y: number, text: string, anchor = "start") => this.text(x, y, text, "lbl", anchor, null);

  /** Layout mistakes that are easy to make by hand and hard to spot without rendering. */
  problems(): string[] {
    const found: string[] = [];
    const segments = this.lines.flatMap((line) =>
      line.points.slice(1).map((p, i) => {
        const q = line.points[i];
        return {
          name: `path "${line.d}"`,
          x0: Math.min(p.x, q.x) - 1,
          y0: Math.min(p.y, q.y) - 1,
          x1: Math.max(p.x, q.x) + 1,
          y1: Math.max(p.y, q.y) + 1,
        };
      }),
    );

    for (const t of this.texts) {
      if (t.owner) {
        if (t.x1 > t.owner.x1 - 12 || t.y1 > t.owner.y1 - 4)
          found.push(`"${t.name}" doesn't fit in ${t.owner.name}: widen or heighten it, or shorten the text`);
        continue;
      }
      if (t.x0 < 0 || t.x1 > this.width) found.push(`"${t.name}" runs off the canvas`);
      for (const other of [...this.comps, ...segments]) if (overlaps(t, other)) found.push(`"${t.name}" overlaps ${other.name}`);
      for (const other of this.texts.slice(this.texts.indexOf(t) + 1))
        if (!other.owner && overlaps(t, other)) found.push(`"${t.name}" overlaps "${other.name}"`);
    }

    this.comps.forEach((a, i) => {
      if (a.x0 < 0 || a.y0 < 0 || a.x1 > this.width || a.y1 > this.height) found.push(`${a.name} runs off the canvas`);
      for (const b of this.comps.slice(i + 1)) if (overlaps(a, b)) found.push(`${a.name} overlaps ${b.name}`);
    });

    for (const seg of segments)
      for (const c of this.comps) if (overlaps(shrink(seg, 1), shrink(c, 0.5))) found.push(`${seg.name} crosses ${c.name}`);

    for (const line of this.lines) {
      const ends = [
        { p: line.points[0], arrow: line.start, which: "start" },
        { p: line.points[line.points.length - 1], arrow: line.end, which: "end" },
      ];
      for (const { p, arrow, which } of ends) {
        const under = this.comps.find((b) => inside(p, b));
        if (arrow && under) found.push(`path "${line.d}": arrowhead at its ${which} is hidden under ${under.name}`);
        else if (!under && !this.comps.some((b) => distance(p, b) > 0 && distance(p, b) <= TOUCH))
          found.push(`path "${line.d}": its ${which} (${p.x},${p.y}) doesn't touch a box; end it within ${TOUCH}px of one`);
      }
    }
    return [...new Set(found)];
  }

  svg(aria: string, { viewBox = `0 0 ${this.width} ${this.height}`, height = this.height } = {}): string {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" width="${this.width}" height="${height}" role="img" aria-label="${esc(aria)}">
<title>Forecastify architecture</title>
<style>${STYLE}</style>
<rect class="bg" x="0" y="0" width="${this.width}" height="${this.height}"/>
${this.out.join("\n")}
</svg>
`;
  }
}

const ARIA =
  "Forecastify architecture. In the browser, Home.tsx holds the Selected Location, Forecast, Unit System and Conversation and renders four panels: Location Search, Forecast Days, Conversation and Radar. The first three call same-origin API routes on the Next.js server: /api/locations and /api/forecast call Open-Meteo, and /api/conversation runs a Claude tool runner whose tools search Locations and get Forecasts. The Radar panel fetches frames from RainViewer and map tiles from Stadia Maps directly from the browser. The Unit System is remembered in localStorage, and page.tsx shows the Conversation only when an Anthropic API key is set.";

const COL = { left: 40, locations: 290, forecast: 570, conversation: 850, radar: 1130 };
const CW = 250;
const mid = (x: number) => x + CW / 2;

export function drawArchitecture(): Diagram {
  const g = new Diagram();
  const { comp, zone, path, label } = g;

  g.raw(`<defs>
  <marker id="ah-f" viewBox="0 0 10 10" refX="8.6" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path class="ah-f" d="M0 0 L10 5 L0 10 z"/></marker>
  <marker id="ah-u" viewBox="0 0 10 10" refX="8.6" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse"><path class="ah-u" d="M0 0 L10 5 L0 10 z"/></marker>
</defs>`);

  // ---- Browser ----
  zone(14, 14, 1392, 300, "Browser · React client components", "z-browser");
  comp(290, 52, 1090, 50, "Home.tsx", ["holds the Selected Location, Forecast, Unit System and Conversation; renders the four panels below"], {
    kind: "root",
  });
  comp(COL.locations, 130, CW, 66, "LocationSearch.tsx", ["Location Search, up to", "five Suggestions"]);
  comp(COL.forecast, 130, CW, 66, "ForecastDays.tsx", ["seven Forecast Days", "UnitSystemToggle.tsx"]);
  comp(COL.conversation, 130, CW, 66, "ConversationPanel.tsx", ["questions and streamed", "answers"]);
  comp(COL.radar, 130, CW, 66, "RadarPanel.tsx", ["animated frames on a", "Leaflet map (LeafletRadarMap)"]);
  comp(COL.locations, 222, CW, 66, "searchLocationsViaApi.ts", ["GET /api/locations"]);
  comp(COL.forecast, 222, CW, 66, "getForecastViaApi.ts", ["POST /api/forecast"]);
  comp(COL.conversation, 222, CW, 66, "askAgent.ts", ["askAgentViaApi:", "POST /api/conversation"]);
  comp(COL.radar, 222, CW, 66, "getRadarFrames.ts", ["RainViewer frame list"]);
  for (const x of [COL.locations, COL.forecast, COL.conversation, COL.radar]) {
    path(`M${mid(x)} 104 V128`);
    path(`M${mid(x)} 198 V220`);
  }

  comp(COL.left, 130, 220, 66, "unitSystemPreference.ts", ["remembers the Unit System"]);
  comp(COL.left, 222, 220, 66, "localStorage", ["in this browser"], { kind: "data" });
  path("M288 92 H150 V128");
  path("M150 198 V220", { cls: "use" });

  // ---- Server ----
  zone(14, 340, 1392, 250, "Next.js server · Node 24", "z-server");
  comp(COL.left, 380, 220, 66, "page.tsx", ["renders Home; Conversation", "only with ANTHROPIC_API_KEY"]);
  comp(COL.locations, 380, CW, 66, "api/locations/route.ts", ["GET: Location Search"]);
  comp(COL.forecast, 380, CW, 66, "api/forecast/route.ts", ["POST: Forecast for a", "Location"]);
  comp(COL.conversation, 380, CW, 66, "api/conversation/route.ts", ["POST: checked with zod,", "streams the answer"]);
  comp(COL.locations, 480, CW, 82, "searchLocations.ts", ["Open-Meteo geocoding", "labelSuggestions.ts"]);
  comp(COL.forecast, 480, CW, 82, "getForecast.ts", ["Open-Meteo forecast", "→ seven Forecast Days"]);
  comp(COL.conversation, 480, CW, 82, "answerQuestion.ts", ["Claude Opus 5.5 tool runner", "tools: search_locations,", "get_forecast (conversationTools.ts)"]);
  for (const x of [COL.locations, COL.forecast, COL.conversation]) {
    path(`M${mid(x)} 290 V378`);
    path(`M${mid(x)} 448 V478`);
  }
  path("M848 521 H822");
  path("M900 564 V576 H480 V564");
  label(610, 592, "agent tools");

  // ---- Internet ----
  zone(14, 616, 1392, 130, "Internet", "z-net");
  comp(COL.locations, 660, 530, 66, "Open-Meteo", ["geocoding and forecast APIs", "no API key"], { kind: "ext" });
  comp(COL.conversation, 660, CW, 66, "Anthropic API", ["Messages API", "needs ANTHROPIC_API_KEY"], { kind: "ext" });
  comp(COL.radar, 660, CW, 66, "RainViewer · Stadia Maps", ["radar frames and tiles,", "base map tiles"], { kind: "ext" });
  path("M350 564 V658", { cls: "use" });
  path("M760 564 V658", { cls: "use" });
  path("M1040 564 V658", { cls: "use" });
  path(`M${mid(COL.radar)} 290 V658`, { cls: "use" });
  label(mid(COL.radar) + 10, 470, "from the browser");

  return g;
}

export const architectureSvg = () => drawArchitecture().svg(ARIA);

/** Renders a PNG with Quick Look, which only makes square thumbnails, so pad to a square and crop back. */
function preview(g: Diagram): string {
  const dir = mkdtempSync(join(tmpdir(), "forecastify-architecture-"));
  const pad = (g.width - g.height) / 2;
  const file = join(dir, "architecture.svg");
  writeFileSync(file, g.svg(ARIA, { viewBox: `0 ${-pad} ${g.width} ${g.width}`, height: g.width }));
  const run = (cmd: string, ...args: string[]) => {
    const r = spawnSync(cmd, args, { encoding: "utf8" });
    if (r.status !== 0) throw new Error(`${cmd} failed (macOS only): ${r.stderr || r.error}`);
  };
  run("qlmanage", "-t", "-s", String(g.width), "-o", dir, file);
  const png = `${file}.png`;
  run("sips", "--cropToHeightWidth", String(g.height), String(g.width), png);
  return png;
}

// Standalone, so it renders as an image on GitHub: its own colors (light and dark) and system fonts.
const STYLE = `
svg { --bg: #ffffff; --sheet: #ffffff; --zone: #eef1f5; --core: #e6edfa; --line: #c3cad6; --fg: #19202c;
  --muted: #5a6476; --accent: #2253c4; --ext: #f7f3ec; --data: #edf5ef;
  --sans: -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif;
  --mono: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
@media (prefers-color-scheme: dark) {
  svg { --bg: #0d1117; --sheet: #161b22; --zone: #1c222b; --core: #1b2540; --line: #3b4554; --fg: #e3e7ee;
    --muted: #9aa4b4; --accent: #84a9ff; --ext: #262219; --data: #18261d; }
}
.bg { fill: var(--bg); }
.z-browser { fill: var(--zone); stroke: var(--line); stroke-width: 1.2; }
.z-server { fill: var(--core); stroke: var(--accent); stroke-width: 1.3; }
.z-net { fill: var(--zone); stroke: var(--line); stroke-width: 1.4; stroke-dasharray: 7 5; }
.zone { font: 600 11.5px var(--sans); letter-spacing: 0.09em; text-transform: uppercase; fill: var(--muted); }
.comp rect { fill: var(--sheet); stroke: var(--line); }
.root rect { fill: var(--sheet); stroke: var(--accent); stroke-width: 1.4; }
.ext rect { fill: var(--ext); stroke: var(--line); }
.data rect { fill: var(--data); stroke: var(--line); }
.dashed rect { stroke-dasharray: 5 4; }
.t { font: 600 13px var(--mono); fill: var(--fg); }
.s, .lbl { font: 11.5px var(--sans); fill: var(--muted); }
path.flow { stroke: var(--accent); stroke-width: 1.7; fill: none; }
path.use { stroke: var(--muted); stroke-width: 1.2; fill: none; }
path.dashed { stroke-dasharray: 5 4; }
.ah-f { fill: var(--accent); }
.ah-u { fill: var(--muted); }
`;

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const g = drawArchitecture();
  writeFileSync(SVG_PATH, g.svg(ARIA));
  console.log(`wrote ${SVG_PATH}`);
  if (process.argv.includes("--preview")) console.log(`preview: ${preview(g)}`);
  const problems = g.problems();
  if (problems.length) {
    console.error(`\nLayout problems:\n${problems.map((p) => `  ${p}`).join("\n")}`);
    process.exitCode = 1;
  }
}
