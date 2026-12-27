// SPDX-License-Identifier: MIT
//
// 카드결제 정산 첨부 (팀장님 2026-12-07, db/030). 메일 보내기는 넣지 않는다 (팀장님 2026-12-07, 필요 없음).
//
// 청구·정산 탭에서 정산 유형이 카드결제면 견적서·결제 영수증을 끌어다 놓는다.
//   * POST /projects/:id/billing/uploads   — 파일 올릴 주소 (S3 첨부 버킷 billing/<project id>/…, 만료 규칙 없음)
//   * GET  /projects/:id/billing/file?key= — 첨부 보기 (1분짜리 주소, 이 프로젝트 줄에 붙은 파일만)

import { randomBytes } from "node:crypto";
import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import * as v from "valibot";
import { param, pgQuery, type SqlOps } from "../../../../common/layers/nodejs/utils/PostgresUtils.js";
import type { RequestData, ResponseData } from "../../../../common/layers/nodejs/reqres/RequestResponse.js";
import { badRequest, notFound, ok, runDb } from "../NeotmsResult.js";
import { NeotmsEnv } from "../../../../common/layers/nodejs/env/NeotmsEnv.js";

const MAX_FILE_BYTES = 30 * 1024 * 1024;

export const BillingUploadSchema = v.object({
  fileName: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(300)),
  contentType: v.pipe(v.string(), v.trim(), v.maxLength(200)),
  sizeBytes: v.pipe(v.number(), v.integer(), v.minValue(1)),
});
export type BillingUpload = v.InferOutput<typeof BillingUploadSchema>;

let s3Client: S3Client | null = null;
const s3 = (): S3Client => (s3Client ??= new S3Client({}));
const safeKeyPart = (fileName: string): string =>
  fileName
    .replace(/[\\/]/g, "_")
    .replace(/[^\p{L}\p{N}._-]/gu, "_")
    .slice(0, 120);

/** 이 프로젝트의 첨부 키인지 — billing/<id>/ 아래, '..' 없음. 순수 함수 (시험용). */
export const isProjectBillingKey = (projectId: string, key: string): boolean => key.startsWith(`billing/${projectId}/`) && !key.includes("..");

const ProjectOps = (projectId: string): SqlOps<boolean> => ({
  sql: `SELECT 1 FROM project WHERE id = :id AND deleted = false`,
  parameters: [param("id", projectId, "id")],
  mapper: (rows) => rows.length > 0,
});

/** 그 키가 이 프로젝트의 저장된 줄에 붙어 있으면 이름·형식. */
const AttachedOps = (projectId: string, key: string): SqlOps<{ name: string; type: string | null } | null> => ({
  sql: `
    SELECT f->>'name' AS name, f->>'type' AS type
      FROM project_billing b, jsonb_array_elements(b.files) f
     WHERE b.project_id = :id AND f->>'key' = :key
     LIMIT 1`,
  parameters: [param("id", projectId, "id"), param("key", key)],
  mapper: (rows) => (rows[0] ? { name: String(rows[0]["name"] ?? "file"), type: (rows[0]["type"] as string | null) ?? null } : null),
});

export async function createBillingUpload(projectId: string, input: BillingUpload): Promise<ResponseData<{ uploadUrl: string; key: string } | string>> {
  const bucket = NeotmsEnv.NEOTMS_ATTACHMENT_BUCKET_NAME;
  if (!bucket) return { status: 500, body: "파일 저장소가 설정되어 있지 않습니다." };
  if (input.sizeBytes > MAX_FILE_BYTES) return badRequest("첨부 파일은 하나에 30MB 까지 올릴 수 있습니다.");
  return runDb("billing upload", async () => {
    if (!(await pgQuery(ProjectOps(projectId))).data) return notFound("project");
    const key = `billing/${projectId}/${randomBytes(18).toString("base64url")}/${safeKeyPart(input.fileName)}`;
    const uploadUrl = await getSignedUrl(s3(), new PutObjectCommand({ Bucket: bucket, Key: key, ContentType: input.contentType || "application/octet-stream" }), {
      expiresIn: 15 * 60,
    });
    return ok({ uploadUrl, key });
  });
}

export async function billingFileUrl(projectId: string, request: RequestData): Promise<ResponseData<{ url: string } | string>> {
  const bucket = NeotmsEnv.NEOTMS_ATTACHMENT_BUCKET_NAME;
  if (!bucket) return { status: 500, body: "파일 저장소가 설정되어 있지 않습니다." };
  const key = request.queryParams?.["key"] ?? "";
  if (!isProjectBillingKey(projectId, key)) return badRequest("파일을 찾지 못했습니다.");
  return runDb("billing file", async () => {
    const f = (await pgQuery(AttachedOps(projectId, key))).data;
    if (!f) return notFound("file");
    const url = await getSignedUrl(
      s3(),
      new GetObjectCommand({
        Bucket: bucket,
        Key: key,
        ResponseContentDisposition: `inline; filename*=UTF-8''${encodeURIComponent(f.name)}`,
        ...(f.type ? { ResponseContentType: f.type } : {}),
      }),
      { expiresIn: 60 },
    );
    return ok({ url });
  });
}
