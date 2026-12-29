# NEOTMS — infrastructure

AWS CDK app for the NEOTMS console and API. One stack, five constructs, deployed to
**ap-northeast-2 (Seoul)**. The database is **not** in AWS: it is a Supabase Postgres project,
reached over the Supavisor connection pooler.

```
CloudFront ──┬── /*      → S3 (private, OAC)        the React console
             └── /api/*  → HTTP API → Lambda        one bundled function, rou3 router
                                        │
                                        ├── Supabase Postgres ── Supavisor :6543 (node-postgres)
                                        ├── DynamoDB                                    sessions
                                        └── S3                            attachments + exports

EventBridge ── rate(5 min) → Lambda                 the exchange-rate fetcher
                                        │
                                        ├── Korea Export-Import Bank open API
                                        └── Supabase Postgres                      fx_rate upsert
```

The second function is the only thing in the stack that is not reached by a caller, and nothing
depends on it: delete it and every screen keeps working on stored KRW figures. See §5.1 and `db/014`.

Three things about this shape drive most of the instructions below:

- **The database is outside AWS, and the only credential is a static password.** The Lambda reads it
  from Secrets Manager at first use. There is no IAM auth and no short-lived credential, so
  **rotation is a manual act somebody has to remember** — see §5.
- **The Lambda is not attached to the VPC, and there is no VPC at all.** Nothing in the stack needs
  one, so there is no NAT Gateway (~$43/month) and no VPC endpoint to pay for. A test asserts that no
  VPC and no RDS resource exists, because re-adding either is a plausible-looking one-line change.
- **The API is a behaviour on the console's own CloudFront distribution**, not a separate hostname.
  That is what keeps the SPA and the API same-origin, which is what keeps the `SameSite=Lax` session
  cookie working. It also means the console carries no backend address at all.

> **If you are coming from the `dev/neotms-a` branch:** that variant runs Aurora Serverless v2 behind
> the RDS Data API. Everything about connections, pooling, the schema bootstrap, report exports and
> the ACU schedule differs here. The application layer above `SqlOps` is unchanged between the two.

---

## 1. Prerequisites

| Requirement | Notes |
|---|---|
| Node.js | Developed on v24. `npm ci` at the repo root, which also installs the CDK CLI locally. |
| AWS credentials | Must be present at **synth** time, not just deploy time — see below. |
| `cdk bootstrap` | Once per account+region. |

```bash
npm ci
npx cdk bootstrap aws://<account-id>/ap-northeast-2
```

Credentials are needed at synth because `infra/NeotmsApp.ts` resolves the account as
`config.account ?? process.env.CDK_DEFAULT_ACCOUNT`, and **neither stage sets `account`** — so it
always comes from your credentials. With none resolved, synth throws:

> No AWS account resolved. Set one in NeotmsConfig, or run with credentials (CDK_DEFAULT_ACCOUNT).

This is deliberate: the stack is **not** environment-agnostic — bucket names carry the account id, so
synth cannot produce a template without knowing it. See the header of `infra/NeotmsApp.ts`.

You also need a **Supabase project** before the database works. Create one, then note two values
from the dashboard's *Connect* dialog (§3 explains why they cannot be derived):

| Value | Where it is | Example |
|---|---|---|
| Project ref | The 20 characters in the dashboard URL | `abcdefghijklmnopqrst` |
| Pooler host | *Connect → Transaction pooler* | `aws-0-ap-northeast-2.pooler.supabase.com` |

Pick the region closest to `ap-northeast-2`. Every request crosses from Lambda to Supabase and back,
so the round trip is in the latency budget of every page in the app.

---

## 2. Stages

| Stage | Flag | Stack name | Resource prefix | Data on destroy |
|---|---|---|---|---|
| `dev` (default) | *(none)* | `NeotmsStack-dev` | `neotms-dev` | destroyed |
| `prod` | `-c stage=prod` | `NeotmsStack` | `neotms` | retained (`protectData: true`) |

An unknown stage throws at synth and lists the valid ones. Both stages are defined in
`infra/config/NeotmsConfig.ts` — that file is the single place configuration lives.

Other per-stage differences worth knowing: `dev` allows `http://localhost:5173` as a CORS origin and
keeps logs 30 days; `prod` allows no extra origins and keeps logs 180 days. `prod` needs no origin
entry for itself, because `NeotmsSite` adds its own distribution URL to the API's allow-list
automatically.

---

## 3. Configuration

### What you edit in the repo

Everything except seven values. Log retention, resource prefixes, mail settings, origins, the pooler
port, the database name and the exchange-rate settings are decisions this repo owns, so changing
them is a reviewed commit in `infra/config/NeotmsConfig.ts` — not a flag somebody typed once.

`bootstrapAuthorityId` belongs to this group and is the one you are most likely to want to change:
it holds `lpx.admin.access`, which lets an LPX superuser log in and bootstrap an empty NEOTMS. Setting
it to `""` removes that path. See §6.1 — and note that it is *not* a `-c` override, so attempting one
is silently ignored.

### What you pass at deploy time

Exactly nine keys may be overridden with `-c key=value`. Five are **registered on the LPX account
system** rather than chosen here; two identify a **Supabase project** that does not exist until
somebody creates it; two put the console on a **hostname of your own**:

```
authClientId   appAuthorityId   oidcIssuer   oidcRedirectUri   oidcPostLogoutRedirectUri
supabaseProjectRef   supabasePoolerHost
domain   acmCertificate
```

Both stages ship the Supabase pair **empty**, and `supabasePoolerHost` is the reason it is an
override rather than a committed value: **the pooler hostname cannot be derived from the region.**
The `aws-0-` / `aws-1-` prefix is assigned per project, so it has to be copied out of the dashboard.
Committing a guess produces an `ENOTFOUND` at runtime, which reads like an outage rather than a
configuration error. Fill them in in `NeotmsConfig.ts` once the projects are permanent.

`prod` also deliberately ships `authClientId`, `oidcRedirectUri` and `oidcPostLogoutRedirectUri`
**empty**, because they depend on a hostname that only exists after the first deploy.
`isAuthConfigComplete()` fails closed, so a prod deploy without them comes up and refuses every login
rather than half-working. `isDatabaseConfigComplete()` does the same for a missing project ref or
pooler host.

```bash
npm run deploy -- \
  -c stage=prod \
  -c supabaseProjectRef=<20-char-project-ref> \
  -c supabasePoolerHost=aws-0-ap-northeast-2.pooler.supabase.com \
  -c authClientId=<client-id-from-LPX> \
  -c oidcRedirectUri=https://<console-host>/auth/callback \
  -c oidcPostLogoutRedirectUri=https://<console-host>/auth/logout
```

##### `domain` and `acmCertificate` — the console's own hostname

Without them the console is served from its `*.cloudfront.net` address and nothing else changes.
With **both**, that hostname becomes an alias on the distribution:

```bash
npm run deploy -- \
  -c stage=prod \
  -c domain=tms.example.com \
  -c acmCertificate=arn:aws:acm:us-east-1:123456789012:certificate/<uuid> \
  -c oidcRedirectUri=https://tms.example.com/auth/callback \
  -c oidcPostLogoutRedirectUri=https://tms.example.com/auth/logout \
  …
```

**The certificate must be in `us-east-1`.** CloudFront reads certificates from that region and no
other, whatever region the rest of the stack is in — and this stack is in `ap-northeast-2`, so the
certificate requested without thinking about it is the wrong one. Synthesis rejects an ARN from
another region by name; without that check CloudFormation fails several minutes into the deploy
saying the certificate "was not found", which reads like a typo or a permissions problem.

**Pass only one of the two and the deploy falls back to cloudfront.net with a warning.** An alias
without a certificate is rejected by CloudFront itself, late and unhelpfully, so it is not offered
as a state.

**The redirect URIs do not move on their own.** They are separate flags, so a deploy that adds the
domain but keeps yesterday's `oidcRedirectUri` produces a console that loads, a sign-in button that
works, an LPX login page that appears — and a callback refused on *LPX's* side, with nothing in this
account's logs. Synthesis warns when the hosts disagree, but only the operator can fix it, because
the value also has to be registered on the LPX OIDC client.

**DNS is yours to create.** The alias makes CloudFront answer for the hostname; nothing sends
traffic there until a record exists. The stack outputs `SiteDnsTarget` — the distribution's own
domain — to point a CNAME at (an ALIAS/ANAME at a zone apex, where CNAME is not legal). No Route 53
record is created here: the zone may not be in this account, and a stack that half-manages somebody
else's DNS is worse than one that manages none of it.

The `*.cloudfront.net` address keeps working afterwards — CloudFront always serves it and there is
no way to switch it off — so it stays on the API's CORS allow-list and the attachment bucket's CORS
rules alongside the custom domain. Dropping it would not make it unreachable; it would make it load
the console and then fail every save and every upload. It is also how to verify a deploy *before*
moving DNS. Links in outgoing mail use the custom domain only.

What is **not** overridable, and why it matters: `poolerPort` is fixed at **6543**, the
transaction-mode port. Session mode (5432 on the pooler) pins a server connection for the whole life
of a client connection, which a Lambda exhausts under load; the direct endpoint, also 5432, resolves
to IPv6 only without the paid add-on, and a Lambda outside a VPC has no IPv6 egress. The price of
6543 is paid in `PostgresUtils.ts`: **no prepared statements and no session state.** Changing the
port means changing that file too, which is why it is not a flag.

Three traps, all real:

- **The three auth values only work as a set.** LPX reports any mismatch between them as an opaque
  `invalid_request`, so overriding one usually means overriding all three.
- **`-c key` with the `=value` forgotten is silently dropped by the CDK CLI.** It arrives as
  `undefined` and the stage default applies. Quiet, but the safe direction — verified against
  aws-cdk 2.1146.
- **A non-string or blank value throws** rather than being written through. A boolean would reach the
  Lambda as the string `"true"`, which is non-empty, so `isAuthConfigComplete()` would pass and then
  every account would be refused.

Note the `--` in `npm run deploy -- -c …`. npm appends the extra arguments to the end of the script,
which is `npm run build:site && cdk deploy`, so they land on `cdk deploy`. Without `--` they are
swallowed by npm.

---

## 4. Deploy

```bash
npm run deploy                      # dev
npm run deploy -- -c stage=prod     # prod (plus the auth overrides above)
```

`npm run deploy` is `npm run build:site && cdk deploy`. **Use it instead of bare `cdk deploy`.**
`cdk deploy` on its own does not build the console, and `NeotmsSite` will then deploy a placeholder
page in place of a working one. It warns (`neotms:site-not-built`) rather than failing, because synth
has to work without a build for the assertion tests to run.

Every `cdk` command type-checks first — `cdk.json` runs the app as
`npx tsc -p tsconfig.app.json && npx tsx infra/NeotmsApp.ts`, so `tsconfig.app.json` is the deploy
gate.

### Outputs

| Output | What it is for |
|---|---|
| `ConsoleUrl` | The console. Register `${ConsoleUrl}/auth/callback` and `/auth/logout` on the LPX OIDC client. Also the value for `NEOTMS_DEV_API_TARGET`. |
| `ApiEndpoint` | The API's direct `execute-api` origin, bypassing CloudFront. `curl` and debugging only — not where the browser talks to it. |
| `DbSecretArn` | The database password's secret. **Deployed as a placeholder** — see §5. |
| `DbPsqlCommand` | A ready-made `psql` invocation with the right host, port, user and database. The password is left to the environment, because a stack output is plaintext. |
| `AttachmentBucketName` | Destination for the legacy attachment migration. |

### The first deploy of a stage is a three-step loop

The console's hostname is an output of the deploy, but the OIDC redirect URIs must be byte-identical
to what LPX has registered — so the first deploy cannot know them:

1. Deploy once with no auth overrides. Login will not work yet; everything else comes up.
2. Take `ConsoleUrl` and register `${ConsoleUrl}/auth/callback` and `${ConsoleUrl}/auth/logout` on the
   LPX OIDC client. Note the client id it issues.
3. Deploy again with `-c authClientId=… -c oidcRedirectUri=… -c oidcPostLogoutRedirectUri=…`.

For `dev` this is already done: the committed defaults point at `http://localhost:5173`, because dev
is driven from the Vite dev server rather than from the deployed console.

Login still will not work after step 3 until the credential is in place (§5) and all three install
files have been applied (§6) — until then the database has no staff rows and the guard has nobody to
let in. `002` seeds the role and the menus and `003` grants them, which is where *logging in* starts
working; **nothing can be created until `002`'s currencies are there** either, and that one fails on
a field nobody touched, reporting a constraint name (§6.2).

---

## 5. Database credential

**The deployed secret is a placeholder. Nothing will connect until you overwrite it.**

CDK cannot generate this password: the authoritative copy lives at Supabase, so anything generated
here would simply be wrong. What gets deployed is a random string of the right shape, and the deploy
is not finished until a human replaces it. Take the project's database password from the Supabase
dashboard (*Project Settings → Database*; reset it there if nobody wrote it down) and:

```bash
# --stack-name is NeotmsStack for prod, NeotmsStack-dev for dev (see §2).
aws secretsmanager put-secret-value \
  --secret-id "$(aws cloudformation describe-stacks --stack-name NeotmsStack \
      --query 'Stacks[0].Outputs[?OutputKey==`DbSecretArn`].OutputValue' --output text)" \
  --secret-string '{"password":"<the-supabase-password>"}'
```

The secret is named `<prefix>/db/supabase` — `neotms/db/supabase` for prod, `neotms-dev/db/supabase`
for dev — so `--secret-id neotms/db/supabase` works just as well if you would rather not pipe ARNs.

The JSON shape matters: the key must be exactly `password`, which is
`NEOTMS_DB_SECRET_PASSWORD_KEY` in `NeotmsSupabase.ts`. A bare string, or any other key, fails at
runtime as an authentication error rather than as a parse error.

No redeploy is needed. `PostgresUtils.ts` discards its connection pool and re-reads the secret when
PostgreSQL answers `28P01`, so a password change takes effect within one request instead of
presenting as a multi-hour intermittent outage.

> **Why `cdk deploy` does not clobber it:** `generateSecretString` is only evaluated when
> CloudFormation *creates or replaces* the secret, so repeated deploys leave the real password alone.
> **Editing that block is an update that regenerates it**, which would look like the database
> suddenly rejecting every request after a deploy that changed nothing visible. Treat it as frozen
> once the stack is live — a test asserts its template is `{}` for exactly this reason.

### ⚠ This is a static credential, and that is a real risk

Be clear about what has been accepted here. The database is on the public internet behind TLS, and
**the only thing protecting it is a long-lived password**:

- There is **no IAM authentication, no SigV4 and no short-lived credential.** Anyone who obtains the
  password has the database — all of it, read and write — until a human changes it.
- **Nothing in this stack will notice.** There is no rotation schedule, no anomaly detection, and no
  audit trail of who read the secret beyond CloudTrail's `GetSecretValue` events.
- Unlike the Aurora variant, **there is no network boundary as a second line of defence.** A leaked
  Aurora password is useless without VPC access; a leaked Supabase password is sufficient on its own,
  from anywhere in the world.
- The realistic leak paths are mundane: the password pasted into a terminal during the bootstrap
  below and left in shell history, a developer's `.env` file, a screenshot in a ticket, or a CI log.

Two mitigations are in place and **neither is sufficient on its own.** The password is never an
environment variable (those are readable by anyone with console access to the function, and changing
one needs a redeploy), and the `28P01` pool reset above makes a rotation cheap to perform.

**Recommendation: rotate this password on a schedule, at least every 90 days, and immediately
whenever anyone who has seen it leaves the team or changes role.** The secret carries a
`RotationPolicy: manual-90-days` tag, which exists solely so the intent is machine-readable and
searchable — Secrets Manager's "Rotation" column says "Disabled" for a secret rotated by hand every
quarter and for one that has never been touched, so the tag is the only trace of the difference.
Rotation is three steps and causes no downtime:

1. Reset the password in the Supabase dashboard.
2. `put-secret-value` with the new one, exactly as above.
3. Nothing else. The next request that hits `28P01` re-reads the secret by itself.

Worth doing properly when there is time: a Secrets Manager rotation Lambda calling the Supabase
Management API would make this automatic, and pinning `caCertPem` in `NeotmsConfig.ts` would add
certificate verification on top of TLS. Both are deliberately deferred, not overlooked.

### 5.1 The exchange-rate API key — the one secret CDK does not create

