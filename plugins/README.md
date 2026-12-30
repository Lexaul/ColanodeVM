# ColanodeVM Plugin Developer Handbook

> **Minimum Core Version:** ColanodeVM `>= 0.6.0` (Plugin Host)  
> **Official Plugins & Catalog Repository:** https://github.com/Lexaul/ColanodeVM-plugin  
> **Detailed Reference Spec:** [`docs/plugin-development.md`](../docs/plugin-development.md)

This handbook is written for developers who have **zero prior knowledge** of ColanodeVM internals and want to build, test, and deploy a standalone sidecar plugin from scratch.

---

## 1. Architecture at a Glance

ColanodeVM uses a **Sidecar Container + Ingress Reverse Proxy + Sandboxed iframe** plugin model:

- **Language-agnostic:** Build plugins in Node.js, Python (FastAPI/Flask), Go, Rust, or any language capable of serving HTTP/JSON.
- **No core rebuilds required:** A plugin runs as its own Docker container. Once registered via a drop-in JSON file, Colanode dynamically renders its sidebar icon and panel.
- **No direct database access:** Plugins **never** connect to PostgreSQL or mount Colanode storage directly. All workspace data is accessed strictly through Colanode's read-only `/plugin-api/v1/*` REST API, which enforces workspace and Space collaboration permissions automatically.
- **Strict browser isolation:** Plugin UIs run inside a sandboxed `<iframe>` (`Origin: null`, without `allow-same-origin`). All UI and API requests flow through Colanode's Ingress proxy—no extra public ports, TLS certificates, or CORS headaches.

### 1.1 System Architecture

```mermaid
flowchart TD
    User["User Browser (Colanode Web)"] --> Sidebar["Sidebar Plugin Slot<br/>(rendered from manifest.json)"]
    Sidebar --> Iframe["Right Panel: Sandboxed iframe<br/>(Origin: null, no allow-same-origin)"]

    Iframe -->|"postMessage<br/>colanode:ready / context / navigate"| HostUI["Colanode Host UI"]
    Iframe -->|"Relative ./api/...<br/>via Ingress Proxy"| Server["colanode_server (Host)"]

    Server -->|"1. Verify Ingress Session (cni_)<br/>2. Strip Cookie / User JWT<br/>3. Inject short-lived cnp_ token & X-Colanode-* headers"| Plugin["Your Plugin Container<br/>(Node.js / Python / Go / ...)"]

    Plugin -->|"HTTP GET + X-Colanode-Plugin-Token<br/>(scoped permissions only)"| PluginAPI["colanode_server<br/>/plugin-api/v1/*"]
    PluginAPI -->|"Enforces collaborations & ready files"| DataStore["PostgreSQL + File/Object Storage"]

    Plugin -.->|"Optional plugin-owned state"| OwnDB["Plugin Private Storage<br/>(e.g. local SQLite / Volume)"]
```

### 1.2 Request & Authorization Lifecycle

```mermaid
sequenceDiagram
    participant B as Browser (Host UI)
    participant I as Sandboxed iframe
    participant S as colanode_server (Ingress & API)
    participant P as Your Plugin Container

    Note over S,P: Startup or Hot Refresh (GET /plugins?refresh=1)
    S->>P: GET /manifest.json & GET /health
    P-->>S: Plugin metadata (id, icon, minCoreVersion, scopes)

    Note over B,P: User opens plugin from Sidebar
    B->>S: POST /client/v1/workspaces/:wsId/plugins/:id/session
    S-->>B: { sessionId: "cni_...", ingressUrl, sandbox }
    B->>I: Load iframe src = /client/v1/plugins/ingress/cni_.../panel
    I->>S: GET /client/v1/plugins/ingress/cni_.../panel
    S->>P: GET /panel (with X-Colanode-Plugin-Token, X-Colanode-Api-Url, X-Colanode-Locale...)
    P-->>S: HTML / CSS / JS
    S-->>I: Proxied response

    I->>B: postMessage({ type: "colanode:ready" })
    B->>I: postMessage({ type: "colanode:context", workspaceId, locale, theme, activeNodeId })

    Note over I,P: User interacts inside the panel
    I->>S: fetch("./api/action") (Origin: null)
    S->>P: Forward request + short-lived cnp_ token (5-min TTL)
    P->>S: GET /plugin-api/v1/spaces & /pages (with X-Colanode-Plugin-Token)
    S-->>P: Only Spaces/pages the signed-in user can access
    P-->>S: JSON or binary payload (<= 20 MB)
    S-->>I: Proxied response (Access-Control-Allow-Origin: *)
```

