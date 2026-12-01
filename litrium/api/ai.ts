/**
 * Litrium AI endpoint: /api/ai
 *   GET  -> { available, provider }
 *   POST -> { text }   body: { system, messages: [{ role: "user" | "assistant", content }] }
 *   POST with { stream: true } -> text/plain, the answer arrives piece by piece
 *
 * Runs as a Vercel Function in production and inside Vite's server in
 * development (see vite.config.ts). Self-contained on purpose (no local
 * imports) so it deploys as a single file.
 *
 * Environment (server-side only, never sent to the browser):
 *   GEMINI_API_KEY      Google AI Studio key (preferred provider)
 *   GEMINI_MODEL        optional, default gemini-3.5-flash-lite (fastest); falls back to
 *                       GEMINI_FALLBACK_MODEL (default gemini-3.8-flash) if it errors or stalls
 *   GEMINI_THINKING     optional thinking level: minimal | low | medium | high (default minimal,
 *                       falls back to low, then to the model default, if the model refuses it)
 *   ANTHROPIC_API_KEY   optional alternative provider
 *   ANTHROPIC_MODEL     optional, default claude-sonnet-5-5
 *   AI_DAILY_LIMIT      optional, questions per person per day (default 60)
 *   VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY
 *                       when set, only signed-in Litrium users may call the AI
 */

type Env = Record<string, string | undefined>;
type Turn = { role: "user" | "assistant"; content: string };

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });

function provider(env: Env): "gemini" | "anthropic" | null {
  if (env.GEMINI_API_KEY) return "gemini";
  if (env.ANTHROPIC_API_KEY) return "anthropic";
  return null;
}

function cleanMessages(raw: unknown): Turn[] | null {
  if (!Array.isArray(raw)) return null;
  const out: Turn[] = [];
  for (const m of raw.slice(-20)) {
    if (!m || (m.role !== "user" && m.role !== "assistant") || typeof m.content !== "string" || !m.content.trim()) continue;
    const content = m.content.slice(0, 8000);
    if (out.length === 0 && m.role !== "user") continue; // must start with the user
    if (out.length && out[out.length - 1].role === m.role) out[out.length - 1].content += `\n\n${content}`;
    else out.push({ role: m.role, content });
  }
  if (!out.length || out[out.length - 1].role !== "user") return null;
  return out;
}

// Public project values (same as .env.production). On Vercel the gate always
// applies, even if the variables were not copied into the project settings.
const PROD_SUPABASE_URL = "https://gawmvmwooryyulpiuvbe.supabase.co";
const PROD_SUPABASE_KEY = "sb_publishable_AJmlaTDpBqqkdMGeTfFtSA_7X8G_4WR";

/** Only signed-in users, and at most AI_DAILY_LIMIT questions per day each. */
/* ---------- monthly web-search budget (shared by all accounts) ---------- */

type Quota = { url: string; anon: string; token: string } | null;
const monthKey = () => new Date().toISOString().slice(0, 7);
/** Remembered by a warm server so it stops offering searches once the month's budget is spent. */
let exhaustedMonth = "";
let localCount = { month: "", n: 0 }; // development without a database

const searchLimit = (env: Env) => Math.max(0, Math.floor(Number(env.SEARCH_MONTHLY_LIMIT ?? 5000)));
export const searchBudgetSpent = (env: Env) => exhaustedMonth === monthKey() || searchLimit(env) === 0;

/** Adds `add` searches to this month's total and returns the new total (null if it can't be read). */
async function useSearches(env: Env, q: Quota, add: number): Promise<number | null> {
  let total: number | null;
  if (!q) {
    if (localCount.month !== monthKey()) localCount = { month: monthKey(), n: 0 };
    localCount.n += add;
    total = localCount.n;
  } else {
    const r = await fetch(`${q.url}/rest/v1/rpc/use_search_quota`, {
      method: "POST",
      headers: { apikey: q.anon, authorization: `Bearer ${q.token}`, "content-type": "application/json" },
      body: JSON.stringify({ p_add: add }),
      signal: AbortSignal.timeout(6_000),
    }).catch(() => null);
    total = r?.ok ? Number(await r.json()) : null;
  }
  if (total != null && total >= searchLimit(env)) exhaustedMonth = monthKey();
  return total;
}

