// SPDX-License-Identifier: MIT
//
// 오류 보고 (팀장님 2026-12-15, db/047_error_report.sql).
//
//   * POST  /api/v0/error-reports          — 누구나 (anyStaff). 머리줄 [오류 보고] 창의 [전송].
//       내용·위치·직전 행동 기록·오류 글·브라우저 정보를 저장하고, 캡처가 있으면 S3 에 바로 올릴 주소를 돌려준다
//       (첨부 버킷 error-report/ 아래 — 만료 규칙 없는 접두어, AWS 설정 변경 없음). 시스템관리자에게 앱 알림.
//   * GET   /api/v0/error-reports          — 운영관리 > 오류보고 (ERROR_REPORT_READ). ?state=open|done|all
//   * GET   /api/v0/error-reports/:id      — 한 건 + 캡처 보기 주소(5분).
//   * PATCH /api/v0/error-reports/:id      — 처리 체크 {done, note}.
//
// 행동 기록·오류 글은 화면이 모아 보낸다 (frontend shared/errorReport/actionLog.ts) — 서버는 크기만 자른다.

import { randomBytes } from "node:crypto";
import {
  generateS3PresignedGetURL,
  generateS3PresignedUploadURL,
} from "../../../../common/layers/nodejs/utils/S3Utils.js";
import * as v from "valibot";
import { pgExecute, pgQuery, readText } from "../../../../common/layers/nodejs/utils/PostgresUtils.js";
import type { NeotmsCaller } from "../../auth/NeotmsAuthGuard.js";
import { NEOTMS_PERMISSION_ERROR_REPORT_READ } from "../../auth/NeotmsAuthorities.js";
import type { ResponseData } from "../../../../common/layers/nodejs/reqres/RequestResponse.js";
import { badRequest, notFound, ok, runDb } from "../NeotmsResult.js";
import { NeotmsEnv } from "../../env/NeotmsEnv.js";
import {
  AdminStaffOps,
  toRow,
  ErrorReportGetOps,
  ErrorReportInsertOps,
  ErrorReportListOps,
  ErrorReportNoticeOps,
  ErrorReportPatchOps,
} from "./NeotmsErrorReport.dbops.js";

const MAX_SHOT_BYTES = 8 * 1024 * 1024;
const MAX_LOG = 30;

const short = (max: number) => v.pipe(v.string(), v.transform((s) => s.slice(0, max)));
const LogItemSchema = v.object({
  at: short(40),
  kind: short(30),
  text: short(500),
});

export const ErrorReportCreateSchema = v.object({
  message: v.pipe(v.string(), v.trim(), v.minLength(1, "무슨 일이 있었는지 적어 주세요."), v.maxLength(4000)),
  locationPath: v.optional(v.nullable(short(1000)), null),
  locationLabel: v.optional(v.nullable(short(300)), null),
  actions: v.optional(v.pipe(v.array(LogItemSchema), v.transform((a) => a.slice(-MAX_LOG))), []),
  errors: v.optional(v.pipe(v.array(LogItemSchema), v.transform((a) => a.slice(-MAX_LOG))), []),
  env: v.optional(v.record(v.string(), v.union([v.string(), v.number(), v.boolean(), v.null()])), {}),
  shot: v.optional(
    v.nullable(
      v.object({
        contentType: v.picklist(["image/jpeg", "image/png"]),
        sizeBytes: v.pipe(v.number(), v.integer(), v.minValue(1)),
      }),
    ),
    null,
  ),
});
export type ErrorReportCreate = v.InferOutput<typeof ErrorReportCreateSchema>;

export const ErrorReportPatchSchema = v.object({
  done: v.boolean(),
  note: v.optional(v.nullable(v.pipe(v.string(), v.trim(), v.maxLength(2000))), null),
});
export type ErrorReportPatch = v.InferOutput<typeof ErrorReportPatchSchema>;

export interface ErrorReportRow {
  id: string;
  createdAt: string | null;
  staffName: string | null;
  locationPath: string | null;
  locationLabel: string | null;
  message: string;
  hasShot: boolean;
  done: boolean;
  doneAt: string | null;
  doneBy: string | null;
  doneNote: string | null;
}
export interface ErrorReportDetail extends ErrorReportRow {
  actions: unknown[];
  errors: unknown[];
  env: Record<string, unknown>;
  shotUrl: string | null;
}

const json = <T>(x: unknown, fallback: T): T => {
  if (x === null || x === undefined) return fallback;
  if (typeof x === "string") {
    try {
      return JSON.parse(x) as T;
    } catch {
      return fallback;
    }
  }
  return x as T;
};

/** hasPermission 과 같은 규칙 (시스템관리자 속성은 통과) — 가드 모듈을 값으로 불러오지 않으려고 여기 둔다 (jest). */
export const mayReadErrorReports = (caller: Pick<NeotmsCaller, "isSuperuser" | "permissions">): boolean =>
  caller.isSuperuser || caller.permissions.has(NEOTMS_PERMISSION_ERROR_REPORT_READ);

