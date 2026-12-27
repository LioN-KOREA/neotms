// SPDX-License-Identifier: MIT
//
// What the API accepts. One file, because these shapes are the contract the frontend is written
// against and a contract is easier to read in one place than in five.
//
// Three conventions run through all of it, and each exists because of something the legacy system
// got wrong:
//
// ## Money is a string, never a number
//
// `numeric(18,2)` exceeds the 53 bits of integer precision a JS number has, and JSON has no decimal
// type. A price that arrives as the JSON number `1234567890123456.78` is already wrong before any
// code touches it. So amounts travel as decimal strings, are validated as decimal strings, and are
// sent to PostgreSQL as strings on a placeholder cast to `numeric` (see `param` and `CASTS` in
// PostgresUtils), so the server parses the decimal and no float is ever involved. Nothing in this
// codebase performs arithmetic on a currency amount in JavaScript - the totals are computed in SQL,
// where `numeric` arithmetic is exact. The legacy system stored amounts in `nvarchar` and converted
// per row, which is how a yearly report came to take minutes; converting them to floats on the way
// in would be a different, quieter version of the same mistake.
//
// ## Ids are strings
//
// `bigint` primary keys, returned as strings by node-postgres - its default `int8` parser hands
// back a string precisely because the type does not fit a JS number, and `registerTypeParsers` in
// PostgresUtils pins that so a dependency update cannot change it. Kept as strings end to end so
// nothing rounds, and so an id is never accidentally arithmetic.
//
// ## Dates and times are separate, and they are strings
//
// The schema keeps `prj_sday date` and `prj_sday_time time` as two columns because the UI edits
// them separately and the time is usually absent - a single timestamp cannot represent "due on the
// 5th, time not yet agreed". The API mirrors that rather than papering over it, which also means no
// timezone ever has to be guessed: a date has no timezone, and a timestamp with an assumed one is
// the classic way a KST deadline becomes the previous day.

import { PROJECT_CORP_PREFIXES } from "./NeotmsCodes.js";
import * as v from "valibot";
import { HANDOVER_FORMATS, HANDOVER_LAYOUTS } from "./handover/NeotmsHandoverMail.js";
import {
  NEOTMS_PERMISSIONS,
  NEOTMS_USER_ATTRIBUTES,
} from "../../../common/layers/nodejs/auth/NeotmsAuthorities.js";

/* -------------------------------------------------------------------------- */
/* Primitives                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * A decimal amount, as a string.
 *
 * A JSON number is accepted and converted, because a frontend form field that holds `0` is easy to
 * produce by accident - but it is converted through `String`, not through any decimal maths, so an
 * integer amount survives exactly. The regex is what stops `"1e9"`, `"0x10"`, `"١٢٣"` and `""`
 * reaching PostgreSQL, each of which fails somewhere less obvious than here.
 */
export const MoneySchema = v.pipe(
  v.union([v.string(), v.number()]),
  v.transform(String),
  v.regex(/^-?\d{1,16}(\.\d{1,2})?$/, "must be a decimal amount with at most two decimal places"),
);

/** A volume: word counts, pages, hours. Fractional, hence the two decimal places. */
export const VolumeSchema = v.pipe(
  v.union([v.string(), v.number()]),
  v.transform(String),
  v.regex(/^-?\d{1,12}(\.\d{1,2})?$/, "must be a number with at most two decimal places"),
);

/**
 * A captured FX rate. Six decimal places, matching `numeric(18,6)`.
 *
 * Supplied by the client rather than looked up, because it is the rate used AT TRANSACTION TIME and
 * a report re-run in three years has to reproduce the original figure. See the comment on
 * `job.coin_rate`.
 */
export const RateSchema = v.pipe(
  v.union([v.string(), v.number()]),
  v.transform(String),
  v.regex(/^\d{1,12}(\.\d{1,6})?$/, "must be a positive number with at most six decimal places"),
);

/** `YYYY-MM-DD`. Checked for shape here and for validity by PostgreSQL, which knows about February. */
export const DateSchema = v.pipe(
  v.string(),
  v.trim(),
  v.regex(/^\d{4}-\d{2}-\d{2}$/, "must be a date in YYYY-MM-DD form"),
);

/** `HH:MM` or `HH:MM:SS`. The legacy data holds the two-part form (e.g. '18:00'). */
export const TimeSchema = v.pipe(
  v.string(),
  v.trim(),
  v.regex(/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/, "must be a time in HH:MM form"),
);

/** A `bigint` primary key, as a string of digits. */
export const IdSchema = v.pipe(v.string(), v.trim(), v.regex(/^\d{1,19}$/, "must be a record id"));

/** A `sys_code.code` or `currency.coin_code` value. Validated by the FK, not by a list here. */
export const CodeSchema = v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(100));

/** Free text with a sane ceiling. The columns are `text`; the limit is about forms, not storage. */
const text = (max = 500) => v.pipe(v.string(), v.trim(), v.maxLength(max));

/**
 * A field that may be set to a value or explicitly cleared.
 *
 * `nullable` is what carries "clear this", and `optional` is what carries "do not touch this". Both
 * are needed and they are not the same: without the first a due date could never be removed once
 * set, and without the second a PATCH of one field would blank every other.
 */
/** 프로젝트 정산 결제 방식 (db/024 CHECK 와 같다). */
export const PROJECT_PAY_METHODS = ["세금계산서", "카드결제", "나라빌"] as const;

const settable = <S extends v.GenericSchema>(schema: S) => v.optional(v.nullable(schema));

/** 직위 — 낮은 것부터 (팀장님 2026-12-08). 순서가 곧 서열이다 (staffRank). */
export const STAFF_POSITIONS = ["매니저", "파트장", "팀장", "이사", "대표"] as const;
/** 직위 서열 — 목록 밖의 옛 값('PM' 등)·빈 값은 -1. */
export const staffRank = (position: string | null | undefined): number =>
  STAFF_POSITIONS.indexOf((position ?? "").trim() as (typeof STAFF_POSITIONS)[number]);

/* -------------------------------------------------------------------------- */
/* Customer                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * Creating a customer.
 *
 * `cusName` is the only required field. That is deliberate and it matches how the work actually
 * arrives: a salesperson gets a company name and a phone number, and the billing address, currency
 * and rate band are filled in later. Requiring them up front produces placeholder rows ("TBD",
 * "000-0000-0000"), which are worse than nulls because they look like data.
 *
 * `cusCode` is absent on purpose - it is minted from a sequence (see NeotmsCodes), never supplied.
 *
  * `cusUpro` was here and was removed. "UPRO" is the CAT tool - which tool the counterparty works
  * in - and most clients of this company do not send translation work, so the field was a
  * required-looking box with no answer. The column survives for the ETL and is still read (see
  * CustomerRow.cusUpro); nothing can write it. `v.object` strips unknown keys rather than rejecting
  * them, so a browser still running yesterday's bundle and still posting `cusUpro` has it quietly
  * dropped instead of being handed a validation error for a field its user never saw.
 */
/** One contact person on the customer form. Name and email are required, as on the screen. */
export const CustomerContactSchema = v.object({
  id: v.optional(v.nullable(IdSchema)),
  name: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(200)),
  dept: settable(text(200)),
  position: settable(text(200)),
  phone: settable(text(100)),
  mobile: settable(text(100)),
  email: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(300)),
  note: settable(text(2000)),
});
export type CustomerContactInput = v.InferOutput<typeof CustomerContactSchema>;

export const CustomerCreateSchema = v.object({
  cusName: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(300)),
  cusEmail: settable(text(300)),
  cusPhone: settable(text(100)),
  cusZip: settable(text(20)),
  cusAddr: settable(text(1000)),
  /** Free text, not an ISO code: the legacy values are inconsistent Korean/English country names. */
  cusNation: settable(text(100)),
  cusCoin: settable(CodeSchema),
  /** Minimum charge per job, in `cusCoin`. */
  cusMincost: settable(MoneySchema),
  /** Subject field. A `sys_code` code in the 'FIELD' domain - the screen picks it from a dropdown. */
  cusField: settable(CodeSchema),
  active: v.optional(v.boolean()),
  /**
   * The customer's contact people, as the whole list the form shows (2026-12-02, db/021).
   * Omitted means unchanged. Present means "this is the list now": rows with an `id` are edited,
   * rows without one are added, and live contacts missing from the list are retired
   * (`active = false`, never deleted - project.customer_contact_id may point at them).
   */
  contacts: v.optional(v.pipe(v.array(CustomerContactSchema), v.maxLength(200))),
});

/**
 * One line of a translator's rate card (legacy TRANTB_LANG).
 *
 * Every field but the cost is a `sys_code` key, and all of them are optional because the legacy
 * screen lets a line be saved half-filled - refusing those here would make rows that exist in the
 * live system unsavable the moment anybody opens and re-saves the translator.
 *
 * The cost is a STRING. `numeric(18,2)` is money; routing it through a JSON double is how money
 * loses its last digit.
 */
export const TranslatorRateSchema = v.object({
  /** Absent = a new line. Present = the line to edit. */
  id: v.optional(IdSchema),
  workCode: v.optional(v.nullable(CodeSchema)),
  slang: v.optional(v.nullable(CodeSchema)),
  elang: v.optional(v.nullable(CodeSchema)),
  unit: v.optional(v.nullable(CodeSchema)),
  coinCode: v.optional(v.nullable(CodeSchema)),
  cost: v.optional(v.nullable(MoneySchema)),
});

export type TranslatorRateInput = v.InferOutput<typeof TranslatorRateSchema>;

/** Editing a customer. Every field optional; omitted means unchanged. */
export const CustomerUpdateSchema = v.partial(CustomerCreateSchema);

/* -------------------------------------------------------------------------- */
/* Translator                                                                 */
/* -------------------------------------------------------------------------- */

