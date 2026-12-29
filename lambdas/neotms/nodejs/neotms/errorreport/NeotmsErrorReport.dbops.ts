// SPDX-License-Identifier: MIT
//
// 오류 신고 SQL.

import { type SqlOps, type SqlRow, param, readBool, readId, readText } from "../../../../common/layers/nodejs/utils/PostgresUtils.js";
import type { ErrorReportCreate, ErrorReportPatch, ErrorReportRow } from "./NeotmsErrorReport.js";
import { NEOTMS_PERMISSION_ERROR_REPORT_READ, NEOTMS_USER_ATTRIBUTE_SUPERUSER } from "../../auth/NeotmsAuthorities.js";

/** 알림 받을 시스템관리자 — 시스템관리자 역할, 오류보고 권한이 있는 역할, 또는 시스템관리자 속성. 보낸 사람은 뺀다. */
export const AdminStaffOps = (exceptStaffId: string): SqlOps<string[]> => ({
  sql: `
    SELECT s.id FROM staff s
     WHERE s.deleted = false AND s.active IS DISTINCT FROM false AND s.id <> :except
       AND (EXISTS (SELECT 1 FROM sys_role r WHERE r.id = s.role_id AND r.role_code = 'NEOTMS_SYSADMIN')
            OR EXISTS (SELECT 1 FROM sys_role_permission p WHERE p.role_id = s.role_id AND p.permission = :perm)
            OR EXISTS (SELECT 1 FROM staff_attribute a WHERE a.staff_id = s.id AND a.attribute = :superuser))`,
  parameters: [param("except", exceptStaffId, "id"), param("perm", NEOTMS_PERMISSION_ERROR_REPORT_READ), param("superuser", NEOTMS_USER_ATTRIBUTE_SUPERUSER)],
  mapper: (rows) => rows.map((r) => readId(r, "id") ?? "").filter(Boolean),
});

/** 메뉴 배지 — 처리 안 한 보고 수 (볼 수 있는 사람만, 아니면 null). */
export const OpenErrorReportCountOps: SqlOps<number> = {
  sql: `SELECT count(*) AS n FROM error_report WHERE deleted = false AND done = false`,
  parameters: [],
  mapper: (rows) => Number(rows[0]?.["n"] ?? 0),
};

export const toRow = (r: SqlRow): ErrorReportRow => ({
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

const iso = (x: unknown): string | null => (x === null || x === undefined ? null : x instanceof Date ? x.toISOString() : String(x));

export const COLS = `id, created_at, staff_name, location_path, location_label, message, shot_key, done, done_at, done_by, done_note`;

/** 오류 보고 한 건 등록 — 만든 id. 화면 갈무리 키는 presign 이 실패하면 null 로 들어온다. */
export const ErrorReportInsertOps = (
  staffId: string,
  staffName: string,
  input: ErrorReportCreate,
  shotKey: string | null,
): SqlOps<string | null> => ({
  sql: `
    INSERT INTO error_report (staff_id, staff_name, location_path, location_label, message, actions, errors, env, shot_key)
    VALUES (:staff_id, :staff_name, :path, :label, :message, :actions::jsonb, :errors::jsonb, :env::jsonb, :shot_key)
    RETURNING id`,
  parameters: [
    param("staff_id", staffId, "id"),
    param("staff_name", staffName),
    param("path", input.locationPath ?? null),
    param("label", input.locationLabel ?? null),
    param("message", input.message),
    param("actions", input.actions, "json"),
    param("errors", input.errors, "json"),
    param("env", input.env, "json"),
    param("shot_key", shotKey),
  ],
  mapper: (rows) => (rows[0] ? readId(rows[0], "id") : null),
});

/** 시스템관리자 한 사람에게 알림 한 줄. */
export const ErrorReportNoticeOps = (staffId: string, message: string, fromName: string): SqlOps<null> => ({
  sql: `INSERT INTO staff_notice (staff_id, kind, message, from_name) VALUES (:staff_id, 'error_report', :message, :from_name)`,
  parameters: [param("staff_id", staffId, "id"), param("message", message), param("from_name", fromName)],
  mapper: () => null,
});

/** 목록. `state` 는 'all' · 'open' · 'done' — 셋 다 한 조건절 안에서 가린다. */
export const ErrorReportListOps = (state: string): SqlOps<ErrorReportRow[]> => ({
  sql: `SELECT ${COLS} FROM error_report
         WHERE deleted = false AND (:state = 'all' OR (:state = 'open' AND done = false) OR (:state = 'done' AND done = true))
         ORDER BY id DESC LIMIT 1000`,
  parameters: [param("state", state)],
  mapper: (rs) => rs.map(toRow),
});

/** 한 건의 자세한 내용 — 목록 칸에 더해 actions·errors·env 까지. 원본 행을 돌려준다. */
export const ErrorReportGetOps = (id: string): SqlOps<SqlRow | null> => ({
  sql: `SELECT ${COLS}, actions, errors, env FROM error_report WHERE id = :id AND deleted = false`,
  parameters: [param("id", id, "id")],
  mapper: (rows) => rows[0] ?? null,
});

/** 처리 여부를 바꾼다. 바꾼 줄 수 — 0 이면 없거나 지워진 것. */
export const ErrorReportPatchOps = (
  id: string,
  input: ErrorReportPatch,
  actor: string,
): SqlOps<number> => ({
  sql: `UPDATE error_report
           SET done = :done,
               done_at = CASE WHEN :done THEN now() ELSE NULL END,
               done_by = CASE WHEN :done THEN :by ELSE NULL END,
               done_note = :note
         WHERE id = :id AND deleted = false
         RETURNING id`,
  parameters: [param("id", id, "id"), param("done", input.done, "bool"), param("by", actor), param("note", input.note || null)],
  mapper: (rows) => rows.length,
});
