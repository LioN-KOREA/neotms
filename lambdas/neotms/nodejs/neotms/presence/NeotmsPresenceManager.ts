/**
 * POST /api/v0/presence — 내가 고른 칸을 알리고, 같은 시트를 보는 다른 사람의 칸을 받는다 (팀장님 2026-12-24).
 *
 * 세션 테이블(DynamoDB)에 '시트 · 사람'마다 한 항목. `NTTTL` 로 저절로 지워진다 — 서버 구성 변경 없음.
 * 읽지 못해도 업무에는 지장이 없으므로 실패하면 빈 목록을 돌려준다.
 */
import { hasPermission, type NeotmsCaller } from "../../auth/NeotmsAuthGuard.js";
import type { ResponseData } from "../../../../common/layers/nodejs/reqres/RequestResponse.js";
import { dynamoDBDelete, dynamoDBPut, dynamoDBQuery, DynamoDBResponse, getClient } from "../../../../common/layers/nodejs/utils/DynamoDBUtils.js";
import { othersOf, presencePermission, type PresenceEntry } from "./presenceModel.js";
import { DeletePresenceOps, PutPresnceOps, QueryPresenceOps } from "./NeotmsPresence.dbops.js";

export async function beatPresence(
  caller: NeotmsCaller,
  input: { sheet: string; cell: string | null },
  now = Date.now(),
): Promise<ResponseData<{ others: PresenceEntry[] } | string>> {
  const permission = presencePermission(input.sheet);
  if (!permission) return { status: 400, body: "Invalid sheet." };
  if (!hasPermission(caller, permission)) return { status: 403, body: "You do not have the authority to access this sheet" };
  try {
    let res : DynamoDBResponse<unknown> | null = null;
    if (input.cell) {
      res = await dynamoDBPut(PutPresnceOps(input.sheet, caller.staffId, caller.name ?? caller.mgrId ?? "", input.cell, now));
    } else { res = await dynamoDBDelete(DeletePresenceOps(input.sheet, caller.staffId)); }
    if (res.status !== 200) { console.warn(`Failed to update presence info for the sheet ${input.sheet}. status : ${res.status}, ${res.message}`); }
    const entriesQuery = await dynamoDBQuery(QueryPresenceOps(input.sheet));
    if (entriesQuery.status !== 200) { console.warn(`Failed to query the entries for the sheet ${input.sheet}. status : ${entriesQuery}, ${entriesQuery.message}`); }
    const entries = entriesQuery.status === 200 ? entriesQuery.data : []
    return { status: 200, body: { others: othersOf(entries, caller.staffId, now) } };
  } catch (err) {
    console.warn("presence failed", err);
    return { status: 200, body: { others: [] } };
  }
}
