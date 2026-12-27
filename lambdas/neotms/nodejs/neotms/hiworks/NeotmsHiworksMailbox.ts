// SPDX-License-Identifier: MIT
//
// Reading the caller's own Hiworks mailbox, so a PO request or handover mail can be sent as a reply
// inside an existing thread.
//
// ## STORED CREDENTIALS ONLY, and that is a feature rather than a limitation
//
// Both endpoints refuse unless the caller has registered their Hiworks account on 내 정보 (db/013).
// Three reasons, in descending order of how much they matter:
//
//   * A mailbox read is not a send. Sending is something the person asked for once, with the
//     credentials in front of them; browsing a mailbox is a general-purpose read of everything they
//     have ever received. Gating it on a deliberate, revocable registration is the difference
//     between "do this for me" and "you may look whenever you like".
//   * There is nowhere to put a typed password. These are GET requests, and a password in a query
//     string lands in the access log, the browser history and every proxy in between. A body on a
//     GET is worse.
//   * The mailbox being read would not be the mailbox being sent from. If somebody types a
//     different account into the send dialog, a thread picker backed by the STORED account would
//     quote mail from an account the mail is not going out of - and the quoted thread would arrive
//     from a stranger. The console therefore hides the button when credentials are typed, and this
//     refusal is the server half of the same rule.
//
// ## Why "b0" and nothing else
//
// b0 is Hiworks's "all mail" box, which is also why the reply-recipient logic below has to handle
// the caller's OWN sent mail: a thread the PM started is in b0 too, and replying to it must keep
// the original recipients rather than mailing the PM themselves.

import * as v from "valibot";
import { hiworksLogin, getHiworksEmailItem, getHiworksEmailList, WRAP_ORIGINAL_EMAIL } from "./HiworksClient.js";
import type { NeotmsCaller } from "../../../../common/layers/nodejs/auth/NeotmsAuthGuard.js";
import type { ResponseData } from "../../../../common/layers/nodejs/reqres/RequestResponse.js";
import { badRequest, ok, runDb } from "../NeotmsResult.js";
import { resolveHiworksCredentials } from "./NeotmsHiworksManager.js";

/** One row of the picker. Deliberately far less than the API returns - see `toRow`. */
export type HiworksMailRow = {
  /** A string, because it goes in a URL and because an id is not an arithmetic quantity. */
  mailNo: string;
  subject: string;
  sender: string;
  recipients: string[];
  cc: string[];
  receivedAt: string;
  hasAttachments: boolean;
  isNew: boolean;
};

export type HiworksMailListView = {
  total: number;
  offset: number;
  limit: number;
  items: HiworksMailRow[];
};

/** Everything the send dialog needs to turn one mail into a reply. */
export type HiworksMailReplyView = {
  mailNo: string;
  /** The original subject, shown in the dialog so the PM can see what they picked. */
  subject: string;
  /** What the outgoing subject becomes. `RE: ` is the only thing that makes it thread - see below. */
  replySubject: string;
  to: string[];
  cc: string[];
  /** The original body, already wrapped. The wrapper lives on the server so there is one of it. */
  quotedHtml: string;
  receivedAt: string;
};

/** Bounded, and parsed rather than trusted: `mailNo` is interpolated into a Hiworks URL. */
export const HiworksMailNoSchema = v.pipe(v.string(), v.regex(/^\d{1,19}$/));

const MAX_PAGE = 50;
const DEFAULT_PAGE = 30;

/**
 * The address inside a header value, lowercased, for comparing and de-duplicating.
 *
 * Hiworks returns either a bare address or `"이름" <a@b.com>`. Only the address identifies a person,
 * but the DISPLAY form is what goes back out - so this is used for comparison only and never
 * replaces the original string.
 */
const addressOf = (value: string): string => {
  const bracketed = /<([^>]+)>/.exec(value);
  return (bracketed?.[1] ?? value).trim().toLowerCase();
};

