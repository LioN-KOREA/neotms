// SPDX-License-Identifier: MIT
//
// 나의 업무 시트 구분선 (팀장님 2026-11-30).
//
//   * 구분선은 행을 따로 차지하지 않는 '선' — 표시가 붙은 빈 줄 위 가장자리에 그린다(칸을 합치지 않는다).
//   * 구분선 아래: 구분선(빈 행) → 라벨 → 빈 행 → 라벨 … → (빈 행 → 라벨 아닌 행).
//   * 새 일반 인계 행은 구분선 위로 — 빈 자리가 없으면 구분선 바로 위에 끼운다.
import { readFileSync } from "fs";
import { join } from "path";
import {
  DIVIDER_COLOR,
  DIVIDER_H,
  DIVIDER_STYLES,
  dividerBackground,
  labelsBelow,
  placeAboveDivider,
  relayoutZone,
} from "../frontend/src/features/pmsheet/divider";
import { liveFreeRows } from "../frontend/src/features/pmsheet/freeRows";
import type { LabelSpan } from "../frontend/src/features/pmsheet/labels";

const span = (id: string, start: string, members: string[], end: string, order: string[]): LabelSpan => ({
  id,
  label: { id, jobId: start.startsWith("f:") ? null : start, place: null },
  start,
  end,
  startIdx: order.indexOf(start),
  endIdx: order.indexOf(end),
  members,
});

describe("divider zone layout (2026-11-30)", () => {
  // j1 · A(jA, f:2 item, f:3 end) · f:4 구분선 · f:5(빈) · B(jB, f:7 item, f:8 end) · j9
  const order = ["j1", "jA", "f:2", "f:3", "f:4", "f:5", "jB", "f:7", "f:8", "j9"];
  const A = span("A", "jA", ["f:2"], "f:3", order);
  const B = span("B", "jB", ["f:7"], "f:8", order);
  const live = (s: string) => !s.startsWith("f:") || ["f:2", "f:3", "f:4", "f:7", "f:8"].includes(s);

  test("labels below the divider", () => {
    expect(labelsBelow(order, "f:4", [A, B]).map((s) => s.id)).toEqual(["B"]);
    expect(labelsBelow(order, "f:99", [A, B])).toEqual([]);
  });

  test("move a label below: divider, then labels one blank row apart, plain rows last", () => {
    const next = relayoutZone(order, "f:4", [A, B], ["B", "A"], live);
    expect(next).toEqual(["j1", "f:4", "jB", "f:7", "f:8", "f:-1", "jA", "f:2", "f:3", "f:-1", "j9"]);
  });

  test("reorder inside the zone", () => {
    const moved = relayoutZone(order, "f:4", [A, B], ["B", "A"], live);
    const A2 = span("A", "jA", ["f:2"], "f:3", moved);
    const B2 = span("B", "jB", ["f:7"], "f:8", moved);
    expect(relayoutZone(moved, "f:4", [A2, B2], ["A", "B"], live)).toEqual(["j1", "f:4", "jA", "f:2", "f:3", "f:-1", "jB", "f:7", "f:8", "f:-1", "j9"]);
  });

  test("new handover goes above the divider: first empty row, else a new row right above", () => {
    const free = (s: string) => s === "f:1";
    expect(placeAboveDivider(["j0", "f:1", "f:2", "jN"], "f:2", ["jN"], free).order).toEqual(["j0", "jN", "f:2", "f:-1"]);
    const r = placeAboveDivider(["j0", "f:1", "jN"], "f:1", ["jN"], () => false);
    expect(r).toEqual({ order: ["j0", "jN", "f:1", "f:-1"], moved: true });
    expect(placeAboveDivider(["jN", "f:1"], "f:1", ["jN"], () => true).moved).toBe(false);
  });

  test("a divider-only row stays (it is not an empty row)", () => {
    expect(liveFreeRows([{ pos: 3, values: {}, divider: "sea" }]).length).toBe(1);
  });

  test("three thin patterns that join across cells", () => {
    expect(DIVIDER_STYLES.map((d) => d.name)).toEqual(["무지개", "바다", "바람", "빗줄기", "동물 친구들", "빼꼼냥이", "요가 친구들", "선글라스 냥이", "분홍 꽃밭", "흰 꽃 물결", "꽃 물결선", "토마토 칸", "청록 꽃줄", "초록 꽃길", "오렌지 넝쿨", "노란 들꽃", "분홍 데이지", "귤", "레몬 블루베리"]);
    expect(DIVIDER_H).toBe(37); // 무늬 28px(처음의 두 배) + 여백 4·4 + 행 사이 선 1
    expect(dividerBackground("sea", 100).backgroundPosition).toBe("0 36px, -100px 4px");
    expect(dividerBackground("sea", 0).backgroundSize).toBe("100% 1px, 240px 28px");
    expect(dividerBackground("wind", 0).backgroundRepeat).toBe("no-repeat, repeat-x");
    expect(dividerBackground("rainbow", 50).backgroundImage).toContain("linear-gradient");
  });

  test("wind: three curled gusts that wrap across tiles; rain: slanted strokes (2026-12-01)", () => {
    const wind = decodeURIComponent(dividerBackground("wind", 0).backgroundImage);
    // 세 줄 × 60px 마다 하나 × 앞뒤 칸(-120·0·120) = path 18개, 각 끝에 말림(arc) (2026-12-01 다시).
    expect(wind.match(/<path /g)?.length).toBe(18);
    expect(wind.match(/translate\(-120 0\)/g)?.length).toBe(6);
    expect(wind).toContain(" A ");
    const rain = decodeURIComponent(dividerBackground("rain", 30).backgroundImage);
    // 길쭉한 물방울 26개, 크기가 서로 다르다 (2026-12-01).
    expect(rain.match(/<path /g)?.length).toBeGreaterThanOrEqual(26);
    expect(new Set(rain.match(/A\d+\.\d+/g)).size).toBeGreaterThan(10);
    expect(dividerBackground("rain", 30).backgroundPosition).toBe("0 36px, -30px 4px");
  });
});

