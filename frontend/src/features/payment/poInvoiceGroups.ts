/**
 * 고른 PO 를 인보이스 단위로 나눈다 (팀장님 2026-12-16).
 *
 * PO 승인·정산 화면의 두 가지 새 동작이 **같은 규칙을 쓴다** — [인보이스 발행] 과, 정산 창의
 * '정산과 함께 인보이스도 발행'. 규칙이 한 군데에만 있어야 하는 이유는, 두 동작이 같은 표에서
 * 같은 선택으로 출발하는데 "이 PO 는 왜 안 들어갔지" 의 답이 달라지면 화면을 믿을 수 없게 되기
 * 때문이다.
 *
 * ## 인보이스는 번역가 한 명짜리 문서다
 *
 * `invoice_translator` 라는 테이블 이름이 그 뜻이다. 그런데 표에서는 여러 번역가의 PO 를 한꺼번에
 * 고를 수 있다. 그래서 고른 것을 **번역가별로 나눈다** — 승인·정산이 섞인 선택을 그대로 받아
 * 처리하는 것과 같은 방식이다(팀장님 2026-12-16).
 *
 * ## 금액은 통화가 하나일 때만 채운다
 *
 * 한 번역가의 PO 가 KRW 와 USD 로 섞여 있으면 **합계라는 것이 없다**. 환산해서 더할 수는 있지만
 * 그것은 오늘 환율로 만든 새 숫자이고, 인보이스에 인쇄되는 금액은 번역가에게 지급하기로 한 바로
 * 그 숫자여야 한다. 그래서 섞인 묶음은 금액을 비워 두고 사람이 적게 한다 — 인보이스 창의
 * '합계 옮겨 적기' 가 KRW 가 아닐 때 비활성인 것과 같은 판단이다.
 */
/*
 * 상대 경로다. 이 파일만 `@/` 를 쓰지 않는 이유가 있다.
 *
 * 이 모듈은 **테스트가 직접 import 한다**(test/neotms.poinvoice.test.ts). 그런데 루트의
 * `tsconfig.app.json` — `npm run build` 이자 `cdk deploy` 가 돌리는 검사 — 는 `test/**` 를
 * 포함하므로 거기서 이 파일까지 따라 들어오고, 루트 설정에는 `@/` 별칭이 없다. 별칭을 쓰면
 * 화면과 테스트는 멀쩡한데 **배포 직전 타입 검사만** TS2307 로 깨진다.
 *
 * 루트 설정에 별칭을 더하는 쪽은 택하지 않았다. 그러면 루트 검사가 프론트엔드 모듈을 따라
 * 들어가다 결국 React·DOM 에 닿는데, 루트 프로젝트에는 그 타입이 없다(`lib: es2022`). 같은 이유로
 * `archiveActions.ts` 도 상대 경로를 쓰고 있다 — 테스트가 읽는 프론트엔드 모듈의 규칙이다.
 */
import { PO_STATES_INVOICEABLE } from '../../apis/neotms.codes'
import type { PurchaseOrderRow } from '../../apis/neotms.types'
import { decimalSum } from '../../shared/utils/money'

export interface InvoiceGroup {
  translatorId: string
  translatorName: string
  rows: PurchaseOrderRow[]
  /** 묶음의 통화. 섞여 있으면 `null`. */
  coinCode: string | null
  /** 그 통화로 더한 합계. 통화가 섞였거나 금액이 없으면 `null`. */
  total: string | null
}

export interface InvoiceSplit {
  groups: InvoiceGroup[]
  /** 뺀 것들. 건수만 — 어느 PO 가 왜 빠졌는지는 표의 상태 칩이 이미 말한다. */
  skipped: {
    /** 번역가가 지정되지 않은 PO. 이름도 없다 — 청구할 상대가 없다. */
    noTranslator: number
    /**
     * **이름은 있는데 번역가 정보에 연결되지 않은** PO (2026-12-16).
     *
     * 표에는 번역가 이름이 멀쩡히 보이므로 "번역가가 없다" 는 안내는 거짓말처럼 읽힌다. 실제로는
     * `po_tran_name` 만 있고 `translator_id` 가 비어 있는 상태다.
     *
     * 이 조합은 이 앱이 만들 수 없다 — `po_tran_name` 은 저장할 때마다 `translator_id` 로
     * 조회해서 채우는 파생 컬럼이라(`PO_DERIVED`), 이름이 있으면 id 도 있다. 그러니 이런 행은
     * **LKTMS 에서 옮겨 올 때 이름만 들어오고 번역가 레코드와 맞춰지지 않은** 것이다.
     * `001_schemas.sql` 의 "ETL NOTE: references to deleted translators must be reconciled before
     * translator_id will validate" 가 가리키는 바로 그 경우다.
     *
     * 인보이스는 `translator_id` 로 PO 를 붙이므로(`PoInvoiceAssignOps` 의
     * `AND po.translator_id = :translator_id`) 이 PO 는 **어느 화면에서도** 청구되지 않는다.
     * 고치는 길은 '번역가 교체' 로 실제 번역가를 다시 지정하는 것이고, 그러면 id 가 채워지고
     * 이름도 다시 파생된다. 그래서 안내문이 그렇게 말한다.
     */
    unlinkedTranslator: number
    /** 아직 납품되지 않았거나 취소된 PO. */
    notInvoiceable: number
    /** 이미 다른 인보이스에 올라간 PO — 두 번 청구될 뻔한 것들이다. */
    alreadyInvoiced: number
  }
}

