// SPDX-License-Identifier: MIT
//
// Translator endpoints.
//
// Mirrors the customer manager - see NeotmsCustomerManager.ts for why the cursor is built from the
// sort ALIAS and why an empty PATCH is a 400. The two things specific to translators are both in
// `listTranslators`: the facet parameters, and the default to active-only.

import {
  paginate,
  pgExecute,
  pgQuery,
  pgTransaction,
  type SqlRow,
} from "../../../../common/layers/nodejs/utils/PostgresUtils.js";
import type { RequestData, ResponseData } from "../../../../common/layers/nodejs/reqres/RequestResponse.js";
import { readListQuery, sortAlias } from "../NeotmsQuery.js";
import { badRequest, created, notFound, ok, runDb, type ListPage } from "../NeotmsResult.js";
import { attachTranslatorFiles, resolveTranslatorFiles } from "./NeotmsTranslatorFiles.js";
import type { WriteContext } from "../NeotmsWrite.js";
import type { TranslatorCreate, TranslatorUpdate } from "../neotms.schemas.js";
import {
  TRANSLATOR_SORTS,
  TranslatorCatWeightsUpsertOps,
  TranslatorCreateOps,
  TranslatorRatesOps,
  TranslatorRatesSyncOps,
  TranslatorGetOps,
  TranslatorListOps,
  TranslatorLivePoCountOps,
  TranslatorSoftDeleteOps,
  TranslatorUpdateOps,
  toTranslatorRow,
  type TranslatorFacets,
  type TranslatorRateRow,
  type TranslatorRow,
} from "./NeotmsTranslator.dbops.js";

/**
 * Read the facet parameters off a request.
 *
 * Only the five keys the dbops allow-list knows about are looked up, so an unrecognised parameter is
 * ignored rather than reaching the query. An empty-string value is dropped: `?coin=` is what a
 * cleared dropdown sends, and it means "no filter", not "match the empty string" - which in this
 * schema would match most of the table, since these columns are blank far more often than not.
 */
function readFacets(request: RequestData): TranslatorFacets {
  const read = (key: string): string | undefined => {
    const raw = (request.queryParams[key] ?? "").trim();
    return raw.length > 0 ? raw : undefined;
  };
  return {
    field: read("field"),
    unfield: read("unfield"),
    upro: read("upro"),
    workCon: read("workCon"),
    coin: read("coin"),
  };
}

/**
 * List translators.
 *
 * `activeOnly` defaults to TRUE and is turned off by `?inactive=true`. The default is the opposite
 * way round from the customer list on purpose: a customer list is read to find a project, and a
 * dormant customer is still a real one; a translator list is read to assign work, and someone who
 * has left is not a candidate. Making the common case the default means the PM does not have to
 * remember to filter, and the explicit opt-in covers the other case - looking at a two-year-old PO
 * and wanting to know who did it.
 */
export async function listTranslators(
  request: RequestData,
): Promise<ResponseData<ListPage<TranslatorRow> | string>> {
  const query = readListQuery(request, TRANSLATOR_SORTS, "created");
  const facets = readFacets(request);
  const activeOnly = request.queryParams["inactive"] !== "true";
  return runDb("list translators", async () => {
    const rows: SqlRow[] = (await pgQuery(TranslatorListOps(query, facets, activeOnly))).data;
    const page = paginate(
      rows,
      query.limit,
      sortAlias(query.sort.column),
      "translator_id",
      toTranslatorRow,
    );
    return ok(page);
  });
}

export async function getTranslator(id: string): Promise<ResponseData<TranslatorRow | string>> {
  return runDb("get translator", async () => {
    const row = (await pgQuery(TranslatorGetOps(id))).data;
    return row ? ok(row) : notFound("translator");
  });
}

/**
 * Write the CAT weights if the save supplied them, and answer with a row that reflects it.
 *
 * Two things are deliberate. **Absent means leave them alone** - the weights live in another table
 * and a PATCH that never mentions them must not clear them, which is the same `undefined` vs `null`
 * rule the column fields follow. And the returned row is **patched in memory** rather than re-read:
 * `TranslatorCreateOps` built its row from `RETURNING`, before this write happened, so it still
 * carries the old weights (or null). Re-reading would be a second round trip to learn something
 * already known.
 */
async function withCatWeights(
  row: TranslatorRow,
  weights: readonly number[] | undefined,
): Promise<TranslatorRow> {
  if (!weights) return row;
  await pgExecute(TranslatorCatWeightsUpsertOps(row.id, weights));
  return { ...row, catWeights: [...weights] };
}