describe("divider wiring (2026-11-30)", () => {
  const sheet = readFileSync(join(__dirname, "../frontend/src/features/pmsheet/PmSheet.tsx"), "utf8");
  test("menu, panel, line, borders while sorted", () => {
    expect(sheet).toContain(`<MenuGlyph kind="divider">〰</MenuGlyph> {props.divider ? '구분선 무늬 바꾸기' : '구분선 추가'} ▸`);
    expect(sheet).toContain(`<MenuGlyph kind="zone">⤵</MenuGlyph> 구분선 {props.moveTargets.length > 1`);
    expect(sheet).toContain("다른 곳의 별도 관리 프로젝트");
    expect(sheet).toContain("height: dividerAt.has(String(r.rowId)) ? h + Math.round(DIVIDER_H * z) : h");
    expect(sheet).toContain("withGroupEdges(c.style, { l: ci === 0, r: ci === cells.length - 1, t: true, b: true }, color, '2px')");
    expect(sheet).toContain("placeInBlanks(order, plain, freeRows,");
    // 실행취소·재실행은 한 줄로 차례로 — 앞 저장이 끝난 뒤 (2026-12-01)
    expect(sheet).toContain("historyQueue.current = historyQueue.current.then(async () => {");
    expect(sheet).toContain("for (let i = 0; i < 320 && busy(); i++)");
    expect(sheet).toContain("await qc.invalidateQueries({ queryKey: sheetKey })");
  });
});

describe("prepayment form inputs (2026-12-01)", () => {
  const view = readFileSync(join(__dirname, "../frontend/src/features/prepayments/PrepaymentsView.tsx"), "utf8");
  test("supply/vat show thousands commas, paid day uses the shared date field", () => {
    expect(view).toContain('<NumberInput\n              id="pp-supply"');
    expect(view).toContain('<NumberInput\n              id="pp-vat"');
    expect(view).toContain('<DateField\n          id="pp-paid"');
  });
});

describe("PO list search bar (2026-12-01)", () => {
  const view = readFileSync(join(__dirname, "../frontend/src/features/purchaseorders/PurchaseOrdersView.tsx"), "utf8");
  const css = readFileSync(join(__dirname, "../frontend/src/shared/ui/ui.module.css"), "utf8");
  test("reset button beside search, no recent-term clear, steppers inside the field, top-aligned", () => {
    expect(view).toContain('<RecentSearchHints id="of-q-recent" recent={recent} clearable={false} />');
    expect(view).toContain("초기화");
    expect(view).not.toContain("조건 해제 (");
    expect(view).toContain('<SearchFieldPick id="of-field"');
    expect(css).toContain(".poSearchBar { flex-wrap: wrap; align-items: flex-start; row-gap: 10px; }");
  });
});

describe("job list columns (2026-12-01)", () => {
  const view = readFileSync(join(__dirname, "../frontend/src/features/jobs/JobsView.tsx"), "utf8");
  test("작업코드 / 작업명 / 프로젝트 / 고객사 / 종류 / 담당PM / 출발어 / 도착어 / 물량 / 단가 / 총액", () => {
    expect(view).toMatch(
      /<th>작업코드<\/th>\s*<th>작업명<\/th>\s*<th>프로젝트<\/th>\s*<th>고객사<\/th>\s*<th>종류<\/th>\s*<th>담당PM<\/th>\s*<th>출발어<\/th>\s*<th>도착어<\/th>\s*<th>물량<\/th>\s*<th>단가<\/th>\s*<th>총액<\/th>/,
    );
    expect(view).toContain("onOpen={() => setSwappingType(row)}");
  });
});

