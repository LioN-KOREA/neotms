// SPDX-License-Identifier: MIT
//
// PM 공용시트 "카카오" (팀장님 2026-12-16).
//
// 시트 한 장을 PM 모두가 함께 쓴다. 저장은 대시보드와 같은 표(imc_dash_sheet) — 표 구조 변경 없음:
//   team '@KAKAO'    = 시트 칸·꾸밈 (셀 수정 기록도 imc_dash_history)
//   team '@KAKAO-HO' = 인계 한 건마다 열쇠 '<줄>|<열>' → { to, toName, from, fromName, sig, status, values, at, reply }
//
// 인계는 작업(job)을 만들지 않는다 — 받는 PM 이 [인계 받기] 하면 화면이 그 PM 시트의 '카카오' 라벨에 직접 입력 행을 만든다.
// 보낸 사람 = 서버가 아는 호출자. 받는 사람은 PM·시스템관리자만. 거절 알림은 보낸 사람 + PM 팀장 (작업 인계와 같게).
// 누가: PM 업무 워크시트를 쓸 수 있는 사람(PM·시스템관리자).

import * as v from "valibot";

import { pgExecuteCount, pgQuery, pgTransaction, param, readId, readText, type SqlOps } from "../../../../common/layers/nodejs/utils/PostgresUtils.js";
import type { NeotmsCaller } from "../../../../common/layers/nodejs/auth/NeotmsAuthGuard.js";
import type { RequestData, ResponseData } from "../../../../common/layers/nodejs/reqres/RequestResponse.js";
import { badRequest, ok, runDb } from "../NeotmsResult.js";
import { canUsePmSheet, PM_ROLE, SYSADMIN_ROLE } from "../pmsheet/NeotmsSheetAccess.js";
import { NoticeInsertOps, PmLeaderStaffOps, readJson } from "../pmsheet/NeotmsPmSheet.dbops.js";
import type { ImcSheetFormat, ImcSheetFormatPatch } from "./NeotmsImcSheet.js";
import {
  FormatOps,
  listImcDashHistory,
  patchImcDashFormat,
  postImcDashHistory,
  type DashResolver,
  type ImcDashHistoryEntry,
  type ImcDashHistoryPost,
} from "./NeotmsImcDashboard.js";

export const KAKAO_DOC = "@KAKAO";
export const KAKAO_HANDOVER_DOC = "@KAKAO-HO";
const DENIED = { status: 403, body: "카카오 공용시트는 PM·시스템관리자만 쓸 수 있습니다." };

export const KakaoSendSchema = v.object({
  items: v.pipe(
    v.array(
      v.object({
        key: v.pipe(v.string(), v.regex(/^[A-Za-z0-9_-]{1,40}\|[A-Z]{1,2}$/)),
        to: v.pipe(v.string(), v.regex(/^\d{1,18}$/)),
        sig: v.pipe(v.string(), v.maxLength(400)),
        values: v.pipe(
          v.record(v.pipe(v.string(), v.regex(/^[A-Za-z]{1,30}$/)), v.pipe(v.string(), v.maxLength(2000))),
          v.check((x) => JSON.stringify(x).length <= 8000, "row is too large"),
        ),
      }),
    ),
    v.minLength(1),
    v.maxLength(40),
  ),
});
export type KakaoSend = v.InferOutput<typeof KakaoSendSchema>;

export const KakaoAnswerSchema = v.object({
  keys: v.pipe(v.array(v.pipe(v.string(), v.maxLength(60))), v.minLength(1), v.maxLength(100)),
  action: v.picklist(["accept", "reject"]),
  reply: v.optional(v.nullable(v.pipe(v.string(), v.maxLength(1000)))),
});
export type KakaoAnswer = v.InferOutput<typeof KakaoAnswerSchema>;

export type KakaoHandover = {
  to: string;
  toName: string;
  from: string;
  fromName: string;
  sig: string;
  status: "pending" | "accepted" | "rejected";
  values: Record<string, string>;
  at: string;
  reply?: string | null;
};
type Staff = { id: string; name: string };

const PmStaffListOps = (): SqlOps<Staff[]> => ({
  sql: `
    SELECT s.id, s.mgr_name FROM staff s
      JOIN sys_role r ON r.id = s.role_id AND r.role_code IN ('${PM_ROLE}', '${SYSADMIN_ROLE}')
     WHERE s.deleted = false AND s.active IS DISTINCT FROM false
     ORDER BY CASE WHEN r.role_code = '${PM_ROLE}' THEN 0 ELSE 1 END, s.mgr_name
  `,
  parameters: [],
  mapper: (rows) => rows.map((r) => ({ id: readId(r, "id") ?? "", name: readText(r, "mgr_name") ?? "" })).filter((s) => s.id && s.name),
});