Unlike the database password there is **no placeholder for this one.** The stack creates no secret
and the deploy does not mention it; `NeotmsFxRate` grants `secretsmanager:GetSecretValue` on an ARN
it *builds* from a name. The reason is that the value is a credential issued to a *person* by a
government service — [the Korea Export-Import Bank open API](https://www.koreaexim.go.kr) — so there
is nothing for CloudFormation to generate and nothing to import without hardcoding the six random
characters Secrets Manager appends to every ARN.

So create it by hand, once per account, before the first FX figure is expected:

```bash
# The name must match config.fx.secretName in NeotmsConfig.ts — `neotms/erapikey` on both stages.
aws secretsmanager create-secret --name neotms/erapikey \
  --description "Korea Export-Import Bank open API key, issued per person" \
  --secret-string '{"exchangeRateApiKey":"<the-key-from-koreaexim>"}'
```

The field name must be exactly `exchangeRateApiKey` (`FX_SECRET_FIELD` in `NeotmsFxSecret.ts`),
though a bare key with no JSON wrapper is also accepted — that is the forgivable paste, it is a
working credential, and refusing it would turn a deployment one command from working into one that
logs a parse error every five minutes.

**Both stages deliberately share this secret**, which is the one place in this repo where `dev` and
`prod` are not isolated. An exchange rate is a fact about a currency, not a property of a
deployment; the access is read-only against a public API; and the alternative is either two keys for
one feed or a dev console whose 원화로 환산 button cannot be tested. `NeotmsFxConfig.secretName`
carries the same argument.

Three things that are **not** failures:

- **The secret missing entirely.** `readFxApiKey` returns null, the fetcher logs
  `ResourceNotFoundException` once every five minutes and writes nothing, and every amount reads
  exactly as it does today — an open position falls back to its stored `job_price_ksum`. A
  half-configured stack is a supported state.
- **`secretName` set to `""` in config.** The IAM grant is then skipped entirely rather than being
  emitted with an ARN ending in `secret:-??????`, which would match every six-character secret name
  in the account. The fetcher logs that it has no key to read.
- **An empty `fx_rate` table.** Same fallback. The figures stay where they were until the first
  quote lands.

The one real failure is `AccessDeniedException` in the fetcher's log group
(`/aws/lambda/<prefix>-fxrate`), which means the secret exists but the grant does not — almost always
a `secretName` in config that does not match the secret's actual name.

---

## 6. Schema bootstrap

The SQL in `db/` must be applied **once per project, in order**, after the first deploy. The database
is `postgres` (Supabase does not create a per-application database; schemas separate concerns) and
the user is `postgres.<project-ref>` — the bare `postgres` is only valid on the direct endpoint,
because Supavisor routes on the tenant encoded in the username.

| Step | File | Contents |
|---|---|---|
| 1 | `001_schemas.sql` | **the structure.** The seven sequences, all 66 tables with their table and column comments, the late foreign keys that cannot be written inline, the two views, the 27 functions, the three triggers. No extensions and no indexes — those moved out on 2026-12-29, see below |
| 2 | `002_extensions_common.sql` | the `extensions` schema, `pg_trgm` for the ASCII identifier and contact columns, and the role-level `statement_timeout` |
| 3 | `002_extensions_pgroonga.sql` **or** `002_extensions_pgbigm.sql` | the Korean-search backend. **Exactly one.** PGroonga is the default and the only one that works on Supabase; pg_bigm needs `shared_preload_libraries`, which Supabase does not expose. Read the pg_bigm header before choosing it — its operator class is documented for `LIKE` and the application emits `ILIKE` |
| 4 | `003_index_common.sql` | 104 indexes that do not depend on the search backend — every btree, the two jsonb GINs and the five trigram ones |
| 5 | `003_index_pgroonga.sql` **or** `003_index_pgbigm.sql` | the 16 Korean-name indexes, over the same 13 columns either way. **Must match step 3.** Installing both pays the write cost twice for nothing |
| 6 | `004_initial_seeding.sql` | **the rows the application will not run without.** The 246 `sys_code` rows, the eight currencies, the thirteen `sys_menu` rows, the eight roles, the fourteen project templates, and the seven `corp` rows — **without which no project can be registered at all** |
| 7 | `005_access_control.sql` | **who may do what.** 199 grants in seven per-role blocks plus `sys_role_grant_all_permissions('NEOTMS_SYSADMIN')` for the superuser's 62 |
| — | `verify_search_pgroonga.sql` / `verify_search_pgbigm.sql` | **asserts the search plan and fails loudly.** Run the one matching step 3 afterwards. Six checks; check 5 is the one that catches an index that exists but is never used |
| — | `repair_code_domains.sql`, `repair_prjcat_relist.sql`, `repair_project_field_domains.sql` | **not part of the install.** One-offs for databases built before a seed correction — on a fresh database all three match no rows. Verified: a database built from steps 1–7 without them holds the same 557 seed rows as one built from the old chain with them |
| — | `etl_taijia_cat_weights.sql` | **run after the LKTMS load, not with the install.** Matches a translator by name, so there is nothing to find until the ETL has created that row |

Steps 1–7 are the whole install, and a database built from scratch today needs all seven in that
order. Nothing before step 4 references an extension, which is why the schema can be created before
the extensions exist and why the backend choice is a deployment decision rather than a rewrite.

**This layout replaced the previous one on 2026-12-29**, which was `001`–`003` plus deltas `004`–`010`.
Two things forced it. The deltas had stopped being optional: `invoice_po`, `translator.tran_give_basis`,
`job.sales_staff_id` and `project.prj_mgr_prev_id` lived only in migration files, so `001` no longer
described a database the application could run against. And the squash before it had already shipped
that failure once — it carried `corp`'s columns and `next_project_code()` across but not `corp`'s data
rows, so a freshly built database could not register a project, and `007_corp_seed.sql` existed only to
put them back.

**That is why this one was verified rather than reviewed.** Two databases were built — one from the old
chain in order, one from the seven steps above — and compared: 1457 structural objects (columns, indexes,
constraints, functions, triggers) and 514 seed rows, **identical, zero drift**. Anything the squash had
dropped would have shown up as a missing row in that diff. If you change these files, do that again.

They replace a chain of fifty-six numbered migrations that built the schema a step at a time; every one
of them had been applied everywhere, so what they recorded was no longer a plan but history — and the
final shape of a table like `purchase_order` could only be worked out by reading nine files in order.
They remain in git history, which is where a question about what the production data went through
belongs. **Comments in `db/` and in the lambdas still cite them by number** (`db/031`, `db/053`); read
those as pointers into that history, not as files to apply.

**They build a new database; they do not migrate an existing one.** Every data migration
those files carried — the backfills, the `po_state` rename, the invoice regrouping, the
분야 reclassification, the two-digit job-group suffix — is deliberately not here, because
on a fresh database it matches nothing, and an `UPDATE` that touches no rows reads as
having run and been fine.

`001` is **not re-runnable, on purpose**, and its header says so: a second run stops on
`relation "currency" already exists`. `CREATE TABLE IF NOT EXISTS` would let the file be
pointed at a database that already has a schema and report success while changing
nothing. `002` and `003` are re-runnable by construction — `ON CONFLICT DO NOTHING`
throughout — because they are the ones an interrupted install needs repeated.

The consolidation was checked by building both chains into throwaway PostgreSQL databases
and diffing a ten-section fingerprint of each: columns, constraints, indexes, sequences,
functions, views, triggers, extensions and both kinds of comment. 882 columns, 312
constraints, 218 indexes, 65 sequences, 2 views, 3 triggers and 410 comments matched
exactly; the 38 differing lines are the comment texts that were deliberately rewritten,
listed in §6.14. The seeded rows were counted on the rebuilt database too — 256
`sys_code`, 8 currencies, 13 menus, 3 roles, 68 permission grants, 14 templates, zero
orphaned code parents.

Every file in `db/` is applicable **as-is**: plain DDL, no placeholders. That matters because the
application's dbops modules write `:name` parameters (rewritten to `$1` by `toPositional` in
`PostgresUtils.ts`), and `psql` and the Supabase SQL editor have no such rewrite — they answer
`42601 syntax error at or near ":"`. If you ever hit that while applying something from `db/`, the
file is wrong, not your invocation. A test now reads every one of these files and fails on a stray
`:name` or a `\`-prefixed `psql` meta-command, so it cannot come back; the two `verify_search_*`
files are the deliberate exceptions, and they are psql-only by name in that test.

Unlike the Aurora variant there is **no runner to write.** The Data API's one-statement-per-call
limit is gone, so `psql` applies each file directly. Use the `DbPsqlCommand` output, which already
has the four values that are easy to get wrong:

```bash
export NEOTMS_DB_PASSWORD='<the-supabase-password>'
PGPASSWORD=$NEOTMS_DB_PASSWORD psql \
  -h aws-0-ap-northeast-2.pooler.supabase.com -p 6543 \
  -U postgres.<project-ref> -d postgres \
  -v ON_ERROR_STOP=1 -f db/001_schemas.sql
```

Then `002`, which needs `001` to have completed, then `003`, which needs `002` (it grants to roles
`002` seeds), then the deltas `004` and `005` in order — both alter tables `001` created, and `005`'s
foreign key needs the `sys_code` rows `002` seeds. Pass `-v ON_ERROR_STOP=1` every time — without it `psql` reports a failed statement and
carries on, so a half-applied schema looks like a successful run.

**None of the base three has a transaction of its own**, deliberately. The Supabase SQL editor wraps
what it is given in its own transaction and rejects a `BEGIN`; a test asserts the absence, so it
cannot come back. On `psql` that means an interrupted `002` or `003` leaves the rows it had reached —
which is exactly why both are re-runnable, and repeating one is the correct response to any doubt.

The deltas `004` and `005` **do** carry `BEGIN`/`COMMIT`, which is the opposite rule and deliberate
too: each one adds a column and its constraint, and a half-applied pair is a column the code writes
to with no foreign key behind it — worse than not having run. Run those two through `psql`, not the
SQL editor; the test that forbids `BEGIN` covers only `001`–`003` for this reason.

None of `001`–`003` is optional, and stopping between them does not raise an error on apply: it
produces a specific, silent symptom later, listed in the table below.

A note on failure messages, since none of them name the field that is wrong: a bad host is
`ENOTFOUND`, a bare `postgres` username is `Tenant or user not found`, and port 5432 on the direct
endpoint simply hangs, because that endpoint is IPv6-only without the paid add-on.

### 6.1 The first login, and the 시스템관리자 role

`001`…`003` create a **correct and completely unusable** database. There are no `staff` rows, so the
guard cannot match any LPX identity to a NEOTMS person and every sign-in is refused with

> This account is not registered as NEOTMS staff. Please contact an administrator.

including the sign-in of the administrator who would have created the staff rows. NEOTMS has no route
that writes one, because staff administration is itself behind the guard. The seed and the grants
(`004` and `005`, which absorbed what `db/006_bootstrap.sql` used to do) are what break that circle,
between them doing two things.

**A default superuser role.** One `sys_role` row, `role_code = 'NEOTMS_SYSADMIN'`, labelled
**시스템관리자**, granted every action on every active menu. The code is namespaced rather than the
obvious `SYSADMIN` because the legacy `SY_ROLE` ids have not been profiled yet and `role_code` is
`UNIQUE` — a collision would not create a second row, it would hand every permission in the system to
whoever already held the legacy role, silently.

It is a **real role with real rows**, not a flag the code special-cases. There is no superuser bypass
anywhere in `hasPermission`, which keeps the property this rewrite exists for: one server-side source
for every permission decision, auditable with a `SELECT`.

`NEOTMS_SYSADMIN`, `PRJ_MGR`, `SALES_MGR` and the codes the ETL carried over from legacy are the only
`role_code` values that mean anything. `PRJ_MGR` and `SALES_MGR` are read in five places —
`NeotmsSheetAccess.ts`, `NeotmsPmSheet.dbops.ts`, `NeotmsAssignable.dbops.ts`,
`frontend/src/shared/sheetKinds.ts` and `frontend/src/apis/billing.api.ts` — so unlike
`NEOTMS_SYSADMIN` they are **not** namespaced: the application wants these exact strings, and a
prefixed near-miss is a role that exists and matches nothing, with nothing logged. The other three
roles `002` seeds (`NEOTMS_HRMGMT`, `NEOTMS_IMC`, `NEOTMS_MICE`) are read by nobody, so they keep the
prefix; dev holds those three under minted codes instead, because they were created on the screen. A role created on the **역할 관리** screen gets a minted one — `ROLE_` plus a UUID, from
`newRoleCode()` — because the column is a surrogate key and the box that used to ask an administrator
to invent one asked them to follow rules they had no reason to know, *permanently*: a Korean label is
refused by the shape rule, and nothing in this system can rename a code once it is stored. What an
administrator types now is the **name**, which is required for the same reason — with a minted code it
is the only thing that tells two roles apart in the assignment dropdown.

**A way in for LPX administrators.** An account holding LPX's own superuser authority
`lpx.admin.access` is allowed past the coarse gate. What happens next depends on whether it has a
staff row at all, and the two cases go through different doors:

- **No row.** It is shown the **sign-up form**, exactly like any other new employee — and the
  submission is approved on the spot. `staff_self_register_bootstrap()` creates the row holding
  시스템관리자 with `view_scope = 'Y'` and `created_by = 'lpx-bootstrap-signup'`; there is nothing to
  wait for and nobody to approve it.

  The form is there rather than a silent mint at first request, which is what this used to do. That
  version never learned the English name that goes on foreign documents, the phone number or the
  position, and it left a row indistinguishable from one a person had filled in. Five fields and one
  button is a small price for a record of who let themselves in.

- **A row that cannot be used** — inactive, or no role. `staff_bootstrap_superuser()` repairs it at
  sign-in, as before, and only its blanks are filled: an explicitly assigned role or a `view_scope`
  of `'N'` is never overwritten. Neither state has a form to offer. An inactive account is
  deliberately never shown one (minting a second row for somebody an administrator switched off
  would hand back the access that was removed), and a row with no role already has a session — the
  waiting screen — so there is nothing to submit.

In practice, **an LPX superuser logs in, fills in five fields, and is an administrator.**

> Both functions are one SQL statement, so each is atomic without a transaction — which matters here
> specifically, because Supavisor's transaction mode hands the connection back at `COMMIT` and a
> read-then-write sequence from the Lambda could be spread across backends. Two administrators
> signing in at the same second cannot produce two staff rows for one person.

**What the application no longer reaches.** `staff_bootstrap_superuser()` has three branches —
repair the subject's own row, adopt an unclaimed legacy row by email, mint a new one — and since the
guard only calls it for a row that EXISTS, the last two are now reachable only by hand, from psql.
That is deliberate, and it costs one thing worth knowing: an administrator whose legacy row arrived
from the ETL inactive or soft-deleted gets a **fresh** row from the sign-up form rather than their
old one adopted, so their history stays under the old `mgr_id` until somebody merges the two. The
alternative was an adopt-by-email branch inside the one write path an unapproved account can reach,
and §6.1 of `db/001_schemas.sql` explains at length why that is refused.

Every bootstrap writes one `console.warn` to CloudWatch beginning `NEOTMS BOOTSTRAP:`, carrying the
identity, the staff row, the role and what was wrong before. **That log is the authoritative audit
record**, because the repair branch leaves no trace in `staff` that is distinguishable from ordinary
use. To review what the door has been used for:

```sql
SELECT s.mgr_id, s.mgr_name, s.mgr_email, r.role_code, s.view_scope, s.active,
       s.created_by, s.created_at, s.updated_at
  FROM staff s
  LEFT JOIN sys_role r ON r.id = s.role_id
 WHERE s.created_by IN ('lpx-bootstrap',          -- minted silently at sign-in
                        'lpx-bootstrap-signup')   -- minted through the sign-up form
    OR r.role_code  = 'NEOTMS_SYSADMIN'           -- superuser, however acquired
 ORDER BY s.created_at;