describe("project list columns (2026-12-01)", () => {
  const view = readFileSync(join(__dirname, "../frontend/src/features/projects/ProjectsView.tsx"), "utf8");
  test("코드 / 프로젝트명 / 고객사 / 영업담당 / 총괄PM / 기간 / 진행 / 수락 / 입금 / 관리", () => {
    expect(view).toMatch(/<th>코드<\/th>\s*<th>프로젝트명<\/th>\s*<th>고객사<\/th>[\s\S]*?<th>영업담당<\/th>\s*<th>총괄PM<\/th>\s*<th>기간<\/th>\s*<th>진행<\/th>/);
    // 추가 총괄PM 도 같은 칸에 (db/031).
    expect(view).toContain("<td className={ui.cellMuted}>{[...new Set([row.prjPmName, ...(row.prjPmExtraNames ?? [])].filter(Boolean))].join(', ') || '-'}</td>");
  });
});

describe("job & project search bars follow the PO list (2026-12-01)", () => {
  const read = (f: string) => readFileSync(join(__dirname, "..", f), "utf8");
  test("screens: date-kind toggle, date range, field pick, reset", () => {
    for (const f of ["frontend/src/features/jobs/JobsView.tsx", "frontend/src/features/projects/ProjectsView.tsx"]) {
      const v = read(f);
      expect(v).toContain("className={`${ui.filterBar} ${ui.poSearchBar}`}");
      expect(v).toContain("<DateKindToggle");
      expect(v).toContain("<SearchFieldPick");
      expect(v).toContain("clearable={false}");
      expect(v).toContain("초기화");
      expect(v).not.toContain("조건 해제 (");
    }
  });
  test("server: whitelisted one-field search and the job start range", () => {
    const { fieldSearchClauseFor } = require("../lambdas/neotms/nodejs/neotms/NeotmsQuery");
    const { JOB_FIELD_SEARCH, JobListOps } = require("../lambdas/neotms/nodejs/neotms/jobs/NeotmsJob.dbops");
    const { PROJECT_FIELD_SEARCH } = require("../lambdas/neotms/nodejs/neotms/projects/NeotmsProject.dbops");
    expect(fieldSearchClauseFor(JOB_FIELD_SEARCH, "customer", "서울").fragment).toBe("AND p.cus_code_name ILIKE :f_field_term");
    expect(fieldSearchClauseFor(PROJECT_FIELD_SEARCH, "sales", "김").fragment).toContain("p.prj_mgr_name");
    expect(fieldSearchClauseFor(PROJECT_FIELD_SEARCH, "constructor", "x").fragment).toBe("");
    expect(fieldSearchClauseFor(JOB_FIELD_SEARCH, "pm", "50%_a").parameters[0].value).toBe(String.raw`%50\%\_a%`);
    const caller = { staffId: "s", viewScope: "all", roleCode: "X", permissions: [] } as never;
    const sql = JobListOps(caller, { limit: 10, sort: "created", dir: "desc" } as never, { startFrom: "2026-12-01", searchField: "jobName", searchTerm: "감수" }).sql;
    expect(sql).toContain("j.job_sday >= :start_from");
    expect(sql).toContain("j.job_name ILIKE :f_field_term");
  });
});

describe("검색 분류 with 전체 (2026-12-01)", () => {
  test("all three lists offer 전체 first and the server ORs every whitelisted column", () => {
    for (const f of ["purchaseorders/PurchaseOrdersView.tsx", "jobs/JobsView.tsx", "projects/ProjectsView.tsx"]) {
      const v = readFileSync(join(__dirname, "../frontend/src/features", f), "utf8");
      expect(v).toContain("{ value: 'all', label: '전체' },");
      expect(v).toContain("검색분류·검색어");
      // PO 목록은 폭이 다른 searchStackPo 를 덧붙인다 (팀장님 2026-12-02 — PRCODE 가 다 보이는 폭).
      expect(v).toMatch(/<div className=\{(ui\.searchStack|`\$\{ui\.searchStack\} \$\{ui\.searchStackPo\}`)\}>/);
      expect(v).not.toMatch(/>\s*찾을 칸\s*</);
    }
    const { fieldSearchClauseFor } = require("../lambdas/neotms/nodejs/neotms/NeotmsQuery");
    const c = fieldSearchClauseFor({ a: "x.a", b: "x.b" }, "all", "k");
    expect(c.fragment).toBe("AND (x.a ILIKE :f_field_term OR x.b ILIKE :f_field_term)");
    expect(fieldSearchClauseFor({ a: "x.a" }, "a", "k").fragment).toBe("AND x.a ILIKE :f_field_term");
    const { searchHint } = require("../frontend/src/shared/utils/searchHint");
    expect(searchHint([{ value: "all", label: "전체" }, { value: "p", label: "PRCODE" }, { value: "m", label: "담당PM" }], "all")).toBe("PRCODE · 담당PM 일부");
  });
});

describe("job list search conditions (2026-12-01)", () => {
  const v = readFileSync(join(__dirname, "../frontend/src/features/jobs/JobsView.tsx"), "utf8");
  test("no 진행 상태 / 작업 종류; 업무 분류 hidden from PM users", () => {
    expect(v).not.toContain('htmlFor="jf-state"');
    expect(v).not.toContain('htmlFor="jf-work"');
    expect(v).toContain("const showCategoryFilter = !isPmUser && (typeFilter === '' || !isLinguistic(typeFilter))");
    expect(v).toContain("jobCategory: isPmUser ? undefined : filters.jobCategory || undefined,");
  });
});