---

## 2. Database Access & Data Model

### 2.1 Why Direct PostgreSQL Access Is Not Allowed
Colanode stores documents as nested rich-text CRDT blocks across `nodes`, `node_paths`, `collaborations`, `documents`, and `uploads`. Querying PostgreSQL directly would bypass collaboration checks, expose incomplete uploads, and break on schema migrations.

Instead, Colanode exposes a stable, permission-filtered **read-only REST API (`/plugin-api/v1/*`)** that automatically:
- Enforces workspace isolation and Space `collaborations` permissions (private Spaces are never leaked).
- Extracts rich-text pages into clean plain text while preserving `[ ]` (open) and `[x]` (completed) task checkboxes.
- Exposes only completed (`ready`) file attachments via streaming downloads.

### 2.2 Logical Data Hierarchy

```text
Workspace (workspaceId)
 └── Space (spaceId, spaceName)           <- Permission boundary (collaborations)
      └── Page (id, title, parentId)      <- Supports nested subpages (childPageIds)
           ├── Plain Text Content         <- Clean text + "[ ]" / "[x]" task lines
           └── Ready File Attachments     <- Images, PDFs, generic files
```

### 2.3 Storing Plugin-Specific State
`/plugin-api/v1/*` is read-only. If your plugin needs persistent storage (such as search/OCR indexes, caches, or plugin-specific settings):
- Keep an isolated store inside your own container (for example SQLite backed by a Docker volume or a dedicated cache service).
- Always partition stored rows by `X-Colanode-Workspace-Id` (and `X-Colanode-User-Id` when user-scoped).
- **Never** rely on browser `localStorage` or `sessionStorage` inside the iframe (`Origin: null` throws `SecurityError`).

---

## 3. Required Endpoints Your Plugin Must Expose (Host -> Plugin)

Your HTTP service (listening on any container port, e.g. `8099`) must implement:

### 3.1 `GET /manifest.json` (Required)

```json
{
  "id": "my-plugin",
  "name": "My Plugin",
  "version": "1.0.0",
  "description": "Short summary displayed in Workspace Settings.",
  "icon": "puzzle",
  "minCoreVersion": "0.6.0",
  "scopes": ["pages:read"],
  "ui": {
    "slot": "sidebar",
    "panelPath": "/panel",
    "sandbox": "allow-scripts allow-forms allow-downloads"
  },
  "healthPath": "/health"
}
```

