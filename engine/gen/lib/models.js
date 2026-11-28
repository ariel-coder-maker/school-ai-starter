// The model chain: try the cheapest model first, fall through only when a
// provider can't answer.
//
// A step is spent when the provider refuses or can't be reached: no key,
// wrong key, no credit, rate limit, timeout, server error, an empty answer.
// An answer that then FAILS THE CHECKS is not sent to the next model: that
// would be paying for a second opinion nobody asked for. The teacher reads
// it, with its problems listed, and regenerates with feedback.
//
// Every call, successful or not, is logged with its real token counts and
// cost. The engine refuses new calls once this month's spend reaches
// MONTHLY_LIMIT_USD.
'use strict';
const fs = require('fs');
const path = require('path');
const kit = require('./kit.js');
const DB = require('./db.js');

const dashscope = () => (process.env.DASHSCOPE_BASE_URL || 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1').replace(/\/+$/, '');
const local = () => String(process.env.LOCAL_AI_URL || '').replace(/\/+$/, '');
const openaiBase = () => (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, '');

// embedUrl: the provider can also make embeddings (for meaning-based library
// search); embedBatch: how many texts it takes per request.
const PROVIDERS = {
  anthropic:  { label: 'Anthropic',     keyEnv: 'ANTHROPIC_API_KEY',  wire: 'anthropic' },
  dashscope:  { label: 'Alibaba Qwen',  keyEnv: 'DASHSCOPE_API_KEY',  wire: 'openai',
                url: () => `${dashscope()}/chat/completions`, embedUrl: () => `${dashscope()}/embeddings`, embedBatch: 10 },
  deepseek:   { label: 'DeepSeek',      keyEnv: 'DEEPSEEK_API_KEY',   wire: 'openai', url: () => 'https://api.deepseek.com/v1/chat/completions' },
  gemini:     { label: 'Google Gemini', keyEnv: 'GEMINI_API_KEY',     wire: 'openai', url: () => 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
                embedUrl: () => 'https://generativelanguage.googleapis.com/v1beta/openai/embeddings' },
  nvidia:     { label: 'NVIDIA',        keyEnv: 'NVIDIA_API_KEY',     wire: 'openai', url: () => 'https://integrate.api.nvidia.com/v1/chat/completions' },
  openai:     { label: 'OpenAI',        keyEnv: 'OPENAI_API_KEY',     wire: 'openai', url: () => `${openaiBase()}/chat/completions`,
                embedUrl: () => `${openaiBase()}/embeddings` },
  openrouter: { label: 'OpenRouter',    keyEnv: 'OPENROUTER_API_KEY', wire: 'openai', url: () => 'https://openrouter.ai/api/v1/chat/completions',
                embedUrl: () => 'https://openrouter.ai/api/v1/embeddings' },
  // Any OpenAI-compatible server the school runs itself (Ollama, LM Studio,
  // vLLM): nothing leaves the school. LOCAL_AI_KEY only if the server wants one.
  local:      { label: 'A model on your own computer or network', keyEnv: null, keyOptional: 'LOCAL_AI_KEY', urlEnv: 'LOCAL_AI_URL', wire: 'openai',
                url: () => `${local()}/chat/completions`, embedUrl: () => `${local()}/embeddings` },
  practice:   { label: 'Practice run (no AI, no cost)', keyEnv: null, wire: 'practice' },
};

// A provider's error can repeat the key it was sent. Its text is cleaned of
// every key the engine knows, and of anything shaped like a key, before it is
// shown, logged, or (through the log) backed up.
function scrub(text) {
  let t = String(text == null ? '' : text);
  for (const p of Object.values(PROVIDERS)) {
    for (const env of [p.keyEnv, p.keyOptional]) {
      const v = env && process.env[env];
      if (v && v.length >= 6) t = t.split(v).join('[key removed]');
    }
  }
  return t.replace(/\b(?:sk|rk|pk)-[A-Za-z0-9_-]{12,}/g, '[key removed]')
    .replace(/\bAIza[0-9A-Za-z_-]{20,}/g, '[key removed]')
    .replace(/\b(?:nvapi|xai|gsk)-[A-Za-z0-9_-]{12,}/g, '[key removed]');
}

const authHeader = (p) => {
  const key = p.keyEnv ? process.env[p.keyEnv] : (p.keyOptional && process.env[p.keyOptional]);
  return key ? { Authorization: `Bearer ${key}` } : {};
};

const CONFIG = path.join(kit.KIT, 'engine', 'config', 'model_chain.json');
const config = () => JSON.parse(fs.readFileSync(CONFIG, 'utf8'));
const expand = (s) => String(s || '').replace(/\$\{(\w+)\}/g, (_, v) => process.env[v] || '').trim();

// Every step, with whether it can run and, if not, why. Never shows a key.
// ENGINE_PRACTICE=1 replaces the chain with a practice step that returns a
// worked example, so the whole flow can be tried before any key exists.
function chain() {
  if (process.env.ENGINE_PRACTICE === '1') {
    return [{ position: 1, provider: 'practice', label: PROVIDERS.practice.label, model: 'practice',
      price: { in: 0, out: 0 }, usable: true, why: 'ENGINE_PRACTICE=1 in .env' }];
  }
  return (config().chain || []).map((s, i) => {
    const p = PROVIDERS[s.provider];
    const model = expand(s.model);
    let usable = true; let why = 'ready';
    if (!p) { usable = false; why = `unknown provider "${s.provider}" (known: ${Object.keys(PROVIDERS).join(', ')})`; }
    else if (!model) { usable = false; why = `no model name: set ${String(s.model).replace(/[${}]/g, '')} in engine/.env`; }
    else if (p.urlEnv && !process.env[p.urlEnv]) { usable = false; why = `no address: set ${p.urlEnv} in engine/.env`; }
    else if (p.keyEnv && !process.env[p.keyEnv]) { usable = false; why = `no key: ${p.keyEnv} is empty in engine/.env`; }
    return { position: i + 1, provider: s.provider, label: p ? p.label : s.provider, model,
      price: s.price_per_m || { in: null, out: null }, usable, why };
  });
}

const costOf = (step, tin, tout) => {
  const { in: pin, out: pout } = step.price || {};
  if (pin == null || pout == null) return { usd: 0, known: false };
  return { usd: (tin * pin + tout * pout) / 1e6, known: true };
};

// Reasoning models sometimes put their thinking in the answer. Keep the answer.
const stripThinking = (t) => String(t || '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim();

async function callAnthropic(step, req) {
  const Anthropic = require('@anthropic-ai/sdk');
  const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, maxRetries: 1 });
  const stream = client.messages.stream({
    model: step.model,
    max_tokens: req.maxTokens,
    system: req.system,
    messages: [{ role: 'user', content: req.user }],
  });
  const msg = await stream.finalMessage();
  if (msg.stop_reason === 'refusal') throw new Error('the model declined this request');
  const text = msg.content.filter(b => b.type === 'text').map(b => b.text).join('');
  return { text, tokensIn: msg.usage.input_tokens || 0, tokensOut: msg.usage.output_tokens || 0,
    truncated: msg.stop_reason === 'max_tokens' };
}

