/**
 * POST /api/v0/presence — 내가 고른 칸을 알리고, 같은 시트를 보는 다른 사람의 칸을 받는다 (팀장님 2026-12-24).
 *
 * 세션 테이블(DynamoDB)에 '시트 · 사람'마다 한 항목. `NTTTL` 로 저절로 지워진다 — 서버 구성 변경 없음.
 * 읽지 못해도 업무에는 지장이 없으므로 실패하면 빈 목록을 돌려준다.
 */
import { DeleteItemCommand, PutItemCommand, QueryCommand } from "@aws-sdk/client-dynamodb";
import { hasPermission, type NeotmsCaller } from "../../../../common/layers/nodejs/auth/NeotmsAuthGuard.js";
import { NeotmsEnv } from "../../../../common/layers/nodejs/env/NeotmsEnv.js";
import type { ResponseData } from "../../../../common/layers/nodejs/reqres/RequestResponse.js";
import { getClient } from "../../../../common/layers/nodejs/utils/DynamoDBUtils.js";
import { othersOf, presencePermission, type PresenceEntry } from "./presenceModel.js";

export async function beatPresence(
  caller: NeotmsCaller,
  input: { sheet: string; cell: string | null },
  now = Date.now(),
): Promise<ResponseData<{ others: PresenceEntry[] } | string>> {
  const permission = presencePermission(input.sheet);
  if (!permission) return { status: 400, body: "sheet 가 올바르지 않습니다." };
  if (!hasPermission(caller, permission)) return { status: 403, body: "이 시트를 볼 권한이 없습니다." };
  const TableName = NeotmsEnv.NEOTMS_SESSION_TABLE_NAME;
  const NTPK = { S: `PRESENCE#${input.sheet}` };
  const Key = { NTPK, NTSK: { S: caller.staffId } };
  try {
    const client = getClient();
    if (input.cell) {
      await client.send(
        new PutItemCommand({
          TableName,
          Item: { ...Key, who: { S: caller.name ?? caller.mgrId ?? "" }, cell: { S: input.cell }, at: { N: String(now) }, NTTTL: { N: String(Math.ceil(now / 1000) + 60) } },
        }),
      );
    } else await client.send(new DeleteItemCommand({ TableName, Key }));
    const found = await client.send(new QueryCommand({ TableName, KeyConditionExpression: "NTPK = :p", ExpressionAttributeValues: { ":p": NTPK } }));
    const entries = (found.Items ?? []).map((i) => ({ id: i["NTSK"]?.S ?? "", name: i["who"]?.S ?? "", cell: i["cell"]?.S ?? "", at: Number(i["at"]?.N ?? "0") }));
    return { status: 200, body: { others: othersOf(entries, caller.staffId, now) } };
  } catch (err) {
    console.warn("presence failed", err);
    return { status: 200, body: { others: [] } };
  }
}
