import { useState } from 'react'
import { useCreateCustomer, useUpdateCustomer } from '@/apis/queries/neotms.mutation'
import { CODE_DOMAIN, codeOptions, COIN_CODES } from '@/apis/neotms.codes'
import type { CustomerInput, CustomerRow } from '@/apis/neotms.types'
import { AddressSearchButton } from '@/shared/ui/AddressSearch'
import { CodeSelect } from '@/shared/ui/CodeSelect'
import { ErrorNotice } from '@/shared/ui/Feedback'
import { Modal } from '@/shared/ui/Modal'
import { toDecimalInput } from '@/shared/utils/money'
import { formatPhoneKr } from '@/shared/utils/inputText'
import ui from '@/shared/ui/ui.module.css'
import css from './customer.module.css'
import { NumberInput } from '@/shared/ui/NumberInput'
import { ContactListTable } from './ContactListTable'
import { ContactSheet } from './ContactSheet'
import { contactRowsOf, readContactRows, type ContactSheetRow } from './contactSheetModel'

interface Props {
  /** null 이면 신규. */
  customer: CustomerRow | null
  onClose: () => void
  onSaved: (message: string) => void
  /** 새 고객사의 업체명 미리 채우기 (데일리리스트에서 목록에 없는 업체를 적었을 때, 팀장님 2026-12-17). */
  defaultName?: string
  /** 새 고객사를 등록한 직후 — 만든 고객사. */
  onCreated?: (created: CustomerRow) => void
}

/**
 * 신규 고객사의 국가 기본값.
 *
 * 코드값이 아니라 표기 그대로다 — `cus_nation` 은 `sys_code` 를 참조하지 않는 자유 입력 컬럼이고,
 * 운영 데이터에 이미 '대한민국' 으로 적혀 있다. 여기서 'KR' 같은 다른 표기를 넣으면 같은 나라가
 * 두 가지로 저장되기 시작하고, 국가로 묶어 세는 조회가 생기는 날 둘 중 어느 쪽이 맞는지 알 수 없다.
 */
const DEFAULT_NATION = '대한민국'

/**
 * 고객사 등록·수정.
 *
 * 코드(`cusCode`)는 입력란이 없다. 서버가 시퀀스로 발급하고(`CUS_000001`), 발급 시점은 INSERT
 * 안이다 — 화면에서 미리 보여 줄 수 있는 값이 아니고, 보여 주면 두 사람이 동시에 등록할 때
 * 같은 코드를 본 뒤 하나가 실패한다.
 */
