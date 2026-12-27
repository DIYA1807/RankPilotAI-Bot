// Runs HTML parsing jobs, one at a time, away from the main thread, so the server stays responsive and a job
// that takes too long can be stopped (see parsePool.js). Never import this file directly.
import { parentPort } from "node:worker_threads";
import { Parser } from "htmlparser2";
import { analyzeHtml } from "./seoChecks.js";
import { extractContent } from "./pageContent.js";

const TOO_COMPLEX = "PARSE_TOO_COMPLEX";

// A cheap first pass that stops at the first broken limit, before the real parser (whose cost grows with the
// square of the nesting depth) sees the page. It is not the only protection: the time limit covers the rest.
function checkComplexity(html, { maxDepth, maxElements }) {
  let depth = 0;
  let elements = 0;
  const stop = () => { throw Object.assign(new Error("HTML is too complex"), { code: TOO_COMPLEX }); };
  const parser = new Parser({
    onopentagname() { if (++depth > maxDepth || ++elements > maxElements) stop(); },
    onclosetag() { depth--; },
  });
  parser.end(html);
}

parentPort.on("message", ({ task, html, options, limits }) => {
  try {
    checkComplexity(html, limits);
    let result;
    if (task === "audit") result = analyzeHtml(html, options);
    else if (task === "content") result = extractContent(html, options);
    else throw new Error(`Unknown parse task: ${task}`);
    parentPort.postMessage({ ok: true, result });
  } catch (err) {
    // A stack overflow is also a sign of a page built too deep
    const code = err?.code === TOO_COMPLEX || err instanceof RangeError ? TOO_COMPLEX : "PARSE_FAILED";
    parentPort.postMessage({ ok: false, code, detail: String(err?.message || err).slice(0, 200) });
  }
});
parentPort.postMessage({ ready: true }); // the libraries are loaded
