import { Response } from "express";
import { SSEEventType } from "@apexbook/shared";

interface SSEClient {
  id: string;
  res: Response;
}

class EventBus {
  private clients: Map<string, SSEClient> = new Map();

  addClient(id: string, res: Response) {
    this.clients.set(id, { id, res });
  }

  removeClient(id: string) {
    this.clients.delete(id);
  }

  broadcast<T>(type: SSEEventType, data: T) {
    const message = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const [id, client] of this.clients.entries()) {
      try {
        client.res.write(message);
      } catch (err) {
        this.clients.delete(id);
      }
    }
  }

  getClientCount(): number {
    return this.clients.size;
  }
}

export const eventBus = new EventBus();
