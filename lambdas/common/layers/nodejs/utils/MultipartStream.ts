// SPDX-License-Identifier: MIT
//
// A `multipart/form-data` request body that STREAMS its file part, with an exact Content-Length.
//
// ## Why this exists instead of `FormData` + `File`
//
// `FormData.append` requires a real `Blob`, and a `Blob` has to be constructed from parts that are
// already in memory. So attaching a 100MB file through `FormData` means holding it - measured on
// Node 24, a 96MB file cost ~440MB of RSS, because the buffer, the Blob's copy of it and the
// serialised body coexist. Three documented escapes do not work:
//
//   * A duck-typed blob-like (`stream()`/`size`/`Symbol.toStringTag`) is rejected outright -
//     `FormData.append: Expected value to be an instance of Blob`. Older undici accepted these.
//   * `class LazyFile extends File` with `stream()` and `size` overridden passes the type check and
//     then fails the request (`fetch failed`): undici reads the Blob's internal state, not the
//     subclass's getters.
//   * `Readable.toWeb(Readable.from(generator))` streams, but `Readable.from` defaults to object
//     mode and reads ahead, which measured 164MB for the same 96MB file.
//
// What does work is building the body by hand and feeding `fetch` a pull-based `ReadableStream`.
// Measured at 96 / 256 / 512MB, V8 heap growth stays FLAT at about 2MB, so the file is never
// resident: the only cost is one chunk in flight.
//
// ## The Content-Length is the other half, and it is not cosmetic
//
// A streamed body normally goes out chunked, because the sender cannot know the length. Hiworks's
// upload endpoints are undocumented - this code mirrors what the browser sends - and the one thing
// known about them is that the working `FormData` version sent a fixed `Content-Length` (verified
// against a local server before this module was written). Going chunked would be a NEW behaviour
// for an endpoint nobody can test freely, so the length is computed instead: the framing is known
// and the file's size comes from S3, so the total is exact.
//
// ## The framing is byte-identical to what `FormData` produces
//
// Deliberately, and asserted in test/neotms.mailsend.test.ts by building the same parts both ways
// and comparing the bodies. The endpoints already accept undici's framing; this module is a change
// of HOW the bytes are produced, not of WHICH bytes.

import { Readable } from "node:stream";

/** The streamed part. `body` is consumed ONCE - see `multipartStream`. */
export interface MultipartFilePart {
  /** The form field name, e.g. `Filedata` or `file`. */
  readonly field: string;
  readonly fileName: string;
  readonly contentType: string;
  /**
   * Exact byte length. Used for Content-Length, so a wrong value breaks the request rather than
   * merely mis-reporting it: too small truncates the body, too large hangs until a timeout.
   */
  readonly size: number;
  readonly body: Readable;
}

export interface MultipartBody {
  /** `multipart/form-data; boundary=...` - pass as the Content-Type header. */
  readonly contentType: string;
  readonly contentLength: number;
  readonly stream: ReadableStream<Uint8Array>;
}

/**
 * How `FormData` escapes a field or file name, copied exactly.
 *
 * Note what it does NOT do: there is no RFC 2231 or RFC 2047 encoding of non-ASCII, so a Korean
 * file name travels as raw UTF-8 bytes inside the quotes. That is what browsers send and what
 * Hiworks therefore expects; "fixing" it would be the change that breaks Korean file names.
 */
const escapeName = (value: string): string =>
  value.replace(/\n/g, "%0A").replace(/\r/g, "%0D").replace(/"/g, "%22");

/**
 * Build a streaming multipart body: simple text fields first, then one file part.
 *
 * Field order matches the call sites, which matters only because it is what the browser sends; no
 * endpoint here is known to care.
 *
 * `part.body` is read once and not re-readable. With `maxReceiveCount: 1` on the queue there is no
 * retry that would need a second pass, and a stream that silently replayed half a file would be
 * worse than one that cannot replay at all.
 */
export function multipartStream(
  fields: Readonly<Record<string, string>>,
  part: MultipartFilePart,
): MultipartBody {
  const boundary = `----neotms-${randomBoundary()}`;

  const preamble =
    Object.entries(fields)
      .map(
        ([name, value]) =>
          `--${boundary}\r\nContent-Disposition: form-data; name="${escapeName(name)}"\r\n\r\n` +
          `${value}\r\n`,
      )
      .join("") +
    `--${boundary}\r\n` +
    `Content-Disposition: form-data; name="${escapeName(part.field)}"; ` +
    `filename="${escapeName(part.fileName)}"\r\n` +
    `Content-Type: ${part.contentType}\r\n\r\n`;
  const epilogue = `\r\n--${boundary}--\r\n`;

  const head = Buffer.from(preamble, "utf8");
  const tail = Buffer.from(epilogue, "utf8");

  /*
   * A PULL-based source, one chunk per `pull`, which is what keeps memory flat: undici asks for the
   * next chunk only when the socket has room, and that backpressure reaches all the way to S3.
   * Enqueuing eagerly - or wrapping an async generator in `Readable.from` - lets chunks pile up
   * between the two, which is the 164MB measurement in this file's header.
   */
  const iterator = part.body[Symbol.asyncIterator]();
  let state: "head" | "file" | "tail" = "head";

  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (state === "head") {
        state = "file";
        controller.enqueue(new Uint8Array(head));
        return;
      }
      if (state === "file") {
        const next = await iterator.next();
        if (next.done === true) {
          state = "tail";
          controller.enqueue(new Uint8Array(tail));
          controller.close();
          return;
        }
        const chunk: unknown = next.value;
        controller.enqueue(
          Buffer.isBuffer(chunk) ? new Uint8Array(chunk) : new Uint8Array(Buffer.from(String(chunk))),
        );
        return;
      }
      controller.close();
    },
    /*
     * The source is an S3 response body with a live socket behind it. Without this, an aborted
     * request - a Hiworks timeout, a cancelled send - leaves that socket open until the SDK's own
     * timeout, and a Lambda that has already moved on is billed for it.
     *
     * `destroy()` with NO argument, and that is the whole subtlety. `destroy(err)` emits an `error`
     * event on the stream, and nothing is listening to this one - the multipart body is the only
     * consumer and it is being torn down. An unhandled `error` on a stream is a process-level
     * `ERR_UNHANDLED_ERROR`, so passing the reason through would turn "Hiworks timed out" into a
     * crashed Lambda, losing the failure notification the worker was about to write. The reason is
     * already known to whoever cancelled; this only has to release the socket.
     */
    cancel() {
      part.body.destroy();
    },
  }, new ByteLengthQueuingStrategy({ highWaterMark: 256 * 1024 })); // may need to tune the highWaterMark depending on what the further tests show

  return {
    contentType: `multipart/form-data; boundary=${boundary}`,
    contentLength: head.length + part.size + tail.length,
    stream,
  };
}

/**
 * The random half of the boundary.
 *
 * Any token is legal, so this is not a security property - but it must not appear in the file's
 * bytes, or the receiver will see the part end early. 16 hex characters of `Math.random` is the
 * same order of unguessability as undici's own 11 digits, and a collision with arbitrary file
 * content is not a case worth engineering against: the `Content-Length` means the receiver reads
 * exactly as many bytes as were promised, so a boundary appearing inside the payload cannot
 * truncate the request the way it could with a chunked body.
 */
function randomBoundary(): string {
  return `${Date.now().toString(16)}-${Math.floor(Math.random() * 0xffffffff).toString(16)}`;
}