export const TranslatorCreateSchema = v.object({
  tranName: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(300)),
  tranPhone: settable(text(100)),
  tranEmail: settable(text(300)),
  /**
   * The translator's 주민등록번호 (resident registration number). Named for its legacy use as a
   * duplicate-check alias; see db/048 and the column's own comment. PIPA 고유식별정보.
   */
  tranDup: settable(text(500)),
  /** The translator's messenger id - KakaoTalk / Skype / WeChat. Legacy 메신저, db/053. */
  tranMsg: settable(text(2000)),
  tranWorkCon: settable(CodeSchema),
  tranCatUse: v.optional(v.boolean()),
  /**
   * Rounding rule: 절삭계산 (truncate) or 반올림계산 (round). Legacy 계산방법, db/053. Still
   * unconstrained text so an unrecognised legacy value loads rather than being refused.
   */
  tranCalc: settable(text(50)),
  tranUpro: settable(CodeSchema),
  tranField: settable(CodeSchema),
  /** The domain this translator will NOT take. */
  tranUnfield: settable(CodeSchema),
  tranCoin: settable(CodeSchema),
  /**
   * 지급 방법 -- HOW the money is sent: 계좌이체 / Paypal / anything typed in (팀장님 2026-12-17).
   *
   * Free text rather than `CodeSchema` on purpose: the column has no FK (db/001 says a wrong one
   * would block the ETL), and the console's third choice is 직접입력.
   */
  tranGive: settable(text(100)),
  /**
   * 지급기준 -- WHEN this translator is settled: 2주(국내) / 1달(해외거주), sys_code domain GIVE
   * (db/005, 팀장님 2026-12-21).
   *
   * `CodeSchema`, unlike `tranGive` above, because this column DOES have an FK. A value that is not
   * a seeded code is refused here with a field name rather than at the database with a 23503 whose
   * message names a constraint instead of an input.
   */
  tranGiveBasis: settable(CodeSchema),
  /**
   * Withholding tax, as a percentage RATE: 0 / 3.3 / 8.8 / 10 / -10 in legacy, 3.3 on nearly every
   * row (legacy 사업소득세, confirmed against the form 2026-12-18, db/053).
   *
   * Still a STRING, not a number. `-10` and `3.3` each break a numeric column in their own way,
   * and at `nvarchar(20)` the legacy column could hold anything - typing it numeric would refuse
   * rows rather than surface them.
   */
  tranIctax: settable(text(50)),
  tranBank: settable(text(200)),
  /** Text, not a number - leading zeros and hyphens are significant in an account number. */
  tranAcc: settable(text(100)),
  tranPaypal: settable(text(300)),
  /** When the translator was onboarded. A business fact, distinct from the row's `created_at`. */
  tranRegDay: settable(DateSchema),
  active: v.optional(v.boolean()),
  /**
   * Files uploaded from the form but not yet bound to this translator (legacy 파일첨부,
   * TRAN_FILE_1..5).
   *
   * Tokens, not keys and not bytes. The browser has already PUT each file straight to S3; the save
   * resolves each token and writes the `translator_file` row that makes it permanent. Capped so a
   * malformed client cannot ask the save to do unbounded work - `MAX_TRANSLATOR_FILES` is the same
   * number, and the manager checks it again against what the tokens actually resolve to.
   */
  /**
   * 단가표 (legacy TRANTB_LANG / `translator_rate`): language pairs and what each is paid.
   *
   * The WHOLE card, not a delta. A line with an `id` is an existing one, a line without is new, and
   * an existing line the list does not mention is **retired** (active = false, never deleted - a
   * past PO's price has to stay explainable).
   *
   * Absent means "leave the card alone". That is what makes it safe to PATCH a phone number: an
   * empty array is "retire everything", and the two must not be confused.
   */
  rates: v.optional(v.array(TranslatorRateSchema)),
  /**
   * CAT 가중치 일곱 구간 (legacy TRAN_CAT_0..6, db/054), in `CAT_BANDS` order.
   *
   * Exactly seven or absent - a shorter array would be written into bands by position and silently
   * shift every weight after the gap. Absent means "leave whatever is stored alone"; an array of
   * seven zeroes is a real instruction and is stored as given.
   */
  catWeights: v.optional(
    v.pipe(
      v.array(v.pipe(v.number(), v.minValue(0), v.maxValue(100))),
      v.length(7),
    ),
  ),
  attachmentTokens: v.optional(
    v.pipe(v.array(v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(200))), v.maxLength(10)),
    [],
  ),
});

export const TranslatorUpdateSchema = v.partial(TranslatorCreateSchema);

/* -------------------------------------------------------------------------- */
/* Project                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Creating a project.
 *
 * `customerId` is required even though the column is nullable. A project with no customer cannot be
 * invoiced and cannot appear in any report dimension, so it is a row that exists only to be fixed
 * later - and the legacy table is full of them.
 *
 * The denormalised name columns (`prj_mgr_name`, `cus_code_name`, ...) are NOT accepted from the
 * client. They are copies of rows this database already holds, and taking them from a request would
 * let a caller write a customer name that disagrees with the customer id - which is exactly the
 * sort of disagreement the list screen then displays as fact. They are filled in from the
 * referenced rows by the dbops layer.
 */
export const ProjectCreateSchema = v.object({
  prjName: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(500)),
  customerId: IdSchema,
  /** Which group entity invoices this project, and therefore whose letterhead is used. */
  corpId: settable(IdSchema),
  /**
   * 법인 앞 글자 (팀장님 2026-12-08, db/032) — 등록창은 이것으로 법인을 고른다. 서버가 corp.id 로 바꿔
   * `corpId` 에 넣는다. 등록 때는 필수(매니저가 확인), 수정 때 바꿔도 프로젝트 코드는 그대로.
   */
  corpPrefix: v.optional(v.picklist(PROJECT_CORP_PREFIXES)),
  coinCode: settable(CodeSchema),
  /** The SALES manager, who owns the customer relationship. */
  prjMgrId: settable(IdSchema),
  /** The PROJECT manager, who delivers the work. A different person, and a different report axis. */
  prjPmId: settable(IdSchema),
  /** 추가 총괄PM (db/031, IMC 창) — 대표 PM 과 동등. 빈 배열 = 없음. */
  prjPmExtra: v.optional(v.pipe(v.array(IdSchema), v.maxLength(20))),
  customerContactId: settable(IdSchema),
  /**
   * The customer-side contact as typed on the project form (팀장님 2026-11-25: a free-text name).
   * Legacy rows got this from `customer_contact`; new projects usually have no contact record.
   */
  cusMgrName: settable(text(100)),
  prjField: settable(CodeSchema),
  prjField2: settable(CodeSchema),
  prjState: settable(text(50)),
  prjInvoiceState: settable(text(50)),
  prjMoneyState: settable(text(50)),
  /** 정산 결제 방식·정산일 (팀장님 2026-12-03, db/024) — 영업 업무 워크시트의 정산 칸. */
  prjPayMethod: settable(v.picklist(PROJECT_PAY_METHODS)),
  prjPayDay: settable(DateSchema),
  prjSday: settable(DateSchema),
  prjSdayTime: settable(TimeSchema),
  prjEday: settable(DateSchema),
  prjEdayTime: settable(TimeSchema),
  prjContent: settable(text(5000)),
  /** NAS 경로 (팀장님 2026-11-25, db/015). */
  prjPath: settable(text(1000)),
});

export const ProjectUpdateSchema = v.partial(ProjectCreateSchema);

/* -------------------------------------------------------------------------- */
/* Job  (revenue)                                                             */
/* -------------------------------------------------------------------------- */

/**
 * Creating a job. REVENUE IS BOOKED HERE.
 *
 * `jobPriceSum` (original currency) and `jobPriceKsum` (KRW) are accepted from the client rather
 * than computed from volume x price. That looks wrong and is not: the legacy screens let a PM
 * override a total after a negotiated adjustment, every historical row was produced that way, and
 * silently recomputing the total would change already-invoiced figures the moment anyone edited an
 * unrelated field on an old job. The computed value belongs in the UI, as a default the user can
 * see and accept.
 *
 * `coinRate` is likewise supplied, not looked up: it is the rate used at transaction time, and a
 * report re-run years later must reproduce the original number. Today's rate would not.
 */
/** 세부작업 한 줄 (db/031). face = 액면 예산(입력한 그대로, faceVatIncl 이면 부가세 포함가), real = 실 예산(입력한 그대로, realVatIncl 이면 부가세 포함가). */
export const JobSubtaskSchema = v.object({
  major: v.pipe(v.string(), v.trim(), v.maxLength(100)),
  minor: v.pipe(v.string(), v.trim(), v.maxLength(100)),
  face: v.nullable(MoneySchema),
  faceVatIncl: v.boolean(),
  real: v.nullable(MoneySchema),
  /** 실 예산을 부가세 포함가로 넣었는가 (팀장님 2026-12-08). 없으면 공급가 — 이전에 저장한 줄과 같다. */
  realVatIncl: v.optional(v.boolean()),
  /*
   * MICE 세부작업 (팀장님 2026-12-10) — 같은 job_subtasks jsonb 에 들어간다(DB 구조 변경 없음).
   * 내용 · 산출내용(단가 × 수량 [× 수량2], 단위는 글자) · 금액(부가세 포함 여부) · 비고. IMC 줄에는 없다.
   */
  content: v.optional(v.pipe(v.string(), v.trim(), v.maxLength(500))),
  unitPrice: v.optional(v.nullable(MoneySchema)),
  qty1: v.optional(v.nullable(MoneySchema)),
  unit1: v.optional(v.pipe(v.string(), v.trim(), v.maxLength(50))),
  qty2: v.optional(v.nullable(MoneySchema)),
  unit2: v.optional(v.pipe(v.string(), v.trim(), v.maxLength(50))),
  amount: v.optional(v.nullable(MoneySchema)),
  amountVatIncl: v.optional(v.boolean()),
  note: v.optional(v.pipe(v.string(), v.trim(), v.maxLength(500))),
  /** MICE 특별 줄 (2026-12-10): 'adjust' 매출액 맞춤 줄 · 'calc' 아래 계산 칸 설정(일반관리비·이윤 %·뺐는지·절사 단위). */
  kind: v.optional(v.picklist(["adjust", "calc"])),
  mgmtRate: v.optional(v.pipe(v.string(), v.trim(), v.maxLength(10))),
  profitRate: v.optional(v.pipe(v.string(), v.trim(), v.maxLength(10))),
  mgmtOn: v.optional(v.boolean()),
  profitOn: v.optional(v.boolean()),
  cut: v.optional(v.picklist([0, 1000, 10000, 100000])),
});
export type JobSubtask = v.InferOutput<typeof JobSubtaskSchema>;