```

#### ⚠ What this means, stated plainly

**A holder of `lpx.admin.access` cannot be locked out of NEOTMS from inside NEOTMS.** Deactivating
their staff row does not work — the next sign-in repairs it. Revocation is removing the authority on
LPX, or closing the door as below.

It grants nothing that authority did not already confer: its holder can rewrite LPX's authority
tables, including who holds the NEOTMS app authority, so they could already grant themselves access
and be adopted by the ordinary path. This only saves the step. It is deliberately **on in production**
as well as dev, because the failure it prevents — an empty database nobody can log into — is otherwise
recoverable only with the database password and a `psql` client.

**To close it** once real administrators exist, set `bootstrapAuthorityId: ""` for the stage in
`infra/config/NeotmsConfig.ts` and redeploy. The staff rows already created keep working normally.

> ⚠ **Grant the superuser attribute to a real person first.** Holding `lpx.admin.access` is one of
> the two things that make a caller a superuser (the other is the
> `NEOTMS_USER_ATTRIBUTE_SUPERUSER` attribute), and a superuser is the only one who can open
> **역할 관리** — the screen that edits what a role permits. Blanking this setting while nobody holds
> the attribute leaves that screen unreachable by everybody, and no screen can grant the attribute
> because granting it needs the screen. Recovery is then a `psql` session.
>
> Do it in this order: on **사용자 관리**, open a real administrator's 속성 and tick 시스템관리자;
> confirm they can open 역할 관리; then blank `bootstrapAuthorityId`. The by-hand equivalent, if you
> have already closed the door, is the `INSERT` at the foot of §3 in `db/005_access_control.sql`.

It is **not** a `-c` override, on purpose — and the trap is worth knowing: `-c bootstrapAuthorityId=`
is *silently ignored*, not rejected, so a deploy that appears to have closed the door has not.
Removing an administrative bypass should be a reviewed commit, not a flag somebody typed once.

#### Re-run the grant after the ETL

`006` seeds the **six** menus the API currently gates on. The legacy `SY_MENU` has ~48, and grants
written once do not cover menus added later — the symptom is a silent refusal, not an error. So after
anything that adds `sys_menu` rows:

```sql
SELECT sys_role_grant_all_menus('NEOTMS_SYSADMIN');
```

Idempotent, returns the number of menus granted, and safe to run any time.

### 6.2 What the seed actually puts there, and what is quietly broken without each part

The grants get one administrator in. The rest of `002` is what the console assumes about the database
once somebody is in, and those parts share a property worth stating before the detail: **leaving one
out produces no error anywhere a user or an operator would look.** The apply succeeds, the deploy
succeeds (CDK knows nothing about the database's contents), the Lambda starts, and the console loads.
What changes is that one part of the UI is quietly inert, and in each case the natural reading of the
symptom points away from the cause.

The sub-headings below are named for what they seed. They were separate numbered files until the
squash — `007_codes.sql`, `008_admin.sql` and the rest — and the text still names those files where
the reasoning is about why a decision was taken at the time; all of it is one `INSERT` block per
domain in `002` now.

| Part | The only source of | Symptom if it is not there |
|---|---|---|
| `001_schemas.sql` | every table, index, sequence, function, view and trigger | nothing works. The API answers `42P01` on the first query of every screen |
| `002` — the currencies | the eight `currency` rows | **every create in the system fails**, on a field nobody touched, reporting a constraint name |
| `002` — the menus | the thirteen `sys_menu` rows | every screen is unreachable *including for the superuser*, because the permission system is per menu, and the sidebar is built from this table |
| `002` — the codes | the 256 `sys_code` rows | every dropdown on the project, job, PO, customer and translator forms is empty and `GET /api/v0/codes` answers `200 []`. A project still saves, so this is only noticed by somebody looking for a 분야 that is not there. **A job does not**: `job_type` is a NOT NULL foreign key onto `sys_code`, so a missing JOBTYPE row is a save that fails naming `job_job_type_fkey` |
| `002` — the roles | the eight `sys_role` rows | nothing to grant to, so `003` grants nothing and every screen answers 403 for everybody. A role whose code is *almost* right fails the same way and more quietly: the grant's `SELECT` matches no rows, so the role exists holding nothing |
| `002` — the templates | the fourteen `project_template` rows | 템플릿으로 프로젝트 만들기 offers an empty list. Nothing else changes; every other way of creating a project still works |
| `005_access_control.sql` | the 199 rows of `sys_role_permission` | every screen answers 403, for everybody. The deployed application asks `sys_role_permission` what a role may do; with no rows the answer is "nothing", and the message blames the role |
| `001_schemas.sql` (`invoice_po`) | the invoice/발주 junction table | the screens that write them fail on `42703`, naming a column the user has never heard of |
| `001_schemas.sql` (`tran_give_basis`) | `translator.tran_give_basis` | **saving any translator fails** — the write list includes the column unconditionally, so this is not limited to people who set 지급 기준. `42703` on a field the form does not name |
| `etl_taijia_cat_weights.sql` | one translator's CAT discount weights | that account's purchase orders price at the schema default weights rather than the ones it was quoted on. **Run it after the LKTMS load** — before it there is no translator row to match |

`004` and `005` are written `IF NOT EXISTS` / guarded by `pg_constraint` lookups throughout, so
re-applying either is harmless as well. `002` and `003` are `ON CONFLICT DO NOTHING` throughout, so
re-applying either is harmless and
applying one to a database that already has some of these rows adds only what is missing. `001` is
not: see §6 for why that is deliberate.

**What used to be the loud half of this section is now unmissable.** Eleven of the fifty-six
migrations added or moved a column the application selects by name — `job.job_type`,
`job_detail_linguistic`, `po.po_approved`, `fx_rate_latest`, the thirteen pricing columns that moved
off `job` and `purchase_order` — and forgetting one of those files meant four of the six business
screens answering `42703` or `42P01` behind a blank page. There is nothing left to forget: `001`
either applied or it did not.

**One consequence of those moves survives the squash and belongs to the ETL, not to this install.**
The two linguistic detail tables are where the language pair and the per-unit pricing live:
`job_slang`, `job_elang`, `job_volume`, `unit_code`, `job_price_sel`, `job_price`, `job_price_dis`
and their PO counterparts are columns of `job_detail_linguistic` / `po_detail_linguistic`, not of
`job` / `purchase_order`. **The external LKTMS ETL must write them there.** What it must NOT move is
the money: `job_price_sum`, `job_price_ksum`, `po_price_sum` and `po_price_ksum` stay on the parent,
because a KRW total means the same thing on all three 업무 구분 and the margin report, both list
sorts and the project rollup all read it there.

Legacy non-linguistic work was recorded as a linguistics job with a dummy 한국어 → 한국어 pair, a
volume of 1 and the whole fee as the unit price. Those rows load correctly as they are. Re-typing one
to MICE or IMC through the console drops its linguistic detail row — the fabricated pair and the
`1 단어수` go with it — while the total stays untouched on the parent, so the cleanup cannot
introduce a transcription error into the one number the margin report reads.

The two dashboards hold the two menu ids that are **granted per person** — a 영업담당자 holds
`DASHBOARD_SALES`, a PM holds `DASHBOARD_PM`, and whoever runs the system holds both — assigned on
사용자 관리 after `003` has been applied. `003` grants the bootstrap superuser only; it deliberately
does not hand both dashboards to every role, because that would undo the split on the way in.

> **The sections below are written against the migrations as they were applied**, and
> name them by their old numbers. All fifty-six are consolidated now — `001_schemas.sql`,
> `004_initial_seeding.sql` and `005_access_control.sql` carry everything they did — but
> the reasoning is why the schema has the shape it has, and that has not changed. Read
> them for the argument, not for a file to run. Where a count or a code value below
> differs from what the database actually holds, the seed is right and the paragraph is
> history: `002` was reseeded from the production code list (§6.14).

#### `007_codes.sql` — the dropdowns

`sys_code` is self-referencing: `code_parent` points at another row's `code`, so a domain row must
exist before anything can belong to it. That is why the seed inserts the domains first, then one block
per domain, in that order and in one file — a domain showing zero children means a later block ran
without an earlier one.

**A domain row is defined by `code_parent IS NULL`**, and that is a contract, not a convention.
`MaintenanceView.tsx` builds the tabs of 각종 코드 및 변수 관리 from
`items.filter((row) => row.codeParent === null)` and drops every code whose parent is not one of them
into a 분류 없음 tab; `001`'s own `COMMENT` on the column says "NULL for a top-level domain row".

> **The 2026-12-21 regression, because it is the shape of the next one.** The production export does
> not store the domains that way — in the live system all twenty-two hang off a row called
> `SYCD_000001` ('코드') — and the squash loaded it verbatim. The seed then had four rows with a NULL
> parent (`SYCD_000001`, `JOBTYPE`, `JOBCAT`, `PRJCAT`), and **209 of the 255 codes landed in 분류
> 없음**: WORK, UNIT, UPRO, FIELD and WORKC stopped being 분류 at all. Nothing else broke, which is
> why nothing caught it — the dropdowns filter on `codeParent === <domain>` and every child's parent
> was correct, so only the maintenance screen was wrong. The seed now parents the twenty-two to NULL
> and does not insert `SYCD_000001`; a test in `neotms.test.ts` parses the seed and asserts both rules.
>
> **Re-running `002` does not repair a database that was built from the broken seed** — every
> statement is `ON CONFLICT (code) DO NOTHING`, so the existing rows keep the parent they were
> inserted with. `db/repair_code_domains.sql` is the one-off `UPDATE`/`DELETE` for that, and it is
> idempotent; a database built from the current `002` does not need it.

> Counts in this sub-section are the ones `007_codes.sql` seeded. The current figures, from the
> production code list, are **FIELD 12, LANG 90, UPRO 10, WORK 8, UNIT 7, WORKC 3** and twenty-two
> domain rows, plus the three domains NEOTMS invented (JOBTYPE 3, JOBCAT 9, PRJCAT 9).

Expected after `007_codes.sql`: **FIELD 18, LANG 17, UPRO 11, WORK 6, UNIT 5**, plus the 5 domain rows. The
file's section 4 prints exactly that, and also prints the `WORK` and `UNIT` code lists, because those
two must agree **by string** with `frontend/src/apis/neotms.codes.ts` — the console renders a stored
`work_type` by looking it up in that constant, so a code that exists in the database and not in the
constant renders as blank rather than as itself. Eyeball them; `번역 감수 편집 DTP 감리 기타` and
`단어 글자 매 시간 건`.

One thing the `FIELD` block's name no longer says: those eighteen are the **detailed** subject fields,
and on the project form they fill 세부 분야 rather than 분야. The coarse list 분야 reads is `PRJCAT`,
seeded by `016` — see that file's section below for why the eighteen stay here (a customer's 분야 and a
translator's 가능 분야 read this list too, and `sys_code.code` is unique across the whole table, so a
value cannot sit in two domains at once).

The file's section 3 also rewrites the `COMMENT ON COLUMN` of `customer.cus_upro` and
`translator.tran_upro`, which is the one part of it that is not seeding. The old comments described
those columns as a grade or rate tier. They are not: `UPRO` is 사용 프로그램, the CAT tool, and the
column holds the string `Trados`. A wrong comment on a column that *looks* like it selects a rate
band is worse than no comment — the next person designs a pricing rule on top of it. (The comment
said the column "holds the string `Trados`"; since the 2026-12-21 code rename it holds
`UPRO_000003`, and 'Trados2014' is its `code_name` — see §"Codes are identifiers, names are what
people read" below.) The comments are
restated here rather than only fixed in `002_tables.sql`, because an existing database never re-reads
`002`.

While on that column: `cus_upro` is **retained but no longer written by the application.** The
customer registration screen dropped the field — most of this company's clients do not send
translation work and have no answer to give — so it is gone from the write schema, the dbops and the
UI, and the column stays only as the ETL's landing place for legacy values. `translator.tran_upro` is
the live one, and it matters for dispatch rather than for pricing: a Trados package sent to somebody
who does not run Trados comes back unopened.

The reason an empty dropdown is worse than an error: the request succeeds. `GET /api/v0/codes` is the
one `anyStaff` route, it reads whatever is in the table, and an empty table is a legitimate answer —
there is nothing for it to fail on. So a form with no 분야 options looks to the user like a field that
is simply optional, and they save a project without one. The data is then wrong in a way no validation
will ever flag.

#### Codes are identifiers, names are what people read

`sys_code.code` is the value every foreign key stores; `sys_code.code_name` is the text a person
reads. Those two were the **same string** for most of this project's life, because the seed wrote the
Korean name into the code column (`code = '한국어'`, `code_name = '한국어'`). Renaming the codes to
`<DOMAIN>_0000NN` on 2026-12-21 — which is what the production code list actually uses, and what the
유지보수 screen now shows — broke that coincidence, and with it **seventeen places that had been
printing the stored value straight onto the screen**: the translator list, the job tables, the PM
sheet, the purchase order sent to the translator, the quote sent to the customer, the 의뢰 mail
subject, the handover mail the server composes, and the language-pair axis of the margin report.

The rename did not cause those; it **exposed** them. The fix is one resolver, `codeText()` in
`frontend/src/apis/neotms.codes.ts`, reached from React as `useCodeText()`:

```ts
const names = useCodeText()
names.name('LANG_000001')                       // '한국어'
names.eng('LANG_000001')                        // 'KOR'  — eng → ko → the code
names.pair(job.jobSlang, job.jobElang)          // '한국어 → 영어'
```

Four things about it are deliberate and have tests of their own in `test/neotms.codelabels.test.ts`:

- **It takes no domain.** `sys_code.code` is UNIQUE across the whole table, so the code alone
  identifies the row. Requiring the caller to name the domain adds a way to *fail* to resolve, and
  what lands on the screen when resolution fails is the code itself — the thing being prevented.
- **An unresolved code resolves to the code, never to blank.** A blank cell reads as "no value", but
  the value is there and only its name is missing; mixing the two gets a correct value overwritten by
  somebody tidying up an apparently empty field.
- **The print documents take it as a prop, not a hook.** `downloadPos.tsx` renders `PoPrintDoc` into
  a detached `createRoot` tree to turn it into a PDF, and that tree has no `QueryClientProvider` — a
  hook inside the document throws on the download path only, where nobody is looking.
- **Keys and sort values keep the raw code.** `quoteModel.jobKey` decides "has this job changed since
  the quote was issued" by comparing against stored data; the PM sheet's 업무 column feeds
  `TaskMenu`'s "currently selected" check, which matches codes. Resolve those and renaming a code in
  유지보수 marks every old quote as changed and empties the task menu's selection.

Two places resolve in **SQL** rather than in the client, for reasons that do not generalise: the
handover mail (`NeotmsHandover.dbops.ts`, `NeotmsJobHandover.ts`) because two queries feed one mail
whose composer is a pure function with no database access, and `job_handover.snapshot`
(`NeotmsPmSheet.dbops.ts`) because that JSON is **frozen at handover time** — a code stored there is a
code forever, since no later fix reaches a row already written. Old snapshots do hold codes, so the
first re-handover after this change marks workCode/lang as changed once; that is a one-time yellow
highlight on the 인계 sheet and nothing more.

#### `008_admin.sql` — the administrative menus, and why the grant is in the file

Two rows: `MAINTENANCE` / 유지보수 / `ord_no 7` and `STAFF` / 사용자 관리 / `ord_no 8`, both flat
(`menu_depth 1`, `menu_parent NULL`) like the six from `006`.

Permissions are granted **on `sys_menu` rows**, which makes a missing row doubly invisible:
`GET /api/v0/me` returns one entry per active row, so the sidebar omits the menu, *and* every route
gated on it answers 403. There is no state in which the screen exists but is refused — it does not
exist.

The file ends with `SELECT sys_role_grant_all_menus('NEOTMS_SYSADMIN')`, and that line is not
decoration. It is the rule from the end of §6.1 applied to this file itself: grants written in `006`
do not cover menus inserted in `008`. Without it the bootstrap superuser gets the worst of both —
`sys_menu` has the rows so the sidebar *shows* 유지보수 and 사용자 관리, `sys_role_auth` does not so
every request either screen makes answers 403. Two menus that are visible and entirely dead.

**`008` is also a prerequisite for `009` being useful**, which is easy to miss because the two files
look unrelated. 사용자 관리 is the only screen where a sign-up request is approved. Apply `009` without
`008` and requests accumulate in `staff` with `role_id` NULL and nobody with a way to act on them —
every applicant sits on the waiting notice indefinitely, and the administrator has no screen to
discover that they are waiting.

#### `009_selfservice.sql` — self-registration, and the 500 nobody can diagnose

One function, `staff_self_register(p_lpx_sub, p_name, p_name_eng, p_email, p_phone, p_position, p_ip)`.
It is the only writer in the system that creates a `staff` row NEOTMS itself did not approve, and it
writes `role_id` NULL deliberately: that is what makes the row a **request** rather than an account.
The permission matrix for a NULL role is empty, so every menu-gated route refuses exactly as it did
before the row existed. The single thing that changes is `GET /api/v0/me`, which starts answering
`registration: "pending"` instead of `"unregistered"`.

**This file is the one with a real trap, and it is the sharpest in `db/`:**

The sign-up form is driven entirely by `/api/v0/me`, which needs no function — it reports
`"unregistered"` from the absence of a `staff` row. So without `009` the console happily shows a new
employee the form, prefilled from their LPX profile, and they fill it in and submit. `POST
/api/v0/registration` then answers **500** with the generic body, and the actual cause

> `42883 function staff_self_register(text, text, text, text, text, text, text) does not exist`

appears **only in the Lambda's CloudWatch log**. From the outside this is a form that refuses to
submit and will not say why — and the first diagnosis anybody reaches for is the form, the browser, or
the user's permissions, none of which is wrong. It is a missing migration, and nothing on screen says
so. Confirm the function is there before anybody is told to sign up:

```sql
SELECT p.oid::regprocedure AS signature
  FROM pg_proc p
 WHERE p.proname = 'staff_self_register';
```

**Expect exactly one row**, reading
`staff_self_register(text,text,text,text,text,text,text)`. Zero rows is the 500 above. *Two* rows is
the subtler failure and the reason this query asks for the signature rather than a count: the
application sends every parameter **untyped** (transaction mode forbids prepared statements, so there
is no parse step to infer from), which means PostgreSQL resolves the call by name and arity alone and
**cannot choose between two overloads of the same arity.** The symptom is
`42725 function staff_self_register(unknown, …) is not unique` — a different error, the same
log-only invisibility, and it means an earlier edit changed the argument list and left the old
version behind. `DROP FUNCTION` the one that does not match, by its full signature.

This is also why every argument is cast at the call site — `:sub::text`, `:name::text`, … in
`StaffSelfRegisterOps` — and why the file's own `COMMENT ON FUNCTION` names the seven-`text`
signature. The casts pin which function is meant.

#### The three registration states

Worth knowing as a set, because they are what `006`…`009` together produce, and two of the three are
screens rather than application:

| `/api/v0/me` says | In the database | What the user sees |
|---|---|---|
| `unregistered` | no `staff` row carries this OIDC subject, and no unclaimed row matched by email | the sign-up form, prefilled from LPX `/userInfo` |
| `pending` | a `staff` row exists with `role_id` NULL | the waiting notice |
| `active` | a `staff` row with a role | the console |

A **deactivated** account is deliberately not in this table. `active = false` makes `/api/v0/me`
itself answer 403, so it surfaces as an error screen carrying the server's wording rather than as a
registration state — the distinction matters because the one thing a deactivated person must not be
shown is a sign-up form, which would invite them to re-apply past a decision somebody made.

**Approval is a human opening 사용자 관리 and assigning a role. Nothing else moves `pending`
forward.** NEOTMS sends no mail, so the pending request sorting to the top of that list is the entire
notification mechanism. That is also why the waiting screen has no refresh button: the profile is
held with a 10-minute `staleTime` and refetched when the tab regains focus, so approval takes effect
on its own, and a button would invite somebody to press it repeatedly at a state only another person
can change.

#### The currencies — the seed whose absence breaks every create

The same wall `007` tore down, standing one table over, and the most expensive of the four to skip.

`currency` is a lookup table with one row per currency, keyed on `coin_code` — and `coin_code`, not
`id`, is what **ten columns across nine tables** reference with `ON DELETE RESTRICT`:

| | |
|---|---|
| `customer.cus_coin` | `translator.tran_coin` |
| `customer_rate.cus_co_coin` | `translator_rate.tran_la_coin` |
| `project.coin_code` | `invoice_customer.coin_code` |
| `job.coin_code` | `invoice_customer_payment.coin_code` |
| `purchase_order.po_coin_code` | `invoice_translator.coin_code` |

Nothing in `001`…`009` ever put a row in it, which is why this file exists.

**Why this is worse than the empty `sys_code` that `007` fixed.** Every `sys_code` column is
something a user *chooses*, so an empty parent table produced an empty dropdown — visibly nothing to
pick, and a warning under it saying so (`CodeSelect`). Currency is **defaulted**: all five
registration forms open with `'KRW'` already selected (`?? 'KRW'` in `CustomerFormModal`,
`JobFormModal`, `ProjectFormModal`, `PurchaseOrderFormModal`, `TranslatorFormModal`) and send it
whether or not anybody touched the field. So the symptom was not "fill this in and it still won't
save". It was

> **every create in the system failed, on a field nobody touched, naming a constraint instead of a
> field.**

```
ERROR:  insert or update on table "customer" violates foreign key constraint "customer_cus_coin_fkey"
DETAIL:  Key (cus_coin)=(KRW) is not present in table "currency".
```

On screen that is "저장에 실패했습니다" with no indication of which box was wrong — and since the
request body does carry Korean strings in other fields (`cus_field` holds `'의학·제약'`, which *reads*
like a display label and is in fact the code: for the FIELD domain `007` seeds `code = code_name`),
the field a reader suspects first is innocent. If you are looking at a failing create, check this
table before reading any frontend code.

**The invariant.** Every currency the console can submit must exist here. There is no `GET` endpoint
for currencies — unlike `sys_code`, the list is hardcoded in `frontend/src/apis/neotms.codes.ts` as
`COIN_CODES`, and the rate fetcher's copy is `CURRENCY_CODES` in
`lambdas/neotms/nodejs/neotms/NeotmsCurrency.ts` — so the three are a matched set, and the seed is
exactly their seven values: `KRW` `USD` `EUR` `JPY` `CNH` `GBP` `HKD`. Tests assert the agreement in
both directions, that the fetcher and the console offer the same list, and that no form defaults to a
currency the seed lacks, because the failure mode of drift is a dropdown that offers a value which
cannot be saved. Adding more rows here is harmless but invisible (nothing reads the table to build a
dropdown); adding fewer breaks a save.

**Why the fetcher's list is a constant and not `SELECT coin_code FROM currency`.** It was that query,
on the reasonable-sounding ground that this table already *is* the list of what the console can
submit. The hole: `currency` is also an **ETL target**, and legacy `COINTB_MAIN` is `nvarchar(20)`
with nothing constraining its contents — so a house code, a typo or a blank-padded duplicate loaded
out of it became, silently, a currency the fetcher asked the Korea Export-Import Bank about, and then
warned about (`the upstream quotes no rate for: …`) on every one of its 288 daily runs. Which
currencies the business trades in is a decision people make and review; it is not a fact to be
discovered from whatever happens to be in a lookup table.

**`CNH`, not `CNY`.** The bank quotes the **offshore** yuan — its `cur_unit` is `CNH` and `CNY` is
absent from the upstream table altogether — so a job denominated in `CNY` could never receive a live
rate. It is also the correct answer on the business facts rather than merely the available one: a
Chinese customer pays this company by international transfer into a Korean account, not through a
domestic Chinese service, and that settles offshore.

`CNY` is therefore **retired, not deleted**. It stays seeded because it may already be a *parent* row
— `coin_code` is referenced `ON DELETE RESTRICT` ten times over, so on any database holding a legacy
`CNY` job the `DELETE` would simply fail — but it is absent from `COIN_CODES`. Three consequences,
all wanted: no new row can be booked in it, an existing one renders as `CNY (등록되지 않은 값)`
rather than snapping the field to `KRW` (`codeOptions`), and the fetcher stops asking for a quote
that never existed. Such a position reports its stored `*_price_ksum`, which is the same figure it
reported before this change, and the "currencies in use with no quote" query at the foot of
`db/014_fx_rates.sql` is where it surfaces.

`ON CONFLICT (coin_code) DO NOTHING`, never `DO UPDATE`: a pre-existing `USD` came from the ETL and
carries the company's own wording in `coin_name`, and a re-runnable seed must not quietly relabel
migrated data to match a guess. Rows the file did not create are marked by `created_by` being
anything other than `'seed-010'` — after the ETL that is the list of legacy house codes from
`COINTB_MAIN`, and any of them users should be able to pick needs adding to `COIN_CODES` too.

The file's section 2 prints the eight rows, then the check that actually matters:

```sql
SELECT c.code AS console_offers_but_db_lacks
  FROM (VALUES ('KRW'), ('USD'), ('EUR'), ('JPY'), ('CNH'), ('GBP'), ('HKD')) AS c(code)
 WHERE NOT EXISTS (SELECT 1 FROM currency cur WHERE cur.coin_code = c.code);
