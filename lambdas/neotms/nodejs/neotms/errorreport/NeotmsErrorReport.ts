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
import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import * as v from "valibot";
import { param, pgExecute, pgQuery, readBool, readId, readText, type SqlOps, type SqlRow } from "../../../../common/layers/nodejs/utils/PostgresUtils.js";
import type { NeotmsCaller } from "../../../../common/layers/nodejs/auth/NeotmsAuthGuard.js";
import { NEOTMS_PERMISSION_ERROR_REPORT_READ, NEOTMS_USER_ATTRIBUTE_SUPERUSER } from "../../../../common/layers/nodejs/auth/NeotmsAuthorities.js";
import type { ResponseData } from "../../../../common/layers/nodejs/reqres/RequestResponse.js";
import { badRequest, notFound, ok, runDb } from "../NeotmsResult.js";
import { NeotmsEnv } from "../../../../common/layers/nodejs/env/NeotmsEnv.js";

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

let s3Client: S3Client | null = null;
const s3 = (): S3Client => (s3Client ??= new S3Client({}));
const iso = (x: unknown): string | null => (x === null || x === undefined ? null : x instanceof Date ? x.toISOString() : String(x));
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

const toRow = (r: SqlRow): ErrorReportRow => ({
  id: readId(r, "id") ?? "",
  createdAt: iso(r["created_at"]),
  staffName: readText(r, "staff_name"),
  locationPath: readText(r, "location_path"),
  locationLabel: readText(r, "location_label"),
  message: readText(r, "message") ?? "",
  hasShot: !!readText(r, "shot_key"),
  done: readBool(r, "done") ?? false,
  doneAt: iso(r["done_at"]),
  doneBy: readText(r, "done_by"),
  doneNote: readText(r, "done_note"),
});

const COLS = `id, created_at, staff_name, location_path, location_label, message, shot_key, done, done_at, done_by, done_note`;

/** 알림 받을 시스템관리자 — 시스템관리자 역할, 오류보고 권한이 있는 역할, 또는 시스템관리자 속성. 보낸 사람은 뺀다. */
const AdminStaffOps = (exceptStaffId: string): SqlOps<string[]> => ({
  sql: `
    SELECT s.id FROM staff s
     WHERE s.deleted = false AND s.active IS DISTINCT FROM false AND s.id <> :except
       AND (EXISTS (SELECT 1 FROM sys_role r WHERE r.id = s.role_id AND r.role_code = 'NEOTMS_SYSADMIN')
            OR EXISTS (SELECT 1 FROM sys_role_permission p WHERE p.role_id = s.role_id AND p.permission = :perm)
            OR EXISTS (SELECT 1 FROM staff_attribute a WHERE a.staff_id = s.id AND a.attribute = :superuser))`,
  parameters: [param("except", exceptStaffId, "id"), param("perm", NEOTMS_PERMISSION_ERROR_REPORT_READ), param("superuser", NEOTMS_USER_ATTRIBUTE_SUPERUSER)],
  mapper: (rows) => rows.map((r) => readId(r, "id") ?? "").filter(Boolean),
});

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
      uploadUrl = await getSignedUrl(s3(), new PutObjectCommand({ Bucket: bucket, Key: shotKey, ContentType: input.shot.contentType }), { expiresIn: 15 * 60 });
    }
  }
  const who = caller.name || caller.mgrId;
  return runDb("create error report", async () => {
    const id = (
      await pgQuery({
        sql: `
          INSERT INTO error_report (staff_id, staff_name, location_path, location_label, message, actions, errors, env, shot_key)
          VALUES (:staff_id, :staff_name, :path, :label, :message, :actions::jsonb, :errors::jsonb, :env::jsonb, :shot_key)
          RETURNING id`,
        parameters: [
          param("staff_id", caller.staffId, "id"),
          param("staff_name", who),
          param("path", input.locationPath ?? null),
          param("label", input.locationLabel ?? null),
          param("message", input.message),
          param("actions", input.actions, "json"),
          param("errors", input.errors, "json"),
          param("env", input.env, "json"),
          param("shot_key", shotKey),
        ],
        mapper: (rows) => (rows[0] ? readId(rows[0], "id") : null),
      })
    ).data;
    if (!id) return { status: 500, body: "오류 보고를 저장하지 못했습니다." };
    // 시스템관리자에게 앱 알림 (팀장님 2026-12-15). 알림이 실패해도 보고는 남는다.
    try {
      const admins = (await pgQuery(AdminStaffOps(caller.staffId))).data;
      const where = input.locationLabel || input.locationPath || "";
      const text = `${where ? `[${where}] ` : ""}${input.message}`.slice(0, 500);
      for (const staffId of admins) {
        await pgExecute({
          sql: `INSERT INTO staff_notice (staff_id, kind, message, from_name) VALUES (:staff_id, 'error_report', :message, :from_name)`,
          parameters: [param("staff_id", staffId, "id"), param("message", text), param("from_name", who)],
          mapper: () => null,
        });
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
      await pgQuery({
        sql: `SELECT ${COLS} FROM error_report
               WHERE deleted = false AND (:state = 'all' OR (:state = 'open' AND done = false) OR (:state = 'done' AND done = true))
               ORDER BY id DESC LIMIT 1000`,
        parameters: [param("state", state)],
        mapper: (rs) => rs.map(toRow),
      })
    ).data;
    return ok({ items: rows });
  });
}

export async function getErrorReport(caller: NeotmsCaller, id: string): Promise<ResponseData<ErrorReportDetail | string>> {
  if (!mayReadErrorReports(caller)) return { status: 403, body: "오류 보고는 시스템관리자만 볼 수 있습니다." };
  if (!/^\d{1,18}$/.test(id)) return badRequest("오류 보고를 알아볼 수 없습니다.");
  return runDb("get error report", async () => {
    const r = (
      await pgQuery({
        sql: `SELECT ${COLS}, actions, errors, env FROM error_report WHERE id = :id AND deleted = false`,
        parameters: [param("id", id, "id")],
        mapper: (rows) => rows[0] ?? null,
      })
    ).data;
    if (!r) return notFound("error report");
    const key = readText(r, "shot_key");
    const bucket = NeotmsEnv.NEOTMS_ATTACHMENT_BUCKET_NAME;
    const shotUrl = key && bucket ? await getSignedUrl(s3(), new GetObjectCommand({ Bucket: bucket, Key: key }), { expiresIn: 5 * 60 }) : null;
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
      await pgQuery({
        sql: `UPDATE error_report
                 SET done = :done,
                     done_at = CASE WHEN :done THEN now() ELSE NULL END,
                     done_by = CASE WHEN :done THEN :by ELSE NULL END,
                     done_note = :note
               WHERE id = :id AND deleted = false
               RETURNING id`,
        parameters: [param("id", id, "id"), param("done", input.done, "bool"), param("by", caller.name || caller.mgrId), param("note", input.note || null)],
        mapper: (rows) => rows.length,
      })
    ).data;
    return n > 0 ? ok({ id }) : notFound("error report");
  });
}

/** 메뉴 배지 — 처리 안 한 보고 수 (볼 수 있는 사람만, 아니면 null). */
export const OpenErrorReportCountOps: SqlOps<number> = {
  sql: `SELECT count(*) AS n FROM error_report WHERE deleted = false AND done = false`,
  parameters: [],
  mapper: (rows) => Number(rows[0]?.["n"] ?? 0),
};
