#### Loading LKTMS: masters, projects, jobs and purchase orders

`etl/etl_lktms_0{0,1,2,3}_*.sql`, run in that order, against a database that already has
`db/001`–`db/004`. **Nothing else has to be loaded first.**

Seven legacy dumps, 393,879 rows on the 2026-12-30 export:

| legacy dump | rows | becomes |
|---|---|---|
| `CUSTB_MAIN.csv` | 4,834 | `customer` |
| `CUSTB_MGR.csv` | 10,373 | `customer_contact` |
| `TRANTB_MAIN.csv` | 3,847 | `translator` + `translator_cat_tool` |
| `TRANTB_LANG.csv` | 4,034 | `translator_rate` |
| `PRJTB_MAIN_~20260531.csv` | 49,157 | `project` + `project_acceptance` |
| `PRJTB_JOB_~20260531.csv` | 106,578 | `job` + `job_detail_linguistic` |
| `PRJTB_PO_~20260531.csv` | 215,056 | `purchase_order` + `po_detail_linguistic` + `invoice_po` |

`corp` is the one master this ETL does **not** load — it is seeded by `db/004_initial_seeding.sql`.
`staff` is not loaded either and is expected to be partial; most of these projects were created by
people who have left, and those links are left NULL by design (see *What is expected to be
imperfect*).

##### What changed on 2026-12-31

- **Migrated projects arrive already accepted by their PM.** Stage 2 section 9 sets
  `project.acceptance_status = 1` and writes the matching `project_acceptance` row for every
  **live** migrated project whose `PRJ_PM` resolved to a `staff` row, dated **the project's own
  start date** (`prj_sday`, at `prj_sday_time` where legacy recorded one, read as Seoul wall-clock).
  Without it every migrated project queues on its PM's 미승인 list on the first morning and the only
  way out is to press 승인 once per project. Projects with no resolved PM are left exactly as they
  are — there is nobody to be the author of the answer. The rows carry `created_by = 'lktms-etl'`,
  which is how to find or undo them; stage 2's closing comment has the undo. A real answer given
  through the console is never overwritten, on a first run or a re-run.
- **Every KRW job carries a VAT figure.** Stage 2 section 4 writes
  `job_price_vat = round(job_price_ksum * 0.1)` for KRW jobs and leaves every other currency NULL
  (zero-rated). Legacy has **no tax column on `PRJTB_JOB` at all** — every amount in it is a 공급가 —
  so this is computed, not carried over, and it is computed to the same number
  `neotms_job_vat_effective()` would otherwise impute, so the stored figure and the derived one
  cannot disagree. `job_price_vat_incl` stays `false`, which is correct: the legacy prices were
  entered exclusive of VAT.
- **Stage 3 reports both.** New sections `2.10` (acceptance counts, and a check that no backfilled
  acceptance is dated in the future) and `2.11` (VAT per currency, and a check that every stored
  figure still agrees with `neotms_job_vat_effective()`).

##### What changed on 2026-12-30

Read this if you have run or read this ETL before.

- **The masters are loaded by the ETL now.** It used to stage three dumps and *require* that
  `customer`, `customer_contact` and `translator` were already full. This manual said they "have to
  be loaded from their own legacy dumps first" — and no such loader existed anywhere in the
  repository, so stage 2 aborted on its own preflight and the migration could not be run end to end.
  Stage 2 sections `2c`–`2g` are that loader.
- **The CSV names changed.** The old `legacy_project_table.csv`, `prjtb_job_legacy.csv` and
  `prjtb_po_legacy.csv` are gone; the export now carries the legacy table name and an export date.
  All seven names are psql variables (below), so the next export needs `-v`, not an edit.
- **The db files were squashed.** There is no `db/007_corp_seed.sql` or `db/009_prjcat_relist.sql`
  any more — `db/004_initial_seeding.sql` seeds the corps and puts the service-line list
  (광고·입찰·번역·통역·L10N·IMC·MICE·여행·파견) on `PRJCAT` directly. `db/repair_prjcat_relist.sql`
  exists only for a database created before that list was corrected. Stage 2 still checks the
  `PRJCAT` *names* before mapping anything onto them, because that failure has no other symptom:
  the codes still exist, so the foreign key is satisfied and every 광고 project quietly files itself
  under 기술·공학.
- **`translator_rate.tran_la_cost` was widened to `numeric(18,4)`.** 149 legacy rate cards price per
  source word in USD or EUR at three decimals (0.005–0.077), and `numeric(18,2)` rounded 0.025 to
  0.03 and 0.005 to 0.01 — a 20–100% error on a rate that prefills every purchase order for that
  language pair. On a database created before 2026-12-30, run **`db/repair_widen_tran_la_cost.sql`
  first**; stage 2's preflight refuses to run against the narrow column, because at `(18,2)` the
  load *succeeds* and nothing afterwards can tell a rounded rate from a correct one.