/** True when a search may still be made this month. When the count can't be read, no search (never risk a bill). */
async function searchAllowed(env: Env, q: Quota) {
  if (searchBudgetSpent(env)) return false;
  const total = await useSearches(env, q, 0);
  return total != null && total < searchLimit(env);
}

function quotaOf(request: Request, env: Env): Quota {
  const onVercel = !!env.VERCEL;
  const url = env.VITE_SUPABASE_URL || (onVercel ? PROD_SUPABASE_URL : undefined);
  const anon = env.VITE_SUPABASE_ANON_KEY || (onVercel ? PROD_SUPABASE_KEY : undefined);
  const token = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  return url && anon && token ? { url, anon, token } : null;
}

async function gate(request: Request, env: Env): Promise<Response | null> {
  const onVercel = !!env.VERCEL;
  const url = env.VITE_SUPABASE_URL || (onVercel ? PROD_SUPABASE_URL : undefined);
  const anon = env.VITE_SUPABASE_ANON_KEY || (onVercel ? PROD_SUPABASE_KEY : undefined);
  if (!url || !anon) return null; // local development without accounts
  const token = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) return json(401, { error: "unauthenticated", message: "Connectez-vous pour utiliser l'assistant." });
  const limit = Math.max(1, Number(env.AI_DAILY_LIMIT) || 60);
  // one round trip: the database checks the token and counts today's questions
  const bump = await fetch(`${url}/rest/v1/rpc/bump_ai_usage`, {
    method: "POST",
    headers: { apikey: anon, authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ p_limit: limit }),
    signal: AbortSignal.timeout(8_000),
  });
  if (!bump.ok) {
    const txt = await bump.text();
    if (/ai_limit/.test(txt)) return json(429, { error: "daily_limit", message: `Vous avez atteint la limite de ${limit} questions pour aujourd'hui. Revenez demain !` });
    if (bump.status === 401 || /JWT|jwt|not_authenticated/.test(txt)) return json(401, { error: "unauthenticated", message: "Votre session a expiré. Reconnectez-vous." });
    return json(502, { error: "usage", message: "Impossible de vérifier votre quota. Réessayez dans un instant." });
  }
  return null;
}

async function askGemini(env: Env, system: string | undefined, messages: Turn[], mode: AiMode, count: (n: number) => Promise<void>): Promise<Response> {
  const r = await geminiFetch(env, "generateContent", system, messages, mode);
  if (!r.ok) return r.headers.get("x-litrium-final") ? r : geminiError(r);
  const data = (await r.json()) as GeminiChunk;
  if (data.promptFeedback?.blockReason) return json(200, { text: "Je ne peux pas répondre à cette demande." });
  const parts = data.candidates?.[0]?.content?.parts ?? [];
  const text = parts.filter((p) => !p.thought).map((p) => p.text ?? "").join("").trim();
  const meta = new Grounding();
  meta.add(data.candidates?.[0]?.groundingMetadata);
  if (meta.queries) await count(meta.queries);
  return json(200, { text: text || "Je n'ai pas de réponse pour le moment, pouvez-vous reformuler ?", ...(meta.has() ? meta.out() : {}) });
}

type GroundingMetadata = {
  groundingChunks?: { web?: { uri?: string; title?: string } }[];
  searchEntryPoint?: { renderedContent?: string };
  webSearchQueries?: string[];
};
type GeminiChunk = {
  candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] }; finishReason?: string; groundingMetadata?: GroundingMetadata }[];
  promptFeedback?: { blockReason?: string };
};