/** 과업 일자 한 줄 (db/041, MICE 작업 창 2026-12-10). 하루 일정이면 end = start 로 저장된다. */
export const JobPeriodSchema = v.pipe(
  v.object({
    start: DateSchema,
    end: v.nullable(DateSchema),
    oneDay: v.boolean(),
  }),
  v.transform((p) => ({ ...p, end: p.oneDay ? p.start : p.end })),
  v.check((p) => p.end === null || p.end >= p.start, "과업 일자의 완료일이 시작일보다 앞섭니다."),
);
export type JobPeriod = v.InferOutput<typeof JobPeriodSchema>;

export const JobCreateSchema = v.object({
  projectId: IdSchema,
  jobName: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(500)),
  workCode: settable(CodeSchema),
  jobPmId: settable(IdSchema),
  /** 추가 담당PM (db/031, IMC 창) — 대표 PM 과 동등. */
  jobPmExtra: v.optional(v.pipe(v.array(IdSchema), v.maxLength(20))),
  /** IMC 세부작업 (db/031) — 이 작업 한 건의 예산 나눔. 매출에는 더하지 않는다. */
  jobSubtasks: v.optional(v.pipe(v.array(JobSubtaskSchema), v.maxLength(200))),
  jobPeriods: v.optional(v.pipe(v.array(JobPeriodSchema), v.maxLength(100))),
  /**
   * Job type - a `JOBTYPE` code: LINGUISTICS, MICE or IMC. Decides which of the two fields below
   * applies, and therefore which detail table the job's payload lands in (db/011_job_types.sql).
   *
   * Optional, and absent means LINGUISTICS. Not because the type is unimportant but because the ETL
   * and every pre-existing client omit it, and the column's DEFAULT is the same value - a required
   * field here would reject exactly the requests that are correct by default.
   */
  jobType: settable(CodeSchema),
  jobSlang: settable(CodeSchema),
  /** Target language ("ELANG" = end language). */
  jobElang: settable(CodeSchema),
  /**
   * Job category - a `JOBCAT` code, for a MICE or IMC job. Any of the four is valid on either type;
   * the business has no type-to-category mapping.
   *
   * Deliberately NOT part of a discriminated union with `jobSlang` / `jobElang`. A `v.variant` on
   * `jobType` would make the type mandatory on every PATCH body and would reject a job that has
   * neither a language nor a category - and jobs in exactly that state exist by the thousand. The
   * enforcement that a MICE job cannot carry a language pair is in the database, where it holds for
   * the ETL too; see the constraint section of db/011_job_types.sql.
   */
  jobCategory: settable(CodeSchema),
  jobVolume: settable(VolumeSchema),
  /** The counted volume before the basis divides it (db/011). `jobVolume` stays the billable one. */
  jobRawVolume: settable(VolumeSchema),
  /** Units per billable unit - 250 words, 800 characters, 1 (db/011). */
  jobBasis: settable(VolumeSchema),
  /** unit | fixed | free - how the total was derived (db/011). */
  jobPriceMode: settable(v.picklist(["unit", "fixed", "free"])),
  unitCode: settable(CodeSchema),
  /** How the price was arrived at (rate card vs manual override). Value set unconfirmed. */
  jobPriceSel: settable(text(50)),
  jobPrice: settable(MoneySchema),
  /** Ambiguous in the legacy data - amount or percentage. Treated as an amount; see the DDL. */
  jobPriceDis: settable(MoneySchema),
  coinCode: settable(CodeSchema),
  coinRate: settable(RateSchema),
  /** Total in the original currency. */
  jobPriceSum: settable(MoneySchema),
  /** Total in KRW. This is the column the reports sum as revenue. */
  jobPriceKsum: settable(MoneySchema),
  /** VAT in KRW (db/017). Null = zero-rated (foreign currency or exchanged). */
  jobPriceVat: settable(MoneySchema),
  /** Unit price / discount (or typed total) entered VAT-inclusive (db/023). */
  jobPriceVatIncl: v.optional(v.boolean()),
  jobSday: settable(DateSchema),
  jobSdayTime: settable(TimeSchema),
  /**
   * Delivery date, and the business date the reports recognise this job's revenue on. Leaving it
   * blank keeps the job out of every report, for any range: a report is a date range, and an
   * undated job belongs in none of them.
   */
  jobEday: settable(DateSchema),
  jobEdayTime: settable(TimeSchema),
  jobMemo: settable(text(5000)),
  jobState: settable(text(50)),
  /** 선결제 소진 (db/018). null = 해당 없음. */
  prepayId: settable(IdSchema),
  /**
   * 작업 그룹 (db/014). 새 작업에서 빼면 새 코드를 만든다. 주면 **같은 프로젝트에 이미 있는** 그룹이어야
   * 한다 — 직접 지어 넣을 수는 없다 (팀장님 2026-11-25).
   */
  jobGroup: v.optional(v.pipe(v.string(), v.regex(/^[A-Z]\d{4,6}([a-z0-9]{2})?$/))),
});

/** 프로젝트 상세의 [작업 그룹] — 합치기(가장 낮은 번호로) 또는 새 코드 하나로 묶기. */
export const JobGroupActionSchema = v.object({
  mode: v.picklist(["merge", "new"]),
  jobIds: v.pipe(v.array(IdSchema), v.minLength(1), v.maxLength(500)),
});
export type JobGroupActionInput = v.InferOutput<typeof JobGroupActionSchema>;

/**
 * Editing a job.
 *
 * `projectId` is removed rather than made optional. A job CAN be moved between projects - the
 * legacy system journalled it in LOG_JOB - but moving one relocates booked revenue between
 * customers and report dimensions, so it is its own operation with its own audit record, not a
 * field on a general edit form.
 */
export const JobUpdateSchema = v.partial(v.omit(JobCreateSchema, ["projectId"]));

/* -------------------------------------------------------------------------- */
/* Purchase order  (cost)                                                     */
/* -------------------------------------------------------------------------- */

/**
 * Creating a purchase order. COST IS BOOKED HERE.
 *
 * `jobId` is required and `projectId` is not accepted: the PO's project is derived from the job, so
 * accepting both would allow a PO whose project disagrees with its job's - a disagreement that
 * shows up as revenue and cost landing on different report lines, i.e. as a wrong margin on two
 * reports at once.
 */
export const PurchaseOrderCreateSchema = v.object({
  jobId: IdSchema,
  /**
   * The PO's own name. NO LONGER COLLECTED, and optional for that reason.
   *
   * This was required and non-empty. The screens stopped asking for it - the feedback was that
   * nobody needed it - and the field is kept rather than removed because it may find a use. So the
   * validation had to be relaxed in step with the form: left as `minLength(1)`, every create would
   * be refused with a 400 naming a field that no screen has an input for, which is unanswerable
   * from the user's side.
   *
   * `settable`, so a future screen can set it or clear it with no migration and no schema change.
   * What it must not become is `''`: the write path reads null as "clear this", and an empty string
   * stores a value that every `IS NULL` test then misses, leaving the column half blank and half
   * empty-string.
   */
  poName: settable(text(500)),
  poWorkCode: settable(CodeSchema),
  /** Was a CAT-tool analysis used to price this PO rather than a flat volume. */
  poCatUse: v.optional(v.boolean()),
  poCatWord: settable(VolumeSchema),
  poCatMid: settable(VolumeSchema),
  poCatStotal: settable(VolumeSchema),
  /** CAT 분량 표 (db/013) — 일곱 구간 단어 수(빈 칸 null)와 적용 가중치(%). */
  poCatDetail: v.optional(
    v.nullable(
      v.object({
        words: v.pipe(v.array(v.nullable(v.pipe(v.number(), v.minValue(0), v.maxValue(100_000_000)))), v.length(7)),
        weights: v.pipe(v.array(v.pipe(v.number(), v.minValue(0), v.maxValue(100))), v.length(7)),
      }),
    ),
  ),
  poPmId: settable(IdSchema),
  /** The vendor being paid. */
  translatorId: settable(IdSchema),
  /**
   * Job type - a `JOBTYPE` code, exactly as on a job, and **independent of the job's own type**.
   *
   * Independent because the real cases demand it: a MICE conference buys interpretation (a
   * LINGUISTICS PO on a MICE job), and a translation project buys event staffing. Tying the PO's
   * type to its job's would make both unrecordable.
   *
   * Absent on create means "the job's type" - the manager reads it from the job rather than
   * defaulting to LINGUISTICS, because a PO raised against a MICE job is a MICE PO far more often
   * than not. Absent on update means "leave it alone".
   */
  poType: settable(CodeSchema),
  poSlang: settable(CodeSchema),
  poElang: settable(CodeSchema),
  /**
   * Job category - a `JOBCAT` code, for a MICE or IMC purchase order. Any of the four is valid on
   * either type.
   *
   * Not a discriminated union with `poSlang` / `poElang`, for the reasons recorded on
   * `JobCreateSchema.jobCategory`. The database holds the line; see db/011_job_types.sql.
   */
  poCategory: settable(CodeSchema),
  poVolume: settable(VolumeSchema),
  poUnitCode: settable(CodeSchema),
  poPriceSel: settable(text(50)),
  poPrice: settable(MoneySchema),
  poCoinCode: settable(CodeSchema),
  poCoinRate: settable(RateSchema),
  poPriceSum: settable(MoneySchema),
  /** KRW total. This is the column the reports sum as cost. */
  poPriceKsum: settable(MoneySchema),
  /**
   * Withholding/VAT rate - `3.3` for the Korean 3.3% withholding.
   *
   * Read as a rate on inference, not on evidence: all three legacy tax columns were
   * `nvarchar(200)`, so any of them could hold an amount. The DDL comment on
   * `purchase_order.po_tax` is the authority and carries the query that settles it.
   *
   * `RateSchema` is the right schema under EITHER reading, which is why this field does not need to
   * change when the question is settled. It accepts up to twelve integer digits, so an amount in
   * KRW passes; the column is `numeric(18,3)`, so an amount stores without overflowing. The only
   * casualty of the wrong guess is precision beyond three decimals, which no tax rate or currency
   * amount has.
   */
  poTax: settable(RateSchema),
  poTaxPrice: settable(MoneySchema),
  /** Total including tax - what is actually remitted to the translator. */
  poTaxSum: settable(MoneySchema),
  poSday: settable(DateSchema),
  poSdayTime: settable(TimeSchema),
  /** The deadline the translator must deliver by. */
  poEday: settable(DateSchema),
  poEdayTime: settable(TimeSchema),
  /** Which language the PO DOCUMENT is rendered in - not a translation language. */
  poLang: settable(text(20)),
  poContent: settable(text(5000)),
  /** IMC PO 소분류 (db/031). */
  poSubtask: settable(text(100)),
  /** MICE PO 대분류·협력업체·결제방식·지출자명 (db/042). */
  poMajor: settable(text(100)),
  poVendor: settable(text(200)),
  poPayMethod: settable(text(50)),
  poSpender: settable(text(100)),
  poInvoiceState: settable(text(50)),
  poMoneyState: settable(text(50)),
  poMoneyDay: settable(DateSchema),
  poMoneyPrice: settable(MoneySchema),
  poMoneyGubun: settable(text(50)),
});