```

**Expect zero rows.** Anything it returns is selectable in the UI and unsaveable in the database, and
a count below seven means the file was not applied in full — which is harder to recognise than the
original fault, because then saving only fails for whoever picks the missing currency. **On a
database seeded before `CNH`, `GBP` and `HKD` were added, this query returns those three until `010`
is re-applied** — `ON CONFLICT DO NOTHING` makes the re-apply add exactly them and touch nothing
else.

#### `014_fx_rates.sql` — the view every KRW figure reads through

What changed is not a feature so much as the meaning of one column. `job.coin_rate` used to be "the
적용 환율 somebody typed into the form"; it is now **"has this been exchanged, and at what rate"** —
a settlement flag with a value attached:

| Row | Position | Its KRW figure |
|---|---|---|
| `coin_code = 'KRW'` (or NULL) | — | `job_price_sum`. Frozen by its currency |
| non-KRW, `coin_rate IS NOT NULL` | **SETTLED** | the stored `job_price_ksum`, frozen — possibly hand-adjusted after a negotiation, possibly already invoiced |
| non-KRW, `coin_rate IS NULL` | **OPEN** | `job_price_sum` × today's rate, computed when the query runs and never stored |

`purchase_order.po_coin_rate` / `po_price_ksum` are identical. The console's 원화로 환산 button does
not set a flag or add a column — it rewrites the row into the first case (`coin_code` → `KRW`,
`job_price_sum` → the converted amount, `coin_rate` → 1). **Exchanging and freezing are one act**,
which is why this model needs no extra state to represent, and why a report re-run three years later
still reproduces the figure that was invoiced.

Two consequences worth knowing before you apply it:

- **The view is not capped by age, deliberately.** The upstream publishes once per business day, so
  Friday's quote is the correct answer on a Monday morning, and a month-old quote left behind by a
  fetcher that has been failing unnoticed is still a better answer than NULL. Staleness is handled by
  *showing* it — `effective_date` is in the view, the API hands it to the console, and the console
  prints it beside the converted amount. The staleness `SELECT` at the foot of the file is the thing
  to run when a figure looks wrong; more than about four days is a dead fetcher rather than a long
  weekend.
- **Section 2 is a correctness fix for legacy rows only.** A legacy `nvarchar COIN_RATE` holding `''`
  or `'-'` arrives as NULL, so such a row would start *floating* the moment the view goes live —
  silently restating a figure that has already been invoiced. The backfill derives the rate the row
  was actually converted at (`ksum / sum`, which is not an estimate: it *is* the rate that produced
  `ksum`) and writes it down. No reported figure changes; the figure merely stops being able to
  change later. Rows entered through this console already satisfy the invariant, and a row with no
  `ksum` at all is left alone, because it is genuinely unconverted and *should* float.

**Nothing in `db/` ever puts a row in `fx_rate`.** That is the scheduled rate-fetcher Lambda
(`lambdas/neotms/nodejs/fxrate.ts`), reached by an EventBridge rule every five minutes and reading
the Korea Export-Import Bank open API with a key held in Secrets Manager under the name in
`NeotmsFxConfig.secretName`. An empty `fx_rate` is **not** an outage: an open position falls back to
its stored `job_price_ksum`, so every screen keeps showing the figures it showed yesterday until the
first quote lands. That fallback is what makes it safe to apply `014` and deploy the API before the
secret has a key in it.

The ETL note from §6.2 applies here too, in reverse: the ETL must keep writing `job_price_ksum` and
`job_price_sum` as it always has, and should **not** start writing `coin_rate` as 1 to "normalise"
rows — that would mark unexchanged foreign-currency work as settled and freeze it at whatever rate
happened to be stored.

#### `015_payment.sql` — the approval gate, and the invoice that spans several POs

Two facts the system could not record before. **Approval** was expressible only as the difference
between the 발주 and 수락 states, which conflates how far the work has got with whether anybody
senior signed off the money — and a PO in progress on a sign-off nobody gave is precisely the case an
approval gate exists to prevent, so it is precisely the case one state column cannot represent. It is
now `po_approved` plus the two columns that make it auditable, `po_approved_at` and `po_approved_by`.
**The invoice** could not be recorded at all: `invoice_translator` has sat in the schema unused since
`002` created it as an ETL target. One invoice covers *several* POs for one translator — that is what
the printed LIST OF INVOICE form shows, and it is why the invoice cannot be a set of columns on a PO,
which has nowhere to put an identity and a total that span several rows.

So the states become what they should always have been — how far the work has got, and nothing else:

```
미승인 → 진행 → 납품 → 완료            (plus 취소, off to one side)
```

Approval is a column beside that ladder, not a rung on it, and it is gated on its own `PAYMENT` menu
rather than on `PURCHASE_ORDER`: issuing a PO is a PM's daily work, approving the money on one is not,
and under a shared menu id every PM who can raise a PO could approve their own. A separate id makes
"who may approve" a grant in `sys_role_auth` — assignable and revocable on 사용자 관리 without a
deploy, which matters here because who holds that authority is still being decided. `015` grants the
bootstrap superuser only, deliberately.

The file is idempotent throughout, and three of its sections are written so that **re-running it is
the fix** for the things an ETL load disturbs:

- **(Superseded by `db/053_remove_po_state.sql`, 2026-12-18: `po_state` / `po_state_dt` no longer exist — a PO carries only `po_approved` and `po_money_state`. The ETL must not write `po_state` any more, and re-running `015` after 053 would fail on the sections that touch that column.)** The ETL had to stop writing `발주` and `수락` into `po_state`, and write `미승인` and `진행`. The
  column is unconstrained text by design, so an old value does not fail — it simply never matches the
  screen's filters. Section 5's two `UPDATE`s correct whatever is there, and report `UPDATE 0` once
  there is nothing left to correct, so re-running `015` after a load is enough.
- **`seq_invoice_tran_code` must be advanced past the loaded `INV_TRAN_CODE` values**, the same
  mandatory step `005_code_sequences.sql` describes for the other five code sequences. Section 7's
  `setval` does it from the data, so again: re-run `015` after the ETL, not before.
- **The ETL keeps writing `inv_code`** — text, no FK, because legacy rows reference invoices that were
  later deleted. Section 6 fills `invoice_translator_id` in from it wherever the code matches a live
  invoice, and leaves it NULL where it does not. The id is what new invoices group by and therefore
  what a printed document totals; the code is the denormalised copy, the same pairing as `po_pm_id`
  with `po_pm_name`.

What the ETL must **not** change is where the money lives. `inv_sum` / `inv_tax` on the invoice are
what was *printed and sent* — a document is a record of what was claimed, not a live query — while
`po_money_state`, `po_money_day` and `po_money_price` on the PO remain the single source of truth for
what has actually been *paid*. Nothing in the application reads payment status off the invoice.

One verification query is worth running by hand even on a clean apply, because it is the one `015`
deliberately does **not** fix (§11c of the file):

```sql
SELECT id, po_code, po_state, po_money_state, po_price_ksum, po_money_price
  FROM purchase_order
 WHERE NOT deleted AND po_state = '완료' AND po_money_state IS DISTINCT FROM '정산완료';
```

Expect rows: legacy POs closed under the old reading of 완료, which now means **paid in full**.
Whether a given one of them was really paid is a question for the accounts, not for a guess in a
migration, so they are left as they are and corrected on the 결제 screens.

One thing the menu row in §5 does not say: `015` inserts **one** `sys_menu` row, `PAYMENT`, but the
console puts **two** entries on the rail under it — `결제 › PO 승인·정산` and `결제 › 번역가 인보이스`.
That is deliberate and it is not a mismatch. The two screens answer different questions, so one
address has to mean one screen; but the menu id is the *permission* unit, and splitting it would cost
another `db/` file plus a `sys_role_grant_all_menus` re-grant for a distinction the five action flags
already draw (`read` sees both screens, `update` approves a PO and records payment, `create` issues an
invoice, `delete` voids one). The practical consequence: **the two entries appear and disappear
together** — `readableNav` filters per item on the same id — so there is no grant that shows one and
hides the other. If approving POs and issuing invoices ever need to sit with different people, that
is a second menu id and another `db/` file, not a settings change.

Both screens also **open with a query already made**, rather than with a blank list: the PO screen on
`승인됨` plus a 마감일 window of today ±30 days, the invoice screen on a 발행일 window of the same
shape. The PO list carries no date restriction of its own — `po_eday` is just a column — so an
unfiltered first read is the entire history of the table, which on this data is slow enough to read as
a broken screen. The defaults apply only when the URL carries **no** filter at all; once any filter is
in the address bar it is honoured literally, so a deliberately emptied date box stays empty instead of
silently refilling itself. 전체 기간 switches the period off and leaves a trace in the URL saying so.

#### `016_project_fields.sql` — 분야 and 세부 분야 were one list

A project has two subject-field columns, `prj_field` (분야) and `prj_field2` (세부 분야), and until
this file **both dropdowns were filled from the same `sys_code` domain.** The 세부 분야 box had a hint
under it admitting as much — "같은 분야 목록에서 고릅니다" — and with one list it could do nothing but
repeat or contradict the first box.

The part that is not merely untidy: the eighteen values seeded under `FIELD` in `007` are the
**detailed** ones. `IT·소프트웨어`, `의학·제약`, `특허·지식재산` are specific subject areas, which is
what legacy called `PRJ_FIELD2`. So the list that was missing is the coarse one, and `prj_field` — the
column **the margin report's 분야별 dimension groups on** — has been holding detailed values all
along. The report answers; it answers with eighteen thin bars, which is not an answer to "which part
of the business is this".

`016` adds a `PRJCAT` domain with seven coarse fields and leaves `FIELD` untouched, then moves each
project's existing `prj_field` value into `prj_field2` and derives the new coarse value from it. The
seven are **a starter set with the same standing as `007`'s eighteen** — how this company groups its
work is a business decision, nothing in the legacy schema records it (`PRJ_FIELD` was `nvarchar(20)`
free text), and they are expected to be rewritten from 유지보수. They are a grouping *of* the
eighteen, chosen so the backfill has somewhere to put every existing value.

Two things to know before applying it:

- **Apply it whole and in order.** Section 3 is two `UPDATE`s and the second reads what the first
  wrote; run them the other way round and every project is classified from a column that is still
  empty and lands in `일반`. It *is* re-runnable — the second `UPDATE` skips rows whose `prj_field` is
  already a `PRJCAT` code — but that guard only works if the first one has run.
- **A project that already had a `prj_field2` keeps it.** That value is the more specific of the two
  and the only thing the column ever carried; such a row is reclassified in place instead.

Why two `sys_code` domains rather than the two dedicated tables this was originally specified as: the
whole code subsystem is generic over `sys_code`. `GET /api/v0/codes` returns every domain in one
response (which is why a four-dropdown form makes one request), the 유지보수 screen builds its tabs
from `code_parent IS NULL` rows so a new domain becomes an editable tab the day it is seeded, and
`CodeSelect` takes a domain name and needs no new component. Dedicated tables would have had none of
that, and `007`'s promise — that these lists are editable from 유지보수 — would have failed for
precisely the two lists that most need editing. What they *would* have bought is hard enforcement:
`prj_field text REFERENCES prj_category (code)` makes it impossible to store a 세부 분야 code in the
분야 column, where an FK to `sys_code (code)` only guarantees "some registered code". That weakness is
shared by all twenty-two code columns in this schema and `002` took it knowingly; the fix, if it is
ever wanted, is a `UNIQUE (code, code_parent)` plus a composite FK — the same trick `011` uses to pin
a detail row to one `job_type` — and it is its own migration. The file's header records all of this.

The ETL note: `project.prj_field` now means the **coarse** field. An ETL that keeps writing detailed
values there will not fail — the FK is satisfied — but those rows will render as `(등록되지 않은 값)`
in the dropdown and will not group with anything on the report.

### Rehearsing the bootstrap locally

Worth doing before touching the real project, and worth repeating after any change to `db/`. The
`groonga/pgroonga` image is PostgreSQL with PGroonga already built in, so the whole sequence runs
offline against a throwaway database:

```bash
docker run -d --name neotms-sqlcheck -e POSTGRES_PASSWORD=pw -p 55432:5432 \
  groonga/pgroonga:latest-alpine-17
docker cp db neotms-sqlcheck:/db
for f in 001_schemas 002_initial_seeding 003_access_control 004_invoice_po 005_translator_give_basis; do
  docker exec -e PGPASSWORD=pw neotms-sqlcheck \
    psql -U postgres -d postgres -q -v ON_ERROR_STOP=1 -f /db/$f.sql || echo "FAILED: $f"
done
docker exec -e PGPASSWORD=pw neotms-sqlcheck \
  psql -U postgres -d postgres -v ON_ERROR_STOP=1 -f /db/verify_search_pgroonga.sql
docker rm -f neotms-sqlcheck
```

Re-run the loop a second time before removing the container, as the real install never will be: `002`
and `003` must come back clean, and `001` must fail on `relation "currency" already exists`. Both
outcomes are the intended ones (§6).

This is not a formality either. Doing it found three defects that the unit tests could not see and
that would each have stopped a real bootstrap dead: the unqualified operator classes described above,
an `E'…'` string continuation in `verify_search_pgroonga.sql` that PostgreSQL rejects (only the *first*
literal of an implicit concatenation may carry the `E` prefix), and a `:business_date` placeholder in
the rollup recompute that `004_rollup.sql` used to define (the recompute is gone, but the rule it
taught is the one restated at the top of that file and pointed at from `006`, `008` and `009`). The
schema is not large enough for any of these to be slow to find — the expensive part was not knowing
they were there.

**For the PL/pgSQL files — `006` and `009` — this is the only place the function bodies are ever
executed before production.** The jest suite reads them as text: it can assert that
`staff_self_register` writes a literal `NULL` into `role_id` and has no adopt-by-email branch, and it
does, but it cannot execute a line of either function. PL/pgSQL also defers most of its errors to
call time rather than `CREATE` time — a `column reference "mgr_id" is ambiguous`, an unhandled cast,
a variable that shadows a column — so a file that applies without complaint can still fail on its
first real call. Apply the file, then actually call the function with the cases that matter. For
`009` those are: a fresh sign-up (expect `role_id` NULL, `view_scope 'N'`, `active true`,
`created_by 'self-registration'`), the same subject twice (expect the same id back and no second
row), a blank name, a malformed `p_ip` (expect it stored as NULL and the registration to *succeed*),
an email local part that collides with an existing `mgr_id` (expect a numeric suffix), one with no
Latin characters at all (expect the `user` fallback), and a deactivated or soft-deleted unclaimed row
whose email matches (expect it **not** adopted). Each of those is a branch whose only other test is
a comment.

For `staff_self_register_bootstrap()` -- the administrator sign-up, section 2 of the same block --
four cases, and they were rehearsed this way before it shipped: a brand-new administrator (expect
`NEOTMS_SYSADMIN`, `view_scope 'Y'`, `created_by 'lpx-bootstrap-signup'`, and all five form fields
stored), the same subject twice (expect the same id and nothing rewritten -- not even the name), an
ordinary sign-up alongside it (expect `role_id` still NULL, proving the two paths did not merge),
and a pre-existing row holding a deliberately narrow role (expect that role and its `view_scope`
**kept**, with only `active` repaired). The last one is the case a reviewer should insist on: it is
the difference between a recovery path and a privilege escalation.

**And once it is applied, insert a row.** The currency seed exists because every file in `db/`
applied cleanly, every test passed, and the first customer anybody tried to register failed on a
foreign key — an empty lookup table is not a schema error, so nothing up to that point could have
found it. The cheap check is one INSERT per registration form, with the values the console actually
sends (which for currency means `'KRW'`, because the form sends it whether or not the user touched
the field). Or, to catch the whole class at once, list the lookup tables that are still empty:

```sql
SELECT 'currency' AS t, count(*) FROM currency
UNION ALL SELECT 'sys_code', count(*) FROM sys_code
UNION ALL SELECT 'cat_tool', count(*) FROM cat_tool
UNION ALL SELECT 'corp',     count(*) FROM corp;
```

A zero is only a fault where the UI can submit a value for that column: `currency` is guaranteed to
break because the forms default it, `sys_code` shows an empty dropdown (§`007`), while `cat_tool` is
reachable only through a join table nothing writes yet and `corp`'s referencing columns are nullable
with no default — so those two are expected to be empty until the ETL runs.

Two differences from the real target to keep in mind: this image's PGroonga version is not
necessarily Supabase's, and there is no Supavisor in front, so it proves the SQL is valid but not
that transaction-mode pooling is being respected.

### Confirm `pgroonga` before building anything on it

A **blocking** check, documented at the top of `001_extensions.sql`:

```sql
SELECT * FROM pg_available_extensions WHERE name = 'pgroonga';
```

PGroonga rather than `pg_trgm` is the substantive point. Korean search terms here are very often
exactly two characters (삼성, 번역, 계약), and `pg_trgm`'s GIN operator class cannot index a pattern
shorter than three. The index is skipped, the planner falls back to a sequential scan, and **no error
is raised** — which is precisely the legacy performance defect this rebuild exists to remove. If
`pgroonga` is unavailable, stop and redesign the index plan rather than substituting `pg_trgm`.

Two landmines in this area, both of which fail **silently**:

- **`LIKE` on a `varchar` column is always a sequential scan**, and `CREATE INDEX … USING pgroonga`
  on one *succeeds* — no error at build time, none at query time, nothing in `\d` to say the index is
  dead. PGroonga even ships `pgroonga_varchar_regexp_ops_v2`, so the obvious "use the varchar
  operator class" fix also builds cleanly and also does nothing. The reason is that PostgreSQL
  resolves `LIKE` on varchar by casting first — the plan reads
  `Filter: ((name)::text ~~ '%삼성%'::text)` — and `(name)::text` is an expression, not the indexed
  column, so the rewrite has nothing to attach to. Measured on 30,000 rows with the index present
  and `ANALYZE`d. Every indexed column is therefore declared `text`, and a test parses
  `db/001_schemas.sql` to assert it stays that way. The legacy schema is full
  of `nvarchar`, so "tidy this column up to match the old system" is a realistic, completely silent
  regression.
- **`USING pgroonga (col)` with no operator class does not serve `LIKE`.** The default class answers
  `&@` and `&@~`. Every index names `extensions.pgroonga_text_regexp_ops_v2` explicitly, and the
  same test asserts it.
- **Operator classes must be schema-qualified.** `001` installs both extensions `WITH SCHEMA
  extensions` (Supabase's convention), so an unqualified class name depends on the role's
  `search_path`. Without `extensions` on it, the **first** index statement fails with
  `operator class "pgroonga_text_regexp_ops_v2" does not exist for access method "pgroonga"` — which
  reads as "PGroonga is broken" and says nothing about `search_path`. All 21 index definitions
  qualify the class, and a test enforces it.

### After step 5: run `verify_search_<backend>.sql`

```bash
PGPASSWORD=$NEOTMS_DB_PASSWORD psql … -v ON_ERROR_STOP=1 -f db/verify_search_pgroonga.sql
```

**Do not skip this, and do not treat a failure as a formality.** The whole search design rests on one
PGroonga behaviour: it rewrites `column LIKE '%KEYWORD%'` into `column %% 'KEYWORD'` internally, so
the ~20 dbops modules can keep emitting plain `LIKE`. PGroonga's documentation describes that rewrite
for a LIKE against a *literal*, and every search term in this application arrives as a **bind
parameter** (`$1`, via `toPositional` in `PostgresUtils.ts`) — which that wording does not cover.

If the rewrite does not fire for a parameter, nothing errors: the query returns the right rows and
PostgreSQL quietly does a sequential scan. On the ~20 rows of a freshly seeded dev database a Seq
Scan is also the *correct* plan, so checking by hand shows nothing wrong. It surfaces on 310,000
production rows, after go-live. The script therefore builds its own 30,000-row table, big enough that
the planner has a real choice, `ANALYZE`s it, inspects the plan, and `RAISE`s if the choice is wrong.
It checks four cases: a literal pattern, `LIKE … ESCAPE '\'`, a bound parameter on a custom plan, and
a bound parameter forced onto a **generic** plan (which is built without seeing any parameter value,
so an optimisation that depends on the pattern would be lost there and nowhere else).