/** Sources and Google's search suggestions gathered from a grounded answer. */
class Grounding {
  sources: { title: string; uri: string }[] = [];
  searchHtml = "";
  /** Google searches run for this answer (each one is billed on paid keys). */
  queries = 0;
  add(g: GroundingMetadata | undefined) {
    if (!g) return;
    this.queries = Math.max(this.queries, g.webSearchQueries?.length ?? 0, g.groundingChunks?.length ? 1 : 0);
    for (const c of g.groundingChunks ?? []) {
      const uri = c.web?.uri;
      if (uri && /^https:\/\//.test(uri) && !this.sources.some((x) => x.uri === uri) && this.sources.length < 6) this.sources.push({ title: (c.web?.title || new URL(uri).hostname).slice(0, 80), uri });
    }
    if (g.searchEntryPoint?.renderedContent) this.searchHtml = g.searchEntryPoint.renderedContent.slice(0, 30_000);
  }
  has() {
    return this.sources.length > 0 || !!this.searchHtml;
  }
  out() {
    return { sources: this.sources, searchHtml: this.searchHtml || undefined };
  }
}

async function askClaude(env: Env, system: string | undefined, messages: Turn[]): Promise<Response> {
  const base = (env.ANTHROPIC_BASE_URL || "https://api.anthropic.com").replace(/\/$/, "");
  const r = await fetch(`${base}/v1/messages`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": env.ANTHROPIC_API_KEY!, "anthropic-version": "2023-06-01" },
    body: JSON.stringify({ model: env.ANTHROPIC_MODEL || "claude-sonnet-5-5", max_tokens: 1200, system, messages }),
    signal: AbortSignal.timeout(60_000),
  });
  if (r.status === 401 || r.status === 403) return json(502, { error: "bad_key", message: "La clé API du serveur est refusée." });
  if (r.status === 429) return json(429, { error: "rate_limited", message: "L'IA est très sollicitée. Réessayez dans un instant." });
  if (!r.ok) return json(502, { error: "upstream", message: `L'IA n'a pas pu répondre (erreur ${r.status}).` });
  const data = (await r.json()) as { content?: { type: string; text?: string }[] };
  const text = (data.content ?? []).filter((c) => c.type === "text").map((c) => c.text ?? "").join("\n").trim();
  return json(200, { text: text || "…" });
}


/* ---------- streaming ---------- */

const enc = new TextEncoder();

/** Yields the `data:` payloads of a server-sent-events body. */
async function* sseData(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i: number;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).replace(/\r$/, "");
      buf = buf.slice(i + 1);
      if (line.startsWith("data:")) yield line.slice(5).trim();
    }
  }
  if (buf.startsWith("data:")) yield buf.slice(5).trim();
}

/** Turns a generator of text pieces into a streamed plain-text response. */
function textStream(pieces: AsyncGenerator<string>, empty: string): Response {
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let any = false;
      try {
        for await (const t of pieces) {
          if (!t) continue;
          any = true;
          controller.enqueue(enc.encode(t));
        }
        if (!any) controller.enqueue(enc.encode(empty));
      } catch {
        controller.enqueue(enc.encode(any ? "\n\n(La réponse a été interrompue.)" : "L'IA n'a pas pu terminer sa réponse. Réessayez."));
      } finally {
        controller.close();
      }
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", "x-accel-buffering": "no" },
  });
}

const SEARCH_RULE =
  "Tes connaissances s'arrêtent à la date de ton entraînement. Pour toute information qui a pu changer depuis (qui occupe un poste, actualité, résultats, prix, dernières versions, météo, événements récents…), utilise la recherche Google avant de répondre au lieu de te fier à ta mémoire.";
/** Default: answer from memory, and offer a web check when the answer may be outdated. */
export const OFFER_QUESTION = "Voulez-vous que je vérifie sur Internet pour une réponse plus précise ?";
const OFFER_RULE =
  "Réponds directement avec tes connaissances, sans chercher sur Internet. Tes connaissances s'arrêtent à la date de ton entraînement : si la réponse dépend d'informations qui ont pu changer depuis (qui occupe un poste, actualité, résultats, prix, dernières versions, événements récents…) ou si tu n'es pas sûr, termine ta réponse par cette phrase exacte, seule sur la dernière ligne : « " +
  OFFER_QUESTION +
  " ». Ne l'ajoute pas pour les questions dont la réponse ne change pas (définitions, maths, histoire ancienne, conseils, rédaction…).";
const VERIFY_RULE =
  "L'utilisateur t'a demandé de vérifier sur Internet : réponds précisément à sa question précédente (pas au simple « oui »), en t'appuyant sur ta recherche. Ne repose pas la question de vérification.";
const QUOTA_RULE =
  "La recherche sur Internet n'est plus disponible ce mois-ci. Réponds uniquement avec tes connaissances. Si la réponse dépend d'informations qui ont pu changer depuis ton entraînement, précise en une courte phrase qu'elle peut être dépassée. Ne propose pas de vérifier sur Internet.";