/** Editing a PO. `jobId` is fixed for the same reason a job's project is - see JobUpdateSchema. */
export const PurchaseOrderUpdateSchema = v.partial(v.omit(PurchaseOrderCreateSchema, ["jobId"]));

/* -------------------------------------------------------------------------- */
/* Payment - approval, settlement, and the translator invoice                 */
/* -------------------------------------------------------------------------- */

/**
 * Approving - or un-approving - a purchase order. One boolean, and that is the entire body.
 *
 * ## Why a route of its own rather than a field on `PurchaseOrderUpdateSchema`
 *
 * Because the authority is different and a schema cannot express that; only the route table can. A
 * PM edits POs all day under `PURCHASE_ORDER:update`. Signing off the amount belongs to whoever
 * holds `PAYMENT:update` (see NeotmsMenus.PAYMENT). Put `poApproved` on the general edit body and
 * every PM who may correct a word count may also approve their own PO, which is not an approval
 * gate - it is a formality with extra steps.
 *
 * So `po_approved` has no `PO_FIELDS` spec and cannot be written by any PO edit. This body, through
 * this route, is the only way the column moves.
 *
 * ## Why it is `{ approved: boolean }` and not a bare POST
 *
 * Un-approving has to be expressible. A PO approved by mistake - wrong translator, wrong amount -
 * must be revocable before it is sent, and the alternative is a second route whose only difference
 * is a literal. `po_approved_at` and `po_approved_by` are stamped server-side from `now()` and the
 * caller's identity and are deliberately NOT in this body: a client-supplied "who approved this,
 * and when" is not an audit trail.
 */
export const PoApprovalSchema = v.object({ approved: v.boolean() });

/**
 * A PM answering for a project they have been assigned.
 *
 * ## `accepted: boolean` rather than the three-valued column
 *
 * `project.acceptance_status` holds 0, 1 or -1, and this body can express only the last two. 0 means
 * "has not answered", which is not something anybody can SAY - it is the state a project is put in
 * by being assigned, and the state a reassignment returns it to. A body that could send 0 would be
 * an un-accept, and that is deliberately not a feature: a PM who accepted and then cannot deliver
 * is handled by reassigning the project, which is somebody else's act and leaves its own record.
 *
 * So the server translates - see `PROJECT_ACCEPTANCE_ACCEPTED` / `_REJECTED` - and the wire format
 * stays a boolean, the same shape `PoApprovalSchema` uses for the same reason: a client that has to
 * know which integer means which answer is a client that can get it backwards.
 *
 * ## Why there is no `staffId` and no timestamp
 *
 * Both are the server's. Who answered comes from the verified caller and when from `now()`; a
 * client-supplied "accepted by X at T" is not a record of anything. The authority is not in this
 * body either and cannot be: only the project's own PM may answer, which is a fact about one row
 * rather than a permission, and `ProjectAcceptanceOps` carries that test in its WHERE clause.
 *
 * `note` is optional on both answers. It is the reason a rejection is actionable - without it the
 * sales manager learns only that the project came back - but it is not REQUIRED on one, because a
 * reason given under protest ("-") is worse than a blank.
 */
/** 영업 시트 배정 방식 (db/008, 팀장님 2026-12-21) — all: 전체 작업 이전, future: 이후 등록 작업 한정 이전. */
export const SalesSheetAssignSchema = v.object({
  mode: v.picklist(["all", "future"]),
});

export const ProjectAcceptanceSchema = v.object({
  accepted: v.boolean(),
  note: settable(text(500)),
});

/**
 * Recording what happened to the money on a purchase order.
 *
 * Picked from `PurchaseOrderCreateSchema` rather than restated, so the two cannot drift: these are
 * the same five columns, reached through a different gate. The narrowing is the point - this body
 * can mark a PO fully settled, and it cannot touch an amount, a volume, a rate,
 * a deadline or a translator. Someone who may confirm a payment is not thereby someone who may
 * change what was owed.
 *
 */
export const PoSettlementSchema = v.partial(
  v.pick(PurchaseOrderCreateSchema, [
    "poInvoiceState",
    "poMoneyState",
    "poMoneyDay",
    "poMoneyPrice",
    "poMoneyGubun",
  ]),
);

/**
 * Issuing a translator invoice.
 *
 * ## One invoice, several POs
 *
 * `poIds` is the whole reason this is a table and not a handful of columns on `purchase_order`. The
 * printed form is headed LIST OF INVOICE and bills up to ten POs under one code with one Sub Total
 * / Tax / Total, so the invoice needs an identity that no single PO row can hold. The ids are what
 * `purchase_order.invoice_translator_id` is set to, and that column is what the document is
 * rendered from - see db/015_payment.sql section 2.
 *
 * It is REQUIRED and must be non-empty. An invoice billing nothing is a document with a total of
 * zero sent to a translator who is owed money, which is the silent-arithmetic failure this whole
 * design is arranged to prevent. The manager additionally refuses POs that belong to another
 * translator, are not yet delivered, or are already on a different invoice - none of which a schema
 * can check, because all three are questions about rows.
 *
 * `invTranCode` is absent: minted from `seq_invoice_tran_code` (NeotmsCodes.INVOICE_TRAN_CODE),
 * never supplied, for the reason every other document code is.
 *
 * ## What is NOT here, and why
 *
 * No document-language field. The PO stores `po_lang` because the PO is addressed and sent; an
 * invoice is reprinted on demand, and which of the two letterheads is wanted is a question for the
 * moment of printing rather than a fact about the record. The print screen carries the toggle.
 *
 * No payment status either, beyond what the translator's own paperwork says: `inv_sum` / `inv_tax`
 * are WHAT WAS PRINTED on the document that was sent, and `purchase_order.po_money_state` remains
 * the single source of truth for what has actually been paid. The `invMo*` fields below record the
 * remittance against the invoice as a whole, which is the translator's view of it; they are not
 * what any report sums.
 */
export const InvoiceTranslatorCreateSchema = v.object({
  /** The one translator this invoice bills. Required - an invoice with no payee cannot be sent. */
  translatorId: IdSchema,
  /**
   * The POs on the invoice. At least one.
   *
   * Capped at 200, well above the ten slots the printed form has: a form that overflows onto a
   * second page is a formatting question, whereas an unbounded array is an unbounded `IN` list and
   * a request that can be made expensive by anyone who can make it at all.
   */
  poIds: v.pipe(v.array(IdSchema), v.minLength(1, "an invoice must cover at least one PO"), v.maxLength(200)),
  /** Invoice issue date. Absent means today, stamped server-side. */
  invDay: settable(DateSchema),
  /** The issuing PM, whose name, phone and email print in the signature block. */
  invPmId: settable(IdSchema),
  coinCode: settable(CodeSchema),
  /** Sub Total as PRINTED. Not recomputed on read - see the schema docstring. */
  invSum: settable(MoneySchema),
  /** Tax as PRINTED. An amount, not a rate - see the DDL comment on `invoice_translator.inv_tax`. */
  invTax: settable(MoneySchema),
  /** Planned payment date - the PAYMENT DATE line on the form. */
  invMoPday: settable(DateSchema),
  invMoState: settable(text(50)),
  invMoGubun: settable(text(50)),
  /** The date the translator was actually paid. */
  invMoDay: settable(DateSchema),
  invMoSum: settable(MoneySchema),
  invMoTax: settable(MoneySchema),
  invState: settable(text(50)),
});

/**
 * Editing an invoice.
 *
 * `translatorId` is omitted for the reason `JobUpdateSchema` omits `projectId`: re-pointing an
 * invoice at a different translator does not correct a mistake, it silently re-bills one person's
 * work to another. Cancel it and issue a new one, which leaves both documents in the record.
 *
 * `poIds` stays, and is a REPLACEMENT of the set rather than an addition to it - absent means
 * "leave the grouping alone", present means "these and only these". Adding a forgotten PO is the
 * ordinary case and must not require deleting the invoice.
 */
