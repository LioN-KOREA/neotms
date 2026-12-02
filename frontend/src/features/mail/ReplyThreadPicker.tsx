import { useEffect, useState } from 'react'
import { fetchHiworksMailForReply, fetchHiworksMails } from '@/apis/neotms.api'
import type { HiworksMailReplyView, HiworksMailRow } from '@/apis/neotms.types'
import { ErrorNotice } from '@/shared/ui/Feedback'
import { Icon } from '@/shared/ui/Icon'
import { Modal } from '@/shared/ui/Modal'
import { formatDateTime } from '@/shared/utils/format'
import ui from '@/shared/ui/ui.module.css'

/**
 * 내 Hiworks 메일함에서 메일 하나를 골라, 그 스레드에 답장으로 보내게 한다.
 *
 * 인계메일과 PO 발주 요청 메일이 **같은 것**을 쓴다. 두 화면이 각자 구현하면 받는 사람을 합치는
 * 규칙이 서로 달라지고, 그 차이는 메일이 나간 뒤에야 드러난다.
 *
 * ## 서버가 결정하는 것과 화면이 결정하는 것
 *
 * 화면은 **고르기만** 한다. 받는 사람(내가 보낸 메일에 답장하는 경우 포함), `RE:` 접두사, 원문을
 * 감싸는 HTML — 전부 서버가 계산해서 `HiworksMailReplyView` 로 준다. 규칙이기 때문이고, 화면에
 * 복사하면 답이 두 개가 되기 때문이다.
 *
 * ## 본문을 캐시하지 않는다
 *
 * 목록은 `useState` 로, 본문은 고를 때 한 번만 받아서 부모에게 넘기고 버린다. 메일 본문은 길고
 * (긴 스레드는 자기 자신을 여러 번 인용한다) 모두의 메일 내용을 쿼리 캐시에 쌓아 둘 이유가 없다.
 *
 * ## 호출이 느리다는 사실을 화면이 알고 있다
 *
 * 한 번의 요청마다 서버가 Hiworks 에 로그인한다. 그래서 모달을 열 때 한 번, '더 보기' 를 누를 때
 * 한 번만 부르고, 자동 새로고침은 하지 않는다.
 */

const PAGE = 30

interface Props {
  onClose: () => void
  /** 고른 메일. 부모가 받는 사람·제목·본문을 자기 상태에 합친다. */
  onPick: (reply: HiworksMailReplyView) => void
}

export function ReplyThreadPicker({ onClose, onPick }: Props) {
  const [rows, setRows] = useState<HiworksMailRow[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [picking, setPicking] = useState<string | null>(null)
  const [error, setError] = useState<unknown>(null)

  const load = async (offset: number) => {
    setLoading(true)
    setError(null)
    try {
      const page = await fetchHiworksMails(PAGE, offset)
      setRows((prev) => (offset === 0 ? page.items : [...prev, ...page.items]))
      setTotal(page.total)
    } catch (err) {
      setError(err)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load(0)
    // 처음 한 번만. 의존성이 비어 있는 것은 의도다 — 이 목록은 스스로 갱신하지 않는다.
  }, [])

  const pick = async (row: HiworksMailRow) => {
    setPicking(row.mailNo)
    setError(null)
    try {
      const reply = await fetchHiworksMailForReply(row.mailNo)
      onPick(reply)
      onClose()
    } catch (err) {
      setError(err)
    } finally {
      setPicking(null)
    }
  }

  return (
    <Modal title="답장할 메일 고르기" onClose={onClose} width={720}>
      <p className={ui.hint}>
        고른 메일의 <b>받는 사람과 참조가 현재 메일에 더해지고</b>, 원문이 본문 아래에 인용으로
        붙습니다. 제목은 <b>RE:</b> 가 붙은 원문 제목으로 바뀝니다 — 받는 사람의 메일 프로그램이
        같은 대화로 묶으려면 제목이 같아야 하기 때문입니다.
      </p>

      <ErrorNotice error={error} />

      <div className={ui.tableWrap}>
        <table className={ui.table}>
          <thead>
            <tr>
              <th>받은 날짜</th>
              <th>보낸 사람</th>
              <th>제목</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.mailNo}>
                <td className={ui.cellMuted}>{formatDateTime(row.receivedAt)}</td>
                <td className={ui.cellClamp}>{row.sender}</td>
                <td className={ui.cellClamp}>
                  {row.subject || '(제목 없음)'}
                  {row.hasAttachments ? (
                    <>
                      {' '}
                      <Icon name="doc" />
                    </>
                  ) : null}
                </td>
                <td>
                  <button
                    type="button"
                    className={`${ui.btn} ${ui.btnSm} ${ui.btnPrimary}`}
                    disabled={picking !== null}
                    onClick={() => void pick(row)}
                  >
                    {picking === row.mailNo ? '불러오는 중…' : '이 메일에 답장'}
                  </button>
                </td>
              </tr>
            ))}
            {rows.length === 0 && !loading ? (
              <tr>
                <td colSpan={4} className={ui.placeholder}>
                  메일함이 비어 있습니다.
                </td>
              </tr>
            ) : null}
            {loading ? (
              <tr>
                <td colSpan={4} className={ui.placeholder}>
                  불러오는 중…
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>

      {rows.length < total ? (
        <div className={ui.loadMore}>
          <button
            type="button"
            className={ui.btn}
            disabled={loading}
            onClick={() => void load(rows.length)}
          >
            더 보기 ({rows.length} / {total})
          </button>
        </div>
      ) : null}
    </Modal>
  )
}
