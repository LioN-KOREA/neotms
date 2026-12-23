/**
 * 카카오 시트 '업무 생성' 창 (팀장님 2026-12-23) — 빈 줄 우클릭에서 연다. 규칙은 kakaoCreate.ts.
 */
import { useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { useMyPmPrefs, useSaveKakaoPref, type KakaoLangSet } from '@/apis/pmsheet.api'
import { RenameMenu } from '@/features/projects/CcFavorites'
import { DateField } from '@/shared/ui/DateField'
import { Modal } from '@/shared/ui/Modal'
import { formatThousands } from '@/features/imcsheet/imcGridModel'
import ui from '@/shared/ui/ui.module.css'
import { todayKst } from '@/shared/utils/format'
import { AGIT_CHOICES, bulletAfterBreak, bulletEnter, bulletLevel, bulletPaste, defaultPath, formProblem, langCode, REMARK_MAX, SOURCE_LANGS, targetChoices, TIME_CHOICES, type KakaoForm, type TextState } from './kakaoCreate'
import { AGIT_COLORS, KAKAO_LANGS } from './kakaoModel'

/** 처음부터 등록돼 있는 도착어 묶음 (지우면 다시 생기지 않는다). */
const DEFAULT_SETS: KakaoLangSet[] = [
  { id: 'all', auto: '전체 16개 언어', cols: KAKAO_LANGS.map((l) => l.col) },
  { id: 'enja', auto: '영어·일본어', cols: ['H', 'I'] },
]

const headOf = (col: string) => KAKAO_LANGS.find((l) => l.col === col)?.head ?? col
const setName = (cols: readonly string[]) => (cols.length <= 3 ? cols.map(headOf).join('·') : `${headOf(cols[0]!)} 외 ${String(cols.length - 1)}개`)
const sameCols = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((c) => b.includes(c))

export function KakaoCreateModal(props: { onClose: () => void; onSave: (form: KakaoForm) => Promise<string> }) {
  const prefs = useMyPmPrefs()
  const savePref = useSaveKakaoPref()
  const mine = prefs.data?.view?.kakao
  const ready = !prefs.isLoading && !prefs.isError
  const sets = mine?.langSets ?? DEFAULT_SETS

  const [form, setForm] = useState<Omit<KakaoForm, 'prjCode' | 'path'>>(() => ({
    day: todayKst(),
    agit: '',
    manager: '',
    content: '',
    source: '',
    targets: [],
    due: '',
    time: '오후',
    remark: '',
    agitText: '',
    gdocs: '',
    words: '',
    chars: '',
  }))
  /** null = 손대지 않음 → 마지막으로 저장한 PRCODE 를 보인다. */
  const [prj, setPrj] = useState<string | null>(null)
  const prjCode = prj ?? mine?.lastPrj ?? ''
  /** null = 손대지 않음 → 기본 경로(날짜를 바꾸면 따라 바뀐다). */
  const [pathText, setPathText] = useState<string | null>(null)
  const path = pathText ?? defaultPath(todayKst(), form.day)
  const [dirty, setDirty] = useState(false)
  const [problem, setProblem] = useState('')
  const [busy, setBusy] = useState(false)
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null)

  const patch = (p: Partial<typeof form>) => {
    setForm((f) => ({ ...f, ...p }))
    setDirty(true)
    setProblem('')
  }
  const choices = targetChoices(form.source)
  const toggle = (col: string) => patch({ targets: form.targets.includes(col) ? form.targets.filter((c) => c !== col) : KAKAO_LANGS.map((l) => l.col).filter((c) => c === col || form.targets.includes(c)) })
  const usable = (cols: readonly string[]) => choices.filter((l) => cols.includes(l.col)).map((l) => l.col)
  const writeSets = (next: KakaoLangSet[]) => savePref.mutate({ langSets: next })
  const code = langCode(form.source, form.targets)
  const menuSet = menu ? sets.find((s) => s.id === menu.id) : undefined

  const save = async () => {
    if (busy) return
    const full: KakaoForm = { ...form, prjCode, path }
    const bad = formProblem(full)
    if (bad) {
      setProblem(bad)
      return
    }
    setBusy(true)
    const failed = await props.onSave(full)
    setBusy(false)
    if (failed) {
      setProblem(failed)
      return
    }
    if (ready && prjCode.trim()) savePref.mutate({ lastPrj: prjCode.trim() })
    props.onClose()
  }

  const text = (label: string, key: 'manager' | 'content' | 'agitText' | 'gdocs') => (
    <Field label={label}>
      <input className={ui.input} aria-label={label} value={form[key]} maxLength={1000} autoComplete="off" onChange={(e) => patch({ [key]: e.target.value })} />
    </Field>
  )
  const row = (cols: string, children: ReactNode) => (
    <div className={ui.formRow} style={{ gridTemplateColumns: cols, marginBottom: 10, alignItems: 'start' }}>
      {children}
    </div>
  )

  return (
    <Modal
      title="업무 생성"
      width={760}
      isDirty={dirty}
      onClose={props.onClose}
      footer={
        <>
          {problem ? <span style={{ color: '#c62828', marginRight: 'auto' }}>{problem}</span> : null}
          <button type="button" className={`${ui.btn} ${ui.btnGhost}`} onClick={props.onClose}>
            취소
          </button>
          <button type="button" className={`${ui.btn} ${ui.btnPrimary}`} disabled={busy} onClick={() => void save()}>
            {busy ? '저장 중…' : '생성'}
          </button>
        </>
      }
    >
      {row(
        '1fr 1fr 1fr',
        <>
          <DateField id="kakao-day" label="날짜" value={form.day} onChange={(day) => patch({ day })} />
          <DateField id="kakao-due" label="납기일" value={form.due} onChange={(due) => patch({ due })} />
          <Field label="시간">
            <input className={ui.input} aria-label="시간" value={form.time} maxLength={20} autoComplete="off" onChange={(e) => patch({ time: e.target.value })} />
            <Choices list={TIME_CHOICES} value={form.time} onPick={(time) => patch({ time })} />
          </Field>
        </>,
      )}
      {row(
        '1fr 1fr 1fr',
        <>
          <Field label="아지트 (번역/톡)">
            <Choices list={AGIT_CHOICES} value={form.agit} colors={AGIT_COLORS} onPick={(v) => patch({ agit: v === form.agit ? '' : v })} />
          </Field>
          <Field label="PRCODE">
            <input className={ui.input} aria-label="PRCODE" value={prjCode} maxLength={60} autoComplete="off" onChange={(e) => { setPrj(e.target.value); setDirty(true) }} />
          </Field>
          {text('담당자', 'manager')}
        </>,
      )}
      {row('1fr', text('내용', 'content'))}
      {row(
        '170px 1fr',
        <>
          <Field label="출발어">
            <Choices list={SOURCE_LANGS} value={form.source} onPick={(source) => patch({ source, targets: form.targets.filter((c) => targetChoices(source).some((l) => l.col === c)) })} />
          </Field>
          <Field label={<>도착어 <span className={ui.hint}>(여러 개 선택{code ? ` · 언어 칸: ${code}` : ''})</span></>}>
            <div style={WRAP}>
              {choices.map((l) => (
                <button key={l.col} type="button" aria-pressed={form.targets.includes(l.col)} className={choiceClass(form.targets.includes(l.col))} onClick={() => toggle(l.col)}>
                  {l.head}
                </button>
              ))}
            </div>
            <div className={ui.langFavBar}>
              <span className={ui.langFavTitle}>즐겨찾기</span>
              {sets.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  className={`${ui.langChip} ${sameCols(usable(s.cols), form.targets) ? ui.langChipOn : ''}`}
                  title={`${s.cols.map(headOf).join(', ')} (우클릭: 이름 바꾸기·삭제)`}
                  onClick={() => patch({ targets: usable(s.cols) })}
                  onContextMenu={(e) => {
                    e.preventDefault()
                    setMenu({ id: s.id, x: e.clientX, y: e.clientY })
                  }}
                >
                  {s.label || s.auto}
                </button>
              ))}
              <button
                type="button"
                className={ui.langChipAdd}
                disabled={!ready || form.targets.length === 0 || sets.some((s) => sameCols(s.cols, form.targets))}
                title="지금 고른 언어들을 단추 하나로 저장합니다"
                onClick={() => writeSets([...sets, { id: Date.now().toString(36), auto: setName(form.targets), cols: form.targets }])}
              >
                + 선택한 언어 저장
              </button>
              {form.targets.length > 0 ? (
                <button type="button" className={ui.btnLink} onClick={() => patch({ targets: [] })}>
                  선택 해제
                </button>
              ) : null}
            </div>
          </Field>
        </>,
      )}
      {row(
        '1fr',
        <Field label="비고">
          <Bullets value={form.remark} onChange={(remark) => patch({ remark })} />
          <span className={ui.hint}>Enter 를 치면 말머리가 자동으로 붙습니다. Ctrl+] : * → - (한 단계 아래) · Ctrl+[ : - → * (한 단계 위)</span>
        </Field>,
      )}
      {row(
        '1fr',
        <Field label="경로">
          <input className={ui.input} aria-label="경로" value={path} maxLength={1000} autoComplete="off" onChange={(e) => { setPathText(e.target.value); setDirty(true) }} />
        </Field>,
      )}
      {row('1fr 1fr', <>{text('아지트', 'agitText')}{text('구글닥스', 'gdocs')}</>)}
      {row(
        '1fr 1fr',
        <>
          <Volume label="분량 (단어 수)" value={form.words} onChange={(words) => patch({ words })} />
          <Volume label="분량 (자수)" value={form.chars} onChange={(chars) => patch({ chars })} />
        </>,
      )}
      {menu && menuSet ? (
        <RenameMenu
          x={menu.x}
          y={menu.y}
          label={menuSet.label || menuSet.auto}
          auto={menuSet.auto}
          onClose={() => setMenu(null)}
          onRename={(label) => {
            writeSets(sets.map((s) => (s.id === menu.id ? { ...s, label: label.trim() || null } : s)))
            setMenu(null)
          }}
          onDelete={() => {
            writeSets(sets.filter((s) => s.id !== menu.id))
            setMenu(null)
          }}
        />
      ) : null}
    </Modal>
  )
}