export const InvoiceTranslatorUpdateSchema = v.partial(
  v.omit(InvoiceTranslatorCreateSchema, ["translatorId"]),
);

/* -------------------------------------------------------------------------- */
/* Reports                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * The largest top-N a report breakdown will return.
 *
 * Thirty, because the breakdown is read as a bar chart and thirty bars is about where a chart stops
 * being readable on a laptop screen. It is a product decision rather than a performance one - the
 * aggregate costs the same whether we return ten rows or a thousand - so the number lives here next
 * to the schema that enforces it instead of being buried in the SQL.
 */
export const REPORT_TOP_N_MAX = 30;

/* -------------------------------------------------------------------------- */
/* Handover mail                                                              */
/* -------------------------------------------------------------------------- */

/**
 * Sending a project's handover mail to its operating PM.
 *
 * Every field is required, which is unusual in this file - almost everything else is `settable`.
 * The difference is that nothing here is a COLUMN. This body is not a partial edit of a stored
 * record; it is the five answers the mail cannot be composed without, and a missing one has no
 * sensible "leave it alone" reading. Page 3 of the handover spec is the form being filled in.
 *
 * ## The two picklists come from the mail template, not from `sys_code`
 *
 * `HANDOVER_FORMATS` and `HANDOVER_LAYOUTS` are literals in NeotmsHandoverMail, and importing them
 * here is what makes "what the server accepts" and "what the mail draws" the same set by
 * construction. Were they maintenance-screen codes, deleting one would change the shape of a form
 * that has already been sent to people - see the comment on those two arrays.
 *
  * Non-empty arrays rather than single values: the document allows several to be chosen, and the
  * mail renders all options with the chosen ones highlighted. `v.minLength(1)` is what "all items
  * are required" means for a multiple-choice field.
 *
 * ## The two credential fields, and why they are ordinary strings
 *
 * `hiworksId` / `hiworksPassword` are the caller's own Hiworks sign-in. They are validated for
 * length and nothing else - no pattern, no complexity rule - because this server is not the
 * authority on them. Hiworks is, and it answers in one round trip. A regex here could only ever
 * refuse a password that would have worked.
 *
 * They are never logged or echoed. `parseBody` reports field NAMES on a validation failure and
 * deliberately not values, which is what keeps a mistyped password out of CloudWatch.
 *
 * They are no longer never STORED, and that is the one line of this comment that db/013 changed. A
 * person may opt in on 내 정보, in which case the pair is sealed under a KMS data key and these two
 * fields are left empty on the send (neotms/hiworks/). Nobody is required to: with no stored
 * credential the dialog asks, exactly as it did before.
 */
export const HandoverMailSchema = v.object({
  /** Editing format. At least one of WORD / HWP / PPT / EXCEL. */
  formats: v.pipe(v.array(v.picklist(HANDOVER_FORMATS)), v.minLength(1, "pick at least one")),
  /** Layout. At least one of the three the form offers. */
  layouts: v.pipe(v.array(v.picklist(HANDOVER_LAYOUTS)), v.minLength(1, "pick at least one")),
  /**
   * The operating PM's address.
   *
   * Shape-checked only, by `v.email`. Whether the address exists is a question only the mail server
   * can answer, and Hiworks answers it - by bouncing, which reaches the sender rather than this
   * API.
   */
  recipient: v.pipe(v.string(), v.trim(), v.email("must be an email address"), v.maxLength(300)),
  /**
   * The remarks cell (기타요청), typed when sending. Optional, and optional means EMPTY rather
   * than absent: the row exists on the official form whether or not anything was asked for.
   *
   * The only field in this body that is free text a person composes, so it is also the only one
   * with a ceiling worth arguing about. 2000 characters is about a screen of prose - more than
   * any remark seen on the paper form, and small enough that it cannot be used to post a
   * document through this endpoint.
   */
  note: v.optional(v.pipe(v.string(), v.maxLength(2000)), ""),
  /*
   * Sending the handover inside an existing thread (2026-12-02).
   *
   * All four are optional and absent is the normal case - this mail is composed by the server and
   * goes to one colleague. They are only filled in when the sender picked a thread in the dialog,
   * and the reason each exists is different:
   *
   *   * `cc` / `bcc` did not exist at all before, because a handover has one recipient. A reply
   *     without them drops everyone else on the thread, which is worse than not threading.
   *   * `quotedHtml` is the original mail, ALREADY WRAPPED by the server
   *     (`WRAP_ORIGINAL_EMAIL`, returned by GET /me/hiworks-mails/:id). The console does not build
   *     it, so there is one definition of the wrapper and the console cannot invent a quote.
   *   * `subject` overrides the composed one, because Hiworks's API exposes no `In-Reply-To` and
   *     the subject is therefore the only thing that makes the mail thread for the recipient.
   *
   * The ceiling on `quotedHtml` is 400,000 characters: a long thread quotes every round of itself,
   * and the limit that actually binds is the 250KB SQS message the PO mail is subject to - this one
   * is not queued, so the bound here is "a mail, not a document".
   */
  cc: v.optional(v.array(v.pipe(v.string(), v.trim(), v.email(), v.maxLength(300))), []),
  bcc: v.optional(v.array(v.pipe(v.string(), v.trim(), v.email(), v.maxLength(300))), []),
  quotedHtml: v.optional(v.pipe(v.string(), v.maxLength(400_000)), ""),
  subject: v.optional(v.pipe(v.string(), v.trim(), v.maxLength(500)), ""),
  /** 보내는 사람 서명 (화면이 의뢰메일 양식의 서명 표로 만든다, 팀장님 2026-12-07). 인계 양식 아래·인용문 위에 붙는다. */
  signatureHtml: v.optional(v.pipe(v.string(), v.maxLength(100_000)), ""),
  /**
   * The caller's own Hiworks sign-in - OPTIONAL since db/013_hiworks_credentials.sql.
   *
   * Empty, which is also what absent becomes, means "use the account I stored on 내 정보".
   * Non-empty means "use this one for this send only, and leave what is stored alone" - a shared
   * team account, or somebody covering for a colleague, without having to replace a saved
   * credential to do it once.
   *
   * `minLength(1)` is gone from both, and the floor moved rather than disappeared: "both empty" is
   * now the normal case, so the schema cannot be the thing that rejects a half-filled pair.
   * `resolveHiworksCredentials` does that, and it is the ONLY place the precedence is decided -
   * the rule must not be able to differ between the two mail screens.
   */
  hiworksId: v.optional(v.pipe(v.string(), v.trim(), v.maxLength(300)), ""),
  /** NOT trimmed. A leading or trailing space may be part of a password, and only Hiworks knows. */
  hiworksPassword: v.optional(v.pipe(v.string(), v.maxLength(300)), ""),
});

/**
 * 프로젝트의 '인계' (팀장님 2026-11-25) — 고른 작업을 각 담당PM 에게, 원하면 메일까지.
 * 편집포맷·레이아웃은 고른 것 또는 직접 입력 중 하나는 있어야 한다(관리자가 확인).
 * 메일 주소는 받는 PM 의 직원 정보에서 서버가 정한다 — 이 몸체에는 참조(cc)만 온다.
 * 하이웍스 ID·비밀번호는 `send` 일 때만 쓰이고, 저장되지 않는다.
 */
export const JobHandoverSchema = v.object({
  jobIds: v.pipe(v.array(IdSchema), v.minLength(1), v.maxLength(100)),
  formats: v.optional(v.array(v.picklist(HANDOVER_FORMATS)), []),
  formatText: v.optional(v.pipe(v.string(), v.maxLength(200)), ""),
  layouts: v.optional(v.array(v.picklist(HANDOVER_LAYOUTS)), []),
  layoutText: v.optional(v.pipe(v.string(), v.maxLength(200)), ""),
  note: v.optional(v.pipe(v.string(), v.maxLength(2000)), ""),
  /** 경로 — 기본은 프로젝트 경로. 이 인계(메일·시트)에만 쓰고 프로젝트 경로는 바꾸지 않는다. */
  path: v.optional(v.pipe(v.string(), v.maxLength(1000)), ""),
  /** 받는 사람 (팀장님 2026-12-02) — 화면이 담당PM 메일로 채워 보내고 사람이 더할 수 있다. 비면 담당PM 메일. */
  to: v.optional(
    v.pipe(v.array(v.pipe(v.string(), v.trim(), v.email("must be an email address"), v.maxLength(300))), v.maxLength(30)),
    [],
  ),
  cc: v.optional(
    v.pipe(v.array(v.pipe(v.string(), v.trim(), v.email("must be an email address"), v.maxLength(300))), v.maxLength(30)),
    [],
  ),
  /** 숨은 참조 (팀장님 2026-12-07). */
  bcc: v.optional(
    v.pipe(v.array(v.pipe(v.string(), v.trim(), v.email("must be an email address"), v.maxLength(300))), v.maxLength(30)),
    [],
  ),
  send: v.boolean(),
  /** 보내는 사람 서명 (팀장님 2026-12-07) — 인계 양식 아래에 붙는다. 미리보기에도. */
  signatureHtml: v.optional(v.pipe(v.string(), v.maxLength(100_000)), ""),
  /**
   * 메일 미리보기 창에서 확인·수정한 제목·본문 (팀장님 2026-12-10 — 메일은 반드시 미리보기를 거쳐 보낸다).
   * 있으면 그대로 보낸다(본문은 서명까지 포함된 완성본). 없으면 예전처럼 서버가 양식으로 만든다.
   */
  mailSubject: v.optional(v.pipe(v.string(), v.trim(), v.maxLength(500))),
  mailHtml: v.optional(v.pipe(v.string(), v.maxLength(500_000))),
  hiworksId: v.optional(v.pipe(v.string(), v.trim(), v.maxLength(300))),
  hiworksPassword: v.optional(v.pipe(v.string(), v.maxLength(300))),
});

