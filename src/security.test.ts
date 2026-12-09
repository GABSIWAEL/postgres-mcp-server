import assert from "node:assert/strict";
import test from "node:test";
import { capRows, clampRowLimit, validateReadOnlySelect } from "./security.js";

test("accepts SELECT statements and SELECT-based CTEs", () => {
  assert.equal(validateReadOnlySelect("  SELECT id FROM users "), "SELECT id FROM users");
  assert.equal(validateReadOnlySelect("WITH recent AS (SELECT 1) SELECT * FROM recent"), "WITH recent AS (SELECT 1) SELECT * FROM recent");
});

test("rejects empty SQL, non-SELECT starts, and semicolons", () => {
  for (const sql of ["", "UPDATE users SET name = 'x'", "SELECT 1; SELECT 2", "SELECT ';'"]) {
    assert.throws(() => validateReadOnlySelect(sql));
  }
});

test("caps the returned rows and flags truncation", () => {
  assert.deepEqual(capRows([1, 2, 3], 2), { rows: [1, 2], truncated: true });
  assert.deepEqual(capRows([1, 2], 2), { rows: [1, 2], truncated: false });
});

test("clamps oversized row limits and rejects invalid limits", () => {
  assert.equal(clampRowLimit(10_000), 1_000);
  assert.throws(() => clampRowLimit(0));
  assert.throws(() => clampRowLimit(1.5));
});
