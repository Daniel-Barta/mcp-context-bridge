// SharedContextStore — In-memory store for shared context threads within a single Node.js process/event loop.

export type ThreadStatus = "pending" | "in-progress" | "done";

export interface ContextMessage {
  source: string;
  content: string;
  timestamp: Date;
}

export interface ContextThread {
  key: string;
  status: ThreadStatus;
  messages: ContextMessage[];
}

export class SharedContextStore {
  private threads = new Map<string, ContextThread>();

  post(key: string, source: string, content: string): ContextThread | undefined {
    if (this.threads.has(key)) return undefined;

    const message: ContextMessage = { source, content, timestamp: new Date() };
    const thread: ContextThread = { key, status: "pending", messages: [message] };
    this.threads.set(key, thread);
    return thread;
  }

  reply(key: string, source: string, content: string): ContextThread | undefined {
    const thread = this.threads.get(key);
    if (!thread) return undefined;
    thread.messages.push({ source, content, timestamp: new Date() });
    return thread;
  }

  updateStatus(key: string, status: ThreadStatus): ContextThread | undefined {
    const thread = this.threads.get(key);
    if (!thread) return undefined;
    thread.status = status;
    return thread;
  }

  get(key: string): ContextThread | undefined {
    return this.threads.get(key);
  }

  list(source?: string, status?: ThreadStatus): ContextThread[] {
    let values = Array.from(this.threads.values());
    if (source) {
      values = values.filter((t) =>
        t.messages.some((m) => m.source.toLowerCase() === source.toLowerCase()),
      );
    }
    if (status) {
      values = values.filter((t) => t.status === status);
    }
    return values.sort((a, b) => {
      const aLast = a.messages[a.messages.length - 1].timestamp.getTime();
      const bLast = b.messages[b.messages.length - 1].timestamp.getTime();
      return bLast - aLast;
    });
  }

  remove(key: string): boolean {
    return this.threads.delete(key);
  }

  clear(): void {
    this.threads.clear();
  }
}