/** Added by the model on its own last line when the answer may be outdated; the app then opens a web search. */
export const WEB_MARK = "[WEB]";
const NO_WEB_RULE =
  "Tu n'as pas accès à Internet. Réponds avec tes connaissances. Si la question porte sur l'actualité, ou si la réponse dépend d'informations qui ont pu changer depuis ton entraînement (qui occupe un poste, résultats, prix, dernières versions, événements récents…), précise en une courte phrase que ta réponse peut être dépassée et qu'une recherche web s'ouvre pour vérifier, puis termine par une ligne contenant seulement " +
  WEB_MARK +
  ". N'ajoute jamais " +
  WEB_MARK +
  " pour les questions dont la réponse ne change pas (définitions, maths, histoire ancienne, conseils, rédaction…). Ne propose jamais de vérifier toi-même sur Internet.";
const NO_SEARCH_RULE =
  "Tes connaissances s'arrêtent à la date de ton entraînement et tu n'as pas accès à Internet. Si on te demande une information qui a pu changer depuis (qui occupe un poste, actualité, résultats, prix…), dis clairement que ta réponse peut être dépassée.";

/** Marker between the streamed answer and its sources (never appears in normal text). */
export const META_MARK = "\u001e";

/** offer: answer from memory and offer a check · verify: the user said yes · quota: month's searches spent */
type AiMode = "offer" | "verify" | "quota" | "noweb";

/** Web search is off unless GEMINI_SEARCH=on (free Gemini keys can't search). */
const webSearchOn = (env: Env) => (env.GEMINI_SEARCH || "off").toLowerCase() === "on";

function geminiBody(system: string | undefined, messages: Turn[], thinkingLevel: string | null, search: boolean, mode: AiMode) {
  const rule =
    mode === "noweb"
      ? NO_WEB_RULE
      : mode === "quota"
      ? QUOTA_RULE
      : mode === "offer"
        ? OFFER_RULE
        : search
          ? `${SEARCH_RULE}\n${VERIFY_RULE}`
          : `${NO_SEARCH_RULE}\n${VERIFY_RULE.split(":")[0]}, mais tu n'as pas pu chercher : dis-le simplement.`;
  const rules = [system, rule]
    .filter(Boolean)
    .join("\n\n");
  return JSON.stringify({
    systemInstruction: { parts: [{ text: rules }] },
    ...(search ? { tools: [{ google_search: {} }] } : {}),
    contents: messages.map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] })),
    // Gemini 3 "thinks" before answering; a low level keeps replies fast and stops
    // the thinking from eating the whole output budget.
    generationConfig: { maxOutputTokens: 4096, ...(thinkingLevel ? { thinkingConfig: { thinkingLevel } } : {}) },
  });
}

const FIRST_BYTE_MS = 20_000;

