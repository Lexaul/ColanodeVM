export type FetchLike = typeof fetch;

export interface PluginSpaceSummary {
  id: string;
  name: string;
  createdAt: string;
}

export interface PluginPageSummary {
  id: string;
  title: string;
  spaceId: string;
  spaceName?: string;
  parentId: string | null;
  createdAt: string;
  updatedAt: string | null;
}

export interface PluginPageDetail extends PluginPageSummary {
  text: string;
  childPageIds: string[];
}

export interface PluginFileSummary {
  id: string;
  name: string;
  originalName: string;
  subtype: string;
  mimeType: string;
  extension: string;
  size: number;
  createdAt: string;
}

export const mapWithConcurrency = async <T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> => {
  if (items.length === 0) {
    return [];
  }

  const results = new Array<R>(items.length);
  let nextIndex = 0;
  const limit = Math.max(1, Math.min(concurrency, items.length));

  const runWorker = async (): Promise<void> => {
    let running = true;
    while (running) {
      const current = nextIndex++;
      if (current >= items.length) {
        running = false;
        break;
      }
      results[current] = await worker(items[current]!, current);
    }
  };

  await Promise.all(Array.from({ length: limit }, () => runWorker()));
  return results;
};

export class ColanodePluginClient {
  private readonly baseUrl: string;
  private readonly token: string;
  private readonly fetchFn: FetchLike;

  constructor(input: { apiUrl: string; token: string; fetchFn?: FetchLike }) {
    this.baseUrl = input.apiUrl.replace(/\/+$/, '');
    this.token = input.token;
    this.fetchFn = input.fetchFn ?? fetch;
  }

  private headers(): Record<string, string> {
    return {
      'x-colanode-plugin-token': this.token,
      accept: 'application/json',
    };
  }

  async listAccessibleSpaces(
    signal?: AbortSignal
  ): Promise<PluginSpaceSummary[]> {
    const response = await this.fetchFn(`${this.baseUrl}/spaces`, {
      method: 'GET',
      headers: this.headers(),
      signal,
    });

    if (response.status === 404 || response.status === 403) {
      return [];
    }

    if (!response.ok) {
      throw new Error(
        `Failed to list accessible spaces (HTTP ${response.status}).`
      );
    }

    const data = (await response.json()) as { spaces?: PluginSpaceSummary[] };
    return Array.isArray(data.spaces) ? data.spaces : [];
  }

  async listAccessiblePages(options?: {
    maxPages?: number;
    spaceId?: string;
    signal?: AbortSignal;
  }): Promise<PluginPageSummary[]> {
    const maxPages = options?.maxPages ?? 500;
    const collected: PluginPageSummary[] = [];
    let cursor: string | null = null;

    while (collected.length < maxPages) {
      const batchLimit = Math.min(200, maxPages - collected.length);
      const params = new URLSearchParams({ limit: String(batchLimit) });
      if (cursor) {
        params.set('cursor', cursor);
      }
      if (options?.spaceId) {
        params.set('spaceId', options.spaceId);
      }

      const response = await this.fetchFn(
        `${this.baseUrl}/pages?${params.toString()}`,
        {
          method: 'GET',
          headers: this.headers(),
          signal: options?.signal,
        }
      );

      if (!response.ok) {
        throw new Error(`Failed to list accessible pages (HTTP ${response.status}).`);
      }

      const data = (await response.json()) as {
        pages?: PluginPageSummary[];
        nextCursor?: string | null;
      };

      const batch = Array.isArray(data.pages) ? data.pages : [];
      collected.push(...batch);

      if (!data.nextCursor || batch.length === 0) {
        break;
      }

      cursor = data.nextCursor;
    }

    return collected.slice(0, maxPages);
  }

  async getPage(
    pageId: string,
    signal?: AbortSignal
  ): Promise<PluginPageDetail | null> {
    const response = await this.fetchFn(
      `${this.baseUrl}/pages/${encodeURIComponent(pageId)}`,
      {
        method: 'GET',
        headers: this.headers(),
        signal,
      }
    );

    if (response.status === 403 || response.status === 404) {
      return null;
    }

    if (!response.ok) {
      throw new Error(`Failed to fetch page (HTTP ${response.status}).`);
    }

    return (await response.json()) as PluginPageDetail;
  }

  async getPageFiles(
    pageId: string,
    signal?: AbortSignal
  ): Promise<PluginFileSummary[]> {
    const response = await this.fetchFn(
      `${this.baseUrl}/pages/${encodeURIComponent(pageId)}/files`,
      {
        method: 'GET',
        headers: this.headers(),
        signal,
      }
    );

    if (response.status === 403 || response.status === 404) {
      return [];
    }

    if (!response.ok) {
      throw new Error(`Failed to list page files (HTTP ${response.status}).`);
    }

    const data = (await response.json()) as { files?: PluginFileSummary[] };
    return Array.isArray(data.files) ? data.files : [];
  }

  async downloadFileBytes(
    fileId: string,
    maxBytes: number,
    signal?: AbortSignal
  ): Promise<Buffer> {
    const response = await this.fetchFn(
      `${this.baseUrl}/files/${encodeURIComponent(fileId)}/content`,
      {
        method: 'GET',
        headers: {
          'x-colanode-plugin-token': this.token,
        },
        signal,
      }
    );

    if (!response.ok) {
      throw new Error(`Failed to download file (HTTP ${response.status}).`);
    }

    const contentLength = response.headers.get('content-length');
    if (contentLength) {
      const length = Number(contentLength);
      if (Number.isFinite(length) && length > maxBytes) {
        throw new Error(`Image exceeds maximum allowed size of ${maxBytes} bytes.`);
      }
    }

    if (!response.body) {
      const buf = Buffer.from(await response.arrayBuffer());
      if (buf.byteLength > maxBytes) {
        throw new Error(`Image exceeds maximum allowed size of ${maxBytes} bytes.`);
      }
      return buf;
    }

    const reader = response.body.getReader();
    const chunks: Buffer[] = [];
    let total = 0;
    let reading = true;

    while (reading) {
      const { done, value } = await reader.read();
      if (done) {
        reading = false;
        break;
      }

      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel();
          throw new Error(
            `Image exceeds maximum allowed size of ${maxBytes} bytes.`
          );
        }
        chunks.push(Buffer.from(value));
      }
    }

    return Buffer.concat(chunks);
  }
}
