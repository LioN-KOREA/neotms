// SPDX-License-Identifier: MIT
//
// Request bodies of the PM work sheet. Kept next to the module rather than in neotms.schemas.ts so
// the two sheet models can be developed (and later folded) independently.

import * as v from "valibot";
import { IdSchema } from "../neotms.schemas.js";

/**
 * The PM status vocabulary (기획서). Order is the dropdown's order. The two 별도 관리 markers are
 * grouping markers, not states of work.
 */
export const PM_STATES = [
  "인계 수령",
  "배포 대기",
  "선편집 요청",
  "선편집 중",
  "선편집 완",
  "번역 의뢰",
  "번역 중",
  "번역 완",
  "감수 의뢰",
  "감수 중",
  "감수 완",
  "후편집 요청",
  "후편집 중",
  "후편집 완",
  "납품 대기",
  "납품 완료",
  "홀딩/캔슬",
  "별도 관리 프로젝트(시작)",
  "별도 관리 프로젝트(종료)",
] as const;

/** Sheet-only values of fixed columns. Anything else is refused rather than stored silently. */
/**
 * Row values the sheet keeps itself. Besides the free columns: the translator / reviewer group
 * (2026-11-26) - what the PM wrote BEFORE a PO exists (name, volume, due date, the PO cell), or a
 * different person on an issued PO (shown with '변경'). `trFor` / `rvFor` is the PO id those values
 * were written against ('' = no PO): they count only while the job's current PO is still that one,
 * so issuing, swapping or cancelling a PO makes the PO's own values show again. `trTid` / `rvTid`
 * is the translator id when the name was picked from the list.
 */
export const PM_ROW_FIELDS = [
  "task", "remark", "backup", "path",
  // 영업 업무 워크시트의 비고 (2026-12-03) — PM 시트의 비고와 따로.
  "salesRemark",
  "translator", "trVolume", "trPo", "trEday", "trTime", "trFor", "trTid",
  "reviewer", "rvVolume", "rvPo", "rvEday", "rvTime", "rvFor", "rvTid",
  // 타 발행 표시 (2026-12-18) - '1' = the PO of this cell was issued from another row.
  "trOther", "rvOther",
] as const;

const Colour = v.pipe(v.string(), v.regex(/^#[0-9A-Fa-f]{6}$/, "must be a colour like #FF9900"));

/**
 * One style. Every property optional; null means "inherit". The narrow types matter: these values
 * end up in a style attribute, so nothing that is not literally a colour/number/keyword gets in.
 */
export const PmStyleSchema = v.strictObject({
  bg: v.optional(v.nullable(Colour)),
  fg: v.optional(v.nullable(Colour)),
  size: v.optional(v.nullable(v.pipe(v.number(), v.integer(), v.minValue(8), v.maxValue(24)))),
  bold: v.optional(v.nullable(v.boolean())),
  italic: v.optional(v.nullable(v.boolean())),
  underline: v.optional(v.nullable(v.boolean())),
  strike: v.optional(v.nullable(v.boolean())),
  align: v.optional(v.nullable(v.picklist(["left", "center", "right"]))),
  valign: v.optional(v.nullable(v.picklist(["top", "middle", "bottom"]))),
  /** Border weight; `borderSides` says which sides (t/b/l/r) - an outer border on a range gives each cell its edge sides. */
  border: v.optional(v.nullable(v.picklist(["none", "thin", "thick"]))),
  borderSides: v.optional(v.nullable(v.pipe(v.string(), v.regex(/^[tblr]{0,4}$/, "border sides are t, b, l, r")))),
  borderColor: v.optional(v.nullable(Colour)),
  decimals: v.optional(v.nullable(v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(6)))),
  /** Overflowing text: spill over (default), wrap onto more lines, or clip. */
  wrap: v.optional(v.nullable(v.picklist(["overflow", "wrap", "clip"]))),
  /** Hyperlink of the cell (http/https). A leading "!" remembers an automatic link the user removed (2026-12-23). */
  link: v.optional(v.nullable(v.pipe(v.string(), v.maxLength(2000), v.regex(/^!?https?:\/\/\S+$/i, "link is an http(s) address")))),
  /** The cell text the link was put on - the link is shown only while the text is unchanged. */
  linkText: v.optional(v.nullable(v.pipe(v.string(), v.maxLength(500)))),
});

const SheetOwner = { staffId: v.optional(IdSchema) };

export const PmRowPatchSchema = v.object({
  ...SheetOwner,
  jobId: IdSchema,
  /**
   * A state from the built-in list or one the PM added in their own state settings (personal -
   * stored in their `columns` preference). Free text, bounded; how a custom state moves the
   * project is read from that preference by `PmProjectStateSyncOps`.
   */
  pmState: v.optional(v.nullable(v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(50)))),
  fields: v.optional(
    v.record(v.picklist(PM_ROW_FIELDS), v.pipe(v.string(), v.maxLength(2000))),
  ),
  rowStyle: v.optional(PmStyleSchema),
  ordNo: v.optional(v.nullable(v.pipe(v.number(), v.integer(), v.minValue(-1_000_000), v.maxValue(1_000_000)))),
  groupMonthly: v.optional(v.boolean()),
  mergedInto: v.optional(v.nullable(IdSchema)),
  hidden: v.optional(v.boolean()),
});

const ColKey = v.pipe(v.string(), v.regex(/^(c:[A-Za-z0-9_-]{1,40}|[A-Za-z][A-Za-z0-9]{0,40})$/, "not a column key"));

