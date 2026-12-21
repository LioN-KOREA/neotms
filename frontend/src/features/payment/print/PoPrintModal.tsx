import { useState } from 'react'
import type { PurchaseOrderRow } from '@/apis/neotms.types'
import { useCodeText } from '@/apis/queries/neotms.query'
import { PoRequestMailFlow } from '@/features/purchaseorders/PoRequestMailFlow'
import { pdfFileName } from './exportPdf'
import { PoPrintDoc } from './PoPrintDoc'
import { PrintDocModal, printLangOf, type PrintLang } from './PrintDocModal'
import ui from '@/shared/ui/ui.module.css'

/**
 * PO 문서 출력 창. **조회가 없는 컴포넌트다** — 목록이 이미 들고 있는 행 하나로 다 그린다.
 *
 * PO 문서에 인쇄되는 모든 값이 `PurchaseOrderRow` 에 있다. 번역가 이름·이메일, PM 이름·전화·이메일,
 * 금액·세액·통화, 납기와 시각까지. 그래서 이 창은 `po` 를 받아 넘기는 것 외에 하는 일이 세 가지뿐이고,
 * 셋 다 "레거시가 주소로 표현했던 것" 을 값으로 옮긴 것이다.
 *
 * ## 1. 서식 언어는 `po_lang` 에서 온다 — 누른 버튼이 말해 주지 않는 한
 *
 * 레거시는 `PDF_Po_KOR.asp` 와 `PDF_Po_ENG.asp` 두 주소였고, 어느 쪽을 열지는 PO 목록의 링크가
 * 알고 있었다. 지금은 한 창이 둘을 다 그리므로 **기본값**이 필요하고, 그 기본값은 `po_lang` 이다 —
 * PO 를 올릴 때 담당자가 고른 값, 즉 "이 번역가에게는 영문으로 보낸다" 는 결정이 이미 내려져 있다
 * (`printLangOf` 의 주석).
 *
 * `lang` 을 주면 그 값이 이긴다. PO 목록의 **국 / 영** 두 버튼이 쓰는 길이고(`PoDocButtons`),
 * 레거시의 두 주소를 두 버튼으로 되돌린 것이다 — 그쪽에서는 버튼을 누른 행위 자체가 "이번에는
 * 영문으로 뽑는다" 는 지시이므로, 저장된 기본값보다 우선한다.
 *
 * 어느 쪽으로 열렸든 창 안의 '서식' 드롭다운으로 바꿀 수 있다. 즉 이 값은 **시작점**이고,
 * 잘못 눌렀을 때 창을 닫고 다시 누를 필요는 없다.
 *
 * ## 2. 파일명은 레거시의 것을 그대로 만든다
 *
 * `SPO_071763_이정민.pdf`. PO 코드가 먼저인 것이 중요하다 — 담당자의 다운로드 폴더에서 PO 문서는
 * 코드로 정렬되어야 찾을 수 있고, 이름이 먼저면 같은 번역가의 서로 다른 PO 가 섞인다.
 *
 * ## 3. 창 제목은 인쇄 대화상자의 제목이기도 하다
 *
 * `printElement` 가 `title` 을 iframe 문서의 `<title>` 로 쓰므로, 브라우저에서 "PDF 로 인쇄" 를
 * 고르면 이 문자열이 기본 파일명이 된다. 그래서 모달 머리글로 보기 좋은 말이 아니라 **파일명으로
 * 쓸 수 있는 말**을 넣는다.
 */
export function PoPrintModal({
  po,
  lang,
  onClose,
  onEdit,
  onApprove,
  onMailSent,
  choices,
  onPick,
}: {
  po: PurchaseOrderRow
  /** 열면서 고르는 서식. 생략하면 `po_lang` 을 따른다 — 위 1번 참고. */
  lang?: PrintLang
  onClose: () => void
  /** 주면 PDF저장 오른쪽에 [PO 수정] — 누르면 PO 수정 창으로 (팀장님 2026-12-01). */
  onEdit?: () => void
  /** 주면 [PO 수정] 왼쪽에 [PO 승인] (팀장님 2026-12-16). */
  onApprove?: () => void
  /** [의뢰메일] 로 보낸 뒤 알림 — 주지 않으면 창만 닫힌다. */
  onMailSent?: (message: string) => void
  /**
   * 한 칸(같은 작업·같은 번역/감수)에 PO 가 둘 이상일 때 그 PO 들 (팀장님 2026-12-03, 업무 시트 [보기]).
   * 둘 이상이면 서식 토글 옆에 PO 선택 칸과 안내문을 띄운다.
   */
  choices?: readonly PurchaseOrderRow[]
  onPick?: (id: string) => void
}) {
  /*
   * PDF저장 오른쪽 [의뢰메일] — 이 PO 가 골라진 PO 선택창으로 넘어간다 (팀장님 2026-12-01).
   * 선택창·편집창을 닫으면 이 보기 창도 닫힌다(돌아오지 않는다).
   */
  const [mailing, setMailing] = useState(false)
  /* 발주서에 찍히는 코드 칸(언어쌍·업무 분류·단위)의 이름. `PoPrintDoc` 의 `names` 주석 참고. */
  const names = useCodeText()
  const list = choices ?? []
  const multi = list.length > 1 && !!onPick
  if (mailing) {
    return <PoRequestMailFlow poId={po.id} projectId={po.projectId} onClose={onClose} onSent={onMailSent} />
  }
  return (
    <PrintDocModal
      title={`PO 문서 ${po.poCode}`}
      fileName={pdfFileName(po.poCode, po.poTranName)}
      initialLang={lang ?? printLangOf(po.poLang)}
      onClose={onClose}
      previewScale={0.6}
      notice={
        multi ? (
          <div className={`${ui.alert} ${ui.alertInfo}`} role="note" style={{ marginBottom: 10 }}>
            이 칸에는 PO 가 <b>{list.length}개</b> 발행되어 있습니다. 서식 옆 <b>PO</b> 칸에서 골라 보세요.
          </div>
        ) : null
      }
      barExtra={
        multi ? (
          <>
            <span className={ui.label} style={{ marginLeft: 14 }}>
              PO
            </span>
            <select
              className={ui.select}
              style={{ width: 'auto', minWidth: 220, height: 30 }}
              value={po.id}
              onChange={(e) => onPick?.(e.target.value)}
              aria-label="볼 PO 고르기"
            >
              {list.map((c, i) => (
                <option key={c.id} value={c.id}>
                  {`${String(i + 1)}. ${c.poCode} · ${c.poTranName ?? '번역가 없음'}`}
                </option>
              ))}
            </select>
          </>
        ) : null
      }
      extraActions={[
        ...(po.projectId ? [{ label: '의뢰메일', onClick: () => setMailing(true) }] : []),
        ...(onApprove
          ? [{ label: po.poApproved ? '승인됨' : 'PO 승인', onClick: onApprove, disabled: !!po.poApproved, beforePrint: true }]
          : []),
        ...(onEdit ? [{ label: 'PO 수정', onClick: onEdit }] : []),
      ]}
    >
      {(lang) => <PoPrintDoc po={po} lang={lang} names={names} />}
    </PrintDocModal>
  )
}
