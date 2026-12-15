// SPDX-License-Identifier: MIT
//
// 결제 > 정산 확인 — 업체별 정산 내역 계산 (팀장님 2026-12-15, db/044). 가져오는 것이 없는 순수 함수 — jest 가 그대로 시험한다.
//
// 금액은 모두 부가세 포함가(원화).
//   * 매출액   = 작업 공급가 + 세액 (취소·지운 작업 제외)
//   * 청구액   = 프로젝트 청구 줄(세금계산서·나라빌·현금영수증, 발행한 것) + 계좌송금 쪽 선결제 소진액(선결제도 발행해 받은 돈)
//   * 카드결제액·계좌송금액 = 프로젝트 정산 줄 + PRCODE 없이 등록한 업체 정산 + 선결제 소진액(선결제 결제 방식대로: 카드결제 → 카드, 그 밖 → 송금)
//   * 매출 대비 잔액 = 매출 이월 + 매출액 − 카드결제액 − 계좌송금액
//   * 청구 대비 잔액 = 발행 이월 + 청구액 − 계좌송금액
//   * 전기 이월 = 이월금 설정액 + 날짜 범위 앞 몫 (매출 기준: 앞 매출 − 앞 카드 − 앞 송금, 발행 기준: 앞 청구 − 앞 송금)
//   * 상태 = 정산 완료(두 잔액 모두 0) / 장기 미수(송금을 오래된 발행부터 지우고 남은 발행 중 발행일이 3개월 넘은 것이 있음) / 청구 대기
//
// 프로젝트 줄은 공급가(amount)로 저장돼 있다 — 정산 등록 창에서 넣은 줄은 부가세 포함가(amountVat)도 함께 있고,
// 없으면 그 프로젝트의 공급가:세액 비율로 바꾼다. 금액 없는 '전액' 줄은 그때의 남은 금액 전부.
//
// 날짜 범위 (기준 = 프로젝트 시작일 / 종료일 / 발행일):
//   * 시작일·종료일 — 그 날짜가 범위 안인 프로젝트는 '이번', 범위 시작 전이면 '앞'(전기 이월), 뒤이거나 날짜가 없으면 뺌.
//   * 발행일 — 발행일(청구 줄 날짜, 청구 줄이 없으면 정산일) 하나라도 범위 안이면 '이번', 모두 범위 시작 전이면 '앞'.
//     프로젝트의 매출·청구·정산은 통째로 한쪽에 들어간다.
//   * 업체 정산(PRCODE 없음)은 정산일로 나눈다. 이월금 설정액은 늘 전기 이월.
//   * 범위가 없으면 모두 '이번', 전기 이월 = 이월금 설정액.

export type Basis = "start" | "end" | "issue";
export const BASES: readonly Basis[] = ["start", "end", "issue"];

export type SettleMethod = "카드결제" | "계좌송금";

export type ProjectIn = {
  id: string;
  customerId: string;
  mgrName: string | null;
  sday: string | null;
  eday: string | null;
  /** 작업 공급가 합·세액 합. */
  supply: number;
  vat: number;
  /** 선결제로 소진된 금액 (부가세 포함), 선결제 결제 방식대로. */
  prepayCard: number;
  prepayTransfer: number;
};

export type LineIn = {
  projectId: string;
  kind: "bill" | "settle";
  method: string;
  day: string | null;
  /** 공급가. null = 남은 금액 전부. */
  amount: number | null;
  amountVat: number | null;
  /** 해외 업체가 그 통화로 넣은 정산액 (db/045). 국내 계산은 쓰지 않는다. */
  amountFx?: number | null;
};

export type LedgerIn = {
  customerId: string;
  kind: "carry" | "settle";
  method: SettleMethod | null;
  /** 정산일 (carry 는 등록일). */
  day: string;
  amountVat: number;
  /** 해외 업체 통화 금액 (db/045). */
  amountFx?: number | null;
};

export type CustomerIn = { id: string; name: string };

