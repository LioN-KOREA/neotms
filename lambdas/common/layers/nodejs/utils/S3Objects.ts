// SPDX-License-Identifier: MIT
//
// Reading an uploaded attachment out of S3 as a STREAM, and deleting it afterwards.
//
// ## Why this is here and not in `lambdas/common/.../S3Utils.ts`
//
// That tree is base code lifted from the LPX project and `tsconfig.app.json` deliberately EXCLUDES
// it - it imports SDK packages NEOTMS does not install, and it must not be able to block a NEOTMS
// deploy. Importing from it does two bad things at once: the import drags the file into the
// typecheck anyway, while the file sits in a directory marked as unchecked, and the next refresh of
// that base code from LPX would silently replace or delete what NEOTMS depends on. The Hiworks
// client's header makes the same argument about itself.
//
// It also has `getS3ObjectAsFile`, which is the thing this module exists to avoid: it calls
// `transformToByteArray()`, so a 100MB attachment becomes 100MB resident and then more again when
// `FormData` serialises it. See MultipartStream.ts for the measurements.
//
// ## One GetObject, not a HEAD and then a GET
//
// The upload needs the exact size before it can send a byte, because the multipart body carries a
// Content-Length. `GetObject` returns `ContentLength` on the same response as the body, so the size
// and the stream arrive together - a separate `HeadObject` would be a second round trip AND a
// second answer that could disagree with the first if the object were replaced in between.

import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import type { Readable } from "node:stream";

let client: S3Client | null = null;

function getClient(): S3Client {
  client ??= new S3Client({});
  return client;
}

/** An object's bytes, with the facts the multipart framing needs. */
export interface S3ObjectStream {
  /** Exact byte length, from `ContentLength` on the GetObject response. */
  readonly size: number;
  readonly contentType: string;
  /**
   * The body, consumable ONCE.
   *
   * Not an `open()` that could be called again: a second GetObject would be a second charge and a
   * second chance for the object to have changed, and with `maxReceiveCount: 1` on the mail queue
   * nothing retries anyway. A caller that needs the bytes twice should say so and get a different
   * function.
   */
  readonly body: Readable;
}

/**
 * Open an uploaded attachment for streaming.
 *
 * `null` when the object is gone, which is a normal outcome rather than an error: the worker
 * deletes each object after processing it, so a replayed or duplicated message finds nothing. That
 * reads as "this mail was already handled", and the caller reports it rather than crashing.
 */
export async function openS3ObjectStream(
  bucket: string,
  key: string,
): Promise<S3ObjectStream | null> {
  try {
    const response = await getClient().send(
      new GetObjectCommand({ Bucket: bucket, Key: key }),
    );
    if (!response.Body || response.ContentLength === undefined) return null;
    return {
      size: response.ContentLength,
      contentType: response.ContentType ?? "application/octet-stream",
      // `Body` is a Node Readable under the Node SDK. Typed as the SDK's union, narrowed here once
      // rather than at every call site.
      body: response.Body as Readable,
    };
  } catch (error) {
    if (error instanceof Error && error.name === "NoSuchKey") return null;
    throw error;
  }
}

/**
 * An object's size and type, without fetching it.
 *
 * Used by the API at enqueue time, which needs the exact size to put on the queue but has no reason
 * to read 400MB on the request path. `null` when the object is not there, which is how the API
 * refuses a mail naming an upload that never completed - the token row can exist before the browser
 * finishes its presigned PUT.
 */
export async function headS3Object(
  bucket: string,
  key: string,
): Promise<{ size: number; contentType: string } | null> {
  try {
    const response = await getClient().send(
      new HeadObjectCommand({ Bucket: bucket, Key: key }),
    );
    if (response.ContentLength === undefined) return null;
    return {
      size: response.ContentLength,
      contentType: response.ContentType ?? "application/octet-stream",
    };
  } catch (error) {
    // HeadObject reports a missing key as 404/NotFound rather than NoSuchKey - both are checked
    // because the SDK's choice has differed between versions and the distinction is not worth
    // depending on.
    if (error instanceof Error && (error.name === "NotFound" || error.name === "NoSuchKey")) {
      return null;
    }
    throw error;
  }
}

/**
 * Delete an uploaded attachment. Never throws.
 *
 * Called on EVERY path out of the worker - success, Hiworks refusal, a crash in the middle - which
 * is why it cannot throw: a failure to tidy up must not turn a sent mail into a failed one, and
 * must not mask the error that actually mattered. The object has a one-day lifecycle rule behind it
 * (NeotmsStorage), so the worst case of a lost delete is that S3 does it tomorrow.
 */
export async function deleteS3Object(bucket: string, key: string): Promise<void> {
  try {
    await getClient().send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
  } catch (error) {
    console.warn(
      `[mailsend] could not delete the processed attachment ${key}: ` +
        `${error instanceof Error ? error.name : "unknown"}. The bucket's one-day lifecycle rule ` +
        `will remove it.`,
    );
  }
}