describe("label end row is a half-height band (2026-12-01)", () => {
  const sheet = readFileSync(join(__dirname, "../frontend/src/features/pmsheet/PmSheet.tsx"), "utf8");
  test("half the row height, no text, not counted in row numbers", () => {
    expect(sheet).toContain("if (isLabelEndRow(String(r.rowId))) return { ...r, height: Math.max(4, Math.round(rowH / 4)) }");
    expect(sheet).toContain("return sizedRows.map((r) => (isLabelEndRow(String(r.rowId)) ? null : ++n))");
    expect(sheet).not.toContain("text: ci === endTextCol ? '별도관리 프로젝트(끝)' : '',");
  });
});

describe("sheet PO [보기] opens the document view first (2026-12-01)", () => {
  test("view → PoPrintModal with [PO 수정] right of PDF저장", () => {
    const m = readFileSync(join(__dirname, "../frontend/src/features/pmsheet/SheetPoModal.tsx"), "utf8");
    expect(m).toContain("const viewing = action.mode === 'edit' && !action.draft");
    expect(m).toContain("onEdit={() => setEditing(true)}\n        onMailSent={(m) => onSaved(m)}");
    const d = readFileSync(join(__dirname, "../frontend/src/features/payment/print/PrintDocModal.tsx"), "utf8");
    expect(d.indexOf("{extraActions")).toBeGreaterThan(d.indexOf("'PDF저장'"));
    expect(d.lastIndexOf("{extraActions")).toBeLessThan(d.indexOf("            출력"));
  });
});

test("label end band leaves the row-head cell uncolored", () => {
  const sheet = readFileSync(join(__dirname, "../frontend/src/features/pmsheet/PmSheet.tsx"), "utf8");
  expect(sheet).toContain("// 행 머리 칸은 칠하지 않는다 — 띠는 시트 칸에만");
});

test("project-linked rows show the 행ID text in blue", () => {
  const sheet = readFileSync(join(__dirname, "../frontend/src/features/pmsheet/PmSheet.tsx"), "utf8");
  expect(sheet).toContain("if (column.key === 'rowNo') baseInner.color = '#1a73e8'");
});

test("toolbar icon buttons carry their own colors", () => {
  const icons = readFileSync(join(__dirname, "../frontend/src/features/pmsheet/menuIcons.tsx"), "utf8");
  expect(icons).toContain("const tool = (children: ReactNode, color: string) => (");
  expect(icons.split("', '#").length + icons.split(">, '#").length - 2).toBe(26);
});

test("index.html is deployed with no-cache so a deploy shows up without a hard refresh", () => {
  const site = readFileSync(join(__dirname, "../infra/constructs/NeotmsSite.ts"), "utf8");
  expect(site).toContain('exclude: ["index.html"],');
  expect(site).toContain("cacheControl: [s3deploy.CacheControl.noCache()],");
  expect(site).toContain("indexDeployment.node.addDependency(siteDeployment);");
});

