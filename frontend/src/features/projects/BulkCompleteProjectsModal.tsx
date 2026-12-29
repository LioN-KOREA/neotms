import { useState } from 'react'
import { bulkCompleteProjects, type BulkCompleteBasis } from '@/apis/neotms.api'
import { ErrorNotice } from '@/shared/ui/Feedback'
import { DateField } from '@/shared/ui/DateField'
import { Modal } from '@/shared/ui/Modal'
import ui from '@/shared/ui/ui.module.css'

/**
 * 프로젝트 일괄 완료처리 (팀장님 2026-12-29) — 대시보드(PM·IMC·MICE)의 [프로젝트 일괄 완료처리].
 *
 * ## 왜 대시보드인가
 *
 * ETL 은 프로젝트의 진짜 상태를 읽을 칸이 없어서 전부 '진행' 으로 넘긴다. 그 사실이 **처음으로
 * 눈에 보이는 곳**이 대시보드다 — 진행 건수 타일과 지연 타일이 둘 다 틀린 숫자를 크게 보여 준다.
 * 숫자가 틀렸다는 것을 알게 되는 화면과 그것을 고치는 단추가 같은 화면에 있어야 한다.
 *
 * 업무 워크시트에는 이미 [일괄 완료] 가 있고 그것은 **시트의 행**을 '납품 완료' 로 바꾼다.
 * 이것은 **프로젝트 행**(`project.prj_state`)을 바꾸고 시트에 없는 프로젝트도 바꾼다. 쓰는
 * 낱말까지 다르므로('납품 완료' 는 시트의 말, '납품'·'완료' 는 프로젝트의 말) 섞어 두면 누르는
 * 사람이 어느 쪽이 바뀌는지 알 수 없다.
 *
 * ## 왜 건수를 먼저 세는가
 *
 * 되돌리는 화면이 없는 쓰기다. 그래서 [확인] 을 누를 수 있게 되기 전에 서버에 `dryRun` 으로 한
 * 번 물어 **몇 건이 바뀌는지**를 단추에 적는다. 사람이 확인하는 것이 "그렇게 해 줘" 가 아니라
 * "**이 숫자**만큼 해 줘" 가 되어야 하기 때문이다.
 *
 * 0 건도 그대로 보여 준다. 0 은 실패가 아니라 "기준이 생각과 다르다" 는 뜻이고(날짜를 잘못
 * 골랐거나 시작일/종료일을 바꿔 봐야 한다), 그것을 누르기 전에 아는 것과 누른 뒤에 아무 일도
 * 일어나지 않는 것은 아주 다르다.
 *
 * 기준을 고치면 세어 둔 수는 **즉시 버린다**(`setCounted(null)`). 날짜를 바꿔 놓고 예전 수가
 * 적힌 단추를 누르는 것이 이 창에서 할 수 있는 유일하게 위험한 실수다.
 *
 * ## 끝난 뒤 결과를 창 안에서 말하는 이유
 *
 * 세 대시보드 중 둘(IMC·MICE)은 알림을 띄울 자리가 없다 — 머리줄이 제목·연도·금액 기준 토글로
 * 꽉 찬 가로 줄이다. 결과를 호스트에게 넘기면 그 둘은 결과를 **버리게** 되므로, 성공 문구도
 * 이 창이 들고 있다가 [닫기] 를 누를 때까지 보여 준다. 그래야 세 화면이 똑같이 동작한다.
 */