async function callOpenAIWire(step, req) {
  const p = PROVIDERS[step.provider];
  const res = await fetch(p.url(), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader(p) },
    body: JSON.stringify({
      model: step.model,
      max_tokens: req.maxTokens,
      messages: [{ role: 'system', content: req.system }, { role: 'user', content: req.user }],
    }),
    signal: AbortSignal.timeout(10 * 60 * 1000),
  });
  const body = await res.text();
  if (!res.ok) {
    const plain = { 400: 'the request was refused (often a wrong model name)', 401: 'the key was refused',
      402: 'no credit left', 403: 'the key is not allowed to use this model', 404: 'model not found',
      429: 'rate limit or quota reached' }[res.status] || 'the provider had a problem';
    throw new Error(`${plain} (HTTP ${res.status}): ${scrub(body).slice(0, 160).replace(/\s+/g, ' ')}`);
  }
  const j = JSON.parse(body);
  const choice = (j.choices || [])[0] || {};
  return { text: stripThinking(choice.message && choice.message.content),
    tokensIn: (j.usage && j.usage.prompt_tokens) || 0, tokensOut: (j.usage && j.usage.completion_tokens) || 0,
    truncated: choice.finish_reason === 'length' };
}

// A practice answer: the worked example for this kind of step, so the whole
// flow (gates, checks, approval, Word and PowerPoint files) can be tried for free.
function callPractice(step, req) {
  // An IB MYP school gets the IB worked example when there is one: its outline
  // names a key concept, a global context and a statement of inquiry.
  const ib = path.join(__dirname, '..', 'practice', 'ib', `${req.kind}.md`);
  const f = kit.program() === 'ib-myp' && fs.existsSync(ib) ? ib
    : path.join(__dirname, '..', 'practice', `${req.kind}.md`);
  const text = fs.existsSync(f) ? fs.readFileSync(f, 'utf8')
    : `# Practice ${req.kind}\nStatus: DRAFT\n\nNo worked example exists for "${req.kind}" yet.`;
  return { text, tokensIn: 0, tokensOut: 0 };
}

