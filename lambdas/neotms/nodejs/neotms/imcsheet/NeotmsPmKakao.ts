// SPDX-License-Identifier: MIT
//
// PM 공용시트 "카카오" (팀장님 2026-12-16).
//
// 시트 한 장을 PM 모두가 함께 쓴다. 저장은 대시보드와 같은 표(imc_dash_sheet) — 표 구조 변경 없음:
//   team '@KAKAO'    = 1행·추가 행·열 너비 등 (셀 수정 기록도 이 이름으로 imc_dash_history)
//   team '@KAKAO#n'  = 줄의 칸 200줄씩 (NeotmsKakaoChunk.ts)
//   team '@KAKAO-HO' = 인계 한 건마다 열쇠 '<줄>|<열>' → { to, toName, from, fromName, sig, status, values, at, reply }
//
// 인계는 작업(job)을 만들지 않는다 — 받는 PM 이 [인계 받기] 하면 화면이 그 PM 시트의 '카카오' 라벨에 직접 입력 행을 만든다.
// 보낸 사람 = 서버가 아는 호출자. 받는 사람은 PM·시스템관리자만. 거절 알림은 보낸 사람 + PM 팀장 (작업 인계와 같게).
// 누가: PM 업무 워크시트를 쓸 수 있는 사람(PM·시스템관리자).

import * as v from "valibot";

import { pgExecuteCount, pgQuery, pgTransaction } from "../../../../common/layers/nodejs/utils/PostgresUtils.js";
import type { NeotmsCaller } from "../../auth/NeotmsAuthGuard.js";
import type { RequestData, ResponseData } from "../../../../common/layers/nodejs/reqres/RequestResponse.js";
import { badRequest, ok, runDb } from "../NeotmsResult.js";
import { canUsePmSheet } from "../pmsheet/NeotmsSheetAccess.js";
import { NoticeInsertOps, PmLeaderStaffOps } from "../pmsheet/NeotmsPmSheet.dbops.js";
import { splitPatch, type ImcSheetFormatPatch } from "./NeotmsImcSheet.js";
import type { ImcSheetFormat } from "./NeotmsImcSheet.dbops.js";
import { type DashResolver, type ImcDashHistoryEntry, type ImcDashHistoryPost, listImcDashHistory, postImcDashHistory } from "./NeotmsImcDashboard.js";
import { ImcDashFormatSaveOps, readDashFormat } from "./NeotmsImcDashboard.dbops.js";
import { changedKakaoDocs, KAKAO_DOC, splitKakaoCells } from "./NeotmsKakaoChunk.js";
import {
  HandoversOps,
  KakaoDocEnsureOps,
  KakaoDocsOps,
  KakaoVersionsOps,
  KakaoHandover,
  KakaoHandoverAddOps,
  KakaoHandoverReplyOps,
  PmStaffListOps,
  Staff,
} from "./NeotmsPmKakao.dbops.js";

export { KAKAO_DOC };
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

/** 보낼 것만 — 처음이거나, 거절됐거나, 내용(sig)이 바뀐 건. 오래된 화면에서 다시 눌러도 같은 건이 두 번 생기지 않게. */
export const freshKakaoItems = <I extends { key: string; sig: string }>(items: readonly I[], existing: Readonly<Record<string, { sig: string; status: string } | undefined>>): I[] =>
  items.filter((i) => {
    const before = existing[i.key];
    return !before || before.status === "rejected" || before.sig !== i.sig;
  });

const resolveKakao: DashResolver = async (caller) => (canUsePmSheet(caller) ? { team: KAKAO_DOC, admin: false, mayEdit: true } : null);

export type KakaoView = {
  team: string;
  year: number;
  mayEdit: boolean;
  format: ImcSheetFormat;
  versions?: Record<string, string>;
  parts?: Record<string, ImcSheetFormat>;
  more?: boolean;
  updatedAt: string | null;
  updatedByName: string | null;
  staff: Staff[];
  handovers: Record<string, { status: KakaoHandover["status"]; toName: string; sig: string }>;
  /** 지금 보는 사람의 직원 id (팀장님 2026-12-22 — '내 업무 인계'). */
  me: string;
};

/** 한 번에 실어 보내는 문서 수 — 응답 한도(6MB) 안에 늘 들어가게. */
const PARTS_PER_READ = 6;

const readHave = (raw: string | null | undefined): Record<string, string> | null => {
  if (raw === null || raw === undefined) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
};

