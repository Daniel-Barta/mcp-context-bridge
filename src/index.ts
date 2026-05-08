// MCP Context Bridge — TypeScript implementation
// Both VS and IntelliJ Copilot instances connect to this single process,
// sharing the same in-memory context store.

import "dotenv/config";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import express from "express";
import { randomUUID } from "node:crypto";
import { SharedContextStore } from "./SharedContextStore.js";
import { registerTools } from "./BridgeTools.js";

function parsePort(value: string | undefined, defaultPort: number): number {
  if (value === undefined) {
    return defaultPort;
  }
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid PORT value "${value}". Expected an integer between 1 and 65535.`);
  }
  return port;
}

const HOST = process.env.HOST ?? "127.0.0.1";
const PORT = parsePort(process.env.PORT, 5100);

// Single shared store across all connections.
const store = new SharedContextStore();

const app = express();

// Body parsing for the /mcp endpoint.
app.use(express.json());

// Map to track active transports keyed by session ID.
const transports = new Map<string, StreamableHTTPServerTransport>();

app.all("/mcp", async (req, res) => {
  const sessionId = req.headers["mcp-session-id"] as string | undefined;

  if (sessionId && transports.has(sessionId)) {
    // Route to the existing session's transport.
    const transport = transports.get(sessionId)!;
    await transport.handleRequest(req, res, req.body);
    return;
  }

  // New connection: create a transport + server pair.
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: () => randomUUID(),
    onsessioninitialized: (id) => {
      transports.set(id, transport);
    },
  });

  transport.onclose = () => {
    const id = transport.sessionId;
    if (id) transports.delete(id);
  };

  // Each connection gets its own McpServer instance, but they all
  // share the same SharedContextStore — mirroring the C# singleton pattern.
  const server = new McpServer({
    name: "mcp-context-bridge",
    version: "1.0.0",
  });
  registerTools(server, store);

  await server.connect(transport);
  await transport.handleRequest(req, res, req.body);
});

app.listen(PORT, HOST, () => {
  console.log(`MCP Context Bridge listening on http://${HOST}:${PORT}`);
  console.log(`Configure any IDEs or assistants to connect to: http://${HOST}:${PORT}/mcp`);
});