/** 보낼 것만 — 처음이거나, 거절됐거나, 내용(sig)이 바뀐 건. 오래된 화면에서 다시 눌러도 같은 건이 두 번 생기지 않게. */
export const freshKakaoItems = <I extends { key: string; sig: string }>(items: readonly I[], existing: Readonly<Record<string, { sig: string; status: string } | undefined>>): I[] =>
  items.filter((i) => {
    const before = existing[i.key];
    return !before || before.status === "rejected" || before.sig !== i.sig;
  });

const HandoversOps = (lock = false): SqlOps<Record<string, KakaoHandover>> => ({
  sql: `SELECT data FROM imc_dash_sheet WHERE team = :team${lock ? " FOR UPDATE" : ""}`,
  parameters: [param("team", KAKAO_HANDOVER_DOC, "text")],
  mapper: (rows) => (rows[0] ? readJson<Record<string, KakaoHandover>>(rows[0], "data", {}) : {}),
});

const resolveKakao: DashResolver = async (caller) => (canUsePmSheet(caller) ? { team: KAKAO_DOC, admin: false, mayEdit: true } : null);

export type KakaoView = {
  team: string;
  year: number;
  mayEdit: boolean;
  format: ImcSheetFormat;
  updatedAt: string | null;
  updatedByName: string | null;
  staff: Staff[];
  handovers: Record<string, { status: KakaoHandover["status"]; toName: string; sig: string }>;
  /** 지금 보는 사람의 직원 id (팀장님 2026-12-22 — '내 업무 인계'). */
  me: string;
};