/* GET /api/v0/pm-kakao?have={"문서":"판"} — 판이 다른 문서만 parts 로. have 가 없으면(옛 화면) 전부 합쳐 format 으로. */
export async function readKakao(caller: NeotmsCaller, request: RequestData, today = new Date()): Promise<ResponseData<KakaoView | string>> {
  if (!canUsePmSheet(caller)) return DENIED;
  return runDb("kakao sheet read", async () => {
    const have = readHave(request.queryParams["have"]);
    const [list, staff, handovers] = await Promise.all([pgQuery(KakaoVersionsOps()), pgQuery(PmStaffListOps()), pgQuery(HandoversOps())]);
    const versions = Object.fromEntries(list.data.map((d) => [d.doc, d.ver]));
    const changed = changedKakaoDocs(versions, have ?? {});
    const take = have ? changed.slice(0, PARTS_PER_READ) : changed;
    const rows = take.length > 0 ? (await pgQuery(KakaoDocsOps(take))).data : [];
    const parts: Record<string, ImcSheetFormat> = {};
    for (const r of rows) {
      parts[r.doc] = readDashFormat(r.data);
      versions[r.doc] = r.ver;
    }
    const format = readDashFormat(have ? undefined : rows.find((r) => r.doc === KAKAO_DOC)?.data);
    if (!have) format.cells = Object.assign({}, ...rows.map((r) => parts[r.doc]!.cells)) as ImcSheetFormat["cells"];
    const last = [...list.data].sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""))[0];
    return ok({
      team: "kakao",
      year: Number(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul", year: "numeric" }).format(today)),
      mayEdit: true,
      format,
      ...(have ? { versions, parts, more: changed.length > take.length } : {}),
      updatedAt: last?.updatedAt ?? null,
      updatedByName: last?.updatedByName ?? null,
      staff: staff.data,
      me: caller.staffId ?? "",
      handovers: Object.fromEntries(Object.entries(handovers.data).map(([k, h]) => [k, { status: h.status, toName: h.toName, sig: h.sig }])),
    });
  });
}

/* PATCH /api/v0/pm-kakao/format — 고친 칸이 담긴 문서만 저장한다. 응답 본문은 화면이 쓰지 않아 비워 보낸다. */
export async function patchKakaoFormat(caller: NeotmsCaller, _request: RequestData, input: ImcSheetFormatPatch): Promise<ResponseData<ImcSheetFormat | string>> {
  if (!canUsePmSheet(caller)) return DENIED;
  if (input.estimate !== undefined || input.blankTail !== undefined) return badRequest("카카오 시트에는 산출내역서·끝 빈 줄이 없습니다.");
  return runDb("kakao sheet format", async () => {
    const byDoc = splitKakaoCells(input.cells ?? {});
    const { cells: _cells, ...rest } = input;
    if (Object.values(rest).some((x) => x !== undefined) && !byDoc.has(KAKAO_DOC)) byDoc.set(KAKAO_DOC, {});
    await pgTransaction(async (client) => {
      // 늘 같은 순서로 잠근다 — 두 사람이 여러 블록을 한꺼번에 고쳐도 서로 막히지 않게.
      for (const doc of [...byDoc.keys()].sort()) {
        const main = doc === KAKAO_DOC;
        await pgExecuteCount(
          ImcDashFormatSaveOps(doc, main ? input : {}, splitPatch(byDoc.get(doc)), splitPatch(main ? input.cols : undefined), splitPatch(main ? input.rowH : undefined), caller.mgrId),
          client,
        );
      }
    });
    return ok(readDashFormat(undefined));
  });
}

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
      await pgExecuteCount(KakaoDocEnsureOps(caller.staffId), client);
      const items = freshKakaoItems(input.items, (await pgQuery(HandoversOps(true), client)).data);
      if (items.length === 0) return items;
      const add: Record<string, KakaoHandover> = {};
      for (const i of items) {
        add[i.key] = { to: i.to, toName: names.get(i.to)!, from: caller.staffId, fromName: caller.name ?? "", sig: i.sig, status: "pending", values: i.values, at: now.toISOString() };
      }
      await pgExecuteCount(KakaoHandoverAddOps(add, caller.staffId), client);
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
      const count = await pgExecuteCount(KakaoHandoverReplyOps(key, status, reply, caller.staffId));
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