- **The row counts are no longer written down.** The 2026-12-21 export held 52,128 / 113,040 /
  231,859 and this one holds fewer. Compare stage 1's counts against what the export itself
  reported; stage 3 reconciles loaded against staged.

##### Notices you will see on a clean database, and which are fine

A first run prints twenty notices of this shape — one from stage 0 (`dropped_index`), seventeen from
stage 1 (seven staging tables and ten converter functions), and two from stage 2 (`etl_reject` early
on, `po_code_map` much later):

```
NOTICE:  table "prjtb_job" does not exist, skipping
NOTICE:  function lktms_stg.lk_text(text) does not exist, skipping
NOTICE:  table "etl_reject" does not exist, skipping
NOTICE:  table "po_code_map" does not exist, skipping
```

(Nineteen if you skip the optional stage 0.)

**They are intentional and they mean nothing is wrong.** Each is a `DROP ... IF EXISTS` finding
nothing to drop, which is exactly what a clean database should give. They exist so the stages are
**re-runnable**: stage 2 must be able to rebuild `lktms_stg.po_code_map` on a second run rather than
fail on a table that is already there. Without the `IF EXISTS` the same statement on a clean
database raises

```
ERROR:  table "po_code_map" does not exist
```

which under `ON_ERROR_STOP=1` aborts the whole load — so the notice is the price of the guard, not a
symptom. The proof that the guard works is that **a second run prints no such notice**: the table is
there by then and is really dropped.

`po_code_map` is the one that looks odd because it arrives late, in the middle of stage 2 rather
than in stage 1's block of drops. That is deliberate: stage 1 does not create it, stage 2 does, and
putting the drop immediately before its `CREATE` is what lets stage 2 be re-run on its own.

The notices that are NOT of this shape — the preflight line, the coin map, the 대분류 check, the
cat-tool counts, the sequence setvals — are the ETL reporting on itself, and those are worth reading.

##### Order matters, in one transaction

Stage 2 is a single transaction and loads parents before children: `customer` before
`customer_contact`, `translator` before `translator_rate`, and both before `project` and
`purchase_order`, which resolve `customer_id`, `customer_contact_id` and `translator_id` by joining
them. A master load that failed in a transaction of its own would leave every project with null
links and no error anywhere, which is why they are not separate files.

Run them **from the repository root** — stage 1 `\cd`s to `etl` for the `\copy` — one at a
time, reading the output of each before starting the next:

```powershell
psql "$env:NEOTMS_DSN" -v ON_ERROR_STOP=1 -f etl/etl_lktms_00_indexes.sql
```

```powershell
psql "$env:NEOTMS_DSN" -v ON_ERROR_STOP=1 -f etl/etl_lktms_01_staging.sql
```

```powershell
psql "$env:NEOTMS_DSN" -v ON_ERROR_STOP=1 -f etl/etl_lktms_02_transform.sql
```

```powershell
psql "$env:NEOTMS_DSN" -v ON_ERROR_STOP=1 -f etl/etl_lktms_03_finalise.sql
```

On migration day the dump will be a fresh export that does not belong in the repository. Point
stage 1 at it with `-v csvdir=`, instead of copying it in — an edited path literal is a diff
somebody has to remember to revert, and a forgotten one loads the wrong dump without a word:

```powershell
psql "$env:NEOTMS_DSN" -v ON_ERROR_STOP=1 -v csvdir=D:/lktms-dump -f etl/etl_lktms_01_staging.sql
```

A directory that does not exist fails on the `\cd`, before the schema is touched.

Each filename is a variable too, defaulting to the 2026-12-30 export. Only pass the ones that
changed — in practice the three dated project dumps:

```powershell
psql "$env:NEOTMS_DSN" -v ON_ERROR_STOP=1 -v csvdir=D:/lktms-dump -v csv_prj=PRJTB_MAIN_~20270105.csv -v csv_job=PRJTB_JOB_~20270105.csv -v csv_po=PRJTB_PO_~20270105.csv -f etl/etl_lktms_01_staging.sql
```

The full set is `csv_cus`, `csv_cusmgr`, `csv_tran`, `csv_tranlang`, `csv_prj`, `csv_job`,
`csv_po`.

The dumps must be exported **without a header row** — the first line of every export so far is a
real record, so the `\copy` has no `HEADER` option and stage 1 checks for a header landing in the
data rather than trusting it. They must also be UTF-8; all seven carry a BOM, which stage 1 strips
off the first column of each.

(The path cannot go directly into the `\copy`: `\copy` has its own argument parser and does not
substitute psql variables, failing with `error: :: No such file or directory` — which names neither
the variable nor the path. That is why the directory is handled with `\cd` and why each `\copy`
command is assembled with `\set` and then run as `:cmd_xxx`, which *does* substitute.)

