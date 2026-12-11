import { useEffect, useMemo, useState } from 'react'
import { fetchDocumentApprovers, submitExpenseDocument } from '@/apis/neotms.api'
import {
  APPROVAL_ROLE_LABEL,
  type ApprovalRole,
  type DocumentApprover,
  type ExpenseDocumentPosted,
} from '@/apis/neotms.types'
import { useHiworksCredential } from '@/apis/queries/neotms.query'
import { ErrorNotice, InfoNotice } from '@/shared/ui/Feedback'
import { Modal } from '@/shared/ui/Modal'
import ui from '@/shared/ui/ui.module.css'

/**
 * 품의 올리기 — 지출결의서를 PO 한 건 또는 여러 건으로 올린다.
 *
 * ## 화면이 정하는 것과 서버가 정하는 것
 *
 * 화면은 **사람이 타이핑한 것과 결재선만** 보낸다. 금액·업체명·지출일자는 보내지 않는다 —
 * 서버가 PO 행에서 직접 읽는다. 돈이 얼마나 나가는지를 말하는 문서이므로, 그 숫자는 브라우저가
 * 고칠 수 있는 자리에 있으면 안 된다. 아래 표에 보이는 금액은 **미리보기**이고, 실제 문서는
 * 서버가 같은 PO 를 다시 읽어 만든다.
 *
 * 그래서 이 창에서 금액 칸은 읽기 전용이다. 고칠 수 있게 보이면, 고친 값이 문서에 들어간다고
 * 믿게 된다.
 *
 * ## 저장된 계정이 있어야 한다
 *
 * 메일 스레드 기능과 같은 조건이고 이유도 같다. 결재는 **내 이름으로** 올라가므로, 직접 입력한
 * 계정으로 올리면 올린 사람과 문서에 찍히는 사람이 달라진다. 서버도 같은 판단을 한다.
 */

interface Props {
  /** 품의에 넣을 PO. 한 건이든 여러 건이든 문서 하나에 행으로 들어간다. */
  pos: readonly {
    id: string
    poCode: string
    poTranName: string | null
    poPriceKrw: string | null
    poMoneyDay: string | null
    poEday: string | null
  }[]
  onClose: () => void
  onDone: (message: string) => void
}

/** 서버의 `expenseDate` 와 같은 규칙 — 정산일이 있으면 그날, 없으면 납기. 미리보기용이다. */
const previewDate = (poMoneyDay: string | null, poEday: string | null): string => {
  const source = (poMoneyDay ?? '').trim() || (poEday ?? '').trim()
  const parts = /^(\d{4})-(\d{2})-(\d{2})/.exec(source)
  return parts ? `${String(Number(parts[2]))}/${String(Number(parts[3]))}` : '-'
}

/** 서버의 `wonAmount` 와 같은 규칙. 빈 값은 0 이 아니라 빈칸이다 — 0 은 "없음" 이 아니라 주장이다. */
const previewWon = (value: string | null): string => {
  const raw = (value ?? '').trim()
  if (raw.length === 0) return ''
  const parsed = Number(raw)
  return Number.isFinite(parsed) ? Math.round(parsed).toLocaleString('ko-KR') : ''
}

interface Chosen {
  user: DocumentApprover
  role: ApprovalRole
}

/**
 * 제목의 기본값 — `지출결의서 - PO코드` (여러 건이면 `외 N건`).
 *
 * 메일 창이 제목을 양식으로 채워 두고 고치게 하는 것과 같다. 결재 목록에는 이 제목만 보이므로
 * 비워 둘 수는 없고(서버도 거절한다), 그렇다고 매번 같은 문장을 타이핑하게 할 일도 아니다.
 */
const defaultTitle = (poCodes: readonly string[]): string => {
  const [first, ...rest] = poCodes
  if (!first) return '지출결의서'
  return rest.length === 0
    ? `지출결의서 - ${first}`
    : `지출결의서 - ${first} 외 ${String(rest.length)}건`
}

