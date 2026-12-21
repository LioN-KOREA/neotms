import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CustomerContactSchema, CustomerUpdateSchema } from "../lambdas/neotms/nodejs/neotms/neotms.schemas";
import {
  CustomerContactsSyncOps,
  CustomerGetOps,
  CustomerListOps,
  toCustomerRow,
} from "../lambdas/neotms/nodejs/neotms/customers/NeotmsCustomer.dbops";
import * as v from "valibot";

/* 고객사 담당자 (팀장님 2026-12-02, db/021_customer_contact_note.sql). */
const read = (p: string) => readFileSync(join(__dirname, "..", p), "utf8");
const ctx = { actor: "pm", ip: "127.0.0.1" } as never;

describe("customer contacts: server", () => {
  test("the note column is on the contact, and is nullable", () => {
    // Added by db/021, which the squash folded into 001. Nullable is the part worth keeping: every
    // contact that predates the column reads as "no memo" rather than as an empty string somebody
    // typed.
    expect(read("db/001_schemas.sql")).toMatch(/CREATE TABLE customer_contact \([\s\S]*?cus_mgr_note\s+text,/);
  });

  test("name and email are required; the list rides on the customer update", () => {
    expect(v.safeParse(CustomerContactSchema, { name: "홍길동", email: "a@b.c" }).success).toBe(true);
    expect(v.safeParse(CustomerContactSchema, { name: "", email: "a@b.c" }).success).toBe(false);
    expect(v.safeParse(CustomerContactSchema, { name: "홍길동" }).success).toBe(false);
    const u = v.safeParse(CustomerUpdateSchema, { contacts: [{ id: "7", name: "홍길동", email: "a@b.c", note: "메모" }] });
    expect(u.success).toBe(true);
  });

  test("list and get carry the live contacts as one JSON column", () => {
    for (const ops of [CustomerListOps({ limit: 50, sort: { column: "c.created_at" } } as never), CustomerGetOps("1")]) {
      expect(ops.sql).toContain("FROM customer_contact cc");
      expect(ops.sql).toContain("cc.customer_id = c.id AND cc.active) AS cus_contacts");
    }
    const row = toCustomerRow({
      customer_id: "1",
      cus_code: "CUS_1",
      cus_active: true,
      cus_contacts: [{ id: "5", name: "홍길동", dept: null, position: "과장", phone: "", mobile: null, email: "a@b.c", note: "메모" }],
    });
    expect(row.contacts).toEqual([{ id: "5", name: "홍길동", dept: null, position: "과장", phone: null, mobile: null, email: "a@b.c", note: "메모" }]);
    expect(toCustomerRow({ customer_id: "1", cus_code: "C" }).contacts).toEqual([]);
  });

  test("sync edits by id, inserts new lines, retires the missing ones (never deletes)", () => {
    const ops = CustomerContactsSyncOps("9", [{ id: "5", name: "홍길동", email: "a@b.c" }, { name: "김철수", email: "k@b.c", note: "신규" }] as never, ctx);
    expect(ops.sql).toContain("SET active = false");
    expect(ops.sql).not.toMatch(/DELETE FROM customer_contact/);
    expect(ops.sql).toContain("INSERT INTO customer_contact");
    const json = (ops.parameters ?? []).find((p) => p.name === "contacts")!;
    expect(json.kind).toBe("json");
    expect(JSON.parse(String(json.value))).toEqual([
      { id: "5", name: "홍길동", dept: null, position: null, phone: null, mobile: null, email: "a@b.c", note: null, ord: 0 },
      { id: null, name: "김철수", dept: null, position: null, phone: null, mobile: null, email: "k@b.c", note: "신규", ord: 1 },
    ]);
  });

  test("create and update save the customer and its contacts in one transaction", () => {
    const m = read("lambdas/neotms/nodejs/neotms/customers/NeotmsCustomerManager.ts");
    expect(m.match(/pgTransaction\(/g)?.length).toBe(2);
    expect(m).toContain("CustomerContactsSyncOps(id, contacts, ctx), client");
  });
});

describe("customer contacts: screens", () => {
  test("form: 활성여부 toggle right after 우편번호; contact input sheet + list sheet; contacts sent on save", () => {
    const f = read("frontend/src/features/customers/CustomerFormModal.tsx");
    expect(f.indexOf('id="cus-active-label"')).toBeGreaterThan(f.indexOf("set('cusZip'"));
    expect(f).toContain("{on ? '활성화' : '비활성화'}");
    expect(f).not.toContain('type="checkbox" checked={form.active}');
    expect(f.indexOf('id="cus-active-label"')).toBeLessThan(f.indexOf('htmlFor="cus-addr"'));
    // 2026-12-10: 담당자는 입력창 시트 두 파트(담당자 입력 · 담당자 목록), 열 정의는 contactSheetModel.ts.
    const m = readFileSync(join(__dirname, "..", "frontend/src/features/customers/contactSheetModel.ts"), "utf8");
    for (const label of ["'이름'", "'부서'", "'직책'", "'연락처'", "'핸드폰'", "'이메일'", "'비고'"]) expect(m).toContain(label);
    expect(m).toContain("{ key: 'name', label: '이름', required: true");
    expect(m).toContain("{ key: 'email', label: '이메일', required: true");
    expect(f).toContain("담당자 입력");
    expect(f).toContain("담당자 목록");
    // 2026-12-10 (2): 목록은 시트가 아닌 일반 표(ContactListTable) — 줄마다 [수정]·[삭제], 머리글 색칠.
    expect(f).toContain("<ContactListTable");
    const t = read("frontend/src/features/customers/ContactListTable.tsx");
    expect(t).toContain("<table");
    expect(t).not.toContain("InputSheet");
    expect(t).toContain("수정");
    expect(t).toContain("background: CONTACT_LIST_HEADER_BG");
    // 우편번호 → 최소 수주 금액 → 분야 → 활성여부, 분야 밑 설명 없음 (팀장님 2026-12-10).
    expect(f.indexOf('htmlFor="cus-zip"')).toBeLessThan(f.indexOf('htmlFor="cus-mincost"'));
    expect(f.indexOf('htmlFor="cus-mincost"')).toBeLessThan(f.indexOf('htmlFor="cus-field"'));
    expect(f.indexOf('htmlFor="cus-field"')).toBeLessThan(f.indexOf('id="cus-active-label"'));
    expect(f).not.toContain("이 고객사가 주로 의뢰하는 분야");
    expect(f).toContain("const list = [...listRead.contacts, ...newRead.contacts]");
    expect(f).toContain("...(listDirty ? { contacts: list } : {})");
  });

  test("list: 선택/고객사명/담당자/연락처/이메일/상태/관리, single select, N/A · 외 n명 · 더보기, 담당자 등록", () => {
    const l = read("frontend/src/features/customers/CustomersView.tsx");
    const heads = [...l.matchAll(/<th[^>]*>([^<]+)<\/th>/g)].map((m) => m[1]).slice(0, 7);
    expect(heads).toEqual(["선택", "고객사명", "담당자", "연락처", "이메일", "상태", "관리"]);
    expect(l).not.toContain("<th>코드</th>");
    expect(l).toContain("setSelectedId((cur) => (cur === row.id ? null : row.id))");
    expect(l).toContain("N/A");
    expect(l).toContain("` 외 ${people.length - 1}명`");
    expect(l).toContain("{open ? '접기' : '더보기'}");
    expect(l.indexOf("onClick={onContactRegister}")).toBeGreaterThan(l.indexOf("onClick={() => setEditing(null)}"));
    expect(l).toContain("else setPicking(true)");
  });
});

describe("customer contacts: quote and project form (2026-12-02)", () => {
  test("a new quote takes the project's contact: name + position, both numbers, email; else name only, else blank", async () => {
    const { newQuoteDoc, projectContact } = await import("../frontend/src/features/quotes/quoteModel");
    // 이 시험은 고객사 담당자 칸만 본다 — 작업이 없으므로 코드 해석기는 쓰이지 않는다.
    const { codeText } = await import("../frontend/src/apis/neotms.codes");
    const contacts = [
      { id: "5", name: "홍길동", dept: "마케팅", position: "과장", phone: "02-1", mobile: "010-2", email: "h@x.com", note: null },
      { id: "6", name: "김철수", dept: null, position: null, phone: null, mobile: "010-3", email: "k@x.com", note: null },
    ];
    const seed = (project: object) =>
      newQuoteDoc({ project: { cusCodeName: "고객사", prjName: "P", cusMgrName: null, ...project }, contacts, jobs: [], me: null, today: "2026-12-02", names: codeText(undefined) });
    expect(seed({ cusMgrName: "다른이름", customerContactId: "5" })).toMatchObject({ customer: "홍길동 과장", customerPhone: "02-1 / 010-2", customerEmail: "h@x.com" });
    expect(seed({ cusMgrName: "김철수" })).toMatchObject({ customer: "김철수", customerPhone: "010-3", customerEmail: "k@x.com" });
    expect(seed({ cusMgrName: "모르는사람" })).toMatchObject({ customer: "모르는사람", customerPhone: "", customerEmail: "" });
    expect(seed({})).toMatchObject({ customer: "", customerPhone: "", customerEmail: "" });
    expect(projectContact({ cusMgrName: null }, undefined)).toBeNull();
  });

  test("quote editor offers 담당자 불러오기; project form autocompletes and asks for a new contact", () => {
    const m = read("frontend/src/features/quotes/QuoteModal.tsx");
    expect(m).toContain("담당자 불러오기");
    expect(m).toContain("change({ ...doc, ...contactQuoteFields(c) })");
    const p = read("frontend/src/features/projects/ProjectFormModal.tsx");
    expect(p).toContain('list="prj-cus-mgr-list"');
    expect(p).toContain("새 담당자 — {mgrName}");
    expect(p).toContain("추가하지 않기");
    expect(p).toContain("customerContactId: mgrName ? contactId : null,");
    const h = read("lambdas/neotms/nodejs/neotms/neotms.handler.ts");
    expect(h).toContain('{ path: `${CUSTOMERS}/:id/contacts`, method: "POST", handler: handleAddCustomerContact, permission: NEOTMS_PERMISSION_CUSTOMER_UPDATE }');
  });
});

describe("담당자 입력창 시트 (팀장님 2026-12-10)", () => {
  // contactSheetModel 은 화면 없는 모델 — 바로 불러 시험한다.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const m = require("../frontend/src/features/customers/contactSheetModel") as typeof import("../frontend/src/features/customers/contactSheetModel");
  const row = (cells: string[], id: string | null = null) => ({ key: Math.random().toString(), id, cells });
  test("빈 줄·머리글 줄은 빼고, 이름·이메일이 없거나 이메일 모양이 아니면 문제 줄", () => {
    const { contacts, bad } = m.readContactRows([
      row(["이름", "부서", "직책", "연락처", "핸드폰", "이메일", "비고"]),
      row(["홍길동", "", "", "02-123-4567", "", "hong@a.com", ""], "7"),
      row(["", "", "", "", "", "", ""]),
      row(["김", "", "", "", "", "", ""]),
      row(["이", "", "", "", "", "not-mail", ""]),
    ]);
    expect(contacts.map((c) => c.name)).toEqual(["홍길동", "김", "이"]);
    expect(contacts[0]).toMatchObject({ id: "7", email: "hong@a.com", phone: "02-123-4567", dept: null });
    expect([...bad.entries()]).toEqual([
      [3, "이메일이 비어 있습니다"],
      [4, "이메일 모양이 아닙니다"],
    ]);
  });
  test("시트 줄 만들기 — 입력 시트는 끝에 빈 줄, 목록 시트는 없음", () => {
    const saved = [{ id: "1", name: "a", dept: null, position: null, phone: null, mobile: null, email: "a@b.c", note: null }];
    expect(m.contactRowsOf(saved, 0, false)).toHaveLength(1);
    expect(m.contactRowsOf(saved, 0)).toHaveLength(2);
    expect(m.contactRowsOf([], 2)).toHaveLength(3);
    expect(m.contactRowsOf(saved, 0, false)[0]!.cells).toEqual(["a", "", "", "", "", "a@b.c", ""]);
  });
  test("화면: 고객사 창·담당자 등록 창 모두 InputSheet(ReactGrid) — HTML 입력칸 표가 아님", () => {
    const read = (f: string) => readFileSync(join(__dirname, "..", "frontend/src", f), "utf8");
    expect(read("features/customers/ContactSheet.tsx")).toContain("<InputSheet");
    const sheet = read("shared/ui/InputSheet.tsx");
    for (const s of ["<ReactGrid", "useImeTyping", "<CopyMarquee", "<FormulaBar", "enableFillHandle", "onPasteCapture", "redo()", "rowDelete"]) expect(sheet).toContain(s);
    expect(read("features/customers/ContactRegisterModal.tsx")).toContain("<ContactSheet");
    // 열 글자·행 번호 가운데·회색, 필수 * 는 빨강 (팀장님 2026-12-10).
    expect(sheet).toContain("const LETTER_BG = '#F1F3F4'");
    expect(sheet).toContain("const ROWNO_BG = '#F8F9FA'");
    expect(sheet).toContain("head(c.label, { required: c.required,");
    expect(read("features/pmsheet/sheetCells.tsx")).toContain("cell.required ? <span style={{ color: '#d93025' }}> *</span> : null");
    expect(read("features/customers/CustomersView.tsx")).not.toContain("setSelectedId(row.id)");
  });
});
