// Deterministic on-page SEO checks.
// Pure functions: no network, no AI, no database. Every finding is read from the HTML and
// response headers that were actually fetched, so the same page always gives the same result.
import * as cheerio from "cheerio";

export const SCORE_METHOD = "deterministic-v1";
const WEIGHTS = { critical: 15, warning: 7, info: 2 };

// Things this audit does NOT measure. Shown in the result so nothing is implied that wasn't checked.
export const NOT_MEASURED = [
  "Page speed and Core Web Vitals",
  "Broken links (links are counted, not requested)",
  "robots.txt and sitemap.xml",
  "Search rankings, keyword volume or competition",
  "Content added by JavaScript after the page loads (only the HTML the server returns is read)",
];

// Guideline ranges. Search engines truncate by pixel width, so these are not hard limits.
const TITLE = { min: 30, max: 60, hardMax: 70 };
const DESC = { min: 70, max: 160 };

const GENERIC_ALT = /^(image|img|photo|picture|pic|banner|logo|icon|graphic|screenshot|untitled)$/i;
const FILENAME_ALT = /\.(jpe?g|png|gif|webp|svg|avif|bmp)$|^(img|dsc|image|photo)[-_ ]?\d+/i;
const GENERIC_LINK = /^(click here|here|read more|more|learn more|link|this|details|continue|click)$/i;
const LANG_FORMAT = /^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8})*$/;

const clean = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
const len = (s) => [...s].length;
const cut = (s, n = 120) => (len(s) > n ? `${[...s].slice(0, n).join("")}…` : s);

function header(headers, name) {
  if (!headers) return null;
  if (typeof headers.get === "function") return headers.get(name);
  const key = Object.keys(headers).find((k) => k.toLowerCase() === name);
  return key ? headers[key] : null;
}

// Same page, ignoring #fragment, trailing slash and host case.
function normalizeUrl(raw, base) {
  try {
    const u = new URL(raw, base);
    u.hash = "";
    const path = u.pathname.replace(/\/+$/, "") || "/";
    return `${u.protocol}//${u.host.toLowerCase()}${path}${u.search}`;
  } catch {
    return null;
  }
}

const hostKey = (hostname) => hostname.toLowerCase().replace(/^www\./, "");

// "noindex, nofollow" -> ["noindex", "nofollow"]. For X-Robots-Tag, "otherbot: noindex" only
// applies to that bot, so only unprefixed or googlebot directives are counted.
function parseDirectives(value, { allowUserAgent = false } = {}) {
  if (!value) return [];
  let text = String(value).toLowerCase();
  if (allowUserAgent) {
    const m = text.match(/^\s*([a-z0-9-]+)\s*:\s*(.*)$/);
    if (m && /^(noindex|nofollow|none|index|follow|all|noarchive|nosnippet)\b/.test(m[2])) {
      if (m[1] !== "googlebot") return [];
      text = m[2];
    }
  }
  return text.split(",").map((t) => t.trim()).filter(Boolean);
}

function collectSchemaTypes(node, types, depth = 0) {
  if (!node || typeof node !== "object" || depth > 4 || types.size >= 20) return;
  if (Array.isArray(node)) return node.forEach((n) => collectSchemaTypes(n, types, depth + 1));
  const t = node["@type"];
  if (typeof t === "string") types.add(t);
  else if (Array.isArray(t)) t.filter((x) => typeof x === "string").forEach((x) => types.add(x));
  if (node["@graph"]) collectSchemaTypes(node["@graph"], types, depth + 1);
}

