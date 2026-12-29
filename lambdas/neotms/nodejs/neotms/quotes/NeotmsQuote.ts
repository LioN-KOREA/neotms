// SPDX-License-Identifier: MIT
//
// 견적서 (팀장님 2026-12-01, db/020_quote.sql).
//
// 프로젝트 상세의 [견적서 생성] 으로 만든 견적서를 프로젝트에 남긴다. 내용(doc)은 화면의 QuoteDoc JSON 그대로이고
// 서버는 모양을 따지지 않는다 — 크기만 막는다(DB CHECK 256KB). 계산·PDF·XLSX 는 모두 화면이 한다.
//   * 읽기: 프로젝트 읽기 권한.   * 만들기·고치기·지우기: 프로젝트 수정 권한 (라우트에서 건다).

import * as v from "valibot";
import { pgExecute, pgQuery } from "../../../../common/layers/nodejs/utils/PostgresUtils.js";
import type { ResponseData } from "../../../../common/layers/nodejs/reqres/RequestResponse.js";
import { badRequest, created, notFound, ok, runDb } from "../NeotmsResult.js";
import type { WriteContext } from "../NeotmsWrite.js";
import { MoneySchema } from "../neotms.schemas.js";
import { QuoteCreateOps, QuoteDeleteOps, QuoteGetOps, QuoteListOps, QuoteRow, QuoteSummary, QuoteUpdateOps } from "./NeotmsQuote.dbops.js";

/** doc 의 JSON 길이 상한 — DB CHECK(256KB) 보다 조금 작게 잡아 친절한 오류로 돌려준다. */
const DOC_MAX_CHARS = 200_000;

const DocSchema = v.pipe(
  v.record(v.string(), v.unknown()),
  v.check((d) => JSON.stringify(d).length <= DOC_MAX_CHARS, "견적서 내용이 너무 깁니다."),
);
const TitleSchema = v.optional(v.nullable(v.pipe(v.string(), v.trim(), v.maxLength(300))));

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

export const QuoteCreateSchema = v.object({
  title: TitleSchema,
  doc: DocSchema,
  total: v.optional(v.nullable(MoneySchema)),
  confirmed: v.optional(v.boolean()),
});

export const QuoteUpdateSchema = v.object({
  title: TitleSchema,
  doc: v.optional(DocSchema),
  total: v.optional(v.nullable(MoneySchema)),
  confirmed: v.optional(v.boolean()),
});

export type QuoteCreate = v.InferOutput<typeof QuoteCreateSchema>;

export type QuoteUpdate = v.InferOutput<typeof QuoteUpdateSchema>;
