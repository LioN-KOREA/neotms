// SPDX-License-Identifier: MIT
//
// The attachment token table: what a link in an outgoing mail resolves to.
//
// ## Why this exists at all
//
// Hiworks' mail API has no attachment parameter, so files sent to a translator go to S3 and the
// mail carries links. The translator must be able to use those links for 21 days, and an S3
// presigned URL cannot do that: SigV4 caps a presigned URL at 7 days, and one signed with this
// function's own role credentials stops working when those temporary credentials expire - hours,
// not weeks. There is no option that makes a 21-day S3 signature.
//
// So the link points HERE. A row in this table maps an unguessable token to an object key, and the
// download endpoint turns that into a short-lived presigned URL at the moment somebody clicks.
// The link lives exactly as long as the row, which is what makes 21 days expressible - and what
// makes a mistaken send revocable, because deleting the row kills the link. A CloudFront signed
// URL, the other way to get a long-lived link, cannot be withdrawn before it expires.
//
// ## Why DynamoDB and not Postgres
//
// The same argument `NeotmsSession.dbops.ts` makes, and more sharply. A download is served to
// somebody outside the company clicking a link in a mail - traffic this system does not control and
// cannot predict. Spending a pooled Postgres connection on it would put that traffic in competition
// with the staff using the application, and the whole function is budgeted at 40 client connections.
// DynamoDB is a separate, unpooled quota.
//
// It is also the only store here with a TTL, and TTL is how the 21 days are enforced rather than
// checked. The application checks the expiry as well - DynamoDB deletes within ~48h of the
// timestamp, not at it - so a row that has outlived its welcome is refused before it is swept.

import type { AttributeValue } from "@aws-sdk/client-dynamodb";
import { NeotmsEnv } from "../../../../common/layers/nodejs/env/NeotmsEnv.js";
import {
  objToDynamoDBItem,
  type DeleteOps,
  type GetOps,
  type PutOps,
} from "../../../../common/layers/nodejs/utils/DynamoDBUtils.js";

/**
 * How long an upload waits to be sent. ONE day, where this used to be 21.
 *
 * The number changed meaning, not just value. It used to be "how long a link in a sent mail keeps
 * working", because the mail linked back here and this row was what made the link resolve.
 * Attachments go to Hiworks now, so an upload is staged rather than hosted: the queue worker reads
 * it, attaches it, and deletes both the object and this row - a few minutes in the normal case.
 *
 * What the day is actually for is the ABANDONED upload. Somebody picks three files, changes their
 * mind and closes the dialog; nothing processes those objects, so something has to. A day is long
 * enough that an upload interrupted by a laptop lid can still be sent after lunch, and short enough
 * that the bucket does not accumulate work nobody finished.
 *
 * The bucket's own lifecycle rule is a day longer, deliberately - see `expire-mailed-attachments`
 * in NeotmsStorage, which explains why the two must not be equal.
 */
export const ATTACHMENT_TTL_DAYS = 1;

/**
 * What the upload was made FOR, recorded so that the consuming feature can refuse a token minted
 * for the other one (2026-12-16).
 *
 * This is not about reaching an endpoint - each send route carries its own permission and neither
 * is weakened by holding the wrong kind of token. It is about the SIZE CEILING, which differs by an
 * order of magnitude and is applied where the upload is registered. A mail attachment may be 1.5GB
 * because the queue worker has fifteen minutes; a document attachment may be 10MB because the
 * document is raised inside one 29-second API request. Without this field somebody holding both
 * grants could register a 1.5GB file through the mail endpoint and name its token on a 품의 - the
 * request would then run until API Gateway cut it off, which looks like a broken feature rather
 * than a refused file.
 *
 * Absent on rows written before this existed. Those are mail uploads, which is what `?? "po-mail"`
 * means at the read: the field was added when the second kind appeared, so an old row can only be
 * the first kind.
 */
const PURPOSES = ["po-mail", "approval-document", "translator-file"] as const;
export type AttachmentPurpose = (typeof PURPOSES)[number];

