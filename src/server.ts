import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Pool, type PoolClient, type QueryResultRow } from "pg";
import { z } from "zod";
import {
  capRows,
  clampRowLimit,
  DEFAULT_ROW_LIMIT,
  MAX_ROW_LIMIT,
  validateReadOnlySelect,
} from "./security.js";

const STATEMENT_TIMEOUT_MS = 5_000;
const IDENTIFIER_PATTERN = /^[A-Za-z_][A-Za-z0-9_$]*$/;

function getAllowedSchemas(): string[] {
  const configured = process.env.PG_SCHEMA_ALLOWLIST ?? "public";
  const schemas = configured.split(",").map((schema) => schema.trim());

  if (schemas.length === 0 || schemas.some((schema) => !IDENTIFIER_PATTERN.test(schema))) {
    throw new Error("PG_SCHEMA_ALLOWLIST must contain comma-separated, unquoted schema names.");
  }
  return [...new Set(schemas)];
}

function toolText(value: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(value) }] };
}

function toolError(message: string) {
  return { content: [{ type: "text" as const, text: message }], isError: true };
}

async function inReadOnlyTransaction<T>(
  pool: Pool,
  schemas: string[],
  operation: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  let transactionOpen = false;

  try {
    await client.query("BEGIN TRANSACTION READ ONLY");
    transactionOpen = true;
    await client.query("SELECT set_config('statement_timeout', $1, true)", [
      `${STATEMENT_TIMEOUT_MS}ms`,
    ]);
    await client.query("SELECT set_config('search_path', $1, true)", [schemas.join(", ")]);

    const result = await operation(client);
    await client.query("COMMIT");
    transactionOpen = false;
    return result;
  } catch {
    if (transactionOpen) {
      try {
        await client.query("ROLLBACK");
      } catch {
        // Keep database errors out of tool output.
      }
    }
    throw new Error("Database request failed. Check server configuration and database permissions.");
  } finally {
    client.release();
  }
}

async function requireAllowedTable(
  client: PoolClient,
  schemas: string[],
  schema: string,
  table: string,
): Promise<void> {
  if (!schemas.includes(schema) || !IDENTIFIER_PATTERN.test(schema) || !IDENTIFIER_PATTERN.test(table)) {
    throw new Error("Table is not in the configured schema allowlist.");
  }

  const result = await client.query<{ table_name: string }>(
    `SELECT table_name
     FROM information_schema.tables
     WHERE table_schema = $1 AND table_name = $2
       AND table_type IN ('BASE TABLE', 'VIEW', 'FOREIGN')
     LIMIT 1`,
    [schema, table],
  );

  if (result.rowCount !== 1) {
    throw new Error("Table is not in the configured schema allowlist.");
  }
}

export function createPostgresMcpServer(connectionString: string) {
  const schemas = getAllowedSchemas();
  const pool = new Pool({
    connectionString,
    max: 2,
    connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 30_000,
    options: `-c default_transaction_read_only=on -c statement_timeout=${STATEMENT_TIMEOUT_MS}`,
  });
  const server = new McpServer(
    { name: "postgres-readonly", version: "1.0.0" },
    { maxToolInputElements: 100 },
  );

  server.registerTool(
    "list_tables",
    {
      title: "List database tables",
      description: "List accessible tables, views, and foreign tables in the configured schema allowlist.",
      inputSchema: {},
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async () => {
      try {
        const tables = await inReadOnlyTransaction(pool, schemas, async (client) => {
          const result = await client.query(
            `SELECT table_schema, table_name, table_type
             FROM information_schema.tables
             WHERE table_schema = ANY($1::text[])
               AND table_type IN ('BASE TABLE', 'VIEW', 'FOREIGN')
             ORDER BY table_schema, table_name`,
            [schemas],
          );
          return result.rows;
        });
        return toolText(tables);
      } catch {
        return toolError("Unable to list tables. Check database permissions and schema configuration.");
      }
    },
  );

  server.registerTool(
    "describe_table",
    {
      title: "Describe a database table",
      description:
        "Show column names, data types, and nullability for an accessible table in the configured schema allowlist.",
      inputSchema: {
        schema: z.string().min(1).max(63),
        table: z.string().min(1).max(63),
      },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async ({ schema, table }) => {
      try {
        const columns = await inReadOnlyTransaction(pool, schemas, async (client) => {
          await requireAllowedTable(client, schemas, schema, table);
          const result = await client.query(
            `SELECT column_name, data_type, is_nullable, ordinal_position
             FROM information_schema.columns
             WHERE table_schema = $1 AND table_name = $2
             ORDER BY ordinal_position`,
            [schema, table],
          );
          return result.rows;
        });
        return toolText({ schema, table, columns });
      } catch {
        return toolError("Unable to describe table. It may not be accessible in the configured schema allowlist.");
      }
    },
  );

  server.registerTool(
    "query",
    {
      title: "Run a read-only query",
      description:
        "Execute one SELECT query or SELECT-based CTE. Queries run in a read-only transaction and return at most 1,000 rows.",
      inputSchema: {
        sql: z.string().min(1).max(10_000),
        limit: z.number().int().min(1).max(MAX_ROW_LIMIT).default(DEFAULT_ROW_LIMIT),
      },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async ({ sql, limit }) => {
      let query: string;
      let rowLimit: number;
      try {
        query = validateReadOnlySelect(sql);
        rowLimit = clampRowLimit(limit);
      } catch (error) {
        return toolError(error instanceof Error ? error.message : "Invalid query.");
      }

      try {
        const result = await inReadOnlyTransaction(pool, schemas, async (client) => {
          return client.query<QueryResultRow>(
            `SELECT * FROM (\n${query}\n) AS mcp_query_result LIMIT $1`,
            [rowLimit + 1],
          );
        });
        const capped = capRows(result.rows, rowLimit);
        return toolText({ rows: capped.rows, rowCount: capped.rows.length, truncated: capped.truncated });
      } catch {
        return toolError("Query failed. Check SQL syntax and database permissions.");
      }
    },
  );

  return { server, pool };
}
