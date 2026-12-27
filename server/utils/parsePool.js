// The only way the server parses fetched HTML. Each job runs in its own worker thread with a hard time limit,
// a memory limit and complexity limits; only a few run at once and the waiting line is bounded.
import { Worker } from "node:worker_threads";

const WORKER_URL = new URL("./parseWorker.js", import.meta.url);

// A positive whole number from the environment, otherwise the default. A typo can never switch a limit off.
const setting = (name, fallback) => {
  const n = Number(process.env[name]);
  return Number.isInteger(n) && n > 0 ? n : fallback;
};

export const PARSE_LIMITS = Object.freeze({
  maxHtmlChars: 3 * 1024 * 1024, // same as the download limit in safeFetch.js
  maxDepth: 512,                 // nested elements; browsers stop nesting at about this depth
  maxElements: 100_000,
  timeoutMs: setting("PARSE_TIMEOUT_MS", 5000),
  contentTimeoutFactor: 3,       // text analysis for the AI features is much slower: about 5 s for a normal 3 MB page
  memoryMb: 256,
  concurrency: setting("PARSE_CONCURRENCY", 1), // two large pages at once need about 400 MB; raise only with more memory
  maxQueue: 10,
});

const ERRORS = {
  PARSE_TOO_LARGE: [413, "Page is too large to analyse (max 3 MB)."],
  PARSE_TOO_COMPLEX: [422, "This page's HTML is too complex to analyse (too many or too deeply nested elements)."],
  PARSE_TIMEOUT: [422, "This page took too long to analyse, so it was stopped."],
  PARSE_FAILED: [422, "This page's HTML could not be analysed."],
  PARSE_BUSY: [503, "The server is busy analysing other pages. Please try again in a minute."],
};

export class ParseError extends Error {
  constructor(code) {
    super(ERRORS[code][1]);
    this.name = "ParseError";
    this.code = code;
    this.status = ERRORS[code][0];
  }
}

let active = 0;
const waiting = [];

async function takeSlot(limits) {
  if (active < limits.concurrency) { active++; return; }
  if (waiting.length >= limits.maxQueue) throw new ParseError("PARSE_BUSY");
  await new Promise((resolve) => waiting.push(resolve)); // the finishing job hands its slot over
}

function freeSlot() {
  const next = waiting.shift();
  if (next) next();
  else active--;
}

function runWorker(task, html, options, limits) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(WORKER_URL, {
      workerData: { task, html, options, limits: { maxDepth: limits.maxDepth, maxElements: limits.maxElements } },
      resourceLimits: { maxOldGenerationSizeMb: limits.memoryMb },
    });
    let outcome = null;
    const timer = setTimeout(() => {
      outcome ??= { code: "PARSE_TIMEOUT" };
      worker.terminate(); // stops the thread even in the middle of a long synchronous parse
    }, limits.timeoutMs);
    worker.on("message", (m) => { outcome ??= m; });
    worker.on("error", (err) => {
      outcome ??= { code: err?.code === "ERR_WORKER_OUT_OF_MEMORY" ? "PARSE_TOO_COMPLEX" : "PARSE_FAILED", detail: err?.message };
    });
    // Settle only once the thread is really gone, so the concurrency limit is true
    worker.on("exit", () => {
      clearTimeout(timer);
      if (outcome?.ok) return resolve(outcome.result);
      const code = outcome?.code || "PARSE_FAILED";
      console.warn(`HTML ${task} parsing stopped: ${code}${outcome?.detail ? ` (${outcome.detail})` : ""}`);
      reject(new ParseError(code));
    });
  });
}

// task: "audit" (analyzeHtml) or "content" (extractContent). `overrides` exists for tests.
export async function parseHtml(task, html, options = {}, overrides = {}) {
  const timeoutMs = PARSE_LIMITS.timeoutMs * (task === "content" ? PARSE_LIMITS.contentTimeoutFactor : 1);
  const limits = { ...PARSE_LIMITS, timeoutMs, ...overrides };
  if (typeof html !== "string") throw new ParseError("PARSE_FAILED");
  if (html.length > limits.maxHtmlChars) throw new ParseError("PARSE_TOO_LARGE");
  await takeSlot(limits);
  try {
    return await runWorker(task, html, options, limits);
  } finally {
    freeSlot();
  }
}