describe("의뢰메일 (2026-12-01)", () => {
  const read = (f: string) => readFileSync(join(__dirname, "..", f), "utf8");
  test("project detail: [의뢰메일] left of [PO 추가], picker when nothing or mixed translators", () => {
    const v = read("frontend/src/features/projects/ProjectDetailView.tsx");
    expect(v.indexOf('<Icon name="mail" size={13} />')).toBeLessThan(v.lastIndexOf('<Icon name="plus" size={13} />'));
    expect(v.lastIndexOf('<Icon name="plus" size={13} />')).toBeGreaterThan(v.indexOf("{/* ── PO ──"));
    expect(v).toContain("if (picked.length > 0 && sameTranslator(picked)) setMailPos(picked)");
    const pick = read("frontend/src/features/purchaseorders/PoRequestPickModal.tsx");
    expect(pick).toContain("if (!sameTranslator(picked)) return setError(");
  });
  test("template fill: multi-PO cells, subjects, sender signature, format cells", () => {
    const t = read("frontend/src/features/purchaseorders/requestMailTemplate.ts");
    expect(t).toContain(".join('<br>')");
    expect(t).toContain("uniq(pos.map((p) => deadlineKoShort(p.poEday, p.poEdayTime))).join(', ')");
    expect(t).toContain("pos.map((p) => p.poCode).join('/')");
    expect(t).toContain('data-neotms-field="originalFormats"');
    for (const lang of ["ko", "en"]) {
      const html = read(`frontend/src/features/purchaseorders/mail/requestMail.${lang}.html`);
      for (const k of ["translator", "pmName", "languages", "volume", "deadline", "originalFormats", "workspaceFormats", "sigName", "sigPhone", "sigEmail", "logoUrl"]) {
        expect(html).toContain(`{{${k}}}`);
      }
      expect(html).toContain("<!--neotms-attachments-->");
      expect(html).not.toContain("mail-api.office.hiworks.com");
    }
  });
  test("server: several POs of one translator, cc/bcc, and the mark is now STRIPPED", () => {
    /*
     * The link block is gone, and that is the change rather than collateral.
     *
     * This used to assert that the server pasted `/api/v0/attachments/<token>` links into the
     * body's marker, each good for 21 days. Attachments go to Hiworks now - a PM asked for them to
     * be managed from the groupware mailbox - so there is nothing for this server to insert: files
     * under 10MB become real mail attachments and larger ones get a download header that
     * `hiworksSendEmail` prepends itself.
     *
     * So the marker is REMOVED instead of filled, because the alternative is a stray HTML comment
     * travelling to a translator. The escaping assertions went with the links; there is no longer
     * any server-built HTML in this path to escape.
     */
    const m = read("lambdas/neotms/nodejs/neotms/purchase-orders/NeotmsPoRequestMailManager.ts");
    expect(m).toMatch(/recipients: input\.recipients,\s+cc: input\.cc,\s+bcc: input\.bcc,/);
    expect(m).toContain("html: stripAttachmentMark(input.html)");
    expect(m).not.toContain("withAttachmentLinks");

    const { stripAttachmentMark } = require("../lambdas/neotms/nodejs/neotms/purchase-orders/NeotmsPoRequestMailManager");
    expect(stripAttachmentMark("a<!--neotms-attachments-->b")).toBe("ab");
    // Every occurrence, not just the first: the templates carry one, but a PM editing the body can
    // paste a second, and a leftover marker is visible to the recipient.
    expect(stripAttachmentMark("a<!--neotms-attachments-->b<!--neotms-attachments-->c")).toBe("abc");
  });

  test("server: the send is queued, not performed on the request path", () => {
    /*
     * The shape of the split, asserted because it is what makes the feature possible at all: a
     * Hiworks upload of five 100MB files is minutes of sequential transfer and API Gateway gives up
     * at 30 seconds.
     *
     * The division of labour is the part worth pinning. Everything that can be WRONG - a PO the
     * caller cannot see, a file that was never uploaded, a bad Hiworks password - stays on the
     * request path, where the person is still looking at the dialog. Only the one thing that cannot
     * be known yet moves to the queue.
     */
    const m = read("lambdas/neotms/nodejs/neotms/purchase-orders/NeotmsPoRequestMailManager.ts");
    // It signs in synchronously, so a wrong password is a response and not a notification...
    expect(m).toContain("await hiworksLogin(credentials.credentials.id");
    /*
     * ...and only the SESSION is queued. The password must never reach SQS, where it would be
     * stored, readable by anything holding `sqs:ReceiveMessage`, and kept for days in a DLQ.
     *
     * Checked against the enqueue CALL rather than the whole file, because the file legitimately
     * discusses both values in prose - a file-wide search for "password" would pass only as long as
     * nobody explained the design.
     */
    expect(m).toContain("session: signedIn.result");
    const enqueueCall = /await enqueueMailJob\(\{[\s\S]*?\n  \}\);/.exec(m)?.[0] ?? "";
    expect(enqueueCall).not.toBe("");
    expect(enqueueCall).not.toMatch(/password|credentials\./i);
    /*
     * The send itself is gone from this file - checked with the comments stripped, because the
     * remaining prose explains what `hiworksSendEmail` now does for the large-file header. An
     * absence assertion against a file that documents what it no longer does will always fail.
     */
    const mCode = m.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\/\/[^\n]*/g, " ");
    expect(mCode).not.toContain("hiworksSendEmail");
    expect(m).toContain("await enqueueMailJob(");
    // 202, with a flag the console can branch on - see PoRequestMailSent.
    expect(m).toContain("queued: true");
    expect(m).toContain("202,");

    // And the worker is what sends, with a notification on every exit.
    const w = read("lambdas/neotms/nodejs/neotms/mailsend/NeotmsMailSendWorker.ts");
    expect(w).toContain("await hiworksSendEmail(");
    expect(w).toContain("NOTICE_MAIL_SENT");
    expect(w).toContain("NOTICE_MAIL_FAILED");
  });
  test("English name on 내 정보 via /me/mail-signature, own row only", () => {
    const s = read("lambdas/neotms/nodejs/neotms/profile/NeotmsMailSignature.dbops.ts");
    expect(s).toContain("WHERE id = :staff_id AND deleted = false");
    expect(read("lambdas/neotms/nodejs/neotms/profile/NeotmsMailSignature.ts")).toContain("caller.staffId");
    const h = read("lambdas/neotms/nodejs/neotms/neotms.handler.ts");
    expect(h).toContain('{ path: "/api/v0/me/mail-signature", method: "PATCH", handler: handleSetMailSignatureNameEng, anyStaff: true },');
  });
});

