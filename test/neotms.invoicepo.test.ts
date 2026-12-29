import { readFileSync } from "node:fs";
import path from "node:path";

const here = __dirname;
const server = (...s: string[]) => readFileSync(path.join(here, "..", "lambdas", "neotms", "nodejs", "neotms", ...s), "utf8");

describe("인보이스 ↔ PO 연결 (db/004, 팀장님 2026-12-21)", () => {
  const po = server("purchase-orders", "NeotmsPurchaseOrder.dbops.ts");
  const inv = server("invoices", "NeotmsInvoice.dbops.ts");

  test("연결은 invoice_po 로 하고, 이미 다른 인보이스에 있는 PO 도 막지 않는다", () => {
    expect(po).toContain("INSERT INTO invoice_po");
    expect(po).toContain("ON CONFLICT DO NOTHING");
    expect(po).not.toContain("po.invoice_translator_id IS NULL OR po.invoice_translator_id = :invoice_id");
  });

  test("해제는 연결을 지우고 대표 인보이스 표시를 남은 가장 최근 것으로 옮긴다", () => {
    expect(po).toContain("DELETE FROM invoice_po WHERE invoice_id = :invoice_id");
    expect(po).toContain("ip.invoice_id <> :invoice_id");
  });

  test("인보이스의 PO 수·합계·보이는 범위·PO 목록 필터가 invoice_po 를 읽는다", () => {
    expect(inv).toContain("FROM invoice_po ip JOIN purchase_order po ON po.id = ip.po_id");
    expect(inv).toContain("JOIN invoice_po ip ON ip.po_id = po.id");
    expect(po).toContain("ip.invoice_id = :f_on_invoice");
  });

  test("인보이스 지급 상태는 PO 들에서 계산한다: 모두 정산완료·하나라도 정산/부분정산·아니면 미정산", () => {
    const sql = inv.slice(inv.indexOf("export const invMoneyStateSql"));
    expect(sql).toContain("bool_and(COALESCE(po.po_money_state, '') = '정산완료') THEN '정산완료'");
    expect(sql).toContain("bool_or(COALESCE(po.po_money_state, '') IN ('정산완료', '부분정산')) THEN '부분정산'");
    expect(sql).toContain("ELSE '미정산'");
    expect(inv).toContain('column: invMoneyStateSql("it")');
  });

  test("연결 표를 만드는 DB 파일이 있다", () => {
    /*
     * db/004_invoice_po.sql 은 2026-12-29 스쿼시 때 001 로 접혔다. 한 번만 돌던 backfill
     * (FROM purchase_order po) 은 새 DB 에선 한 줄도 건드리지 않으므로 함께 지웠다.
     */
    const sql = readFileSync(path.join(here, "..", "db", "001_schemas.sql"), "utf8");
    expect(sql).toContain("CREATE TABLE invoice_po");
    expect(sql).toContain("PRIMARY KEY (invoice_id, po_id)");
    expect(sql).toMatch(/invoice_id\s+bigint\s+NOT NULL REFERENCES invoice_translator \(id\) ON DELETE CASCADE/);
    /* 역방향 색인은 backend 와 무관하므로 003_index_common 이다. */
    expect(readFileSync(path.join(here, "..", "db", "003_index_common.sql"), "utf8"))
      .toContain("CREATE INDEX ix_invoice_po_po ON invoice_po");
  });
});