/** One Gemini call; gives up if no response headers arrive within FIRST_BYTE_MS. */
async function geminiOnce(env: Env, model: string, method: string, system: string | undefined, messages: Turn[], level: string | null, search: boolean, mode: AiMode): Promise<Response | "timeout"> {
  const base = (env.GEMINI_BASE_URL || "https://generativelanguage.googleapis.com").replace(/\/$/, "");
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), FIRST_BYTE_MS);
  try {
    const r = await fetch(`${base}/v1beta/models/${encodeURIComponent(model)}:${method}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY! },
      body: geminiBody(system, messages, level, search, mode),
      signal: ctl.signal,
    });
    clearTimeout(timer);
    return r;
  } catch (e) {
    clearTimeout(timer);
    if ((e as Error).name === "AbortError") return "timeout";
    throw e;
  }
}

/**
 * Calls Gemini: fastest model first, then the fallback model; for each, retries
 * with a gentler thinking setting if the model rejects the requested one.
 */
/**
 * Free keys get a separate small quota per model, so several free models are
 * tried in turn. A model that ran out is skipped for a while.
 */
const DEFAULT_MODELS = ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-3.5-flash", "gemini-3-flash-preview", "gemini-3.6-flash", "gemini-3.8-flash"];
const resting = new Map<string, { until: number; why: "minute" | "day" }>();
const isResting = (m: string) => (resting.get(m)?.until ?? 0) > Date.now();
function rest(model: string, why: "minute" | "day" | "unavailable") {
  const ms = why === "minute" ? 65_000 : why === "day" ? 60 * 60_000 : 24 * 60 * 60_000;
  resting.set(model, { until: Date.now() + ms, why: why === "minute" ? "minute" : "day" });
}
const QUOTA_MESSAGES = {
  day: "Les questions gratuites de l'IA sont épuisées pour aujourd'hui. Elles se rechargent chaque jour (en général vers 9 h, heure de Paris). En attendant, je gère toujours vos rappels, alarmes, agenda, notes et la météo.",
  minute: "Beaucoup de questions d'un coup : l'IA gratuite a besoin d'une petite pause. Réessayez dans une minute.",
};

/** Set once Gemini 3 has refused Google Search for this key (free tier); kept while the server stays warm. */
let gemini3CantSearch = false;

async function geminiFetch(env: Env, method: string, system: string | undefined, messages: Turn[], mode: AiMode): Promise<Response> {
  const wantSearch = mode === "verify";
  const chain = env.GEMINI_MODELS ? env.GEMINI_MODELS.split(",").map((m) => m.trim()) : DEFAULT_MODELS;
  const all = [...new Set([env.GEMINI_MODEL, ...chain, env.GEMINI_FALLBACK_MODEL].filter((m): m is string => !!m))];
  const awake = all.filter((m) => !isResting(m));
  if (!awake.length) {
    const why = all.some((m) => resting.get(m)?.why === "minute") ? "minute" : "day";
    const r = json(429, { error: "quota", message: QUOTA_MESSAGES[why] });
    r.headers.set("x-litrium-final", "1");
    return r;
  }
  const models = awake;
  const deadline = Date.now() + 42_000; // stay well inside the 60 s function limit
  let quotaKind: "minute" | "day" | null = null;
  const tried: string[] = [];
  const withTrace = (r: Response) => {
    // what each model answered (no personal data), visible in the browser's network panel
    if (tried.length) r.headers.set("x-litrium-tried", tried.join(", ").slice(0, 900));
    return r;
  };
  // Free keys can't search with Gemini 3; Gemini 2.5 can (free, up to 500 a day).
  const searchModel = env.GEMINI_SEARCH_MODEL || "gemini-2.5-flash-lite";
  const wanted = (env.GEMINI_THINKING || "minimal").toLowerCase();
  // search only when the user asked for a web check
  let search = wantSearch && webSearchOn(env);
  let searchModelTried = false;
  const queue = models.map((model) => ({ model, search }));
  if (search && gemini3CantSearch && !models.includes(searchModel)) {
    searchModelTried = true;
    queue.unshift({ model: searchModel, search: true });
    queue.forEach((q, i) => i > 0 && (q.search = false));
  }
  let last: Response | "timeout" = "timeout";

  while (queue.length) {
    const attempt = queue.shift()!;
    if (Date.now() > deadline) break;
    if (isResting(attempt.model) && !(attempt.search && attempt.model === searchModel)) continue;
    const useSearch = attempt.search && search;
    // Gemini 2.x doesn't take a thinking level
    const levels = (attempt.model.startsWith("gemini-2") ? [null] : [...new Set([wanted, "low", null])]) as (string | null)[];
    for (const level of levels) {
      const r = await geminiOnce(env, attempt.model, method, system, messages, level, useSearch, mode);
      last = r;
      if (r === "timeout") {
        console.error(`[ai] ${attempt.model} gave no answer within ${FIRST_BYTE_MS} ms`);
        break; // try the next model
      }
      if (r.ok) return withTrace(new Response(r.body, r));
      const t = await r.clone().text();
      console.error(`[ai] ${attempt.model} (thinking ${level}, search ${useSearch}) -> ${r.status}: ${t.slice(0, 300)}`);
      tried.push(`${attempt.model}${useSearch ? "+search" : ""}:${r.status}${/limit:\s*0\b/i.test(t) ? "(limit 0)" : /PerDay/i.test(t) ? "(day)" : /PerMinute/i.test(t) ? "(minute)" : ""}`);
      if (r.status === 401 || (r.status === 400 && /API_KEY|api key/i.test(t))) return r; // the key itself is wrong
      if (r.status === 400 && /thinking/i.test(t)) continue; // try a gentler thinking level
      // A refusal while searching is about the search (free keys often answer "limit: 0"),
      // never a reason to set the model aside: retry without search instead.
      if (useSearch) {
        if (!searchModelTried && attempt.model !== searchModel) {
          // this key can't search with this model: search with the free-tier model first, then carry on without search
          searchModelTried = true;
          if (!attempt.model.startsWith("gemini-2")) gemini3CantSearch = true;
          queue.unshift({ model: searchModel, search: true }, { model: attempt.model, search: false });
        } else {
          search = false;
          // the search model itself is out of searches: the original models (already queued) answer without search
          if (attempt.model !== searchModel || models.includes(searchModel)) queue.unshift({ model: attempt.model, search: false });
        }
        break;
      }
      if (r.status === 429) {
        const why = /limit:\s*0\b/i.test(t) ? "unavailable" : /PerMinute|per minute|RPM/i.test(t) && !/PerDay|per day/i.test(t) ? "minute" : "day";
        rest(attempt.model, why);
        quotaKind = why === "minute" ? (quotaKind ?? "minute") : "day";
      }
      if (r.status === 404 || r.status === 403) rest(attempt.model, "unavailable"); // not offered to this key
      break; // 404 model not available, 403, 429 quota, 5xx: try the next model
    }
  }
  if (last === "timeout") {
    const r = json(504, { error: "timeout", message: "Gemini ne répond pas en ce moment. Réessayez dans un instant." });
    r.headers.set("x-litrium-final", "1");
    return r;
  }
  if (last.status === 429 && quotaKind) {
    const r = json(429, { error: "quota", message: QUOTA_MESSAGES[quotaKind] });
    r.headers.set("x-litrium-final", "1");
    return withTrace(r);
  }
  return withTrace(new Response(last.body, last));
}

async function geminiError(r: Response): Promise<Response> {
  if (r.status === 400 || r.status === 401 || r.status === 403) {
    const t = await r.text();
    if (r.status === 401 || /API_KEY|api key|permission|credential/i.test(t)) return json(502, { error: "bad_key", message: "La clé Gemini du serveur est refusée." });
    return json(502, { error: "upstream", message: "Gemini n'a pas accepté la demande." });
  }
  if (r.status === 429) {
    const t = await r.text();
    if (/quota|limit: 0|free_tier/i.test(t)) return json(429, { error: "quota", message: "Le quota de la clé Gemini est épuisé (erreur 429). Réessayez plus tard ou activez la facturation dans Google AI Studio." });
    return json(429, { error: "rate_limited", message: "L'IA est très sollicitée. Réessayez dans un instant." });
  }
  if (r.status === 404) return json(502, { error: "model", message: "Le modèle Gemini demandé n'est pas disponible pour cette clé (erreur 404)." });
  const detail = (await r.text().catch(() => "")).match(/"message":\s*"([^"]{0,120})/)?.[1];
  return json(502, { error: "upstream", message: `Gemini n'a pas pu répondre (erreur ${r.status}${detail ? ` : ${detail}` : ""}).` });
}

async function streamGemini(env: Env, system: string | undefined, messages: Turn[], mode: AiMode, count: (n: number) => Promise<void>): Promise<Response> {
  const r = await geminiFetch(env, "streamGenerateContent?alt=sse", system, messages, mode);
  if (!r.ok || !r.body) return r.headers.get("x-litrium-final") ? r : geminiError(r);
  async function* pieces() {
    const meta = new Grounding();
    let any = false;
    for await (const data of sseData(r.body!)) {
      let chunk: GeminiChunk;
      try {
        chunk = JSON.parse(data);
      } catch {
        continue;
      }
      if (chunk.promptFeedback?.blockReason) {
        yield "Je ne peux pas répondre à cette demande.";
        return;
      }
      meta.add(chunk.candidates?.[0]?.groundingMetadata);
      for (const part of chunk.candidates?.[0]?.content?.parts ?? [])
        if (!part.thought && part.text) {
          any = true;
          yield part.text;
        }
    }
    if (meta.queries) await count(meta.queries);
    if (any && meta.has()) yield META_MARK + JSON.stringify(meta.out());
  }
  const out = textStream(pieces(), "Je n'ai pas de réponse pour le moment, pouvez-vous reformuler ?");
  const trace = r.headers.get("x-litrium-tried");
  if (trace) out.headers.set("x-litrium-tried", trace);
  return out;
}

async function streamClaude(env: Env, system: string | undefined, messages: Turn[]): Promise<Response> {
  const base = (env.ANTHROPIC_BASE_URL || "https://api.anthropic.com").replace(/\/$/, "");
  const r = await fetch(`${base}/v1/messages`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": env.ANTHROPIC_API_KEY!, "anthropic-version": "2023-06-01" },
    body: JSON.stringify({ model: env.ANTHROPIC_MODEL || "claude-sonnet-5-5", max_tokens: 1200, system, messages, stream: true }),
    signal: AbortSignal.timeout(90_000),
  });
  if (r.status === 401 || r.status === 403) return json(502, { error: "bad_key", message: "La clé API du serveur est refusée." });
  if (r.status === 429) return json(429, { error: "rate_limited", message: "L'IA est très sollicitée. Réessayez dans un instant." });
  if (!r.ok || !r.body) return json(502, { error: "upstream", message: `L'IA n'a pas pu répondre (erreur ${r.status}).` });
  async function* pieces() {
    for await (const data of sseData(r.body!)) {
      try {
        const e = JSON.parse(data) as { type?: string; delta?: { type?: string; text?: string } };
        if (e.type === "content_block_delta" && e.delta?.type === "text_delta" && e.delta.text) yield e.delta.text;
      } catch {
        /* keep-alive or partial line */
      }
    }
  }
  return textStream(pieces(), "…");
}

