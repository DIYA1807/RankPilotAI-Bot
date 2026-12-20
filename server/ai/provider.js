// Replaceable AI provider. Everything that talks to a language model goes through createProvider(),
// so switching provider is an environment change, not a code change.
//
// All supported providers speak the OpenAI-style "chat completions" HTTP API:
//   groq               Groq cloud (free tier available; limits and pricing can change, check their site)
//   ollama             Open-source models running on your own machine (nothing leaves it)
//   openai-compatible  Any other compatible endpoint (OpenRouter, Together, LM Studio, vLLM, OpenAI...)
//
// Environment:  AI_PROVIDER, AI_BASE_URL, AI_API_KEY, AI_MODEL   (GROQ_API_KEY / GROQ_MODEL still work for Groq)

export class AiError extends Error {
  constructor(code, message, status = 502) {
    super(message);
    this.name = "AiError";
    this.code = code;
    this.status = status;
  }
}

const PRESETS = {
  groq: { label: "Groq", baseUrl: "https://api.groq.com/openai/v1", keyVar: "GROQ_API_KEY", modelVar: "GROQ_MODEL", defaultModel: "openai/gpt-oss-120b", needsKey: true },
  ollama: { label: "Ollama (local)", baseUrl: "http://localhost:11434/v1", keyVar: null, modelVar: null, defaultModel: null, needsKey: false },
  "openai-compatible": { label: "OpenAI-compatible", baseUrl: null, keyVar: null, modelVar: null, defaultModel: null, needsKey: true },
};

const isLocalHost = (host) => /^(localhost|127\.\d+\.\d+\.\d+|\[::1\]|::1)$/i.test(host);

export const SETUP_GUIDE = [
  "AI features need a language model. Pick one option and put it in server/.env, then restart the server:",
  "Option A (free tier, cloud): create a key at https://console.groq.com and set GROQ_API_KEY=your_key. Free tiers have rate limits and can change.",
  "Option B (free, runs on your computer): install Ollama from https://ollama.com, run `ollama pull llama3.1`, then set AI_PROVIDER=ollama and AI_MODEL=llama3.1.",
  "Option C (any other OpenAI-compatible service): set AI_PROVIDER=openai-compatible, AI_BASE_URL, AI_API_KEY and AI_MODEL.",
];

function notConfigured(reason) {
  return {
    configured: false,
    info: { configured: false, reason, setup: SETUP_GUIDE },
    async complete() {
      throw new AiError("ai_not_configured", "No AI provider is configured on the server.", 503);
    },
  };
}

export function createProvider(env = process.env, { fetchImpl = globalThis.fetch } = {}) {
  const requested = (env.AI_PROVIDER || "").trim().toLowerCase();
  const kind = requested || (env.GROQ_API_KEY ? "groq" : "");
  if (!kind) return notConfigured("No provider selected (set GROQ_API_KEY, or AI_PROVIDER).");
  const preset = PRESETS[kind];
  if (!preset) return notConfigured(`Unknown AI_PROVIDER "${kind}". Use groq, ollama or openai-compatible.`);

  const rawBase = (env.AI_BASE_URL || preset.baseUrl || "").trim();
  let base;
  try {
    base = new URL(rawBase);
    if (!["http:", "https:"].includes(base.protocol)) throw new Error("protocol");
  } catch {
    return notConfigured("AI_BASE_URL is missing or not a valid http(s) URL.");
  }
  const baseUrl = rawBase.replace(/\/+$/, "");
  const local = isLocalHost(base.hostname);
  const apiKey = (env.AI_API_KEY || (preset.keyVar && env[preset.keyVar]) || "").trim();
  const model = (env.AI_MODEL || (preset.modelVar && env[preset.modelVar]) || preset.defaultModel || "").trim();

  if (!model) return notConfigured("AI_MODEL is not set.");
  if (preset.needsKey && !local && !apiKey) return notConfigured(`${preset.label} needs an API key (${preset.keyVar || "AI_API_KEY"}).`);

  return {
    configured: true,
    info: {
      configured: true,
      provider: preset.label,
      model,
      local, // true: requests stay on this machine/network
      host: base.host,
    },
    async complete({ system, user, maxTokens = 3000, timeoutMs = 30000 }) {
      let res;
      try {
        res = await fetchImpl(`${baseUrl}/chat/completions`, {
          method: "POST",
          headers: { "content-type": "application/json", ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) },
          body: JSON.stringify({
            model,
            messages: [{ role: "system", content: system }, { role: "user", content: user }],
            temperature: 0.3,
            max_tokens: maxTokens,
          }),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (err) {
        if (err?.name === "TimeoutError" || err?.name === "AbortError") throw new AiError("ai_timeout", "The AI provider took too long to answer. Try again.", 504);
        console.error("AI provider unreachable:", err?.cause?.code || err?.name || "error"); // never log the request: it carries the key
        throw new AiError("ai_unavailable", "Could not reach the AI provider.", 502);
      }
      if (res.status === 401 || res.status === 403) {
        console.error("AI provider rejected the credentials (HTTP", res.status + ")");
        throw new AiError("ai_auth", "The AI provider rejected the server's API key. The server administrator needs to check it.", 502);
      }
      if (res.status === 429) throw new AiError("ai_rate_limited", "The AI provider is rate limiting requests (free tiers have limits). Wait a minute and try again.", 429);
      if (!res.ok) {
        console.error("AI provider error: HTTP", res.status);
        throw new AiError("ai_unavailable", `The AI provider returned an error (HTTP ${res.status}).`, 502);
      }
      let data = null;
      try { data = await res.json(); } catch { /* handled below */ }
      const content = data?.choices?.[0]?.message?.content;
      if (typeof content !== "string" || !content.trim()) throw new AiError("ai_bad_output", "The AI returned an empty answer. Try again.", 502);
      return content;
    },
  };
}

// Models sometimes wrap JSON in prose or code fences. Accept that, but nothing else.
export function parseJsonObject(text) {
  const cleaned = String(text).replace(/```(?:json)?/gi, "").trim();
  const attempts = [cleaned];
  const first = cleaned.indexOf("{");
  const last = cleaned.lastIndexOf("}");
  if (first !== -1 && last > first) attempts.push(cleaned.slice(first, last + 1));
  for (const candidate of attempts) {
    try {
      const value = JSON.parse(candidate);
      if (value && typeof value === "object" && !Array.isArray(value)) return value;
    } catch { /* try next */ }
  }
  throw new AiError("ai_bad_output", "The AI answer could not be read. Try again.", 502);
}
