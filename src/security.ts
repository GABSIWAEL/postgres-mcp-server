export const MAX_ROW_LIMIT = 1_000;
export const DEFAULT_ROW_LIMIT = 100;
export const MAX_QUERY_LENGTH = 10_000;

export function validateReadOnlySelect(sql: string): string {
  const query = sql.trim();

  if (query.length === 0) {
    throw new Error("SQL query must not be empty.");
  }
  if (query.length > MAX_QUERY_LENGTH) {
    throw new Error(`SQL query must be ${MAX_QUERY_LENGTH} characters or fewer.`);
  }
  if (query.includes(";")) {
    throw new Error("Only a single SQL statement is allowed; semicolons are not permitted.");
  }
  if (!/^(?:SELECT|WITH)\b/i.test(query)) {
    throw new Error("Only SELECT queries and SELECT-based CTEs are allowed.");
  }

  return query;
}

export function clampRowLimit(limit: number): number {
  if (!Number.isInteger(limit) || limit < 1) {
    throw new Error("Row limit must be a positive integer.");
  }
  return Math.min(limit, MAX_ROW_LIMIT);
}

export function capRows<Row>(rows: Row[], limit: number): { rows: Row[]; truncated: boolean } {
  const rowLimit = clampRowLimit(limit);
  return {
    rows: rows.slice(0, rowLimit),
    truncated: rows.length > rowLimit,
  };
}
