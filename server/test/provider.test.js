import test from "node:test";
import assert from "node:assert/strict";
import { createProvider, parseJsonObject, AiError } from "../ai/provider.js";

const okResponse = (content) => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content } }] }) });
const status = (code) => ({ ok: false, status: code, json: async () => ({}) });
// Runs fn with console.error captured; captured lines are attached to a thrown error as err.lines
const quiet = async (fn) => {
  const orig = console.error;
  const lines = [];
  console.error = (...a) => lines.push(a.join(" "));
  try { return await fn(); } catch (err) { err.lines = lines; throw err; } finally { console.error = orig; }
};
const args = { system: "s", user: "u" };
const failing = (response) => createProvider({ GROQ_API_KEY: "sk-secret" }, { fetchImpl: async () => { if (response instanceof Error) throw response; return response; } });

// ---------- configuration ----------

test("no configuration: not configured, with setup guide, and complete() refuses", async () => {
  const p = createProvider({});
  assert.equal(p.configured, false);
  assert.ok(p.info.setup.length >= 3);
  assert.ok(p.info.setup.join(" ").includes("GROQ_API_KEY"));
  await assert.rejects(() => p.complete(args), (e) => e instanceof AiError && e.code === "ai_not_configured" && e.status === 503);
});

test("GROQ_API_KEY alone selects Groq with the default model (backwards compatible)", () => {
  const p = createProvider({ GROQ_API_KEY: "k" });
  assert.equal(p.configured, true);
  assert.equal(p.info.provider, "Groq");
  assert.equal(p.info.model, "openai/gpt-oss-120b");
  assert.equal(p.info.local, false);
  assert.equal(p.info.host, "api.groq.com");
});

test("GROQ_MODEL and AI_MODEL override the model, AI_MODEL wins", () => {
  assert.equal(createProvider({ GROQ_API_KEY: "k", GROQ_MODEL: "m1" }).info.model, "m1");
  assert.equal(createProvider({ GROQ_API_KEY: "k", GROQ_MODEL: "m1", AI_MODEL: "m2" }).info.model, "m2");
});

test("Ollama needs a model but no key, and is marked local", () => {
  assert.equal(createProvider({ AI_PROVIDER: "ollama" }).configured, false);
  const p = createProvider({ AI_PROVIDER: "ollama", AI_MODEL: "llama3.1" });
  assert.equal(p.configured, true);
  assert.equal(p.info.local, true);
});

test("openai-compatible needs URL, model and (when remote) a key", () => {
  assert.equal(createProvider({ AI_PROVIDER: "openai-compatible", AI_MODEL: "m" }).configured, false); // no URL
  assert.equal(createProvider({ AI_PROVIDER: "openai-compatible", AI_BASE_URL: "https://x.test/v1", AI_MODEL: "m" }).configured, false); // no key
  assert.equal(createProvider({ AI_PROVIDER: "openai-compatible", AI_BASE_URL: "https://x.test/v1", AI_MODEL: "m", AI_API_KEY: "k" }).configured, true);
  assert.equal(createProvider({ AI_PROVIDER: "openai-compatible", AI_BASE_URL: "http://localhost:1234/v1", AI_MODEL: "m" }).configured, true); // LM Studio style
});

test("bad provider name and bad URLs are reported, not guessed", () => {
  assert.match(createProvider({ AI_PROVIDER: "nope" }).info.reason, /Unknown AI_PROVIDER/);
  assert.match(createProvider({ AI_PROVIDER: "openai-compatible", AI_BASE_URL: "ftp://x", AI_MODEL: "m", AI_API_KEY: "k" }).info.reason, /AI_BASE_URL/);
  assert.match(createProvider({ AI_PROVIDER: "openai-compatible", AI_BASE_URL: "not a url", AI_MODEL: "m", AI_API_KEY: "k" }).info.reason, /AI_BASE_URL/);
});

test("the public info never contains the API key", () => {
  const p = createProvider({ GROQ_API_KEY: "sk-super-secret" });
  assert.ok(!JSON.stringify(p.info).includes("sk-super-secret"));
});

// ---------- requests ----------