/**
 * How many breakdown rows to return. Whole, small, and arriving as either a string or a number.
 *
 * Built like `OrdNoSchema` below and for the same reason: this value reaches the server as a query
 * string, where `Number("")` is 0 and `Number("abc")` is NaN. A bare `v.number()` with a careless
 * transform in front of it would accept both, and a limit of 0 or NaN interpolated into `LIMIT`
 * yields either an empty chart or a syntax error at query time rather than a 400 here.
 *
 * `v.maxValue` rather than a clamp: silently narrowing 500 to 30 would have the caller believe they
 * asked for 500 and that the data really does stop at thirty rows. Refusing says which it is.
 */
export const ReportTopNSchema = v.pipe(
  v.union([v.string(), v.number()]),
  v.transform(String),
  v.regex(/^\d{1,2}$/, "must be a whole number"),
  v.transform(Number),
  v.minValue(1, "must be at least 1"),
  v.maxValue(REPORT_TOP_N_MAX, `must be at most ${String(REPORT_TOP_N_MAX)}`),
);

/**
 * A report query.
 *
 * The date range is required, both ends of it, and that requirement is what makes the report
 * affordable to compute per request. Bounded, the aggregate is an index scan on `ix_job_eday` -
 * single-digit milliseconds for a month. Unbounded, it is the legacy system's slowest screen, which
 * aggregates the full history on every page view. Making the bound mandatory is what stops the new
 * system growing the old problem back.
 */
export const ReportQuerySchema = v.object({
  from: DateSchema,
  to: DateSchema,
  /**
   * What to break the totals down by. One dimension, because a two-dimensional breakdown is a pivot
   * table and belongs in the XLSX export rather than in a JSON list.
   *
   * THIS LIST IS ONE OF THREE THAT HAVE TO STAY EQUAL. The keys of `REPORT_DIMENSIONS` in
   * `reports/NeotmsReport.dbops.ts` are the implementations, and `REPORT_GROUPS` in the frontend's
   * `apis/neotms.codes.ts` is the dropdown. An entry here with no dimension behind it is a 500; an
   * entry in the dropdown that is missing here is a 400 on a choice the console itself offered.
   */
  groupBy: v.picklist([
    "date",
    "month",
    "year",
    "translator",
    "customer",
    "pm",
    "salesManager",
    "corp",
    "category",
    "langPair",
    "jobType",
    "jobCategory",
  ]),
  customerId: v.optional(IdSchema),
  pmId: v.optional(IdSchema),
  salesManagerId: v.optional(IdSchema),
  corpId: v.optional(IdSchema),
  /**
   * Optional, and absent means "as many as the hard cap allows" rather than "thirty".
   *
   * The distinction matters because the totals row is computed by a separate, deliberately
   * unbounded query (see `ReportTotalsOps`). A caller that wants the full breakdown - the XLSX
   * export, a future API consumer - must be able to ask for it, and defaulting this to 30 would
   * truncate them without their having said anything. The screen always sends a value.
   */
  limit: v.optional(ReportTopNSchema),
});

/* -------------------------------------------------------------------------- */
/* sys_code - the maintenance screen                                          */
/* -------------------------------------------------------------------------- */

/**
 * A display order. Whole, small, and arriving as either a string or a number.
 *
 * Via `String` and a regex rather than `v.number()`, for the same reason `MoneySchema` does it: a
 * number input in a browser hands back a string, and `Number("")` is 0 while `Number("abc")` is NaN
 * - both of which would be accepted by a bare `v.number()` after a careless transform and then
 * written to the column. The regex rejects the empty string, signs, decimals and exponents before
 * anything is converted.
 */
export const OrdNoSchema = v.pipe(
  v.union([v.string(), v.number()]),
  v.transform(String),
  v.regex(/^\d{1,5}$/, "must be a whole number between 0 and 99999"),
  v.transform(Number),
);

/**
 * Adding a code to one of the `sys_code` domains.
 *
 * `code` is required and is the only field that can never be changed afterwards: twenty-two foreign
 * keys across the schema reference `sys_code (code)`, so it is the natural key rather than a label.
 * `CodeUpdateSchema` below drops it for exactly that reason.
 *
 * `codeParent` is the domain ('FIELD', 'WORK', 'UNIT', 'LANG', 'UPRO' as seeded by
 * db/007_codes.sql). Validated as a code, not as a picklist of those five: an administrator is
 * allowed to create a sixth domain, and a picklist here would refuse to let them while giving a
 * validation error that blames the field rather than explaining the policy. What a new domain does
 * NOT get is a dropdown somewhere reading it - that needs a line of frontend code.
 */
export const CodeCreateSchema = v.object({
  code: CodeSchema,
  codeName: settable(text(200)),
  /** Used when a document is rendered in English - see `purchase_order.po_lang`. */
  codeEngName: settable(text(200)),
  codeParent: settable(CodeSchema),
  ordNo: settable(OrdNoSchema),
  active: v.optional(v.boolean()),
});

/**
 * Editing a code. Everything optional, and `code` itself is absent.
 *
 * `v.partial(v.omit(...))` rather than a hand-written object so a field added above cannot be
 * forgotten here - the omission of `code` is then the one difference, stated once.
 */
export const CodeUpdateSchema = v.partial(v.omit(CodeCreateSchema, ["code"]));

/* -------------------------------------------------------------------------- */
/* staff - the staff administration screen, and self-registration             */
/* -------------------------------------------------------------------------- */

/**
 * What an administrator may change about somebody else's staff row.
 *
 * Three fields, and all three are load-bearing security values. That is the whole point of this
 * schema being this small: the legacy system read the role out of an unsigned cookie, so anyone who
 * could edit a cookie could grant themselves anything. Here the role is a column, and the column is
 * writable through exactly one route, gated on one menu, validated by this object.
 *
 * `roleId` is nullable on purpose - clearing it is how an account is suspended without being
 * deleted. A staff row with no role signs in successfully and can do nothing, which is the state a
 * self-registered user starts in.
 *
 * What is NOT here: the person's name, email, phone or position. An administrator assigning a role
 * has no business editing somebody's contact details, and the user maintains those themselves (see
 * `SelfProfileSchema`). Keeping the two apart means the audit question "who changed this role" has
 * a different answer from "who corrected this phone number".
 */
export const StaffAdminUpdateSchema = v.partial(
  v.object({
    roleId: v.nullable(IdSchema),
    /*
     * `viewScope` was here and is gone. Row-level scope is not enforced (see NeotmsAuthGuard), so
     * the field would have accepted a value, stored it, and changed nothing - and a stored 'N'
     * reads to the next administrator as "this person is restricted". A request still carrying it
     * now fails validation rather than being quietly ignored, which is the difference between
     * finding out and not.
     */
    /** False removes the sign-in without deleting the history attributed to this `mgr_id`. */
    active: v.boolean(),
    /** 팀 (db/033, 팀장님 2026-12-08) — 직접 입력. 빈 값 = 지움. */
    team: settable(text(50)),
    /**
     * 직위 (팀장님 2026-12-08) — 매니저·파트장·팀장·이사·대표 중 하나. 이제 IMC 업무 워크시트의 '팀장 이상' 권한을
     * 정하므로 관리자만 바꾼다(본인 정보 화면에는 없다).
     */
    position: settable(v.picklist(STAFF_POSITIONS)),
    /*
     * 이름·영문 이름·이메일·전화 (팀장님 2026-12-09) — 시스템관리자만 남의 것을 고친다(매니저가 막음).
     * 위 주석의 '관리자는 남의 연락처를 고치지 않는다' 는 이 날 바뀌었다: 사용자 관리 [수정] 창.
     */
    name: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(300)),
    nameEng: settable(text(300)),
    email: settable(text(300)),
    phone: settable(text(100)),
  }),
);

/* -------------------------------------------------------------------------- */
/* PO request mail - telling a translator that work is waiting                */
/* -------------------------------------------------------------------------- */

/**
 * Registering one file before the browser PUTs it to S3.
 *
 * `sizeBytes` is declared by the client and is NOT the enforcement - a client can say anything, and
 * the real ceiling is the presigned PUT, which S3 refuses past the size it was signed for. It is
 * here so the refusal happens before a 100MB upload starts rather than after it finishes, which is
 * the difference between a message and a wasted five minutes on a site connection.
 *
 * `fileName` is kept as typed. It becomes the link text in the mail and the download's filename, so
 * 번역본.docx has to survive intact; the S3 KEY is sanitised separately, in the manager, because
 * that is where path separators would do damage.
 */
/**
 * Registering a file to be held against a translator (CV, NDA, tax certificate).
 *
 * Separate from `AttachmentUploadSchema` because of `translatorId`: it is OPTIONAL here, and that
 * is the whole difference. A PO attachment always has a PO; a translator attachment is uploaded
 * from the registration form as often as from the edit one, and during registration there is no
 * translator yet. See `createTranslatorFileUpload`.
 */
export const TranslatorFileUploadSchema = v.object({
  translatorId: v.optional(IdSchema),
  fileName: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(255)),
  contentType: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(200)),
  sizeBytes: v.pipe(v.number(), v.integer(), v.minValue(0)),
});

export const AttachmentUploadSchema = v.object({
  poId: IdSchema,
  fileName: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(255)),
  /**
   * Shape-checked only. The browser reports it from the file, and S3 stores whatever is presented;
   * nothing downstream makes a decision on it beyond handing it back on download.
   */
  contentType: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(200)),
  sizeBytes: v.pipe(v.number(), v.integer(), v.minValue(0)),
});

/**
 * Sending the request mail (의뢰메일, 팀장님 2026-12-01).
 *
 * One or more POs of ONE translator go out in one mail. The PM edits the subject and the body on
 * screen (the company form, filled in from the POs), so both arrive here as typed - the mail goes
 * out from the sender's own Hiworks account, the same as if they had pasted it there.
 *
 * The attachments are still TOKENS, not URLs: the server turns each one into a link at send time,
 * which keeps "which file may this mail link to" a server-side decision.
 */
