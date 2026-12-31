// SPDX-License-Identifier: MIT
//
// 사업소득 원천징수 — 세율은 **지급일**로 정한다 (2027-01-01 지급분부터 2.2%, 그 전 3.3%; 경영지원부 2026-12-31).
// 소액부징수는 없다(2024-07 부터, 10원 미만만 절사). 화면 계산은 frontend/src/features/imc/imc.ts 와 짝 (jest 가 맞는지 본다).
//
// PO 를 지급 처리할 때 저장된 세액을 지급일 세율로 맞춘다. **세금 칸의 뜻이 PO 종류마다 다르다:**
//   번역(LINGUISTICS): po_price_sum = 세전, po_tax_sum = 세전 − 세액
//   IMC:               po_tax_sum = 세전,  po_price_sum·po_price_ksum = 세전 − 세액
//   MICE:              po_tax_sum = 세전,  po_price_sum = 세전 (원가 = 지출금액, 세액만 바뀐다)

import { todayKst } from "./NeotmsWhtDay.js";

export const WHT_CHANGE_DAY = "2027-01-01";
/** 옛 소액부징수로 0 이었을 수 있는 금액의 위쪽 끝(원) — 그 이상인데 0 이면 다른 이유가 있어 건드리지 않는다. */
const OLD_EXEMPT_BELOW = 3_333_400n;

export const whtRate = (day: string): "2.2" | "3.3" => (day.slice(0, 10) >= WHT_CHANGE_DAY ? "2.2" : "3.3");

/** 세전 금액(센트) → 세액(센트). 소득세·지방소득세 각각 10원 미만 절사. */
export function whtTax(gross: bigint, rate: "2.2" | "3.3"): bigint {
  const floor10 = (cents: bigint) => (cents / 1000n) * 1000n;
  const income = floor10((gross * (rate === "2.2" ? 2n : 3n)) / 100n);
  return income + floor10(income / 10n);
}

const cents = (v: string | null | undefined): bigint => BigInt(Math.round(Number(v ?? 0) * 100));
const money = (c: bigint): string => `${String(c / 100n)}.${String(c % 100n).padStart(2, "0")}`;
const isPaid = (state: string | null | undefined) => state === "정산완료" || state === "부분정산";

export interface WhtPo {
  poType: string | null;
  poCoinCode: string | null;
  poTax: string | null;
  poTaxPrice: string | null;
  poTaxSum: string | null;
  poPriceSum: string | null;
  poMoneyState: string | null;
  poMoneyDay: string | null;
}

export type WhtPatch = Partial<Record<"poTax" | "poTaxPrice" | "poTaxSum" | "poPriceSum" | "poPriceKsum" | "poMoneyPrice", string>>;

/**
 * 미지급 → 지급(정산완료·부분정산)으로 바뀌는 저장에 덧붙일 세액. 바꿀 것이 없으면 빈 객체.
 * input 은 이번에 저장하려는 값(있는 칸만 지금 값 대신 쓴다).
 */
export function whtPatch(current: WhtPo, input: Partial<Record<keyof WhtPo | "poMoneyPrice", string | null | undefined>>, today: string = todayKst()): WhtPatch {
  if (isPaid(current.poMoneyState) || !isPaid(input.poMoneyState)) return {};
  const pick = (k: keyof WhtPo) => (input[k] !== undefined ? input[k] : current[k]) ?? null;
  const coin = (pick("poCoinCode") ?? "").trim();
  if (coin !== "" && coin !== "KRW") return {};
  const saved = Number(pick("poTax") ?? "");
  if (saved !== 3.3 && saved !== 2.2) return {};

  const type = pick("poType");
  const gross = cents(type === "IMC" || type === "MICE" ? pick("poTaxSum") : pick("poPriceSum"));
  if (gross <= 0n) return {};
  const rate = whtRate(pick("poMoneyDay") || today);
  const before = cents(pick("poTaxPrice"));
  if (before === 0n && gross >= OLD_EXEMPT_BELOW) return {};
  const tax = whtTax(gross, rate);
  if (Number(rate) === saved && (before !== 0n || tax === 0n)) return {};

  const patch: WhtPatch = { poTax: rate, poTaxPrice: money(tax) };
  if (type === "IMC") {
    patch.poPriceSum = patch.poPriceKsum = money(gross - tax);
    // 지급액을 기본값(옛 공제 후 금액) 그대로 둔 것이면 새 공제 후 금액으로.
    if (input.poMoneyPrice != null && cents(input.poMoneyPrice) === cents(current.poPriceSum)) patch.poMoneyPrice = money(gross - tax);
  } else if (type !== "MICE") {
    patch.poTaxSum = money(gross - tax);
  }
  return patch;
}