describe("job VAT setting row and prepayment 관리 (2026-12-01)", () => {
  const read = (f: string) => readFileSync(join(__dirname, "..", f), "utf8");
  test("절사 [백][천][만] on the title row, 초기화 restores the original total, discount without .00", () => {
    const v = read("frontend/src/features/jobs/JobFormModal.tsx");
    expect(v.indexOf("부가세 포함금액 세팅")).toBeLessThan(v.indexOf("<span className={ui.truncLabel}>절사</span>"));
    expect(v.indexOf("<span className={ui.truncLabel}>절사</span>")).toBeLessThan(v.indexOf('id="job-incl"'));
    expect(v).not.toContain("{label} 단위\n");
    expect(v).toContain("onClick={resetInclusive}");
    expect(v).toContain("if (inclOrigin !== null && form[key] !== inclOrigin) set(key, inclOrigin)");
    expect(v).toContain("value={form.jobPriceDis.replace(");
  });
  test("prepayment list has a 관리 column with 수정/삭제 (confirm dialog, no browser confirm)", () => {
    const v = read("frontend/src/features/prepayments/PrepaymentsView.tsx");
    expect(v.indexOf("<th>장부</th>")).toBeLessThan(v.indexOf("<th>관리</th>"));
    expect(v).toContain('title="선결제 삭제"');
  });
});

describe("의뢰메일 from PO view and sheet right-click (2026-12-01)", () => {
  const read = (p: string) => readFileSync(join(__dirname, "../frontend/src/", p), "utf8");
  test("PO view: [의뢰메일] first after PDF저장, opens the picker flow", () => {
    const m = read("features/payment/print/PoPrintModal.tsx");
    expect(m.indexOf("label: '의뢰메일'")).toBeLessThan(m.indexOf("label: 'PO 수정'"));
    expect(m).toContain("<PoRequestMailFlow poId={po.id} projectId={po.projectId}");
  });
  test("flow: project POs, that PO pre-picked, then the editor", () => {
    const f = read("features/purchaseorders/PoRequestMailFlow.tsx");
    expect(f).toContain("usePurchaseOrders({ limit: DETAIL_PAGE_SIZE, projectId: props.projectId }");
    expect(f).toContain("initial={[props.poId]}");
    expect(f).toContain("<PoRequestMailModal");
  });
  test("sheet: translator/reviewer cell with an issued PO offers 의뢰메일 보내기", () => {
    const s = read("features/pmsheet/PmSheet.tsx");
    expect(s).toContain("if (!row || !column || column.spec.kind !== 'picker') return null");
    expect(s).toContain("✉ 의뢰메일 보내기");
    expect(s).toContain("<PoRequestMailFlow poId={sheetMail.poId}");
  });
});

test("label end band really is half height — grid row floor lowered (2026-12-01)", () => {
  const sheet = readFileSync(join(__dirname, "../frontend/src/features/pmsheet/PmSheet.tsx"), "utf8");
  expect(sheet).toContain("minRowHeight={4}");
  expect(sheet).toContain("const rowH = Math.max(ROW_H, Math.round(ROW_H * z))");
});

test("animals divider: cat, fluffy dog, running rabbit — same stroke, pastel colors (2026-12-01)", () => {
  const d = readFileSync(join(__dirname, "../frontend/src/features/pmsheet/divider.ts"), "utf8");
  expect(d).toContain("{ value: 'animals', name: '동물 친구들', group: '동물 친구들' }");
  expect(d).toContain("const ANIMAL_COLORS = { cat: '#a99be0', dog: '#f2a39b', rabbit: '#76c9a8' } as const");
  expect(d).toContain("{ sea: seaBg, wind: windBg, rain: rainBg, animals: animalsBg }[style as 'sea' | 'wind' | 'rain' | 'animals']");
  // 강아지는 오른쪽으로 뛰는 모습, 셋을 더 붙여 한 벌 84 (2026-12-01 다시)
  expect(d).toContain("const ANIMALS_W = 84");
  expect(dividerBackground("animals", 0).backgroundSize).toBe("100% 1px, 168px 28px");
});

describe("label groups archive together (2026-12-01)", () => {
  test("same handover date keeps archive order by numeric id", async () => {
    const { archiveLines } = await import("../frontend/src/features/pmsheet/archiveModel");
    const at = "2026-11-24T00:00:00+09:00";
    const rows = [
      { id: "100", handoverAt: at, archivedAt: at },
      { id: "99", handoverAt: at, archivedAt: at },
      { id: "101", handoverAt: at, archivedAt: at },
    ];
    const ids = archiveLines(rows, 2026).filter((l) => l.kind === "row").map((l) => l.id);
    expect(ids).toEqual(["99", "100", "101"]);
  });
  test("labelled rows never archive one by one; a 완료 label goes whole, dated by its start row", () => {
    const s = readFileSync(join(__dirname, "../frontend/src/features/pmsheet/PmSheet.tsx"), "utf8");
    expect(s).toContain("(r.pmState ?? '') === DONE_STATE && !inLabel.has(r.jobId)");
    expect(s).toContain("const archiveSpans = spans.filter((sp) => labelStateOf.get(sp.id)?.shown === '완료')");
    expect(s).toContain("const when = handoverOf(sp.start) ?? sp.members.map(handoverOf)");
    expect(s).toContain("groupSlots.push(sp.start, ...sp.members, sp.end)");
  });
});

