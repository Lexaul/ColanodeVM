# Colanode Plugin Development Guide

Colanode supports optional, language-agnostic **sidecar plugins**. Plugins run as independent HTTP services (typically Docker containers) and integrate with Colanode through three minimal contracts:

1. **Manifest & health discovery** (`GET /manifest.json`, `GET /health`)
2. **Ingress reverse proxy** (sandboxed `<iframe>` panel hosted via Colanode Server with zero CORS/JWT exposure)
3. **Scoped read-only gateway** (`/plugin-api/v1/*` authorized with short-lived per-request plugin tokens)

Plugins never connect directly to PostgreSQL and never execute third-party JavaScript inside the main Colanode origin.

---

> **Reference implementation:** See [`https://github.com/Lexaul/ColanodeVM-plugin/tree/main/plugins/ai-assistant`](../https://github.com/Lexaul/ColanodeVM-plugin/tree/main/plugins/ai-assistantREADME.md) and [`hosting/docker/docker-compose.ai.yaml`](../hosting/docker/docker-compose.ai.yaml) for a production-grade sidecar plugin featuring async jobs, multimodal image processing, and a sandbox-safe bilingual UI.

## Architecture

```mermaid
flowchart TD
    Browser["Browser (Colanode Web)"] --> Sidebar["Dynamic Sidebar Slot"]
    Sidebar --> Panel["Right Panel: Sandboxed iframe"]
    Panel -->|"Relative requests via Ingress"| Server["colanode_server (/client/v1/plugins/ingress/:sessionId/*)"]
    Server -->|"Strips Authorization/Cookie<br/>Injects X-Colanode-Plugin-Token"| Sidecar["Plugin Container"]
    Sidecar -->|"HTTP GET + Scoped Token"| PluginApi["colanode_server (/plugin-api/v1/*)"]
    PluginApi --> DB["PostgreSQL & Storage<br/>(Space collaboration permissions enforced)"]
```

---

## Quick Start (5-Minute Minimal Plugin)

The example below uses only the built-in Node.js `http` module (no external dependencies). You can write plugins in Node.js, Python (FastAPI), Go, Rust, or any language capable of serving HTTP.

### 1. `server.mjs`

```js
import http from 'node:http';

const PORT = Number(process.env.PORT || 8090);

const manifest = {
  id: 'hello-notes',
  name: 'Hello Notes',
  version: '1.0.0',
  description: 'Shows the count of accessible pages in the current workspace.',
  icon: 'puzzle',
  minCoreVersion: '0.6.0',
  scopes: ['pages:read'],
  ui: {
    slot: 'sidebar',
    panelPath: '/panel',
    sandbox: 'allow-scripts allow-forms allow-downloads',
  },
  healthPath: '/health',
};

const panelHtml = `<!doctype html>
<html>
  <body style="font-family: system-ui, sans-serif; padding: 16px;">
    <h3>Hello Notes</h3>
    <button id="load">Count accessible pages</button>
    <pre id="out"></pre>
    <script>
      document.getElementById('load').addEventListener('click', async () => {
        const res = await fetch('./api/summary');
        const data = await res.json();
        document.getElementById('out').textContent = JSON.stringify(data, null, 2);
      });
      window.parent.postMessage({ type: 'colanode:ready' }, '*');
    </script>
  </body>
</html>`;

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', 'http://localhost');

  if (req.method === 'GET' && url.pathname === '/manifest.json') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(manifest));
    return;
  }

  if (req.method === 'GET' && url.pathname === '/health') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true }));
    return;
  }

  if (req.method === 'GET' && url.pathname === '/panel') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(panelHtml);
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/summary') {
    const token = req.headers['x-colanode-plugin-token'];
    const apiUrl = req.headers['x-colanode-api-url'];
    const apiRes = await fetch(`${apiUrl}/pages?limit=50`, {
      headers: { 'x-colanode-plugin-token': String(token || '') },
    });
    const body = await apiRes.json();
    res.writeHead(apiRes.status, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ count: body.pages?.length ?? 0, pages: body.pages }));
    return;
  }

  res.writeHead(404);
  res.end('Not found');
});

server.listen(PORT, '0.0.0.0');
```

### 2. `Dockerfile`

```dockerfile
FROM node:22-alpine
WORKDIR /app
COPY server.mjs .
EXPOSE 8090
CMD ["node", "server.mjs"]
```

### 3. `docker-compose.plugin.yaml`

```yaml
services:
  hello-notes:
    profiles:
      - hello-notes
    build: .
    container_name: colanode_plugin_hello_notes
    restart: unless-stopped
    networks:
      - colanode_network

networks:
  colanode_network:
    external: true
```

### 4. Register in `config.json`

Only server administrators can register plugin `baseUrl` entries in `config.json` (workspace members cannot point Colanode at arbitrary internal URLs).

```json
{
  "plugins": {
    "enabled": true,
    "internalApiUrl": "http://server:3000",
    "entries": [
      {
        "id": "hello-notes",
        "baseUrl": "http://hello-notes:8090",
        "enabled": true,
        "defaultEnabled": false,
        "allowedScopes": ["pages:read"],
        "timeoutMs": 30000
      }
    ]
  }
}
```

Restart `colanode_server`, then enable **Hello Notes** in **Workspace Settings -> Plugins**.

---

## `manifest.json` Reference

Every plugin must respond to `GET /manifest.json` with HTTP `200` and a JSON body (maximum 256 KB, redirects rejected):

| Field | Type | Required | Default | Rules / Description |
| :--- | :--- | :---: | :--- | :--- |
| `id` | `string` | Yes | — | Lowercase slug matching `/^[a-z0-9][a-z0-9-_]{0,63}$/`. Must match `entries[].id` in `config.json`. |
| `name` | `string` | Yes | — | Display name (1–80 chars). |
| `version` | `string` | Yes | — | Semver or version label (1–32 chars). |
| `description` | `string` | No | `""` | Short summary (max 500 chars). |
| `icon` | `string` | No | `"puzzle"` | Icon key from the supported list below. |
| `minCoreVersion` | `string` | No | `"0.6.0"` | Minimum compatible Colanode Core version. |
| `scopes` | `string[]` | No | `[]` | Requested scopes from `pages:read`, `files:read`. Effective scopes are intersected with `entries[].allowedScopes`. |
| `ui` | `object` | No | — | Optional UI slot configuration. |
| `ui.slot` | `string` | No | `"sidebar"` | Currently supports `"sidebar"`. |
| `ui.panelPath` | `string` | Yes (with `ui`) | — | Safe relative path starting with `/` (no `..`, `//`, `\`, `?`, `#`). |
| `ui.sandbox` | `string` | No | `"allow-scripts allow-forms allow-downloads"` | Whitespace-separated sandbox tokens from the allowlist below. |
| `healthPath` | `string` | No | `"/health"` | Safe relative path polled for HTTP `2xx` health checks. |

### Allowed Icon Keys

`sparkles`, `bot`, `puzzle`, `search`, `wrench`, `file-text`, `bar-chart`, `shield`, `globe`, `terminal`, `database`, `zap`, `book-open`, `image`, `languages`, `message-square`. Unrecognized values fall back to `puzzle`.

### Allowed `ui.sandbox` Tokens

Allowed: `allow-scripts`, `allow-forms`, `allow-downloads`, `allow-popups`, `allow-modals`.

Explicitly rejected (plugin will be marked unhealthy): `allow-same-origin`, `allow-top-navigation`, `allow-popups-to-escape-sandbox`, and any other unlisted token.

---

## Ingress Reverse Proxy Contract

When a user opens a plugin panel, Colanode creates a short-lived opaque ingress session (`cni_...`) and loads:

```text
<serverUrl>/client/v1/plugins/ingress/<sessionId><ui.panelPath>
```

Because the iframe is sandboxed without `allow-same-origin`, it runs with an opaque `Origin: null`. Relative requests such as `fetch('./api/summary')` are routed through the same ingress session prefix. Colanode allows `Origin: null` **only** under `/client/v1/plugins/ingress/*` with `credentials: false`.

### Headers Injected by Colanode

| Header | Description |
| :--- | :--- |
| `X-Colanode-Plugin-Token` | Fresh short-lived scoped plugin token (`cnp_...`, default TTL 300s). |
| `X-Colanode-Api-Url` | Base URL for `/plugin-api/v1` (uses `plugins.internalApiUrl` if configured). |
| `X-Colanode-Ingress-Path` | Current ingress base path (`/client/v1/plugins/ingress/<sessionId>`). |
| `X-Colanode-Workspace-Id` | Active workspace ID. |
| `X-Colanode-User-Id` | Active workspace user ID. |
| `X-Colanode-User-Role` | Current workspace role (`owner`, `admin`, `collaborator`, `guest`). |
| `X-Colanode-Locale` | Current UI locale (for example `en` or `zh-TW`). |
| `X-Colanode-Active-Node-Id` | Currently viewed node ID when applicable. |

### Header & Redirect Handling

- **Stripped from incoming requests:** `authorization`, `cookie`, `origin`, `referer`, `host`, `colanode-client-*`, `x-forwarded-*`, and any client-supplied `x-colanode-*`.
- **Stripped from plugin responses:** `set-cookie`, `x-frame-options`, `content-security-policy-report-only`, `content-length`, `content-encoding`, `access-control-*`, and hop-by-hop headers.
- **Added to responses:** `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff`, `Cache-Control: no-store`.
- **Redirects (`3xx`):** Relative `Location: /subpath` headers are rewritten under `X-Colanode-Ingress-Path`. Cross-origin/absolute redirects are rejected with HTTP `502`.
- **Response size limit:** 20 MB per proxied response.

Use relative URLs (`./api/...`) or prefix links with `X-Colanode-Ingress-Path` so routes work cleanly behind the proxy.

---

## Plugin API Reference (`/plugin-api/v1/*`)

Authenticate every request with either:

- `X-Colanode-Plugin-Token: cnp_...`, or
- `Authorization: Bearer cnp_...`

Every token is verified live against Redis and PostgreSQL. Disabling a plugin for a workspace or revoking a user's workspace/Space access takes effect immediately.

### `GET /plugin-api/v1/context`

No scope required. Returns the active user and workspace context.

```json
{
  "workspaceId": "01...",
  "userId": "01...",
  "userRole": "owner",
  "pluginId": "hello-notes",
  "scopes": ["pages:read"],
  "locale": "en"
}
```

### `GET /plugin-api/v1/spaces`

Required scope: `pages:read`. Lists all Spaces the user has active collaboration access to (including empty Spaces).

```json
{
  "spaces": [
    {
      "id": "01...",
      "name": "Engineering",
      "createdAt": "2026-01-01T00:00:00.000Z"
    }
  ]
}
```

### `GET /plugin-api/v1/pages`

Required scope: `pages:read`. Lists only pages inside Spaces the user has active collaboration access to.

Query parameters:
- `limit` (optional, `1`–`200`, default `50`)
- `cursor` (optional, pass `nextCursor` from previous page)
- `spaceId` (optional, filter to a single Space ID; returns empty if inaccessible)

Response:
```json
{
  "pages": [
    {
      "id": "01...",
      "title": "Project Plan",
      "spaceId": "01...",
      "spaceName": "Engineering",
      "parentId": "01...",
      "createdAt": "2026-01-01T00:00:00.000Z",
      "updatedAt": "2026-01-02T00:00:00.000Z"
    }
  ],
  "nextCursor": null
}
```

### `GET /plugin-api/v1/pages/:pageId`

Required scope: `pages:read`. Returns plain-text content (preserving `[ ]` / `[x]` task checkboxes) and direct child page IDs. Returns `404` if missing or in another workspace, `403` if the user lacks viewer access.

```json
{
  "id": "01...",
  "title": "Project Plan",
  "spaceId": "01...",
  "parentId": "01...",
  "text": "[ ] Finish spec\n[x] Review schema",
  "childPageIds": ["01..."],
  "createdAt": "2026-01-01T00:00:00.000Z",
  "updatedAt": "2026-01-02T00:00:00.000Z"
}
```

### `GET /plugin-api/v1/pages/:pageId/files`

Required scope: `files:read`. Lists completed (`ready` and uploaded) file attachments directly under `:pageId`.

```json
{
  "files": [
    {
      "id": "01...",
      "name": "diagram.png",
      "originalName": "diagram.png",
      "subtype": "image",
      "mimeType": "image/png",
      "extension": ".png",
      "size": 12450,
      "createdAt": "2026-01-01T00:00:00.000Z"
    }
  ]
}
```

### `GET /plugin-api/v1/files/:fileId/content`

Required scope: `files:read`. Streams file bytes via Colanode's configured storage backend (`file`, `s3`, `gcs`, or `azure`) with `X-Content-Type-Options: nosniff` and `Content-Disposition: inline`.

### Common Error Responses

| HTTP | Code | Meaning |
| :---: | :--- | :--- |
| `401` | `token_missing` / `token_invalid` | Missing, expired, or revoked plugin token or ingress session. |
| `403` | `plugin_scope_denied` | Plugin lacks the required scope (`pages:read` or `files:read`). |
| `403` | `forbidden` / `file_no_access` | User does not have access to the requested Space/page/file. |
| `404` | `not_found` / `file_not_found` | Node or uploaded file does not exist in this workspace. |

---

## `postMessage` UI Bridge

The host iframe communicates with Colanode using `window.parent.postMessage(...)`:

| Direction | `type` | Payload | Purpose |
| :--- | :--- | :--- | :--- |
| Plugin → Host | `colanode:ready` | `{ type: 'colanode:ready' }` | Requests the current workspace context immediately after load. |
| Host → Plugin | `colanode:context` | `{ type: 'colanode:context', workspaceId, locale, activeNodeId, theme }` | Sent on load and whenever the user switches pages, locale, or light/dark theme. |
| Plugin → Host | `colanode:navigate` | `{ type: 'colanode:navigate', nodeId }` | Navigates Colanode to a node ID matching `/^[a-z0-9]{20,36}$/i`. |

Always validate incoming message shapes inside your plugin panel before acting on them.

---

## Drop-In Configuration (`plugins/conf.d/`) & Catalog (`catalog.json`)

To keep core `config.json` clean when managing multiple plugins, Colanode supports loading per-plugin JSON files from a drop-in directory (`plugins.configDir`) alongside inline `plugins.entries[]` (duplicate `id` values are rejected rather than silently overwritten).

```json
{
  "plugins": {
    "enabled": true,
    "internalApiUrl": "http://server:3000",
    "configDir": "/plugins/conf.d",
    "catalogUrl": "file:///plugins/catalog.json"
  }
}
```

Place one JSON file per plugin inside `hosting/docker/plugins/conf.d/<plugin-id>.json` (files ending in `.example.json` are ignored):

```json
{
  "schemaVersion": 1,
  "id": "ai-assistant",
  "baseUrl": "http://plugin-ai:8090",
  "enabled": true,
  "defaultEnabled": false,
  "allowedScopes": ["pages:read", "files:read"],
  "timeoutMs": 30000
}
```

- **`schemaVersion`:** Identifies the config file format (`1`). Do **not** duplicate the plugin software version here; the authoritative plugin version comes from `GET /manifest.json` and the Docker image tag.
- **`minCoreVersion` enforcement:** Colanode compares its Core SemVer against `manifest.minCoreVersion` (`local` development builds are treated as compatible). Incompatible plugins are marked incompatible and cannot be enabled.
- **Hot refresh:** Clicking **Refresh** in **Workspace Settings -> Plugins** re-scans `configDir` and re-probes plugin manifests/health without restarting `colanode_server`.
- **Plugin Catalog (`plugins.catalogUrl`):** Accepts an `http(s)://` URL or `file://` path pointing to a `schemaVersion: 1` catalog JSON (see `hosting/docker/plugins/catalog.json`). Workspace Settings renders a **Catalog** tab showing installed/update/compatibility badges and one-click copyable `conf.d` JSON and Docker Compose commands.

---

## Security & Distribution Checklist

- Never request or expect PostgreSQL credentials or Colanode user JWTs.
- Request only the minimum scopes required in `manifest.json`.
- Serve all UI calls through relative paths so the ingress proxy handles auth and transport.
- Validate `X-Colanode-Active-Node-Id` and user inputs inside your plugin backend.
- Publish versioned multi-arch Docker images (`linux/amd64`, `linux/arm64`) with a matching `docker-compose.<plugin>.yaml` using Docker Compose `profiles`.
- Avoid putting internal hostnames or secrets in `manifest.json` or published images.


---

## Controlled Write Scopes (`pages:write`, `files:write`)

Write scopes are **disabled by default** in `conf.d/*.json` (`allowedScopes` defaults to `["pages:read", "files:read"]`). Administrators must explicitly opt in per plugin.

- `GET /plugin-api/v1/pages/:pageId?includeRawBlocks=1` (`pages:read`): Optionally includes raw `content` (`rich_text` blocks) and `avatar` for lossless export.
- `POST /plugin-api/v1/pages` (`pages:write`): Create-only endpoint for new pages or folders under an accessible parent (`space`, `folder`, or `page`) where the user holds `editor` or `admin` role. Returns `201 Created`.
- `POST /plugin-api/v1/pages/:pageId/document` (`pages:write`): Create-once endpoint that initializes a page's `rich_text` document via Yjs CRDT. Returns `409 Conflict` if a document already exists (non-destructive).
- `POST /plugin-api/v1/files` (`files:write`): Uploads a file (base64 payload, up to 15 MB, subject to workspace/user file size and storage limits) under an accessible parent where the user holds `editor` or `admin` role. Returns `201 Created`.
