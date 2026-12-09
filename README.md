# PostgreSQL Read-only MCP Server

A stdio [Model Context Protocol](https://modelcontextprotocol.io/) server built with the official `@modelcontextprotocol/sdk`, TypeScript, Zod, and `pg`. It exposes read-only tools for table discovery, table descriptions, and bounded `SELECT` queries.

## Requirements

- Node.js 20 or newer
- PostgreSQL connection details for a dedicated **SELECT-only** database role

## Setup

```powershell
npm ci
Copy-Item .env.example .env
```

Set `DATABASE_URL` in the local `.env` file or in the process environment. Never commit `.env` or paste a production connection string into source control. The server does not print, include in tool results, or otherwise expose the connection string. `PG_SCHEMA_ALLOWLIST` is a comma-separated list of unquoted schema identifiers (defaults to `public`).

## Build, test, and lint

```powershell
npm run build
npm test
npm run lint
```

The tests cover SQL validation and row caps without connecting to a database.

## Run

```powershell
npm start
```

The process speaks MCP over standard input/output. Diagnostic messages, if any, go to standard error; stdout is reserved for MCP messages.

### VS Code / Copilot MCP configuration

The included `.vscode/mcp.json` is a local example. Build the project first, then open the folder in VS Code; the password prompt injects `DATABASE_URL` at launch. No real credentials are stored in the config. For other MCP clients, configure a stdio server with command `node`, argument `dist/index.js`, and `DATABASE_URL` set in the server's environment.

## Tools

- **`list_tables`** — lists accessible base tables, views, and foreign tables in the configured schemas.
- **`describe_table`** — accepts a schema and table name and returns the column names, data types, nullability, and ordinal positions. Names must match an accessible table in the allowlisted schemas.
- **`query`** — accepts one `SELECT` or SELECT-based `WITH` query and an optional row limit (default 100, maximum 1,000). It rejects semicolons and non-SELECT starts, runs the query in a read-only transaction, and returns at most the requested number of rows with a `truncated` indicator.

Every database operation uses a read-only transaction, a 5-second statement timeout, and connections started with `default_transaction_read_only=on`. Introspection uses parameterized queries. Table metadata tools are restricted to `PG_SCHEMA_ALLOWLIST`.

## Database permissions and security

**Use a dedicated PostgreSQL role that has only the required `CONNECT`, schema `USAGE`, and table/view `SELECT` privileges.** Grant only the schemas and objects this service needs. Application-side validation, read-only transactions, and PostgreSQL connection settings are defense-in-depth; they are not a substitute for a database role whose actual privileges prevent writes and access to unrelated data. Query validation is intentionally conservative but is not a full SQL parser, and the query tool relies on database permissions for table-level access.

Keep the server's environment private. Do not enable SQL/debug logging that could disclose query data or credentials. Tool errors intentionally avoid returning raw database errors.
