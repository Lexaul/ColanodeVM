# Colanode AI Assistant Plugin (`colanode-plugin-ai`)

Standalone, read-only sidecar plugin for Colanode implementing the [Colanode Plugin Development Guide](../../docs/plugin-development.md).

## Features

- Connects strictly through Colanode's `/plugin-api/v1/*` gateway (zero direct database access).
- Works with any OpenAI-compatible `/chat/completions` provider (local or cloud).
- Task/overview intent retrieval with `[ ]` / `[x]` checkbox preservation.
- Small-workspace fallback (`<= 6` readable pages) and Title Router (`7–200` pages).
- Optional multimodal image understanding using `sharp` JPEG resizing/compression.
- Prompt-injection fencing with XML-escaped `<note>` delimiters and live cancellation.
- Self-contained sandbox-safe iframe UI (zero external CDNs, zero `innerHTML`, zero `localStorage`).

## Quick Start

1. Register the plugin in Colanode's `config.json`:

```json
{
  "plugins": {
    "enabled": true,
    "internalApiUrl": "http://server:3000",
    "entries": [
      {
        "id": "ai-assistant",
        "baseUrl": "http://plugin-ai:8090",
        "enabled": true,
        "defaultEnabled": false,
        "allowedScopes": ["pages:read", "files:read"],
        "timeoutMs": 30000
      }
    ]
  }
}
```

2. Configure LLM environment variables (see `.env.example`; `AI_*` variables are preferred and legacy `LOCAL_AI_*` names are also accepted as fallback).

3. Start Colanode with the AI plugin overlay:

```bash
cd hosting/docker
docker compose -f docker-compose.yaml -f docker-compose.ai.yaml --profile ai up -d
```

4. Enable **AI Assistant** under **Workspace Settings -> Plugins**.