/** Keep the first spelling of each address, in order, dropping anything in `exclude`. */
function dedupe(values: readonly string[], exclude: ReadonlySet<string>): string[] {
  const seen = new Set(exclude);
  const out: string[] = [];
  for (const value of values) {
    const trimmed = value.trim();
    if (trimmed.length === 0) continue;
    const key = addressOf(trimmed);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}

/**
 * `RE: ` once, not twice.
 *
 * Hiworks's API exposes no `In-Reply-To` or `References`, so the subject is the ONLY signal that
 * makes the outgoing mail thread in the recipient's client. That is why picking a thread replaces
 * the generated PO subject rather than leaving it: a reply that does not thread is just a mail with
 * a quote in it.
 *
 * Existing prefixes are detected in both languages and both conventions, because a thread that has
 * been round a few times already carries one - and `RE: RE: RE:` is how that looks when nobody
 * checks.
 */
export function replySubject(subject: string): string {
  const trimmed = subject.trim();
  if (/^\s*(re|회신|답장)\s*:/i.test(trimmed)) return trimmed;
  return `RE: ${trimmed}`;
}

/**
 * Who a reply goes to.
 *
 * The case that makes this more than a one-liner: b0 is ALL mail, so the picked message may be one
 * the CALLER SENT. Replying to your own sent mail must keep the original recipients - otherwise the
 * PM mails themselves and the vendor never hears about it.
 *
 * Everyone else on the thread goes to Cc, which is what "reply all" means, minus the caller: being
 * Cc'd on your own outgoing mail is noise, and in a mail going to a customer's vendor it also looks
 * like a mistake.
 */
export function replyRecipients(
  mail: { sender: string; recipients: readonly string[]; cc: readonly string[] },
  callerEmail: string,
): { to: string[]; cc: string[] } {
  const me = new Set([addressOf(callerEmail)]);
  const sentByCaller = me.has(addressOf(mail.sender));

  const to = sentByCaller
    ? dedupe(mail.recipients, new Set())
    : dedupe([mail.sender], new Set());

  const everyoneElse = sentByCaller
    ? [...mail.cc]
    : [...mail.recipients, ...mail.cc];
  const cc = dedupe(everyoneElse, new Set([...me, ...to.map(addressOf)]));

  return { to, cc };
}

/**
 * Resolve the caller's STORED Hiworks credentials and sign in.
 *
 * `resolveHiworksCredentials` with an empty typed pair means "use what is stored", and its refusal
 * message is written for a send dialog ("enter them or save them"). On these endpoints the console
 * should never have offered the button at all, so the message is replaced with one that says what
 * is actually true.
 */
async function signInWithStoredCredentials(
  caller: NeotmsCaller,
): Promise<{ ok: true; session: { sessionId: string; officeId: string } } | { ok: false; response: ResponseData<string> }> {
  const credentials = await resolveHiworksCredentials(caller, {});
  if (!credentials.ok) {
    return {
      ok: false,
      response: badRequest(
        "메일 목록을 보려면 내 정보에 Hiworks 계정을 저장해야 합니다. 저장하지 않은 계정으로는 메일함을 읽을 수 없습니다.",
      ),
    };
  }
  const signedIn = await hiworksLogin(credentials.credentials.id, credentials.credentials.password);
  if (!signedIn.result) {
    console.error(
      `[hiworks] mailbox sign-in failed for staff ${caller.staffId} (status ${String(signedIn.status)}).`,
    );
    return {
      ok: false,
      response: {
        status: 502,
        body: "Hiworks 로그인에 실패했습니다. 내 정보에 저장된 계정을 확인해 주세요.",
      },
    };
  }
  return { ok: true, session: signedIn.result };
}

/**
 * A row carries what the picker shows and nothing else.
 *
 * The API returns a `confidence` block per message - SPF and DKIM results, the sender's IP,
 * impostor and warning flags. None of it is dropped by accident: this is a list for choosing a
 * thread, the console has no use for an IP address, and shipping spam-scoring fields to a browser
 * invites a screen that renders them as a judgement nobody here is qualified to make.
 */
const toRow = (item: {
  mailNo: number;
  subject: string;
  sender: string;
  recipients: string[];
  ccAddresses: string[];
  receivedDate: Date;
  hasAttachments: boolean;
  isNew: boolean;
}): HiworksMailRow => ({
  mailNo: String(item.mailNo),
  subject: item.subject,
  sender: item.sender,
  recipients: item.recipients,
  cc: item.ccAddresses,
  receivedAt: item.receivedDate.toISOString(),
  hasAttachments: item.hasAttachments,
  isNew: item.isNew,
});

/** One page of the caller's own "all mail" box, newest first. */
export async function listHiworksMails(
  caller: NeotmsCaller,
  rawLimit: string | undefined,
  rawOffset: string | undefined,
): Promise<ResponseData<HiworksMailListView | string>> {
  const limit = clamp(rawLimit, DEFAULT_PAGE, MAX_PAGE);
  const offset = clamp(rawOffset, 0, 100_000);

  const session = await signInWithStoredCredentials(caller);
  if (!session.ok) return session.response;

  const list = await getHiworksEmailList(session.session, "b0", 0, limit, offset, false);
  if (!list.result) {
    console.error(
      `[hiworks] mailbox list failed for staff ${caller.staffId} (status ${String(list.status)}).`,
    );
    return { status: 502, body: "Hiworks 메일함을 읽지 못했습니다. 잠시 후 다시 시도해 주세요." };
  }

  return ok({
    total: list.result.total,
    offset: list.result.offset,
    limit: list.result.pageSize,
    items: list.result.data.map(toRow),
  });
}

/**
 * One message, as a reply.
 *
 * The recipient lists and the subject are computed HERE rather than in the console, because both
 * are rules rather than presentation - who a reply goes to when you are the original sender, and
 * what counts as an existing `RE:` prefix. A second copy in the browser would be a second answer.
 *
 * `runDb` wraps it although nothing here reads the database: `resolveHiworksCredentials` does, to
 * open the stored credential, and an unreachable database must answer 500 rather than surfacing as
 * a Hiworks error.
 */
export async function getHiworksMailForReply(
  caller: NeotmsCaller,
  mailNo: string,
): Promise<ResponseData<HiworksMailReplyView | string>> {
  const parsed = v.safeParse(HiworksMailNoSchema, mailNo);
  if (!parsed.success) {
    /*
     * The id is interpolated into `https://mail-api.office.hiworks.com/v2/mails/${id}`, so an
     * unvalidated value is a URL-injection vector against somebody else's API with the caller's own
     * session attached. Digits only.
     */
    return badRequest("Invalid mail id.");
  }

  return runDb("read a Hiworks mail for a reply", async () => {
    const session = await signInWithStoredCredentials(caller);
    if (!session.ok) return session.response;

    const mail = await getHiworksEmailItem(session.session, parsed.output);
    if (!mail.result) {
      console.error(
        `[hiworks] mail ${parsed.output} could not be read for staff ${caller.staffId} ` +
          `(status ${String(mail.status)}).`,
      );
      return {
        status: 502,
        body: "선택한 메일을 읽지 못했습니다. 메일함에서 사라졌거나, Hiworks 가 응답하지 않았습니다.",
      };
    }

    const { to, cc } = replyRecipients(
      { sender: mail.result.sender, recipients: mail.result.recipients, cc: mail.result.ccAddresses },
      caller.email,
    );

    return ok({
      mailNo: String(mail.result.mailNo),
      subject: mail.result.subject,
      replySubject: replySubject(mail.result.subject),
      to,
      cc,
      /*
       * Wrapped here, untouched otherwise. Inline images in the original are `cid:` references to
       * ITS parts and will not resolve in the new mail - left as they are by decision (2026-12-02),
       * because stripping them silently removes content the sender can see in their own mailbox.
       */
      quotedHtml: WRAP_ORIGINAL_EMAIL(mail.result.content),
      receivedAt: mail.result.receivedDate.toISOString(),
    });
  });
}

function clamp(raw: string | undefined, fallback: number, max: number): number {
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0) return fallback;
  return Math.min(Math.floor(parsed), max);
}