Measured on the 2026-12-21 dump (397,027 rows) against PostgreSQL 17 in a container: **stage 1 about
6 seconds, stage 2 about 7.5 minutes, stage 3 about 25 seconds** including the index rebuild. The
2026-12-30 dump is slightly smaller and adds ~23,000 master rows, which is seconds either way — the
shape of the timing is unchanged. Stage 2 is one
transaction, so nothing is visible until it commits and a count from another session reads 0 the
whole way through — that is correct, not a stall. `psql` also block-buffers its output when it is
not writing to a terminal, so a silent run is not a stalled one either; `SELECT now() - query_start,
query FROM pg_stat_activity WHERE state = 'active'` says which INSERT it is on.

**Use a direct connection, not the pooled one.** Stage 2 holds a seven-minute transaction and sets
`statement_timeout` and `idle_in_transaction_session_timeout` to 0 for the duration; Supabase's
pooled role caps both, and a pooler is entitled to recycle the connection underneath it. On
Supabase that means port 5432, not 6543.

##### Migration day: loading over a rehearsal load

Every INSERT in stage 2 is `ON CONFLICT (code) DO NOTHING`. That is what makes the load re-runnable
after a failure halfway through, and it is also what makes a **second** load over an existing one do
nothing at all. Run stage 2 against a database that still holds the rehearsal load and every row
conflicts, every one is skipped, the counts still look complete, and stage 3 reconciles to the cent
— against the *old* dump. A load that appears to have worked and silently kept three-week-old data
is a worse outcome than one that fails.

Since 2026-12-30 this applies to the masters as well: `customer`, `translator` and their children
conflict on `cus_code` / `tran_code` / their unique constraints exactly the same way.

So the target has to be clean. Two ways, and the first is better if it is available:

**Build it fresh** from `db/001`–`db/004` and load once. Nothing below applies, and there is nothing
to load beforehand — the masters come with the ETL.

**Or roll the rehearsal load back**, with `etl/etl_lktms_04_rollback.sql`. Its section `5b` (added
2026-12-30) removes the migrated customers and translators too — without it a rollback leaves 23,088
master rows behind, and the next load skips every one of them on `ON CONFLICT DO NOTHING`, which is
the same stale-row failure the PO code map exists to prevent. It removes only rows this
ETL created — identified the way stage 2's own collision check identifies them, by `created_at`
being the legacy `reg_dt` rather than a `now()` default — so a project somebody registered through
NEOTMS survives even if it holds a legacy code. It refuses outright if any console-side work
(worksheets, handovers, quotes, billing) hangs off the rows it would remove.

One thing it does **not** refuse: `project_acceptance`. Those rows are reachable only through a
project and `ON DELETE CASCADE`, so they go with it on either path — the ETL's own backfill and any
acceptance a PM gave on a migrated project through the console. That cascade is `db/001`'s and
predates the backfill; it is listed in the rollback's `etl_owned` so a rehearsal load's acceptances
do not push every rollback onto the 22-minute path. To drop only the backfill and keep the load, the
undo at the end of stage 2 does it by `created_by = 'lktms-etl'`.

**Roll back BEFORE re-staging.** The rollback identifies the rows by joining the target against the
dump they came from, so `lktms_stg` has to still hold the **old** dump when it runs. Re-stage first
and a project deleted from LKTMS between the two exports is no longer in staging, so its row is
never matched, never removed — and is then skipped by the new load's `ON CONFLICT`, surviving into
the migrated database as a row that legacy no longer has.

```powershell
psql "$env:NEOTMS_DSN" -v ON_ERROR_STOP=1 -f etl/etl_lktms_04_rollback.sql
```

```powershell
psql "$env:NEOTMS_DSN" -v ON_ERROR_STOP=1 -v csvdir=D:/lktms-dump -f etl/etl_lktms_01_staging.sql
```

Then stage 0, stage 2 and stage 3 as above.

**How long the rollback takes depends on one thing, and it is not the search indexes.** When the
three tables hold nothing but rows this ETL created — the normal case — it uses `TRUNCATE` and
finishes in **under two minutes**, most of which is working out what to remove rather than removing
it. When even one hand-registered project is present it cannot, and falls back to deleting row by
row, which measured **22 minutes** on the full dump. Parking the search
indexes first changes that second number by about 2% (1374 s with them live, 1341 s parked), which
was worth measuring because the opposite is true of the *load* and the guess is natural. What
actually costs the time is referential integrity: seven tables reference `job.job_id` with
`ON DELETE NO ACTION` and no index on their own referencing column, so emptying `job` fires roughly
790,000 constraint checks. `TRUNCATE` fires none of them.

That is also worth knowing outside this file. The same checks run when the console deletes a single
job, and `pm_sheet_cell` holds a row per job per column — once that table is large, the missing index
on `pm_sheet_cell.job_id` makes every job deletion scan all of it.