export function BulkCompleteProjectsModal({ onClose, onDone }: { onClose: () => void; onDone?: () => void | Promise<void> }) {
  const [basis, setBasis] = useState<BulkCompleteBasis>('end')
  const [before, setBefore] = useState('')
  const [counted, setCounted] = useState<number | null>(null)
  /** 실제로 바꾼 건수. null 이면 아직 실행 전. */
  const [done, setDone] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)

  /** 기준이 바뀌면 세어 둔 수는 더 이상 이 기준의 수가 아니다. */
  const change =
    <T,>(set: (value: T) => void) =>
    (value: T) => {
      set(value)
      setCounted(null)
      setError(null)
    }

  const run = async (action: () => Promise<void>) => {
    setBusy(true)
    setError(null)
    try {
      await action()
    } catch (caught) {
      setError(caught)
    } finally {
      setBusy(false)
    }
  }

  const count = () =>
    void run(async () => {
      setCounted((await bulkCompleteProjects(basis, before, true)).count)
    })

  const confirm = () =>
    void run(async () => {
      const result = await bulkCompleteProjects(basis, before, false)
      setDone(result.count)
      // 바뀐 상태가 대시보드 숫자에 비치도록 호스트가 다시 읽는다. 실패해도 쓰기는 이미 끝났으므로
      // 여기서 막지 않는다 — 사용자가 보는 건수는 서버가 답한 값이다.
      await onDone?.()
    })

  if (done !== null) {
    return (
      <Modal
        title="프로젝트 일괄 완료처리"
        width={520}
        onClose={onClose}
        footer={
          <button type="button" className={`${ui.btn} ${ui.btnPrimary}`} onClick={onClose}>
            닫기
          </button>
        }
      >
        <div className={`${ui.alert} ${ui.alertSuccess}`} role="status">
          <b>{done}개</b> 프로젝트를 완료 처리했습니다.
        </div>
        {done > 0 ? (
          <p className={ui.hint}>
            대시보드의 진행·지연 건수는 바뀐 상태를 반영해 다시 불러옵니다. 개별 프로젝트의 상태는
            프로젝트 화면에서 다시 바꾸실 수 있습니다.
          </p>
        ) : null}
      </Modal>
    )
  }

  return (
    <Modal
      title="프로젝트 일괄 완료처리"
      width={520}
      onClose={onClose}
      footer={
        <>
          <button type="button" className={`${ui.btn} ${ui.btnGhost}`} onClick={onClose} disabled={busy}>
            취소
          </button>
          {counted === null ? (
            <button type="button" className={ui.btn} disabled={!before || busy} onClick={count}>
              {busy ? '세는 중…' : '대상 확인'}
            </button>
          ) : (
            <button
              type="button"
              className={`${ui.btn} ${ui.btnPrimary}`}
              disabled={counted === 0 || busy}
              onClick={confirm}
            >
              {busy ? '처리 중…' : `${String(counted)}건 완료처리`}
            </button>
          )}
        </>
      }
    >
      <p style={{ marginTop: 0 }}>
        <b>내가 담당 PM 인</b> 프로젝트 중, 아래 날짜 <b>이전</b>이면서 진행 상태가 <b>‘진행’</b> 인
        것을 완료로 바꿉니다.
      </p>

      <div className={ui.field}>
        <span className={ui.label}>기준 날짜</span>
        <div style={{ display: 'flex', gap: 16 }}>
          <label className={ui.check}>
            <input
              type="radio"
              name="bulk-complete-basis"
              checked={basis === 'end'}
              onChange={() => change(setBasis)('end')}
              disabled={busy}
            />
            <span className={ui.checkText}>
              <span className={ui.checkLabel}>종료일</span>
              <span className={ui.checkDesc}>프로젝트 납기일 기준.</span>
            </span>
          </label>
          <label className={ui.check}>
            <input
              type="radio"
              name="bulk-complete-basis"
              checked={basis === 'start'}
              onChange={() => change(setBasis)('start')}
              disabled={busy}
            />
            <span className={ui.checkText}>
              <span className={ui.checkLabel}>시작일</span>
              <span className={ui.checkDesc}>프로젝트 시작일 기준.</span>
            </span>
          </label>
        </div>
      </div>

      <DateField
        id="bulk-complete-before"
        label={basis === 'end' ? '이 종료일 이전' : '이 시작일 이전'}
        noButtons
        value={before}
        onChange={change(setBefore)}
      />

      <p className={ui.hint}>
        고른 날짜 <b>당일은 포함되지 않습니다.</b> 날짜가 비어 있는 프로젝트, 그리고 견적·보류·
        취소·이미 완료된 프로젝트는 건드리지 않습니다. IMC·MICE 프로젝트는 ‘완료’, 나머지는
        ‘납품’ 으로 바뀝니다.
      </p>

      {counted === 0 ? (
        <div className={`${ui.alert} ${ui.alertInfo}`}>
          바뀔 프로젝트가 없습니다. 날짜나 기준(시작일·종료일)을 바꿔 다시 확인해 주십시오.
        </div>
      ) : null}
      {counted !== null && counted > 0 ? (
        <div className={`${ui.alert} ${ui.alertWarn}`}>
          <b>{counted}건</b>이 바뀝니다. 이 작업은 화면에서 되돌릴 수 없으니, 건수를 확인하신 뒤
          진행해 주십시오.
        </div>
      ) : null}
      {error ? <ErrorNotice error={error} /> : null}
    </Modal>
  )
}

/**
 * 대시보드 머리줄에 놓는 단추 + 창.
 *
 * 세 대시보드가 **한 줄**로 쓰기 위한 것이다. 창을 여는 상태와 서버 호출을 화면마다 다시 적으면
 * 세 벌이 되고, 그중 하나만 고쳐지는 날이 온다 — 이 기능은 되돌릴 수 없는 쓰기라서 그 어긋남이
 * 가장 비싼 축에 든다.
 *
 * `className` 을 받는 이유: 대시보드(PM)는 보통 단추(`ui.btn`), IMC·MICE 머리줄은 시트 쪽
 * 도구 단추(`pm.tool`) 모양을 쓴다. 모양만 호스트가 정하고 동작은 여기 하나다.
 */
export function BulkCompleteProjectsButton({
  className,
  onDone,
}: {
  className?: string
  onDone?: () => void | Promise<void>
}) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        type="button"
        className={className ?? `${ui.btn} ${ui.btnSm}`}
        title="기준 날짜 이전의 '진행' 프로젝트를 완료 처리합니다 (내가 담당 PM 인 것만)"
        onClick={() => setOpen(true)}
      >
        프로젝트 일괄 완료처리
      </button>
      {open ? <BulkCompleteProjectsModal onClose={() => setOpen(false)} onDone={onDone} /> : null}
    </>
  )
}