const coinOf = (row: PurchaseOrderRow): string => (row.poCoinCode ?? '').trim().toUpperCase() || 'KRW'

export function splitForInvoice(
  rows: readonly PurchaseOrderRow[],
  options: {
    /**
     * 상태 검사를 건너뛴다.
     *
     * 정산과 함께 발행할 때 쓴다. 그 흐름에서는 **먼저 정산이 끝나** 모든 PO 가 '완료' 가 된
     * 뒤에 인보이스를 만드는데, 손에 들고 있는 행은 정산 **전**에 읽은 것이라 아직 '진행' 일 수
     * 있다. 그 옛 상태로 거르면 방금 정산한 PO 가 "아직 납품 전" 이라는 이유로 빠진다.
     */
    assumeInvoiceable?: boolean
  } = {},
): InvoiceSplit {
  const skipped = { noTranslator: 0, unlinkedTranslator: 0, notInvoiceable: 0, alreadyInvoiced: 0 }
  const byTranslator = new Map<string, InvoiceGroup>()

  for (const row of rows) {
    const translatorId = (row.translatorId ?? '').trim()
    if (!translatorId) {
      /* 이름이 보이는데 연결이 없는 경우를 따로 센다 — 위 `unlinkedTranslator` 주석. */
      if (row.poTranName?.trim()) skipped.unlinkedTranslator += 1
      else skipped.noTranslator += 1
      continue
    }
    if (row.invoiceTranslatorId) {
      skipped.alreadyInvoiced += 1
      continue
    }
    if (!options.assumeInvoiceable && !PO_STATES_INVOICEABLE.includes((row.poState ?? '').trim())) {
      skipped.notInvoiceable += 1
      continue
    }

    const group = byTranslator.get(translatorId)
    if (group) group.rows.push(row)
    else
      byTranslator.set(translatorId, {
        translatorId,
        translatorName: row.poTranName?.trim() || translatorId,
        rows: [row],
        coinCode: null,
        total: null,
      })
  }

  const groups = [...byTranslator.values()].map((group) => {
    const coins = new Set(group.rows.map(coinOf))
    if (coins.size !== 1) return group
    const coinCode = [...coins][0]!
    const sum = decimalSum(group.rows.map((r) => r.poPriceSum))
    /*
     * 금액이 하나라도 비어 있으면 합계도 비운다. 있는 것만 더한 숫자는 합계처럼 보이지만 합계가
     * 아니고, 인보이스에 인쇄되면 그 차액만큼 덜 청구된다.
     */
    return {
      ...group,
      coinCode,
      total: sum.skipped === 0 && sum.counted > 0 ? sum.total : null,
    }
  })

  /* 번역가 이름 순. 같은 선택이면 언제나 같은 순서로 처리된다 — 결과 안내문도 그 순서다. */
  groups.sort((a, b) => a.translatorName.localeCompare(b.translatorName, 'ko'))
  return { groups, skipped }
}

/** 뺀 건수를 사람이 읽는 한 줄로. 뺀 것이 없으면 빈 문자열. */
export function describeSkipped(skipped: InvoiceSplit['skipped']): string {
  const parts = [
    skipped.noTranslator > 0 ? `번역가가 없는 ${String(skipped.noTranslator)}건` : '',
    skipped.unlinkedTranslator > 0
      ? `번역가가 연결되지 않은 ${String(skipped.unlinkedTranslator)}건(이름만 있습니다 — 해당 PO 에서 '번역가 교체' 로 번역가를 다시 지정해 주세요)`
      : '',
    skipped.notInvoiceable > 0 ? `아직 청구할 수 없는 ${String(skipped.notInvoiceable)}건` : '',
    skipped.alreadyInvoiced > 0 ? `이미 인보이스에 올라간 ${String(skipped.alreadyInvoiced)}건` : '',
  ].filter(Boolean)
  return parts.length === 0 ? '' : parts.join(', ')
}
