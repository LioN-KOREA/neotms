// 번역 PO 일괄등록 시트 (팀장님 2026-12-17)
import { BULK_COL, bulkSum, completeText, matchOption, readBulkPo, type BulkLookups } from "../frontend/src/features/purchaseorders/poBulkModel";
import { UNIT_CODE_WORD, WORK_CODE_TRANSLATION } from "../frontend/src/apis/neotms.codes";

const o = (label: string, value: string, alt: string[] = []) => ({ label, value, alt });
const lk: BulkLookups = {
  jobs: [o("홍보물 번역 (JOB-1)", "job1", ["JOB-1"])],
  translators: [o("김번역", "t1", ["TRN-1"]), o("김감수", "t2", ["TRN-2"]), o("이중복", "t3"), o("이중복", "t4")],
  // 이름은 라벨, 저장되는 값은 코드. 유지보수 화면에서 이름을 고쳐도 PO 는 같은 코드를 가리킨다.
  works: [o("번역", WORK_CODE_TRANSLATION), o("감수", "WORK_000001"), o("PE", "WORK_000008")],
  types: [o("언어 및 통번역", "LINGUISTICS"), o("IMC", "IMC")],
  langs: [o("한국어", "ko"), o("영어", "en")],
  units: [o("단어수", UNIT_CODE_WORD), o("시간", "UNIT_000005")],
  coins: [o("KRW 원", "KRW"), o("USD 달러", "USD")],
};
const row = (p: Record<number, string>) => ({ cells: Array.from({ length: 11 }, (_, i) => p[i] ?? "") });

describe("PO bulk sheet", () => {
  it("completes a unique prefix, keeps ambiguous text", () => {
    expect(completeText("김번", lk.translators)).toBe("김번역");
    expect(completeText("김", lk.translators)).toBe("김");
    expect(matchOption("trn-2", lk.translators)?.value).toBe("t2");
  });
  it("sum = volume x price", () => {
    expect(bulkSum("1,000", "12.5")).toBe("12500");
    expect(bulkSum("", "12")).toBe("");
  });
  it("reads a row with defaults", () => {
    const { lines, bad } = readBulkPo([row({ [BULK_COL.job]: "JOB-1", [BULK_COL.translator]: "김번역", [BULK_COL.volume]: "100", [BULK_COL.price]: "10" })], lk);
    expect(bad.size).toBe(0);
    expect(lines[0]).toMatchObject({ jobId: "job1", translatorId: "t1", workCode: WORK_CODE_TRANSLATION, unitCode: UNIT_CODE_WORD, coin: "KRW", sum: "1000" });
  });
  it("rejects an empty translator, ambiguous names and bad numbers; skips blank rows", () => {
    const base = { [BULK_COL.job]: "JOB-1" };
    const { lines, bad } = readBulkPo(
      [row(base), row({ ...base, [BULK_COL.translator]: "이중복" }), row({ ...base, [BULK_COL.translator]: "김번역", [BULK_COL.volume]: "abc" }), row({})],
      lk,
    );
    expect(lines).toHaveLength(0);
    expect([...bad.keys()]).toEqual([0, 1, 2]);
    expect(bad.get(0)).toMatch(/번역가가 비어/);
  });
});

import { l10nSignatureHtml, replaceSignatureTable, signatureHtml } from "../frontend/src/features/projects/billingRequestMail";

describe("L10N mail signature (2026-12-17)", () => {
  it("is the fixed L10N signature with its own logo, whatever the sender's name", () => {
    const tpl = "<p>드림</p><table><tr><td>{{sigName}}</td></tr></table>";
    const sig = signatureHtml(tpl, { name: "홍길동", position: "매니저", phone: "010", email: "a@b.c", l10n: true }, "https://x.test/mail-logo.png");
    expect(sig).toContain("https://x.test/l10n-sign-logo.png");
    expect(sig).toContain("Phoebe Jaeyeon Yu");
    expect(sig).toContain("global@lion-korea.com");
    expect(sig).not.toContain("홍길동");
    expect(sig).toBe(l10nSignatureHtml("https://x.test/mail-logo.png"));
  });
  it("replaces the signature table of a template after a marker", () => {
    expect(replaceSignatureTable("<p>드림</p><table>A</table>", "드림", "<i>S</i>")).toBe("<p>드림</p><i>S</i>");
    expect(replaceSignatureTable("<p>x</p>", "드림", "<i>S</i>")).toBe("<p>x</p>");
  });
});
