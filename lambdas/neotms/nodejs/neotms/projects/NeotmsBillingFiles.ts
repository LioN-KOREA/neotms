// SPDX-License-Identifier: MIT
//
// 카드결제 정산 첨부 (팀장님 2026-12-07, db/030). 메일 보내기는 넣지 않는다 (팀장님 2026-12-07, 필요 없음).
//
// 청구·정산 탭에서 정산 유형이 카드결제면 견적서·결제 영수증을 끌어다 놓는다.
//   * POST /projects/:id/billing/uploads   — 파일 올릴 주소 (S3 첨부 버킷 billing/<project id>/…, 만료 규칙 없음)
//   * GET  /projects/:id/billing/file?key= — 첨부 보기 (1분짜리 주소, 이 프로젝트 줄에 붙은 파일만)

import { randomBytes } from "node:crypto";
import * as v from "valibot";
import { pgQuery } from "../../../../common/layers/nodejs/utils/PostgresUtils.js";
import {
  generateS3PresignedGetURL,
  generateS3PresignedUploadURL,
} from "../../../../common/layers/nodejs/utils/S3Utils.js";
import type { RequestData, ResponseData } from "../../../../common/layers/nodejs/reqres/RequestResponse.js";
import { badRequest, notFound, ok, runDb, s3Failure } from "../NeotmsResult.js";
import { NeotmsEnv } from "../../env/NeotmsEnv.js";
import { AttachedFileOps, ProjectExistsOps } from "./NeotmsBillingFiles.dbops.js";

const MAX_FILE_BYTES = 30 * 1024 * 1024;

export const BillingUploadSchema = v.object({
  fileName: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(300)),
  contentType: v.pipe(v.string(), v.trim(), v.maxLength(200)),
  sizeBytes: v.pipe(v.number(), v.integer(), v.minValue(1)),
});
export type BillingUpload = v.InferOutput<typeof BillingUploadSchema>;

const safeKeyPart = (fileName: string): string =>
  fileName
    .replace(/[\\/]/g, "_")
    .replace(/[^\p{L}\p{N}._-]/gu, "_")
    .slice(0, 120);

/** 이 프로젝트의 첨부 키인지 — billing/<id>/ 아래, '..' 없음. 순수 함수 (시험용). */
export const isProjectBillingKey = (projectId: string, key: string): boolean => key.startsWith(`billing/${projectId}/`) && !key.includes("..");

export async function createBillingUpload(projectId: string, input: BillingUpload): Promise<ResponseData<{ uploadUrl: string; key: string } | string>> {
  const bucket = NeotmsEnv.NEOTMS_ATTACHMENT_BUCKET_NAME;
  if (!bucket) return { status: 500, body: "파일 저장소가 설정되어 있지 않습니다." };
  if (input.sizeBytes > MAX_FILE_BYTES) return badRequest("첨부 파일은 하나에 30MB 까지 올릴 수 있습니다.");
  return runDb("billing upload", async () => {
    if (!(await pgQuery(ProjectExistsOps(projectId))).data) return notFound("project");
    const key = `billing/${projectId}/${randomBytes(18).toString("base64url")}/${safeKeyPart(input.fileName)}`;
    const signed = await generateS3PresignedUploadURL(
      key,
      input.contentType || "application/octet-stream",
      bucket,
      15 * 60,
    );
    if (!signed.success) return s3Failure("billing upload", signed);
    return ok({ uploadUrl: signed.data, key });
  });
}

export async function billingFileUrl(projectId: string, request: RequestData): Promise<ResponseData<{ url: string } | string>> {
  const bucket = NeotmsEnv.NEOTMS_ATTACHMENT_BUCKET_NAME;
  if (!bucket) return { status: 500, body: "파일 저장소가 설정되어 있지 않습니다." };
  const key = request.queryParams?.["key"] ?? "";
  if (!isProjectBillingKey(projectId, key)) return badRequest("파일을 찾지 못했습니다.");
  return runDb("billing file", async () => {
    const f = (await pgQuery(AttachedFileOps(projectId, key))).data;
    if (!f) return notFound("file");
    const signed = await generateS3PresignedGetURL(key, bucket, {
      fileName: f.name,
      disposition: "inline",
      ...(f.type ? { contentType: f.type } : {}),
      expiresInSec: 60,
    });
    if (!signed.success) return s3Failure("billing file", signed);
    return ok({ url: signed.data });
  });
}
