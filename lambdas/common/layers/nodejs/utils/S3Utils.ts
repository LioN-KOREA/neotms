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
  CopyObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import type { Readable } from "node:stream";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { randomUUID } from "node:crypto";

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
export async function getS3ObjectAsStream(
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
 * Copy an object to a new key and delete the original.
 *
 * S3 has no native move. The copy is confirmed before the delete, so a failure leaves the
 * original intact rather than losing the object.
 *
 * LDS should rarely need this — object keys are immutable there, and re-issuing a document
 * writes a new key rather than moving the old one.
 */
export async function moveS3Object(sourceKey: string, destinationKey: string, bucketName : string): Promise<void> {
  await getClient().send(
    new CopyObjectCommand({
      Bucket: bucketName,
      // CopySource is "<bucket>/<key>" and must be URI-encoded, or any key containing a space or
      // a Hangul character fails — which is most of this dataset.
      CopySource: encodeURI(`${bucketName}/${sourceKey}`),
      Key: destinationKey,
    }),
  );
  await getClient().send(new DeleteObjectCommand({ Bucket: bucketName, Key: sourceKey }));
}

export async function getS3ObjectAsText(key: string, bucketName : string): Promise<string> {
  try {
    const response = await getClient().send(
      new GetObjectCommand({ Bucket: bucketName, Key: key }),
    );
    if (!response.Body) return "";
    return await response.Body.transformToString("utf-8");
  } catch (error: any) {
    if (error?.name === "NoSuchKey") return "";
    throw error;
  }
}

export async function getS3ObjectAsFile(key: string, bucketName : string): Promise<File | null> {
  try {
    const response = await getClient().send(
      new GetObjectCommand({ Bucket: bucketName, Key: key }),
    );
    if (!response.Body) return null;
    const bytes = await response.Body.transformToByteArray();
    const type = response.ContentType ?? "application/octet-stream";
    return new File([bytes], key, { type });
  } catch (error: any) {
    if (error?.name === "NoSuchKey") return null;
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

/* S3 Presigned-URL generators, both for uploads and downloads */

export interface S3PresignedURLObject {
  /** The endpoint the client sends its PUT (upload) or GET (download) request to. */
  url: string;
  /** The S3 key the object lives at — the value to persist alongside the domain record. */
  fileKey: string;
}

/** Default validity for a presigned upload URL. Generous because files can be large and slow. */
const DEFAULT_PRESIGN_UPLOAD_TTL_SEC = 900;
/**
 * Default validity for a presigned download URL. Short on purpose: the URL is handed straight to
 * the browser as a redirect and used immediately, and anyone holding it can read the object
 * without further authorisation.
 */
const DEFAULT_PRESIGN_DOWNLOAD_TTL_SEC = 60;

/**
 * Presign a PUT so the client can upload straight to S3, bypassing the Lambda entirely.
 *
 * `fileKey` should be supplied by the caller wherever the object belongs to a domain record —
 * LDS uses `documents/<companyId>/<docId>/<filename>`, which keeps keys immutable and makes an
 * orphaned object traceable back to its owner. When omitted, a random key under `uploads/` is
 * generated, which is only appropriate for staging.
 *
 * ⚠️ The client MUST send exactly the `contentType` signed here, or S3 rejects the upload with
 * SignatureDoesNotMatch — a mismatch here is the usual cause of "the presigned URL doesn't work".
 *
 * ⚠️ A presigned PUT carries no size limit. If an upload cap matters (the legacy app enforced
 * 15 MB), enforce it with a presigned POST policy carrying a content-length-range condition, or
 * verify the size with headS3Object before committing the domain record.
 */
export async function generateS3PresignedUploadURL(
  fileName : string,
  contentType : string,
  bucketName : string,
  fileKey? : string,
  expiresInSec : number = DEFAULT_PRESIGN_UPLOAD_TTL_SEC,
): Promise<S3PresignedURLObject> {
  if (!bucketName) {
    throw new Error("generateS3PresignedUploadURL: bucketName is required.");
  }

  // A UUID in the key prevents duplicate filenames and unintentional overwrites
  // (e.g. uploads/<uuid>-report.pptx).
  const key = fileKey ?? `uploads/${randomUUID()}-${fileName}`;

  const command = new PutObjectCommand({
    Bucket: bucketName,
    Key: key,
    ContentType: contentType,
  });

  return {
    url : await getSignedUrl(getClient(), command, { expiresIn: expiresInSec }),
    fileKey : key,
  };
}

/**
 * Presign a GET so the browser can download or preview the object directly.
 *
 * `fileName` and `disposition` matter more than they look. Without an explicit
 * ResponseContentDisposition the browser names the saved file after the S3 key, so a document
 * stored as `documents/<uuid>/<uuid>` downloads under that name instead of 국세완납증명서.pdf.
 * The filename is emitted in RFC 5987 form, which is what preserves Hangul — the same reason the
 * legacy FastAPI handlers built `filename*=UTF-8''` headers by hand.
 *
 * `disposition: "inline"` is what the in-page PDF/image preview needs; "attachment" forces a save.
 */
export async function generateS3PresignedGetURL(
  fileKey : string,
  bucketName : string,
  options? : {
    fileName? : string;
    disposition? : "inline" | "attachment";
    contentType? : string;
    expiresInSec? : number;
  },
): Promise<S3PresignedURLObject> {
  if (!bucketName) {
    throw new Error("generateS3PresignedGetURL: bucketName is required.");
  }

  const disposition = options?.disposition ?? "attachment";
  const responseContentDisposition = options?.fileName
    ? `${disposition}; filename*=UTF-8''${encodeURIComponent(options.fileName)}`
    : disposition;

  const command = new GetObjectCommand({
    Bucket: bucketName,
    Key: fileKey,
    ResponseContentDisposition: responseContentDisposition,
    ...(options?.contentType && { ResponseContentType: options.contentType }),
  });

  return {
    url : await getSignedUrl(getClient(), command, {
      expiresIn: options?.expiresInSec ?? DEFAULT_PRESIGN_DOWNLOAD_TTL_SEC,
    }),
    fileKey : fileKey,
  };
}