Do not run stage 0 twice without a stage 3 in between — it records the definitions it is about to drop in
`lktms_stg.dropped_index`, and a second run over already-dropped indexes records nothing while
leaving the first run's list in place. (That list is also why stage 1 drops its own tables one by one
instead of the schema: `DROP SCHEMA lktms_stg CASCADE` would take the only copy of those definitions
with it, and stage 3 would then rebuild nothing and report nothing missing.)

The rollback finishes by `REINDEX`ing the five tables it emptied, and that is the difference
between a reload that takes minutes and one that does not finish. Deleting 397,027 rows leaves the
primary keys and the `UNIQUE` indexes on `prj_code` / `job_code` / `po_code` full of dead entries —
`job` was carrying 43 MB of index for zero live rows — and inserting into a unique index in that
state thrashes on CPU. Measured, the next load's `job` INSERT was still running after 15 minutes
with the search indexes parked and the statistics correct. The `REINDEX` takes under a second,
because the tables are empty when it runs.

Stage 2 `ANALYZE`s `project`, `job` and `purchase_order` as it fills them, inside its own
transaction, and that is load-bearing rather than tidy: each INSERT resolves its parent by joining
the table above, the planner costs those joins from statistics that describe the table as it was
*before* the transaction started, and after a rollback those statistics say zero rows. Measured, the
job INSERT was still running after 15 minutes against a `project` it believed was empty and which
actually held 52,128 rows it had just written itself.

The sequences are deliberately left where stage 3 put them. A sequence that goes backwards hands out
a code an archived row still holds; stage 3 advances them again after the next load, and a gap in the
numbering costs nothing.

##### Why stage 2 takes minutes rather than hours

Two things were measured and fixed, and both are worth knowing before anybody "tidies" this code:

- **The search indexes.** `project`, `job` and `purchase_order` carry 15 full-text indexes between
  them (5 on `project` alone). Maintaining those row by row through a 397,027-row insert is most of
  the load. Stage 0 parks them and stage 3 rebuilds them from the finished tables — the same work,
  done once.
- **Inlinable converters.** A SQL function is folded into the calling query only when its body is a
  single `SELECT` with no `FROM` and no CTE; otherwise every call pays a full executor startup. The
  first version of `lk_date` was CTE-based and cost 88µs per call, and `lk_ts` called it three times
  on top of a five-group `regexp_match` — which PostgreSQL then recomputed at each of the ten
  references to its result, because it flattens single-row subqueries. Measured over 52,128 rows:
  `lk_ts` **41s**, `lk_date` **4.6s**. Rewritten so that everything hot inlines and the timestamp is
  parsed with `split_part` instead of a regex: `lk_ts` **9.2s**, `lk_date` **0.54s**. Stage 2 as a
  whole went from over 40 minutes to 7.5.

  So: if you simplify one of the `lk_*` functions by giving it a CTE or a `FROM`, you will not break
  it, and you will not get an error. You will make the load several times slower. The comments in
  `etl_lktms_01_staging.sql` say which functions must stay inlinable and why.

##### Why separate stages and a staging schema

Because the legacy columns are `nvarchar` and they contain things no stricter type will hold. These
are all real values from the 2026-12-21 dump:

| column | value | what a direct `COPY` into the real table would do |
|---|---|---|
| `COIN_RATE` | `WON` | abort — and it is on 90,146 job rows |
| `PO_COIN_RATE` | `1,289.40` | abort, on the thousands separator |
| `PRJ_EDAY` | `2025-1202` | abort |
| `PRJ_EDAY` | `2026-01-1５` | **load wrong** — that is a full-width `５` |
| `PO_CAT_STOTAL` | `NaN` | **load silently**, because `NaN` is a legal `numeric`, then poison every sum it reaches |
| `INV_DT` | `NULL` | load the four-character string |
| `CUS_MINCOST` | `일반 220단어 4만원…` | abort — the target is `numeric(18,2)` |
| `TRAN_LA_SLANG` | `j1_9` | loads, and is *correct* — a real seeded `LANG` code |

Staging means every row arrives, and a cell that cannot be converted becomes NULL **and gets
reported** instead of killing a 232,000-row insert at row 180,000. It is also the audit trail: after
the load the legacy row is still there beside the NEOTMS one, which is what makes
`SELECT ... WHERE prj_code IN (SELECT prj_code FROM lktms_stg.prjtb_main)` both the register of what
was migrated and the way to undo it. The same holds for the masters —
`lktms_stg.custb_main`, `custb_mgr`, `trantb_main` and `trantb_lang` are the register for
`customer`, `customer_contact`, `translator` and `translator_rate`, and are what stage 4 joins
against to identify the rows to remove.

##### The mappings that are not one-to-one

Everything else is a column copy. These are the ones that required a decision:

