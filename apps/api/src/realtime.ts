import type { Response } from 'express';

export interface BusClient {
  id: string;
  res: Response;
  userId: string;
  role: string;
}

/** In-process pub/sub for SSE. Swap for Redis pub/sub when running multiple API replicas. */
export class EventBus {
  clients = new Map<string, BusClient>();

  subscribe(client: BusClient): () => void {
    this.clients.set(client.id, client);
    return () => this.clients.delete(client.id);
  }

  publish(event: string, data: unknown, filter?: (c: BusClient) => boolean): void {
    const chunk = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const c of this.clients.values()) {
      if (filter && !filter(c)) continue;
      try {
        c.res.write(chunk);
      } catch {
        this.clients.delete(c.id);
      }
    }
  }

  closeAll(): void {
    for (const c of this.clients.values()) {
      try {
        c.res.end();
      } catch {
        /* noop */
      }
    }
    this.clients.clear();
  }
}
