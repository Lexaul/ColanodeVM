# AI Provider Switching Guide (Local LLM <-> Cloud LLM)

This guide explains the thin `callLlm()` adapter architecture used by Colanode's read-only AI Q&A feature, and how to switch between **local models** (`llama-server`, Ollama, LM Studio, vLLM, MLX) and **cloud APIs** (OpenAI GPT, Google Gemini, OpenRouter, or future native adapters such as Anthropic Messages API) using `.env` configuration.

---

## 1. Why Isolate `callLlm()`?

Queue scheduling, access control (`collaborations` checks and worker-side TOCTOU re-verification), CJK 2-gram + English retrieval, `<note>` prompt-injection escaping, per-job `AbortController` cancellation, and the React UI are all completely provider-agnostic.

By isolating the outbound HTTP call inside `callLlm({ config, systemPrompt, userPrompt, signal })`:

- **OpenAI-compatible endpoints** (`llama-server`, Ollama, LM Studio, vLLM, MLX, OpenAI, Gemini OpenAI-compatible endpoint, OpenRouter) can be switched purely via `.env` with **zero code changes**.
- **Non-OpenAI-compatible native APIs** (such as direct Anthropic Messages API) or reasoning-model parameter differences (such as `max_completion_tokens` or omitting `temperature`) only require updating `callLlm()` without touching the queue, permissions, API contract, or frontend.

---

## 2. Architecture & Request Flow

```mermaid
flowchart TD
    UI["Colanode Web UI (Workspace level)<br/>Neutral i18n labels: Ask AI / AI service offline"] --> Worker["@colanode/client<br/>Shared DedicatedWorker"]
    Worker -->|"GET /ai/status"| StatusRoute["colanode_server: /ai/status"]
    Worker -->|"POST /ai/ask"| Queue["colanode_server: FIFO Queue<br/>concurrency = LOCAL_AI_CONCURRENCY"]

    StatusRoute --> EnabledCheck{"LOCAL_AI_ENABLED=true<br/>and Base URL / Model set?"}
    EnabledCheck -- "No" --> Disabled["Return enabled: false, reason: disabled"]
    EnabledCheck -- "Yes" --> HealthBranch{"LOCAL_AI_HEALTH_PATH"}
    HealthBranch -- "none (recommended for Cloud APIs)" --> AvailTrue["Skip probe -> available: true"]
    HealthBranch -- "/health or /v1/models (local)" --> Probe["Probe endpoint (2s timeout)<br/>Cache TTL: ok=20s / offline=5s"]
    Probe --> ProbeResult["Return available: true / false"]

    Queue --> AuthSearch["TOCTOU re-verify collaborations<br/>Read-only LEFT JOIN search + O(N) text extract<br/>note tag wrapping and escaping"]
    AuthSearch --> Adapter["Thin adapter: callLlm()"]

    Adapter --> LocalMode["Local OpenAI-compatible<br/>llama-server / Ollama / LM Studio<br/>(LAN HTTP, concurrency 1)"]
    Adapter --> CloudCompat["Cloud OpenAI-compatible<br/>OpenAI GPT / Gemini / OpenRouter<br/>(HTTPS + Bearer Key, concurrency 3-5)"]
    Adapter --> NativeFuture["Future optional: Native adapter<br/>Anthropic Claude Messages API"]

    LocalMode --> Sanitize["Strip think tags<br/>Return answer / sources / sourceCount / elapsedMs"]
    CloudCompat --> Sanitize
    NativeFuture --> Sanitize
```

---

## 3. Provider `.env` Comparison Matrix

All settings live in `hosting/docker/.env` (forwarded through `docker-compose.yaml` under `services.server.environment`), or under `"localAi"` in `config.json` (which takes precedence and supports `env://VAR_NAME` references):

| `.env` Variable | **`llama-server` (Local Example)** | **Ollama / LM Studio** | **OpenAI GPT** | **Google Gemini (OpenAI-compatible)** | **OpenRouter** | **Anthropic Claude (Future Native Adapter)** |
|---|---|---|---|---|---|---|
| `LOCAL_AI_ENABLED` | `true` | `true` | `true` | `true` | `true` | `true` |
| `LOCAL_AI_BASE_URL` | `http://192.168.1.100:8080/v1` | `http://<host>:11434/v1` (Ollama)<br>`http://<host>:1234/v1` (LM Studio) | `https://api.openai.com/v1` | `https://generativelanguage.googleapis.com/v1beta/openai` | `https://openrouter.ai/api/v1` | *(requires provider branch)* `https://api.anthropic.com/v1` |
| `LOCAL_AI_MODEL` | `your-model-name.gguf` | `qwen3:8b` | `gpt-4o-mini` / `gpt-4.1-mini` | `gemini-2.5-flash` | `anthropic/claude-sonnet-4` | `claude-sonnet-4-20250514` |
| `LOCAL_AI_API_KEY` | Empty or `--api-key` value | Usually empty | `sk-...` | Google AI Studio API key | `sk-or-v1-...` | `sk-ant-...` |
| `LOCAL_AI_HEALTH_PATH` | `/health` | `/v1/models` or `none` | `none` | `none` | `none` | `none` |
| `LOCAL_AI_CONCURRENCY` | `1` (leave extra slots free) | `1` (hardware dependent) | `3`-`5` | `3`-`5` | `3`-`5` | `3`-`5` |
| `LOCAL_AI_TIMEOUT_MS` | `90000` | `90000` | `60000` | `60000` | `60000` | `60000` |
| `LOCAL_AI_MAX_TOKENS` | `1536` | `1536` | `1536` | `1536` | `1536` | `1536` |
| `LOCAL_AI_MAX_CONTEXT_CHARS` | `12000` | `12000` | `12000` (or higher) | `12000` (or higher) | `12000` (or higher) | `12000` (or higher) |

---

## 4. Five Important Provider-Switching Rules

1. **Do not use `new URL('/chat/completions', baseUrl)`:**
   - If `baseUrl` includes a subpath (such as Gemini's `https://generativelanguage.googleapis.com/v1beta/openai`), `new URL('/chat/completions', baseUrl)` drops `/v1beta/openai` and produces a `404`.
   - Always concatenate `` `${baseUrl.replace(/\/+$/, '')}/chat/completions` ``.
2. **Set `LOCAL_AI_HEALTH_PATH=none` for cloud APIs:**
   - Cloud providers do not expose `llama-server`'s `/health` endpoint. Leaving it as `/health` causes `/ai/status` to receive `404` and keeps the UI button disabled.
3. **Omit `Authorization` header when `LOCAL_AI_API_KEY` is empty (applies to both `callLlm()` and `/ai/status`):**
   - Only send `Authorization: Bearer <key>` when `LOCAL_AI_API_KEY` is non-empty, avoiding spurious headers on unauthenticated local servers while ensuring key-protected `/v1/models` health probes do not fail with `401`.
4. **Reasoning-model compatibility:**
   - Responses are sanitized with `replace(/<think>[\s\S]*?<\/think>/gi, '').trim()`, which removes reasoning blocks from local models such as Qwen/DeepSeek with no side effects on GPT, Claude, or Gemini.
   - Models requiring `max_completion_tokens` or rejecting `temperature` can be handled inside `callLlm()` without changing callers.
5. **Data privacy awareness:**
   - When connected to a self-hosted LAN inference server, retrieved note excerpts stay inside your network.
   - When switched to a cloud API, retrieved `<note>` excerpts are sent to that external provider. Keep UI strings neutral (for example, "Ask AI") so users are not misled when changing providers.