test("sends an OpenAI-style request with the key in the header only", async () => {
  let seen;
  const p = createProvider({ GROQ_API_KEY: "sk-secret" }, { fetchImpl: async (url, init) => { seen = { url, init }; return okResponse('{"a":1}'); } });
  assert.equal(await p.complete(args), '{"a":1}');
  assert.equal(seen.url, "https://api.groq.com/openai/v1/chat/completions");
  assert.equal(seen.init.headers.authorization, "Bearer sk-secret");
  const body = JSON.parse(seen.init.body);
  assert.equal(body.model, "openai/gpt-oss-120b");
  assert.deepEqual(body.messages.map((m) => m.role), ["system", "user"]);
  assert.ok(!seen.init.body.includes("sk-secret"));
});

test("a trailing slash on AI_BASE_URL is handled and no auth header is sent without a key", async () => {
  let seen;
  const p = createProvider({ AI_PROVIDER: "ollama", AI_MODEL: "m", AI_BASE_URL: "http://localhost:11434/v1/" }, { fetchImpl: async (url, init) => { seen = { url, init }; return okResponse("{}"); } });
  await p.complete(args);
  assert.equal(seen.url, "http://localhost:11434/v1/chat/completions");
  assert.equal(seen.init.headers.authorization, undefined);
});

// ---------- failure modes ----------

test("401 and 403 become ai_auth without leaking the key", async () => {
  for (const s of [401, 403]) {
    await assert.rejects(() => quiet(() => failing(status(s)).complete(args)), (e) => {
      assert.equal(e.code, "ai_auth");
      assert.ok(!e.message.includes("sk-secret") && !e.lines.join(" ").includes("sk-secret"));
      return true;
    });
  }
});

test("429 becomes ai_rate_limited (status 429) and other HTTP errors ai_unavailable", async () => {
  await assert.rejects(() => failing(status(429)).complete(args), (e) => e.code === "ai_rate_limited" && e.status === 429);
  await assert.rejects(() => quiet(() => failing(status(500)).complete(args)), (e) => e.code === "ai_unavailable" && e.status === 502);
});

test("network errors become ai_unavailable and are logged without the request", async () => {
  const err = Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } });
  await assert.rejects(() => quiet(() => failing(err).complete(args)), (e) => {
    assert.equal(e.code, "ai_unavailable");
    assert.ok(e.lines.join(" ").includes("ECONNREFUSED"));
    assert.ok(!e.lines.join(" ").includes("sk-secret"));
    return true;
  });
});

test("a real timeout is reported as ai_timeout (504)", async () => {
  // The held timer stands in for the open socket a real request would have (AbortSignal.timeout alone does not keep Node alive)
  const slow = createProvider({ GROQ_API_KEY: "k" }, {
    fetchImpl: (url, init) => new Promise((_, reject) => {
      const hold = setTimeout(() => {}, 5000);
      init.signal.addEventListener("abort", () => { clearTimeout(hold); reject(init.signal.reason); });
    }),
  });
  const started = Date.now();
  await assert.rejects(() => slow.complete({ ...args, timeoutMs: 80 }), (e) => e.code === "ai_timeout" && e.status === 504);
  assert.ok(Date.now() - started < 2000);
});

test("empty or malformed provider answers become ai_bad_output", async () => {
  for (const res of [okResponse(""), okResponse("   "), { ok: true, status: 200, json: async () => ({}) }, { ok: true, status: 200, json: async () => { throw new Error("bad json"); } }]) {
    await assert.rejects(() => failing(res).complete(args), (e) => e.code === "ai_bad_output");
  }
});

// ---------- JSON parsing ----------

test("parseJsonObject accepts plain, fenced and prose-wrapped JSON, rejects everything else", () => {
  assert.deepEqual(parseJsonObject('{"a":1}'), { a: 1 });
  assert.deepEqual(parseJsonObject('```json\n{"a":1}\n```'), { a: 1 });
  assert.deepEqual(parseJsonObject('Sure! Here you go: {"a":{"b":2}} Hope it helps.'), { a: { b: 2 } });
  for (const bad of ["", "no json here", "[1,2]", '{"a":', "null"]) {
    assert.throws(() => parseJsonObject(bad), (e) => e.code === "ai_bad_output");
  }
});
