// SPDX-License-Identifier: MIT
//
// Every S3 access in NEOTMS. Nothing else imports `@aws-sdk/client-s3`.
//
// ## Why everything goes through here
//
// Three reasons, in the order they bite. The S3 client is a connection pool worth sharing rather
// than instantiating per module - there were five module-local `new S3Client({})` singletons before
// this. The presigned-URL details are easy to get subtly wrong and invisible when you do: a GET
// without `ResponseContentDisposition` saves the file under its S3 key, and the `filename="..."`
// form cannot carry a Hangul name at all, so 견적서.pdf arrives as underscores. And the error
// handling is a policy decision, made once, below.
//
// ## Why these functions return a result instead of throwing
//
// `S3Response<T>` is `{ success: true, data }` or `{ success: false, status, message }`. An
// uncaught `NoSuchKey` from a presign on a request path is a 500 and a stack trace for what is
// usually a normal outcome - an upload that never finished, or an object a worker has already
// deleted and is now seeing again on a replayed message. The caller is the only layer that knows
// which of those it is looking at, so it gets the status and decides.
//
// The one thing a caller must NOT do is put `message` in a response body unseen. The 5xx messages
// interpolate the caught error, and an AWS SDK error stringifies with the bucket, the region and
// sometimes the request id in it. `s3Failure` in NeotmsResult.ts is the safe translation.
//
// ## Streaming, and the one function that does not
//
// `getS3ObjectAsStream` is what the mail and attachment paths use, and it returns `ContentLength`
// alongside the body on purpose: the multipart body carries a Content-Length, so the size is needed
// before the first byte goes out. `GetObject` answers both on one response, where a separate
// `HeadObject` would be a second round trip AND a second answer that could disagree with the first
// if the object were replaced in between. Use `headS3Object` when only the size is wanted.
//
// `getS3ObjectAsFile` buffers - `transformToByteArray()`, so a 100MB object is 100MB resident and
// more again once `FormData` serialises it. It exists for callers that genuinely need the bytes in
// hand, and must not be used on an attachment path. test/neotms.mailsend.test.ts asserts the mail
// manager does not import it; MultipartStream.ts has the measurements.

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

export type S3SuccessfulResponse<T> = { success: true, data: T }
export type S3FailedResponse = { success: false, status: number, message: string }
export type S3Response<T> = S3SuccessfulResponse<T> | S3FailedResponse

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
): Promise<S3Response<S3ObjectStream>> {
  try {
    const response = await getClient().send(
      new GetObjectCommand({ Bucket: bucket, Key: key }),
    );
    if (!response.Body || response.ContentLength === undefined) return { success: false, message: "The response body and/or content length is not valid.", status: 500 };
    return {
      success: true, data: {
        size: response.ContentLength,
        contentType: response.ContentType ?? "application/octet-stream",
        // `Body` is a Node Readable under the Node SDK. Typed as the SDK's union, narrowed here once
        // rather than at every call site.
        body: response.Body as Readable,
      }
    };
  } catch (error) {
    if (error instanceof Error && error.name === "NoSuchKey") return { success: false, message: "Unable to find an object with the specified key.", status: 404 };
    return { success: false, message: `An error occurred while fetching the S3 object with the specified key: ${error}.`, status: 500 };
  }
}

/**
 * Copy an object to a new key and delete the original.
 *
 * S3 has no native move. The copy is confirmed before the delete, so a failure leaves the
 * original intact rather than losing the object.
 */
export async function moveS3Object(sourceKey: string, destinationKey: string, bucketName: string): Promise<S3Response<null>> {
  try {
    const copy = await getClient().send(
      new CopyObjectCommand({
        Bucket: bucketName,
        // CopySource is "<bucket>/<key>" and must be URI-encoded, or any key containing a space or
        // a Hangul character fails — which is most of this dataset.
        CopySource: encodeURI(`${bucketName}/${sourceKey}`),
        Key: destinationKey,
      }),
    );
    if (copy.$metadata.httpStatusCode !== 200) {
      return { success: false, message: `An error occurred while copying the S3 object with the specified key : non-200 response`, status: copy.$metadata.httpStatusCode ?? -1 };
    }
  } catch (err) {
    if (err instanceof Error && err.name === "NoSuchKey") return { success: false, message: "Unable to find an object with the specified key.", status: 404 };
    return { success: false, message: `An error occurred while moving the S3 object with the specified key: ${err}.`, status: 500 };
  }
  try {
    const del = await getClient().send(new DeleteObjectCommand({ Bucket: bucketName, Key: sourceKey }));
    if (del.$metadata.httpStatusCode !== 200) {
      return { success: false, message: `An error occurred while copying the S3 object with the specified key : non-200 response`, status: del.$metadata.httpStatusCode ?? -1 };
    }
    return { success: true, data: null }
  } catch (err) {
    // An important caveat here : a NoSuchKey HERE is NOT a client fault(NoSuchKey), as the object with the specified key was copied in the previous step.
    // Therefore, all the errors that occur here should be treated as a server-side error, and AS AN URGENT ONE, since there is a duplicated S3 object (with the previous name)
    // that MUST be manually cleaned up, or will result in cluttering of the bucket.
    return { success: false, message: `An error occurred while moving the S3 object with the specified key: ${err}.`, status: 500 };
  }
}