test("peek divider: the given cat picture in five colors, sitting on the band's bottom line (2026-12-01)", () => {
  expect(DIVIDER_STYLES.map((d) => d.value)).toContain("peek");
  const bg = dividerBackground("peek", 10, 1);
  expect(bg.backgroundImage).toContain("data:image/png;base64,");
  expect(bg.backgroundSize).toBe("100% 1px, 287px 30px");
  // 띠 37px, 아래 선 1px → 고양이 30px 는 6px 에서 시작해 선(36px) 바로 위에서 끝난다.
  expect(bg.backgroundPosition).toBe("0 36px, -10px 6px");
  expect(dividerBackground("peek", 0, 2).backgroundPosition).toBe("0 72px, 0px 12px");
});

test("label start row color: picked in ⚙ with the toolbar palette, used for start/end rows, edges and archive (2026-12-01)", () => {
  const s = readFileSync(join(__dirname, "..", "frontend/src/features/pmsheet/PmSheet.tsx"), "utf8");
  expect(readFileSync(join(__dirname, "..", "frontend/src/apis/pmsheet.types.ts"), "utf8")).toContain("color?: string | null");
  expect(s).toContain("onColor={(color) => void patchLabel(labelOptions.id, { color }, '라벨 색')}");
  expect(s).toContain('noneLabel="기본 색 (진한 빨강)"');
  expect(s).toContain("const labelColorOf = (id: string | undefined): string => (id ? spanById.get(id)?.label.color : null) || GROUP_COLOR");
  expect(s).toContain("if (isGroupMarker) style = mergeStyle({ bg: groupColor, fg: textOn(groupColor), bold: true }, style)");
  expect(s).toContain("const color = sp.label.color || GROUP_COLOR");
  expect(s).toContain("labelArchiveStyle(color)");
  expect(s).toContain("color: group.color ?? GROUP_COLOR");
});

test("요가 친구들 구분선 (2026-12-02) — 팀장님 그림 열 마리 띠, 아래 선에 앉힘", () => {
  expect(DIVIDER_STYLES.map((d) => d.value)).toContain("yoga");
  const bg = dividerBackground("yoga", 0, 1);
  expect(bg.backgroundImage).toContain("data:image/png;base64,");
  expect(bg.backgroundRepeat).toBe("no-repeat, repeat-x");
  expect(bg.backgroundSize.split(", ")[1]).toBe("344px 30px");
});

describe("sheet: additional PO and picking among several POs (2026-12-03)", () => {
  const read = (p: string) => readFileSync(join(__dirname, "../frontend/src/", p), "utf8");
  test("right-click [PO 추가 발행] sits under 의뢰메일 and opens a pre-filled new PO", () => {
    const s = read("features/pmsheet/PmSheet.tsx");
    expect(s.indexOf("✉ 의뢰메일 보내기")).toBeLessThan(s.indexOf("＋ PO 추가 발행"));
    expect(s).toContain("return () => setSheetPo({ action: newPoAction(row, group), projectId: row.projectId })");
    expect(s).toContain("poAction = newPoAction(row, group)");
  });
  test("[보기] lists the cell's POs next to 국문/영문 with a notice", () => {
    const m = read("features/pmsheet/SheetPoModal.tsx");
    expect(m).toContain("(siblingsOf.group === 'rv') === (r.poWorkCode === WORK_CODE_REVIEW)");
    expect(m).toContain("choices={siblings}");
    const v = read("features/payment/print/PoPrintModal.tsx");
    expect(v).toContain("const multi = list.length > 1 && !!onPick");
    expect(v).toContain("발행되어 있습니다");
    const d = read("features/payment/print/PrintDocModal.tsx");
    expect(d.indexOf("{barExtra}")).toBeGreaterThan(d.indexOf("aria-label=\"서식 언어\""));
  });
});

test("선글라스 냥이 구분선 (2026-12-03) — 네 마리 띠 반복, 아래 선에 앉힘", () => {
  expect(DIVIDER_STYLES.map((d) => d.value)).toContain("coolcat");
  const bg = dividerBackground("coolcat", 0, 1);
  expect(bg.backgroundImage).toContain("data:image/png;base64,");
  expect(bg.backgroundRepeat).toBe("no-repeat, repeat-x");
  expect(bg.backgroundSize.split(", ")[1]).toBe("163px 30px");
});

test("분홍 꽃밭 구분선 (2026-12-14) — 팀장님 그림의 분홍 꽃을 초록 띠 전체에 불규칙하게", () => {
  expect(DIVIDER_STYLES.map((d) => d.value)).toContain("flower");
  const bg = dividerBackground("flower", 20, 1);
  expect(bg.backgroundImage).toContain("data:image/png;base64,");
  expect(bg.backgroundRepeat).toBe("no-repeat, repeat-x");
  // 띠 37px 중 아래 선 1px 을 뺀 36px 전체를 꽃밭으로.
  expect(bg.backgroundSize).toBe("100% 1px, 280px 36px");
  expect(bg.backgroundPosition).toBe("0 36px, -20px 0px");
  expect(dividerBackground("flower", 0, 2).backgroundSize).toBe("100% 2px, 560px 72px");
});