export type CustomerRow = {
  customerId: string;
  customerName: string;
  /** 전기 이월 — 매출 기준 / 발행 기준. */
  carrySales: number;
  carryIssued: number;
  sales: number;
  billed: number;
  card: number;
  transfer: number;
  /** 매출 대비 잔액 (매출 이월 포함) / 청구 대비 잔액 (발행 이월 포함). */
  leftSales: number;
  leftBilled: number;
  state: CustomerSettleState;
  salesName: string | null;
  projects: number;
  /** 해외 탭: 업체 통화, 환율을 못 찾아 원화 그대로인지. */
  coin?: string;
  rateMissing?: boolean;
};

export const CUSTOMER_SETTLE_STATES = ["정산 완료", "청구 대기", "장기 미수"] as const;
export type CustomerSettleState = (typeof CUSTOMER_SETTLE_STATES)[number];

export type Range = { basis: Basis; from: string | null; to: string | null };

const r2 = (n: number): number => Math.round(n * 100) / 100;
/** 1원 아래는 0 으로 본다. */
const isZero = (n: number): boolean => Math.abs(n) < 1;

/** 공급가 → 부가세 포함가: 프로젝트 공급가:세액 비율로 세액을 붙인다 (원 미만 반올림 — 10% 면 홈택스와 같다). */
export function vatIncl(amount: number, p: Pick<ProjectIn, "supply" | "vat">): number {
  const ratio = p.supply > 0 ? p.vat / p.supply : 0;
  return r2(amount + Math.round(amount * ratio));
}

/** 부가세 포함가 → 공급가 (원 미만 반올림, 8장: 포함가 ÷ 1.1). 세액이 없는 프로젝트는 그대로. */
export function supplyOf(amountVat: number, p: Pick<ProjectIn, "supply" | "vat">): number {
  const ratio = p.supply > 0 ? p.vat / p.supply : 0;
  return ratio > 0 ? Math.round(amountVat / (1 + ratio)) : r2(amountVat);
}

export type ProjectMoney = {
  sales: number;
  /** 발행 하나하나 (날짜·부가세 포함 금액) — 선결제(송금 쪽)는 날짜 없음. */
  bills: { day: string | null; amount: number }[];
  card: number;
  transfer: number;
  /** 발행일 기준에 쓰는 날짜 — 청구 줄 날짜, 없으면 정산일(카드결제·발행 없이 받은 송금). */
  issueDays: string[];
};

/** 한 프로젝트의 금액 (부가세 포함). */
export function projectMoney(p: ProjectIn, lines: readonly LineIn[]): ProjectMoney {
  const sales = r2(p.supply + p.vat);
  const due = Math.max(0, r2(sales - p.prepayCard - p.prepayTransfer));
  const vatOf = (l: LineIn): number => (l.amountVat !== null ? l.amountVat : vatIncl(l.amount ?? 0, p));

  const billLines = lines.filter((l) => l.kind === "bill");
  const billParts = billLines.filter((l) => l.amount !== null || l.amountVat !== null);
  const partSum = billParts.reduce((s, l) => s + vatOf(l), 0);
  const bills = billParts.map((l) => ({ day: l.day, amount: vatOf(l) }));
  const wholeBill = billLines.find((l) => l.amount === null && l.amountVat === null);
  if (wholeBill) bills.push({ day: wholeBill.day, amount: Math.max(0, r2(due - partSum)) });
  if (p.prepayTransfer > 0) bills.unshift({ day: null, amount: p.prepayTransfer });

  const settleLines = lines.filter((l) => l.kind === "settle");
  const settleParts = settleLines.filter((l) => l.amount !== null || l.amountVat !== null);
  let card = p.prepayCard;
  let transfer = p.prepayTransfer;
  for (const l of settleParts) {
    if (l.method === "카드결제") card += vatOf(l);
    else transfer += vatOf(l);
  }
  const wholeSettle = settleLines.find((l) => l.amount === null && l.amountVat === null);
  if (wholeSettle) {
    const rest = Math.max(0, r2(due - settleParts.reduce((s, l) => s + vatOf(l), 0)));
    if (wholeSettle.method === "카드결제") card += rest;
    else transfer += rest;
  }

  const billDays = billLines.map((l) => l.day).filter((d): d is string => !!d);
  const settleDays = settleLines.map((l) => l.day).filter((d): d is string => !!d);
  return { sales, bills, card: r2(card), transfer: r2(transfer), issueDays: billDays.length > 0 ? billDays : settleDays };
}

