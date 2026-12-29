/**
 * 조건부 서식 묶음 — 구글 'PM 스케줄 시트'(팀장님 '김재윤' 탭, 2026-12-03 읽음)와 같은 규칙.
 *
 * 구글 시트처럼 위의 규칙이 먼저(한 칸에 처음 걸린 규칙만). 열 대응: A 순번→행ID … Y 경로,
 * 상태 이름: 선작업→선편집, 후작업→후편집, 대기 중→인계 수령·배포 대기, 캔슬→홀딩/캔슬,
 * 파일별 관리 시작/끝→별도 관리 프로젝트(시작)/(종료). '파일 분석' 상태는 이 시트에 없어 뺐다.
 * 뺀 규칙: 깨진 #REF! 규칙(B1270~1271), AA 체크박스, 별도 관리 '사이' 행(COUNTIF — 묶음 테두리가 대신),
 * 머리글 한 칸. 어두운 바탕은 밝은 글자(팀장님 (나)). 원본 목록: `_기획 참고/김재윤 시트 조건부 서식 (2026-12-03).md`.
 *
 * 이 파일은 화면을 가져오지 않는다 — 서버 테스트가 그대로 시험한다.
 */
import type { PmCondClause, PmCondRule, PmStyle } from '../../apis/pmsheet.types'
import { BUILTIN_STATES } from './pmStates'

/** 구글 시트 A~Y 에 대응하는 기본 열 (X 아이콘 열은 없음). */
const ALL = [
  'rowNo', 'handoverAt', 'cusCodeName', 'cusMgrName', 'prjMgrName', 'lang', 'task', 'translator', 'trVolume', 'trPo',
  'trEday', 'trTime', 'reviewer', 'rvVolume', 'rvPo', 'rvEday', 'rvTime', 'jobEday', 'jobTime', 'pmState',
  'remark', 'backup', 'prjCode', 'path',
] as const
type Key = (typeof ALL)[number]
/** A 부터 그 열까지. */
const upto = (key: Key) => ALL.slice(0, ALL.indexOf(key) + 1)

/** 맞춤 수식 안 열 참조 — `[열 이름]` 모양으로 보이고 열 키로 저장된다. */
const N = (key: Key) => `{N|${key}}`
const STATE = N('pmState')
const anyState = (names: string[]) => `OR(${names.map((n) => `${STATE}="${n}"`).join(', ')})`

const ORANGE: PmStyle = { bg: '#FF9900', fg: '#FFFFFF', bold: true }
const RED_ALERT: PmStyle = { bg: '#FF0000', fg: '#FFFFFF', bold: true }
const RED: PmStyle = { bg: '#FF0000' }

const TR_STATES = ['번역 의뢰', '번역 중', '번역 완']

/** 시간 칸 알림은 진행 상태가 `from` 이상(목록의 그 자리부터 뒤)이면 끈다 (팀장님 2026-12-16). */
const before = (from: (typeof BUILTIN_STATES)[number]) => `NOT(${anyState(BUILTIN_STATES.slice(BUILTIN_STATES.indexOf(from)))})`
const T_OPEN = before('번역 완')
const E_OPEN = before('감수 완')
const D_OPEN = before('납품 대기')

type Draft = { name: string; columns: readonly string[]; style: PmStyle } & ({ formula: string } | { clause: PmCondClause })

const rule = (name: string, columns: readonly string[], formula: string, style: PmStyle): Draft => ({ name, columns, formula, style })
const simple = (name: string, columns: readonly string[], clause: PmCondClause, style: PmStyle): Draft => ({ name, columns, clause, style })
const state = (name: string, columns: readonly string[], style: PmStyle): Draft =>
  simple(name, columns, { column: 'pmState', op: 'equals', value: name }, style)