- **Currency.** Legacy stores `COIN_000001`; NEOTMS references `currency.coin_code` = `'KRW'`. The
  map is now written out in stage 2 as five literal pairs:

  `COIN_000001` → KRW, `COIN_000002` → USD, `COIN_000003` → EUR, `COIN_000004` → JPY,
  `COIN_000005` → GBP.

  It used to resolve through the data — the `COIN` domain's `code_name` *is* the ISO code, so a join
  from `sys_code` to `currency` produced the pairs with nothing hardcoded. That was the better
  design while the `COIN` rows were load-bearing, and they are not: those `sys_code` rows are to be
  deleted once this load is final, and the join was their last reader. A dropped domain would have
  made the join return zero rows, and the old guard only fired on a *completely* empty map — so six
  currency columns across six tables would have gone silently NULL on every migrated row.

  Stage 2 now checks both directions: every ISO code on the right exists in `currency`, and every
  `COIN_*` value appearing in any of the seven dumps is covered. The dumps use 1, 2, 3 and 5; JPY is
  mapped anyway so a later dump needs no edit.
- **`TRAN_CAT_0`…`TRAN_CAT_6` become one `translator_cat_tool` row, and only for 370 of 3,847
  translators.** The seven legacy columns are the seven fuzzy-match bands of the CAT TOOL 설정 table,
  as percentages of the unit price; the mapping is positional and `db/001` fixes it — `TRAN_CAT_0` →
  `cat_rep` (Repetitions), then `cat_100`, `cat_95`, `cat_85`, `cat_75`, `cat_50`, and `TRAN_CAT_6` →
  `cat_no_match` (normally 100).

  A row of zeros and **no row at all mean different things**, and the difference is money. `db/001`:
  *a translator with no row here gets the console default.* A row of zeros does not fall back to the
  default — it says every band is worth 0% of the unit price, so a PO raised against that translator
  prices the whole job at nothing. 3,477 of the 3,847 legacy rows have all seven columns at 0 or
  blank because the CAT 설정 table was never filled in, and **1,676 of those are marked
  `TRAN_CAT_USE = 'Y'`** — they do use CAT tools, nobody recorded the weights. So a row is written
  only when at least one band is non-zero; for those 370 the zeros *are* meaningful (a 100% match
  paid nothing is the normal arrangement) and load as they stand.

  One of the 370, `TRAN_001073`, reads `(10, 0, 30, 30, 30, 30, 1000)`. A No Match band of 1000%
  violates `ck_translator_cat_weight_range`, which would abort the whole transaction 370 rows in.
  It is **not** silently corrected to 100: the guess is obvious but it is still a guess about what a
  translator gets paid, and a wrong one is invisible afterwards. That translator's weights are
  skipped and logged, so the console default applies until somebody sets them — 369 rows load.
- **`TRAN_FILE_1`…`TRAN_FILE_5` are staged but NOT loaded.** 6,359 attachments, stored as
  `original name$$stored name`. `translator_file.s3_key` is `NOT NULL` and these files are on the
  legacy server's filesystem — nothing has copied them to S3, so loading the rows would create 6,359
  attachment records whose download 404s, which reads as *the file is here* to everyone who opens
  the translator. The columns are staged so the rows can be loaded once the objects exist
  (`split_part(v, '$$', 1)` is the file name, `2` the stored name). These include 신분증 사본 and
  결제정보 — identity documents and payment details; whoever moves them should treat the bucket
  accordingly.
- **`CUS_MGR_SEQ` keeps its legacy string.** NEOTMS mints a contact sequence as a bare number per
  customer, from `max(CASE WHEN cus_mgr_seq ~ '^[0-9]{1,15}$' THEN cus_mgr_seq::bigint END) + 1`.
  That regex cannot see `CUSMGR_000001`, so the legacy values are invisible to it: a new contact on
  a migrated customer gets `1`, and `uq_customer_contact (customer_id, cus_mgr_seq)` still holds
  because `'1'` and `'CUSMGR_000001'` are different strings. This is why the legacy sequence is not
  renumbered — renumbering would collide with the next contact the console creates — and why
  `customer_contact` is the one loaded table with no sequence to advance in stage 3.
- **`CUS_MINCOST` is not a number.** Legacy `nvarchar(30)`, NEOTMS `numeric(18,2)`. Of 4,834 rows
  only 5 are non-blank and only one of those is a number (`1000`); the rest is prose typed into a
  minimum-charge box — `일반 220단어 4만원, 급한 건 220단어 5만원`, `네덜란드/캐나다 / 인보이스 Min. USD 50`,
  `홍콩`, `브라질`. They cannot be loaded and `customer` has no note column to divert them into, so
  they become NULL and all four are written to the reject log with their full text. **That log is
  the only place the wording survives** — read it off before the staging schema is dropped.