> **Result on PGroonga 4.1.0 / PostgreSQL 17: all four pass.** The rewrite *does* fire for a bound
> parameter, on both a custom and a forced generic plan. This was the largest open risk in the search
> design and it is now measured rather than assumed. It is still worth re-running against the real
> project, because the number above is the version this was verified on, not necessarily the version
> Supabase has provisioned for you.

If it ever fails, the fix is in `searchClause` in `PostgresUtils.ts` — emit the `%%` operator
directly instead of relying on the rewrite. It is a contained change, but only if you know it is
needed. (Case 4 failing is a warning rather than an error: `PostgresUtils` never sets `name` on a
query, so production always gets custom plans. It would mean that *naming* a searching query — to
make a hot path cheaper — would silently destroy its performance from the fifth execution onward.)

### `004_rollup.sql`, and the rollup that is no longer there

**The reports aggregate live.** Every report request sums `job` and `purchase_order` over the
requested date range at the moment it is asked. There is no pre-aggregated table, no recompute and
nothing to schedule: applying `004_rollup.sql` now *drops* `report_daily_rollup`, its six indexes
and `report_rollup_recompute(date)`. On a fresh database the `DROP … IF EXISTS` statements do
nothing; on one bootstrapped before this change they remove an empty table nothing reads.

The file is kept at that number deliberately — `005` says "run after `004_rollup.sql`", `006`, `008`
and `009` cite the `:name` note it carries, and it is where a reader who went looking for the rollup
will arrive. It holds the full decision record; the short version is that a nightly rollup answered
the wrong question (a manager opening the report wants this morning's deliveries, and the legacy TMS
this replaces does show them, so a midnight cut-off would have been a regression), that nothing ever
called the recompute (so the table stayed empty and every report returned zeroes while looking
perfectly healthy), and that its premise — the legacy yearly report's unindexed scan over nvarchar
amounts — had stopped applying, because `job_price_ksum` is already `numeric(18,2)` and
`ReportQuerySchema` requires both ends of the range, which makes `ix_job_eday` a bounded index scan.

Revenue is `SUM(job.job_price_ksum)`, cost is `SUM(purchase_order.po_price_ksum)` and margin is
`revenue - cost`, derived per query and never stored. Those definitions did not change — they moved
intact into `NeotmsReport.dbops.ts`, which is now the single definition of revenue for reporting.
**Do not reintroduce a second copy of the aggregation** anywhere, in SQL or in a scheduler.

Cost sits one level below revenue — a job has many POs — so it is summed through a
`LEFT JOIN LATERAL`, not a join. A plain `JOIN purchase_order` fans each job out once per PO and
multiplies its revenue; on the benchmark database that was a 33% overstatement (1,917 rows where
there are 1,431 jobs).

Measured on 150k jobs / 200k POs / 15 years — an order of magnitude above production — a month is
7–10 ms, a year 66 ms, and the whole fifteen years 673 ms. The live figures were reconciled against
a rebuilt rollup over a 58-day window: zero difference in revenue and cost, and all seven dimensions
matching key-for-key.

After the ETL, reconcile against the legacy anchor (expected total revenue **₩8,870,363,824**) with
the queries at the bottom of `004_rollup.sql` — they also cover the three things that usually explain
a mismatch: orphan jobs dropped by the inner join to `project`, jobs with a NULL `job_eday` (which
belong to no date range and so appear in no report), and `KSUM` vs `SUM` confusion on a non-KRW
currency.

### Ad-hoc queries

```bash
PGPASSWORD=$NEOTMS_DB_PASSWORD psql -h <pooler-host> -p 6543 \
  -U postgres.<project-ref> -d postgres -c "SELECT count(*) FROM project"
```

No resume stall to work around: Supabase bills a flat monthly compute price and the project does not
pause, so the first query of the day is as fast as any other. Note that on port 6543 you are in
transaction mode — no prepared statements, no `SET` that outlives a statement, no advisory locks held
across one.

### 6.4 The PO request mail — what has to exist before it works

No SQL. What it needs is a **deploy** and one **grant**, and both are easy to miss because the
symptom of each is "the button isn't there".

| What | Where it comes from | If it is missing |
|---|---|---|
| `staff_recent_search`-style token table (`<prefix>-attachments`, DynamoDB) | CDK, `NeotmsStorage` | every send fails; the uploads cannot be registered |
| `NEOTMS_ATTACHMENT_TABLE_NAME` | CDK, `NeotmsApi` | every send fails; nothing can be registered |
| `NEOTMS_PUBLIC_BASE_URL` | CDK, `NeotmsSite` — the distribution's own domain | blank is refused rather than guessed: sending **with attachments** answers 500 instead of mailing a link that cannot work |
| A CORS rule naming the console's origin on `<prefix>-attachments` (S3) | CDK, `NeotmsStorage.allowOriginOnAttachments`, called from the stack | **the upload fails and nothing anywhere records why** — see below |
| `NEOTMS_PERMISSION_PO_EMAIL` on somebody's role | **역할 관리**, by hand | the 의뢰메일 button is not rendered, and the endpoint answers 403 |

That last row is the one to read twice. `db/005_access_control.sql` deliberately granted
`PO_EMAIL` to **nobody**, because at the time no feature stood behind it and a permission handed
out for a feature that does not exist reads, a year later, as a right somebody chose to give. The
feature exists now, so the first person to use it has to be given the permission on the 역할 관리
screen.

#### The bucket's CORS rule is part of the feature

Attachment bytes never pass through the function: the browser is handed a presigned PUT and sends
them straight to S3. That is what makes a 100MB cap plausible at all on a 6MB response budget — and
it means the **bucket**, not the API, has to allow the console's origin.

That origin cannot be written in `NeotmsConfig`. The console is served from a CloudFront domain that
does not exist until the distribution is created, and `allowedOriginUrls` is the list of a
*developer's* origins (production's is deliberately empty). So the stack adds it afterwards, the same
way `NeotmsSite.allowOwnOriginOnApi` adds it to the function's allow-list.

Worth knowing because of how it fails. A refused preflight produces **no** S3 access-log entry, no
4xx metric, and no log line anywhere in this stack; the browser reports a bare network error. So the
upload looks like a bug in the function, or like the user's connection. Three assertions in
`test/neotms.test.ts` (`describe("CORS")`) check the synthesised template instead, because the
template is the only place this is visible before a human tries it.

**If a custom domain is ever added** to the distribution, the console moves to an origin this rule
does not name and uploads break again, with that same symptom. Add it to `allowedOriginUrls` in the
same change that adds the certificate.

#### Why the mail links to us and not to S3

Hiworks' mail API has no attachment parameter, so files go to S3 and the mail carries links. The
link cannot be an S3 presigned URL: SigV4 caps one at **7 days**, and a URL signed with the
function's own role credentials stops working when those temporary credentials expire — hours, not
weeks. There is no presigned URL that lives 21 days.

So each link points at `/api/v0/attachments/{token}`, and a click is resolved to a fresh
60-second presigned URL at that moment. The consequences worth knowing:

* **This is the only unauthenticated route in the API.** A translator has no account here. The
  token is the authorization — 256 bits of randomness, naming one object key the server chose, for
  as long as its DynamoDB row lives. The route answers a redirect, never bytes, and is served
  `no-store` and `no-referrer` so neither a cache nor a referrer header can carry a working link
  anywhere else.
* **A link can be withdrawn.** Deleting the row kills it. That is the property that chose this
  design over CloudFront signed URLs, which cannot be revoked before they expire. (The endpoint
  that does the deleting is not built yet — `AttachmentDeleteOps` is there and nothing calls it.)
* **21 days is enforced in three places and they have to agree**: the DynamoDB TTL (the link), the
  S3 lifecycle rule on `po-request/` (the bytes, deliberately 22 days so a daily sweep cannot
  delete an object out from under a live token), and the sentence in the mail that tells the
  translator the number.

#### Sending is gated on approval

An unapproved PO cannot be mailed, the same rule the printable purchase order follows: the approval
is what commits the company to the amount, and this mail tells a translator to start work on it.
The button is disabled with that explanation until the PO is approved.

---

### 6.5 Project acceptance — the PM answers

A project is assigned to a PM, and the PM says yes or no. Three values on
`project.acceptance_status`, as specified: **0** assigned and unanswered, **1** accepted, **-1**
rejected. The column holds the current answer; `project_acceptance` holds every answer ever given,
with who gave it, when, and the note they left.

The whole feature is four rules, and three of them are predicates in one UPDATE
(`ProjectAcceptanceOps`):

1. **Only the assigned PM may answer** — `prj_pm_id = <caller>`. This is deliberately *not* a
   permission. "May accept projects" is not the question; "may accept THIS project" is, and that is
   a fact about one row that no permission can express. The route is therefore gated on
   `PROJECT:read` — you must be able to see projects at all — and the real test is in the statement.
   The screen's condition is the same comparison on `staffId`, so it cannot offer a button the
   server will refuse.
2. **Only an unanswered project may be answered** — `acceptance_status = 0`. Without this predicate
   the endpoint quietly *is* the un-accept that was deliberately left out: an accepted project could
   be rejected by pressing the other button.
3. **Reassigning the PM resets it to 0.** The previous PM's answer belonged to them, and the new one
   has not been asked. It is a `CASE` inside `ProjectUpdateOps` that fires only when the id actually
   **differs** — and that condition is load-bearing, because the project form PATCHes every field on
   every save. An unconditional reset would ask a PM to accept the same project again each time
   somebody corrected a typo, with nothing on any screen to explain why.
4. **There is no un-accept.** A PM who accepted and then cannot deliver is handled by reassigning
   the project, which is somebody else's act and leaves a record of its own. A superuser gets no
   override here either: "the assigned PM answered" has to mean that or it means nothing.
5. **The 담당영업 can ask again, but only after a rejection** —
   `POST /projects/{id}/acceptance/again`, with `prj_mgr_id = <caller>` and
   `acceptance_status = -1` as predicates. The second one is what keeps rule 4 true from the other
   side: without it this endpoint resets an *accepted* project to unanswered, which is the
   withdrawal rule 4 refuses, performed by somebody other than the person who gave the answer.
   Unlike the acceptance route this one is gated on `PROJECT:update`, because it re-opens a
   project's workflow state rather than answering for it.

   It writes **no** `project_acceptance` row. That table records answers PMs gave, and its CHECK
   refuses the 0 a re-request would store; the rejection it follows stays in the history with its
   reason, which is the part anybody goes looking for. The cost, stated so it is a decision rather
   than a surprise: *"the 담당영업 asked again on the 3rd"* is recorded nowhere. A full log of the
   column's transitions would be a different table.

#### The two dashboards are where this is worked

Both panels come from the dashboard endpoint (`pendingAcceptance`), and the two roles mean different
things by "pending" — one `ACCEPTANCE_FILTER` per role, not one filter with a parameter:

| Screen | Rows | What can be done from there |
|---|---|---|
| PM — **인계받은 프로젝트 목록** | assigned to me, `acceptance_status = 0` | accept, or reject with a reason |
| 담당영업 — **수락되지 않은 내 프로젝트** | mine, `acceptance_status <> 1` — unanswered *and* rejected | on a rejected one: reassign the PM, ask again, or delete it |

A PM's panel deliberately drops a project the moment they answer it. The 담당영업's keeps both
states, because a project sitting unanswered for a week and one that came back are the same problem
to the person who sold it: nobody is working on it.

The rejection reason is printed under the project name in the 담당영업's panel, and that is the
reason the panel is not just `GET /projects?acceptanceStatus=-1`. The list endpoint can filter on the
column but cannot say *why* — and putting the latest answer on `ProjectRow` would put it in the
INSERT and UPDATE paths too, where there is no answer row to join to yet (`projectColumns` is shared
with `RETURNING`). So the panel asks for its own shape, with the latest answer from a
`LEFT JOIN LATERAL ... LIMIT 1`. Without the `LIMIT` a project rejected twice appears twice, each row
carrying a different reason, and the panel reads as two projects in trouble.

#### Why the record table exists beside the column

Because rule 3 destroys the column's history on purpose. A project rejected by A, reassigned, and
accepted by B reads as `1` afterwards, and the question somebody asks a week later — *who turned
this down, and why* — is unanswerable from the column alone. `project_acceptance` is append-only,
has **no UNIQUE constraint** (a project reassigned after a rejection collects a second row, and that
sequence is the thing being recorded), and allows only 1 and -1: a `0` row would be a record of
nothing having happened. The project detail screen shows it above the money, because on a rejected
project it is the only thing on the page that says what has to happen next.

#### Existing projects read as unanswered, and are not backfilled

Every project in the database shows **수락 대기** the moment `005` applies, including ones delivered
and invoiced years ago. That is deliberate. `UPDATE project SET acceptance_status = 1` would assert
that somebody accepted them, with no `project_acceptance` row to say who or when — a claim that can
never be checked and is false. A test asserts the migration contains no such statement, so it cannot
be added later as a tidy-up. If the noise is unwanted, the honest fix is the **수락** filter on the
project list, not a fact in the table.

Two things the acceptance deliberately does **not** do: it gates nothing (a rejected project can
still have jobs and POs created under it, because nobody said the work stops), and nothing notifies
the PM that they have been assigned something. Both are decisions to revisit, not oversights.

#### Row-level visibility is **not** enforced

`staff.view_scope` is still loaded, still read onto the caller and still logged, but
`NeotmsAuthGuard` reports `seesEveryRow` unconditionally — so `scopeClause()` adds nothing to any
statement and whoever may open a screen sees every row on it. Access is decided by the permission
on the screen, not by who owns the row. The control is gone from 사용자 관리 and the field is gone
from the update schema, so a stored "본인 담당분만" cannot be created or mistaken for one.

Three things were deliberately **not** done, and each would have been worse:

- **The column was not dropped or backfilled.** It holds the legacy `MGR_VIEW` value, which is the
  only surviving record of who used to be restricted. Overwriting it with `'Y'` would destroy that
  and gain nothing, since nothing reads it.
- **`staff_self_register` still writes `'N'`.** It is now meaningless rather than wrong, and
  rewriting a PL/pgSQL function to change a value nobody reads is churn. Note what this means if
  the feature ever returns: **every self-registered account is marked restricted**, so turning
  enforcement back on without a backfill would lock out everyone who signed up in the meantime.
- **The scope machinery stayed.** `JOB_SCOPE_COLUMNS` and its siblings, and every `scopeClause()`
  call, are untouched. Re-enabling is one line in `NeotmsAuthGuard` plus restoring the control —
  not re-deriving which column means "mine" across six tables.

The direction of the risk changed, and that is the thing to weigh: the old rule failed *closed*, so
a mistake showed up as somebody seeing too little and saying so the same day. This one fails *open*
by construction. Adding a screen now means asking who may open it, because there is no second
filter underneath.

#### Who may be named — the attributes are now enforced

The project form has pickers for **PM** and **영업담당**, and each lists only the people carrying the
matching `staff_attribute` (`GET /api/v0/staff/assignable?attribute=...`). The two are independent:
one person can hold both, and most sales managers do not hold the PM one.

The picker is a convenience over the rule, not the rule. `createProject` and `updateProject` refuse
an id that does not carry the attribute — otherwise the picker is decoration and any staff id, from
an old tab or a script, still saves. Three details worth knowing, because each is a judgement that
could reasonably have gone the other way:

- **The list and the check are not the same question.** The picker offers `active` holders only; the
  check accepts any undeleted one. A project assigned years ago to somebody who has since left has
  to stay editable — if the check required `active`, correcting such a project's *name* would be
  refused, and the message would name a person the editor never mentioned.
- **An assignee that is not changing is not validated.** The form submits every field on every save,
  so `updateProject` reads the project first and checks only the ids the request actually alters.
  Same reason as above, one step further: an attribute revoked after an assignment must not freeze
  the project.
- **The creator is defaulted into a seat only if they may hold it** — the PM seat if they carry that
  attribute, else the 영업담당 seat, else neither. The default exists so somebody who creates a
  project and leaves both boxes empty can still see it (it would otherwise match neither ownership
  column); making it unconditional would now fail the check it feeds.

`영업담당` defaults to the person filling the form in, when they are eligible. Leaving it blank is
not neutral: the re-request endpoint's authority is `prj_mgr_id = <caller>`, so a project with no
영업담당 has nobody who can ask its PM to look again after a rejection — it loses its only route out
of that state, and the loss is invisible until somebody needs it.

`GET /api/v0/staff/assignable` is the widest-read endpoint about other people in this API: `anyStaff`
rather than a permission, like `/api/v0/codes`, because the project form cannot be filled in without
it. It answers an id, a name and the legacy `mgr_id` — less than the project list already shows about
the same people — and it refuses `NEOTMS_USER_ATTRIBUTE_SUPERUSER`, which would otherwise make it
"who are the administrators" for every staff member in the company.

#### The attributes that gate nothing

**경영지원부** (`HR_MANAGEMENT`), **IMC 매니저** (`IMC`) and **MICE 매니저** (`MICE`) record which
part of the business somebody belongs to. They are granted on 사용자 관리 beside the other two and
read from `profile.attributes` — and they are deliberately **not** in
`NEOTMS_ASSIGNABLE_ATTRIBUTES`.

That list is not a catalogue of attributes; it is what `GET /api/v0/staff/assignable` validates and
what the project form's two pickers are built from. Everything in it ends up in a picker that writes
`prj_mgr_id` or `prj_pm_id`, and no column asks who the IMC manager is — so adding them there would
offer an IMC manager in a picker that records them as the project's PM. When a column finally wants
one of them, the refusal belongs beside that column, where the other two already have theirs.

The labels for the original pair are now **영업담당** and **PM** (previously 담당영업 and 담당PM).

### 6.6 The job's own PM — separate from the project's

`job.job_pm_id` has been written since the first load and shown on no screen. That combination is an
assignment nobody can see: whoever enters a job becomes its PM (the server names the caller when the
field is absent), **the reports group revenue by that column** — the PM dimension is the job's PM,
not the project's, and `NeotmsReport.dbops.ts` says so at length — and neither screen that lists jobs
said whose revenue it was going to be.

Three things now exist:

- a **담당 PM** picker on the job form, prefilled with the person filling it in, because that is who
  the server would have named anyway. An empty picker would be a lie in the direction nobody can
  catch: the form would say the job has no PM and the saved job would have one.
- a **담당 PM** column on both job lists — 작업 목록 and 프로젝트 상세 — drawn by one component, so
  the two cannot drift.
- **double-click that cell to reassign** (담당 PM 변경). It sends the id alone. The alternative is the
  edit form, which opens the exchange rate and both totals to change a name.

#### The picker narrows the next pick; it does not police the column

Unlike the project's two seats, an ineligible id is **not refused** here. The list comes from the
same `GET /api/v0/staff/assignable?attribute=...` and so shows only holders of
`NEOTMS_USER_ATTRIBUTE_PM` — grant it on 사용자 관리 or both this picker and the project's PM picker
are empty — but the column itself takes any staff id, and that is deliberate: anybody who can see a
project may create work under it, and the creator default has to keep working for people who are not
PMs. Tightening it would mean making that default conditional first, which changes who can create a
job. Worth revisiting; not worth doing silently.

#### Reassigning moves the job out of somebody's screens