const GOOGLE_SHEET: Draft[] = [
  rule('납품 대기·납기 지남', ['jobEday'], `=AND(${STATE}="납품 대기", ${N('jobEday')}<>"", TODAY()>${N('jobEday')})`, { bg: '#BACFA6' }),
  state('홀딩/캔슬', ALL, { bg: '#434343', fg: '#999999' }),
  state('별도 관리 프로젝트(시작)', ALL, { bg: '#990000', fg: '#EFEFEF', bold: true }),
  rule('E·PO 미발행', ['rvPo'], `=AND(${N('reviewer')}<>"", ${N('rvPo')}<>"발행", ${N('rvPo')}<>"-")`, RED),
  rule('T·PO 미발행', ['trPo'], `=AND(${N('translator')}<>"", ${N('trPo')}<>"발행", ${N('trPo')}<>"-")`, RED),
  simple('감수자 문의 중', ['reviewer'], { column: null, op: 'equals', value: '문의 중' }, RED),
  simple('완료', ALL, { column: 'pmState', op: 'contains', value: '완료' }, { bg: '#CCCCCC' }),
  rule('번역본 도착 오늘', ['trEday'], `=AND(${N('trEday')}=TODAY(), ${anyState(TR_STATES)})`, ORANGE),
  rule('번역본 도착 지남', ['trEday'], `=AND(${N('trEday')}<>"", TODAY()>${N('trEday')}, ${anyState(['번역 의뢰', '번역 중'])})`, RED_ALERT),
  rule('T·시간 지금', ['trTime'], `=AND(${N('trEday')}=TODAY(), ${N('trTime')}<>"", HOUR(${N('trTime')})=HOUR(NOW()), ${T_OPEN})`, ORANGE),
  rule('T·시간 지남', ['trTime'], `=AND(${N('trEday')}=TODAY(), ${N('trTime')}<>"", HOUR(${N('trTime')})<HOUR(NOW()), ${T_OPEN})`, RED_ALERT),
  rule('D·시간 지금', ['jobTime'], `=AND(${N('jobEday')}=TODAY(), ${N('jobTime')}<>"", HOUR(${N('jobTime')})=HOUR(NOW()), ${D_OPEN})`, ORANGE),
  state('납품 대기', upto('pmState'), { bg: '#38414F', fg: '#D5D5D5' }),
  rule('D·시간 지남', ['jobTime'], `=AND(TODAY()=${N('jobEday')}, ${N('jobTime')}<>"", HOUR(${N('jobTime')})<HOUR(NOW()), ${D_OPEN})`, RED_ALERT),
  rule('E·시간 지금', ['rvTime'], `=AND(${N('rvEday')}=TODAY(), ${N('rvTime')}<>"", HOUR(${N('rvTime')})=HOUR(NOW()), ${E_OPEN})`, ORANGE),
  state('감수 완', upto('rvTime'), { bg: '#B89A00' }),
  rule('E·시간 지남', ['rvTime'], `=AND(TODAY()=${N('rvEday')}, ${N('rvTime')}<>"", HOUR(${N('rvTime')})<HOUR(NOW()), ${E_OPEN})`, RED_ALERT),
  simple('번역가 문의 중', ['translator'], { column: null, op: 'equals', value: '문의 중' }, RED),
  state('번역 중', upto('translator'), { bg: '#669DF0' }),
  state('번역 의뢰', upto('task'), { bg: '#BFE1F6' }),
  state('번역 완', upto('trPo'), { bg: '#0049B6', fg: '#FFFFFF' }),
  state('감수 의뢰', upto('reviewer'), { bg: '#FFE5A0' }),
  state('감수 중', upto('rvPo'), { bg: '#F3CA62' }),
  simple('납품일 오늘', ['jobEday'], { column: null, op: 'dateOn', value: 'today' }, ORANGE),
  rule('납품일 지남', ['jobEday'], `=AND(${N('jobEday')}<>"", TODAY()>${N('jobEday')}, ${STATE}<>"납품 완료", ${STATE}<>"홀딩/캔슬")`, RED_ALERT),
  state('후편집 요청', upto('jobEday'), { bg: '#D4EDBC' }),
  state('후편집 중', upto('jobTime'), { bg: '#57C084' }),
  state('후편집 완', upto('jobTime'), { bg: '#11734B', fg: '#C2E2AE' }),
  simple('감수본 도착 오늘', ['rvEday'], { column: null, op: 'dateOn', value: 'today' }, ORANGE),
  simple('감수본 도착 지남', ['rvEday'], { column: null, op: 'dateBefore', value: 'today' }, RED_ALERT),
  rule('대기 중', upto('pmState'), `=${anyState(['인계 수령', '배포 대기'])}`, { bg: '#E6C4CD' }),
  state('선편집 요청', upto('handoverAt'), { bg: '#E6CFF2' }),
  state('선편집 중', upto('cusCodeName'), { bg: '#D089F5' }),
  state('선편집 완', upto('lang'), { bg: '#A51BEC', fg: '#FFFFFF' }),
  simple('비고 협업', ['remark'], { column: null, op: 'contains', value: '협업' }, { bg: '#46BDC6' }),
  simple('비고 백업', ['remark'], { column: null, op: 'contains', value: '백업' }, { bg: '#FF9900' }),
  simple('비고 상동', ['remark'], { column: null, op: 'equals', value: '상동' }, { bg: '#D9D9D9' }),
  simple('비고 -', ['remark'], { column: null, op: 'equals', value: '-' }, { bg: '#D9D9D9' }),
  state('별도 관리 프로젝트(종료)', ALL, { bg: '#8A0A18', fg: '#EFEFEF' }),
  simple('D·시간 11시', ['jobTime'], { column: null, op: 'equals', value: '11' }, { bg: '#FFFFFF', fg: '#FF0000', bold: true }),
]

/** 구글 시트 규칙 묶음 — 새 id 로. 기본 규칙(당일/과일)은 끄고 쓴다. */
export function googleSheetRules(newId: () => string): PmCondRule[] {
  return GOOGLE_SHEET.map((d) => ({
    id: newId(),
    name: d.name,
    columns: [...d.columns],
    join: 'and',
    clauses: ['formula' in d ? { column: null, op: 'formula', value: d.formula } : d.clause],
    style: { ...d.style },
    enabled: true,
  }))
}
