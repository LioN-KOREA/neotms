// SPDX-License-Identifier: MIT
//
// 견적서 SQL (db/003_quote.sql).

import type { QuoteCreate, QuoteUpdate } from "./NeotmsQuote.js";
import { type SqlOps, type SqlRow, param, readId, readMoney, readText } from "../../../../common/layers/nodejs/utils/PostgresUtils.js";
import type { WriteContext } from "../NeotmsWrite.js";

export type QuoteSummary = {
  id: string;
  projectId: string;
  title: string | null;
  total: string | null;
  confirmed: boolean;
  createdAt: string | null;
  createdBy: string | null;
  updatedAt: string | null;
  updatedBy: string | null;
};

export type QuoteRow = QuoteSummary & { doc: Record<string, unknown> };

export const SUMMARY_COLUMNS = `q.id, q.project_id, q.title, q.total, q.confirmed, q.created_at, q.created_by, q.updated_at, q.updated_by`;

export const toSummary = (r: SqlRow): QuoteSummary => ({
  id: readId(r, "id") ?? "",
  projectId: readId(r, "project_id") ?? "",
  title: readText(r, "title"),
  total: readMoney(r, "total"),
  confirmed: r["confirmed"] === true,
  createdAt: readText(r, "created_at"),
  createdBy: readText(r, "created_by"),
  updatedAt: readText(r, "updated_at"),
  updatedBy: readText(r, "updated_by"),
});

export const readDoc = (r: SqlRow): Record<string, unknown> => {
  const raw = r["doc"];
  if (raw && typeof raw === "object") return raw as Record<string, unknown>;
  if (typeof raw === "string") {
    try {
      return JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return {};
    }
  }
  return {};
};

export const QuoteListOps = (projectId: string): SqlOps<QuoteSummary[]> => ({
  sql: `SELECT ${SUMMARY_COLUMNS} FROM quote q WHERE q.project_id = :project_id AND q.deleted = false ORDER BY q.id DESC LIMIT 200`,
  parameters: [param("project_id", projectId, "id")],
  mapper: (rows) => rows.map(toSummary),
});

export const QuoteGetOps = (id: string): SqlOps<QuoteRow | null> => ({
  sql: `SELECT ${SUMMARY_COLUMNS}, q.doc FROM quote q WHERE q.id = :id AND q.deleted = false`,
  parameters: [param("id", id, "id")],
  mapper: (rows) => (rows[0] ? { ...toSummary(rows[0]), doc: readDoc(rows[0]) } : null),
});

export const QuoteCreateOps = (projectId: string, input: QuoteCreate, ctx: WriteContext): SqlOps<string | null> => ({
  sql: `
    INSERT INTO quote (project_id, title, doc, total, confirmed, created_by)
    SELECT p.id, :title, :doc, :total, COALESCE(:confirmed, false), :actor
      FROM project p WHERE p.id = :project_id
    RETURNING id`,
  parameters: [
    param("project_id", projectId, "id"),
    param("title", input.title ?? null),
    param("doc", input.doc, "json"),
    param("total", input.total ?? null, "money"),
    param("confirmed", input.confirmed ?? null, "bool"),
    param("actor", ctx.actor),
  ],
  mapper: (rows) => readId(rows[0] ?? {}, "id"),
});

export const QuoteUpdateOps = (id: string, input: QuoteUpdate, ctx: WriteContext): SqlOps<string | null> => {
  const sets: string[] = [];
  const parameters = [param("id", id, "id"), param("actor", ctx.actor)];
  if (input.title !== undefined) {
    sets.push("title = :title");
    parameters.push(param("title", input.title));
  }
  if (input.doc !== undefined) {
    sets.push("doc = :doc");
    parameters.push(param("doc", input.doc, "json"));
  }
  if (input.total !== undefined) {
    sets.push("total = :total");
    parameters.push(param("total", input.total, "money"));
  }
  if (input.confirmed !== undefined) {
    sets.push("confirmed = :confirmed");
    parameters.push(param("confirmed", input.confirmed, "bool"));
  }
  sets.push("updated_at = now()", "updated_by = :actor");
  return {
    sql: `UPDATE quote SET ${sets.join(", ")} WHERE id = :id AND deleted = false RETURNING id`,
    parameters,
    mapper: (rows) => readId(rows[0] ?? {}, "id"),
  };
};

export const QuoteDeleteOps = (id: string, ctx: WriteContext): SqlOps<string | null> => ({
  sql: `UPDATE quote SET deleted = true, updated_at = now(), updated_by = :actor WHERE id = :id AND deleted = false RETURNING id`,
  parameters: [param("id", id, "id"), param("actor", ctx.actor)],
  mapper: (rows) => readId(rows[0] ?? {}, "id"),
});
