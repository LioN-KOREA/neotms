import { useEffect, useRef, useState } from 'react'
import { whtRate } from '@/features/imc/imc'
import { useCreateTranslator, useUpdateTranslator } from '@/apis/queries/neotms.mutation'
import { CODE_DOMAIN, codeOptions, COIN_CODES } from '@/apis/neotms.codes'
import type { TranslatorInput, TranslatorRow } from '@/apis/neotms.types'
import { CodeSelect } from '@/shared/ui/CodeSelect'
import { ErrorNotice } from '@/shared/ui/Feedback'
import { Modal } from '@/shared/ui/Modal'
import { toDateInputValue, todayKst } from '@/shared/utils/format'
import ui from '@/shared/ui/ui.module.css'
import { CAT_BANDS } from '../purchaseorders/catMath'
import { TranslatorCatWeights, readWeight } from './TranslatorCatWeights'
import {
  TranslatorRates,
  rateHasContent,
  toRateDraft,
  type RateDraft,
} from './TranslatorRates'
import { useTranslatorRates } from '@/apis/queries/neotms.query'
import { TranslatorFiles } from './TranslatorFiles'
import type { PendingFile } from './translatorFileUploads'
import { DateTextInput } from '@/shared/ui/DateField'

interface Props {
  /** null 이면 신규. */
  translator: TranslatorRow | null
  onClose: () => void
  onSaved: (message: string) => void
}

/**
 * 번역가 등록·수정.
 *
 * ## 금액 입력란이 하나도 없다
 *
 * `tranUpro`(사용 프로그램)와 `tranIctax`(소득세율)는 이름이 숫자처럼 읽히지만 둘 다 문자열이다.
 * `tranUpro` 는 `sys_code` 를 참조하는 코드값 — 한때 이 주석과 화면 라벨이 '등급' 이라고 적고
 * 있었고 그건 틀렸다 — 이고, 소득세율은 세율이 맞지만(2026-12-18 레거시 폼 확인) 그래도 글자로
 * 둔다: `-10` 이 있고, 다섯 값 어디에도 없는 레거시 값이 옮겨 와 있을 수 있다. 숫자 입력란으로
 * 만들면 둘 중 하나는 반드시 틀린다.
 *
 * 계좌번호도 문자열이다 — 앞자리 0 과 하이픈이 의미를 가진다.
 *
 * ## 비슷한 이름의 칸이 셋이다
 *
 * 지급 방법(`tranGive`) · 지급 기준(`tranGiveBasis`) · 소득세율(`tranIctax`) 이 나란히 있고,
 * 셋은 서로 다른 것을 저장한다:
 *
 * | 칸 | 묻는 것 | 저장되는 값 |
 * |---|---|---|
 * | 지급 방법 | 어떻게 보내는가 | 글자 (계좌이체 · Paypal · 직접입력) |
 * | 지급 기준 | 언제 정산하는가 | `sys_code` GIVE 코드값 (db/005) |
 * | 소득세율 | 세율 | 글자 (`3.3`) — ICTAX 코드가 **아니다** |
 *
 * 자동 입력은 지급 방법 → 소득세율 한 방향뿐이다. 지급 기준은 어느 쪽도 건드리지 않는다.
 *
 * ## 주민등록번호(`tranDup`)
 *
 * 칼럼 이름은 `tran_dup` 이고 레거시에서는 '다른 표기'(같은 사람이 "김민수 / Minsu Kim / M. Kim"
 * 으로 중복 등록되는 것을 막는 메모)였다. **실제로는 주민등록번호만 적는 칸으로 쓰고 있다**
 * (팀장님 2026-12-18). 화면은 쓰는 대로 적는다.
 *
 * 칼럼 이름은 그대로 둔다 — 레거시 `TRANTB_MAIN.TRAN_DUP` 이고, 이름을 바꾸면 ETL·주석·인덱스가
 * 한꺼번에 움직여야 하는데 얻는 것은 이름뿐이다. 대신 db/048 이 DB 쪽 설명을 고쳐 두었다.
 *
 * 적는 내용이 바뀌었으므로 **다루는 방식도 달라져야 한다** — 검색 대상에서 빼는 일,
 * 목록에서 가리는 일, 저장을 암호화하는 일. 지금은 셋 다 옛 상태 그대로이고, 라벨만 바꾸면
 * 오히려 주민등록번호를 적으라고 권하는 꼴이 된다. 팀장님께 알린 상태다.
 */