`job_pm_id` is one of the three row-level scope columns of a job (`j.job_pm_id`, `p.prj_mgr_id`,
`p.prj_pm_id`) and one of the four of a PO. For a colleague who does not see every row, a
reassignment therefore takes the job **and its POs** off their lists — including the lists of the
person doing the reassigning, when they are handing over their own job. The dialog says so before it
saves, because the alternative is finding out afterwards.

Clearing the PM is allowed and means what it says: no one is answerable, and the job is then
reachable only through its project's PM or 영업담당. Legacy rows arrive in that state, so there has
to be a way back into it.

### 6.7 나의 업무 — the PM's worksheet

A spreadsheet of every purchase order under a project this person is the PM of **and has accepted**.
Fourteen fixed columns, and as many columns of their own as they care to add.

#### One row is one PO

A job with two POs (번역 and 감수) is two rows, which is the point — they have different translators
and different deadlines. A job with **no** PO yet is no row at all, and that is the one thing about
this screen worth knowing before reading anything off it: a job whose translator has not been
engaged is invisible here. The header says how many such jobs there are and links to 작업 목록,
because a count is not the rows but it is the difference between incomplete and incomplete in
silence.

#### Which cells write, and where

| Columns | Writes | Through |
|---|---|---|
| 인계일, 프로젝트코드, JOB코드, PO코드, 고객사, 고객사담당자, 영업담당, 프로젝트종류 | nothing | — |
| 출발어, 도착어 | the **job** | `PATCH /api/v0/jobs/{id}` |
| 번역가, 분량, 납품일, 진행상태 | the row's **PO** | `PATCH /api/v0/purchase-orders/{id}` |
| anything added by the user | `workspace_cell` | `PUT /api/v0/workspace/cells` |

**The sheet has no write path of its own to a job or a PO.** Editing a cell sends the same PATCH the
forms send, from the browser, one cell at a time. A `PUT /workspace/rows/{id}` would have been one
request instead of two and would have had to re-implement five rules that already exist: the row
scope on each table, the derived name columns (`po_tran_name` is looked up from the id, never taken
from the body), the approval and settlement locks on a PO's translator, the job-type constraint that
forbids a language pair on a MICE job, and the error translation for all of it. Each would have
gained a second opinion, in the place nobody would look for it.

The project-level columns are **read-only** for the same family of reasons. They are facts about the
project, so one cell edit would change every row of that project — and 고객사 is worse than untidy:
changing it moves booked revenue to another customer, which this codebase already refuses to do from
a job. 인계일 is read-only because it is not a column at all but the timestamp of the accepting
answer in `project_acceptance`; editing it would mean rewriting a record of something that happened.

번역가 opens the same dialog the PO screens use, rather than a dropdown. The candidate list exceeds
one page from the server, and a silently truncated list reads as "that translator does not exist",
after which somebody registers a second row for a translator who is already there. Reusing the
dialog also carries its locks: an approved PO's translator is the person an approval record names,
and a settled one is the person money went to.

#### Why the custom columns are two tables and not a JSON document

The deciding requirement was the specified one — a value disappears when its PO does. Here that is a
foreign key; as a per-user document it is an orphan-reaping job to write, schedule and watch, and
until it runs the values of deleted POs are still stored. Three more point the same way: the sheet's
rows are already scoped by SQL, so the values come back attached to their row in the same statement;
a spreadsheet writes one cell at a time, which is one row here against a read-modify-write of a
whole document (two open tabs would overwrite each other); and a document has a size ceiling the
sheet grows into, which fails at save time, just after somebody typed something.

One consequence to state plainly: NEOTMS soft-deletes, so a deleted PO's values stop being **visible**
because the row left the sheet, not because the cascade fired. Undeleting that PO brings its notes
back. That is intended, not accidental.

#### Moving, resizing and colouring

Every column can be dragged to a new position and resized, the fourteen fixed ones included — the
one thing they cannot be is deleted. A toolbar above the sheet paints the current selection:
background, text colour, bold and size, plus 꾸밈 지우기.

**Reordering is a two-step gesture**, because that is what ReactGrid does: click a header to select
the column, then press it again and drag. Dragging straight from an unselected header selects a
*range* of columns instead. Nobody discovers that, so the toolbar says it.

Styles resolve **cell over row over column**, property by property. A row marked yellow keeps its
yellow inside a column that only sets bold, and a cell set green wins over both. The row style is
what makes "flag these two POs" survive a re-sort — colouring fourteen cells does not.

This is the part that needed the schema change rather than just extra columns: the fourteen fixed
columns live in frontend code and had no row in `workspace_column`, so there was nowhere to record
that *this person* drags 납품일 to the front. `col_key` gives them a row, written lazily — never
touched means no row, and no row means ship order, ship width, no style. The labels are **not**
copied into the database: they belong to the UI, and a copy would leave existing users looking at
the old word after a rename.

One thing worth knowing about colours: they are checked as `#rrggbb` by both the request schema and
a `CHECK` on all three tables. These values end up in a browser's style attribute, so a string that
is not literally a colour has no business reaching the API.

#### Before it works

- **Nothing to apply.** The three tables and the permission name are `001`'s; they used to arrive as
  `db/006_workspace.sql`, `db/007_workspace_styles.sql` and `db/008_workspace_text.sql`.
- **Grant 나의 업무 on 사용자 관리.** `NEOTMS_PERMISSION_WORKSPACE_READ` is deliberately granted to
  nobody by `003` — 나의 업무 is only useful to a PM, and the obvious broad grant would hand the
  sheet to everybody who can read a project (§6.3). Only the
  superuser holds it until an administrator says otherwise.
- **The editable columns need their own permissions.** `WORKSPACE_READ` opens the screen and the
  person's own columns; 출발어·도착어 need `JOB:update` and the four PO columns need `PO:update`.
  Without them those cells render read-only, which is also what the server would answer.
- A PM with no **accepted** project sees an empty sheet. Projects are accepted on 대시보드(PM).

#### The grid library

`@silevis/reactgrid` 4.1.17, MIT. Its peer range stops at React 18 and this console is on 19.2, so
`frontend/package.json` carries an `overrides` entry pinning its React peers to ours. That is not a
guess: the published bundle uses no API React 19 removed (no `findDOMNode`, no function-component
`defaultProps`), and the combination was then exercised in a browser — rendering, a sticky header,
text editing including Korean through the IME path, the dropdown open/select round-trip, and a
custom cell template. v5 exists but is an alpha, and this sheet writes to the revenue tables.

That browser check earned its keep immediately: it found that ReactGrid sends **one** change when an
option is picked, carrying both the new `selectedValue` and `isOpen` going true → false. Handled as
either/or, the open/close branch swallows every selection — the list closes, the cell keeps its old
value, nothing errors, and the screen reads as "the dropdown does not work". A test now pins the
shape of that handler.

### 6.8 The Hiworks credential vault — one key in production, one shared key everywhere else

A person may store their own Hiworks sign-in so that sending a 인계메일 or a PO 발주 요청 stops
asking for it every time. It is **optional per person**: with no stored credential the dialog asks,
which is exactly how the feature worked before `013`. Both halves are sealed under a single-use
256-bit data key from KMS, and only the KMS-wrapped form of that key is stored (`db/013` documents
the scheme at length).

**The key is not the same kind of thing in the two stages, and that is the whole of the
configuration.**

Production owns its key: the stack creates it, and `resolveStageConfig` does not even read the
override context for that stage, so no command line can point production's stored credentials at a
key in another account.

Non-production is different because **several test deployments, in several AWS accounts, share one
database**. A per-deployment key there is not merely wasteful, it is incorrect:

> Deployment A wraps a data key under CMK-A and writes the row. Deployment B reads the same row,
> calls `Decrypt` with that ARN, and gets `AccessDenied` — the key is in another account. B's user
> re-saves, the row is re-wrapped under CMK-B, and now **A** is broken. Every save silently breaks
> somebody else's stored credential, and the only symptom is being asked to type a password again.

So the default for a shared-database stage is **off** — no key, no stored rows, dialogs ask — and
sharing is opt-in by naming the one key every deployment is to use:

```bash
cdk deploy -c hiworksEncKeyArn=arn:aws:kms:ap-northeast-2:<owner-account>:key/<id>
```

A malformed or cross-region ARN **fails the synth** rather than quietly disabling the feature;
omitting the flag is a choice and is silent. The two are different mistakes.

**The shared key is created outside this app.** No non-production stack creates one, by design: the
key must outlive every stack, and a `RETAIN`ed key orphaned by a `cdk destroy` is worse than one
that was never stack-owned. Create it once in the authoritative account:

```bash
aws kms create-key --description "NEOTMS non-prod: Hiworks credential vault" --key-usage ENCRYPT_DECRYPT
```

Then enable rotation, give it an alias, and add a statement delegating the two actions to each
consuming account:

```json
{
  "Sid": "DelegateToNonProdDeployments",
  "Effect": "Allow",
  "Principal": { "AWS": ["arn:aws:iam::<acct-B>:root", "arn:aws:iam::<acct-C>:root"] },
  "Action": ["kms:Decrypt", "kms:GenerateDataKey"],
  "Resource": "*",
  "Condition": {
    "StringEquals": {
      "kms:EncryptionContext:app": "neotms",
      "kms:EncryptionContext:purpose": "hiworks"
    }
  }
}
```

Account root as the principal, not the Lambda role: the role name is CDK-generated, and root
delegates to each consuming account's own IAM, where `grant()` already narrows it to the one
function. The encryption-context condition costs nothing — the application always sends those two
pairs — and means a delegated account can only use the key for this one purpose. Do **not** condition
on `staffId`; it varies per row, and KMS enforces a match at `Decrypt` anyway.

**Diagnosing it.** Every failure logs one line tagged `[hiworks]` naming the cause, and the KMS layer
logs the operation, the key and the AWS error underneath it — so "was it the key or was it Hiworks?"
is a grep rather than a deduction. An unusable key and a damaged row are reported differently on
purpose. There is deliberately **no** deploy-time check that the key is reachable: a synth-time probe
would need credentials and network (breaking `cdk synth` and the test suite), `DescribeKey`
succeeding would not prove `Decrypt` will, and the deploying principal is not the Lambda role. The
only principal and action that answer the question are the real ones, at runtime, where the failure
is already handled — the credential is treated as unusable and the dialog asks.

### 6.9 The PO request mail — Hiworks attachments, a queue, and a notification

A PM asked for attachments to go through **Hiworks' own attachment APIs** rather than as links back
to this system, so that large files are managed from the groupware mailbox like any other
attachment. That one change pulled three others behind it.

**S3 became staging, not hosting.** An object used to live 21 days because the mail linked to it;
now the queue worker streams it to Hiworks and deletes it — successfully or not — so the row's TTL
is one day and the bucket rule two (they must not be equal: lifecycle expiry runs on its own daily
schedule, and a mail queued near the boundary would find its file gone). The day is really for the
*abandoned* upload: files picked, dialog closed.

**The send left the request path.** Five 100MB attachments is minutes of sequential upload; API
Gateway gives up at 30 seconds. So `POST /api/v0/purchase-orders/:id/request-mail` now answers
**202**: it authorizes every PO through its row scope, resolves the tokens, reads each object's size,
signs in to Hiworks, and puts a job on SQS. Everything that can be *wrong* — a PO you cannot see, a
file that never finished uploading, a bad password — is still reported in that response, while the
dialog is open. Only what cannot be known yet moves to the queue.

**Only the session is queued, never the password.** The API signs in synchronously and the message
carries `PHPSESSID` + `h_officeId`. No password enters SQS (where it would be stored, readable by
anything holding `sqs:ReceiveMessage`, and kept for days in a DLQ), and a wrong password is an
immediate HTTP error instead of a notification minutes later. The cost is that a session can die if
the queue stalls, which is handled rather than hoped about: a job older than an hour, or a 401/403
from Hiworks, produces a notice that *names expiry as the cause* and says the credentials were fine.

**Nothing is retried.** `maxReceiveCount: 1` with a dead-letter queue, because a duplicate PO
request to a translator is a second instruction to start paid work. The worker therefore catches its
own errors, writes a failure notification and returns normally; the DLQ collects only what killed the
function outright, which is exactly the set of cases where no notification could have been written.

**Every exit notifies** (`staff_notice`, kinds `mail_sent` / `mail_failed`, added by `014`). Moving
the send off the request path took away the answer the sender used to get for free, so the
notification bell is where it arrives now — and the console says "발송을 요청했습니다", not
"보냈습니다".

#### Why the attachment upload is hand-rolled multipart

`FormData.append` requires a real `Blob`, and a `Blob` must be built from memory — so the working
first version held each file: **measured at ~440MB of RSS for one 96MB attachment**, with
`Promise.all` multiplying that by the number of files. Three documented escapes do not work on Node
24: a duck-typed blob-like is rejected outright, `class LazyFile extends File` with `stream()`
overridden passes the type check and then fails the request, and `Readable.from(generator)` reads
ahead in object mode (164MB for the same file).

So `utils/MultipartStream.ts` writes the body itself and feeds `fetch` a pull-based `ReadableStream`,
with an exact `Content-Length` computed from the framing plus the size S3 reported. **V8 heap growth
is flat at ~2MB for payloads of 96, 256 and 512MB.** The explicit length matters as much as the
streaming: the working `FormData` version sent a fixed `Content-Length`, so going chunked would be
new behaviour for an undocumented endpoint.

The framing is **byte-identical to what `FormData` produces** — built both ways and compared in
`test/neotms.mailsend.test.ts`, including a Korean filename with quotes in it, because `FormData`
writes raw UTF-8 inside the quotes rather than RFC 2231 and that is what Hiworks parses.

### 6.10 Sending into an existing thread — 답장으로 전송

Every mail dialog can send its mail as a reply inside a thread from the sender's own Hiworks
mailbox: pick a message, and its recipients are **added**, its body is quoted below the new one, and
the subject becomes `RE: <original>`. Four screens now offer it — PO 발주 요청, 인계메일 발송,
인보이스 메일, and 인계정보 입력 — all through the one `ReplyThreadPicker`, because separate copies
would drift on the recipient-merge rule and that drift only shows up after a mail has gone out.

**Registered accounts only** (`GET /api/v0/me/hiworks-mails`, `…/:id`, both `anyStaff`). Three
reasons the server refuses a typed credential here rather than accepting one:

- A mailbox read is not a send. Sending is something the person asked for once with the credentials
  in front of them; browsing a mailbox is a general read of everything they have ever received.
- These are GETs. A typed password would have nowhere to live but the query string, which is the
  access log, the browser history and every proxy in between.
- The mailbox read would not be the mailbox sent from. With a typed account the recipient would get
  a reply quoting their own mail, from somebody they have never corresponded with. The console
  therefore hides the button whenever credentials are typed, and the refusal is the server half of
  the same rule.

**The subject is replaced, not decorated.** Hiworks' API exposes no `In-Reply-To` or `References`, so
the subject is the only signal that threads the mail in the recipient's client — which is why
picking a thread discards the generated PO-code subject. `RE:` is added once, and `re:`, `회신:` and
`답장:` all count as already-a-reply.

**Replying to your own sent mail keeps the original recipients.** `b0` is *all* mail, so a thread the
PM started is in the picker too. The naive reply-to-sender rule would mail the PM themselves and the
vendor would never hear about it — and because the send succeeds, nothing would report it. Everyone
else on the thread goes to Cc, minus the caller, de-duplicated **by address** so that
`tran@x.com` and `번역가 <tran@x.com>` are one recipient rather than two mails.

**The quote is built on the server and echoed back unchanged.** `GET /me/hiworks-mails/:id` returns
the original already wrapped by `WRAP_ORIGINAL_EMAIL`, so there is one definition of the wrapper and
the console cannot compose a quote of its own. Inline `cid:` images in the original are left as they
are (decided 2026-12-02): they will not resolve in the new mail, but stripping them would silently
remove content the sender can see in their own mailbox.

The handover mail gained `cc`, `bcc`, `quotedHtml` and a `subject` override to make this possible —
it had a single recipient before, and a reply that dropped the rest of the thread would be worse
than not threading at all.

#### 인계정보 입력 attaches the quote when the preview is built

The job handover (2026-12-11) is the one screen where the body is composed **by the server** and
only arrives when the mandatory preview is opened — so at the moment somebody picks a thread there
is nothing to append a quote to. The chosen thread is therefore held on its own and merged in
`openPreview`, by `frontend/src/features/projects/handoverThread.ts`. Precedence is **edited body >
thread > template**, and the quote lands after the body, which already ends in the signature.

Holding the thread *apart from* the edited body is the point: `mailEdit` is discarded whenever
편집포맷·레이아웃·기타요청·경로 change, because an edited body no longer matches the handover —
and picking a thread is not one of those things. Stored inside `mailEdit`, a later edit to 기타요청
would silently drop the quote while leaving `RE:` on the subject, and the mail would go out claiming
to be a reply to a thread it no longer quotes. Conversely, picking *or* releasing a thread discards
`mailEdit`, since a body edited before picking has no quote in it and one edited while threaded
has the quote baked in.

No server change was needed: the preview already returns the whole body and the send already accepts
it back as `mailSubject` / `mailHtml`, the same path the PO and invoice mails use. The one thing the
console adds is a length check — `quotedHtml` may be 400,000 characters and `signatureHtml` another
100,000 against a `mailHtml` ceiling of 500,000, so the sum can exceed it. Left to the server that
is a valibot message about a string length; the dialog says instead that the quoted original is too
long and what to do about it.

> **Two defects fixed in the supplied client code.** `getHiworksEmailList` read
> `typeof fi.no === "string"` while checking for `address_no`; `no` is the numeric mail number, so
> the guard was never true, every item mapped to null, and **every list request returned 500** with
> nothing saying why. And the `content` / `text_content` guards were written `typeof x` with no
> comparison — always truthy — so a non-string body would have been concatenated into an outgoing
> mail as `[object Object]`. Both are pinned by regression tests.

### 6.11 품의 올리기 — raising a 지출결의서 from purchase orders

A PM or someone in accounting selects one or more POs — on the PO list in **업무** or on **PO
승인·정산** in 결제 — and raises a 지출결의서 (form `1779`) into Hiworks approval, with one row per
PO and a 합계. Retention and security level are fixed at 5년 / `S`, so the dialog does not ask.

**The console sends no money.** It sends PO ids, the 품의 제목, the 적요 and 비고 a person typed, and
the approval line. Every amount, vendor and date is read server-side from the PO rows — the figures are what the
rest of the application already shows, and a browser that could state an amount could state a
different one. The dialog's amount column is therefore plain text, never an input: a field that
looks editable is a field whose value people believe ends up in the document.

Row mapping (팀장님 2026-12-10): 지출일자 ← the settlement date when the PO has one, else its
deadline; 업체명 ← the translator; 지출금액 ← `poPriceKrw`; 적요 ← blank, typed by the submitter;
비고 ← the PO code, editable, so finance can trace a line back.

**품의 제목** is typed in the dialog and required. It is pre-filled as `지출결의서 - <PO코드>`
(`외 N건` for several) exactly as the mail window pre-fills its subject, so "required" costs the
submitter nothing — while an untitled document, which is all the approval queue would show, cannot
be raised at all. The server collapses any whitespace in it to single spaces: that list renders the
title on one line regardless, so a pasted title with a newline in it is not a two-line title, it is
a title with a gap in the middle.

**Every PO goes through its row scope first**, before the approver list is fetched and before
anything is signed in to — the same ordering as the PO request mail, so a PO the caller cannot see
ends the request with a 404 rather than confirming that their Hiworks account works.