- **`CUS_MGR_LANG` does not hold a language.** 80 of 10,373 rows are non-blank and they hold notes:
  `연락은 직통번호가 아닌 휴대폰으로 해달라고 부탁함`, `Expedia 담당`, an email address. The NEOTMS column is
  plain text and `db/001` documents it as a preserved legacy value, so it loads verbatim and nothing
  tries to read a language out of it.
- **`TRAN_DUP` holds 주민등록번호, and is loaded as-is** (decided 2026-12-30). 1,672 of 3,847 rows.
  `db/001` documents this: the column is named for a legacy duplicate-check alias but in practice
  holds the translator's resident registration number — 고유식별정보 under PIPA Art. 24-2. It is loaded
  because `translator.tran_dup` exists for exactly this and no screen works without it. What that
  means, stated plainly so it is not discovered later: **1,672 resident registration numbers land in
  the database as plain text**, they are in `TRANSLATOR_SEARCH_COLUMNS` so the free-text translator
  search runs `LIKE` over them, and they print on the translator list screen. Encryption, masking
  and removing the column from the search index are open decisions that this ETL does not settle.
- **`LANG_000075` has no seed row.** One rate card (`TRAN_002400`) gives it as both source and target
  language. `db/004` seeds 78 `LANG` codes numbered to `LANG_000079`, and 75 is the one number in
  that range it skips — the list is a transcription of the legacy console's own language table, in
  the legacy's `ord` order, and that row was missed. Nothing else in any of the seven dumps uses it.
  Both columns are FKs, so loading the value would abort the transaction; it becomes NULL and is
  logged. It is **not** guessed at — which language `LANG_000075` is cannot be read off anything in
  this repository, because the legacy `sys_code` table was not part of the dump. Look it up in
  LKTMS, add the row to `db/004`, and set the pair from the reject log.
- **`j1_N` language codes are correct — do not "fix" them.** 15 rate cards carry source or target
  languages like `j1_3`, `j1_9`, `j1_12`, which look exactly like form-field ids that leaked into
  the data. They are not: `db/004` seeds thirteen of them as real `LANG` rows (`j1_3` 이집트어, `j1_9`
  갈리시아어, `j1_10` 카탈루냐어, `j1_13` 세르비아어 …) plus `j1_14` under `FIELD`, because the legacy table
  itself holds codes in two shapes. A guard rejecting anything not matching `^LANG_\d{6}$` would
  throw away fifteen correct rate cards.
- **The two 분야 columns cross over, and one changes prefix.** Legacy named them the opposite way
  round from what the names suggest, and NEOTMS named them the way the names suggest:
  `PRJTB_MAIN.PRJ_FIELD2` is the 대분류 — the coarse service line — and becomes `project.prj_field`,
  while `PRJ_FIELD` is the detailed subject area and becomes `project.prj_field2`. Everyone reads
  `FIELD2` as "the more detailed one"; it is not.

  The straight column-for-column copy this started as put each value in the column that resolves
  against the *other* domain, and **nothing failed** — the foreign key is to `sys_code (code)` and
  names no domain, so both rows were accepted. The only symptom was the 분야 and 세부 분야 cells
  printing `FIELD_000004` and `FIELD2_000005` at the reader instead of a name (팀장님 2026-12-23).
  Worth remembering the shape of that bug: an FK that does not constrain the domain will accept any
  code in the table, so a column swap between two code columns is invisible to the database and
  visible only on screen.

  **Only 4,612 of 49,157 projects end up with a 분야, and that is correct.** 44,545 rows have
  `PRJ_FIELD2` blank in the dump itself — the 대분류 box was simply not filled in — and the count of
  loaded 분야 values matches the count of non-blank legacy ones exactly. Every row does have a
  세부 분야, because `PRJ_FIELD` is blank on none of them. A reader checking the mapping by eye tends
  to read that 9% as a broken join; it is not.

  The 대분류 also changes prefix. `PRJCAT` carries that same list now, row for row, so
  `FIELD2_0000NN` → `PRJCAT_0000NN` — the suffix is the identity, verified against all nine distinct
  values in the dump. `db/004_initial_seeding.sql` is what puts that list on those codes (it was
  `db/009_prjcat_relist.sql` before the squash; `db/repair_prjcat_relist.sql` is the version for a
  database created before the correction), and stage 2 checks the *names* before it maps anything.
- **Every other code needs no translation at all.** `FIELD`, `LANG`, `WORK`, `UNIT`, `WORKC`,
  `UPRO`, `NATION`, `GIVE`, `ICTAX`, `PRJSTATE`, `INVRE`, `INVMO`, `PINVO`, `PINMO`, `PSTAT` —
  every distinct value in all seven CSVs resolves against the `db/004` seed, `j1_1`…`j1_14`
  included, with exactly one exception (`LANG_000075`, below). (`j1_14`, 여행업, is seeded under
  `FIELD`, so it is a *detail* value and lands in `prj_field2` with the rest of them — not to be
  confused with the 여행 service line.) The FK columns keep the code; the plain-text status columns
  are resolved to a NEOTMS state name, because those are compared as literals on screen.
