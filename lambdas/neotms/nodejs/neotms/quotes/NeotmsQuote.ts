// SPDX-License-Identifier: MIT
//
// 견적서 (팀장님 2026-12-01, db/020_quote.sql).
//
// 프로젝트 상세의 [견적서 생성] 으로 만든 견적서를 프로젝트에 남긴다. 내용(doc)은 화면의 QuoteDoc JSON 그대로이고
// 서버는 모양을 따지지 않는다 — 크기만 막는다(DB CHECK 256KB). 계산·PDF·XLSX 는 모두 화면이 한다.
//   * 읽기: 프로젝트 읽기 권한.   * 만들기·고치기·지우기: 프로젝트 수정 권한 (라우트에서 건다).

import * as v from "valibot";
import { param, pgExecute, pgQuery, readId, readMoney, readText, type SqlOps, type SqlRow } from "../../../../common/layers/nodejs/utils/PostgresUtils.js";
import type { ResponseData } from "../../../../common/layers/nodejs/reqres/RequestResponse.js";
import { badRequest, created, notFound, ok, runDb } from "../NeotmsResult.js";
import type { WriteContext } from "../NeotmsWrite.js";
import { MoneySchema } from "../neotms.schemas.js";

/** doc 의 JSON 길이 상한 — DB CHECK(256KB) 보다 조금 작게 잡아 친절한 오류로 돌려준다. */
const DOC_MAX_CHARS = 200_000;

const DocSchema = v.pipe(
  v.record(v.string(), v.unknown()),
  v.check((d) => JSON.stringify(d).length <= DOC_MAX_CHARS, "견적서 내용이 너무 깁니다."),
);
const TitleSchema = v.optional(v.nullable(v.pipe(v.string(), v.trim(), v.maxLength(300))));

export const QuoteCreateSchema = v.object({
  title: TitleSchema,
  doc: DocSchema,
  total: v.optional(v.nullable(MoneySchema)),
  confirmed: v.optional(v.boolean()),
});
export type QuoteCreate = v.InferOutput<typeof QuoteCreateSchema>;

export const QuoteUpdateSchema = v.object({
  title: TitleSchema,
  doc: v.optional(DocSchema),
  total: v.optional(v.nullable(MoneySchema)),
  confirmed: v.optional(v.boolean()),
});
export type QuoteUpdate = v.InferOutput<typeof QuoteUpdateSchema>;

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

const SUMMARY_COLUMNS = `q.id, q.project_id, q.title, q.total, q.confirmed, q.created_at, q.created_by, q.updated_at, q.updated_by`;

const toSummary = (r: SqlRow): QuoteSummary => ({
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

const readDoc = (r: SqlRow): Record<string, unknown> => {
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

const QuoteGetOps = (id: string): SqlOps<QuoteRow | null> => ({
  sql: `SELECT ${SUMMARY_COLUMNS}, q.doc FROM quote q WHERE q.id = :id AND q.deleted = false`,
  parameters: [param("id", id, "id")],
  mapper: (rows) => (rows[0] ? { ...toSummary(rows[0]), doc: readDoc(rows[0]) } : null),
});

const QuoteCreateOps = (projectId: string, input: QuoteCreate, ctx: WriteContext): SqlOps<string | null> => ({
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

const QuoteUpdateOps = (id: string, input: QuoteUpdate, ctx: WriteContext): SqlOps<string | null> => {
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

const QuoteDeleteOps = (id: string, ctx: WriteContext): SqlOps<string | null> => ({
  sql: `UPDATE quote SET deleted = true, updated_at = now(), updated_by = :actor WHERE id = :id AND deleted = false RETURNING id`,
  parameters: [param("id", id, "id"), param("actor", ctx.actor)],
  mapper: (rows) => readId(rows[0] ?? {}, "id"),
});

/* -------------------------------------------------------------------------- */

export async function listQuotes(projectId: string): Promise<ResponseData<QuoteSummary[] | string>> {
  return runDb("list quotes", async () => ok((await pgQuery(QuoteListOps(projectId))).data));
}

export async function getQuote(id: string): Promise<ResponseData<QuoteRow | string>> {
  return runDb("get quote", async () => {
    const row = (await pgQuery(QuoteGetOps(id))).data;
    return row ? ok(row) : notFound("quote");
  });
}

export async function createQuote(
  projectId: string,
  input: QuoteCreate,
  ctx: WriteContext,
): Promise<ResponseData<QuoteRow | string>> {
  return runDb("create quote", async () => {
    const id = (await pgExecute(QuoteCreateOps(projectId, input, ctx))).data;
    if (!id) return notFound("project");
    const row = (await pgQuery(QuoteGetOps(id))).data;
    return row ? created(row) : notFound("quote");
  });
}

export async function updateQuote(id: string, input: QuoteUpdate, ctx: WriteContext): Promise<ResponseData<QuoteRow | string>> {
  if (Object.keys(input).length === 0) return badRequest("No editable field was supplied");
  return runDb("update quote", async () => {
    const done = (await pgExecute(QuoteUpdateOps(id, input, ctx))).data;
    if (!done) return notFound("quote");
    const row = (await pgQuery(QuoteGetOps(id))).data;
    return row ? ok(row) : notFound("quote");
  });
}

export async function deleteQuote(id: string, ctx: WriteContext): Promise<ResponseData<{ id: string } | string>> {
  return runDb("delete quote", async () => {
    const done = (await pgExecute(QuoteDeleteOps(id, ctx))).data;
    return done ? ok({ id }) : notFound("quote");
  });
}