const WRAP = { display: 'flex', flexWrap: 'wrap', gap: 4, marginBottom: 4 } as const
/** '오늘' 단추와 같은 모양. 고르면 색칠. */
const choiceClass = (on: boolean) => `${ui.btn} ${ui.btnGhost} ${ui.btnSm} ${on ? ui.tgModeOn : ''}`

function Field(props: { label: ReactNode; children: ReactNode }) {
  return (
    <div className={ui.field}>
      <span className={ui.label}>{props.label}</span>
      {props.children}
    </div>
  )
}

function Choices(props: { list: readonly string[]; value: string; onPick: (value: string) => void; colors?: Record<string, { bg?: string | null }> }) {
  return (
    <div style={WRAP}>
      {props.list.map((v) => (
        <button
          key={v}
          type="button"
          aria-pressed={props.value === v}
          className={choiceClass(props.value === v)}
          // 아지트는 시트의 조건부 서식과 같은 색.
          style={props.value === v && props.colors?.[v]?.bg ? { background: props.colors[v].bg, borderColor: props.colors[v].bg, color: '#000' } : undefined}
          onClick={() => props.onPick(v)}
        >
          {v}
        </button>
      ))}
    </div>
  )
}

/** 분량 — 여러 줄·글자도 적는다. 숫자만 적었으면 칸을 벗어날 때 세 자리 쉼표. */
function Volume(props: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <Field label={props.label}>
      <textarea
        className={ui.textarea}
        aria-label={props.label}
        rows={3}
        maxLength={500}
        value={props.value}
        onChange={(e) => props.onChange(e.target.value)}
        onBlur={() => {
          const n = props.value.trim()
          if (/^\d[\d,]*(\.\d+)?$/.test(n)) props.onChange(formatThousands(n.replace(/,/g, '')))
        }}
      />
    </Field>
  )
}