- **`PRJ_STATE` → `납품`, except `취소`.** NEOTMS renamed legacy 완료 to 납품. All 52,128 close
  (팀장님 2026-12-21) so nothing lands in the active work lists; the 2 cancelled stay 취소 because
  the margin report and every active view filter on that exact value.
- **`JOB_STATE` → `완료`.** The legacy column is the string `'NULL'` on all 113,040 rows — it was
  never used — so there is nothing to preserve.
- **`PO_STATE` → `po_approved`.** The column itself is gone (removed before the db-file squash; see
  `purchase_order`'s comments in `db/001_schemas.sql`); what it carried that still
  matters is approval, so `PSTAT_000002` becomes `po_approved` and `PO_STATE_DT` becomes
  `po_approved_at`. `po_approved_by` stays NULL: legacy recorded *when* but never *who*, and
  `REG_ID` is whoever created the row — writing that into the approver column would manufacture an
  audit trail, which is worse than an empty one on the column that exists to be audited.
- **`PO_CAT_MID` is the weights vector, not a word count.** The three `$$`-separated vectors are the
  seven CAT bands (`catMath.ts` `CAT_BANDS`), and the arithmetic settles what each one is: words
  `0/47/9/26/21/0/212` against `10/0/30/30/30/30/100` reproduces `PO_CAT_STOTAL`
  `0/0/3/8/6/0/212` exactly, band for band. So the vectors go to `po_cat_detail`
  (`{words, weights}`) and the three scalar columns get new words / 95–50% words / weighted total,
  which is what `001`'s own comment says they hold. The value on 23,359 of those rows,
  `[10,0,30,30,30,30,100]`, is the one `catMath.ts` records as having been a single translator's
  table that was once mistaken for everybody's default.
- **The PO's parent comes from `JOB_CODE`, not from its own `PRJ_CODE`.** 56 purchase orders name a
  `(PRJ_CODE, JOB_CODE)` pair that does not exist, while all 231,859 name a `JOB_CODE` that does —
  legacy's denormalised project code drifted. `job_id` is the real link, so the job wins and the
  project is derived from it.
- **10 `PO_CODE` values are carried by two different purchase orders each.** `001`'s sequence
  banner predicted exactly this: legacy minted codes with `SELECT max + 1` in application code and
  `PRJTB_PO` had no unique constraint, so two PMs saving in the same second got the same code. They
  are not duplicate rows — different jobs, different amounts. NEOTMS declares `po_code` UNIQUE, so
  the first by CSV order keeps the code and the second loads as `…-DUP2`; stage 3 lists all 20.

##### What is expected to be imperfect

Accepted in advance (팀장님 2026-12-21), and each one is counted by stage 3 rather than assumed:

- **Departed staff.** 196 logins are referenced and most no longer have a `staff` row. All four
  staff links resolve the same way — a `LEFT JOIN staff ON staff.mgr_id = <legacy login>`, where the
  legacy login is `PRJ_MGR` / `PRJ_PM` / `JOB_PM` / `PO_PM` (values like `lhk`, `hhj`) — so a login
  with no `staff` row lands as NULL and never as a guess. `staff.mgr_id` is `UNIQUE`, so none of the
  four joins can fan a row out. The legacy name is kept in `prj_mgr_name` / `prj_pm_name` /
  `job_pm_name` / `po_pm_name`, which is what those denormalised columns are for. Stage 3 §2.3b
  lists the departed logins ordered by how much work hangs off each, which is the order in which
  reassigning helps.

  **Registering later does not relink.** Stage 2 section 3 is `ON CONFLICT (prj_code) DO NOTHING`,
  so re-running the ETL does **not** re-resolve `prj_pm_id` on a project that is already loaded —
  measured on 2026-12-31: a `staff` row added after the load left all 259 of that login's projects
  still NULL after a full second run, and they therefore got no acceptance either. Anybody who
  registers on day two gets their legacy work only once `prj_pm_id` is filled in some other way (a
  console reassignment, or by hand); section 9 then picks those projects up on the next run. If most
  of the staff will register *after* migration day, decide how that relink happens before loading —
  the ETL as it stands does not do it.
- **Some jobs and purchase orders are orphaned** — their `PRJ_CODE` is not in the dump (54 POs on the
  2026-12-30 export). `job.project_id` is `NOT NULL`, so those rows are logged and not loaded rather
  than given a fabricated parent: a fabricated parent would put jobs under a project that never
  existed, in the revenue of a customer that never ordered them.
- **3,361 projects name a contact that no longer exists.** Their `CUS_MGR` sequence is not in
  `CUSTB_MGR` at all — legacy had no foreign key between the two, so a contact deleted years ago is
  still named by every project it was on. `project.customer_contact_id` is nullable and 3,345 of the
  3,361 still carry the person's name in `project.cus_mgr_name`, which is what that denormalised
  column is for; the other 16 had no name in legacy either. By contrast `customer_id`, `corp_id` and
  `purchase_order.translator_id` are expected to be **exactly zero** unresolved now that the masters
  load here — anything else means a master section failed, and stage 3 §2.1 says which.
- **Soft-deleted rows load as soft-deleted** — on the 2026-12-30 export, 125 customers and 91
  translators as well as the projects, jobs and POs. Invisible on every screen, history kept. Note
  that legacy allowed a live PO under a deleted job; stage 3 counts those.
- **`STATE = 'N'` loads as `active = false`** — 276 translators. `STATE` and `DEL_YN` are different
  legacy columns and both are carried: `DEL_YN` is deletion, `STATE` is the active/inactive toggle,
  and a blank `STATE` reads as active. Every `STATE` in `CUSTB_MAIN`, `CUSTB_MGR` and `TRANTB_LANG`
  is `'Y'` on this export, so only `translator` has any inactive rows.
- **23 date cells are not dates.** 15 are mechanically repairable (`2025-1202`, a trailing stray
  keystroke, a Korean jamo typed into the field) and are repaired; 8 name a day that does not exist
  (`2026-11-31`, `2025-02-29`) and become NULL, listed by stage 3 §2.5. The ETL does not guess —
  `2025-02-29` could be the 28th or the 1st and inventing either puts a wrong deadline on a real
  delivery record.
- **All legacy work is `LINGUISTICS`.** Legacy forced a source and a target language on every
  project, so there is no other honest reading: non-linguistic work was recorded as a dummy
  한국어 → 한국어 pair with volume 1 and the fee as the unit price. Re-typing one to MICE/IMC drops that
  fabricated pair without touching the money, which stays on `job.job_price_sum` /
  `job_price_ksum` and `purchase_order.po_price_sum` / `po_price_ksum`.

  For the PMs whose work is actually MICE or IMC, `db/manual_convert_jobtype.sql` does it in bulk —
  every job and PO of a given PM's projects, in one transaction, with a dry run first. Note that it
  does **not** by itself put those projects on the IMC/MICE worksheet: that is decided by
  `project.prj_field`, not by `job_type`, and the script keeps the two as separate steps.
- **One `MPJ` project, one `MJB` job, one `MPO` PO.** `next_project_code()` has no branch for `MPJ`,
  so those three load and read fine and nobody can create a second. Left alone deliberately: one row
  is not evidence of a business line.

| `etl_lktms_00_indexes.sql` | **the LKTMS load, optional stage 0.** Parks the PGroonga and GIN indexes on the load targets — the master tables included since 2026-12-30 — and records their definitions. Stage 3 rebuilds them. Skipping it only costs time |
| `etl_lktms_01_staging.sql` | **stage 1.** Lands all seven dumps in the `lktms_stg` schema verbatim, every column `text`, and defines the value converters. Contains `\copy`, so it needs `psql` and will not run in the Supabase SQL editor |
| `etl_lktms_02_transform.sql` | **stage 2.** Maps staging onto `customer` / `customer_contact` / `translator` / `translator_cat_tool` / `translator_rate`, then `project` / `job` / `job_detail_linguistic` / `purchase_order` / `po_detail_linguistic` / `invoice_po`. One transaction, re-runnable, writes a reject log |
| `etl_lktms_03_finalise.sql` | **stage 3.** Rebuilds whatever stage 0 parked, then advances the eight code sequences past the loaded codes — the MANDATORY ETL STEP from `001`'s sequence banner — then prints the reconciliation report |

## Raising the sequence numbers to the levels that are high enough to not cause conflict

SELECT setval('seq_customer_code', 351000);
SELECT setval('seq_invoice_tran_code', 351000);
SELECT setval('seq_job_code', 351000);
SELECT setval('seq_po_code', 351000);
SELECT setval('seq_prepay_code', 351000);
SELECT setval('seq_project_code', 351000);
SELECT setval('seq_project_code_bpj', 351000);
SELECT setval('seq_project_code_jpj', 351000);
SELECT setval('seq_project_code_lpj', 351000);
SELECT setval('seq_project_code_trj', 351000);
SELECT setval('seq_project_code_wpj', 351000);
SELECT setval('seq_translator_code', 351000);

ALTER TABLE staff ALTER COLUMN id RESTART WITH 500;
ALTER TABLE staff_attribute ALTER COLUMN id RESTART WITH 500;

With the ETL, tens of thousands of POs / JOBS / Projects will be filled in.
However, we have created sequences that still remain @ 0 : this means a conflict.
Therefore, raise the #s to the levels that are high enough, so that they won't cause code conflicts.
(This will also allow us to easily distinguish btwn prj's that were created before 2027 and 2026 - the ones that begin with 351xxx are neoTMS-native.)