export type Period = "in" | "before" | "out";

/** 프로젝트가 날짜 범위의 어디에 드는지. */
export function projectPeriod(p: Pick<ProjectIn, "sday" | "eday">, issueDays: readonly string[], range: Range): Period {
  const { from, to } = range;
  if (!from && !to) return "in";
  const inside = (d: string) => (!from || d >= from) && (!to || d <= to);
  if (range.basis === "issue") {
    if (issueDays.length === 0) return "out";
    if (issueDays.some(inside)) return "in";
    return from && issueDays.every((d) => d < from) ? "before" : "out";
  }
  const d = range.basis === "start" ? p.sday : p.eday;
  if (!d) return "out";
  if (inside(d)) return "in";
  return from && d < from ? "before" : "out";
}

export function dayPeriod(day: string, range: Range): Period {
  const { from, to } = range;
  if (from && day < from) return "before";
  if (to && day > to) return "out";
  return "in";
}

/** 오늘에서 석 달 전 날짜 (YYYY-MM-DD). 달 끝이 없으면 그 달 마지막 날. */
export function monthsBefore(today: string, months: number): string {
  const [y, m, d] = today.split("-").map(Number) as [number, number, number];
  const idx = y * 12 + (m - 1) - months;
  const yy = Math.floor(idx / 12);
  const mm = (idx % 12) + 1;
  const last = new Date(Date.UTC(yy, mm, 0)).getUTCDate();
  return `${String(yy)}-${String(mm).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
}

/**
 * 장기 미수 — 송금(credits)을 오래된 발행부터 지운다(날짜 없는 것이 가장 오래됨). 남은 발행 중 발행일이 cutoff 보다 앞선 것이 있으면 true.
 */
export function hasLongOverdue(debts: readonly { day: string | null; amount: number }[], credits: number, cutoff: string): boolean {
  let left = credits;
  const sorted = [...debts].sort((a, b) => (a.day ?? "").localeCompare(b.day ?? ""));
  for (const d of sorted) {
    const owe = d.amount - Math.max(0, Math.min(left, d.amount));
    left = Math.max(0, left - d.amount);
    if (owe >= 1 && d.day !== null && d.day < cutoff) return true;
  }
  return false;
}

/** 가장 많이 나온 이름 (같으면 가나다 순 앞). */
export function mostFrequent(names: readonly (string | null)[]): string | null {
  const counts = new Map<string, number>();
  for (const n of names) {
    const k = (n ?? "").trim();
    if (k) counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  let best: string | null = null;
  let bestN = 0;
  for (const [k, n] of counts) {
    if (n > bestN || (n === bestN && best !== null && k.localeCompare(best) < 0)) {
      best = k;
      bestN = n;
    }
  }
  return best;
}

type Acc = { sales: number; billed: number; card: number; transfer: number };
const zero = (): Acc => ({ sales: 0, billed: 0, card: 0, transfer: 0 });

export function summarizeCustomers(
  input: { customers: readonly CustomerIn[]; projects: readonly ProjectIn[]; lines: readonly LineIn[]; ledger: readonly LedgerIn[] },
  range: Range,
  today: string,
): CustomerRow[] {
  const linesBy = new Map<string, LineIn[]>();
  for (const l of input.lines) {
    const list = linesBy.get(l.projectId);
    if (list) list.push(l);
    else linesBy.set(l.projectId, [l]);
  }
  type C = {
    now: Acc;
    before: Acc;
    carry: number;
    debts: { day: string | null; amount: number }[];
    credits: number;
    names: (string | null)[];
    namesIn: (string | null)[];
    projectsIn: number;
    touched: boolean;
  };
  const byCustomer = new Map<string, C>();
  const get = (id: string): C => {
    let c = byCustomer.get(id);
    if (!c) {
      c = { now: zero(), before: zero(), carry: 0, debts: [], credits: 0, names: [], namesIn: [], projectsIn: 0, touched: false };
      byCustomer.set(id, c);
    }
    return c;
  };
  const cutoff = monthsBefore(today, 3);

  for (const p of input.projects) {
    const m = projectMoney(p, linesBy.get(p.id) ?? []);
    const c = get(p.customerId);
    c.names.push(p.mgrName);
    // 장기 미수는 날짜 범위와 상관없이 지금까지 전부로 본다.
    c.debts.push(...m.bills);
    c.credits += m.transfer;
    const period = projectPeriod(p, m.issueDays, range);
    if (period === "out") continue;
    const acc = period === "in" ? c.now : c.before;
    acc.sales += m.sales;
    acc.billed += m.bills.reduce((s, b) => s + b.amount, 0);
    acc.card += m.card;
    acc.transfer += m.transfer;
    if (period === "in") {
      c.projectsIn++;
      c.namesIn.push(p.mgrName);
      c.touched = true;
    }
  }
  for (const l of input.ledger) {
    const c = get(l.customerId);
    if (l.kind === "carry") {
      c.carry += l.amountVat;
      if (l.amountVat > 0) c.debts.push({ day: l.day, amount: l.amountVat });
      else c.credits += -l.amountVat;
      continue;
    }
    if (l.method === "계좌송금") c.credits += l.amountVat;
    const period = dayPeriod(l.day, range);
    if (period === "out") continue;
    const acc = period === "in" ? c.now : c.before;
    if (l.method === "카드결제") acc.card += l.amountVat;
    else acc.transfer += l.amountVat;
    if (period === "in") c.touched = true;
  }

  const names = new Map(input.customers.map((c) => [c.id, c.name]));
  const out: CustomerRow[] = [];
  for (const [id, c] of byCustomer) {
    const carrySales = r2(c.carry + c.before.sales - c.before.card - c.before.transfer);
    const carryIssued = r2(c.carry + c.before.billed - c.before.transfer);
    const n = c.now;
    if (!c.touched && isZero(carrySales) && isZero(carryIssued)) continue;
    const leftSales = r2(carrySales + n.sales - n.card - n.transfer);
    const leftBilled = r2(carryIssued + n.billed - n.transfer);
    const state: CustomerSettleState =
      isZero(leftSales) && isZero(leftBilled) ? "정산 완료" : hasLongOverdue(c.debts, c.credits, cutoff) ? "장기 미수" : "청구 대기";
    out.push({
      customerId: id,
      customerName: names.get(id) ?? "",
      carrySales,
      carryIssued,
      sales: r2(n.sales),
      billed: r2(n.billed),
      card: r2(n.card),
      transfer: r2(n.transfer),
      leftSales,
      leftBilled,
      state,
      salesName: mostFrequent(c.namesIn.length > 0 ? c.namesIn : c.names),
      projects: c.projectsIn,
    });
  }
  return out.sort((a, b) => a.customerName.localeCompare(b.customerName, "ko"));
}

/** 거래처명 맞추기 — 띄어쓰기·대소문자·(주)/㈜/주식회사 를 무시한다. */
export function customerKey(name: string): string {
  return name
    .replace(/\(주\)|㈜|주식회사|\(유\)|유한회사/g, "")
    .replace(/\s+/g, "")
    .toLowerCase();
}

/* ------------------------------ 해외 업체 (팀장님 2026-12-15, db/045) ------------------------------ */
//
// 국내/해외 = 업체 기본 통화(cus_coin): KRW 이거나 비면 국내, 그 밖이면 해외.
// 해외 탭은 모든 금액을 그 업체 통화로 보인다 — 원화 값을 환율 R(원/1단위)로 나눈다:
//   * 프로젝트 R = 그 업체 통화로 된 작업들의 원화 합 ÷ 외화 합 (작업 때 잡은 환율 그대로).
//   * 업체 R    = 그 업체 모든 프로젝트의 같은 비율, 없으면 fx_rate 의 최근 환율. 그것도 없으면 1 (rateMissing).
//   * 외화로 직접 넣은 정산·이월금(amountFx)은 바꾸지 않고 그 값을 쓴다.

export type FxCustomer = { id: string; coin: string; rate: number | null };
export type FxProject = { id: string; customerId: string; fxSum: number; fxKsum: number };
export type FxRates = { coinOf: Map<string, string>; customerRate: Map<string, number | null>; projectRate: Map<string, number | null> };

export const isForeignCoin = (coin: string | null | undefined): boolean => !!coin && coin.trim() !== "" && coin.trim().toUpperCase() !== "KRW";

export function fxRates(customers: readonly FxCustomer[], projects: readonly FxProject[]): FxRates {
  const coinOf = new Map(customers.map((c) => [c.id, c.coin]));
  const sums = new Map<string, { s: number; k: number }>();
  for (const p of projects) {
    const a = sums.get(p.customerId) ?? { s: 0, k: 0 };
    a.s += p.fxSum;
    a.k += p.fxKsum;
    sums.set(p.customerId, a);
  }
  const customerRate = new Map<string, number | null>();
  for (const c of customers) {
    const a = sums.get(c.id);
    customerRate.set(c.id, a && a.s > 0 && a.k > 0 ? a.k / a.s : c.rate && c.rate > 0 ? c.rate : null);
  }
  const projectRate = new Map<string, number | null>();
  for (const p of projects) projectRate.set(p.id, p.fxSum > 0 && p.fxKsum > 0 ? p.fxKsum / p.fxSum : (customerRate.get(p.customerId) ?? null));
  return { coinOf, customerRate, projectRate };
}

/** 해외 업체만 골라 금액을 그 업체 통화로 바꾼 입력 — summarizeCustomers 에 그대로 넣는다. */
export function toForeignInput(
  input: { customers: readonly CustomerIn[]; projects: readonly ProjectIn[]; lines: readonly LineIn[]; ledger: readonly LedgerIn[] },
  rates: FxRates,
): { customers: CustomerIn[]; projects: ProjectIn[]; lines: LineIn[]; ledger: LedgerIn[]; rateMissing: Set<string> } {
  const rateMissing = new Set<string>();
  const rateOfCustomer = (cid: string): number => {
    const r = rates.customerRate.get(cid) ?? null;
    if (r === null) rateMissing.add(cid);
    return r ?? 1;
  };
  const projects: ProjectIn[] = [];
  const rateOfProject = new Map<string, number>();
  for (const p of input.projects) {
    if (!rates.coinOf.has(p.customerId)) continue;
    const pr = rates.projectRate.get(p.id) ?? null;
    const r = pr ?? rateOfCustomer(p.customerId);
    rateOfProject.set(p.id, r);
    projects.push({ ...p, supply: r2(p.supply / r), vat: r2(p.vat / r), prepayCard: r2(p.prepayCard / r), prepayTransfer: r2(p.prepayTransfer / r) });
  }
  const lines: LineIn[] = [];
  for (const l of input.lines) {
    const r = rateOfProject.get(l.projectId);
    if (r === undefined) continue;
    if (l.amountFx !== null && l.amountFx !== undefined) lines.push({ ...l, amount: l.amountFx, amountVat: l.amountFx });
    else lines.push({ ...l, amount: l.amount === null ? null : r2(l.amount / r), amountVat: l.amountVat === null ? null : r2(l.amountVat / r) });
  }
  const ledger: LedgerIn[] = [];
  for (const l of input.ledger) {
    if (!rates.coinOf.has(l.customerId)) continue;
    ledger.push({ ...l, amountVat: l.amountFx !== null && l.amountFx !== undefined ? l.amountFx : r2(l.amountVat / rateOfCustomer(l.customerId)) });
  }
  return { customers: input.customers.filter((c) => rates.coinOf.has(c.id)), projects, lines, ledger, rateMissing };
}

/** 해외 탭 줄 — 통화를 붙인다. */
export function summarizeForeign(
  input: { customers: readonly CustomerIn[]; projects: readonly ProjectIn[]; lines: readonly LineIn[]; ledger: readonly LedgerIn[] },
  rates: FxRates,
  range: Range,
  today: string,
): CustomerRow[] {
  const fx = toForeignInput(input, rates);
  return summarizeCustomers(fx, range, today).map((r) => ({ ...r, coin: rates.coinOf.get(r.customerId) ?? "", rateMissing: fx.rateMissing.has(r.customerId) }));
}