/**
 * One translator's rate card.
 *
 * Its own endpoint rather than a field on the translator, for the same reason the files are: the
 * list screen reads hundreds of translators at a time and almost never wants their rate lines.
 */
export async function listTranslatorRates(
  id: string,
): Promise<ResponseData<{ items: TranslatorRateRow[] } | string>> {
  return runDb("list translator rates", async () => {
    const rows = (await pgQuery(TranslatorRatesOps(id))).data;
    /*
     * `{ items }`, like every other list in this API - NOT the bare array.
     *
     * This shipped as a bare array once and the console, which reads `.items`, died on
     * `undefined.map` and took the whole translator dialog down with it. The wrapper is what lets
     * a list grow a `total` or a cursor later without breaking every caller, which is why the
     * convention exists; the bare array also reads as valid JSON, so nothing fails until a browser
     * tries to use it.
     */
    return ok({ items: rows ?? [] });
  });
}

export async function createTranslator(
  input: TranslatorCreate,
  ctx: WriteContext,
): Promise<ResponseData<TranslatorRow | string>> {
  /*
   * Attachments are resolved BEFORE the row is written. See `resolveTranslatorFiles`: a bad token
   * must refuse the whole save, and once the translator exists it is too late to refuse anything.
   */
  const files = await resolveTranslatorFiles(input.attachmentTokens ?? []);
  if ("error" in files) return badRequest(files.error);

  return runDb("create translator", async () => {
    /*
     * 단가표까지 한 트랜잭션. 단가가 거절당했는데 번역가만 남는 일을 막는다 — 고객사+담당자가
     * 같은 이유로 그렇게 돼 있다(NeotmsCustomerManager).
     */
    const row = await pgTransaction(async (client) => {
      const made = (await pgExecute(TranslatorCreateOps(input, ctx), client)).data;
      if (!made || !input.rates) return made;
      await pgExecute(TranslatorRatesSyncOps(made.id, input.rates, ctx), client);
      return (await pgQuery(TranslatorGetOps(made.id), client)).data;
    });
    if (!row) return { status: 500, body: "The translator was not created" };
    await attachTranslatorFiles(row.id, files.files);
    return created(await withCatWeights(row, input.catWeights));
  });
}

export async function updateTranslator(
  id: string,
  input: TranslatorUpdate,
  ctx: WriteContext,
): Promise<ResponseData<TranslatorRow | string>> {
  if (Object.keys(input).length === 0) {
    return { status: 400, body: "No editable field was supplied" };
  }
  const files = await resolveTranslatorFiles(input.attachmentTokens ?? []);
  if ("error" in files) return badRequest(files.error);

  return runDb("update translator", async () => {
    /*
     * A body carrying ONLY `attachmentTokens` is a real case - adding a file to a translator whose
     * details are unchanged - and it still reaches here. `setAssignments` drops the empty column
     * list and keeps `updated_at = now()`, so the statement stays valid and the row is touched,
     * which is the right record of what happened.
     */
    const row = await pgTransaction(async (client) => {
      const saved = (await pgExecute(TranslatorUpdateOps(id, input, ctx), client)).data;
      if (!saved) return null;
      if (input.rates) await pgExecute(TranslatorRatesSyncOps(id, input.rates, ctx), client);
      return (await pgQuery(TranslatorGetOps(id), client)).data;
    });
    if (!row) return notFound("translator");
    await attachTranslatorFiles(row.id, files.files);
    return ok(await withCatWeights(row, input.catWeights));
  });
}

/**
 * Soft-delete a translator, unless live purchase orders still reference them.
 *
 * As with the customer delete, the count is a courtesy: it turns a constraint violation into a
 * sentence someone can act on. The suggestion in the message is deactivation rather than deletion,
 * because that is almost always what was actually wanted - it removes the translator from the
 * assignment pickers without disturbing the POs that record what they were paid.
 */
export async function deleteTranslator(
  id: string,
  ctx: WriteContext,
): Promise<ResponseData<{ id: string } | string>> {
  return runDb("delete translator", async () => {
    const livePos = (await pgQuery(TranslatorLivePoCountOps(id))).data;
    if (livePos > 0) {
      return {
        status: 409,
        body: `This translator still has ${livePos} live purchase order(s). Deactivate them instead of deleting.`,
      };
    }
    const deletedId = (await pgExecute(TranslatorSoftDeleteOps(id, ctx))).data;
    return deletedId ? ok({ id: deletedId }) : notFound("translator");
  });
}
