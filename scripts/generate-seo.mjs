// Builds crawlable static pages, sitemap.xml and robots.txt into dist/ after `vite build` (npm "postbuild").
// Why: the app uses #/hash routes, and Google says not to load different content with URL fragments, so pages that
// should rank need their own real URLs with real HTML. These pages contain only facts about how the audit works.
//   SITE_URL      e.g. https://rankpilot.example   (needed for canonical links and the sitemap; without it they are skipped)
//   VITE_API_URL  if set, each page sends the same cookieless page-view ping as the app (skipped for Do Not Track)
import fs from "node:fs";
import path from "node:path";

const DIST = path.resolve(import.meta.dirname, "..", "dist");
const SITE = (process.env.SITE_URL || "").replace(/\/+$/, "");
const API = (process.env.VITE_API_URL || "").replace(/\/+$/, "");
if (!fs.existsSync(DIST)) { console.error("generate-seo: dist/ not found, run vite build first"); process.exit(1); }

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const NOT_MEASURED = [
  "Page speed and Core Web Vitals",
  "Broken links (links are counted, not requested)",
  "robots.txt and sitemap.xml",
  "Search rankings, keyword volume or competition",
  "Content added by JavaScript after the page loads (only the HTML the server returns is read)",
];

const PAGES = [
  {
    slug: "seo-audit-for-freelancers",
    title: "SEO audit for freelancers: a quick on-page check you can explain to a client",
    description: "Run a repeatable on-page SEO check on a client's page and get a plain-language list of what to fix. Free audit, no account needed.",
    h1: "A quick on-page SEO audit freelancers can explain to clients",
    body: [
      ["What you get", ["Paste a page address and RankPilot AI reads the HTML the server returns and checks it against fixed rules. You get a score and a list of issues. Each issue says what is wrong, why it matters and what to change.", "The score is rule-based, not AI-generated, so running the same page again gives the same score. That makes it easy to show a client a before and after."]],
      ["Where it fits in your workflow", ["Use it as a first look before a deeper manual review: titles, meta descriptions, headings, canonical tag, indexing tags, social sharing tags, structured data, image alt text and links.", "With a free account your audits are saved, so you can run a page again after changes and compare. Exports (PDF, HTML, JSON) and comparison are part of paid plans."]],
      ["What it does not do", ["It audits one page at a time, and it does not replace a full site crawl or a speed test. See the list below."]],
    ],
  },
  {
    slug: "seo-audit-for-small-business-website",
    title: "Check your small business website for technical SEO problems",
    description: "Paste a page address and see what is wrong with its title, description, headings and more, with a suggested fix for each issue. Free, no account needed.",
    h1: "Check your own website for technical SEO problems",
    body: [
      ["No jargon, one page at a time", ["RankPilot AI checks the page you give it and lists problems in plain language, with a suggested fix for each one. You do not need an account for a free audit."]],
      ["What it looks at", ["Page title and meta description (missing, too short, too long), headings, canonical tag, noindex or nofollow tags, HTTPS, mobile viewport tag, page language, image alt text, link text, social sharing tags and structured data."]],
      ["Start with your most important page", ["Your home page, or the page that brings in customers, is a good first check. Fix the critical items first, then run the audit again to confirm."]],
    ],
  },
  {
    slug: "what-an-on-page-seo-audit-checks",
    title: "What does an on-page SEO audit check? The checks RankPilot AI runs",
    description: "A plain list of the on-page checks RankPilot AI runs on a page, and the things it does not measure.",
    h1: "What RankPilot AI checks on a page",
    body: [
      ["Titles and descriptions", ["Whether the page has a title and a meta description, and whether they are a sensible length or duplicated."]],
      ["Headings and content structure", ["Whether there is a single clear H1 and a sensible heading structure."]],
      ["Indexing signals", ["Canonical tag, noindex or nofollow directives and conflicts between robots signals."]],
      ["Sharing and structured data", ["Open Graph and Twitter card tags for link previews, and whether JSON-LD structured data is present."]],
      ["Images, links and basics", ["Missing or poor image alt text, link text and internal links, plus HTTPS, the mobile viewport tag and the page language."]],
    ],
  },
  {
    slug: "page-audit-vs-full-site-crawler",
    title: "One-page SEO audit or full-site crawler: which do you need?",
    description: "A neutral guide to when a quick single-page audit is enough and when you need a tool that crawls a whole site.",
    h1: "One-page audit or full-site crawler: which do you need?",
    body: [
      ["A single-page audit is a good fit when", ["you want a fast first look at one important page, you want a plain-language fix list, or you want a repeatable score to compare before and after a change."]],
      ["A full-site crawler is a better fit when", ["you need to find issues across hundreds of pages, check every link, or review a whole site structure. RankPilot AI audits one page at a time and does not do this."]],
      ["Using both", ["Many people check key pages quickly with a single-page tool and use a crawler for site-wide work. This page makes no claims about any specific product."]],
    ],
  },
];