async function callOne(step, req) {
  const wire = PROVIDERS[step.provider].wire;
  if (wire === 'practice') return callPractice(step, req);
  if (wire === 'anthropic') return callAnthropic(step, req);
  return callOpenAIWire(step, req);
}

// Call down the chain until one provider answers. Returns the answer, the model
// that gave it, its cost, and every step tried.
async function checkLimit() {
  const limit = Number(process.env.MONTHLY_LIMIT_USD || 0);
  if (limit > 0) {
    const spent = await DB.monthSpend();
    if (spent.usd >= limit) {
      throw new Error(`This month's AI spending ($${spent.usd.toFixed(2)}) has reached MONTHLY_LIMIT_USD ($${limit}). `
        + 'Raise it in engine/.env if the budget holder agrees, then restart the engine.');
    }
  }
}

// A run with its own spending limit (RUN_LIMIT_USD, counted from RUN_STARTED_AT,
// or from when the engine started): null when there is none.
const ENGINE_STARTED = new Date().toISOString();
async function runBudget() {
  const limit = Number(process.env.RUN_LIMIT_USD || 0);
  if (!(limit > 0)) return null;
  return { limit, spent: await DB.spendSince(process.env.RUN_STARTED_AT || ENGINE_STARTED) };
}

// only: a list of providers, the only ones that may be sent this request (the
// school's list for student work). Nothing outside it is tried, not even when
// every allowed provider fails. Practice mode sends nothing anywhere, so it is
// always allowed. A "local" model the school named but didn't put in the chain
// is used from LOCAL_AI_URL and LOCAL_AI_MODEL.
function onlySteps(only) {
  const allowed = new Set(only.map(s => String(s).trim().toLowerCase()).filter(Boolean));
  const steps = chain().filter(s => s.provider === 'practice' || allowed.has(s.provider));
  if (allowed.has('local') && !steps.some(s => s.provider === 'local') && process.env.ENGINE_PRACTICE !== '1') {
    const model = String(process.env.LOCAL_AI_MODEL || '').trim();
    const why = !process.env.LOCAL_AI_URL ? 'no address: set LOCAL_AI_URL in engine/.env'
      : !model ? 'no model name: set LOCAL_AI_MODEL in engine/.env' : 'ready';
    steps.push({ position: steps.length + 1, provider: 'local', label: PROVIDERS.local.label, model,
      price: { in: 0, out: 0 }, usable: why === 'ready', why });
  }
  return { allowed, steps };
}

