import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createPostgresMcpServer } from "./server.js";

const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  process.stderr.write("DATABASE_URL is required.\n");
  process.exitCode = 1;
} else {
  const { server, pool } = createPostgresMcpServer(connectionString);
  const transport = new StdioServerTransport();

  try {
    await server.connect(transport);
  } catch {
    process.stderr.write("Unable to start the PostgreSQL MCP server.\n");
    process.exitCode = 1;
    await server.close().catch(() => undefined);
    await pool.end().catch(() => undefined);
  }

  const shutdown = async () => {
    await server.close().catch(() => undefined);
    await pool.end().catch(() => undefined);
  };
  process.once("SIGINT", () => void shutdown());
  process.once("SIGTERM", () => void shutdown());
}