export function CustomerFormModal({ customer, onClose, onSaved, defaultName, onCreated }: Props) {
  const isEdit = !!customer
  const createCustomer = useCreateCustomer()
  const updateCustomer = useUpdateCustomer()
  const pending = createCustomer.isPending || updateCustomer.isPending

  const [form, setForm] = useState({
    cusName: customer?.cusName ?? defaultName ?? '',
    cusEmail: customer?.cusEmail ?? '',
    cusPhone: customer?.cusPhone ?? '',
    /*
     * 국가는 신규 등록에서 **대한민국**으로 시작한다. 고객사의 압도적 다수가 국내이고, 빈 칸에서
     * 시작하면 그 다수가 매번 같은 네 글자를 타이핑한다. 해외 고객사는 지우고 적는다.
     *
     * `?? DEFAULT_NATION` 이 아니라 행으로 분기하는 것이 요점이다. `??` 로 쓰면 국가가 비어 있는
     * 기존 고객사를 열었다 **그대로 저장하는 것만으로** 없던 '대한민국' 이 생긴다 — 그 고객사가
     * 실제로 국내인지는 아무도 확인하지 않았고, 레거시에서 넘어온 행에는 그런 빈 국가가 많다.
     * 같은 함정과 같은 처방이 `ProjectFormModal` 의 시작일에도 적혀 있다.
     */
    cusNation: customer ? (customer.cusNation ?? '') : DEFAULT_NATION,
    cusCoin: customer?.cusCoin ?? 'KRW',
    cusMincost: customer?.cusMincost ?? '',
    cusField: customer?.cusField ?? '',
    cusZip: customer?.cusZip ?? '',
    cusAddr: customer?.cusAddr ?? '',
    active: customer?.active ?? true,
  })
  const [dirty, setDirty] = useState(false)

  /*
   * 담당자 (팀장님 2026-12-10) — 두 파트: 위 '담당자 입력'(새 담당자, 빈 줄 시트) · 아래 '담당자 목록'(저장된 담당자, 그 자리에서 고치기·× 삭제).
   * 둘 다 등록창 엑셀 시트 모양. [저장] 때 목록 + 입력을 합쳐 고객사와 함께 저장한다.
   */
  const [newRows, setNewRows] = useState<ContactSheetRow[]>(() => contactRowsOf([], 2))
  const [listRows, setListRows] = useState<ContactSheetRow[]>(() => contactRowsOf(customer?.contacts ?? [], 0, false))
  const [contactsDirty, setContactsDirty] = useState(false)
  const [newBad, setNewBad] = useState<ReadonlyMap<number, string>>(new Map())
  const [listBad, setListBad] = useState<ReadonlyMap<number, string>>(new Map())
  const [contactError, setContactError] = useState<string | null>(null)
  const touchContacts = () => {
    setContactsDirty(true)
    setDirty(true)
    setNewBad(new Map())
    setListBad(new Map())
    setContactError(null)
  }

  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => {
    setDirty(true)
    setForm((prev) => ({ ...prev, [key]: value }))
  }

  const onSubmit = async () => {
    const name = form.cusName.trim()
    if (name.length === 0) return

    // 담당자 시트 — 이름·이메일이 빠진 줄이 있으면 저장을 멈추고 그 줄을 빨갛게 (빈 줄은 없는 줄).
    const listRead = readContactRows(listRows)
    const newRead = readContactRows(newRows)
    if (listRead.bad.size > 0 || newRead.bad.size > 0) {
      setListBad(listRead.bad)
      setNewBad(newRead.bad)
      const [part, [line, why]] = newRead.bad.size > 0 ? ['담당자 입력', [...newRead.bad][0]!] : ['담당자 목록', [...listRead.bad][0]!]
      setContactError(`${part} ${String(line + 1)}행: ${why}. 이름·이메일을 채우거나 줄을 비운 뒤 저장해 주세요.`)
      return
    }
    const list = [...listRead.contacts, ...newRead.contacts]
    const listDirty = contactsDirty

    /*
     * 빈 문자열은 null 로 보낸다.
     *
     * `''` 를 그대로 보내면 "값이 빈 문자열인 고객사" 가 저장된다. 그러면 이메일이 없는
     * 고객사와 이메일이 빈 문자열인 고객사가 DB 안에서 다른 행이 되고, `IS NULL` 로 거르는
     * 조회에 걸리지 않는다. 레거시가 정확히 그 상태였다.
     */
    const input: CustomerInput = {
      cusName: name,
      cusEmail: form.cusEmail.trim() || null,
      cusPhone: form.cusPhone.trim() || null,
      cusNation: form.cusNation.trim() || null,
      cusCoin: form.cusCoin.trim() || null,
      cusMincost: toDecimalInput(form.cusMincost),
      // 분야는 코드값. 드롭다운이 고른 값을 그대로 보낸다.
      cusField: form.cusField.trim() || null,
      cusZip: form.cusZip.trim() || null,
      cusAddr: form.cusAddr.trim() || null,
      active: form.active,
      // 담당자를 건드렸을 때만 보낸다 — 보내면 서버는 "이제 이 목록이다" 로 읽는다.
      ...(listDirty ? { contacts: list } : {}),
    }

    if (customer) {
      await updateCustomer.mutateAsync({ id: customer.id, input })
      onSaved(`${name} 고객사를 수정했습니다.`)
    } else {
      const created = await createCustomer.mutateAsync(input)
      onSaved(`${name} 고객사를 등록했습니다. (코드: ${created.cusCode})`)
      onCreated?.(created)
    }
    onClose()
  }

  return (
    <Modal
      title={isEdit ? '고객사 수정' : '고객사 등록'}
      onClose={onClose}
      isDirty={dirty && !pending}
      width={900}
      footer={
        <>
          <button type="button" className={ui.btn} onClick={onClose} disabled={pending}>
            취소
          </button>
          <button
            type="button"
            className={`${ui.btn} ${ui.btnPrimary}`}
            onClick={() => void onSubmit()}
            disabled={pending || form.cusName.trim().length === 0}
          >
            {pending ? '저장 중…' : '저장'}
          </button>
        </>
      }
    >
      <ErrorNotice error={createCustomer.error ?? updateCustomer.error} />

      {isEdit ? (
        <p className={ui.hint}>
          고객사 코드 <strong>{customer.cusCode}</strong> — 코드는 변경할 수 없습니다.
        </p>
      ) : null}

      <div className={ui.formGrid}>
        <div className={ui.fieldWide}>
          <label className={`${ui.label} ${ui.required}`} htmlFor="cus-name">
            고객사명
          </label>
          <input
            id="cus-name"
            className={ui.input}
            value={form.cusName}
            onChange={(e) => set('cusName', e.target.value)}
            required
          />
        </div>

        <div className={ui.field}>
          <label className={ui.label} htmlFor="cus-email">
            이메일
          </label>
          <input
            id="cus-email"
            className={ui.input}
            type="email"
            value={form.cusEmail}
            onChange={(e) => set('cusEmail', e.target.value)}
          />
        </div>

        <div className={ui.field}>
          <label className={ui.label} htmlFor="cus-phone">
            전화
          </label>
          <input
            id="cus-phone"
            className={ui.input}
            value={form.cusPhone}
            onChange={(e) => set('cusPhone', formatPhoneKr(e.target.value))}
          />
        </div>

        <div className={ui.field}>
          <label className={ui.label} htmlFor="cus-nation">
            국가
          </label>
          <input
            id="cus-nation"
            className={ui.input}
            value={form.cusNation}
            onChange={(e) => set('cusNation', e.target.value)}
          />
        </div>

        <div className={ui.field}>
          <label className={ui.label} htmlFor="cus-coin">
            기본 통화
          </label>
          <select
            id="cus-coin"
            className={ui.select}
            value={form.cusCoin}
            onChange={(e) => set('cusCoin', e.target.value)}
          >
            <option value="">선택 없음</option>
            {/* 운영 데이터에 없는 통화 코드가 들어 있어도 지워지지 않게 한다 — neotms.codes.ts */}
            {codeOptions(COIN_CODES, form.cusCoin).map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </div>

        {/*
         * 여기에 "등급(UPRO)" 입력란이 있었고, 두 가지가 틀렸었다.
         *
         * 1. 등급이 아니었다. `CUS_UPRO` 의 UPRO 는 **사용 프로그램** — 이 고객사가 주로 쓰는
         *    번역 프로그램(Trados 등)이다. 002_tables.sql 의 COMMENT 가 "등급/단가 밴드" 라고
         *    적어 둔 것이 틀렸고, 지금 고쳤다.
         * 2. 물어볼 필요가 없는 질문이었다. 이 회사 고객사 전부가 번역을 맡기지는 않는다.
         *
         * 그래서 입력란을 지웠다. 컬럼은 ETL 의 착지점으로 남아 있고 읽기도 되지만 쓰지 않는다
         * (NeotmsCustomer.dbops.ts 의 CUSTOMER_FIELDS). "어떤 CAT 툴을 쓰는가" 는 번역가에게
         * 물어야 의미가 있는 질문이고, 그쪽은 `tranUpro` 로 남아 있다.
         */}

        {/* 우편번호 → 최소 수주 금액 → 분야 → 활성여부 순 (팀장님 2026-12-10). */}
        <div className={ui.field}>
          <label className={ui.label} htmlFor="cus-zip">
            우편번호
          </label>
          <div className={ui.zipRow}>
            <input
              id="cus-zip"
              className={ui.input}
              value={form.cusZip}
              onChange={(e) => set('cusZip', e.target.value)}
            />
            {/* 주소 검색 (팀장님 2026-12-02) — 고르면 우편번호·주소가 채워지고, 주소 칸 끝으로 가서 층·호수를 이어 적는다. */}
            <AddressSearchButton
              onPick={(zip, addr) => {
                set('cusZip', zip)
                set('cusAddr', `${addr} `)
                window.setTimeout(() => {
                  const el = document.getElementById('cus-addr') as HTMLInputElement | null
                  if (!el) return
                  el.focus()
                  el.setSelectionRange(el.value.length, el.value.length)
                }, 0)
              }}
            />
          </div>
        </div>

        <div className={ui.field}>
          <label className={ui.label} htmlFor="cus-mincost">
            최소 수주 금액
          </label>
          <NumberInput
            id="cus-mincost"
            value={form.cusMincost}
            onValueChange={(v) => set('cusMincost', v)}
          />
        </div>

        <div className={ui.field}>
          <label className={ui.label} htmlFor="cus-field">
            분야
          </label>
          {/*
           * 자유 입력란이었다. 그게 고객사를 등록할 수 없던 원인이다 — `customer.cus_field` 는
           * `sys_code (code)` 를 참조하는 외래키이므로, 목록에 없는 값을 입력하면 저장이 23503
           * 으로 거절되고 오류 메시지는 제약 이름만 말한다. 코드를 외워야 하는 입력란은
           * 외우지 못하면 쓸 수 없는 입력란이다.
           */}
          <CodeSelect
            id="cus-field"
            domain={CODE_DOMAIN.FIELD}
            value={form.cusField}
            onChange={(v) => set('cusField', v)}
          />
        </div>

        {/*
         * 활성여부 — 분야 오른쪽 (팀장님 2026-12-02 우편번호 오른쪽 → 2026-12-10 우편번호가 최소 수주 금액 앞으로 옮김, 예전 '거래 중' 체크박스). 이름표는 우편번호 이름표와,
         * [활성화|비활성화] 토글은 우편번호 입력란과 같은 줄·같은 높이. 설명은 마우스를 올리면.
         */}
        <div className={ui.field}>
          <span className={ui.label} id="cus-active-label">
            활성여부
          </span>
          <span
            className={`${ui.jobTabs} ${ui.activeToggle}`}
            role="group"
            aria-labelledby="cus-active-label"
            title="비활성화하면 신규 프로젝트의 고객사 선택 목록에서 빠집니다. 기존 프로젝트와 매출 기록은 그대로 남습니다."
          >
            {([true, false] as const).map((on) => (
              <button
                key={String(on)}
                type="button"
                className={`${ui.jobTab} ${form.active === on ? ui.jobTabOn : ''}`}
                style={form.active === on ? { background: on ? '#188038' : '#80868b', color: '#fff' } : undefined}
                aria-pressed={form.active === on}
                onClick={() => set('active', on)}
              >
                {on ? '활성화' : '비활성화'}
              </button>
            ))}
          </span>
        </div>

        <div className={ui.fieldWide}>
          <label className={ui.label} htmlFor="cus-addr">
            주소
          </label>
          <input
            id="cus-addr"
            className={ui.input}
            placeholder="[🔍 주소 검색] 으로 찾거나 직접 입력 — 층·호수는 끝에 이어서"
            value={form.cusAddr}
            onChange={(e) => set('cusAddr', e.target.value)}
          />
        </div>

      </div>

      {/* 담당자 입력 (팀장님 2026-12-10) — 새 담당자를 적는 시트. 여러 줄 붙여넣기·복사 점선, 모자라면 줄이 늘어난다. */}
      <div className={`${ui.tgPanel} ${css.contacts}`}>
        <div className={ui.tgTitle}>
          담당자 입력 <span className={ui.hint}>새 담당자 · 이름·이메일은 필수 · 창 아래 [저장] 을 눌러야 저장됩니다</span>
        </div>
        <ContactSheet
          rows={newRows}
          onChange={(next) => {
            setNewRows(next)
            touchContacts()
          }}
          bad={newBad}
          disabled={pending}
          height={200}
        />
      </div>

      {/* 담당자 목록 — 입력 파트와 떼어 아래에 (팀장님 2026-12-10). 시트가 아닌 일반 표, 줄마다 [수정]·[삭제]. */}
      <div className={`${ui.tgPanel} ${css.contacts}`} style={{ marginTop: 14 }}>
        <div className={ui.tgTitle}>
          담당자 목록 <span className={ui.hint}>{readContactRows(listRows).contacts.length}명 · 줄 오른쪽 [수정]·[삭제] · 창 아래 [저장] 을 눌러야 저장됩니다</span>
        </div>
        <ContactListTable
          rows={listRows}
          onChange={(next) => {
            setListRows(next)
            touchContacts()
          }}
          bad={listBad}
          disabled={pending}
        />
      </div>
      {contactError ? <div className={`${css.empty} ${css.error}`}>{contactError}</div> : null}
    </Modal>
  )
}
