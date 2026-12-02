// SPDX-License-Identifier: MIT
//
// Entry point for the mail sender, invoked by SQS.
//
// The THIRD Lambda in this project. `NeotmsApi`'s header argues for one function serving every
// route, and `fxrate.ts` explains why the rate fetcher is not a counter-example; this one is not
// either, for reasons of its own:
//
//   * It cannot answer a request. Attaching five 100MB files to a Hiworks mail is minutes of
//     sequential transfer, and API Gateway gives up at 30 seconds. There is no version of this that
//     fits on the request path.
//   * Its memory profile is the opposite of the API's. The API is sized for CPU (JWKS verification,
//     an ExcelJS render); this function spends its life moving bytes between two sockets and needs
//     headroom for a stream, not cores.
//   * Its failure must not be the API's failure. A Hiworks upload that hangs for ten minutes would
//     otherwise hold one of the API function's twenty reserved concurrent executions for ten
//     minutes.
//   * Its permissions differ, and narrowly: it reads and DELETES attachment objects, which the API
//     function has no reason to do.
//
// ## One message per invocation, and it never fails the batch
//
// The event source is configured with `batchSize: 1`, so the loop below is a formality that costs
// nothing and makes the function correct if that ever changes.
//
// `runMailSendJob` does not throw - it writes a failure notification and returns. So this handler
// does not throw either, and that is the deliberate part: the queue is `maxReceiveCount: 1`, so a
// thrown error would send the message to the dead-letter queue, and the person who pressed Send
// would be left with no answer at all. A failure the sender can see beats a message in a DLQ that
// nobody is watching.

import type { Context, SQSEvent } from "aws-lambda";
import { runMailSendJob } from "./neotms/mailsend/NeotmsMailSendWorker.js";

export async function handler(event: SQSEvent, context: Context): Promise<void> {
  for (const record of event.Records) {
    const outcome = await runMailSendJob(record.messageId, record.body);
    console.info(
      `[mailsend] ${record.messageId} (${context.awsRequestId}): ${outcome.note}`,
    );
  }
}