const MailAddressList = (max: number) =>
  v.pipe(v.array(v.pipe(v.string(), v.trim(), v.email("must be an email address"), v.maxLength(300))), v.maxLength(max));

/** 내 정보: the English name printed in English mail signatures (팀장님 2026-12-01). */
export const MailSignatureNameEngSchema = v.object({
  nameEng: v.nullable(v.pipe(v.string(), v.trim(), v.maxLength(300))),
});

export const PoRequestMailSchema = v.object({
  /** Every PO the mail is about, including the one in the path. One translator, at most 20. */
  poIds: v.pipe(v.array(IdSchema), v.minLength(1), v.maxLength(20)),
  subject: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(500)),
  /** The edited body. Generous, because the company form carries its own inline styles. */
  html: v.pipe(v.string(), v.minLength(1), v.maxLength(400_000)),
  recipients: v.pipe(MailAddressList(20), v.minLength(1, "at least one recipient")),
  cc: v.optional(MailAddressList(30), []),
  bcc: v.optional(MailAddressList(30), []),
  /** Up to ten files, uploaded against any of the POs above. */
  attachments: v.pipe(
    v.array(v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(200))),
    v.maxLength(10, "at most ten files"),
  ),
  /**
   * The caller's own Hiworks sign-in - optional; empty means "use the account stored on 내 정보".
   * `resolveHiworksCredentials` is the only place that precedence is decided.
   */
  hiworksId: v.optional(v.pipe(v.string(), v.trim(), v.maxLength(300)), ""),
  /** NOT trimmed. A leading or trailing space may be part of a password, and only Hiworks knows. */
  hiworksPassword: v.optional(v.pipe(v.string(), v.maxLength(300)), ""),
});

/* -------------------------------------------------------------------------- */
/* The caller's own Hiworks sign-in (db/013)                                  */
/* -------------------------------------------------------------------------- */

/**
 * Storing a Hiworks account on 내 정보.
 *
 * Both fields are REQUIRED here, which is the opposite of the two mail schemas above and is the
 * right way round in each case. On a send, empty means "use what I stored"; on this endpoint there
 * is nothing to fall back to - an empty id would store a credential that cannot sign in, and the
 * manager verifies the pair against Hiworks before writing it precisely so that cannot happen.
 *
 * Length-checked and nothing more, for the reason the send schemas give: Hiworks is the authority
 * on what a valid sign-in looks like, and a pattern here could only refuse a password that works.
 *
 * There is no `hiworksIdHint` field. The mask is computed on the server (`maskHiworksId`), because
 * a client-supplied hint is a client-supplied claim about what is inside the ciphertext - and the
 * one thing the hint must never become is the whole id.
 */
export const HiworksCredentialSaveSchema = v.object({
  hiworksId: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(300)),
  /** NOT trimmed. A leading or trailing space may be part of a password, and only Hiworks knows. */
  hiworksPassword: v.pipe(v.string(), v.minLength(1), v.maxLength(300)),
});

/* -------------------------------------------------------------------------- */
/* Recent searches - the caller's own suggestion list                         */
/* -------------------------------------------------------------------------- */

/**
 * The list screens that have a search box, named by their own route path.
 *
 * One naming scheme, not two: the scope a screen sends is the path it is mounted at, so there is
 * nothing to keep in step by hand. The same seven strings are the CHECK on
 * `staff_recent_search.scope`, and a test asserts the two lists are equal - a scope the schema
 * accepts and the CHECK refuses would be a 23514 on a request that passed validation.
 *
 * A picklist rather than free text because the scope arrives from the client. Left open, a typo
 * writes rows that no screen ever reads back, and the symptom is an empty suggestion list with
 * data in the table.
 */
export const RECENT_SEARCH_SCOPES = [
  "projects",
  "jobs",
  "purchase-orders",
  "customers",
  "translators",
  "payment/purchase-orders",
  "payment/invoices",
] as const;

/**
 * Recording one search.
 *
 * `term` is bounded at 100 characters, matching the column's CHECK. The point of the bound is that
 * this string is offered back to the person as a suggestion: something pasted by accident would be
 * a suggestion nobody can read, in a list they cannot otherwise edit.
 *
 * An empty term is accepted by the schema and ignored by the manager, because submitting an empty
 * search box is a normal way to clear the filter - not a malformed request.
 */
export const RecentSearchRecordSchema = v.object({
  scope: v.picklist(RECENT_SEARCH_SCOPES),
  term: v.pipe(v.string(), v.trim(), v.maxLength(100)),
});

/**
 * Forgetting one term, or a whole scope.
 *
 * `term` absent or null means "all of this scope's terms". The feature records what somebody typed,
 * so it needs an undo: a mistyped search otherwise sits in the list until five more searches push
 * it out, and "search five other things" is not an instruction worth giving anybody.
 */
export const RecentSearchForgetSchema = v.object({
  scope: v.picklist(RECENT_SEARCH_SCOPES),
  term: settable(v.pipe(v.string(), v.trim(), v.maxLength(100))),
});

/* -------------------------------------------------------------------------- */
/* sys_role - the role administration screen                                  */
/* -------------------------------------------------------------------------- */

/**
 * A role code. The stable identifier other things resolve a role by.
 *
 * Upper-case, letters, digits and underscores. Narrow on purpose: `staff_bootstrap_superuser()`
 * finds its role with a literal `'NEOTMS_SYSADMIN'`, `sys_role_grant_all_permissions(text)` takes
 * one as an argument, and the seed re-asserts grants `ON CONFLICT (role_code)` - so a code with a
 * space or a quote in it is a code somebody has to remember to quote correctly in a migration a
 * year from now. The shape is also what makes the codes legible in `created_by` audit values.
 */
/**
 * Creating a role.
 *
 * ## There is no `roleCode` field, and that is the whole of this object's design
 *
 * `sys_role.role_code` is a surrogate key - nothing about a role is encoded in it - so asking an
 * administrator to invent one asked them for a value whose rules they had no reason to know. The
 * two failures were not hypothetical: a Korean label typed into the box is refused by the regex
 * that used to live here, which reads as the form being broken, and a plausible-looking code typed
 * in a hurry is PERMANENT, because nothing in this system can rename one. `newRoleCode()` in
 * NeotmsRoleAdmin.dbops.ts mints it instead.
 *
 * `roleName` is therefore required, where it used to be optional. It is now the only thing that
 * distinguishes one role from another on screen: with a minted code, a role with no name shows as
 * a line of hexadecimal in the assignment dropdown, which nobody can act on.
 *
 * The role still grants nothing until permissions are written for it - the safe direction, see
 * `RoleCreateOps`. `active` defaults to true at the database rather than here, so omitting it means
 * "a normal, assignable role".
 */
export const RoleAdminCreateSchema = v.object({
  roleName: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(100)),
  active: v.optional(v.boolean()),
});

/**
 * Editing a role. There is no `roleCode` here either, and for a second reason.
 *
 * Minting the code means nobody can supply a wrong one on create; this is what stops anybody
 * CHANGING one afterwards. Three things resolve a role by its code -
 * `staff_bootstrap_superuser()` and `staff_self_register_bootstrap()` look up the role to give an
 * administrator, the seed re-asserts grants `ON CONFLICT (role_code)`, and
 * `sys_role_grant_all_permissions(text)` takes one as its argument - and a rename leaves all three
 * looking for a row that no longer answers, silently, until the day somebody needs the way back in.
 *
 * `v.partial(...)` of the create object rather than a hand-written one, so a field added above
 * cannot be forgotten here. Note what `partial` does NOT do: `roleName` stays non-nullable, so an
 * edit may leave the name alone but cannot blank it.
 */
export const RoleAdminUpdateSchema = v.partial(RoleAdminCreateSchema);

/**
 * The complete permission set a role should have after this request.
 *
 * A REPLACE rather than a diff. The client sends what it wants to be true, and the server makes the
 * table match; "add these two, remove that one" would put the diff in the client, and two
 * administrators editing one role in two tabs would then produce the union of their intentions
 * rather than one of them winning.
 *
 * An empty array is valid and means "this role grants nothing" - a placeholder role, or one being
 * emptied before retirement. It is NOT an accidentally-blank request: a PATCH that mentions no
 * fields is a 400 everywhere in this API, but `{"permissions": []}` names the field and says empty.
 *
 * `v.picklist(NEOTMS_PERMISSIONS)` rather than a string: an unknown name is refused here with a
 * message naming the field, instead of arriving at the CHECK on `sys_role_permission` as a 23514
 * mentioning a constraint. Both refuse it - and the table's CHECK is the one that cannot be
 * bypassed - but only one of them produces a sentence worth showing somebody.
 */
export const RolePermissionsSchema = v.object({
  permissions: v.array(v.picklist(NEOTMS_PERMISSIONS)),
});

/**
 * The complete attribute set a person should have after this request.
 *
 * Same replace-the-set shape as `RolePermissionsSchema`. All three attributes are accepted here,
 * `NEOTMS_USER_ATTRIBUTE_SUPERUSER` included - the route is superuser-only, so the caller already
 * holds the override they would be handing out. `NEOTMS_ASSIGNABLE_ATTRIBUTES` is deliberately NOT
 * the list used: that one means "may be named on a project", which is a different question from
 * "may be granted to a person".
 *
 * The one refusal the schema cannot express is a caller removing their OWN superuser attribute,
 * which is checked in the manager because it depends on who is asking.
 */
export const StaffAttributesSchema = v.object({
  attributes: v.array(v.picklist(NEOTMS_USER_ATTRIBUTES)),
});

/**
 * What a user may say about themselves - at sign-up and afterwards.
 *
 * The defaults are prefilled from LPX's `/userInfo`, and every one of them is editable here,
 * including the name. That is deliberate: `mgr_name` is what gets printed on a purchase order and
 * an invoice, and the name on an SSO account is not always the name a person works under. Letting
 * them correct it is the difference between a document that looks official and one that looks
 * wrong.
 *
 * Notice what this cannot touch: `roleId`, `viewScope`, `active`, `mgrId`, `corpCode`, `lpxSub`.
 * The first three are the permission system; the last three are identity. A self-service form that
 * could write any of the six would be the cookie-forging defect rebuilt with better manners.
 */
