import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CANONICAL_ORIGIN } from "./canonical-host";

const read = (file: string) => fs.readFileSync(path.resolve(process.cwd(), file), "utf8");
const canonicalOf = (html: string) => html.match(/<link rel="canonical" href="([^"]+)"/)?.[1];

describe("robots.txt y sitemap.xml", () => {
  it("el sitemap lista exactamente las URL canónicas de las páginas públicas", () => {
    const locs = [...read("public/sitemap.xml").matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
    expect(locs).toEqual([
      canonicalOf(read("marketing/landing/index.html")),
      canonicalOf(read("marketing/landing/nivel.html")),
    ]);
  });

  it("robots.txt apunta al sitemap y no bloquea las páginas públicas ni sus recursos", () => {
    const robots = read("public/robots.txt");
    expect(robots).toContain(`Sitemap: ${CANONICAL_ORIGIN}/sitemap.xml`);
    expect([...robots.matchAll(/^Disallow: (.*)$/gm)].map((m) => m[1])).toEqual(["/api/"]);
  });
});
