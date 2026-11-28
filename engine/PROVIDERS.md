# AI providers: where to get a key, and what it costs

You need **at least one** key. Put each key in `engine/.env` yourself, in a
text editor, after the `=` on its line. Never paste a key into a chat.

**Set a spending limit on each provider's website.** The engine also stops
at `MONTHLY_LIMIT_USD`, but only a limit set with the provider stops charges.

Prices are US dollars per **million tokens**, as published in October 2026;
check the provider's page, because they change. A token is roughly
three-quarters of a word. A full 20-lesson unit outline and sequence usually
uses well under 100,000 tokens, so on the cheap models below a unit costs a
few cents.

| Provider | Key line in `.env` | Get a key | Model in the chain | In / out per million | Notes |
|---|---|---|---|---|---|
| **NVIDIA** | `NVIDIA_API_KEY`, `NVIDIA_MODEL` | build.nvidia.com → sign in → *Get API Key* | the model you choose | free tier | Rate-limited developer tier. Copy a model name from the catalog into `NVIDIA_MODEL` |
| **Alibaba Qwen** | `DASHSCOPE_API_KEY` | Alibaba Cloud Model Studio (international) → *API keys* | `qwen3.7-flash` | $0.03 / $0.13 | Keys work in one region only. If yours isn't international, change `DASHSCOPE_BASE_URL` |
| **Anthropic (Claude)** | `ANTHROPIC_API_KEY` | console.anthropic.com → *API keys* | `claude-haiku-5-5`, then `claude-sonnet-5-5` | Haiku $0.10 / $0.50 · Sonnet $2 / $10 | Needs prepaid credit. A Claude subscription is separate from API credit |
| **DeepSeek** | `DEEPSEEK_API_KEY` | platform.deepseek.com → *API keys* | `deepseek-v4-flash` | $0.14 / $0.28 | Needs a small top-up |
| **Google Gemini** | `GEMINI_API_KEY` | aistudio.google.com → *Get API key* | `gemini-flash-latest` | $0.50 / $3.00 | Has a free tier with lower limits. The name always points at Google's current Flash model |
| **OpenAI** | `OPENAI_API_KEY`, `OPENAI_MODEL` | platform.openai.com → *API keys* | the model you choose | set it in `model_chain.json` | Add the model's price to `config/model_chain.json` so costs are logged correctly |
| **OpenRouter** | `OPENROUTER_API_KEY`, `OPENROUTER_MODEL` | openrouter.ai → *Keys* | the model you choose | set it in `model_chain.json` | One key, many models |
| **A model on your own computer** | `LOCAL_AI_URL`, `LOCAL_AI_MODEL` (and `LOCAL_AI_KEY` only if your server asks for one) | none: you run it (Ollama, LM Studio, vLLM) | the model you run | free | Nothing leaves your school. Not in the general chain until you add a line for it; for feedback on student work it is used whenever `00_school/student_work.md` lists `local`. From the engine's container, a model on the same computer is usually at `http://host.docker.internal:11434/v1` (Ollama; on Linux, also add `extra_hosts: ["host.docker.internal:host-gateway"]` to the engine in `docker-compose.yml`) |

## Optional: library search by meaning (embeddings)

The classroom library searches by **words** with no key at all. If you also
want it to find passages by **meaning** (a search for "rubbing" finding a
passage about "friction"), name an embedding model in the `embeddings` block of
`config/model_chain.json`. It's off until you do, and never runs in practice
mode.

| Provider | `"provider"` | A current embedding model | Price per million tokens | Notes |
|---|---|---|---|---|
| Google Gemini | `gemini` | `gemini-embedding-001` | check Google's page | Uses your `GEMINI_API_KEY`. `gemini-embedding-2` is newer; the two can't be mixed |
| Alibaba Qwen | `dashscope` | `text-embedding-v4` | $0.07 | Takes 10 passages per request, so adding a long book takes a little longer |
| OpenAI | `openai` | `text-embedding-3-small` | check OpenAI's page | Uses your `OPENAI_API_KEY` |
| Your own computer | `local` | for example `nomic-embed-text` in Ollama | free | Set `LOCAL_AI_URL` |

Put the price in `price_per_m.in` so the cost is logged; if you leave it `null`
the engine logs the call and notes that the price is unknown. `min_similarity`
(0.35 to start) is how close in meaning a passage must be to count as found;
models differ, so if meaning searches bring back passages unrelated to the
words, raise it. Each passage is
turned into numbers once, when it's added. Each search costs one short call.

If you change the embedding model later, run
`docker compose -f engine/docker-compose.yml exec engine node library.js reindex --force`:
numbers from two different models can't be compared.

## Changing the order

The order is in `config/model_chain.json`, cheapest first. Move a line up or
down, or delete it. After you edit it, restart the engine:

```bash
docker compose -f engine/docker-compose.yml restart engine
```

## Checking which providers will run

```bash
docker compose -f engine/docker-compose.yml exec engine node chain.js
```

It lists every step, marks the ones that can run, and says why the others
can't (for example, "no key in .env"). It never prints a key.

## "Model not found"?

Providers rename and retire models. To check every model name in the order
against what each provider offers today (free, no AI call):

```bash
docker compose -f engine/docker-compose.yml exec engine node chain.js --check
```

It tests each key and each model name, and for a name that's gone, it lists
similar names that exist. Copy one into `config/model_chain.json` and restart
the engine.