**Approvers are re-fetched on submit**, not trusted from the request body. An id the console
invented, or one that was valid when the dialog opened and has since left the company, is refused
here with a sentence instead of being posted into an approval line that routes to nobody.

**Stored credentials only**, like the mail thread, and for a sharper reason: the document is raised
in the caller's own name, so a typed account would put somebody else's name on it.

#### 첨부파일 — real files on the approval document

The dialog uploads files and the document carries them (팀장님 2026-12-16). Both 품의 screens have
it: 지출결의서 and 품의 기안. Until now 품의 기안 took a dropped file, wrote its **name** into the
붙임 list and told the submitter *"실제 파일은 제출한 뒤 하이웍스에서 붙여 주세요"* — so the document
claimed an attachment that was not there until somebody remembered to add it by hand.

The path is the PO request mail's, with one difference at the end. The browser registers each file,
PUTs the bytes straight to S3, and the dialog holds only a **token**; on submit the server resolves
the tokens, streams each object into `attachFileToCompanyDocument`, and passes the ids Hiworks hands
back to `postCompanyDocumentForApproval` as `pAttachedFile[]`. Nothing reaches the API Lambda as
bytes. Where the mail hands its attachments to a queue, these are uploaded **inside the submission
request** — the document post needs the ids, so there is no attach-afterwards.

**That is why the limits are 10MB and five files, and why they are not a policy.** The submission
runs on the API Lambda behind API Gateway's hard **29 seconds**, and a Hiworks sign-in, an approver
list and the document post are already inside it. Three bounds keep the request finishable: the per-file
and per-set caps, three uploads in flight at a time, and a **deadline** — checked before each upload
starts, because the arithmetic assumes a connection speed nobody here can promise. Hitting it ends
the submission naming the file it stopped at, which is a sentence somebody can act on; the
alternative is a bare 504 the console can only render as "something went wrong", with the document
unraised either way. A mail attachment may still be 1.5GB, because the queue worker has fifteen
minutes.

**A failed upload refuses the whole document.** A 지출결의서 reaching an approver with three of its
five receipts, and nothing saying two are missing, is worse than one that was never raised — the
approver sees a complete-looking document. The S3 objects and token rows are left alone on failure,
so a retry needs no re-upload from the browser; they are removed only once the document is safely in
Hiworks.

**The attachment order is the submitter's**, not the order the uploads finished. Results are written
into their own slot rather than pushed as each arrives — with three in flight, pushing would order
the attachments by upload speed, which on a document listing receipts against numbered rows looks
like a mistake nobody made.

**The upload token records what it was registered FOR** (`AttachmentPurpose`), and a 품의 refuses a
token minted for a mail. Not because either endpoint is reachable without its own grant — both are
gated in the route table — but because the ceilings differ by two orders of magnitude: without it,
somebody holding both grants could register a 1.5GB file through the mail endpoint and name it on a
품의, and the request would run into the gateway's ceiling. A row written before this field existed
reads as a mail upload, which is the only thing it can have been.

**The upload route is gated exactly like the submission it feeds** — `PO_READ` or `INVOICE_READ`,
not the mail upload's `PO_EMAIL`. Somebody in accounting who raises documents but never mails a
translator would otherwise find the file picker failing with a 403 and nothing on screen saying why.
That is a separate path (`/api/v0/attachments/document-uploads`) rather than a `purpose` field on
the body, so the gate stays declared in the route table instead of in a handler.

> 품의 기안's 붙임 list and its attachments are **different things**, and the schema keeps them
> apart: `attachments` is the text printed under 3. 첨부파일, `attachmentTokens` is what is actually
> attached. Writing "붙임 1. 견적서" is not the same promise as attaching the 견적서. Dropping a file
> now does both — upload first, then the line, so a failed upload cannot leave a document claiming a
> file that never went up.

#### `anyPermission` — the first route gated on either of two grants

The feature is reachable from two menus behind two different grants, and somebody in accounting may
hold `INVOICE_READ` without `PO_READ` — which is exactly the person who raises these documents. The
route table could only name one permission, so it gained `anyPermission?: readonly NeotmsPermission[]`,
checked before the single-permission branch. The alternative was `anyStaff` plus a check inside the
handler, and it was rejected: this table is the only place authorization is declared, and a route
whose real gate lives in its body cannot be audited by reading the table. A test asserts no route
carries both forms.

> **How the title and the body reach Hiworks.** `postCompanyDocumentForApproval` first posted the
> document HTML as `pTitle`, **unencoded** — two problems at once. The body is
> `application/x-www-form-urlencoded` and this form is full of `&nbsp;`, so every `&` ended the
> parameter: the document truncated at the first entity and the rest parsed as junk parameters.
> And with the body in `pTitle` the document had no title, which is the one thing an approver sees
> before opening it. It is now `pTitle` (the 품의 제목) and `pContent` (the markup), both
> `encodeURIComponent`-ed — a title needs it just as badly, since somebody typing `A & B` is enough
> to lose everything after it.
>
> `test/neotms.expensedoc.test.ts` posts a title and a document that between them carry `&`, `"`,
> `%` and `+` against a stubbed `fetch`, then parses the body back with `URLSearchParams` and asks
> for both. Removing either `encodeURIComponent` fails it — verified by doing so: the title came
> back as `지출결의서 - A `.

### 6.12 인보이스 발행 from PO 승인·정산 — two ways, one rule

A translator invoice has always been raised from 번역가 인보이스, by picking a translator and then
ticking their POs. Both new paths start from the other end — the POs are already selected in
PO 승인·정산 — and both go through one module, `poInvoiceGroups.ts` (팀장님 2026-12-16):

* **[인보이스 발행]** on the selection. Opens the existing dialog pre-filled, one translator at a
  time, titled `인보이스 발행 — 김번역 (2 / 3)`.
* **정산 창의 '정산과 함께 인보이스도 발행'.** Settles the POs and issues the invoices in one
  operation, with no dialog.

**An invoice bills one translator; a selection does not.** So the selection is split by translator
and each group becomes its own document — the same thing 승인 and 정산 already do with a mixed
selection. Three POs across two translators is two invoices, never one.

**Three kinds of PO are left out, and the dialog says how many of each**: one with no translator
(nobody to bill), one not yet delivered, and one **already on another invoice**. The server refuses
that last one too, but its refusal is all-or-nothing and deliberately does not name the PO — so
without the filter here, the ordinary case ("I selected the month, two are already billed") would
fail the whole invoice with a message that cannot be acted on.

**The total is blank unless it is a real total.** Summing a translator's KRW and USD POs produces a
number with no unit; summing only the rows that have an amount produces one that is short by the
rest. Either way the invoice is still created with its POs attached, the amount is left empty, and
the notice names who needs it typed in. A group with one currency keeps **that** currency — opening
a USD group as a KRW invoice would print a USD figure under a KRW heading.

**정산 + 발행 settles first, and invoices only what settled.** The ordering is forced: a PO must be
delivered or complete to go on an invoice, and it is the settlement that makes it complete. That
also means the rows in hand still carry their pre-settlement state, which is what
`assumeInvoiceable` is for. A PO whose settlement was refused is dropped from the invoice — billing
it would send a translator a document saying they were paid when they were not. `runSequential` grew
`failedItems` for exactly this: a count cannot tell you which ones to leave off.

The invoice it writes is **issued and paid** — 발행일 and 지급일 both the settlement date, 입금
상태 지급완료 — because this flow records money that has already gone out. Leaving it unpaid would
put it on somebody's list of invoices to pay.

> **The preset carries rows, not ids.** The dialog reads 30 uninvoiced POs per translator, and a
> selection can name POs outside that page: an id that is checked but not in the list is invisible
> on screen and missing from the reference total, while still being submitted. The caller already
> holds those rows, so it passes them. The dialog also hands the created invoice back as an object
> rather than having the caller pull a document number out of its Korean success sentence — that
> sentence is prose for a person, and rewording it would quietly break the summary.

### 6.13 번역가 등록 — what the legacy form actually asks

The console's 번역가 form was compared field by field against the legacy one
(`m4/tran/tranForm.asp`) on 2026-12-18. Every legacy field already had a column: **no DDL was
needed**, and db/053 only seeds code values and corrects comments. What was wrong was meaning —
four columns were wired to a different question than the one legacy asks:

| column | legacy | was | now |
|---|---|---|---|
| `tran_work_con` | 근무형태 | "작업 조건", bound to WORK (번역/감수/DTP) | 근무형태, bound to WORKC |
| `tran_calc` | 계산방법 | "정산 기준", free text | 절삭계산 / 반올림계산 + 직접입력 |
| `tran_msg` | 메신저 | "배정 시 참고사항", a PM memo | 메신저, one line |
| `tran_ictax` | 사업소득세 | free text, meaning unknown | the five legacy rates, suggested not enforced |

The `tran_work_con` one was not cosmetic. A migrated 프리랜서 is not in the WORK list, so the
dropdown drew **blank** — and saving any other field on that translator wrote the blank back.

**`tran_give` was deliberately left alone.** Legacy 지급방법 is a payment *term* (2주(국내) /
1달(해외거주)), but the console's 계좌이체 / Paypal / 직접입력 with 원천징수 auto-filled is
`39f7b7f` (2026-12-17) — a decision, not an ETL leftover. Matching legacy there would have deleted
a feature from the day before. The cost is that one column now holds two kinds of value depending on
whether the row came from the ETL or from the console; if the payment term is wanted back it needs
a column of its own.

> **`TRAN_CAT_0..TRAN_CAT_6` are not CAT tools.** `001_schemas.sql` described them as a tool list
> and told the ETL to pivot them into `translator_cat_tool` rows resolved against `cat_tool`. They
> are the seven CAT fuzzy-match bands (Repetitions / 100% / 95~99% / 85~94% / 75~84% / 50~74% / No
> Match) holding per-translator discount **weights**; that pivot turns seven percentages into
> nonsense. The legacy CAT tool is `TRAN_UPRO`. db/053 corrects the comment. No columns were added
> for the weights at first, on a 14-row sample that showed zeroes everywhere — **that was wrong**,
> the sample missed them. They are in use; see 'CAT 가중치' below and db/054.

#### CAT 가중치 — the seven fuzzy-match bands, per translator

`TRAN_CAT_0..TRAN_CAT_6` **are used.** An earlier note here said they were not, on a 14-row sample
that happened to miss every translator who has them.

**There is no house discount schedule.** `catMath.ts` carried
`DEFAULT_CAT_WEIGHTS = [10, 0, 30, 30, 30, 30, 100]` and applied it to every translator who had no
weights of their own. Those numbers were never a default — they are one translator's settings, which
is why a live row carries exactly them. Applying them to everybody priced other people's POs off a
schedule nobody had agreed to, and did it silently, because a plausible total looks like a correct
one. The default is now all zeroes (팀장님 2026-12-18): nothing configured means nothing applied.

A consequence worth knowing: a PO for a translator with no weights shows 물량 0 however many words
are typed. That is the intended signal — "configure this translator first" — and the PO form says so
in words, because otherwise it reads as a broken form.

`translator_cat_tool` now holds them (db/054). That table was created for these seven columns on
the belief that they were a list of CAT tools; it had never been written to — nothing referenced it
and its `cat_tool_id` was `NOT NULL` against an unseeded `cat_tool`, so an insert was impossible —
so db/054 rewrites its shape rather than adding a second table. The migration **counts the rows
first and refuses** if any exist, because it drops a column on the premise that nobody used it.

Columns are named for their band (`cat_rep`, `cat_100`, `cat_95`, …) rather than numbered.
`TRAN_CAT_0..6` being meaningless numbers is precisely how they came to be misread.

> **Explicit zeroes must survive the fallback.** `[0,0,0,0,0,0,0]` is falsy-looking in every way a
> careless check would test, so a `.some(Boolean)` or `w || FALLBACK` discards it — and because the
> default is also all zeroes, that bug is invisible until somebody reintroduces a non-zero default.

**No translator is priced by their name any more (2026-12-20).** One was: `[거래처] Taijia` got a
hard-coded `[10, 0, 30, 60, 60, 100, 100]` whenever nothing was stored, matched on a
whitespace-stripped, lower-cased name. That was the **same mistake** as the default had been — one
account's rates living in code — and `db/etl_taijia_cat_weights.sql` moves the seven numbers into
`translator_cat_tool`, on the row the code was actually hitting. **Run it after the LKTMS load**, not
with the install: it matches on the translator's name, so before the ETL there is no row to find.

```sql
WHERE regexp_replace(lower(t.tran_name), '[[:space:]]+', '', 'g') = '[거래처]taijia'
```

Normalising the same way the JavaScript did is what makes "nothing about this account's pricing
changes" a checkable claim rather than a guess about which row was meant. Weights already entered in
the console win (`ON CONFLICT DO NOTHING`), and the migration reports a count instead of failing,
because a fresh database has no such translator and an aborting migration would block every deploy.

> **db/056 must run before the console that drops the name match.** Afterwards nothing in the code
> knows the name, so if the weights are not in the table yet that account's CAT 물량 comes out 0.
> **Read the NOTICE.** `0 row(s) matched` on the live database means the name is spelled
> differently and the weights have to be entered by hand.

`catWeightsOf(stored)` **does not take a name**. Dropping the parameter, not just the branch, is
what keeps the next exception out: there is nothing left to match on without changing every call
site. Because the weights arrive from a second fetch, the PO form recomputes the CAT total when they
land, or the weight row and the total shown would disagree.

**계산방법 is stored as `A` / `B`**, not as Korean text — those are the legacy radio values
(A = 절삭계산, B = 반올림계산) and what the live rows contain. The console shows the Korean label and
writes the letter, so the column holds one vocabulary.

#### 단가표 — language pairs and what each is paid

Legacy `m4/tran/tranLangList.asp`, table `translator_rate` (TRANTB_LANG). **No DDL** — the table,
its columns and `translator_rate_log` were all already there; only API and UI were missing. The
columns are the legacy screen's six: 작업구분 · 출발어 · 도착어 · 기준 · 화폐단위 · 단가.

Editing is in the translator dialog, for registration and for an existing translator alike.

**One difference from legacy, on purpose.** Legacy POSTs each line on its own (`GUBUN=REGIST` /
`MODIFY`). Here the lines are edited on screen and the **whole card** is submitted with 저장, in the
same transaction as the translator — the `CustomerContactsSyncOps` pattern, for the same reason it
was used there. Registration has no translator id until the insert returns, so per-line saving has
nowhere to put a line; and one transaction means a refused line cannot leave a translator saved
with the wrong rates.

Three rules the code holds down, each the quiet kind of failure:

* **Absent and empty are different.** Absent `rates` = leave the card alone, which is what makes a
  PATCH of a phone number safe. `[]` = retire every line. The console additionally **refuses to
  send a card it has not loaded**: the card is fetched separately, so 저장 pressed in that gap would
  otherwise post `[]` and delete a rate card by being quick.
* **Removal retires, never deletes** (`active = false`, like customer contacts and the legacy STATE
  flag). A rate is the evidence for what a past PO paid; deleting it leaves settled POs explained
  by nothing. `tran_langs` already filters on `active`, so a retired pair stops being advertised at
  once.
* **The cost is a string end to end.** `numeric(18,2)` routed through a JSON double comes back a
  cent short, silently, on the number somebody is paid.

The journal keeps **before-images**. `translator_rate_log` has no column saying what kind of change
happened, so a log of new values could not be told from the live row; writing the old values gives
it one meaning — everything in it is a rate no longer in force. An insert writes no log entry (the
row's own `created_at` is that record), and an unchanged line writes none either, or saving a phone
number would append a copy of the whole card.

> **The journal cannot express a deletion distinctly.** A retired line and an edited line both
> leave a before-image, and nothing says which. Telling them apart needs an action column on
> `translator_rate_log`.

##### The card prices POs (2026-12-20)

For its first day the rate card was **displayed and edited and priced nothing**. The PO form's 단가
came from one place: `LastPoPriceOps`, the most recent previous PO for the same translator, language
pair and work type. A PM could agree a new rate, enter it, and still have the form quietly suggest
last month's price.

`GET /api/v0/pm-sheet/last-price` now answers from **two sources, in this order**:

1. **The rate card** — `TranslatorRateMatchOps`, the agreed price. `source: "rate"`.
2. **The last PO** — `LastPoPriceOps`, what they were actually paid last time. `source: "po"`.

The agreement beats the history, because that is what an agreement is. The fallback stays because
most cards are still empty, and removing it would turn "suggests a price" into "suggests nothing" for
nearly every translator. The PO form labels which one it used — 단가표의 단가 and 지난 발주의 단가
mean different things, and the second may be exactly what the PM is trying to change.

Which line answers:

* The **language pair matches exactly, NULL included** (`IS NOT DISTINCT FROM`), so a PO with no
  languages matches only a line with no languages.
* The **work type is looser**: a line with no 작업구분 is the rate for that pair whatever the work is,
  which is how the legacy screen was filled in. An exact work-type match outranks it; asking with no
  work type prefers the line that has none. `id DESC` breaks the rest.
* A line with **no price does not answer at all** — a pair can be entered before the rate is agreed,
  and "there is a rate and it is nothing" is the wrong reading. Staying silent lets the last PO answer instead.
* Retired lines (`active = false`) are out, as everywhere else.

Two deliberate choices about shipping it:

* **The route keeps its path.** `last-price` is no longer the whole truth, but renaming it would
  force the console and the lambda to deploy together. `source` is additive — an older console
  ignores the field and still gets a better price — and the console types it optional, which is the
  lesson from the `/translators/:id/rates` shape mismatch.
* **The suggestion now fires on every new PO**, not only the ones opened from the sheet's [발행], and
  it asks with the form's **own** languages and work type rather than the draft's, because a PO
  opened by hand has no draft and the PM picks the pair inside the dialog. It fills an **empty** 단가
  only, the guard sitting inside the `setForm` updater so a slow response cannot overwrite something
  typed while it was in flight. An existing PO is never repriced on open.

#### 파일첨부 — files held against a translator

Legacy `TRAN_FILE_1..TRAN_FILE_5`. `translator_file` already existed and already had the right
shape, so this is API and UI only.

The same presigned-upload pattern as the PO mail and 품의 attachments — the browser PUTs straight to
S3 and the server only ever sees a token — with three differences that matter:

* **The object is permanent.** It lands under `translator/`, and `NeotmsStorage` expires `tmp/` and
  `po-request/` **by prefix** with no catch-all rule, so nothing deletes it. That is permanence by
  the *absence* of a rule, which is fragile, so a test asserts that every expiry rule on that bucket
  names a prefix. An unscoped rule added later would delete signed NDAs.
* **The upload has no owner yet.** Legacy attaches files on the registration screen, where the
  translator has no id — it is decided by the save, after every upload has finished. So
  `translatorId` is optional on the register call and the token is the owner until the save binds it.
* **Files are resolved before the row is written.** Everything that can be wrong with an attachment
  is knowable without touching the database, so a bad token refuses the whole save with nothing
  created. The other order leaves a translator saved and their CV missing, with no way to tell which
  half happened.

Removing a file deletes the row and **not** the S3 object, which is what `translator_file`'s own
comment in db/001 calls for: a delete is one click, the object may be the only copy of a signed
document, and versioning is enabled only on the retained bucket.

### 6.3 `005_access_control.sql` — the permission grants

What this file is now: seven grant blocks, one per named role, plus
`sys_role_grant_all_permissions('NEOTMS_SYSADMIN')` for the superuser — **255 rows** of
`sys_role_permission` between them. There is no DDL in it; the table, the vocabulary CHECK and the
grant function are all `001`'s, because two definitions of `sys_role_permission` is how they come to
disagree.

| role | code | permissions |
|---|---|---|
| 시스템관리자 | `NEOTMS_SYSADMIN` | 61 — the whole vocabulary, via the function |
| 프로젝트 매니저(PM) | `PRJ_MGR` | 35 |
| 영업담당자 | `SALES_MGR` | 31 |
| 대표자 | `CEO` | 30 |
| MICE | `NEOTMS_MICE` | 26 |
| IMC | `NEOTMS_IMC` | 25 |
| L10N | `L10N` | 25 |
| 경영지원부 | `NEOTMS_HRMGMT` | 22 |

**These grants are a record, not a design.** They are the live dev database as it stood on
2026-12-21, exported as `role.csv` + `role_permissions.csv` and written out per role. Every one of
the 255 rows was checked against `001`'s vocabulary — none unknown, and none of the 61 names left
ungranted. Where a role's list is uneven (IMC has `PO_EMAIL` and MICE does not; 대표자 has no
`MY_INFO_READ`) that is the history of 사용자 관리 over 2026-11 and 2026-12, and the per-role notes
in the file say so rather than tidying it.