export async function handle(request: Request, env: Env): Promise<Response> {
  const p = provider(env);
  if (request.method === "GET") return json(200, { available: !!p, provider: p });
  if (request.method !== "POST") return json(405, { error: "method_not_allowed" });
  if (!p) return json(503, { error: "not_configured", message: "L'IA n'est pas encore configurée sur ce site." });

  const t0 = Date.now();
  const blocked = await gate(request, env).catch(() => json(502, { error: "auth", message: "Vérification du compte impossible. Réessayez." }));
  if (blocked) return blocked;
  const gateMs = Date.now() - t0;

  let body: { system?: unknown; messages?: unknown; stream?: unknown; search?: unknown };
  try {
    const raw = await request.text();
    if (raw.length > 200_000) return json(413, { error: "too_large", message: "Conversation trop longue." });
    body = JSON.parse(raw);
  } catch {
    return json(400, { error: "bad_request", message: "Requête illisible." });
  }
  const messages = cleanMessages(body.messages);
  if (!messages) return json(400, { error: "bad_request", message: "Conversation vide." });
  const system = typeof body.system === "string" ? body.system.slice(0, 12_000) : undefined;

  // web search only on request, and only while this month's budget lasts
  const quota = quotaOf(request, env);
  let mode: AiMode = !webSearchOn(env) ? "noweb" : searchBudgetSpent(env) ? "quota" : "offer";
  if (body.search === true && mode === "offer") mode = (await searchAllowed(env, quota)) ? "verify" : "quota";
  const count = (n: number) => useSearches(env, quota, Math.min(n, 20)).then(() => undefined, () => undefined);

  try {
    const t1 = Date.now();
    const res =
      body.stream === true
        ? p === "gemini"
          ? await streamGemini(env, system, messages, mode, count)
          : await streamClaude(env, system, messages)
        : p === "gemini"
          ? await askGemini(env, system, messages, mode, count)
          : await askClaude(env, system, messages);
    // timings visible in the browser's network panel (no personal data)
    res.headers.set("server-timing", `account;dur=${gateMs}, model;dur=${Date.now() - t1}`);
    if (mode === "noweb" || mode === "quota") res.headers.set("x-litrium-search", "off");
    return res;
  } catch (e) {
    const timeout = (e as Error).name === "TimeoutError";
    return json(504, { error: "network", message: timeout ? "L'IA met trop de temps à répondre." : "Le serveur n'arrive pas à joindre l'IA." });
  }
}

// Vercel Functions entry points
export function GET(request: Request) {
  return handle(request, process.env);
}
export function POST(request: Request) {
  return handle(request, process.env);
}