export function TranslatorFormModal({ translator, onClose, onSaved }: Props) {
  const isEdit = !!translator
  const createTranslator = useCreateTranslator()
  const updateTranslator = useUpdateTranslator()
  const pending = createTranslator.isPending || updateTranslator.isPending

  /* 올렸지만 아직 저장되지 않은 파일. 저장을 누를 때 토큰만 함께 간다 — `TranslatorFiles` 주석. */
  /*
   * CAT 가중치 일곱 칸 (레거시 TRAN_CAT_0..6, db/054).
   *
   * 글로 들고 있다가 저장할 때만 숫자로 바꾼다. 숫자로 들고 있으면 '3' 을 지우고 다시 적는 동안
   * 칸이 0 으로 되돌아간다.
   *
   * 정해 둔 값이 없으면 **0** 이다 (팀장님 2026-12-18). 0 과 '정하지 않음' 이 같은 뜻이 되었으므로
   * — 둘 다 그 구간을 물량에서 빼므로 — 빈 칸으로 두고 구별할 이유가 없어졌다.
   */
  const [catWeights, setCatWeights] = useState<string[]>(() =>
    CAT_BANDS.map((_, i) => String(translator?.catWeights?.[i] ?? 0)),
  )
  const catWeightsBad = catWeights.some((v) => readWeight(v) === null)

  /*
   * 단가표 (레거시 TRANTB_LANG, `translator_rate`).
   *
   * 저장된 번역가면 따로 읽어 온다 — 목록 화면이 번역가를 수백 명 읽는데 단가표는 거의 안 쓰므로
   * 번역가 행에 실어 보내지 않는다. 신규 등록 창에서는 읽을 것이 없고, 넣은 줄은 저장 전까지
   * 이 폼이 들고 있다가 번역가와 **한 트랜잭션**으로 같이 저장된다.
   *
   * `loaded` 로 한 번만 받는다. 매번 덮어쓰면 고치는 중에 쿼리가 다시 돌 때 입력이 날아간다.
   */
  const rateQuery = useTranslatorRates(translator?.id)
  const [rates, setRates] = useState<RateDraft[]>([])
  const ratesLoaded = useRef(false)
  useEffect(() => {
    if (ratesLoaded.current || !rateQuery.data) return
    /*
     * 줄을 **먼저 만들고** 그 다음에 '읽었다' 고 적는다.
     *
     * 순서가 반대면, 줄을 만들다 터졌을 때 `ratesLoaded` 만 true 로 남는다. 그 상태로 저장하면
     * 빈 단가표를 보내게 되고, 빈 배열은 "전부 내려라" 라는 뜻이다 — 화면 오류 하나가 단가표를
     * 지우는 길이 된다.
     *
     * `items` 가 없으면 빈 목록으로 둔다. 서버가 `{ items }` 로 주기로 돼 있지만, 그 약속이
     * 깨졌을 때 등록 창 전체가 흰 화면이 되는 것보다 단가표가 비어 보이는 쪽이 낫다.
     */
    const next = (rateQuery.data.items ?? []).map(toRateDraft)
    ratesLoaded.current = true
    setRates(next)
  }, [rateQuery.data])

  const [pendingFiles, setPendingFiles] = useState<PendingFile[]>([])

  const [form, setForm] = useState({
    tranName: translator?.tranName ?? '',
    tranEmail: translator?.tranEmail ?? '',
    tranPhone: translator?.tranPhone ?? '',
    tranDup: translator?.tranDup ?? '',
    tranUpro: translator?.tranUpro ?? '',
    tranField: translator?.tranField ?? '',
    tranUnfield: translator?.tranUnfield ?? '',
    tranWorkCon: translator?.tranWorkCon ?? '',
    tranCalc: translator?.tranCalc ?? '',
    tranCatUse: translator?.tranCatUse ?? false,
    tranCoin: translator?.tranCoin ?? 'KRW',
    tranGive: translator?.tranGive ?? '',
    tranGiveBasis: translator?.tranGiveBasis ?? '',
    tranIctax: translator?.tranIctax ?? '',
    tranBank: translator?.tranBank ?? '',
    tranAcc: translator?.tranAcc ?? '',
    tranPaypal: translator?.tranPaypal ?? '',
    /*
     * 날짜 칸은 YYYY-MM-DD 값을 쓴다. 서버가 주는 날짜 문자열을 그 형태로 맞춘다.
     *
     * 신규 등록에서는 **오늘**이다. 번역가를 등록하는 날이 곧 등록일인 경우가 사실상 전부이고,
     * 비워 두면 등록일이 없는 번역가가 쌓인다 — 그 값은 뒤에 와서 채울 방법이 없다(그 사람이
     * 언제 등록되었는지를 기억하는 사람이 없으므로).
     *
     * 여기서도 `?? todayKst()` 가 아니라 행으로 분기한다. `??` 였다면 등록일이 비어 있는 기존
     * 번역가를 열었다 그대로 저장하는 것만으로 **오늘 등록된 사람**이 되고, 그러면 이 컬럼은
     * 등록일이 아니라 '마지막으로 아무나 저장을 누른 날' 이 된다. `createdAt` 과 다른 값이라는
     * 아래 주석의 요점이 바로 깨지는 자리다.
     */
    tranRegDay: translator ? toDateInputValue(translator.tranRegDay) : todayKst(),
    tranMsg: translator?.tranMsg ?? '',
    active: translator?.active ?? true,
  })
  const [dirty, setDirty] = useState(false)
  /** 지급 방법 고르기 — 계좌이체·Paypal 이 아닌 글이 이미 있으면 '직접입력' (팀장님 2026-12-17). */
  const [giveMode, setGiveMode] = useState<string>(() => giveModeOf(translator?.tranGive ?? ''))

  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => {
    setDirty(true)
    setForm((prev) => ({ ...prev, [key]: value }))
  }

  const onSubmit = async () => {
    const name = form.tranName.trim()
    if (name.length === 0 || form.tranIctax.trim().length === 0) return

    const input: TranslatorInput = {
      tranName: name,
      tranEmail: form.tranEmail.trim() || null,
      tranPhone: form.tranPhone.trim() || null,
      tranDup: form.tranDup.trim() || null,
      tranUpro: form.tranUpro.trim() || null,
      tranField: form.tranField.trim() || null,
      tranUnfield: form.tranUnfield.trim() || null,
      tranWorkCon: form.tranWorkCon.trim() || null,
      tranCalc: form.tranCalc.trim() || null,
      tranCatUse: form.tranCatUse,
      /* 빈 칸은 0 으로 읽는다. 기본이 0 이므로 안 보내는 것과 0 을 보내는 것의 결과가 같다. */
      catWeights: catWeights.map((v) => readWeight(v) ?? 0),
      /*
       * 단가표 **전체**를 보낸다. 서버가 이 목록에 맞춰 넣고·고치고·내린다.
       *
       * 아직 읽어 오지 못한 기존 번역가면 **보내지 않는다**. 빈 배열은 "전부 내려라" 라는 뜻이고,
       * 단가표가 도착하기 전에 저장을 누른 사람이 단가표를 통째로 날리게 둘 수는 없다.
       */
      ...(translator?.id && !ratesLoaded.current
        ? {}
        : {
            rates: rates.filter(rateHasContent).map((r) => ({
              ...(r.id ? { id: r.id } : {}),
              workCode: r.workCode || null,
              slang: r.slang || null,
              elang: r.elang || null,
              unit: r.unit || null,
              coinCode: r.coinCode || null,
              cost: r.cost.trim() || null,
            })),
          }),
      tranCoin: form.tranCoin.trim() || null,
      tranGive: form.tranGive.trim() || null,
      tranGiveBasis: form.tranGiveBasis.trim() || null,
      tranIctax: form.tranIctax.trim() || null,
      tranBank: form.tranBank.trim() || null,
      tranAcc: form.tranAcc.trim() || null,
      tranPaypal: form.tranPaypal.trim() || null,
      tranRegDay: form.tranRegDay || null,
      tranMsg: form.tranMsg.trim() || null,
      active: form.active,
      /*
       * 올라가 있지만 아직 붙지 않은 파일들. 서버가 저장과 같은 호출 안에서 붙인다 —
       * 토큰이 하나라도 잘못되면 **저장 자체가 거절된다**(`resolveTranslatorFiles`). 번역가만
       * 저장되고 이력서가 사라지는 경우를 없애려고 그렇게 되어 있다.
       */
      attachmentTokens: pendingFiles.map((f) => f.token),
    }

    const attached = pendingFiles.length > 0 ? ` 파일 ${String(pendingFiles.length)}건을 첨부했습니다.` : ''
    if (translator) {
      await updateTranslator.mutateAsync({ id: translator.id, input })
      onSaved(`${name} 번역가 정보를 수정했습니다.${attached}`)
    } else {
      const created = await createTranslator.mutateAsync(input)
      onSaved(`${name} 번역가를 등록했습니다. (코드: ${created.tranCode})${attached}`)
    }
    onClose()
  }

  return (
    <Modal
      title={isEdit ? '번역가 수정' : '번역가 등록'}
      onClose={onClose}
      isDirty={dirty && !pending}
      width={680}
      footer={
        <>
          <button type="button" className={ui.btn} onClick={onClose} disabled={pending}>
            취소
          </button>
          <button
            type="button"
            className={`${ui.btn} ${ui.btnPrimary}`}
            onClick={() => void onSubmit()}
            disabled={
              pending ||
              form.tranName.trim().length === 0 ||
              form.tranIctax.trim().length === 0 ||
              /* 0~100 밖의 가중치는 DB 의 CHECK 에 걸린다(db/054) — 저장을 눌러 보고 알 일이 아니다. */
              catWeightsBad
            }
            title={form.tranIctax.trim().length === 0 ? '소득세율을 입력해야 저장할 수 있습니다' : undefined}
          >
            {pending ? '저장 중…' : '저장'}
          </button>
        </>
      }
    >
      <ErrorNotice error={createTranslator.error ?? updateTranslator.error} />

      {isEdit ? (
        <p className={ui.hint}>
          번역가 코드 <strong>{translator.tranCode}</strong> — 코드는 변경할 수 없습니다.
        </p>
      ) : null}

      <div className={ui.formGrid}>
        <div className={ui.fieldWide}>
          <label className={`${ui.label} ${ui.required}`} htmlFor="tran-name">
            번역가명
          </label>
          <input
            id="tran-name"
            className={ui.input}
            value={form.tranName}
            onChange={(e) => set('tranName', e.target.value)}
            required
          />
        </div>

        <div className={ui.field}>
          <label className={ui.label} htmlFor="tran-email">
            이메일
          </label>
          <input
            id="tran-email"
            className={ui.input}
            type="email"
            value={form.tranEmail}
            onChange={(e) => set('tranEmail', e.target.value)}
          />
        </div>

        <div className={ui.field}>
          <label className={ui.label} htmlFor="tran-phone">
            전화
          </label>
          <input
            id="tran-phone"
            className={ui.input}
            value={form.tranPhone}
            onChange={(e) => set('tranPhone', e.target.value)}
          />
        </div>

        {/*
          * 한 칸짜리다. '다른 표기' 였을 때는 "김민수 / Minsu Kim / M. Kim" 처럼 길어질 수 있어
          * `fieldWide` 로 한 줄을 다 썼지만, 주민등록번호는 14 자라 이메일·전화와 같은 폭이면
          * 충분하다(팀장님 2026-12-18). 같은 줄에 셋이 들어간다.
          */}
        <div className={ui.field}>
          <label className={ui.label} htmlFor="tran-dup">
            주민등록번호
          </label>
          <input
            id="tran-dup"
            className={ui.input}
            value={form.tranDup}
            onChange={(e) => set('tranDup', e.target.value)}
            placeholder="000000-0000000"
            autoComplete="off"
          />
          <span className={ui.hint}>원천징수에 필요한 경우에만 적어 주세요.</span>
        </div>

        {/*
         * 아래 네 칸은 모두 `sys_code` 참조 코드값이고, 전부 자유 입력이었다.
         *
         * "등록된 코드값만 저장됩니다" 라는 안내가 붙어 있었는데, 그것은 사실이면서 쓸모가
         * 없었다 — 어떤 코드가 등록되어 있는지 화면이 알려 주지 않았고, 코드 테이블이 비어
         * 있던 동안에는 등록된 코드가 아예 없어서 **무엇을 입력해도 저장되지 않았다.**
         * 이제 목록에서 고른다.
         */}
        <div className={ui.field}>
          <label className={ui.label} htmlFor="tran-upro">
            사용 프로그램
          </label>
          {/*
           * 라벨이 '등급' 이었다. 틀린 라벨이었다 — `TRAN_UPRO` 의 UPRO 는 이 번역가가 쓰는
           * 번역 프로그램(Trados 등)이고, 002_tables.sql 의 COMMENT 가 '등급' 이라고 적어 둔
           * 것을 화면이 따라 적은 것이다. 단가와 아무 관계가 없고, 배포할 때 쓰는 값이다:
           * Trados 패키지를 Trados 를 쓰지 않는 번역가에게 보내면 그대로 되돌아온다.
           */}
          <CodeSelect
            id="tran-upro"
            domain={CODE_DOMAIN.UPRO}
            value={form.tranUpro}
            onChange={(v) => set('tranUpro', v)}
            hint="이 번역가가 쓰는 번역 프로그램입니다. 단가와는 무관합니다."
          />
        </div>

        <div className={ui.field}>
          <label className={ui.label} htmlFor="tran-workcon">
            근무형태
          </label>
          {/*
           * 레거시 `TRAN_WORK_CON` 은 '근무형태' — 프리랜서/인하우스/번역업체 — 다
           * (2026-12-18 레거시 폼 확인, db/053).
           *
           * 여기는 작업 종류 도메인(WORK: 번역/감수/DTP)을 물어 왔다. 둘은 다른 질문이고,
           * 틀린 쪽이 더 나쁘게 작동했다: 옮겨 온 '프리랜서' 는 WORK 목록에 없으므로 드롭다운이
           * 빈 칸으로 그려지고, 다른 칸만 고치고 저장해도 그 값이 지워진다.
           */}
          <CodeSelect
            id="tran-workcon"
            domain={CODE_DOMAIN.WORKC}
            value={form.tranWorkCon}
            onChange={(v) => set('tranWorkCon', v)}
            hint="프리랜서 / 인하우스 / 번역업체."
          />
        </div>

        <div className={ui.field}>
          <label className={ui.label} htmlFor="tran-field">
            가능 분야
          </label>
          <CodeSelect
            id="tran-field"
            domain={CODE_DOMAIN.FIELD}
            value={form.tranField}
            onChange={(v) => set('tranField', v)}
          />
        </div>

        <div className={ui.field}>
          <label className={ui.label} htmlFor="tran-unfield">
            불가 분야
          </label>
          <CodeSelect
            id="tran-unfield"
            domain={CODE_DOMAIN.FIELD}
            value={form.tranUnfield}
            onChange={(v) => set('tranUnfield', v)}
            hint="맡기지 않아야 하는 분야입니다."
          />
        </div>

        <div className={ui.field}>
          <label className={ui.label} htmlFor="tran-coin">
            정산 통화
          </label>
          <select
            id="tran-coin"
            className={ui.select}
            value={form.tranCoin}
            onChange={(e) => set('tranCoin', e.target.value)}
          >
            <option value="">선택 없음</option>
            {codeOptions(COIN_CODES, form.tranCoin).map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </div>

        <div className={ui.field}>
          <label className={ui.label} htmlFor="tran-calc">
            계산방법
          </label>
          {/*
           * 레거시 `TRAN_CALC` 는 절삭계산·반올림계산 **둘 중 하나**인 라디오다(db/053).
           * 자유 입력('출발어 기준 / 도착어 기준 등')은 다른 질문이었다.
           *
           * 그래도 `<select>` 가 아니라 목록 + 직접입력으로 두는 이유: 옮겨 온 값이 두 가지가
           * 아닐 수 있고, 모르는 값을 만나면 드롭다운은 그 값을 **지운다**. 아는 값은 고르고,
           * 모르는 값은 남긴다.
           */}
          <select
            id="tran-calc"
            className={ui.select}
            value={
              !form.tranCalc || CALC_CHOICES.some((c) => c.value === form.tranCalc)
                ? form.tranCalc
                : CALC_CUSTOM
            }
            onChange={(e) => {
              const v = e.target.value
              set('tranCalc', v === CALC_CUSTOM ? '' : v)
            }}
          >
            <option value="">선택 없음</option>
            {CALC_CHOICES.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
            <option value={CALC_CUSTOM}>{CALC_CUSTOM}</option>
          </select>
          {form.tranCalc && !CALC_CHOICES.some((c) => c.value === form.tranCalc) ? (
            <input
              className={ui.input}
              style={{ marginTop: 4 }}
              aria-label="계산방법 직접입력"
              value={form.tranCalc}
              onChange={(e) => set('tranCalc', e.target.value)}
            />
          ) : null}
        </div>

        <div className={ui.field}>
          <label className={ui.label} htmlFor="tran-give">
            지급 방법
          </label>
          {/* 계좌이체·Paypal·직접입력 (팀장님 2026-12-17) — 계좌이체를 고르면 소득세율 3.3, Paypal 이면 0 이 자동으로 들어간다. 아래 지급 기준과 다른 칸이다. */}
          <select
            id="tran-give"
            className={ui.select}
            value={giveMode}
            onChange={(e) => {
              const mode = e.target.value
              setGiveMode(mode)
              if (mode === '') set('tranGive', '')
              else if (mode === GIVE_CUSTOM) set('tranGive', GIVE_CHOICES.some((c) => c === form.tranGive) ? '' : form.tranGive)
              else set('tranGive', mode)
              if (mode === '계좌이체') set('tranIctax', BANK_TRANSFER_ICTAX)
              else if (mode === 'Paypal') set('tranIctax', PAYPAL_ICTAX)
            }}
          >
            <option value="">선택</option>
            {GIVE_CHOICES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
            <option value={GIVE_CUSTOM}>{GIVE_CUSTOM}</option>
          </select>
          {giveMode === GIVE_CUSTOM ? (
            <input
              id="tran-give-custom"
              className={ui.input}
              style={{ marginTop: 4 }}
              aria-label="지급 방법 직접입력"
              value={form.tranGive}
              onChange={(e) => set('tranGive', e.target.value)}
              placeholder="지급 방법을 직접 적어 주세요"
            />
          ) : null}
        </div>

        {/*
         * 지급기준 — **언제** 정산하는가 (팀장님 2026-12-21). 위의 지급 방법(**어떻게** 보내는가)
         * 과 다른 질문이고, 두 칸을 함께 쓴다.
         *
         * 라벨이 거의 같아서 헷갈리기 쉬우므로 아래에 설명을 붙인다. 붙이지 않으면 담당자는 둘 중
         * 하나가 예전 칸의 잔재라고 읽고 한쪽만 채운다.
         *
         * `placeholder` 를 주는 쪽이다 — 비워 둘 수 있어야 한다. 옮겨 온 번역가는 **전부** 이 칸이
         * 비어 있고(레거시에 없던 칸이다, db/005), 비울 수 없게 만들면 전화번호만 고치려고 연
         * 창이 저장되는 순간 아무 기준이나 붙는다.
         *
         * 소득세율 자동 입력은 지급 **방법**에만 달려 있다 — 여기를 고르는 것은 세율을 건드리지
         * 않는다. 기준(2주/1달)과 세율은 서로 정해 주는 값이 아니다.
         */}
        <div className={ui.field}>
          <label className={ui.label} htmlFor="tran-give-basis">
            지급 기준
          </label>
          <CodeSelect
            id="tran-give-basis"
            domain={CODE_DOMAIN.GIVE}
            value={form.tranGiveBasis}
            onChange={(v) => set('tranGiveBasis', v)}
            placeholder="선택 없음"
            hint="정산 주기입니다. 송금 수단은 위의 지급 방법에서 고릅니다."
          />
        </div>

        {/*
         * 소득세율은 텍스트다 — **세율이 맞다**(2026-12-18 레거시 폼 확인).
         *
         * 여기 적혀 있던 "세율인지 소득 구분 코드인지 알 수 없다" 는 이제 답이 나왔다. 레거시
         * '사업소득세' 는 0 / 3.3 / 8.8 / 10 / -10 다섯 중 하나를 고르는 드롭다운이고, 표본
         * 열넷 중 열셋이 3.3 이었다. 그래서 그 다섯을 목록으로 준다.
         *
         * 그래도 칼럼과 입력은 텍스트로 둔다. 숫자 칸이면 `-10` 과 `3.3` 이 각각 다른 이유로
         * 깨지고, 다섯에 없는 값이 옮겨 와 있을 때 드롭다운만 있으면 그 값이 지워진다.
         *
         * ## 라벨만 '소득세율' 로 바꿨다 (팀장님 2026-12-21)
         *
         * `sys_code` 에 같은 이름의 ICTAX 도메인(ICTAX_000001..5, 이름이 곧 세율이다)이 있지만
         * **이 칸은 그 코드를 저장하지 않는다.** 코드로 옮기는 것은 보류했다 — 지금 로직(계좌이체
         * 3.3 / Paypal 0 자동 입력)이 세율 글자를 그대로 쓰고 있고, 코드로 바꾸면 그 자동 입력과
         * 옮겨 온 값이 함께 움직여야 한다. ICTAX 코드를 은퇴시킬지는 따로 정하기로 했다.
         *
         * 그러니 `CodeSelect` 로 바꾸지 말 것. 라벨이 같다고 해서 같은 칸이 아니다.
         */}
        <div className={ui.field}>
          <label className={`${ui.label} ${ui.required}`} htmlFor="tran-ictax">
            소득세율
          </label>
          <input
            id="tran-ictax"
            className={ui.input}
            list="tran-ictax-rates"
            value={form.tranIctax}
            onChange={(e) => set('tranIctax', e.target.value)}
            placeholder="2.2"
            required
          />
          <datalist id="tran-ictax-rates">
            {ICTAX_RATES.map((r) => (
              <option key={r} value={r} />
            ))}
          </datalist>
          <span className={ui.hint}>레거시 값: {ICTAX_RATES.join(' · ')}</span>
        </div>

        <div className={ui.field}>
          <label className={ui.label} htmlFor="tran-bank">
            은행
          </label>
          <input
            id="tran-bank"
            className={ui.input}
            value={form.tranBank}
            onChange={(e) => set('tranBank', e.target.value)}
          />
        </div>

        {/* 계좌번호는 숫자가 아니다 — 앞자리 0 과 하이픈이 의미를 가진다. */}
        <div className={ui.field}>
          <label className={ui.label} htmlFor="tran-acc">
            계좌번호
          </label>
          <input
            id="tran-acc"
            className={ui.input}
            value={form.tranAcc}
            onChange={(e) => set('tranAcc', e.target.value)}
          />
        </div>

        <div className={ui.field}>
          <label className={ui.label} htmlFor="tran-paypal">
            PayPal
          </label>
          <input
            id="tran-paypal"
            className={ui.input}
            value={form.tranPaypal}
            onChange={(e) => set('tranPaypal', e.target.value)}
          />
        </div>

        {/* 등록일은 업무상의 사실이고, 행이 만들어진 시각(`createdAt`)과 다른 값이다. */}
        <div className={ui.field}>
          <label className={ui.label} htmlFor="tran-regday">
            등록일
          </label>
          <DateTextInput id="tran-regday" value={form.tranRegDay} onChange={(v) => set('tranRegDay', v)} />
        </div>

        {/*
          * 메신저 아이디 한 줄이다(db/053). '배정 시 참고사항' 이라는 메모 칸이던 동안에는
          * 세 줄짜리 textarea 가 맞았지만, 아이디는 이메일·전화와 같은 한 줄이다.
          */}
        <div className={ui.field}>
          <label className={ui.label} htmlFor="tran-msg">
            메신저
          </label>
          <input
            id="tran-msg"
            className={ui.input}
            value={form.tranMsg}
            onChange={(e) => set('tranMsg', e.target.value)}
            placeholder="카카오톡 / Skype / WeChat 아이디 등"
          />
          <span className={ui.hint}>연락이 닿는 메신저 아이디입니다.</span>
        </div>

        <div className={ui.fieldWide}>
          <label className={ui.check}>
            <input
              type="checkbox"
              checked={form.tranCatUse}
              onChange={(e) => set('tranCatUse', e.target.checked)}
            />
            <span className={ui.checkText}>
              <span className={ui.checkLabel}>CAT 툴 사용</span>
              <span className={ui.checkDesc}>
                CAT 분석 기반으로 PO 물량을 산정할 수 있는 번역가입니다.
              </span>
            </span>
          </label>
        </div>

        <TranslatorCatWeights values={catWeights} onChange={setCatWeights} disabled={pending} />

        <TranslatorRates
          rows={rates}
          onChange={setRates}
          defaultCoin={form.tranCoin}
          disabled={pending}
          loading={rateQuery.isLoading}
        />

        <TranslatorFiles
          translatorId={translator?.id}
          pending={pendingFiles}
          onPendingChange={(next) => {
            setDirty(true)
            setPendingFiles(next)
          }}
          disabled={pending}
        />

        <div className={ui.fieldWide}>
          <label className={ui.check}>
            <input
              type="checkbox"
              checked={form.active}
              onChange={(e) => set('active', e.target.checked)}
            />
            <span className={ui.checkText}>
              <span className={ui.checkLabel}>거래 중</span>
              <span className={ui.checkDesc}>
                해제하면 새 PO 의 번역가 선택 목록에서 빠집니다. 기존 PO 와 정산 기록은 그대로
                남습니다.
              </span>
            </span>
          </label>
        </div>
      </div>
    </Modal>
  )
}

/**
 * 계산방법 (레거시 TRAN_CALC, db/053·054).
 *
 * **저장되는 값은 'A' / 'B' 다.** 레거시 라디오의 value 가 그렇고(A=절삭계산, B=반올림계산),
 * 운영 데이터도 그 글자를 담고 있다(팀장님 2026-12-18 조회). 화면에는 한글을 보여 주되 저장은
 * 레거시 글자로 한다 — 한글을 저장하면 같은 칼럼에 'A' 와 '절삭계산' 이 섞인다.
 *
 * '직접입력' 을 함께 두는 이유: 드롭다운만 두면 둘에 없는 값을 가진 행을 열었을 때 그 값이
 * 조용히 지워진다.
 */
const CALC_CHOICES = [
  { value: 'A', label: '절삭계산' },
  { value: 'B', label: '반올림계산' },
] as const
const CALC_CUSTOM = '직접입력'

/**
 * 사업소득세 세율 (레거시 TRAN_ICTAX, db/053). 고르게는 하되 막지는 않는다 — `<datalist>` 라
 * 다섯 중에 없는 값도 그대로 적을 수 있다. `-10` 은 레거시에 실제로 있는 값이다.
 */
const ICTAX_RATES = ['0', '2.2', '3.3', '8.8', '10', '-10'] as const

/** 지급 방법 드롭다운 항목 (팀장님 2026-12-17) — 값은 그대로 translator.tran_give 에 글자로 저장한다. */
const GIVE_CHOICES = ['계좌이체', 'Paypal'] as const
const GIVE_CUSTOM = '직접입력'
/** 계좌이체를 고르면 자동으로 들어가는 소득세율 — 2027-01-01 지급분부터 2.2%. */
const BANK_TRANSFER_ICTAX = whtRate(null)
/** Paypal 을 고르면 자동으로 들어가는 소득세율 (0 — 해외 지급, 팀장님 2026-12-17). */
const PAYPAL_ICTAX = '0'

/** 저장된 글 → 드롭다운 상태: 빈 값 '', 계좌이체/Paypal(대소문자 무시), 그 밖은 '직접입력'. */
function giveModeOf(value: string): string {
  const v = value.trim()
  if (!v) return ''
  const hit = GIVE_CHOICES.find((c) => c.toLowerCase() === v.toLowerCase())
  return hit ?? GIVE_CUSTOM
}