const ping = (slug) => (API ? `<script>(function(){try{if(navigator.doNotTrack==="1"||navigator.globalPrivacyControl===true)return;fetch(${JSON.stringify(`${API}/api/analytics/pageview`)},{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({page:${JSON.stringify(`seo:${slug}`)}}),credentials:"omit",keepalive:true}).catch(function(){})}catch(e){}})()</script>` : "");

function render(p) {
  const canonical = SITE ? `<link rel="canonical" href="${SITE}/${p.slug}/" />\n    <meta property="og:url" content="${SITE}/${p.slug}/" />` : "";
  const sections = p.body.map(([h, paras]) => `<h2>${esc(h)}</h2>\n${paras.map((t) => `<p>${esc(t)}</p>`).join("\n")}`).join("\n");
  return `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${esc(p.title)}</title>
    <meta name="description" content="${esc(p.description)}" />
    ${canonical}
    <meta property="og:type" content="article" />
    <meta property="og:title" content="${esc(p.title)}" />
    <meta property="og:description" content="${esc(p.description)}" />
    <meta name="twitter:card" content="summary" />
    <style>
      :root { color-scheme: dark; }
      body { margin: 0; background: #0b0f17; color: #e6edf6; font: 16px/1.6 system-ui, -apple-system, Segoe UI, Roboto, sans-serif; }
      main { max-width: 760px; margin: 0 auto; padding: 24px 16px 56px; }
      a { color: #34d399; } h1 { line-height: 1.2; } h2 { margin-top: 32px; } p, li { color: #b6c2d2; }
      .cta { display: inline-block; margin: 8px 12px 8px 0; padding: 10px 16px; border-radius: 9px; border: 1px solid #34d399; text-decoration: none; }
      .cta.primary { background: #34d399; color: #04130c; font-weight: 600; }
      footer { margin-top: 40px; padding-top: 16px; border-top: 1px solid #243044; font-size: 14px; }
    </style>
  </head>
  <body>
    <main>
      <p><a href="/">RankPilot AI</a></p>
      <h1>${esc(p.h1)}</h1>
      <p>
        <a class="cta primary" href="/#/audit">Run a free audit</a>
        <a class="cta" href="/#/signup">Create a free account</a>
      </p>
      ${sections}
      <h2>What RankPilot AI does not measure</h2>
      <ul>${NOT_MEASURED.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>
      <p>
        <a class="cta primary" href="/#/audit">Check a page now</a>
      </p>
      <footer><a href="/#/pricing">Pricing</a> · <a href="/#/feedback">Send feedback</a></footer>
    </main>
    ${ping(p.slug)}
  </body>
</html>
`;
}

for (const p of PAGES) {
  fs.mkdirSync(path.join(DIST, p.slug), { recursive: true });
  fs.writeFileSync(path.join(DIST, p.slug, "index.html"), render(p));
}

const robots = ["User-agent: *", "Allow: /", ...(SITE ? [`Sitemap: ${SITE}/sitemap.xml`] : []), ""].join("\n");
fs.writeFileSync(path.join(DIST, "robots.txt"), robots);

if (SITE) {
  const urls = [`${SITE}/`, ...PAGES.map((p) => `${SITE}/${p.slug}/`)];
  fs.writeFileSync(path.join(DIST, "sitemap.xml"), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => `  <url><loc>${u}</loc></url>`).join("\n")}\n</urlset>\n`);
  console.log(`generate-seo: ${PAGES.length} pages, sitemap.xml and robots.txt written for ${SITE}`);
} else {
  console.warn(`generate-seo: ${PAGES.length} pages and robots.txt written. SITE_URL is not set, so canonical links and sitemap.xml were skipped.`);
}