export type AttachmentRecord = {
  /** The S3 object key. Never leaves the server - the translator only ever sees the token. */
  objectKey: string;
  /** Which feature registered this upload, and therefore which ceiling it was checked against. */
  purpose: AttachmentPurpose;
  /** What the uploader called it. The link text in the mail, and the download's filename. */
  fileName: string;
  /** Sent back on the download so the browser does the right thing with it. */
  contentType: string;
  /** Who uploaded it (`staff.mgr_id`), for answering "where did this link come from" later. */
  createdBy: string;
  /** The PO this file was attached to, for the same reason. Empty for a translator file. */
  poId: string;
  /**
   * The translator this file belongs to, for purpose "translator-file".
   *
   * Absent while registering a NEW translator, because the row does not exist yet - the browser
   * uploads first and the id is only decided when the form is saved. That is why the binding is
   * done from the token at save time rather than from this field; it is here for the same reason
   * `poId` is, so that somebody looking at the bucket later can tell what a file was.
   */
  translatorId?: string;
  /** Milliseconds. Checked by the application; `NTTTL` is what actually deletes the row. */
  expiresAt: number;
};

const TABLE_NAME = NeotmsEnv.NEOTMS_ATTACHMENT_TABLE_NAME;

/*
 * Keyed by the token itself rather than by a hash of it, which is the opposite of what
 * `NeotmsSession.dbops.ts` does with session ids - so the difference is worth stating.
 *
 * A session id is a credential that identifies a PERSON: anyone holding it can act as them, so the
 * table stores only a hash and a leaked backup hands out nothing. A token here authorises reading
 * ONE file that was deliberately mailed to somebody outside the company, and the token is in that
 * mail in plain text already. Hashing it would protect a secret that has been posted to its
 * intended reader, at the cost of making "which file does this link in my sent mail point at"
 * unanswerable by support.
 *
 * What does matter is that the token is unguessable, which is the generator's job, and that the row
 * expires.
 */
const key = (token: string): Record<string, AttributeValue> => ({
  NTPK: { S: `ATTACHMENT#${token}` },
  NTSK: { S: "META" },
});

/**
 * Record one uploaded file against a token.
 *
 * `NTTTL` is seconds, not milliseconds - DynamoDB reads the attribute as a Unix timestamp in
 * seconds and silently never expires a row whose value is a thousand times too large. That failure
 * is invisible: the row simply stays forever, and nothing in the application notices because the
 * application checks `expiresAt` itself.
 */
export const AttachmentPutOps = (token: string, record: AttachmentRecord): PutOps => ({
  input: {
    TableName: TABLE_NAME,
    Item: {
      ...key(token),
      ...objToDynamoDBItem({ ...record }),
      NTTTL: { N: String(Math.floor(record.expiresAt / 1000)) },
    },
  },
});

export const AttachmentGetOps = (token: string): GetOps<AttachmentRecord | null> => ({
  input: { TableName: TABLE_NAME, Key: key(token), ConsistentRead: false },
  mapper: (item) => {
    if (!item) return null;
    const read = (name: string): string => item[name]?.S ?? "";
    const expiresAt = Number(item["expiresAt"]?.N ?? item["expiresAt"]?.S ?? 0);
    return {
      objectKey: read("objectKey"),
      /*
       * See `AttachmentPurpose`: a row with no purpose predates the second kind, so it is a mail
       * one. Read through a list rather than a chain of ternaries so that adding a third kind is
       * one entry - and so an unknown string still lands on "po-mail" rather than on itself.
       */
      purpose: PURPOSES.find((k) => k === read("purpose")) ?? "po-mail",
      fileName: read("fileName"),
      contentType: read("contentType"),
      createdBy: read("createdBy"),
      poId: read("poId"),
      translatorId: read("translatorId") || undefined,
      expiresAt,
    };
  },
});

/**
 * Withdraw a link.
 *
 * Nothing calls this, and that is now a DECISION rather than a gap: asked for an endpoint, the
 * answer was that expiry is enough for the moment (2026-11-20). It is kept because it is the
 * property that chose this design over CloudFront signed URLs - a file mailed to the wrong
 * translator can be cut off - and because wiring it up later is a route and a permission, not a
 * redesign.
 *
 * Until then nothing has to be swept by hand: `NTTTL` deletes the row at 21 days and the bucket's
 * lifecycle rule deletes the object at 22, so an abandoned upload disappears on its own.
 */
export const AttachmentDeleteOps = (token: string): DeleteOps => ({
  input: { TableName: TABLE_NAME, Key: key(token) },
});