async function callChain(req, { only } = {}) {
  await checkLimit();
  let steps = chain();
  let allowedNote = '';
  if (only) {
    const o = onlySteps(only);
    steps = o.steps;
    allowedNote = `No provider the school allows for student work can answer (allowed in 00_school/student_work.md: ${[...o.allowed].join(', ') || 'none'}). `;
    if (!steps.some(s => s.usable)) {
      throw new Error(`${allowedNote}${steps.map(s => `${s.provider}: ${s.why}`).join('; ') || 'none of them is set up in engine/config/model_chain.json'}.`);
    }
  }
  const tried = [];
  const maxTokens = req.maxTokens || config().max_tokens || 32000;
  const run = await runBudget();
  for (const step of steps) {
    if (!step.usable) { tried.push({ model: step.model || step.provider, skipped: step.why }); continue; }
    if (run) {
      // The most this call could cost: the whole request in, the longest answer out.
      const ceiling = costOf(step, Math.ceil((String(req.system || '').length + String(req.user || '').length) / 3), maxTokens);
      if (!ceiling.known && step.provider !== 'practice') { tried.push({ model: step.model, skipped: "its price is unknown, so it can't be kept under RUN_LIMIT_USD" }); continue; }
      if (run.spent + ceiling.usd > run.limit) {
        tried.push({ model: step.model, skipped: `This run has reached its US$${run.limit} limit ($${run.spent.toFixed(4)} spent; this call could cost up to $${ceiling.usd.toFixed(4)})` });
        continue;
      }
    }
    try {
      const out = await callOne(step, { ...req, maxTokens });
      if (!out.text || !out.text.trim()) throw new Error('the answer was empty');
      const cost = costOf(step, out.tokensIn, out.tokensOut);
      await DB.logCall({ kind: req.kind, target: req.target, provider: step.provider, model: step.model,
        tokensIn: out.tokensIn, tokensOut: out.tokensOut, cost: cost.usd, ok: true,
        note: [cost.known ? null : 'price unknown: add it to model_chain.json', out.truncated ? 'answer cut off at max_tokens' : null].filter(Boolean).join('; ') || null });
      tried.push({ model: step.model, answered: true });
      return { text: out.text, provider: step.provider, model: step.model, tokensIn: out.tokensIn,
        tokensOut: out.tokensOut, cost: cost.usd, priceKnown: cost.known, truncated: !!out.truncated, tried };
    } catch (e) {
      const why = scrub(String(e && e.message || e)).slice(0, 300);
      tried.push({ model: step.model, failed: why });
      await DB.logCall({ kind: req.kind, target: req.target, provider: step.provider, model: step.model, ok: false, note: why });
    }
  }
  const lines = tried.map(t => `  ${t.model}: ${t.skipped || t.failed}`).join('\n');
  const capped = tried.find(t => /^This run has reached/.test(t.skipped || ''));
  if (capped) throw new Error(`${capped.skipped}. Nothing more is sent in this run.\nWhat each model said:\n${lines}`);
  if (only) throw new Error(`${allowedNote}What each one said:\n${lines}\nNo other provider was tried: student work goes only where the school allows.`);
  throw new Error(`No AI model could answer. What each one said:\n${lines}\n`
    + 'Add a key to engine/.env (see engine/PROVIDERS.md), or set ENGINE_PRACTICE=1 to try the flow for free.');
}

// The embedding model for meaning-based library search: the "embeddings" block
// of model_chain.json. Empty means off; search then matches words only. Never
// used in practice mode.
function embedding() {
  if (process.env.ENGINE_PRACTICE === '1') {
    return { provider: '', model: '', price: { in: null }, usable: false, why: 'practice mode: meaning search is off' };
  }
  let e = {};
  try { e = config().embeddings || {}; } catch (err) { e = {}; }
  const p = PROVIDERS[e.provider];
  const model = expand(e.model);
  const floor = Number(e.min_similarity);
  const base = { provider: e.provider || '', model, price: e.price_per_m || { in: null },
    minSimilarity: Number.isFinite(floor) ? floor : 0.35 };
  const off = (why) => ({ ...base, usable: false, why });
  if (!e.provider) return off('off: no embedding model in engine/config/model_chain.json');
  if (!p || !p.embedUrl) {
    return off(`"${e.provider}" can't make embeddings here (use one of: ${Object.keys(PROVIDERS).filter(k => PROVIDERS[k].embedUrl).join(', ')})`);
  }
  if (!model) return off('no embedding model name in engine/config/model_chain.json');
  if (p.urlEnv && !process.env[p.urlEnv]) return off(`no address: set ${p.urlEnv} in engine/.env`);
  if (p.keyEnv && !process.env[p.keyEnv]) return off(`no key: ${p.keyEnv} is empty in engine/.env`);
  return { ...base, usable: true, why: 'ready' };
}