export function extractPageData($, { finalUrl, headers } = {}) {
  const page = new URL(finalUrl);
  const pageKey = normalizeUrl(finalUrl);
  const siteHost = hostKey(page.hostname);

  // Title: prefer <head><title>. Inline SVGs can contain their own <title>, which is not the page title.
  let titleEls = $("head > title");
  if (!titleEls.length) titleEls = $("title").filter((_, el) => !$(el).closest("svg").length);
  const title = clean(titleEls.first().text());

  const descriptions = $('meta[name="description" i]').map((_, el) => clean($(el).attr("content"))).get();
  const metaDescription = descriptions[0] || null;

  const canonicals = $('link[rel~="canonical" i]').map((_, el) => clean($(el).attr("href"))).get().filter(Boolean);
  const canonical = canonicals[0] || null;
  const canonicalResolved = canonical ? normalizeUrl(canonical, finalUrl) : null;
  const canonicalDistinct = new Set(canonicals.map((c) => normalizeUrl(c, finalUrl) || c)).size;

  const metaRobots = $('meta[name="robots" i]').map((_, el) => clean($(el).attr("content"))).get();
  const googlebotMeta = $('meta[name="googlebot" i]').map((_, el) => clean($(el).attr("content"))).get();
  const xRobotsTag = header(headers, "x-robots-tag") || null;
  const robotsDirectives = [
    ...metaRobots.flatMap((v) => parseDirectives(v)),
    ...googlebotMeta.flatMap((v) => parseDirectives(v)),
    ...parseDirectives(xRobotsTag, { allowUserAgent: true }),
  ];

  // Headings in document order
  const headings = $("h1,h2,h3,h4,h5,h6").map((_, el) => {
    const text = clean($(el).text());
    const imgAlt = clean($(el).find("img").map((__, i) => $(i).attr("alt") || "").get().join(" "));
    return { level: Number(el.name[1]), text, empty: !text && !imgAlt };
  }).get();
  const headingSkips = [];
  headings.forEach((h, i) => {
    const prev = headings[i - 1];
    if (prev && h.level > prev.level + 1)
      headingSkips.push({ from: `H${prev.level}`, to: `H${h.level}`, text: cut(h.text, 60) });
  });
  const h1s = headings.filter((h) => h.level === 1);

  // Images
  const images = $("img").get();
  const missingAltExamples = [];
  const weakAltExamples = [];
  let imagesWithoutAlt = 0;
  let emptyAltImages = 0;
  let weakAltImages = 0;
  for (const el of images) {
    const alt = $(el).attr("alt");
    const src = clean($(el).attr("src") || $(el).attr("data-src") || "");
    const shown = src.startsWith("data:") ? "(inline data image)" : cut(src, 100) || "(no src)";
    if (alt === undefined) {
      imagesWithoutAlt++;
      if (missingAltExamples.length < 5) missingAltExamples.push(shown);
    } else if (!clean(alt)) {
      emptyAltImages++;
    } else if (GENERIC_ALT.test(clean(alt)) || FILENAME_ALT.test(clean(alt))) {
      weakAltImages++;
      if (weakAltExamples.length < 5) weakAltExamples.push(`${cut(clean(alt), 40)} (${shown})`);
    }
  }

  // Links
  let internalLinks = 0;
  let externalLinks = 0;
  let nofollowLinks = 0;
  let emptyAnchorLinks = 0;
  let genericAnchorLinks = 0;
  const emptyAnchorExamples = [];
  const uniqueInternal = new Set();
  $("a[href]").each((_, el) => {
    const href = clean($(el).attr("href"));
    const text = clean($(el).text());
    const accessible =
      text || clean($(el).attr("aria-label")) || clean($(el).attr("title")) ||
      clean($(el).find("img").map((__, i) => $(i).attr("alt") || "").get().join(" "));
    if (!accessible) {
      emptyAnchorLinks++;
      if (emptyAnchorExamples.length < 5) emptyAnchorExamples.push(cut(href, 100) || "(empty href)");
    } else if (GENERIC_LINK.test(text)) {
      genericAnchorLinks++;
    }
    if (/\bnofollow\b/i.test($(el).attr("rel") || "")) nofollowLinks++;

    let target;
    try { target = new URL(href, finalUrl); } catch { return; }
    if (!["http:", "https:"].includes(target.protocol)) return; // mailto:, tel:, javascript:
    if (hostKey(target.hostname) === siteHost) {
      internalLinks++;
      const key = normalizeUrl(target.href);
      if (key && key !== pageKey) uniqueInternal.add(key);
    } else {
      externalLinks++;
    }
  });

  // JSON-LD
  const schemaTypes = new Set();
  let schemaInvalidBlocks = 0;
  const schemaScripts = $('script[type="application/ld+json" i]').get();
  for (const el of schemaScripts) {
    try {
      collectSchemaTypes(JSON.parse($(el).html() || ""), schemaTypes);
    } catch {
      schemaInvalidBlocks++;
    }
  }

  return {
    // Fields kept from the first version of the audit (same meaning), so old history still compares.
    title: title || null,
    metaDescription,
    canonical,
    ogTitle: clean($('meta[property="og:title" i]').attr("content")) || null,
    ogDescription: clean($('meta[property="og:description" i]').attr("content")) || null,
    ogImage: clean($('meta[property="og:image" i]').attr("content")) || null,
    twitterCard: clean($('meta[name="twitter:card" i]').attr("content")) || null,
    viewport: clean($('meta[name="viewport" i]').attr("content")) || null,
    robotsMeta: metaRobots[0] || null,
    h1Count: $("h1").length,
    h1Text: h1s.find((h) => h.text)?.text || null,
    h2Count: headings.filter((h) => h.level === 2).length,
    totalImages: images.length,
    imagesWithoutAlt,
    hasSchema: schemaScripts.length > 0,
    internalLinks,
    isHttps: page.protocol === "https:",
    // Added in deterministic-v1
    finalUrl,
    lang: clean($("html").attr("lang")) || null,
    titleCount: titleEls.length,
    titleLength: len(title),
    metaDescriptionCount: descriptions.length,
    metaDescriptionDistinct: new Set(descriptions.filter(Boolean)).size,
    metaDescriptionLength: len(metaDescription || ""),
    canonicalCount: canonicals.length,
    canonicalDistinct,
    canonicalResolved,
    robotsDirectives: [...new Set(robotsDirectives)],
    xRobotsTag,
    h1NonEmptyCount: h1s.filter((h) => !h.empty).length,
    h3Count: headings.filter((h) => h.level === 3).length,
    emptyHeadings: headings.filter((h) => h.empty).length,
    headingSkips: headingSkips.slice(0, 5),
    headingSkipCount: headingSkips.length,
    headingOutline: headings.slice(0, 50).map((h) => ({ level: h.level, text: cut(h.text, 120) })),
    emptyAltImages,
    weakAltImages,
    missingAltExamples,
    weakAltExamples,
    externalLinks,
    uniqueInternalLinks: uniqueInternal.size,
    nofollowLinks,
    emptyAnchorLinks,
    genericAnchorLinks,
    emptyAnchorExamples,
    schemaBlocks: schemaScripts.length,
    schemaInvalidBlocks,
    schemaTypes: [...schemaTypes],
  };
}

