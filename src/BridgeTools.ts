// BridgeTools — MCP tools that provide shared context between AI assistants across IDEs.

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { SharedContextStore } from "./SharedContextStore.js";
import type { ContextThread, ContextMessage } from "./SharedContextStore.js";

function formatMessage(msg: ContextMessage, index: number): string {
  return `  #${index + 1} [${msg.source}] at ${msg.timestamp.toISOString()}:\n  ${msg.content}`;
}

function formatThread(thread: ContextThread): string {
  const header = `[${thread.key}] status: ${thread.status} (${thread.messages.length} message${thread.messages.length === 1 ? "" : "s"})`;
  const msgs = thread.messages.map((m, i) => formatMessage(m, i)).join("\n\n");
  return `${header}\n${msgs}`;
}

function formatThreadSummary(thread: ContextThread): string {
  const last = thread.messages[thread.messages.length - 1];
  return `[${thread.key}] status: ${thread.status}, ${thread.messages.length} msg(s), last from '${last.source}' at ${last.timestamp.toISOString()}`;
}

export function registerTools(server: McpServer, store: SharedContextStore): void {
  server.registerTool(
    "post_context",
    {
      description:
        "Start a new shared context thread for work that another AI assistant in a different IDE/repo needs to pick up. " +
        "Use this after you analyze code in the other repo, identify a required change, or need to hand off decisions or constraints. " +
        "The thread starts with status 'pending', so the other assistant can find it via list_contexts(status='pending'), read it with get_context, mark it 'in-progress', apply the fix, reply, and finally mark it 'done'. " +
        "The key is the topic name shared by both assistants (for example 'race-condition-fix' or 'api-contract'). " +
        "The key must be unique; if a thread with this key already exists, this returns an error instead of replacing it.",
      inputSchema: {
        key: z
          .string()
          .describe(
            "Short stable topic key used by both assistants for the same task. Prefer kebab-case names like 'race-condition-fix' or 'api-contract'.",
          ),
        source: z
          .string()
          .describe(
            "Which IDE/repo is posting this message. Use a consistent label like 'vscode-frontend' or 'intellij-backend' so list_contexts can filter by source.",
          ),
        content: z
          .string()
          .describe(
            "The handoff payload. Include the analysis, required changes, affected files or code locations, suggested fix, constraints, and any code snippets or test expectations the other assistant should act on.",
          ),
      },
    },
    async ({ key, source, content }) => {
      const thread = store.post(key, source, content);
      if (!thread) {
        return {
          content: [
            {
              type: "text" as const,
              text: `Thread '${key}' already exists. Use reply_context to add a message or remove_context before posting a new thread with the same key.`,
            },
          ],
          isError: true,
        };
      }

      const ts = thread.messages[0].timestamp.toISOString();
      return {
        content: [
          {
            type: "text" as const,
            text: `Thread '${key}' created (status: pending) from '${source}' at ${ts}`,
          },
        ],
      };
    },
  );

  server.registerTool(
    "reply_context",
    {
      description:
        "Add a reply to an existing shared context thread. " +
        "Use this after acting on a request from the other assistant: confirm what changed, report test results, share implementation details, or ask a follow-up question. " +
        "Replies stay in order under the same key so the full handoff history is preserved in one thread. " +
        "Typical workflow: get_context -> update_status('in-progress') -> make changes -> reply_context -> update_status('done').",
      inputSchema: {
        key: z
          .string()
          .describe(
            "The existing topic key to reply under. Use the same key as the original post; do not create a new one for the same task.",
          ),
        source: z
          .string()
          .describe(
            "Which IDE/repo is sending the reply, for example 'intellij-backend' after applying a backend fix.",
          ),
        content: z
          .string()
          .describe(
            "What happened after you picked up the task: files changed, exact fix applied, validation or tests run, remaining questions, or blockers.",
          ),
      },
    },
    async ({ key, source, content }) => {
      const thread = store.reply(key, source, content);
      if (!thread) {
        return {
          content: [
            {
              type: "text" as const,
              text: `No thread found for key '${key}'. Use post_context to start a new thread.`,
            },
          ],
          isError: true,
        };
      }
      const msgNum = thread.messages.length;
      return {
        content: [
          {
            type: "text" as const,
            text: `Reply #${msgNum} added to thread '${key}' from '${source}'.`,
          },
        ],
      };
    },
  );

  server.registerTool(
    "update_status",
    {
      description:
        "Update the lifecycle state of a shared context thread. " +
        "Use 'pending' for newly posted work, 'in-progress' when an assistant starts acting on it, and 'done' after the reply and implementation are complete. " +
        "This is how the other IDE can see whether work is waiting, actively being handled, or finished.",
      inputSchema: {
        key: z.string().describe("The topic key of the thread to update"),
        status: z
          .enum(["pending", "in-progress", "done"])
          .describe(
            "The new lifecycle state. Common sequence: post_context creates 'pending'; the worker sets 'in-progress' before making edits; after reply_context, set 'done'.",
          ),
      },
    },
    async ({ key, status }) => {
      const thread = store.updateStatus(key, status);
      if (!thread) {
        return {
          content: [
            {
              type: "text" as const,
              text: `No thread found for key '${key}'.`,
            },
          ],
          isError: true,
        };
      }
      return {
        content: [
          {
            type: "text" as const,
            text: `Thread '${key}' status updated to '${status}'.`,
          },
        ],
      };
    },
  );

  server.registerTool(
    "get_context",
    {
      description:
        "Read one shared context thread including its status and the full ordered message history. " +
        "Use this after list_contexts identifies a relevant key, or when you want to inspect the original request together with later replies before deciding what to do next.",
      inputSchema: {
        key: z
          .string()
          .describe(
            "The topic key to inspect, for example a pending item returned by list_contexts.",
          ),
      },
    },
    async ({ key }) => {
      const thread = store.get(key);
      if (!thread) {
        return {
          content: [
            {
              type: "text" as const,
              text: `No thread found for key '${key}'. Use list_contexts to see available threads.`,
            },
          ],
          isError: true,
        };
      }
      return {
        content: [{ type: "text" as const, text: formatThread(thread) }],
      };
    },
  );

  server.registerTool(
    "list_contexts",
    {
      description:
        "List shared context threads, optionally filtered by source or status. " +
        "This is usually the first tool to call when entering an IDE: check for status 'pending' to find new work, 'in-progress' to see what is already claimed, or 'done' to review completed handoffs.",
      inputSchema: {
        source: z
          .string()
          .optional()
          .describe(
            "Optional source filter such as 'vscode-frontend'. Use this when you only want threads created by a specific IDE/repo label.",
          ),
        status: z
          .enum(["pending", "in-progress", "done"])
          .optional()
          .describe(
            "Optional lifecycle filter. Typical usage is status='pending' when looking for new tasks to pick up.",
          ),
      },
    },
    async ({ source, status }) => {
      const threads = store.list(source, status);
      if (threads.length === 0) {
        const filters = [source && `source '${source}'`, status && `status '${status}'`]
          .filter(Boolean)
          .join(" and ");
        const msg = filters
          ? `No threads matching ${filters}.`
          : "No context threads yet. No other assistant has shared anything yet.";
        return { content: [{ type: "text" as const, text: msg }] };
      }
      const lines = [`Found ${threads.length} thread(s):`, ""];
      for (const thread of threads) {
        lines.push(formatThreadSummary(thread));
      }
      return { content: [{ type: "text" as const, text: lines.join("\n") }] };
    },
  );

  server.registerTool(
    "remove_context",
    {
      description:
        "Remove one shared context thread that is no longer relevant. " +
        "Use this for targeted cleanup of a specific finished or obsolete topic without clearing unrelated threads.",
      inputSchema: {
        key: z.string().describe("The specific topic key to remove from the shared store."),
      },
    },
    async ({ key }) => {
      const removed = store.remove(key);
      return {
        content: [
          {
            type: "text" as const,
            text: removed ? `Thread '${key}' removed.` : `No thread found for key '${key}'.`,
          },
        ],
        ...(removed ? {} : { isError: true }),
      };
    },
  );

  server.registerTool(
    "clear_all_contexts",
    {
      description:
        "Clear the entire shared context store across all topics. " +
        "Use this only when starting a completely new task or session and you intentionally want to discard every existing thread.",
      inputSchema: {},
    },
    async () => {
      store.clear();
      return {
        content: [{ type: "text" as const, text: "All context threads cleared." }],
      };
    },
  );
}