export const SelfProfileSchema = v.object({
  /** The name on documents. Required - a PO with a blank contact name is not a usable PO. */
  name: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(300)),
  /** Romanised name, for English-language POs and invoices. */
  nameEng: settable(text(300)),
  email: settable(text(300)),
  phone: settable(text(100)),
  /** Job title. Printed on outgoing documents. */
  position: settable(text(100)),
});

/* -------------------------------------------------------------------------- */
/* 나의 업무 - the caller's own sheet                                          */
/* -------------------------------------------------------------------------- */

/**
 * A custom column's heading, on create and on rename.
 *
 * 40 characters, matching `ck_workspace_column_label`. The limit is about the grid rather than
 * about storage: this string is a column heading, and one that does not fit is one the person
 * cannot read back.
 *
 * No type, no format, no width. The requirement was "freely editable", and a typed column is a
 * column that refuses what somebody typed into it - which in a spreadsheet is the failure people
 * abandon the feature over. Should a date column ever be wanted, it is an additive migration and a
 * field here, not a shape this schema has to anticipate.
 */
export const WorkspaceColumnSchema = v.object({
  label: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(40)),
});

/**
 * The complete left-to-right order of the caller's custom columns.
 *
 * Every id, exactly once - the manager checks that against what the caller actually has and refuses
 * a partial list rather than applying it. A list missing one column does not mean "leave that one
 * alone": it leaves it at a stale `ord_no`, which lands it somewhere in the middle of the columns
 * that did move.
 */
export const WorkspaceColumnOrderSchema = v.object({
  columnIds: v.pipe(v.array(IdSchema), v.minLength(1), v.maxLength(100)),
});

/**
 * One cell of one custom column.
 *
 * `value` is NOT `settable`: there is no difference here between clearing a cell and setting it to
 * nothing, so an empty string carries both and the manager deletes the row. A `null` would be a
 * second way to say the same thing, and the pair would then have to be told apart on screen.
 *
 * 2,000 characters, matching `ck_workspace_cell_text`. Long enough for a note, short enough that a
 * pasted document is refused here rather than making one row of the sheet unreadable.
 */
export const WorkspaceCellSchema = v.object({
  columnId: IdSchema,
  poId: IdSchema,
  value: v.pipe(v.string(), v.maxLength(2000)),
});

/**
 * A colour, as six hex digits with a hash.
 *
 * The same pattern the three tables CHECK, and checked here too rather than only there. A value
 * that fails at the database answers 23514 and a message naming a constraint; a value that fails
 * here answers 400 and says what a colour looks like.
 *
 * The narrowness is the point. These strings end up in a browser's style attribute, so anything
 * that is not literally a colour - `red; background-image: url(...)` - has no business getting
 * past the API, whatever the browser would make of it.
 */
const ColorSchema = v.pipe(v.string(), v.trim(), v.regex(/^#[0-9a-fA-F]{6}$/, "must be #rrggbb"));

/**
 * The four style properties, each optional and each nullable.
 *
 * Optional carries "leave this alone" and null carries "clear it" - the distinction the whole
 * toolbar rests on. Setting a background must not clear a bold, and "clear formatting" is all four
 * sent as null.
 */
export const WorkspaceStyleSchema = v.object({
  bgColor: settable(ColorSchema),
  textColor: settable(ColorSchema),
  /** Bounded to what a grid row can hold without the sheet becoming a column of ragged heights. */
  textSize: settable(v.pipe(v.number(), v.integer(), v.minValue(8), v.maxValue(24))),
  bold: settable(v.boolean()),
  italic: settable(v.boolean()),
  underline: settable(v.boolean()),
  strike: settable(v.boolean()),
  /** The same three words the CHECK accepts. Validated here so the refusal can say them. */
  textAlign: settable(v.picklist(["left", "center", "right"])),
});

/**
 * Which column: one of the fourteen the application ships, by key, or one of this person's own,
 * by id.
 *
 * Both are optional here and the manager refuses a reference that names neither or both. A valibot
 * variant would say it in the type, at the cost of two nearly identical object schemas and an
 * error message that names a discriminator the client never sent.
 */
const ColumnRefSchema = v.object({
  key: v.optional(v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(40))),
  id: v.optional(IdSchema),
});

/**
 * Where every column now sits and how wide it is - the complete layout, after a drag.
 *
 * Complete because a partial one is not "leave the rest alone": the columns left out keep stale
 * positions and land in the middle of the ones that moved. 60 is the ceiling - fourteen fixed
 * columns and the thirty custom ones a person may have, with room to spare.
 */
export const WorkspaceLayoutSchema = v.object({
  columns: v.pipe(
    v.array(
      v.object({
        key: v.optional(v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(40))),
        id: v.optional(IdSchema),
        ordNo: v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(200)),
        /** The same bounds the CHECK uses: narrower than 40px is unreadable, wider is a mistake. */
        width: v.pipe(v.number(), v.integer(), v.minValue(40), v.maxValue(800)),
      }),
    ),
    v.minLength(1),
    v.maxLength(60),
  ),
});

/**
 * One style, applied to a selection.
 *
 * The three target lists are bounded because a selection is whatever somebody dragged over, and
 * the statement that writes it binds one array per list. A thousand cells is a block of fifty rows
 * across twenty columns - far past any real selection, and small enough to be one statement.
 */
export const WorkspaceStyleApplySchema = v.object({
  style: WorkspaceStyleSchema,
  cells: v.optional(
    v.pipe(
      v.array(
        v.object({
          key: v.optional(v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(40))),
          id: v.optional(IdSchema),
          poId: IdSchema,
        }),
      ),
      v.maxLength(1000),
    ),
    [],
  ),
  columns: v.optional(v.pipe(v.array(ColumnRefSchema), v.maxLength(60)), []),
  rows: v.optional(v.pipe(v.array(IdSchema), v.maxLength(500)), []),
});

/* -------------------------------------------------------------------------- */
/* Inferred types                                                             */
/* -------------------------------------------------------------------------- */

export type AttachmentUploadInput = v.InferOutput<typeof AttachmentUploadSchema>;
export type TranslatorFileUploadInput = v.InferOutput<typeof TranslatorFileUploadSchema>;
export type PoRequestMailSend = v.InferOutput<typeof PoRequestMailSchema>;
export type RecentSearchRecord = v.InferOutput<typeof RecentSearchRecordSchema>;
export type RecentSearchForget = v.InferOutput<typeof RecentSearchForgetSchema>;
export type RoleAdminCreate = v.InferOutput<typeof RoleAdminCreateSchema>;
export type RoleAdminUpdate = v.InferOutput<typeof RoleAdminUpdateSchema>;
export type RolePermissionsInput = v.InferOutput<typeof RolePermissionsSchema>;
export type StaffAttributesInput = v.InferOutput<typeof StaffAttributesSchema>;
export type CustomerCreate = v.InferOutput<typeof CustomerCreateSchema>;
export type CustomerUpdate = v.InferOutput<typeof CustomerUpdateSchema>;
export type TranslatorCreate = v.InferOutput<typeof TranslatorCreateSchema>;
export type TranslatorUpdate = v.InferOutput<typeof TranslatorUpdateSchema>;
export type ProjectCreate = v.InferOutput<typeof ProjectCreateSchema>;
export type ProjectUpdate = v.InferOutput<typeof ProjectUpdateSchema>;
export type JobCreate = v.InferOutput<typeof JobCreateSchema>;
export type JobUpdate = v.InferOutput<typeof JobUpdateSchema>;
export type PurchaseOrderCreate = v.InferOutput<typeof PurchaseOrderCreateSchema>;
export type PurchaseOrderUpdate = v.InferOutput<typeof PurchaseOrderUpdateSchema>;
export type PoApproval = v.InferOutput<typeof PoApprovalSchema>;
export type ProjectAcceptance = v.InferOutput<typeof ProjectAcceptanceSchema>;
export type SalesSheetAssign = v.InferOutput<typeof SalesSheetAssignSchema>;
export type PoSettlement = v.InferOutput<typeof PoSettlementSchema>;
export type InvoiceTranslatorCreate = v.InferOutput<typeof InvoiceTranslatorCreateSchema>;
export type InvoiceTranslatorUpdate = v.InferOutput<typeof InvoiceTranslatorUpdateSchema>;
export type HandoverMailSend = v.InferOutput<typeof HandoverMailSchema>;
export type JobHandoverInput = v.InferOutput<typeof JobHandoverSchema>;
export type ReportQuery = v.InferOutput<typeof ReportQuerySchema>;
export type CodeCreate = v.InferOutput<typeof CodeCreateSchema>;
export type CodeUpdate = v.InferOutput<typeof CodeUpdateSchema>;
export type StaffAdminUpdate = v.InferOutput<typeof StaffAdminUpdateSchema>;
export type SelfProfile = v.InferOutput<typeof SelfProfileSchema>;
export type WorkspaceColumnInput = v.InferOutput<typeof WorkspaceColumnSchema>;
export type WorkspaceColumnOrder = v.InferOutput<typeof WorkspaceColumnOrderSchema>;
export type WorkspaceCellWrite = v.InferOutput<typeof WorkspaceCellSchema>;
export type WorkspaceLayoutInput = v.InferOutput<typeof WorkspaceLayoutSchema>;
export type WorkspaceStyleInput = v.InferOutput<typeof WorkspaceStyleApplySchema>;
export type HiworksCredentialSave = v.InferOutput<typeof HiworksCredentialSaveSchema>;

/** 다른 사람이 고른 칸 표시 (팀장님 2026-12-24). */
export const PresenceSchema = v.object({ sheet: v.pipe(v.string(), v.maxLength(120)), cell: v.nullable(v.pipe(v.string(), v.maxLength(200))) });