/** [전송] — 저장하고, 캡처가 있으면 올릴 주소를 준다. */
export async function createErrorReport(
  caller: NeotmsCaller,
  input: ErrorReportCreate,
): Promise<ResponseData<{ id: string; uploadUrl: string | null } | string>> {
  const bucket = NeotmsEnv.NEOTMS_ATTACHMENT_BUCKET_NAME;
  let shotKey: string | null = null;
  let uploadUrl: string | null = null;
  if (input.shot) {
    if (input.shot.sizeBytes > MAX_SHOT_BYTES) return badRequest("캡처가 너무 큽니다 (8MB 까지).");
    if (bucket) {
      const month = new Date().toISOString().slice(0, 7);
      shotKey = `error-report/${month}/${randomBytes(18).toString("base64url")}.${input.shot.contentType === "image/png" ? "png" : "jpg"}`;
      const signed = await generateS3PresignedUploadURL(shotKey, input.shot.contentType, bucket, 15 * 60);
      /*
       * A failed presign leaves uploadUrl null and the report is still filed, the same as when no
       * bucket is configured at all. Deliberate: this endpoint exists because something already
       * went wrong for the person, and refusing their report over its screenshot would lose the
       * report as well as the picture.
       */
      if (signed.success) {
        uploadUrl = signed.data;
      } else {
        shotKey = null;
        console.error(`[neotms] error report shot upload presign failed : S3 ${String(signed.status)} ${signed.message}`);
      }
    }
  }
  const who = caller.name || caller.mgrId;
  return runDb("create error report", async () => {
    const id = (
      await pgQuery(ErrorReportInsertOps(caller.staffId, who, input, shotKey))
    ).data;
    if (!id) return { status: 500, body: "오류 보고를 저장하지 못했습니다." };
    // 시스템관리자에게 앱 알림 (팀장님 2026-12-15). 알림이 실패해도 보고는 남는다.
    try {
      const admins = (await pgQuery(AdminStaffOps(caller.staffId))).data;
      const where = input.locationLabel || input.locationPath || "";
      const text = `${where ? `[${where}] ` : ""}${input.message}`.slice(0, 500);
      for (const staffId of admins) {
        await pgExecute(ErrorReportNoticeOps(staffId, text, who));
      }
    } catch (err) {
      console.warn("error report notice failed", err);
    }
    return ok({ id, uploadUrl });
  });
}

export async function listErrorReports(
  caller: NeotmsCaller,
  query: Record<string, string | undefined>,
): Promise<ResponseData<{ items: ErrorReportRow[] } | string>> {
  if (!mayReadErrorReports(caller)) return { status: 403, body: "오류 보고는 시스템관리자만 볼 수 있습니다." };
  const state = query["state"] === "done" ? "done" : query["state"] === "all" ? "all" : "open";
  return runDb("list error reports", async () => {
    const rows = (
      await pgQuery(ErrorReportListOps(state))
    ).data;
    return ok({ items: rows });
  });
}

export async function getErrorReport(caller: NeotmsCaller, id: string): Promise<ResponseData<ErrorReportDetail | string>> {
  if (!mayReadErrorReports(caller)) return { status: 403, body: "오류 보고는 시스템관리자만 볼 수 있습니다." };
  if (!/^\d{1,18}$/.test(id)) return badRequest("오류 보고를 알아볼 수 없습니다.");
  return runDb("get error report", async () => {
    const r = (
      await pgQuery(ErrorReportGetOps(id))
    ).data;
    if (!r) return notFound("error report");
    const key = readText(r, "shot_key");
    const bucket = NeotmsEnv.NEOTMS_ATTACHMENT_BUCKET_NAME;
    /*
     * `inline` is load-bearing. This URL goes into an <img> on the report screen, and
     * generateS3PresignedGetURL defaults to `attachment` - which would turn the screenshot into a
     * download prompt. The old call set no ResponseContentDisposition at all and let the image/png
     * content type decide, so inline is what it did, spelled out.
     */
    const shot = key && bucket
      ? await generateS3PresignedGetURL(key, bucket, { disposition: "inline", expiresInSec: 5 * 60 })
      : null;
    if (shot && !shot.success) {
      console.error(`[neotms] error report shot url failed : S3 ${String(shot.status)} ${shot.message}`);
    }
    const shotUrl = shot?.success ? shot.data : null;
    return ok({
      ...toRow(r),
      actions: json<unknown[]>(r["actions"], []),
      errors: json<unknown[]>(r["errors"], []),
      env: json<Record<string, unknown>>(r["env"], {}),
      shotUrl,
    });
  });
}

export async function patchErrorReport(caller: NeotmsCaller, id: string, input: ErrorReportPatch): Promise<ResponseData<{ id: string } | string>> {
  if (!mayReadErrorReports(caller)) return { status: 403, body: "오류 보고는 시스템관리자만 처리할 수 있습니다." };
  if (!/^\d{1,18}$/.test(id)) return badRequest("오류 보고를 알아볼 수 없습니다.");
  return runDb("patch error report", async () => {
    const n = (
      await pgQuery(ErrorReportPatchOps(id, input, caller.name || caller.mgrId))
    ).data;
    return n > 0 ? ok({ id }) : notFound("error report");
  });
}