**Three role codes were not taken from the export.** 경영지원부, IMC and MICE were created by hand in
사용자 관리, so dev holds them under codes `newRoleCode()` minted — `ROLE_` plus 32 hex digits, random
per database and meaningless anywhere else. `002` gives them `NEOTMS_HRMGMT`, `NEOTMS_IMC` and
`NEOTMS_MICE`, and the grants follow `002`. Nothing in `lambdas/` or `frontend/src` reads any of the
three by code.

**Two role codes must stay bare.** `PRJ_MGR` and `SALES_MGR` are read by the application in five
places — `NeotmsSheetAccess.ts`, `NeotmsPmSheet.dbops.ts`, `NeotmsAssignable.dbops.ts`,
`frontend/src/shared/sheetKinds.ts` and `frontend/src/apis/billing.api.ts`. A prefixed
`NEOTMS_PRJ_MGR` would be a role that exists and matches none of them: the PM worksheet, the 영업
worksheet, 담당영업 eligibility and 청구 요청 would each find nobody, with nothing logged.

**`PRJ_MGR` is the one role without `PROJECT_BILLING_SECTION`**, which is `db/050`'s rule from
2026-12-17: every role *except* PM sees the 청구 확인·정산 확인 칸 on 프로젝트 상세. It reads like an
omission in the block with the most permissions, so it is the likeliest grant to be "fixed" by
mistake; a test pins it.

**Nothing is granted to nobody any more.** `003` used to withhold two permissions on purpose and
name both. Both reasons expired — `PO_EMAIL` has a feature behind it now, and 나의 업무 grew from one
worksheet to four — and the export grants both. What is left is eight permissions held by
시스템관리자 **alone**, all administrative (`MAINTENANCE_*`, `STAFF_READ`/`UPDATE`, `ROLE_ADMIN`,
`ERROR_REPORT_READ`); a ninth name joining them means a business permission was added to `001` and
never granted to a role that does business.

The superuser's grant goes **through the function, never through a list**.
`sys_role_grant_all_permissions` reads the vocabulary back out of `ck_sys_role_permission`, so the
superuser cannot drift from the schema; a hand-typed list here could, and the symptom would be a
screen refusing somebody whose role reads 시스템관리자 on the admin page — nothing errors and nothing
logs.

`staff_attribute` is seeded **empty**. `NEOTMS_USER_ATTRIBUTE_SUPERUSER` overrides every permission
check, and the first real one arrives through `staff_bootstrap_superuser()` on the first sign-in of
a holder of LPX's `lpx.admin.access` authority — so the right comes from the account system, where
it can be taken away again, rather than from a row somebody inserted here.

> **What this file used to be.** Until the squash, `003` migrated a live database off the legacy
> menu × action matrix (`sys_role_auth`, 11 menus × `role_1`…`role_5`) onto named permissions, and
> derived `staff_attribute` from every column that names a person. It was rehearsed against two real
> PostgreSQL databases and it had a step that could not be taken back. None of that applies to a new
> database — the translation matched no rows — so it is gone, along with the `role_1`…`role_5`
> mapping that was never confirmed against the legacy ASP source. Git history has it if the question
> of what happened to the production permissions ever comes up.

### 6.14 The squash — what changed, and what to check it against

`db/` held fifty-six numbered migrations plus `001`. They are now three install files, one ETL file
and the `verify_search_*` files. This section is the record of what the squash changed on purpose, because
everything else was checked to be identical (§6).

**The schema is byte-for-byte the same database.** Both chains were built into throwaway PostgreSQL
instances and diffed on a ten-section fingerprint. 882 columns, 312 constraints, 218 indexes, 65
sequences, 2 views, 3 triggers, 3 extensions: **zero differing lines**. The 38 lines that do differ
are 19 comment texts that were rewritten (a comment that named a migration as the place to look now
names `001`, and five that described a column that does not exist were corrected against
`information_schema`) and one CHECK that the generator re-rendered.

**`001` reads differently from a catalogue dump, deliberately.** `IN (...)` rather than
`= ANY (ARRAY[...])`, `BETWEEN 0 AND 100` rather than the pair of comparisons, no `public.` prefix on
the 118 index statements, and `extensions.` back on every PGroonga and trigram operator class —
that last one is not cosmetic: a role without `extensions` on its `search_path` gets
`operator class "pgroonga_text_regexp_ops_v2" does not exist` from the first index statement in the
file, which reads as "PGroonga is broken" and mentions nothing about `search_path`. A test asserts
the qualification.

**`002` was reseeded from the production code list.** The 209 child codes carry their LKTMS ids
(`LANG_000042`, `WORKC_000001`) rather than Korean words, which is the change with the widest reach:
`sys_code.code` is the value 28 foreign key columns store, so the console now sends an opaque code
and displays the name beside it. Five corrections were applied to the list and are listed in the
file's own header, with the three duplicate English abbreviations that were left alone and why.

**The 22 domain rows are coded by their domain name, not by the list's `<NAME>_000000`.** This is the
only place the seed departs from the list. The console filters the code list with
`row.codeParent === domain` and `CODE_DOMAIN` names the domains `FIELD`, `WORK`, `WORKC`, `UNIT`,
`LANG`, `UPRO` — seeded verbatim, those six dropdowns come up empty with nothing logged anywhere. It
costs nothing the list was protecting: no foreign key from a business table points at a domain row,
and every child keeps its id exactly.

**Two `sys_code` rows were added that no migration ever seeded**: the PRJCAT rows NAMED `IMC` and
`MICE` (`PRJCAT_000008` and `PRJCAT_000009`). Four lambdas identify an IMC project with `prj_field IN
(SELECT code FROM sys_code WHERE code_parent = 'PRJCAT' AND code_name = 'IMC')`, and no seed file
ever created that row — `db/031_imc_forms.sql` said so in Korean, in a comment: the row had been
typed into dev by hand. What those four lambdas match on is the **name**, so the codes are free; they
cannot be `IMC` and `MICE` in any case, which JOBTYPE already holds and `sys_code.code` is unique
across the whole table.

**The seed marker changed from `seed-010` to `neotms-seed`.** It is what `created_by` carries on
every seeded row, so "did this come from the install or from an administrator" stays answerable.
Nothing in `lambdas/` or `frontend/src` reads either value.

**`db/056_taijia_cat_weights.sql` became `db/etl_taijia_cat_weights.sql`.** It is an ETL-time data
step, not schema: it matches a translator by name, and production has no translators until the LKTMS
load has run. Naming it by what it does rather than by a number is what keeps it out of the install
sequence.

## 7. Local development

```bash
cp frontend/.env.example frontend/.env.local
# set NEOTMS_DEV_API_TARGET to the ConsoleUrl output of a dev deploy
npm run dev            # Vite on http://localhost:5173, proxying /api/* to that target
npm run lint:site
```

`http://localhost:5173` is the dev stage's only extra allowed origin, and the dev OIDC redirect URIs
point there — which is why local development works against a deployed dev backend with no further
configuration.

`frontend/.env.local` is the console's entire configuration, and it is dev-only. There is deliberately
no client id, no issuer and no API base URL in the bundle: the Lambda runs the whole PKCE flow, and
the API is same-origin so every call is a relative path. The practical consequence is that a build
made on a laptop cannot be pointed at the wrong backend, because it carries no backend address at all.

---

## 8. Day-to-day commands

| Command | What it does |
|---|---|
| `npm run build` | Type-check against `tsconfig.app.json` — the same gate every `cdk` command runs. |
| `npm run watch` | The same, in watch mode. |
| `npm test` | jest, four suites. CDK assertions against the synthesized template, plus ones that parse `db/*.sql`, the routing table, the generated SQL and a few frontend files as text — see below. |
| `npx cdk diff` | Compare the deployed stack with local state. Add `-c stage=prod` for prod. |
| `npx cdk synth` | Emit the CloudFormation template. |
| `npm run build:site` | Install and build the console only. |

> **`npm run build` and `npm test` are not interchangeable, and neither is enough on its own.**
> `tsconfig.app.json` includes `test/**`, so the deploy gate follows a test's imports **into the
> console** — a client module written with the `@/` alias typechecks in `frontend/` and fails here,
> because the root project has no `paths` for it (TS2307, 2026-12-16). Jest deliberately does not
> map that alias either, so the two agree: a client module a test imports uses relative paths. Run
> `npm run build`, `npm test`, and `npm --prefix frontend run build` before calling a change done —
> the first is the one that breaks a deploy, and it is the one easiest to skip while working on the
> console.

### Why a third of the suite reads source files as text

Unusual enough to explain, because it looks like laziness and is not. There is no database in CI and
no browser, so the properties most worth protecting here are not reachable by executing anything:

- **A `db/*.sql` file is applied by a human pasting it into the Supabase SQL editor.** So the tests
  assert the house rules that make that work — no `:name` placeholders (that is this application's
  own query-layer convention, and `psql` answers `42601 syntax error at or near ":"`), no
  `\`-prefixed meta-commands, no `BEGIN`/`COMMIT`, and `SET search_path` pinned on every function.
  The `verify_search_*` files are the deliberate exceptions and are named as such in that test.
- **Security properties that are true by *absence*.** `staff_self_register` is safe because it has no
  parameter that could carry a role and no branch that adopts a row by email; `SelfProfileSchema` is
  safe because it has no field named `roleId`, `viewScope`, `active` or `lpxSub`. A test can check
  that something is missing from a file. Nothing else can — and both of these are exactly the kind of
  thing a well-meaning refactor adds back ("let the bootstrap reuse this function").
- **The routing table's tiers.** Precisely two routes carry `account: true` — the one that explains
  why there is no staff row and the one that creates it. That count is the security boundary for
  unregistered callers, so the test asserts the number, which makes growing the list a deliberate
  act with a failing test attached rather than one more line in a table.
- **Branch ordering in the console, and Korean notice text.** `NeotmsApp.tsx` must test
  `registration` *before* `nav.length === 0`, because `menus` is `[]` before approval and the reverse
  order shows somebody who has never signed up a screen telling them to request permissions they
  cannot be given yet. No type error, no runtime error, just the wrong screen. Likewise the two
  approval notices are asserted character-for-character, including a spacing difference between them
  that is intentional, because reflowing JSX is the sort of edit nobody re-reads.
- **Lists in three files that have to stay equal.** The currency seed in `004_initial_seeding.sql`, the hardcoded
  `COIN_CODES` in `frontend/src/apis/neotms.codes.ts` and `CURRENCY_CODES` in
  `lambdas/neotms/nodejs/neotms/NeotmsCurrency.ts` are a matched set with no endpoint between them to
  reconcile them, so tests parse all three and compare them in both directions (retired `CNY` being
  the one documented exception, asserted by name), and another reads the `?? 'KRW'` default out of
  each of the five registration modals and requires the seed to contain it. Each direction of drift
  fails differently and none of them is a type error: a currency in the console but not the seed is a
  dropdown entry that cannot be saved; in the seed but not the console, a row that appears nowhere;
  and **in the console but not the fetcher's list, a currency the system books jobs in and never
  collects a rate for** — so every open position in it reports its stored `*_price_ksum` forever
  while every other currency is revalued at today's rate, which is two screens disagreeing with
  neither looking wrong. The report dimensions are a second such set — `REPORT_DIMENSIONS` in
  `NeotmsReport.dbops.ts`, the `groupBy` picklist in `ReportQuerySchema`, and `REPORT_GROUPS` on the
  frontend — and a test compares all three, because an entry present in the dropdown and absent from
  the picklist is a `400` on a selection the console itself offered.
- **One definition of revenue, asserted by importing it.** Every KRW figure comes from the four
  constants in `NeotmsMoney.ts`, and the report, dashboard, rollup and list tests assert the
  generated SQL **against the imported constant** rather than against a pasted literal. A literal
  would be a second definition of revenue living in the test file, which is the exact failure the
  module exists to prevent. The same suite also pins the list sorts to `*_price_ksum`: `sortAlias`
  slices a sort target at the first dot, so pointing one at the converting `CASE` expression stalls
  the keyset cursor **silently** — the page loads, and the second page is the first one again.

The tests that do this read whole files and match on statements rather than fragments — a lesson from
writing them, since the prose comments in this codebase quote the code they are explaining, and an
`indexOf` on a bare condition cheerfully finds the comment above the branch instead of the branch.

---

## 9. Operational notes

**The connection budget is 40, and it is the binding constraint.** `reservedConcurrentExecutions: 20`
(in `NeotmsApi.ts`) times a pool `max` of 2 (in `PostgresUtils.ts`) is the ceiling on Supavisor
client connections this function can hold. Raise either number without checking the Supabase
project's connection limit and a traffic spike presents as **connection exhaustion rather than as
slowness** — requests fail instead of queueing, which is a much worse failure for a user to meet.

This is also why the rate fetcher carries `reservedConcurrentExecutions: 1`, which is a correctness
ceiling and not a prudent one. Two concurrent runs write the same quotes for the same day through
the same `ON CONFLICT` upsert — harmless in itself — but every pair of them holds two of the forty
client connections the API is waiting on. More to the point, a run that overlaps itself means the
previous one has not finished, which only happens when the upstream is hanging, and the right
response to a hanging upstream is one pending request rather than a growing fleet of them. The
reservation also keeps the fetcher out of the unreserved pool the API's twenty are carved from.

This is also why **sessions are in DynamoDB, not in Postgres.** A cookie check on every authenticated
request would spend that budget on requests that end in a 401 and read nothing. On the Aurora variant
the argument was cost (a session read on every request would have held the cluster awake, ~$48/month
in ACU floor to check cookies); Supabase bills flat compute, so the cost argument is gone and the
connection argument carries the decision on its own. See `NeotmsSession.dbops.ts`.

**Transaction mode means no prepared statements and no session state.** Port 6543 hands back a
different server connection per transaction, so anything that outlives one statement is unsafe:
`PREPARE`, session-level `SET`, `LISTEN`/`NOTIFY`, advisory locks, temp tables. node-postgres only
prepares a query that has a `name`, so the rule in practice is **never give a query a name.**

**Never attach the Lambda to a VPC.** CDK will create a NAT Gateway (~$43/month) to give it egress,
which is close to half the project's monthly budget for no benefit — the database is reached over the
public internet either way. Two tests guard this (no NAT Gateway, no EIP) plus a third asserting the
function has no `VpcConfig` and a fourth asserting no VPC exists at all.

**Keyset pagination, not `OFFSET`.** The reason has changed but the conclusion has not. The Data
API's 1 MiB result cap is gone, but Lambda still caps a response at 6 MB, and `OFFSET` on a large
table makes the database count rows it then throws away. `NEOTMS_PAGE_SIZE_MAX` is 200; a report too
large for the response payload spills to the export bucket and the caller gets a presigned URL.

**Report exports no longer involve the database.** On the Aurora variant the 1 MiB cap forced them
out through `aws_s3.query_export_to_s3()`, which refuses any bucket that is not SSE-KMS — hence a
customer-managed key, its alias, its rotation and an IAM role the *cluster* assumed. Over a socket
the Lambda renders the XLSX itself and writes it, so the export bucket is plain SSE-S3 and the key
and role are deleted. A test asserts the bucket is `AES256` and that the stack contains no KMS key.

**There is no SLA on the database, and no multi-AZ failover.** Supabase's uptime commitment on the
paid tier is not an AWS-style SLA with credits, and a project restart is a few minutes of total
outage. This was an accepted trade — the legacy system it replaces has no SLA either — but it should
be a known trade rather than a discovered one.

**System mail (Mailgun) is wired, but nothing sends through it yet.** The mail NEOTMS sends today
goes out from the user's own Hiworks account. For a future no-reply mail, `sendMailgunMail()` in
`lambdas/neotms/nodejs/neotms/mail/NeotmsMailgunMail.ts` is ready to call: it reads the API key
**and** the sending domain from the secret named by `config.mail.mailgunSecretName`
(`neotms-dev/mailgun` / `neotms/mailgun`), and the API function is granted read on exactly that name
(`-??????`, as for the KEXIM key). The secret is created by hand, once per stage:

```bash
aws secretsmanager create-secret --name neotms-dev/mailgun \
  --secret-string '{"apiKey":"<mailgun-api-key>","domain":"<sending-domain>"}'
```

Both fields are required; a bare key is refused, because a key without its domain cannot send.
The domain is deliberately not a config value, so the pair is always rotated and copied together.
The sender is `config.mail.mailFromAddress`, or `no-reply@<domain>` when that is blank.

**The rate fetcher has no dead-letter queue, no retries and no alarm, deliberately.** The next run is
five minutes away and will do exactly the same work against the same upstream, so a retry only makes
a failed fetch cost two API calls instead of one; and a DLQ would collect events whose payload is
empty, because EventBridge sends a schedule tick rather than data — there is nothing in the message
to reprocess. `retryAttempts: 0` is set explicitly on the target too, since EventBridge otherwise
retries a failed invocation for up to 24 hours, which during a KEXIM outage means a backlog of
identical attempts competing with the schedule that supersedes them.

What is actually worth watching is **not an error at all**: `fx_rate_latest` going stale while every
invocation reports success, which is what happens if the upstream starts answering with an empty
result set. That is a query against the database, not a Lambda metric — the staleness `SELECT` at the
foot of `db/014_fx_rates.sql`. More than about four days is a dead fetcher rather than a long
weekend. The handler rethrows rather than swallowing, so genuine faults (an unreachable database, a
refused secret) do show up in the function's error metric.

**`prod` retains data on destroy — but "data" no longer means the database.** `protectData: true`
sets `RETAIN` on the buckets, the session table and the password secret. The database itself is at
Supabase and is **completely unaffected by `cdk destroy`**, which cuts both ways: the stack is safe to
tear down, and tearing it down protects nothing. Deleting the Supabase project is a separate,
irreversible act performed in a different console.

**One stack, not a data stack plus an app stack.** Cross-stack references become CloudFormation
exports, and an export cannot change while anything imports it — so renaming a bucket would turn into
a three-deploy dance. For a system two people maintain, one-step deploys are worth more than the
blast-radius isolation, particularly since the data resources carry `RETAIN` in production anyway.
