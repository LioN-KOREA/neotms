import { DeleteOps, PutOps, QueryOps } from "../../../../common/layers/nodejs/utils/DynamoDBUtils";
import { NeotmsEnv } from "../../env/NeotmsEnv";
import { PresenceEntry } from "./presenceModel";

const TableName = NeotmsEnv.NEOTMS_SESSION_TABLE_NAME;
const NTPK = (sheetId: string) => ({ S: `PRESENCE#${sheetId}` });
const NTSK = (staffId: string) => ({ S: staffId })

export const PutPresnceOps: (sheetId: string, staffId: string, caller: string, cell: string, now: number) => PutOps = (sheetId, staffId, caller, cell, now) => ({
    input: {
        TableName,
        Item: {
            NTPK: NTPK(sheetId),
            NTSK: NTSK(staffId),
            who: { S: caller },
            cell: { S: cell },
            at: { N: String(now) },
            NTTTL: { N: String(Math.ceil(now / 1000) + 60) }
        },
    }
})

export const DeletePresenceOps: (sheetId : string, staffId : string) => DeleteOps = (sheetId, staffId) => ({
    input : {
        TableName : TableName,
        Key : {
            NTPK: NTPK(sheetId),
            NTSK: NTSK(staffId),
        }
    }
})

export const QueryPresenceOps : (sheetId : string) => QueryOps<PresenceEntry[]> = (sheetId) => ({
    input : {
        TableName : TableName,
        KeyConditionExpression: "NTPK = :p", 
        ExpressionAttributeValues: { ":p": NTPK(sheetId) }
    },
    mapper : (items) => items?.map(i => ({ id: i["NTSK"]?.S ?? "", name: i["who"]?.S ?? "", cell: i["cell"]?.S ?? "", at: Number(i["at"]?.N ?? "0") })) ?? []
})