/** 비고 — 문단마다 말머리. 빈 칸에 들어오면 '* ' 를 달아 둔다. */
function Bullets(props: { value: string; onChange: (value: string) => void }) {
  const box = useRef<HTMLTextAreaElement>(null)
  const caret = useRef<TextState | null>(null)
  // 값을 코드로 바꾼 뒤 커서를 제자리에.
  useLayoutEffect(() => {
    const c = caret.current
    if (!c || !box.current) return
    caret.current = null
    box.current.setSelectionRange(c.start, c.end)
  })
  const apply = (next: TextState) => {
    if (next.text.length > REMARK_MAX) return
    caret.current = next
    props.onChange(next.text)
  }
  const now = (el: HTMLTextAreaElement): TextState => ({ text: el.value, start: el.selectionStart, end: el.selectionEnd })
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.ctrlKey && (e.code === 'BracketRight' || e.code === 'BracketLeft')) {
      e.preventDefault()
      const el = e.currentTarget
      const mark = e.code === 'BracketRight' ? '-' : '*'
      // 한글 조합 중이면 글자가 확정된 뒤에 바꾼다.
      if (e.nativeEvent.isComposing) window.setTimeout(() => apply(bulletLevel(now(el), mark)), 0)
      else apply(bulletLevel(now(el), mark))
    } else if (e.nativeEvent.isComposing) {
      return
    } else if (e.key === 'Enter' && !e.ctrlKey && !e.altKey) {
      e.preventDefault()
      apply(bulletEnter(now(e.currentTarget)))
    }
  }
  return (
    <textarea
      ref={box}
      className={ui.textarea}
      aria-label="비고"
      rows={7}
      maxLength={REMARK_MAX}
      value={props.value}
      onChange={(e) => {
        // keydown 에서 처리하지 못한 줄바꿈(한글 조합 중 Enter)에도 말머리를 단다.
        if ((e.nativeEvent as InputEvent).inputType === 'insertLineBreak') apply(bulletAfterBreak(now(e.target)))
        else props.onChange(e.target.value)
      }}
      onFocus={() => {
        if (!props.value) apply({ text: '* ', start: 2, end: 2 })
      }}
      onKeyDown={onKeyDown}
      onPaste={(e) => {
        const pasted = e.clipboardData.getData('text/plain')
        if (!pasted) return
        e.preventDefault()
        apply(bulletPaste(now(e.currentTarget), pasted))
      }}
    />
  )
}