export function ExpenseDocumentModal({ pos, onClose, onDone }: Props) {
  const credential = useHiworksCredential()
  const hasStored = (credential.data?.registered ?? false) && (credential.data?.vaultConfigured ?? false)

  const initialTitle = useMemo(() => defaultTitle(pos.map((p) => p.poCode)), [pos])
  const [title, setTitle] = useState(initialTitle)
  const [approvers, setApprovers] = useState<DocumentApprover[]>([])
  const [loadingApprovers, setLoadingApprovers] = useState(false)
  const [search, setSearch] = useState('')
  const [chosen, setChosen] = useState<Chosen[]>([])
  const [lines, setLines] = useState<Record<string, { summary: string; remark: string }>>(() =>
    Object.fromEntries(pos.map((p) => [p.id, { summary: '', remark: p.poCode }])),
  )
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<unknown>(null)

  useEffect(() => {
    if (!hasStored) return
    let live = true
    setLoadingApprovers(true)
    fetchDocumentApprovers()
      .then((res) => {
        if (live) setApprovers(res.items)
      })
      .catch((err: unknown) => {
        if (live) setError(err)
      })
      .finally(() => {
        if (live) setLoadingApprovers(false)
      })
    return () => {
      live = false
    }
  }, [hasStored])

  /* 이름·부서·직책 어느 것으로도 찾을 수 있다. 동명이인이 흔하므로 부서가 사실상의 구분자다. */
  const candidates = useMemo(() => {
    const term = search.trim().toLowerCase()
    const picked = new Set(chosen.map((c) => c.user.userId))
    return approvers
      .filter((a) => !picked.has(a.userId))
      .filter(
        (a) =>
          term.length === 0 ||
          `${a.userName} ${a.groupName} ${a.userPosition}`.toLowerCase().includes(term),
      )
      .slice(0, 40)
  }, [approvers, search, chosen])

  const total = pos.reduce((sum, p) => sum + Number((p.poPriceKrw ?? '').trim() || 0), 0)

  const move = (index: number, by: number) => {
    setChosen((current) => {
      const next = [...current]
      const target = index + by
      if (target < 0 || target >= next.length) return current
      const [item] = next.splice(index, 1)
      if (item) next.splice(target, 0, item)
      return next
    })
  }

  const submit = async () => {
    if (chosen.length === 0 || title.trim().length === 0 || pending) return
    setPending(true)
    setError(null)
    try {
      const posted: ExpenseDocumentPosted = await submitExpenseDocument({
        title: title.trim(),
        poIds: pos.map((p) => p.id),
        lines: pos.map((p) => ({
          poId: p.id,
          summary: lines[p.id]?.summary ?? '',
          remark: lines[p.id]?.remark ?? p.poCode,
        })),
        approvers: chosen.map((c) => ({ userId: c.user.userId, role: c.role })),
      })
      onDone(
        `지출결의서를 올렸습니다 (문서번호 ${String(posted.documentNo)}) — ` +
          `PO ${posted.poCodes.length}건, 합계 ${posted.total}원.`,
      )
      onClose()
    } catch (err) {
      setError(err)
    } finally {
      setPending(false)
    }
  }

  return (
    <Modal
      title={`품의 올리기 — 지출결의서 (PO ${String(pos.length)}건)`}
      onClose={onClose}
      width={880}
      isDirty={
        chosen.length > 0 ||
        title.trim() !== initialTitle ||
        Object.values(lines).some((l) => l.summary.trim().length > 0)
      }
      footer={
        <>
          <button
            type="button"
            className={`${ui.btn} ${ui.btnPrimary}`}
            onClick={() => void submit()}
            disabled={!hasStored || pending || chosen.length === 0 || title.trim().length === 0}
            title={
              title.trim().length === 0
                ? '품의 제목을 입력해 주세요'
                : chosen.length === 0
                  ? '결재선을 한 명 이상 지정해 주세요'
                  : '지출결의서를 결재로 올립니다'
            }
          >
            {pending ? '올리는 중…' : '품의 올리기'}
          </button>
          <button type="button" className={ui.btn} onClick={onClose} disabled={pending}>
            취소
          </button>
        </>
      }
    >
      {!hasStored ? (
        <InfoNotice>
          품의를 올리려면 <b>내 정보</b>에 Hiworks 계정을 저장해야 합니다. 결재는 본인 이름으로
          올라가므로, 저장하지 않은 계정으로는 올릴 수 없습니다.
        </InfoNotice>
      ) : null}

      <ErrorNotice error={error} />

      {/* 메일 창의 '제목' 과 같은 자리·같은 모양이다. 결재 목록에 보이는 이름이 이것뿐이다. */}
      <div className={ui.field}>
        <label className={`${ui.label} ${ui.required}`} htmlFor="expense-doc-title">
          품의 제목
        </label>
        <input
          id="expense-doc-title"
          className={ui.input}
          value={title}
          maxLength={150}
          placeholder="결재 목록에 보일 제목"
          onChange={(e) => setTitle(e.target.value)}
          disabled={pending || !hasStored}
        />
      </div>

      <p className={ui.hint}>
        아래 표가 문서에 들어갈 행입니다. <b>적요</b>는 직접 적어 주세요. 금액·업체명·지출일자는
        PO 에 저장된 값으로 서버가 채웁니다.
      </p>

      <div className={ui.tableWrap}>
        <table className={ui.table}>
          <thead>
            <tr>
              <th>지출일자</th>
              <th>업체명</th>
              <th>적요</th>
              <th style={{ textAlign: 'right' }}>지출금액</th>
              <th>비고</th>
            </tr>
          </thead>
          <tbody>
            {pos.map((po) => (
              <tr key={po.id}>
                <td className={ui.cellMuted}>{previewDate(po.poMoneyDay, po.poEday)}</td>
                <td className={ui.cellClamp}>{po.poTranName ?? '-'}</td>
                <td>
                  <input
                    className={ui.input}
                    value={lines[po.id]?.summary ?? ''}
                    placeholder="적요를 입력하세요"
                    onChange={(e) =>
                      setLines((current) => ({
                        ...current,
                        [po.id]: { summary: e.target.value, remark: current[po.id]?.remark ?? po.poCode },
                      }))
                    }
                    disabled={pending}
                  />
                </td>
                {/* 읽기 전용이다. 고칠 수 있게 보이면 고친 값이 문서에 들어간다고 믿게 된다. */}
                <td style={{ textAlign: 'right' }}>{previewWon(po.poPriceKrw) || '-'}</td>
                <td>
                  <input
                    className={ui.input}
                    value={lines[po.id]?.remark ?? po.poCode}
                    onChange={(e) =>
                      setLines((current) => ({
                        ...current,
                        [po.id]: { summary: current[po.id]?.summary ?? '', remark: e.target.value },
                      }))
                    }
                    disabled={pending}
                  />
                </td>
              </tr>
            ))}
            <tr>
              <td colSpan={3} style={{ textAlign: 'center', fontWeight: 700 }}>
                합 계
              </td>
              <td style={{ textAlign: 'right', fontWeight: 700 }}>{total.toLocaleString('ko-KR')}</td>
              <td />
            </tr>
          </tbody>
        </table>
      </div>

      <div className={ui.field} style={{ marginTop: 12 }}>
        <span className={`${ui.label} ${ui.required}`}>결재선</span>
        <span className={ui.hint}>
          위에서부터 결재가 도는 순서입니다. 사람마다 역할을 정하고, ▲▼ 로 순서를 바꿉니다.
        </span>
      </div>

      {chosen.length === 0 ? (
        <p className={ui.placeholder}>결재선이 비어 있습니다. 아래에서 사람을 골라 주세요.</p>
      ) : (
        <div className={ui.tableWrap}>
          <table className={ui.table}>
            <tbody>
              {chosen.map((c, index) => (
                <tr key={c.user.userId}>
                  <td style={{ width: 28 }}>{index + 1}</td>
                  <td className={ui.cellClamp}>
                    {c.user.userName} <span className={ui.cellMuted}>{c.user.groupName} · {c.user.userPosition}</span>
                  </td>
                  <td style={{ width: 130 }}>
                    <select
                      className={ui.select}
                      value={c.role}
                      onChange={(e) =>
                        setChosen((current) =>
                          current.map((x, i) => (i === index ? { ...x, role: e.target.value as ApprovalRole } : x)),
                        )
                      }
                      disabled={pending}
                    >
                      {(Object.keys(APPROVAL_ROLE_LABEL) as ApprovalRole[]).map((role) => (
                        <option key={role} value={role}>
                          {APPROVAL_ROLE_LABEL[role]}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td style={{ width: 120 }}>
                    <button type="button" className={`${ui.btn} ${ui.btnSm}`} onClick={() => move(index, -1)} disabled={pending || index === 0}>
                      ▲
                    </button>{' '}
                    <button type="button" className={`${ui.btn} ${ui.btnSm}`} onClick={() => move(index, 1)} disabled={pending || index === chosen.length - 1}>
                      ▼
                    </button>{' '}
                    <button
                      type="button"
                      className={`${ui.btn} ${ui.btnSm} ${ui.btnGhost}`}
                      onClick={() => setChosen((current) => current.filter((_, i) => i !== index))}
                      disabled={pending}
                    >
                      빼기
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className={ui.field} style={{ marginTop: 10 }}>
        <input
          className={ui.input}
          value={search}
          placeholder="이름·부서·직책으로 찾기"
          onChange={(e) => setSearch(e.target.value)}
          disabled={pending || !hasStored}
        />
      </div>
      {loadingApprovers ? <p className={ui.placeholder}>결재자 목록을 불러오는 중…</p> : null}
      <div style={{ maxHeight: 180, overflowY: 'auto' }}>
        {candidates.map((user) => (
          <button
            key={user.userId}
            type="button"
            className={ui.suggestItem}
            style={{ display: 'block', width: '100%', textAlign: 'left' }}
            onClick={() =>
              /* 처음 고른 사람은 결재자. 가장 흔한 경우를 기본으로 두고, 바꾸려면 한 번만 고른다. */
              setChosen((current) => [...current, { user, role: 'approver' }])
            }
            disabled={pending}
          >
            {user.userName} <span className={ui.cellMuted}>{user.groupName} · {user.userPosition}</span>
          </button>
        ))}
        {!loadingApprovers && candidates.length === 0 && approvers.length > 0 ? (
          <p className={ui.placeholder}>찾는 사람이 없습니다.</p>
        ) : null}
      </div>
    </Modal>
  )
}