test("흰 꽃 물결 구분선 (2026-12-14) — 청록·연보라 물결 위 흰 꽃, 띠 전체", () => {
  expect(DIVIDER_STYLES.map((d) => d.value)).toContain("blossom");
  const bg = dividerBackground("blossom", 20, 1);
  expect(bg.backgroundImage).toContain("data:image/png;base64,");
  expect(bg.backgroundSize).toBe("100% 1px, 280px 36px");
  expect(bg.backgroundPosition).toBe("0 36px, -20px 0px");
});

test("꽃 물결선 구분선 (2026-12-14) — 팀장님 세로 그림을 눕혀 가로 띠로, 띠 전체", () => {
  expect(DIVIDER_STYLES.map((d) => d.value)).toContain("ribbon");
  const bg = dividerBackground("ribbon", 20, 1);
  expect(bg.backgroundImage).toContain("data:image/png;base64,");
  expect(bg.backgroundSize).toBe("100% 1px, 90px 36px");
  expect(bg.backgroundPosition).toBe("0 36px, -20px 0px");
});

test("토마토 칸 구분선 (2026-12-14) — 물결 테두리 칸·토마토 한 벌 반복, 띠 전체", () => {
  expect(DIVIDER_STYLES.map((d) => d.value)).toContain("tomato");
  const bg = dividerBackground("tomato", 20, 1);
  expect(bg.backgroundImage).toContain("data:image/png;base64,");
  expect(bg.backgroundSize).toBe("100% 1px, 63px 36px");
  expect(bg.backgroundPosition).toBe("0 36px, -20px 0px");
});

test("그림 구분선 7개 (2026-12-15) — 팀장님 그림에서 뗀 띠, 띠 전체 채움·이름 겹치지 않음", () => {
  const photo = ["teal", "meadow", "orangevine", "sunny", "daisy", "tangerine", "lemon"] as const;
  const values = DIVIDER_STYLES.map((d) => d.value);
  for (const k of photo) {
    expect(values).toContain(k);
    const bg = dividerBackground(k, 20, 1);
    expect(bg.backgroundImage).toContain("data:image/png;base64,");
    expect(bg.backgroundSize).toMatch(/^100% 1px, \d+px 36px$/);
    expect(bg.backgroundPosition).toBe("0 36px, -20px 0px");
    expect(DIVIDER_COLOR[k]).toMatch(/^#[0-9a-f]{6}$/);
  }
  expect(new Set(DIVIDER_STYLES.map((d) => d.name)).size).toBe(DIVIDER_STYLES.length);
});

test("구분선 메뉴 묶음 (2026-12-15) — 자연·동물 친구들·패턴, 모든 무늬가 한 묶음에", async () => {
  const { DIVIDER_GROUPS, dividerGroupOf } = await import("../frontend/src/features/pmsheet/divider");
  expect([...DIVIDER_GROUPS]).toEqual(["자연", "동물 친구들", "패턴"]);
  for (const d of DIVIDER_STYLES) expect(DIVIDER_GROUPS).toContain(d.group);
  expect(DIVIDER_STYLES.filter((d) => d.group === "자연").map((d) => d.value)).toEqual(["rainbow", "sea", "wind", "rain"]);
  expect(DIVIDER_STYLES.filter((d) => d.group === "동물 친구들").map((d) => d.value)).toEqual(["animals", "peek", "yoga", "coolcat"]);
  expect(dividerGroupOf("tomato")).toBe("패턴");
  expect(dividerGroupOf(null)).toBe("자연");
  const sheet = readFileSync(join(__dirname, "../frontend/src/features/pmsheet/PmSheet.tsx"), "utf8");
  expect(sheet).toContain("DIVIDER_STYLES.filter((d) => d.group === group)");
});

describe('two dividers (팀장님 2026-12-16)', () => {
  const spans = [
    { id: 'A', start: 'a1', members: [], end: 'a2', label: { id: 'A' } },
    { id: 'B', start: 'b1', members: [], end: 'b2', label: { id: 'B' } },
  ] as never
  const order = ['j1', 'd1', 'a1', 'a2', 'd2', 'b1', 'b2']
  it('keeps the other zone as it was', () => {
    const others = new Set(['d2'])
    expect(labelsBelow(order, 'd1', spans, others).map((s) => s.id)).toEqual(['A'])
    expect(relayoutZone(order, 'd1', spans, ['A'], () => true, others)).toEqual(['j1', 'd1', 'a1', 'a2', 'f:-1', 'd2', 'b1', 'b2'])
    expect(relayoutZone(order, 'd1', spans, ['A', 'B'], () => true, others)).toEqual(['j1', 'd1', 'a1', 'a2', 'f:-1', 'b1', 'b2', 'f:-1', 'd2'])
  })
})