const issue = (id, severity, category, title, description, fix, code = null) =>
  ({ id, title, severity, category, description, fix, code });

export function buildFindings(d) {
  const issues = [];
  const passed = [];
  const add = (...args) => issues.push(issue(...args));

  // ----- Title -----
  if (!d.title) {
    add("title-missing", "critical", "Meta", "Missing title tag",
      "The page has no <title>. The title is the main headline search engines show for the page and the label browsers use for the tab.",
      "Add a unique, descriptive title of about 30–60 characters in the <head>.",
      "<title>Primary Keyword – Brand Name</title>");
  } else {
    if (d.titleLength > TITLE.max) {
      add("title-long", d.titleLength > TITLE.hardMax ? "warning" : "info", "Meta", `Title is long (${d.titleLength} characters)`,
        `Search results cut titles by pixel width, usually around ${TITLE.max} characters, so the end of this one may be hidden: "${cut(d.title, 90)}"`,
        `Shorten the title to about ${TITLE.max} characters and put the important words first.`);
    } else if (d.titleLength < TITLE.min) {
      add("title-short", "info", "Meta", `Title is short (${d.titleLength} characters)`,
        `A very short title leaves room to describe the page better: "${d.title}"`,
        `Expand the title to about ${TITLE.min}–${TITLE.max} characters with the page's main topic and brand.`);
    } else {
      passed.push(`Title length is within the recommended range (${d.titleLength} characters)`);
    }
    if (d.titleCount > 1) {
      add("title-multiple", "warning", "Meta", `Multiple <title> tags (${d.titleCount})`,
        "More than one <title> in the page makes it unclear which one search engines and browsers should use.",
        "Keep exactly one <title> element in the <head>.");
    }
  }

  // ----- Meta description -----
  if (!d.metaDescription) {
    add("description-missing", "warning", "Meta", "Missing meta description",
      "Without a meta description, search engines write their own snippet from the page text, which may not describe the page the way you want.",
      "Add a unique description of about 70–160 characters that summarises the page and invites the click.",
      '<meta name="description" content="A clear summary of this page in 120–160 characters.">');
  } else {
    if (d.metaDescriptionLength < DESC.min) {
      add("description-short", "info", "Meta", `Meta description is short (${d.metaDescriptionLength} characters)`,
        `Short descriptions give search engines little to show: "${d.metaDescription}"`,
        `Expand it to about ${DESC.min}–${DESC.max} characters.`);
    } else if (d.metaDescriptionLength > DESC.max) {
      add("description-long", "info", "Meta", `Meta description is long (${d.metaDescriptionLength} characters)`,
        `Snippets are cut by pixel width, usually near ${DESC.max} characters, so the end may be hidden.`,
        `Tighten the description to about ${DESC.max} characters or fewer.`);
    } else {
      passed.push(`Meta description length is within the recommended range (${d.metaDescriptionLength} characters)`);
    }
    if (d.metaDescriptionCount > 1) {
      const conflicting = d.metaDescriptionDistinct > 1;
      add("description-multiple", "warning", "Meta",
        conflicting ? "Conflicting meta descriptions" : "Duplicate meta description tags",
        `The page has ${d.metaDescriptionCount} meta description tags${conflicting ? " with different text" : ""}. Search engines will only use one of them.`,
        "Keep a single meta description tag.");
    }
  }
  if (d.title && d.metaDescription && d.title.toLowerCase() === d.metaDescription.toLowerCase()) {
    add("title-description-identical", "info", "Meta", "Title and meta description are identical",
      "Using the same text for both wastes the space the description gives you to add detail.",
      "Write a description that adds information to the title instead of repeating it.");
  }

  // ----- Canonical -----
  if (!d.canonical) {
    add("canonical-missing", "warning", "Meta", "Missing canonical URL",
      "Without a canonical link, search engines pick the preferred version of this page themselves when the same content is reachable at several URLs (tracking parameters, www / non-www, trailing slash).",
      "Add a canonical link pointing to the preferred URL of this page.",
      `<link rel="canonical" href="${d.finalUrl}">`);
  } else {
    if (d.canonicalDistinct > 1) {
      add("canonical-multiple", "warning", "Meta", "Multiple conflicting canonical URLs",
        `The page declares ${d.canonicalDistinct} different canonical URLs. Search engines may ignore all of them.`,
        "Keep one canonical link that points to the preferred URL.");
    } else if (d.canonicalResolved) {
      const pageKey = normalizeUrl(d.finalUrl);
      const pageProto = new URL(d.finalUrl).protocol;
      const canonProto = new URL(d.canonicalResolved).protocol;
      if (canonProto === "http:" && pageProto === "https:") {
        add("canonical-http", "warning", "Meta", "Canonical URL points to HTTP",
          `This page is served over HTTPS but its canonical URL is ${d.canonicalResolved}. This tells search engines to prefer the insecure version.`,
          "Change the canonical URL to the https:// version.", `<link rel="canonical" href="${d.finalUrl}">`);
      } else if (d.canonicalResolved !== pageKey) {
        add("canonical-other", "info", "Meta", "Canonical URL points to a different page",
          `The canonical is ${d.canonicalResolved} but the audited page is ${pageKey}. This is correct if this page is a deliberate duplicate; otherwise search engines may drop this page in favour of the canonical one.`,
          "Check that this is intended. If this page should be indexed on its own, point its canonical at itself.",
          `<link rel="canonical" href="${d.finalUrl}">`);
      } else {
        passed.push("Canonical URL points to this page");
      }
      if (!/^https?:\/\//i.test(d.canonical)) {
        add("canonical-relative", "info", "Meta", "Canonical URL is relative",
          `The canonical "${cut(d.canonical, 80)}" is a relative path. It works, but absolute URLs are less error-prone.`,
          "Use the full absolute URL, including https:// and the domain.",
          `<link rel="canonical" href="${d.canonicalResolved}">`);
      }
    }
  }

  // ----- Indexing directives -----
  const dirs = d.robotsDirectives || [];
  const noindex = dirs.includes("noindex") || dirs.includes("none");
  const nofollow = dirs.includes("nofollow") || dirs.includes("none");
  if (noindex) {
    add("robots-noindex", "critical", "Technical", "Page is blocked from indexing (noindex)",
      `A noindex directive was found (${[d.robotsMeta && "meta robots", d.xRobotsTag && "X-Robots-Tag header"].filter(Boolean).join(" / ") || "robots directive"}). Search engines will not show this page in results.`,
      "Remove the noindex directive if this page should appear in search. Keep it only for pages that should stay private.",
      '<meta name="robots" content="index, follow">');
  }
  if (nofollow) {
    add("robots-nofollow", "warning", "Technical", "Links on the page are set to nofollow",
      "A nofollow directive tells search engines not to follow any link on this page, which stops it passing signals to the pages it links to.",
      "Remove nofollow from the robots directive unless this is intentional.");
  }
  if (dirs.includes("index") && noindex) {
    add("robots-conflict", "warning", "Technical", "Conflicting robots directives",
      "The page contains both index and noindex directives. Search engines normally apply the most restrictive one.",
      "Keep a single, consistent robots directive.");
  }
  if (!noindex) passed.push("No noindex directive found in meta robots or the X-Robots-Tag header");

  // ----- HTTPS / viewport / lang -----
  if (!d.isHttps) {
    add("https-missing", "critical", "Technical", "Page is not served over HTTPS",
      "The final page URL uses http://. Browsers label it \"Not secure\", and HTTPS is a lightweight ranking signal.",
      "Install a TLS certificate and redirect all http:// URLs to https://.");
  } else {
    passed.push("Page is served over HTTPS");
  }

  if (!d.viewport) {
    add("viewport-missing", "warning", "Technical", "Missing mobile viewport tag",
      "Without a viewport tag mobile browsers render the page as a zoomed-out desktop page, which hurts mobile usability.",
      "Add a viewport meta tag to the <head>.",
      '<meta name="viewport" content="width=device-width, initial-scale=1">');
  } else if (!/width\s*=\s*device-width/i.test(d.viewport)) {
    add("viewport-fixed-width", "info", "Technical", "Viewport does not use device-width",
      `The viewport is "${cut(d.viewport, 80)}", so the layout will not adapt to the screen width.`,
      "Use width=device-width in the viewport tag.",
      '<meta name="viewport" content="width=device-width, initial-scale=1">');
  } else {
    passed.push("Mobile viewport tag is set");
  }

  if (!d.lang) {
    add("lang-missing", "warning", "Technical", "Missing lang attribute on <html>",
      "The lang attribute tells browsers, screen readers and search engines which language the page is written in.",
      "Add a lang attribute to the <html> tag, for example lang=\"en\".",
      '<html lang="en">');
  } else if (!LANG_FORMAT.test(d.lang)) {
    add("lang-invalid", "info", "Technical", `HTML lang value looks invalid ("${cut(d.lang, 20)}")`,
      "Language codes use hyphens, for example en-US, not underscores or free text.",
      "Use a valid language tag such as en or en-US.", '<html lang="en-US">');
  } else {
    passed.push(`HTML lang attribute is set (${d.lang})`);
  }

  // ----- Headings -----
  if (d.h1NonEmptyCount === 0) {
    add("h1-missing", "warning", "Content", d.h1Count > 0 ? "H1 heading is empty" : "Missing H1 heading",
      d.h1Count > 0
        ? "The page has an <h1> tag but it contains no text."
        : "The H1 is the main on-page headline. Without it, search engines and screen-reader users have no clear statement of the page's topic.",
      "Add one H1 that describes the main topic of the page.", "<h1>Main topic of this page</h1>");
  } else if (d.h1NonEmptyCount > 1) {
    add("h1-multiple", "info", "Content", `Multiple H1 headings (${d.h1NonEmptyCount})`,
      "More than one H1 is valid HTML and search engines cope with it, but a single H1 gives a clearer main topic for readers and assistive technology.",
      "Keep one H1 for the page topic and use H2–H6 for the sections.");
  } else {
    passed.push(`Single H1 heading found ("${cut(d.h1Text || "", 60)}")`);
  }
  if (d.emptyHeadings > 0) {
    add("headings-empty", "warning", "Content", `Empty heading tags (${d.emptyHeadings})`,
      "Headings with no text add noise to the page outline and are announced as blank by screen readers.",
      "Remove empty heading tags or add text to them.");
  }
  if (d.headingSkipCount > 0) {
    const examples = d.headingSkips.map((s) => `${s.from} → ${s.to}`).join(", ");
    add("headings-skipped", "info", "Content", `Heading levels are skipped (${d.headingSkipCount})`,
      `The heading outline jumps more than one level (${examples}). A logical H1 > H2 > H3 order makes the structure easier to understand.`,
      "Use heading levels in order without skipping, for example H2 then H3.");
  }
  if (d.h1NonEmptyCount > 0 && d.h2Count === 0) {
    add("h2-none", "info", "Content", "No H2 subheadings",
      "The page has an H1 but no H2s. Subheadings help readers scan longer pages and show search engines how the content is organised.",
      "Break longer content into sections with H2 headings.");
  }

  // ----- Images -----
  if (d.imagesWithoutAlt > 0) {
    add("images-alt-missing", "warning", "Accessibility", `Images missing alt attribute (${d.imagesWithoutAlt} of ${d.totalImages})`,
      `Images without alt text can't be understood by screen readers or search engines.${d.missingAltExamples.length ? ` Examples: ${d.missingAltExamples.join("; ")}` : ""}`,
      "Add a short alt attribute that describes what each image shows. Use alt=\"\" only for purely decorative images.",
      '<img src="photo.jpg" alt="Short description of what the image shows">');
  }
  if (d.weakAltImages > 0) {
    add("images-alt-weak", "info", "Accessibility", `Alt text that is not descriptive (${d.weakAltImages})`,
      `These alt values look like file names or generic words, which say little about the image: ${d.weakAltExamples.join("; ")}`,
      "Replace them with a short phrase describing the image content or its purpose.");
  }
  if (d.emptyAltImages > 0) {
    add("images-alt-empty", "info", "Accessibility", `Images with empty alt text (${d.emptyAltImages})`,
      "Empty alt is correct for purely decorative images, but wrong if the image carries information.",
      "Check each of these images and add alt text to any that convey meaning.");
  }
  if (d.totalImages > 0 && d.imagesWithoutAlt === 0) {
    passed.push(`All ${d.totalImages} images have an alt attribute`);
  }

  // ----- Links -----
  if (d.emptyAnchorLinks > 0) {
    add("links-empty-text", "warning", "Accessibility", `Links without accessible text (${d.emptyAnchorLinks})`,
      `These links have no text, aria-label, title or image alt, so screen readers and search engines can't tell where they lead.${d.emptyAnchorExamples.length ? ` Examples: ${d.emptyAnchorExamples.join("; ")}` : ""}`,
      "Give every link descriptive text, or an aria-label for icon-only links.",
      '<a href="/pricing" aria-label="View pricing"><svg>…</svg></a>');
  }
  if (d.genericAnchorLinks > 0) {
    add("links-generic-text", "info", "Content", `Links with generic anchor text (${d.genericAnchorLinks})`,
      "Anchor text such as \"click here\" or \"read more\" doesn't say what the target page is about.",
      "Use anchor text that describes the destination, for example \"read our SEO checklist\".");
  }
  if (d.internalLinks === 0) {
    add("links-internal-none", "info", "Content", "No internal links found in the page HTML",
      "Internal links help search engines discover other pages and understand how the site is organised. Links added by JavaScript after load are not visible to this audit.",
      "Link to related pages on your site from the page content.");
  } else {
    passed.push(`Internal links present (${d.internalLinks} total, ${d.uniqueInternalLinks} unique pages)`);
  }

  // ----- Open Graph / Twitter -----
  const ogMissing = [["og:title", d.ogTitle], ["og:description", d.ogDescription], ["og:image", d.ogImage]]
    .filter(([, v]) => !v).map(([k]) => k);
  if (ogMissing.length) {
    add("opengraph-missing", "info", "OpenGraph", `Missing Open Graph tags (${ogMissing.join(", ")})`,
      "Open Graph tags control the title, description and image shown when the page is shared on Facebook, LinkedIn, Slack and similar apps.",
      "Add the missing Open Graph tags to the <head>.",
      ogMissing.map((k) => `<meta property="${k}" content="${k === "og:image" ? "https://example.com/preview.jpg" : "…"}">`).join("\n"));
  } else {
    passed.push("Open Graph title, description and image are set");
  }
  if (!d.twitterCard) {
    add("twitter-card-missing", "info", "OpenGraph", "Missing Twitter Card tag",
      "The twitter:card tag chooses how links to the page are displayed on X (Twitter). Without it the platform picks the preview format itself.",
      "Add a twitter:card tag.", '<meta name="twitter:card" content="summary_large_image">');
  } else {
    passed.push(`Twitter Card is set (${d.twitterCard})`);
  }

  // ----- Structured data -----
  if (d.schemaInvalidBlocks > 0) {
    add("schema-invalid", "warning", "Schema", `Invalid JSON-LD structured data (${d.schemaInvalidBlocks} block${d.schemaInvalidBlocks > 1 ? "s" : ""})`,
      "A JSON-LD block could not be parsed as JSON, so search engines will ignore it.",
      "Fix the JSON syntax (missing commas, quotes or brackets) and re-test it in Google's Rich Results Test.");
  }
  if (!d.hasSchema) {
    add("schema-missing", "info", "Schema", "No JSON-LD structured data found",
      "Structured data helps search engines understand the page and can make it eligible for rich results. Only JSON-LD is checked here; Microdata and RDFa are not detected.",
      "Add JSON-LD that matches the page, such as Organization, Article, Product or FAQPage.",
      `<script type="application/ld+json">\n{\n  "@context": "https://schema.org",\n  "@type": "WebSite",\n  "name": "Your site name",\n  "url": "${new URL(d.finalUrl).origin}/"\n}\n</script>`);
  } else if (d.schemaBlocks > d.schemaInvalidBlocks) {
    passed.push(`JSON-LD structured data found${d.schemaTypes.length ? ` (${d.schemaTypes.slice(0, 5).join(", ")})` : ""}`);
  }

  return { issues, passed };
}

export function scoreIssues(issues) {
  const counts = { critical: 0, warning: 0, info: 0 };
  issues.forEach((i) => { if (i.severity in counts) counts[i.severity]++; });
  const deductions = {
    critical: counts.critical * WEIGHTS.critical,
    warning: counts.warning * WEIGHTS.warning,
    info: counts.info * WEIGHTS.info,
  };
  const score = Math.max(0, 100 - deductions.critical - deductions.warning - deductions.info);
  return { score, stats: counts, breakdown: { start: 100, weights: WEIGHTS, deductions } };
}

export function analyzeHtml(html, { finalUrl, headers } = {}) {
  const $ = cheerio.load(html);
  const extracted = extractPageData($, { finalUrl, headers });
  const { issues, passed } = buildFindings(extracted);
  const { score, stats, breakdown } = scoreIssues(issues);
  return {
    score,
    stats,
    issues,
    passed,
    extracted,
    scoreMethod: SCORE_METHOD,
    scoreBreakdown: breakdown,
    notMeasured: NOT_MEASURED,
  };
}