export const PmCellsSchema = v.object({
  ...SheetOwner,
  items: v.pipe(
    v.array(
      v.object({
        jobId: IdSchema,
        colKey: ColKey,
        value: v.optional(v.nullable(v.pipe(v.string(), v.maxLength(2000)))),
        style: v.optional(PmStyleSchema),
        note: v.optional(v.nullable(v.pipe(v.string(), v.maxLength(2000)))),
      }),
    ),
    v.minLength(1),
    v.maxLength(2000),
  ),
});

/** 시트 설정 종류 — 영업 시트는 sales_ 를 붙인 따로의 문서 (db/024, 단축키는 함께). */
export const PM_PREF_KINDS = ["columns", "cf", "filters", "shortcuts", "view", "sales_columns", "sales_cf", "sales_filters", "sales_view"] as const;

/**
 * A preference document. Its inner shape belongs to the screen; the server bounds its size (and the
 * table CHECKs it again) because it is otherwise opaque here.
 */
export const PmPrefSchema = v.object({
  ...SheetOwner,
  data: v.pipe(
    v.unknown(),
    v.check((value) => {
      try {
        return JSON.stringify(value).length <= 60_000;
      } catch {
        return false;
      }
    }, "preference document is too large"),
  ),
});

export const PmHandoverCreateSchema = v.object({
  jobIds: v.pipe(v.array(IdSchema), v.minLength(1), v.maxLength(100)),
  message: v.optional(v.nullable(v.pipe(v.string(), v.maxLength(2000)))),
  /** 인계 경로 (db/015) — 받으면 시트 경로 열로. */
  path: v.optional(v.nullable(v.pipe(v.string(), v.maxLength(1000)))),
});

export const PmHandoverAnswerSchema = v.object({
  action: v.picklist(["accept", "revision", "reject"]),
  reply: v.optional(v.nullable(v.pipe(v.string(), v.maxLength(2000)))),
});

/** Confirm changed cells (db/012). No `keys` = every linked column of those rows. */
export const PmSeenSchema = v.object({
  ...SheetOwner,
  jobIds: v.pipe(v.array(IdSchema), v.minLength(1), v.maxLength(2000)),
  keys: v.optional(v.pipe(v.array(ColKey), v.maxLength(40))),
});

/** Many row positions in one request - inserting a row moves every row below it. */
export const PmRowOrderSchema = v.object({
  ...SheetOwner,
  items: v.pipe(
    v.array(
      v.object({
        jobId: IdSchema,
        ordNo: v.pipe(v.number(), v.integer(), v.minValue(-1_000_000), v.maxValue(1_000_000)),
      }),
    ),
    v.minLength(1),
    v.maxLength(2000),
  ),
});

/**
 * Many row styles in one request (팀장님 2026-12-03) - painting a range of rows used to send one
 * request per row, one after another, and a whole-sheet font change lagged for seconds.
 */
export const PmRowStylesSchema = v.object({
  ...SheetOwner,
  items: v.pipe(
    v.array(v.object({ jobId: IdSchema, rowStyle: PmStyleSchema })),
    v.minLength(1),
    v.maxLength(2000),
  ),
});

export const PmNoticesReadSchema = v.object({
  ids: v.optional(v.nullable(v.pipe(v.array(IdSchema), v.maxLength(200)))),
});

/**
 * '완료 업무' 아카이빙 (db/016) - rows as the sheet showed them. A job row names its job (it leaves the
 * live sheet); a free row has no job. `alsoHide` = rows merged into an archived row.
 */
export const PmArchiveSchema = v.object({
  ...SheetOwner,
  /** 어느 시트의 완료 업무인지 (db/025) — 없으면 PM. */
  sheet: v.optional(v.picklist(["pm", "sales"])),
  items: v.pipe(
    v.array(
      v.object({
        jobId: v.optional(v.nullable(IdSchema)),
        handoverAt: v.optional(v.nullable(v.pipe(v.string(), v.maxLength(40)))),
        cells: v.pipe(
          v.record(ColKey, v.object({ t: v.pipe(v.string(), v.maxLength(4000)), s: v.optional(PmStyleSchema) })),
          v.check((value) => JSON.stringify(value).length <= 60_000, "row is too large"),
        ),
        rowStyle: v.optional(PmStyleSchema),
      }),
    ),
    v.minLength(1),
    v.maxLength(2000),
  ),
  alsoHide: v.optional(v.pipe(v.array(IdSchema), v.maxLength(2000))),
});

/** Undo an archive (2026-11-26): the archived row ids it made, and the jobs it took off the sheet. */
export const PmArchiveUndoSchema = v.object({
  ...SheetOwner,
  ids: v.pipe(v.array(IdSchema), v.maxLength(2000)),
  jobIds: v.optional(v.pipe(v.array(IdSchema), v.maxLength(4000))),
});

export type PmArchiveUndoInput = v.InferOutput<typeof PmArchiveUndoSchema>;
export type PmRowPatch = v.InferOutput<typeof PmRowPatchSchema>;
export type PmArchiveInput = v.InferOutput<typeof PmArchiveSchema>;
export type PmCellsInput = v.InferOutput<typeof PmCellsSchema>;
export type PmPrefInput = v.InferOutput<typeof PmPrefSchema>;
export type PmHandoverCreate = v.InferOutput<typeof PmHandoverCreateSchema>;
export type PmSeenInput = v.InferOutput<typeof PmSeenSchema>;
export type PmRowOrderInput = v.InferOutput<typeof PmRowOrderSchema>;
export type PmRowStylesInput = v.InferOutput<typeof PmRowStylesSchema>;
export type PmHandoverAnswer = v.InferOutput<typeof PmHandoverAnswerSchema>;
export type PmNoticesRead = v.InferOutput<typeof PmNoticesReadSchema>;