/* GET /api/v0/pm-kakao */
export async function readKakao(caller: NeotmsCaller, _request: RequestData, today = new Date()): Promise<ResponseData<KakaoView | string>> {
  if (!canUsePmSheet(caller)) return DENIED;
  return runDb("kakao sheet read", async () => {
    const [format, staff, handovers] = await Promise.all([pgQuery(FormatOps(KAKAO_DOC)), pgQuery(PmStaffListOps()), pgQuery(HandoversOps())]);
    return ok({
      team: "kakao",
      year: Number(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul", year: "numeric" }).format(today)),
      mayEdit: true,
      format: format.data.format,
      updatedAt: format.data.updatedAt,
      updatedByName: format.data.updatedByName,
      staff: staff.data,
      me: caller.staffId ?? "",
      handovers: Object.fromEntries(Object.entries(handovers.data).map(([k, h]) => [k, { status: h.status, toName: h.toName, sig: h.sig }])),
    });
  });
}

export const patchKakaoFormat = (caller: NeotmsCaller, request: RequestData, input: ImcSheetFormatPatch): Promise<ResponseData<ImcSheetFormat | string>> =>
  patchImcDashFormat(caller, request, input, resolveKakao);
export const postKakaoHistory = (caller: NeotmsCaller, request: RequestData, input: ImcDashHistoryPost): Promise<ResponseData<string>> =>
  postImcDashHistory(caller, request, input, resolveKakao);
export const listKakaoHistory = (caller: NeotmsCaller, request: RequestData): Promise<ResponseData<{ items: ImcDashHistoryEntry[] } | string>> =>
  listImcDashHistory(caller, request, resolveKakao);

const notify = (staffId: string, kind: "handover" | "accept" | "reject", message: string, fromName: string | null) =>
  pgQuery(NoticeInsertOps({ staffId, kind, jobId: null, handoverId: null, message: message.slice(0, 1900), fromName }));

/* POST /api/v0/pm-kakao/handovers */
export async function sendKakaoHandovers(caller: NeotmsCaller, _request: RequestData, input: KakaoSend, now = new Date()): Promise<ResponseData<{ sent: number; skipped: number } | string>> {
  if (!canUsePmSheet(caller)) return DENIED;
  return runDb("kakao handover send", async () => {
    const names = new Map((await pgQuery(PmStaffListOps())).data.map((s) => [s.id, s.name]));
    if (input.items.some((i) => !names.has(i.to))) return badRequest("받는 사람은 PM 이어야 합니다.");
    // 인계 문서 한 줄을 잠그고 — 두 사람이 동시에 눌러도 같은 건은 하나만, 서로 지우지 않는다.
    const written = await pgTransaction(async (client) => {
      await pgExecuteCount(
        { sql: `INSERT INTO imc_dash_sheet (team, data, updated_at, updated_by) VALUES (:team, '{}'::jsonb, now(), :by) ON CONFLICT (team) DO NOTHING`, parameters: [param("team", KAKAO_HANDOVER_DOC, "text"), param("by", caller.staffId, "text")] },
        client,
      );
      const items = freshKakaoItems(input.items, (await pgQuery(HandoversOps(true), client)).data);
      if (items.length === 0) return items;
      const add: Record<string, KakaoHandover> = {};
      for (const i of items) {
        add[i.key] = { to: i.to, toName: names.get(i.to)!, from: caller.staffId, fromName: caller.name ?? "", sig: i.sig, status: "pending", values: i.values, at: now.toISOString() };
      }
      await pgExecuteCount(
        { sql: `UPDATE imc_dash_sheet SET data = data || :add, updated_at = now(), updated_by = :by WHERE team = :team`, parameters: [param("team", KAKAO_HANDOVER_DOC, "text"), param("add", add, "json"), param("by", caller.staffId, "text")] },
        client,
      );
      return items;
    });
    const perPm = new Map<string, string[]>();
    for (const i of written) perPm.set(i.to, [...(perPm.get(i.to) ?? []), `${i.values["cusCodeName"] ?? ""} (${i.values["lang"] ?? ""})`]);
    for (const [to, list] of perPm) {
      if (to !== caller.staffId) await notify(to, "handover", `카카오 인계 ${String(list.length)}건: ${list.join(", ")}`, caller.name ?? null);
    }
    return ok({ sent: written.length, skipped: input.items.length - written.length });
  });
}

export type KakaoInboxItem = KakaoHandover & { key: string };

/* GET /api/v0/pm-kakao/handovers — 나에게 온 대기 인계. */
export async function listKakaoInbox(caller: NeotmsCaller): Promise<ResponseData<{ items: KakaoInboxItem[] } | string>> {
  if (!canUsePmSheet(caller)) return DENIED;
  return runDb("kakao handover inbox", async () => {
    const all = (await pgQuery(HandoversOps())).data;
    const items = Object.entries(all)
      .filter(([, h]) => h.to === caller.staffId && h.status === "pending")
      .map(([key, h]) => ({ ...h, key }))
      .sort((a, b) => a.at.localeCompare(b.at) || a.key.localeCompare(b.key, undefined, { numeric: true }));
    return ok({ items });
  });
}

/* POST /api/v0/pm-kakao/handovers/answer — 내게 온 대기 건만. */
export async function answerKakaoHandovers(caller: NeotmsCaller, _request: RequestData, input: KakaoAnswer): Promise<ResponseData<{ done: number } | string>> {
  if (!canUsePmSheet(caller)) return DENIED;
  const reply = (input.reply ?? "").trim() || null;
  if (input.action === "reject" && !reply) return badRequest("거부 사유를 적어 주세요.");
  return runDb("kakao handover answer", async () => {
    const all = (await pgQuery(HandoversOps())).data;
    const mine = input.keys.filter((k) => all[k]?.to === caller.staffId && all[k]?.status === "pending");
    const status = input.action === "accept" ? "accepted" : "rejected";
    const done: string[] = [];
    for (const key of mine) {
      // 대기 중인 것만 바꾼다. 받은 건의 내용(values)은 지워 문서가 커지지 않게.
      const count = await pgExecuteCount({
        sql: `
          UPDATE imc_dash_sheet
             SET data = jsonb_set(data, ARRAY[CAST(:key AS text)], ((data -> CAST(:key AS text)) - 'values') || :patch), updated_at = now(), updated_by = :by
           WHERE team = :team AND data -> CAST(:key AS text) ->> 'status' = 'pending' AND data -> CAST(:key AS text) ->> 'to' = :by
        `,
        parameters: [
          param("team", KAKAO_HANDOVER_DOC, "text"),
          param("key", key, "text"),
          param("patch", { status, reply }, "json"),
          param("by", caller.staffId, "text"),
        ],
      });
      if (count.data > 0) done.push(key);
    }
    const bySender = new Map<string, string[]>();
    for (const key of done) {
      const h = all[key]!;
      bySender.set(h.from, [...(bySender.get(h.from) ?? []), `${h.values?.["cusCodeName"] ?? ""} (${h.values?.["lang"] ?? ""})`]);
    }
    const leaders = input.action === "reject" && done.length > 0 ? ((await pgQuery(PmLeaderStaffOps())).data ?? []) : [];
    for (const [from, list] of bySender) {
      const text = `카카오 인계 ${input.action === "accept" ? "수락" : "거절"} ${String(list.length)}건: ${list.join(", ")}${reply ? ` — ${reply}` : ""}`;
      for (const to of new Set([from, ...leaders])) {
        if (to !== caller.staffId) await notify(to, input.action === "accept" ? "accept" : "reject", text, caller.name ?? null);
      }
    }
    return ok({ done: done.length });
  });
}

/** 메뉴 배지 — 나에게 온 대기 카카오 인계 수. */
export const KakaoPendingCountOps = (staffId: string): SqlOps<number> => ({
  sql: `
    SELECT count(*)::int AS n
      FROM imc_dash_sheet d, jsonb_each(d.data) e
     WHERE d.team = :team AND e.value ->> 'to' = :me AND e.value ->> 'status' = 'pending'
  `,
  parameters: [param("team", KAKAO_HANDOVER_DOC, "text"), param("me", staffId, "text")],
  mapper: (rows) => Number(rows[0]?.["n"] ?? 0),
});