// Vectors for texts, in the order given, in batches the provider accepts.
// Every request is logged with its tokens and cost, like any other AI call.
async function embed(texts, { target } = {}) {
  const step = embedding();
  if (!step.usable) throw new Error(step.why);
  await checkLimit();
  const p = PROVIDERS[step.provider];
  const size = p.embedBatch || 64;
  const vectors = [];
  let cost = 0;
  for (let i = 0; i < texts.length; i += size) {
    const batch = texts.slice(i, i + size);
    try {
      const res = await fetch(p.embedUrl(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeader(p) },
        body: JSON.stringify({ model: step.model, input: batch }),
        signal: AbortSignal.timeout(2 * 60 * 1000),
      });
      const body = await res.text();
      if (!res.ok) throw new Error(`the embedding model answered HTTP ${res.status}: ${scrub(body).slice(0, 160).replace(/\s+/g, ' ')}`);
      const j = JSON.parse(body);
      const data = (j.data || []).slice().sort((a, b) => (a.index || 0) - (b.index || 0));
      if (data.length !== batch.length || data.some(d => !Array.isArray(d.embedding))) {
        throw new Error('the embedding model gave the wrong number of vectors');
      }
      const tokens = (j.usage && (j.usage.prompt_tokens || j.usage.total_tokens)) || 0;
      const c = costOf({ price: { in: step.price.in, out: 0 } }, tokens, 0);
      await DB.logCall({ kind: 'embed', target, provider: step.provider, model: step.model, tokensIn: tokens, tokensOut: 0,
        cost: c.usd, ok: true, note: c.known ? null : 'price unknown: add it to model_chain.json' });
      vectors.push(...data.map(d => d.embedding));
      cost += c.usd;
    } catch (e) {
      await DB.logCall({ kind: 'embed', target, provider: step.provider, model: step.model, ok: false, note: scrub(String(e.message || e)).slice(0, 300) });
      throw e;
    }
  }
  return { vectors, model: step.model, cost };
}

// The provider's own list of model names, or why it couldn't be read. Free: no
// AI call. A provider's error text is never passed on: it can echo the key.
async function modelList(step) {
  const p = PROVIDERS[step.provider];
  if (!p || p.wire === 'practice') return { skip: true };
  const url = p.wire === 'anthropic' ? 'https://api.anthropic.com/v1/models?limit=1000' : p.url().replace(/\/chat\/completions$/, '/models');
  const headers = p.wire === 'anthropic'
    ? { 'x-api-key': process.env[p.keyEnv], 'anthropic-version': '2023-06-01' } : authHeader(p);
  try {
    const r = await fetch(url, { headers, signal: AbortSignal.timeout(20000) });
    if (r.status === 401 || r.status === 403) return { error: 'the key was refused: check it, or make a new one' };
    if (!r.ok) return { error: `could not read the model list (HTTP ${r.status})` };
    const j = await r.json();
    return { ids: (j.data || []).map(m => String(m.id || '').replace(/^models\//, '')) };
  } catch (e) { return { error: 'could not reach the provider' }; }
}

// Every step of the chain, and for each one that can run: does its key work,
// and is its model still offered?
async function checkModels() {
  const out = [];
  for (const s of chain()) {
    let check = null;
    if (s.usable && PROVIDERS[s.provider] && PROVIDERS[s.provider].wire !== 'practice') {
      const l = await modelList(s);
      if (l.error) check = l.error;
      else if (l.ids && !l.ids.includes(s.model)) {
        const stem = s.model.split(/[-.]/)[0];
        const like = l.ids.filter(id => id.startsWith(stem)).slice(0, 6);
        check = `"${s.model}" is not offered any more${like.length ? `. Similar: ${like.join(', ')}` : ''}`;
      } else if (l.ids) check = 'key works, model exists';
    }
    out.push({ position: s.position, provider: s.provider, label: s.label, model: s.model, price: s.price, usable: s.usable, why: s.why, check });
  }
  return out;
}

module.exports = { PROVIDERS, chain, callChain, config, embedding, embed, checkModels };