| Field | Required | Rules & Allowed Values |
|---|---|---|
| `id` | Yes | Unique slug matching `^[a-z0-9][a-z0-9-_]{1,63}$`; must match `id` in `conf.d/*.json` |
| `name` | Yes | Human-readable label shown in the sidebar tooltip and Workspace Settings |
| `version` | Yes | Plugin SemVer string (e.g. `1.0.0`) |
| `description` | Yes | Short capability summary |
| `icon` | Yes | Built-in icon key: `sparkles`, `bot`, `puzzle`, `search`, `wrench`, `file-text`, `bar-chart`, `shield`, `globe`, `terminal`, `database`, `zap`, `book-open`, `image`, `languages`, `message-square` |
| `minCoreVersion` | Optional | Minimum SemVer required from Colanode core (e.g. `"0.6.0"`). Older cores reject enabling with `400 plugin_incompatible` |
| `scopes` | Yes | Requested scopes: `"pages:read"`, `"files:read"` (must be a subset of `allowedScopes` in the admin's `conf.d/*.json`) |
| `ui.slot` | Yes | Currently `"sidebar"` (rendered below Spaces in the desktop sidebar) |
| `ui.panelPath` | Yes | Entry HTML path starting with `/` (e.g. `"/panel"`) |
| `ui.sandbox` | Yes | **Strict allowlist:** only `allow-scripts`, `allow-forms`, `allow-downloads`, `allow-popups` are permitted. `allow-same-origin` and `allow-top-navigation` are forbidden |
| `healthPath` | Optional | Health check endpoint; defaults to `"/health"` |

### 3.2 `GET /health` (Recommended)
Return HTTP `200` to mark the plugin healthy:
```json
{ "status": "ok", "plugin": "my-plugin", "version": "1.0.0" }
```

### 3.3 `GET /panel` and Static Assets (`./panel.css`, `./panel.js`)
- **Always use relative URLs** (`./panel.css`, `./panel.js`, `./api/...`). The browser loads the panel under `/client/v1/plugins/ingress/<sessionId>/panel`; root-relative paths like `/api/...` will miss the ingress prefix and return `404`.
- **Avoid external CDNs** so self-hosted air-gapped deployments work cleanly.
- **Avoid `innerHTML`** with note data; build DOM elements with `document.createElement` and `textContent`.

### 3.4 Headers Injected by Colanode Ingress Proxy
On every proxied request, `colanode_server` strips browser cookies and user Bearer tokens and injects:

| Header | Description | Example |
|---|---|---|
| `X-Colanode-Plugin-Token` | Short-lived scoped token (`cnp_...`, 5-min TTL, instantly revoked on plugin disable) | `cnp_...` |
| `X-Colanode-Api-Url` | Internal Colanode Plugin API base URL | `http://server:3000/plugin-api/v1` |
| `X-Colanode-Ingress-Path` | Active ingress path prefix | `/client/v1/plugins/ingress/cni_...` |
| `X-Colanode-Workspace-Id` | Current workspace ID | `01...` |
| `X-Colanode-User-Id` | Current workspace user ID | `01...` |
| `X-Colanode-User-Role` | Workspace role (`owner`, `admin`, `member`, `guest`) | `owner` |
| `X-Colanode-Locale` | Current UI locale (`en`, `zh-TW`, etc.) | `en` |
| `X-Colanode-Active-Node-Id` | *(Optional)* Active page ID when the panel opened | `01...` |

> **Limits & Auth:** Return `401 Unauthorized` on `/api/*` if `X-Colanode-Plugin-Token` or `X-Colanode-Api-Url` is missing. Proxied responses are capped at **20 MB** (`MAX_PROXY_RESPONSE_BYTES`).

---

## 4. Colanode Plugin REST API Reference (Plugin -> Host)

Base URL: value of `X-Colanode-Api-Url` (e.g. `http://server:3000/plugin-api/v1`).  
Authentication header:
```http
X-Colanode-Plugin-Token: <cnp_ token>
Accept: application/json
```
*(The server also accepts `Authorization: Bearer <cnp_ token>`, though `X-Colanode-Plugin-Token` is the primary contract header.)*

### 4.1 Endpoint Summary

| Method & Path | Required Scope | Purpose |
|---|---|---|
| `GET /context` | *(none)* | Inspect token workspace, user, role, granted scopes, and locale |
| `GET /spaces` | `pages:read` | List all Spaces the user can access (including empty Spaces) |
| `GET /pages` | `pages:read` | Paginated list of accessible page summaries (with `spaceName`) |
| `GET /pages/:pageId` | `pages:read` | Fetch full extracted plain text, `spaceName`, and child page IDs |
| `GET /pages/:pageId/files` | `files:read` | List completed (`ready`) file attachments on a page |
| `GET /files/:fileId/content` | `files:read` | Stream raw file attachment bytes |

### 4.2 Response Schemas

#### `GET /context`
```json
{
  "workspaceId": "01ws...",
  "userId": "01usr...",
  "userRole": "owner",
  "pluginId": "my-plugin",
  "scopes": ["pages:read", "files:read"],
  "locale": "en"
}
```

#### `GET /spaces`
```json
{
  "spaces": [
    {
      "id": "01sp...",
      "name": "Engineering",
      "createdAt": "2026-01-01T00:00:00.000Z"
    }
  ]
}
```
> **Backward compatibility tip:** Treat `404` on `/spaces` gracefully (fallback to `[]` and derive Space metadata from `/pages`) if you want your plugin to run against older hosts.

#### `GET /pages?limit=50&cursor=<id>&spaceId=<spaceId>`
- `limit`: `1..200` (default `50`)
- `cursor`: `nextCursor` from previous response
- `spaceId`: *(optional)* filter to a single accessible Space

```json
{
  "pages": [
    {
      "id": "01pg...",
      "title": "Project Plan",
      "spaceId": "01sp...",
      "spaceName": "Engineering",
      "parentId": "01sp...",
      "createdAt": "2026-01-01T00:00:00.000Z",
      "updatedAt": "2026-01-02T08:30:00.000Z"
    }
  ],
  "nextCursor": null
}
```

#### `GET /pages/:pageId`
> **Important:** Returns the page object directly at the **top level** (not wrapped inside `{ "page": ... }`).

```json
{
  "id": "01pg...",
  "title": "Project Plan",
  "spaceId": "01sp...",
  "spaceName": "Engineering",
  "parentId": "01sp...",
  "text": "[ ] Review architecture\n[x] Configure backups\nRegular paragraph text.",
  "childPageIds": ["01pg_child1"],
  "createdAt": "2026-01-01T00:00:00.000Z",
  "updatedAt": "2026-01-02T08:30:00.000Z"
}
```

#### `GET /pages/:pageId/files`
```json
{
  "files": [
    {
      "id": "01fl...",
      "name": "diagram.png",
      "originalName": "diagram.png",
      "subtype": "image",
      "mimeType": "image/png",
      "extension": ".png",
      "size": 48120,
      "createdAt": "2026-01-02T09:00:00.000Z"
    }
  ]
}
```

#### `GET /files/:fileId/content`
Returns raw file bytes with `Content-Type` and `Content-Disposition` headers. Returns `403` when forbidden or `404` when missing/not ready.

### 4.3 Standard Error Codes

| HTTP Status | `code` | Meaning |
|---|---|---|
| `401` | `token_missing` / `token_invalid` | Missing, expired, or immediately revoked token |
| `403` | `plugin_scope_denied` | Missing required scope (`pages:read` or `files:read`) |
| `403` | `forbidden` | User lacks collaboration access to the target Space/node |
| `404` | `not_found` | Resource not found or belongs to a different workspace |

---

## 5. Host <-> iframe `postMessage` Bridge

### 5.1 Signal Ready (Plugin -> Host)
Send `colanode:ready` once your script initializes to receive immediate context:
```js
window.parent.postMessage({ type: 'colanode:ready' }, '*');
```

### 5.2 Receive Live Context (Host -> Plugin)
Sent on init and whenever the user changes **theme**, **locale**, or **active page**:
```js
window.addEventListener('message', (event) => {
  const data = event.data;
  if (!data || data.type !== 'colanode:context') return;

  // {
  //   type: 'colanode:context',
  //   workspaceId: '01ws...',
  //   locale: 'en',            // 'en' | 'zh-TW' | ...
  //   theme: 'dark',           // 'light' | 'dark'
  //   activeNodeId: '01pg...'  // string | null
  // }
  document.documentElement.dataset.theme = data.theme;
});
```

### 5.3 Navigate to a Page (Plugin -> Host)
Jump directly to a Colanode page when the user clicks a result card:
```js
window.parent.postMessage(
  { type: 'colanode:navigate', nodeId: '01pg...' },
  '*'
);
```

### 5.4 Sandbox Frontend Rules
- Never touch `localStorage`, `sessionStorage`, `document.cookie`, or `window.parent.document` (throws `SecurityError` under `Origin: null`).
- For file exports (ZIP/CSV/JSON), fetch a `Blob` via `./api/...` and trigger a download using `URL.createObjectURL(blob)` + `<a download="...">`.

---

## 6. Five-Minute Minimal Working Examples

### Option A: Zero-Dependency Node.js (Node 22+ / 26)
```js
import http from 'node:http';

const MANIFEST = {
  id: 'hello-stats',
  name: 'Hello Stats',
  version: '1.0.0',
  description: 'Displays accessible Space and page counts.',
  icon: 'bar-chart',
  minCoreVersion: '0.6.0',
  scopes: ['pages:read'],
  ui: {
    slot: 'sidebar',
    panelPath: '/panel',
    sandbox: 'allow-scripts allow-forms allow-downloads',
  },
  healthPath: '/health',
};

const PANEL_HTML = `<!doctype html>
<html>
<head><meta charset="utf-8" /><title>Hello Stats</title></head>
<body style="font-family:sans-serif;padding:14px">
  <h3>Workspace Stats</h3>
  <pre id="out">Loading...</pre>
  <script>
    window.parent.postMessage({ type: 'colanode:ready' }, '*');
    fetch('./api/stats')
      .then(r => r.json())
      .then(d => { document.getElementById('out').textContent = JSON.stringify(d, null, 2); });
  </script>
</body>
</html>`;

http.createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');

  if (url.pathname === '/manifest.json') {
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify(MANIFEST));
  }
  if (url.pathname === '/health') {
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ status: 'ok' }));
  }
  if (url.pathname === '/panel') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    return res.end(PANEL_HTML);
  }
  if (url.pathname === '/api/stats') {
    const token = req.headers['x-colanode-plugin-token'];
    const apiUrl = req.headers['x-colanode-api-url'];
    if (!token || !apiUrl) {
      res.writeHead(401, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ error: 'Unauthorized' }));
    }
    const headers = { 'x-colanode-plugin-token': String(token) };
    const [spRes, pgRes] = await Promise.all([
      fetch(`${apiUrl}/spaces`, { headers }),
      fetch(`${apiUrl}/pages?limit=200`, { headers }),
    ]);
    const spaces = spRes.ok ? (await spRes.json()).spaces : [];
    const pages = pgRes.ok ? (await pgRes.json()).pages : [];
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ spaceCount: spaces.length, pageCount: pages.length }));
  }

  res.writeHead(404);
  res.end();
}).listen(8099, '0.0.0.0');
```

### Option B: Python FastAPI Skeleton
```python
import httpx
from fastapi import FastAPI, Header, HTTPException
from fastapi.responses import HTMLResponse

app = FastAPI()

@app.get("/manifest.json")
def manifest():
    return {
        "id": "hello-python",
        "name": "Hello Python",
        "version": "1.0.0",
        "description": "Minimal FastAPI plugin for Colanode.",
        "icon": "puzzle",
        "minCoreVersion": "0.6.0",
        "scopes": ["pages:read"],
        "ui": {
            "slot": "sidebar",
            "panelPath": "/panel",
            "sandbox": "allow-scripts allow-forms allow-downloads",
        },
        "healthPath": "/health",
    }

@app.get("/health")
def health():
    return {"status": "ok"}

@app.get("/panel", response_class=HTMLResponse)
def panel():
    return "<!doctype html><html><body><h3>Hello from FastAPI</h3></body></html>"

@app.get("/api/spaces")
async def list_spaces(
    x_colanode_plugin_token: str | None = Header(default=None),
    x_colanode_api_url: str | None = Header(default=None),
):
    if not x_colanode_plugin_token or not x_colanode_api_url:
        raise HTTPException(status_code=401, detail="Missing plugin headers")
    async with httpx.AsyncClient(timeout=15) as client:
        r = await client.get(
            f"{x_colanode_api_url.rstrip('/')}/spaces",
            headers={"x-colanode-plugin-token": x_colanode_plugin_token},
        )
        r.raise_for_status()
        return r.json()
```

---

## 7. Local Deployment, Drop-in Config & Catalog Registration

### Step 1: Run Your Container on `colanode_network`
Create `hosting/docker/plugins/compose/my-plugin.yaml`:
```yaml
services:
  plugin-my:
    profiles:
      - my-plugin
    image: ghcr.io/<your-org>/colanode-plugin-my:latest
    container_name: colanode_plugin_my
    restart: unless-stopped
    environment:
      PORT: '8099'
    networks:
      - colanode_network
```
Start the sidecar:
```bash
docker compose -f docker-compose.yaml -f plugins/compose/my-plugin.yaml --profile my-plugin up -d
```

### Step 2: Add a Drop-in File (No Server Restart Needed)
Create `hosting/docker/plugins/conf.d/my-plugin.json` (`*.example.json` files are ignored automatically):
```json
{
  "schemaVersion": 1,
  "id": "my-plugin",
  "baseUrl": "http://plugin-my:8099",
  "enabled": true,
  "defaultEnabled": false,
  "allowedScopes": ["pages:read"],
  "timeoutMs": 30000
}
```
Ensure `hosting/docker/config.json` enables the plugin host:
```json
{
  "plugins": {
    "enabled": true,
    "internalApiUrl": "http://server:3000",
    "configDir": "/plugins/conf.d",
    "catalogUrl": "https://raw.githubusercontent.com/Lexaul/ColanodeVM-plugin/main/catalog.json"
  }
}
```

### Step 3: Hot-Reload & Enable per Workspace
Open **Workspace Settings -> Plugins** in Colanode, click **Refresh** (`GET /plugins?refresh=1`), confirm the plugin shows **Healthy**, and toggle it on.

---

## 8. Pre-Release Compatibility Checklist

- [ ] **Manifest & Discovery:** `manifest.id` matches `conf.d/*.json`; `icon` is in the allowlist; `sandbox` omits `allow-same-origin`; `minCoreVersion` uses valid SemVer.
- [ ] **Auth & Isolation:** Missing `X-Colanode-Plugin-Token` returns `401`; never cache or mix data across workspaces; verify instant `401` after disabling the plugin.
- [ ] **API Contract & Fallback:** Parse `/pages/:pageId` as a top-level object; degrade gracefully if `/spaces` returns `404` on older servers.
- [ ] **Sandbox & UI Safety:** Use `./` relative URLs for all assets and API calls; zero `localStorage`/`sessionStorage`; zero external CDNs; zero `innerHTML`; handle `colanode:context` for light/dark theme, locale, and `activeNodeId`.
- [ ] **Resilience:** Surface clear error states and retry controls when upstream services time out or go offline.

---

## 9. Reference Implementations

Explore complete, tested production plugins in https://github.com/Lexaul/ColanodeVM-plugin :

- **`plugins/task-aggregator`** *(best starting template)*: Zero runtime npm dependencies, `pages:read` only, cross-Space `[ ]`/`[x]` scanning, bilingual light/dark UI.
- **`plugins/markdown-exporter`**: Zero runtime npm dependencies, `pages:read` + `files:read`, pure Node `zlib` UTF-8 ZIP export and sandboxed Blob download.
- **`plugins/ai-assistant`**: Async job queue (`202 Accepted` + polling), image compression, workspace grounding, and external OpenAI-compatible LLM integration.


---

## Controlled Write Scopes (`pages:write`, `files:write`)

Write scopes are **disabled by default** in `conf.d/*.json` (`allowedScopes` defaults to `["pages:read", "files:read"]`). Administrators must explicitly opt in per plugin.

- `GET /plugin-api/v1/pages/:pageId?includeRawBlocks=1` (`pages:read`): Optionally includes raw `content` (`rich_text` blocks) and `avatar` for lossless export.
- `POST /plugin-api/v1/pages` (`pages:write`): Create-only endpoint for new pages or folders under an accessible parent (`space`, `folder`, or `page`) where the user holds `editor` or `admin` role. Returns `201 Created`.
- `POST /plugin-api/v1/pages/:pageId/document` (`pages:write`): Create-once endpoint that initializes a page's `rich_text` document via Yjs CRDT. Returns `409 Conflict` if a document already exists (non-destructive).
- `POST /plugin-api/v1/files` (`files:write`): Uploads a file (base64 payload, up to 15 MB, subject to workspace/user file size and storage limits) under an accessible parent where the user holds `editor` or `admin` role. Returns `201 Created`.