export async function getS3ObjectAsText(key: string, bucketName: string): Promise<S3Response<string>> {
  try {
    const response = await getClient().send(
      new GetObjectCommand({ Bucket: bucketName, Key: key }),
    );
    if (!response.Body) return { success: false, message: "The response body is not valid", status: 500 };
    const data = await response.Body.transformToString("utf-8");
    return { data, success: true };
  } catch (err: unknown) {
    if (err instanceof Error && err.name === "NoSuchKey") return { success: false, message: "Unable to find an object with the specified key.", status: 404 };
    return { success: false, message: `An error occurred while fetching the S3 object with the specified key: ${err}.`, status: 500 };
  }
}

export async function getS3ObjectAsFile(key: string, bucketName: string): Promise<S3Response<File>> {
  try {
    const response = await getClient().send(
      new GetObjectCommand({ Bucket: bucketName, Key: key }),
    );
    if (!response.Body) return { success: false, status: 500, message: "The response body is not valid." };
    const bytes = await response.Body.transformToByteArray();
    const type = response.ContentType ?? "application/octet-stream";
    const file = new File([bytes], key, { type });
    return { data: file, success: true }
  } catch (err: unknown) {
    if (err instanceof Error && err.name === "NoSuchKey") return { success: false, message: "Unable to find an object with the specified key.", status: 404 };
    return { success: false, message: `An error occurred while fetching the S3 object with the specified key: ${err}.`, status: 500 };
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
export type S3FileBasicMetadata = { size: number; contentType: string }
export async function headS3Object(
  bucket: string,
  key: string,
): Promise<S3Response<S3FileBasicMetadata>> {
  try {
    const response = await getClient().send(
      new HeadObjectCommand({ Bucket: bucket, Key: key }),
    );
    if (!response.ContentLength) return { success: false, status: 500, message: "The response metadata is not valid; content-data is missing" };
    return {
      success: true, data: {
        size: response.ContentLength,
        contentType: response.ContentType ?? "application/octet-stream",
      }
    };
  } catch (err: unknown) {
    if (err instanceof Error && err.name === "NoSuchKey") return { success: false, message: "Unable to find an object with the specified key.", status: 404 };
    return { success: false, message: `An error occurred while fetching the metadata for the object with the specified key: ${err}.`, status: 500 };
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
export async function deleteS3Object(bucket: string, key: string): Promise<S3Response<null>> {
  try {
    const res = await getClient().send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
    if (res.$metadata.httpStatusCode !== 200) {
      return { success: false, message: `An error occurred while deleting the S3 object with the specified key : non-200 response`, status: res.$metadata.httpStatusCode ?? -1 };
    }
    return { success: true, data: null }
  } catch (err: unknown) {
    if (err instanceof Error && err.name === "NoSuchKey") return { success: false, message: "Unable to find an object with the specified key.", status: 404 };
    return { success: false, message: `An error occurred while deleting the metadata for the object with the specified key: ${err}.`, status: 500 };
  }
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
  fileKey: string,
  contentType: string,
  bucketName: string,
  expiresInSec: number = DEFAULT_PRESIGN_UPLOAD_TTL_SEC,
): Promise<S3Response<string>> {
  try {
    if (!bucketName) {
      return { success: false, message: "Missing bucket name.", status: 400 };
    }
    const generatedURL = await getSignedUrl(getClient(), new PutObjectCommand({
      Bucket: bucketName,
      Key: fileKey,
      ContentType: contentType,
    }), { expiresIn: expiresInSec });
    return {
      success: true,
      data: generatedURL
    };
  } catch (err) {
    return { success: false, message: `An error occurred while generating pre-signed URL: ${err}.`, status: 500 };
  }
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
  fileKey: string,
  bucketName: string,
  options?: {
    fileName?: string;
    disposition?: "inline" | "attachment";
    contentType?: string;
    expiresInSec?: number;
  },
): Promise<S3Response<string>> {
  try {
    if (!bucketName) {
      return { success: false, message: "Missing bucket name.", status: 400 };
    }

    const disposition = options?.disposition ?? "attachment";
    const responseContentDisposition = options?.fileName
      ? `${disposition}; filename*=UTF-8''${encodeURIComponent(options.fileName)}`
      : disposition;

    const command = await getSignedUrl(getClient(), new GetObjectCommand({
      Bucket: bucketName,
      Key: fileKey,
      ResponseContentDisposition: responseContentDisposition,
      ...(options?.contentType && { ResponseContentType: options.contentType }),
    }), {
      expiresIn: options?.expiresInSec ?? DEFAULT_PRESIGN_DOWNLOAD_TTL_SEC,
    })

    return {
      data: command,
      success: true
    };
  } catch (err) {
    return { success: false, message: `An error occurred while generating pre-signed URL: ${err}.`, status: 500 };
  }
}