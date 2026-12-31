import { useMemo, useState } from 'react'
import { useCreateJob, useUpdateJob } from '@/apis/queries/neotms.mutation'
import { useCodes, useFxRate, useJobs, useProfile, useProject } from '@/apis/queries/neotms.query'
import type { LangTemplate } from '@/apis/pmsheet.api'
import { groupNumber, usePeekJobGroup } from '@/apis/jobGroup.api'
import {
  CODE_DOMAIN,
  codeOptions,
  COIN_CODES,
  isLinguistic,
  JOB_STATE_IN_PROGRESS,
  JOB_STATE_WAITING,
  JOB_STATES,
  JOB_TYPE_LINGUISTIC,
  UNIT_CODE_WORD,
  unsetPlaceholder,
  WORK_CODE_OTHER,
  WORK_CODE_TRANSLATION,
} from '@/apis/neotms.codes'
import {
  ASSIGNABLE_ATTRIBUTES,
  type JobInput,
  type JobRow,
  type JobSubtask,
  type JobUpdate,
} from '@/apis/neotms.types'
import { CodeSelect } from '@/shared/ui/CodeSelect'
import { NumberInput } from '@/shared/ui/NumberInput'
import { LangTemplates, LanguagePickers, TargetTable } from './TargetLanguages'
import { centsText, faceVolume, fitBasis, planJobs, refreshFace, tidyWordVolume, toCents, type PriceMode, type TargetLine } from './targetPricing'
import { splitInclusive, splitVat, vatOf } from './vat'
import { ErrorNotice, InfoNotice } from '@/shared/ui/Feedback'
import { Modal } from '@/shared/ui/Modal'
import type { PickerOption } from '@/shared/ui/RecordPicker'
import { alignPeriod, formatDate, nowTimeKst, toDateInputValue, todayKst } from '@/shared/utils/format'
import { DateField } from '@/shared/ui/DateField'
import {
  decimalCompare,
  decimalMultiply,
  decimalSubtract,
  formatMoney,
  toDecimalInput,
} from '@/shared/utils/money'
import ui from '@/shared/ui/ui.module.css'
import { ProjectPicker } from '@/features/projects/ProjectPicker'
import { StaffPicker } from '@/features/staff/StaffPicker'
import { MultiStaffPicker } from '@/features/staff/MultiStaffPicker'
import { SubtaskEditor } from '@/features/imc/SubtaskEditor'
import { isBlankSubtask, kindOfField, type ProjectKind } from '@/features/imc/imc'
import { jobCategoriesFor } from '@/features/jobs/jobCategories'
import { JobPeriodsBox } from '@/features/mice/JobPeriodsBox'
import { MiceSubtaskSheet } from '@/features/mice/MiceSubtaskSheet'
import { cleanMiceRows } from '@/features/mice/miceSubtasks'
import { finalizeMiceRows } from '@/features/mice/miceCalc'
import { periodsFromJob, periodSpan, periodsToSave, type PeriodLine } from '@/features/mice/jobPeriods'
import { isImcUser, isMiceUser } from '@/shared/permissions'
import { isMiceRole, MICE_ROLE_NAME } from '@/features/projects/miceForm'
import { useMyPmPrefs, useSaveImcVat, useSaveViewTimes } from '@/apis/pmsheet.api'
import { PrepayField } from '@/features/prepayments/PrepayPicker'
import { prepayShortNotice, type PrepayPick } from '@/features/prepayments/prepayMath'
import { askConfirmText } from '@/shared/ui/dialogs'

/** Index 1 of the shared list is the PM attribute. See `ASSIGNABLE_ATTRIBUTES`. */
const PM_ATTRIBUTE = ASSIGNABLE_ATTRIBUTES[1]

interface Props {
  /** null 이면 신규. */
  job: JobRow | null
  /**
   * 소속 프로젝트가 이미 정해진 경우(프로젝트 상세에서 '작업 추가'). 주면 선택란 대신 고정
   * 표시가 된다.
   */
  fixedProject?: PickerOption | null
  onClose: () => void
  onSaved: (message: string) => void
  /**
   * 그룹 수정 (팀장님 2026-11-30, 프로젝트 상세 [그룹] 탭) — 같은 그룹의 작업 둘 이상. 주면 작업 등록창처럼
   * 도착어마다 한 줄로 그룹의 작업이 모두 나오고, 저장하면 작업마다 고친다. `job` 은 null 로 준다.
   */
  groupJobs?: JobRow[]
  /** 프로젝트 모양(분야) — 'mice' 면 누가 열어도 MICE 작업 창으로 시작 (팀장님 2026-12-10). 모르면 프로젝트 정보가 오면 맞춘다. */
  projectKind?: ProjectKind
  /** 새 작업에 미리 채울 값 (데일리리스트 JOB생성, 팀장님 2026-12-17). 금액은 채우지 않는다. */
  defaults?: JobDefaults
  /** 새 작업을 등록한 직후 — 만든 작업 코드들. */
  onCreated?: (codes: string[]) => void
}

/** 새 작업 창에 미리 채울 값. */
export interface JobDefaults {
  workCode?: string
  source?: string
  /** 도착어 목록 — 한 줄(작업)씩. */
  targets?: string[]
  jobName?: string
  jobSday?: string
  jobMemo?: string
}

/** 그룹 작업들의 금액 합 (모두 비었으면 ''). */
function totalOf(jobs: readonly JobRow[], key: 'jobPriceDis' | 'jobPriceSum' | 'jobPriceKsum'): string {
  if (jobs.every((j) => toCents(j[key]) === null)) return ''
  return centsText(jobs.reduce((a, j) => a + (toCents(j[key]) ?? 0n), 0n))
}

/** 기존 작업 한 건 → 언어별 설정 한 줄. 예전 작업(원래 물량·기준 없음)은 기준 1 — 물량이 곧 액면 물량이다. */
function lineOf(job: JobRow): TargetLine {
  const unit = job.unitCode ?? UNIT_CODE_WORD
  const basis = fitBasis(unit, job.jobBasis ? String(Number(job.jobBasis)) : '1')
  // 단어면 끝자리 .00 을 빼고 보인다 (팀장님 2026-11-30).
  const face = tidyWordVolume(job.jobVolume ?? '', unit)
  const raw = tidyWordVolume(job.jobRawVolume ?? job.jobVolume ?? '', unit)
  const auto = faceVolume(raw, basis)
  return {
    key: job.id,
    lang: job.jobElang ?? '',
    source: job.jobSlang ?? '',
    pmId: job.jobPmId,
    pmName: job.jobPmName,
    rawVolume: raw,
    unit,
    basis,
    price: job.jobPrice ?? '',
    mode: (job.jobPriceMode as PriceMode | null) ?? 'unit',
    face,
    faceManual: face !== '' && (auto === null || toCents(auto) !== toCents(face)),
  }
}

/** 금액에 영향을 주는 칸만 (담당PM·도착어는 아니다) — 이것이 같으면 저장된 금액을 그대로 둔다. */
const moneyKey = (lines: readonly TargetLine[]) => JSON.stringify(lines.map((l) => [l.rawVolume, l.unit, l.basis, l.price, l.mode, l.face]))

/**
 * 작업(JOB) 등록·수정. **이 시스템의 매출이 여기서 입력된다.**
 *
 * ## 합계를 화면이 계산한다
 *
 * `jobPriceSum`(외화 합계)과 `jobPriceKsum`(원화 환산 합계)은 서버가 다시 계산해 주지 않고 받은
 * 값을 그대로 저장한다(백엔드 `JOB_FIELDS`). 의도된 설계다 — 레거시 데이터에는 손으로 조정한
 * 합계가 들어 있고, 그 금액으로 이미 세금계산서가 발행되었다. 서버가 `물량 × 단가` 로 덮어쓰면
 * 발행된 계산서와 장부가 어긋난다.
 *
 * 그래서 화면이 계산하고, **사용자가 고칠 수 있게** 둔다. 계산은 `shared/utils/money.ts` 의
 * `BigInt` 10진 연산으로 한다 — `numeric(18,2)` 금액에 `numeric(18,6)` 환율을 곱하면 중간값이
 * 24자리이고, `Number` 로는 정상적인 입력에서도 값이 틀린다.
 *
 * 한 번 직접 고친 합계는 그 뒤로 자동 갱신하지 않는다. 고쳐 놓은 값을 단가를 만지는 순간
 * 덮어쓰면, 사용자는 자기가 조정한 금액이 사라진 것을 모른 채 저장한다.
 *
 * ## 환율은 입력란이 아니다 — 환전은 동작이다
 *
 * 환율을 손으로 적는 칸이 여기 있었다. 그 칸은 두 가지를 섞고 있었다 — "이 외화 금액을 원화로
 * 얼마로 볼 것인가"(시세, 계속 변한다)와 "이 건은 얼마에 환전되었나"(사실, 변하지 않는다).
 * 섞어 두면 둘 다 틀린다. 아직 환전하지 않은 작년 USD 미수금이 작년 환율로 굳어 있고, 이미
 * 환전한 건은 환율을 고쳐 쓰면 발행된 계산서와 어긋난다.
 *
 * 그래서 `coinRate` 는 **값이 붙은 정산 플래그**가 되었다(db/014_fx_rates.sql, NeotmsMoney.ts).
 *
 * | 통화 | `coinRate` | 뜻 | 원화 금액 |
 * |---|---|---|---|
 * | KRW | 1 | 애초에 원화 | 합계 그대로 |
 * | 외화 | 값 있음 | **정산됨** — 환전이 끝났다 | 저장된 금액. 영구히 고정 |
 * | 외화 | 비어 있음 | **미정산** — 아직 환전 전 | 합계 × **현 시세** |
 *
 * 세 번째 줄이 이 화면에서 환율 입력란을 없앤 이유다. 환전하지 않은 외화 채권의 원화 가치는
 * 고정된 값이 아니라 지금 시세로 계산되는 값이고, 그건 사람이 적을 것이 아니라 화면이 읽어
 * 보여 줄 것이다(`useFxRate`). 그 자리에 대신 **원화로 환산** 버튼이 있다 — 누르면 통화가 KRW 로,
 * 합계가 환산 금액으로, 환율이 1 로 한 번에 바뀐다. 즉 행이 세 번째 줄에서 첫 번째 줄로 옮겨
 * 간다. 환전과 고정이 한 동작인 것은 실제 업무가 그렇기 때문이다.
 *
 * 그래서 **원화 환산 합계는 읽기 전용**이다. 타이핑할 수 있는 칸으로 두면 위 세 경우 중 어디에
 * 있는지와 무관하게 아무 숫자나 들어갈 수 있고, 리포트가 읽는 매출이 그 숫자가 된다.
 */
/**
 * 금액을 바꾸는 칸. 바뀌면 저장된 원화 금액은 더 이상 그 금액에 대한 사실이 아니다.
 *
 * 통화가 여기 있는 것이 중요하다 — 통화를 고치면 금액의 숫자는 그대로라도 그것이 **얼마인지**가
 * 달라지므로, 저장된 원화 금액은 더 이상 이 금액을 설명하지 않는다.
 */
const MONEY_KEYS = ['jobVolume', 'jobPrice', 'jobPriceDis', 'jobPriceSum', 'coinCode']

const EMPTY_LINE: TargetLine = {
  key: '',
  lang: '',
  pmId: null,
  pmName: null,
  rawVolume: '',
  unit: UNIT_CODE_WORD,
  basis: '250',
  price: '',
  mode: 'unit',
  face: '',
  faceManual: false,
}

/** 작업 창 업무 구분 토글 순서 (팀장님 2026-12-14). */
const JOB_TYPE_TOGGLE: readonly (readonly [string, string])[] = [
  [JOB_TYPE_LINGUISTIC, '언어 및 통번역'],
  ['MICE', 'MICE'],
  ['IMC', 'IMC'],
]

export function JobFormModal({ job: single, groupJobs, fixedProject = null, onClose, onSaved, projectKind, defaults, onCreated }: Props) {
  /** 그룹 수정이면 그 작업들 (둘 이상일 때만). 공통 칸은 첫 작업 값으로 보인다. */
  const groupList = groupJobs && groupJobs.length > 1 ? groupJobs : null
  const isGroup = !!groupList
  const job = single ?? groupList?.[0] ?? null
  const isEdit = !!job
  const createJob = useCreateJob()
  const updateJob = useUpdateJob()

  /*
   * 선결제 소진 (팀장님 2026-11-30, db/018). 작업·그룹 단위로만 연결한다(프로젝트 창에는 없다).
   * 수정 창에서는 바꿨을 때만 보낸다 — 같은 선결제로 다시 저장해도 연결 순서는 DB 가 지키지만, 그룹에서 작업마다
   * 다르던 선결제를 손대지 않았는데 첫 작업 값으로 덮으면 안 된다.
   */
  const jobsHere = groupList ?? (single ? [single] : [])
  const firstPrepay = jobsHere[0]
  const prepayMixed = jobsHere.some((j) => (j.prepayId ?? null) !== (firstPrepay?.prepayId ?? null))
  const [prepay, setPrepayRaw] = useState<PrepayPick | null>(() =>
    firstPrepay?.prepayId && !prepayMixed
      ? { id: firstPrepay.prepayId, code: firstPrepay.prepayCode ?? '', name: firstPrepay.prepayName ?? '', balance: null }
      : null,
  )
  const [prepayTouched, setPrepayTouched] = useState(false)
  const setPrepay = (v: PrepayPick | null) => {
    setPrepayRaw(v)
    setPrepayTouched(true)
  }
  /** 저장 본문에 넣을 선결제 — 새 작업은 늘, 수정은 바꿨을 때만. */
  const prepayPart = (): { prepayId?: string | null } =>
    !isEdit || prepayTouched ? { prepayId: prepay?.id ?? null } : {}
  const pending = createJob.isPending || updateJob.isPending

  /**
   * 소속 프로젝트.
   *
   * 수정 화면에서는 고를 수 없다. `JobUpdate` 에 `projectId` 가 없는 것이 그 이유이고, 그
   * 제약은 의미가 있다 — 작업을 다른 프로젝트로 옮기는 것은 **매출을 다른 고객사로 옮기는**
   * 일이고, 그건 집계가 이미 나간 뒤에 조용히 할 수 있어서는 안 된다.
   */
  // 프로젝트를 안 고르고 [저장] 을 누르면 띄우는 안내 (팀장님 2026-12-21)
  const [needProject, setNeedProject] = useState<string | null>(null)
  const [project, setProject] = useState<PickerOption | null>(
    job
      ? { id: job.projectId, title: job.prjName || job.prjCode || job.projectId, subtitle: job.cusCodeName }
      : fixedProject,
  )

  /**
   * The PM of THIS job, which need not be the PM of its project.
   *
   * A new job is prefilled with the signed-in user, because that is who the server assigns when the
   * field is absent (`createJob`). An empty picker would be a lie in the one direction that cannot
   * be noticed: the form would say the job has no PM, and the job it saved would have one.
   *
   * The picker offers holders of the PM attribute, and the prefilled person may not be one of them -
   * anybody may create a job. `RecordPicker` draws the selected row from the value it is handed
   * rather than from the list, so that case displays correctly and only the NEXT pick is narrowed.
   */
  const { data: profile } = useProfile()
  const [pm, setPm] = useState<PickerOption | null>(() => {
    if (job) {
      return job.jobPmId ? { id: job.jobPmId, title: job.jobPmName ?? job.jobPmId } : null
    }
    const mine = profile?.staffId
    return mine
      ? { id: mine, title: profile?.name ?? mine, subtitle: profile?.mgrId ?? null }
      : null
  })

  /**
   * 부가세 포함 단가 (팀장님 2026-12-02, db/023). 켜면 단가·할인(비언어는 입력한 합계)을 부가세 포함 금액으로 보고,
   * 작업마다 포함 총액에서 공급가액(÷1.1 원 미만 반올림)·세액(포함 총액 − 공급가액)을 역산한다.
   * 폼의 jobPriceSum 은 이때 **포함 총액**이고, 저장할 때 공급가액으로 바꿔 보낸다(job_price_sum = ksum = 공급가액).
   */
  /*
   * IMC 사용자 (팀장님 2026-12-07, db/031): 작업 종류 '기타' 고정(목록 대신 업무 분류) · 업무 구분 IMC ·
   * 담당PM 여러 명(기본 = 프로젝트 총괄PM 들) · 납기→완료일 · 합계→매출액 · 세부작업 등록란.
   */
  const imcUser = isImcUser(profile)
  /**
   * MICE 사용자 (팀장님 2026-12-10) — IMC 작업 창을 그대로 쓴다(준용): 업무 분류·업무 구분 MICE·담당PM 여러 명
   * (기본 = 프로젝트 총괄PM·담당PM, MICE 역할만 목록)·납기→완료일·합계→매출액·세부작업. MICE 역할 또는 MICE 매니저 속성.
   */
  const miceUser = !imcUser && (isMiceRole(profile?.roleName) || isMiceUser(profile))
  /**
   * 새 작업의 업무 구분 기본값 (팀장님 2026-12-14): 사용자 역할 — IMC 사람은 IMC, MICE 사람은 MICE. 역할로 정해지지
   * 않으면 프로젝트 분야(IMC·MICE 프로젝트), 그 밖은 언어 및 통번역. 창 위 토글로 바꿀 수 있다.
   */
  const startType = imcUser ? 'IMC' : miceUser ? 'MICE' : projectKind === 'mice' ? 'MICE' : projectKind === 'imc' ? 'IMC' : JOB_TYPE_LINGUISTIC
  const startNonLing = startType !== JOB_TYPE_LINGUISTIC
  /** 고른 담당PM 들. null = 아직 손대지 않음 → 프로젝트 총괄PM 들을 따른다(새 작업). */
  const [jobPms, setJobPms] = useState<PickerOption[] | null>(() =>
    job
      ? [
          ...(job.jobPmId ? [{ id: job.jobPmId, title: job.jobPmName ?? job.jobPmId }] : []),
          ...(job.jobPmExtra ?? []).map((id, i) => ({ id, title: job.jobPmExtraNames?.[i] ?? id })),
        ]
      : null,
  )
  const [subtasks, setSubtasks] = useState<JobSubtask[]>(() => job?.jobSubtasks ?? [])
  /** MICE 과업 일자 줄 (팀장님 2026-12-10, db/041). 처음에는 작업의 시작일·완료일 한 줄. */
  const [periods, setPeriods] = useState<PeriodLine[]>(() =>
    periodsFromJob(job?.jobPeriods, job ? toDateInputValue(job.jobSday) : '', toDateInputValue(job?.jobEday)),
  )

  const [vatIncl, setVatIncl] = useState(() =>
    groupList ? groupList.length > 0 && groupList.every((j) => !!j.jobPriceVatIncl) : !!job?.jobPriceVatIncl,
  )
  /** 저장된 공급가액 + 세액 — 포함 단가 작업을 다시 열 때의 포함 총액. */
  const grossText = (rows: readonly JobRow[]): string => {
    if (rows.every((j) => toCents(j.jobPriceSum) === null)) return ''
    return centsText(rows.reduce((a, j) => a + (toCents(j.jobPriceSum) ?? 0n) + (toCents(j.jobPriceVat) ?? 0n), 0n))
  }

  const [form, setForm] = useState({
    jobName: job?.jobName ?? defaults?.jobName ?? '',
    workCode: job?.workCode ?? defaults?.workCode ?? (startNonLing ? WORK_CODE_OTHER : WORK_CODE_TRANSLATION),
    jobType: job?.jobType ?? startType,
    jobSlang: job?.jobSlang ?? defaults?.source ?? '',
    jobElang: job?.jobElang ?? '',
    jobCategory: job?.jobCategory ?? '',
    jobVolume: job?.jobVolume ?? '',
    unitCode: job?.unitCode ?? UNIT_CODE_WORD,
    jobPrice: job?.jobPrice ?? '',
    jobPriceDis: groupList ? totalOf(groupList, 'jobPriceDis') : (job?.jobPriceDis ?? ''),
    coinCode: job?.coinCode ?? 'KRW',
    /**
     * 비어 있는 것이 **미정산**이라는 뜻이다. 그래서 `?? '1'` 이 아니다.
     *
     * 1 로 채우면 환전하지 않은 USD 작업을 열었을 때 "1 USD = 1 KRW 로 정산된 건" 이 되고,
     * 환산 버튼 대신 그 거짓말이 그려지고 저장하면 그대로 박힌다. 신규는 통화가 KRW 로
     * 시작하므로 빈 값이어도 문제가 없다 — 원화 여부는 `coinCode` 가 답하고, 이 칸은
     * "환전되었는가" 만 답한다(파일 머리말의 표).
     */
    coinRate: job?.coinRate ?? '',
    jobPriceSum: vatIncl
      ? grossText(groupList ?? (job ? [job] : []))
      : groupList
        ? totalOf(groupList, 'jobPriceSum')
        : (job?.jobPriceSum ?? ''),
    jobPriceKsum: groupList ? totalOf(groupList, 'jobPriceKsum') : (job?.jobPriceKsum ?? ''),
    /*
     * 신규 작업의 시작일은 **지금**이다. 판단과 `??` 를 쓰지 않는 이유는
     * `ProjectFormModal` 의 같은 자리에 적어 두었다 — 요약하면, `job?.jobSdayTime ??
     * nowTimeKst()` 는 시작 시각이 비어 있는 기존 작업을 열었다 닫는 것만으로 없던 시각을
     * 만들어 낸다.
     */
    jobSday: job ? toDateInputValue(job.jobSday) : (defaults?.jobSday || todayKst()),
    // IMC 작업은 시간이 중요하지 않아 새 작업도 시간 칸 공란이 기본 (팀장님 2026-12-08).
    jobSdayTime: job ? (job.jobSdayTime ?? '') : startNonLing ? '' : nowTimeKst(),
    jobEday: toDateInputValue(job?.jobEday),
    jobEdayTime: job?.jobEdayTime ?? '',
    // IMC·MICE 작업은 '진행' 으로 시작 (팀장님 2026-12-10 — 인계 흐름이 없는 작업), 번역 작업은 '대기'(인계 때 진행).
    jobState: job?.jobState ?? (startNonLing ? JOB_STATE_IN_PROGRESS : JOB_STATE_WAITING),
    jobMemo: job?.jobMemo ?? defaults?.jobMemo ?? '',
  })
  /** 처음 연 때의 값 — 그룹 수정은 **바꾼 공통 칸만** 보낸다(작업마다 다른 작업명·날짜를 첫 작업 값으로 덮지 않게). */
  const [initForm] = useState(form)
  const [dirty, setDirty] = useState(false)
  /** 작업 그룹 — '' 는 새 코드 (저장할 때 정해진다). */
  const [group, setGroup] = useState<string>(job?.jobGroup ?? '')
  const peek = usePeekJobGroup(job ? null : (project?.id ?? null))
  const projectJobs = useJobs({ limit: 100, projectId: project?.id ?? undefined }, !!project)
  const groupChoices = useMemo(() => {
    const all = new Set<string>()
    for (const p of projectJobs.data?.pages ?? []) for (const r of p.items) if (r.jobGroup) all.add(r.jobGroup)
    if (job?.jobGroup) all.add(job.jobGroup)
    return [...all].sort((a, b) => groupNumber(a) - groupNumber(b))
  }, [projectJobs.data, job])
  /** 같은 프로젝트 다른 작업의 세부작업 대분류·소분류 — 세부작업 ▾ 목록에 함께 (팀장님 2026-12-09). 삭제된 작업은 목록 API 가 뺀다. */
  const projectSubNames = useMemo(() => {
    const majors = new Set<string>()
    const minors = new Set<string>()
    for (const p of projectJobs.data?.pages ?? [])
      for (const r of p.items) {
        if (job && r.id === job.id) continue
        for (const s of r.jobSubtasks ?? []) {
          if (s.major.trim()) majors.add(s.major.trim())
          if (s.minor.trim()) minors.add(s.minor.trim())
        }
      }
    return { majors: [...majors], minors: [...minors] }
  }, [projectJobs.data, job])

  /*
   * 언어별 설정 (팀장님 2026-11-25). 등록 창은 도착어마다 한 줄 → 저장하면 줄마다 작업 하나.
   * 수정 창은 그 작업의 한 줄 — 기존 작업은 원래 물량·기준이 없으면 기준 1, 원래 물량 = 액면 물량.
   */
  const [targets, setTargets] = useState<TargetLine[]>(() =>
    groupList
      ? groupList.map(lineOf)
      : job
        ? [lineOf(job)]
        : (defaults?.targets ?? []).map((lang, i) =>
            refreshFace({
              ...EMPTY_LINE,
              key: `${lang}-d${String(i)}`,
              lang,
              pmId: pm?.id ?? null,
              pmName: pm?.title ?? null,
            }),
          ),
  )

  /**
   * 합계를 사람이 직접 고쳤는지. 수정 화면은 **처음부터 고쳐진 것으로 취급한다** — 저장된
   * 합계가 손으로 조정된 값일 수 있고, 그 가능성이 이 플래그가 존재하는 이유 전부다.
   */
  const [sumEdited, setSumEdited] = useState(isEdit)

  /**
   * 금액에 영향을 주는 칸을 이 화면에서 건드렸는지. **저장된 원화 금액을 지키는 자물쇠다.**
   *
   * 정산이 끝난 행(통화가 KRW 이거나 환율이 박힌 행)의 `jobPriceKsum` 은 계산 결과가 아니라
   * **사실**이다 — 그 금액으로 계산서가 나갔고, 손으로 조정된 값일 수도 있다. 그런 행을 열어
   * 메모만 고치고 저장했을 때 화면이 `합계 × 환율` 을 다시 계산해 넣으면, 아무도 금액을 건드리지
   * 않았는데 장부가 몇 원 움직인다. 실제로 그런 차이가 생긴다 — db/014 가 레거시 행의 환율을
   * `round(ksum / sum, 6)` 으로 복원했으므로 다시 곱하면 반올림만큼 어긋난다.
   *
   * 그래서 정산된 행은 **금액 칸을 실제로 건드릴 때까지** 저장된 값을 그대로 돌려보낸다.
   * 미정산 외화 행에는 이 자물쇠가 걸리지 않는다. 그 행의 원화 금액은 애초에 사실이 아니라
   * 현 시세로 계산되는 값이고(파일 머리말의 세 번째 줄), 목록·리포트도 그렇게 보여 준다 —
   * 여기서만 저장된 옛 값을 보여 주면 같은 작업의 금액이 화면마다 다르다.
   */
  const [moneyTouched, setMoneyTouched] = useState(false)
  /** '부가세 포함금액 세팅' 입력란 (팀장님 2026-11-30). 저장하지 않는다 — 할인·세액을 맞추는 도구. */
  const [inclInput, setInclInput] = useState('')
  /**
   * 세팅 칸에 치기 시작할 때의 할인(언어)·합계(비언어). 한 자씩 칠 때마다 맞추므로, 끝 금액이 맞지 않으면
   * (언어별 합산보다 크거나 비우면) 중간 값으로 맞춘 할인이 남지 않게 이 값으로 되돌린다 (2026-11-30 시험에서 발견).
   */
  const [inclBase, setInclBase] = useState<string | null>(null)
  /** 세팅·절사를 처음 쓰기 전의 할인(언어)·합계(비언어) — [초기화] 로 되돌린다 (팀장님 2026-12-01). */
  const [inclOrigin, setInclOrigin] = useState<string | null>(null)
  /**
   * 영세율 원화 작업 — 외화였다가 [원화로 환산] 한 작업. 통화는 KRW 지만 해외 건이라 세액이 없다.
   * 저장할 때 세액을 0 으로 남겨 두므로(외화는 null), 다시 열면 '원화 + 세액 0 + 금액 있음' 으로 알아본다.
   */
  const [zeroRated, setZeroRated] = useState(
    () =>
      !!job &&
      (job.coinCode ?? 'KRW').trim().toUpperCase() === 'KRW' &&
      toCents(job.jobPriceVat) === 0n &&
      (toCents(job.jobPriceKsum) ?? 0n) !== 0n,
  )

  /**
   * 합계를 만든다. **어디서 출발하는지가 업무 구분에 따라 다르다.**
   *
   * 언어 업무: `물량 × 단가 − 할인` 이 합계다.
   * 비언어 업무: 합계는 **사용자가 직접 넣는 값**이다. MICE·IMC 작업은 단어 수로 팔지 않으므로
   * 곱할 물량이 없고(db/012_job_pricing.sql), 계산해 줄 것이 없다.
   *
   * 레거시 TMS 에서 비언어 작업을 기록하던 방법이 바로 이 분기가 없을 때의 모습이다 — 한국어 →
   * 한국어 라는 가짜 언어쌍에 물량 1, 단가에 전체 금액. 금액은 맞지만 "1 단어" 라는 거짓이 함께
   * 저장되고, 리포트의 언어쌍별 집계가 그 가짜 쌍을 진짜로 센다.
   *
   * **원화 환산은 여기 없다.** 그건 이 폼의 상태가 아니라 통화·환율·시세에서 나오는 파생값이고,
   * 아래 `ksum` 이 렌더마다 계산한다 — 시세는 `set()` 이 불리지 않아도 도착한다.
   */
  const computeSum = (f: typeof form, lines: readonly TargetLine[] = targets) => {
    if (!isLinguistic(f.jobType)) return toDecimalInput(f.jobPriceSum)
    const plan = planJobs(lines, f.jobPriceDis)
    return plan ? centsText(plan.sums.reduce((a, b) => a + b, 0n)) : null
  }

  /** 언어별 설정 표가 바뀌면 총 합산을 다시 낸다 (금액을 건드린 것으로 친다). */
  const updateTargets = (next: TargetLine[]) => {
    setDirty(true)
    setTargets(next)
    // 담당PM·도착어만 바꾼 것은 금액을 건드린 것이 아니다 — 저장된 합계·원화·세액을 그대로 둔다 (2026-11-30).
    if (next.length === targets.length && moneyKey(next) === moneyKey(targets)) return
    setMoneyTouched(true)
    setForm((prev) => ({ ...prev, jobPriceSum: computeSum(prev, next) ?? '' }))
  }

  const addTarget = (lang: string) => {
    if (!lang) return
    if (targets.some((t) => t.lang === lang)) return
    const last = targets[targets.length - 1]
    const mine = pm
    updateTargets([
      ...targets,
      refreshFace({
        ...EMPTY_LINE,
        key: `${lang}-${String(Date.now())}`,
        lang,
        pmId: last?.pmId ?? mine?.id ?? null,
        pmName: last?.pmName ?? mine?.title ?? null,
        unit: last?.unit ?? UNIT_CODE_WORD,
        basis: last?.basis ?? '250',
      }),
    ])
  }

  /**
   * 언어·PM 템플릿 적용 (팀장님 2026-11-26) — 출발어를 바꾸고, 도착어 줄은 템플릿 내용으로 **바꾼다**.
   * 물량·단가는 담지 않으므로 새 줄은 빈 칸(단위·기준은 지금 첫 줄 것, 없으면 단어수·250).
   */
  const applyTemplate = (t: LangTemplate) => {
    const first = targets[0]
    set('jobSlang', t.src)
    updateTargets(
      t.targets.map((x, i) =>
        refreshFace({
          ...EMPTY_LINE,
          key: `${x.lang}-${String(Date.now())}-${String(i)}`,
          lang: x.lang,
          pmId: x.pmId,
          pmName: x.pmName,
          unit: first?.unit ?? UNIT_CODE_WORD,
          basis: first?.basis ?? '250',
        }),
      ),
    )
  }
  // 템플릿 단추 이름의 고객사명.
  const projectRow = useProject(project?.id ?? null)
  const codeItems = useCodes().data?.items
  /*
   * MICE 프로젝트면 (프로젝트 상세 밖에서 열어 projectKind 를 모를 때도) 새 작업을 MICE 로 한 번 맞춘다 — 렌더 중에 한 번.
   * 프로젝트마다 한 번만 맞추므로, 그 뒤 업무 구분을 손으로 바꾸면 그대로 둔다.
   */
  const fetchedKind = projectRow.data ? kindOfField(projectRow.data.prjField, codeItems) : null
  const [kindSeeded, setKindSeeded] = useState<string | null>(job ? 'edit' : null)
  // 역할로 기본값이 정해진 사람은 프로젝트 분야로 바꾸지 않는다 (팀장님 2026-12-14 — 기본은 소속 역할).
  if (!job && !imcUser && !miceUser && (fetchedKind === 'mice' || fetchedKind === 'imc') && projectRow.data && kindSeeded !== projectRow.data.id && kindSeeded !== 'touched') {
    setKindSeeded(projectRow.data.id)
    const seeded = fetchedKind === 'mice' ? 'MICE' : 'IMC'
    if (isLinguistic(form.jobType)) {
      setForm((prev) => ({ ...prev, jobType: seeded, workCode: '기타', jobSdayTime: '', jobState: prev.jobState === JOB_STATE_WAITING ? JOB_STATE_IN_PROGRESS : prev.jobState }))
    }
  }
  /** 업무 구분이 작업 창 모양을 정한다 (팀장님 2026-12-14 — 토글): IMC 면 IMC 작업 창, MICE 면 MICE 작업 창. */
  const imc = form.jobType === 'IMC'
  const mice = form.jobType === 'MICE'
  const customerName = projectRow.data?.cusCodeName ?? job?.cusCodeName ?? null
  /** IMC 담당PM 목록 — 손대지 않은 새 작업은 프로젝트의 총괄PM 들(없으면 나). MICE 는 프로젝트 담당PM 들만. */
  const projectPms: PickerOption[] = (() => {
    const p = projectRow.data
    // MICE — 프로젝트의 담당PM 들만 (총괄PM 은 넣지 않음, 팀장님 2026-12-10). 담당PM 이 없으면 나.
    if (mice) {
      const extras = (p?.prjPmExtra ?? []).map((id, i) => ({ id, title: p?.prjPmExtraNames?.[i] ?? id }))
      return extras.length > 0 ? extras : pm ? [pm] : []
    }
    if (p?.prjPmId) {
      const all = [
        { id: p.prjPmId, title: p.prjPmName ?? p.prjPmId },
        ...(p.prjPmExtra ?? []).map((id, i) => ({ id, title: p.prjPmExtraNames?.[i] ?? id })),
      ]
      // MICE 프로젝트는 총괄PM 이 담당PM 에도 있을 수 있다 — 한 번만 (팀장님 2026-12-10).
      return all.filter((o, i) => all.findIndex((x) => x.id === o.id) === i)
    }
    return pm ? [pm] : []
  })()
  const pmList = jobPms ?? projectPms
  /** IMC 화면을 쓰는가 — IMC·MICE 사용자의 비언어 단건 작업 (MICE 는 2026-12-10 부터). */
  const imcForm = (imc || mice) && !isGroup
  /** MICE 작업 창 — IMC 창을 준용하되 과업 일자 상자·MICE 세부작업 시트가 다르다 (팀장님 2026-12-10). */
  const miceForm = imcForm && mice

  /*
   * 새 IMC 작업 (팀장님 2026-12-08):
   *  - 시작일·완료일 기본 = 프로젝트 시작일·완료일(날짜만 — 시간 칸은 공란이 기본, 2026-12-08). 프로젝트 정보가 오면 한 번만 채운다 —
   *    그 전에 날짜를 손댔으면 채우지 않는다.
   *  - 공급가/부가세 포함 토글은 사용자별로 기억(prefs.view.imcVat) — 새 창이 마지막 고른 값으로 열린다.
   *    기억한 값이 없으면 셋(매출액·액면 예산·실 예산) 모두 부가세 포함가가 기본 (팀장님 2026-12-08).
   *  이펙트 대신 렌더 중에 한 번 맞춘다(위 `set` 주석과 같은 이유).
   */
  const [periodSeeded, setPeriodSeeded] = useState<string | null>(job ? 'edit' : null)
  const seedProject = projectRow.data
  if (imcForm && !job && seedProject && periodSeeded !== seedProject.id && periodSeeded !== 'touched') {
    setPeriodSeeded(seedProject.id)
    if (periods.length === 1 && !periods[0]!.oneDay) {
      setPeriods([
        {
          start: seedProject.prjSday ? toDateInputValue(seedProject.prjSday) : periods[0]!.start,
          end: seedProject.prjEday ? toDateInputValue(seedProject.prjEday) : periods[0]!.end,
          oneDay: false,
        },
      ])
    }
    setForm((prev) => ({
      ...prev,
      ...(seedProject.prjSday
        ? { jobSday: toDateInputValue(seedProject.prjSday) }
        : {}),
      ...(seedProject.prjEday
        ? { jobEday: toDateInputValue(seedProject.prjEday) }
        : {}),
    }))
  }
  const myPrefs = useMyPmPrefs()
  const saveJobTimes = useSaveViewTimes('jobTimes')
  const saveImcVat = useSaveImcVat()
  const imcVatPref = myPrefs.data?.view?.imcVat
  // 새 작업만 기본값을 넣는다. 단추를 손으로 누른 뒤에는 그대로.
  const [vatTouched, setVatTouched] = useState(!!job || !!groupList)
  if (!vatTouched && imcForm && myPrefs.data) {
    // MICE 매출액은 늘 공급가가 기본 (팀장님 2026-12-24). IMC 는 기억한 값, 없으면 부가세 포함가 (2026-12-08).
    const want = miceForm ? false : (imcVatPref?.price ?? true)
    if (want !== vatIncl) setVatIncl(want)
  }
  const rememberImcVat = (patch: { price?: boolean; face?: boolean; real?: boolean; diff?: boolean }) => {
    if (imcForm) saveImcVat.mutate(patch)
  }

  const suggestedSum = computeSum(form)
  const targetsSubtotal = (() => {
    const plan = planJobs(targets, '0')
    return plan ? centsText(plan.subtotals.reduce((a, b) => a + b, 0n)) : null
  })()

  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => {
    setDirty(true)
    if (MONEY_KEYS.includes(key as string)) setMoneyTouched(true)
    // 통화를 손으로 고르면 국내 건으로 본다 (영세율은 [원화로 환산] 으로만 생긴다).
    if (key === 'coinCode') setZeroRated(false)
    setForm((prev) => {
      const next = { ...prev, [key]: value }
      /*
       * 합계를 아직 손대지 않았다면 자동으로 따라오게 한다.
       *
       * `useEffect` 로 하지 않는다. 이펙트로 만들면 렌더가 한 번 더 돌고, 그 사이 상태에서
       * 사용자가 타이핑하면 입력이 되돌아가는 종류의 버그가 생긴다. 계산은 원인이 되는
       * 입력이 바뀌는 그 자리에서 한 번만 하면 된다.
       *
       * 무엇이 계산을 촉발하는지도 업무 구분에서 갈린다. **다음 상태의 구분**으로 판단한다 —
       * `linguistic` 은 이 렌더 시점의 값이고, 구분 자체가 지금 바뀌는 중일 수 있다.
       *
       * 비언어 업무에서 합계는 사용자가 넣는 값이므로 따라올 것이 없다 — 아래 분기가 언어
       * 업무에만 있는 이유다. 전에는 환율이 촉발 목록에 있었지만 환율 입력란이 없어졌고,
       * 원화 금액은 이제 상태가 아니라 파생값이다(파일 머리말).
       */
      const nextLinguistic = isLinguistic(next.jobType)
      if (nextLinguistic && key === 'jobPriceDis') {
        next.jobPriceSum = computeSum(next) ?? ''
      } else if (!sumEdited && nextLinguistic && ['jobVolume', 'jobPrice'].includes(key)) {
        next.jobPriceSum = computeSum(next) ?? ''
      }
      /*
       * 통화를 바꾸면 환율을 **같이 정리한다.** 섞이면 조용히 틀리는 자리다.
       *
       * KRW 로 바꾸면 환율은 1 이다 — 원화 금액을 원화로 환산할 것이 없다. 외화로 바꾸면 환율을
       * 비운다, 즉 **미정산**으로 돌린다. 직전 통화의 환율을 남겨 두면 USD 로 정산된 행을 JPY 로
       * 바꿨을 때 USD 환율이 JPY 금액에 곱해진다 — 통화가 바뀌는 순간 이전 환율은 이 금액에
       * 대한 사실이 아니다.
       *
       * 합계는 건드리지 않는다. 통화를 고치는 흔한 이유는 **처음에 잘못 골랐다**는 것이고(금액은
       * 맞다), 그때 금액까지 환산해 버리면 고칠 수 없는 쪽이 망가진다. 환전은 금액을 바꾸는
       * 동작이고, 그건 드롭다운이 아니라 `convertToKrw` 버튼이 한다.
       */
      if (key === 'coinCode') {
        next.coinRate = (next.coinCode.trim().toUpperCase() || 'KRW') === 'KRW' ? '1' : ''
      }
      /*
       * 업무 구분을 바꾸면 **안 쓰는 쪽을 여기서 비운다.** 이펙트로 미루면 안 되는 자리다.
       *
       * 숨겨진 입력란의 값은 화면에 없어도 `form` 에 남아 있고, `onSubmit` 은 그 `form` 을 읽는다.
       * 이펙트는 렌더가 끝난 뒤에 돌므로, 구분을 바꾸고 바로 저장을 누르면 이미 보이지 않는
       * 출발어가 그대로 실려 나간다 — 그러면 서버가 400(업무 구분 불일치)으로 거절하거나, 더 나쁘게는
       * MICE 작업에 언어쌍이 붙은 상태로 남는다. 원인이 되는 입력이 바뀌는 그 자리에서 비우면
       * 중간 상태가 아예 존재하지 않는다.
       *
       * 비우는 쪽만 건드린다. MICE 로 바꿨다가 다시 언어로 되돌리면 출발어는 비어 있는데, 그게
       * 맞다 — 서버도 구분이 바뀔 때 반대쪽 상세 행을 지우므로, 되살아나는 것처럼 보이는 값이
       * 실제로는 저장되지 않은 값이 되는 상황을 만들지 않는다.
       *
       * 비언어로 바꿀 때 **물량·단가·할인도 같이 비운다.** 그 세 칸은 언어 상세 행의 컬럼이고
       * (db/012_job_pricing.sql), 서버는 구분이 바뀌면 그 행을 지운다. 즉 남겨 두면 화면에만
       * 있다가 저장과 함께 사라지는 값이 된다.
       *
       * **합계와 원화 합계는 비우지 않는다.** 그 둘은 구분과 무관하게 `job` 에 그대로 있고, 이
       * 동작이 레거시 정리를 무손실로 만드는 지점이다 — 한국어 → 한국어 / 1 단어 로 기록된 행을
       * MICE 로 바꾸면 가짜 언어쌍과 가짜 물량만 사라지고, 리포트가 읽는 금액은 손대지 않은
       * 상태로 남는다. 금액을 다시 타이핑하게 만들면 거기서 오타가 생긴다.
       */
      if (key === 'jobType') {
        if (nextLinguistic) next.jobCategory = ''
        else {
          next.jobSlang = ''
          next.jobElang = ''
          next.jobVolume = ''
          next.jobPrice = ''
          next.jobPriceDis = ''
        }
      }
      return next
    })
  }

  /** 업무 구분 토글 (팀장님 2026-12-14) — 구분을 바꾸고, 그 구분의 기본 작업 종류·진행 상태로 맞춘다. */
  const [stateTouched, setStateTouched] = useState(false)
  const changeJobType = (value: string) => {
    if (value === form.jobType) return
    setKindSeeded('touched')
    set('jobType', value)
    const ling = isLinguistic(value)
    setForm((prev) => ({
      ...prev,
      workCode: ling ? (prev.workCode === WORK_CODE_OTHER ? WORK_CODE_TRANSLATION : prev.workCode) : WORK_CODE_OTHER,
      // 진행 상태를 손으로 바꾸지 않았다면 구분의 기본값을 따라간다 (QA-03): 번역 = 대기, IMC·MICE = 진행.
      jobState: job || stateTouched ? prev.jobState : ling ? JOB_STATE_WAITING : JOB_STATE_IN_PROGRESS,
    }))
  }

  /**
   * 시작일·납기를 한 번에 넣는다 — 거꾸로 된 기간은 `alignPeriod` 가 맞춘다.
   *
   * 프로젝트 서식의 같은 이름 함수와 같은 이유다(그쪽 주석). 금액 계산을 거치지 않으므로
   * `set` 의 파생값 분기를 탈 일이 없고, 날짜 두 칸은 아무것도 촉발하지 않는다.
   */
  const setPeriod = (start: string, end: string, changed: 'start' | 'end') => {
    const next = alignPeriod(start, end, changed)
    setDirty(true)
    if (periodSeeded === null) setPeriodSeeded('touched')
    setForm((prev) => ({ ...prev, jobSday: next.start, jobEday: next.end }))
  }

  /** 자동 계산으로 되돌린다. 직접 고친 뒤 "원래 값이 뭐였지" 가 되는 경우가 실제로 많다. */
  const applySuggestion = () => {
    setDirty(true)
    setSumEdited(false)
    setMoneyTouched(true)
    setForm((prev) => ({ ...prev, jobPriceSum: suggestedSum ?? '' }))
  }

  const name = form.jobName.trim()
  const linesOk =
    !isLinguistic(form.jobType) ||
    (targets.length > 0 && targets.every((t) => t.lang) && planJobs(targets, form.jobPriceDis) !== null)
  // 비언어 그룹은 금액을 한 창에서 나눌 수 없다 — 금액을 고쳤으면 저장하지 않는다(작업별로).
  const canSave = name.length > 0 && !!project && !pending && linesOk && !(isGroup && !isLinguistic(form.jobType) && moneyTouched)

  /** 이 작업이 언어쌍을 가지는지. 입력란과 저장 본문이 모두 이 한 값에서 갈린다. */
  const linguistic = isLinguistic(form.jobType)

  /*
   * 여섯 칸('작업 종류'·'진행 상태'·'업무 구분'·'출발어'·'도착어'·'통화')은 '선택 없음' 을
   * 제공하지 않는다. 기본값이 이미 첫 항목이거나(작업 종류 `번역`, 진행 상태 `대기`, 업무 구분
   * `LINGUISTICS`, 통화 `KRW`) 비워 둘 이유가 없는 칸이고, 그 항목은 고를 일 없이 자리만
   * 차지하고 있었다.
   *
   * **통화는 비어도 고장나지 않는다** — 바로 아래 `coin` 이 빈 값을 `KRW` 로 읽고, 서버도
   * `COALESCE(coin_code, 'KRW')` 로 같게 읽는다(NeotmsMoney.ts 의 `krwAmount` 가 그 선택을
   * 명시해 두고 있다). 없애는 이유는 다르다: 빈 값은 `KRW` 와 효과가 완전히 같은데 화면에는
   * "통화 미지정" 으로 보인다. 같은 사실을 두 가지로 적는 선택지이고, 둘이 다르다고 믿게 만드는
   * 쪽이 비싸다.
   *
   * **출발어·도착어가 이 목록에 있는 것은 조심해서 읽어야 한다.** 언어를 비워 둔 작업은 수천 건
   * 있고 그 행들은 그대로 보존되어야 한다(db/011_job_types.sql 의 "금지하되 요구하지 않는다").
   * 그래서 신규 등록에서만 첫 언어가 기본값이 되고, 이미 비어 있는 행을 열면 '지정 없음' 이
   * 남는다 — 메모만 고치고 저장했는데 출발어가 생겨나는 일이 없게. 판단은 한 곳에서 한다.
   *
   * 업무 분류(JOBCAT)는 여기 없다. 비언어 작업에서도 필수가 아니고, 애초에 서버가 비워 보낼 수
   * 있는 유일한 코드 도메인이다(`codesToOptions` 주석의 마지막 문단).
   */
  const unsetWork = unsetPlaceholder(isEdit, form.workCode)
  const unsetState = unsetPlaceholder(isEdit, form.jobState)
  const unsetCoin = unsetPlaceholder(isEdit, form.coinCode)

  /* ------------------------------------------------------------------------ */
  /* 원화 환산 — 파일 머리말의 세 경우가 여기서 갈린다                           */
  /* ------------------------------------------------------------------------ */

  /** 통화 코드. 빈 값은 원화로 읽는다 — 서버의 `COALESCE(coin_code, 'KRW')` 와 같은 규칙이다. */
  const coin = form.coinCode.trim().toUpperCase() || 'KRW'
  const isKrw = coin === 'KRW'
  /** 환전된 환율. 있으면 그 자체가 "정산 끝" 이라는 뜻이다. */
  const storedRate = toDecimalInput(form.coinRate)
  /** 원화 금액이 **사실로 고정**되었는지. 아니면 시세에 따라 움직이는 값이다. */
  const settled = isKrw || storedRate !== null

  /**
   * 현 시세. 미정산 외화일 때만 쓰인다.
   *
   * 통화가 KRW 이면 훅이 `canConvert: false` 를 돌려주므로 호출을 조건부로 만들 필요가 없다 —
   * 애초에 훅은 조건부로 부를 수 없고(규칙), `useFxRates` 의 캐시는 이 모달의 수명과 무관하게
   * 5분이므로 모달을 여닫는 비용도 없다.
   */
  const fx = useFxRate(form.coinCode)

  /** 합계를 원화로 만드는 환율. `null` 은 "아직 알 수 없다" 이지 0 이 아니다. */
  const effectiveRate = isKrw ? '1' : settled ? storedRate : fx.rate

  /**
   * 원화 환산 합계. **이 화면이 저장하는 매출이고, 사람이 타이핑하지 않는다.**
   *
   * 다시 계산할지 말지가 `moneyTouched` 와 `settled` 에서 갈린다(위 자물쇠 주석). 그리고 시세를
   * 모를 때는 저장된 값을 그대로 쓴다 — 서버의 `COALESCE(sum * rate, ksum)` 과 **같은 선택**이고
   * (NeotmsMoney.ts), 그래야 수집기가 한 번도 돌지 않은 날에도 금액이 0 으로 꺼지지 않는다.
   */
  const product =
    effectiveRate !== null && (!settled || !isEdit || moneyTouched)
      ? decimalMultiply(form.jobPriceSum, effectiveRate)
      : null

  /**
   * 미정산 외화에서 **합계가 0 이면 환산 결과를 주장하지 않는다.** 서버의 `NULLIF(sum, 0)` 과
   * 같은 선택이다(NeotmsMoney.ts).
   *
   * 이 분기가 없으면 레거시 행 하나가 조용히 망가진다 — 원화 금액은 적혀 있는데 원통화 합계가
   * nvarchar `''` 에서 0 으로 들어온 행이다. 그 행은 db/014 의 백필이 환율을 못 박아 주지
   * 못한다(0 으로 나눌 수 없으니), 그래서 미정산으로 남고, `0 × 시세 = 0` 이 **이미 청구된
   * 원화 금액을 0 으로 덮어쓴다.** 목록은 서버가 막아 주지만 저장하는 건 이 화면이다.
   *
   * 정산된 행과 원화 행에는 이 보호를 걸지 않는다. 그쪽에서 합계 0 은 레거시 사고가 아니라
   * 사용자가 방금 입력한 값이고(무상 작업), 0 을 그대로 저장하는 것이 맞다.
   */
  const ksumBase =
    !settled && decimalCompare(toDecimalInput(form.jobPriceSum), '0') === 0
      ? toDecimalInput(form.jobPriceKsum)
      : (product ?? toDecimalInput(form.jobPriceKsum))

  /**
   * 부가세 포함 단가 (db/023) — 원화·과세 작업에서만. 작업마다 포함 총액을 공급가액·세액으로 나눈다
   * (여러 도착어면 작업마다 역산하고, 합계는 그 합 — 저장되는 작업별 값과 화면이 같게).
   */
  const inclOn = vatIncl && isKrw && !zeroRated
  const inclParts: { supply: bigint; vat: bigint }[] | null = (() => {
    if (!inclOn) return null
    if (linguistic) {
      const plan = planJobs(targets, form.jobPriceDis, toDecimalInput(form.jobPriceSum))
      return plan ? plan.sums.map((g) => splitInclusive(g)) : null
    }
    const g = toCents(form.jobPriceSum)
    return g === null ? null : [splitInclusive(g)]
  })()
  const inclSupplySum = inclParts ? inclParts.reduce((a, p) => a + p.supply, 0n) : null
  const inclVatSum = inclParts ? inclParts.reduce((a, p) => a + p.vat, 0n) : null
  /** 공급가액(원화). 포함 단가면 역산한 값. */
  const ksum = inclOn ? (inclSupplySum === null ? null : centsText(inclSupplySum)) : ksumBase

  /**
   * 환전하고 고정한다. **한 번의 `setForm` 으로 네 값을 같이 바꾼다.**
   *
   * 나눠 쓰면 중간 상태가 생긴다 — 통화만 KRW 가 되고 합계는 아직 USD 인 렌더가 한 번 존재하고,
   * 그 사이에 저장을 누르면 USD 금액이 원화로 기록된다. `set()` 을 네 번 부르는 것도 같은 문제다.
   *
   * `sumEdited` 를 참으로 올리는 것이 함께 필요하다. 합계는 이제 원화고 단가는 외화인데, 그
   * 플래그가 거짓이면 사용자가 물량을 고치는 순간 `물량 × 외화 단가` 가 원화 합계를 덮어쓴다.
   * 물량·단가·할인은 **그대로 남긴다** — 그 세 값은 "단어당 0.12 USD 로 합의했다" 는 기록이고,
   * 환전은 그 합의를 바꾸지 않는다. 그래서 환산 뒤에는 `물량 × 단가 ≠ 합계` 가 되고, 아래
   * 안내가 그 사실을 숨기지 않고 말한다.
   */
  /**
   * 환산 버튼을 누를 수 있는지.
   *
   * 시세가 있어도 환산할 금액이 없으면 눌러도 아무 일이 없다. 반응 없는 버튼은 고장으로 읽히므로,
   * 누를 수 없는 이유를 버튼이 비활성으로 먼저 말하게 한다.
   */
  const convertible = fx.canConvert && toDecimalInput(form.jobPriceSum) !== null

  const convertToKrw = () => {
    if (!convertible || fx.rate === null) return
    const converted = decimalMultiply(form.jobPriceSum, fx.rate)
    if (converted === null) return
    setDirty(true)
    setSumEdited(true)
    setMoneyTouched(true)
    setZeroRated(true)
    setForm((prev) => ({
      ...prev,
      coinCode: 'KRW',
      coinRate: '1',
      jobPriceSum: converted,
      jobPriceKsum: converted,
    }))
  }

  /* ------------------------------------------------------------------------ */
  /* 부가세 (팀장님 2026-11-30, db/017) — 공급가액 = 원화 합계(ksum), 세액은 원화 작업만  */
  /* ------------------------------------------------------------------------ */

  const vatApplies = isKrw && !zeroRated
  const supplyCents = toCents(ksum)
  const inclCents = toCents(inclInput)
  const inclSplit = inclCents !== null && inclCents > 0n ? splitInclusive(inclCents) : null
  const subtotalCents = toCents(targetsSubtotal)
  /** 포함금액이 언어별 합산보다 커서 할인이 음수가 되는 경우 — 할인은 바꾸지 않는다. */
  /** 세팅 금액을 폼 금액(할인·합계)의 단위로 — 포함 단가면 포함 금액 그대로, 아니면 공급가액. */
  const inclTarget = inclSplit === null ? null : inclOn ? inclCents : inclSplit.supply
  const inclTooBig = linguistic && inclTarget !== null && subtotalCents !== null && inclTarget > subtotalCents
  /**
   * 세액 합계. 포함금액 세팅과 맞으면 홈택스처럼 포함금액 − 공급가액, 수정 창에서 금액을 안 건드렸으면
   * 저장된 값, 아니면 공급가액의 10% 반올림.
   */
  const inclMatches = inclSplit !== null && supplyCents !== null && inclSplit.supply === supplyCents
  const storedVat =
    job && !moneyTouched
      ? groupList
        ? groupList.some((j) => toCents(j.jobPriceVat) !== null)
          ? groupList.reduce((a, j) => a + (toCents(j.jobPriceVat) ?? 0n), 0n)
          : null
        : toCents(job.jobPriceVat)
      : null
  const vatTotal: bigint | null = inclOn
    ? inclVatSum
    : !vatApplies || supplyCents === null
      ? null
      : inclSplit !== null && inclMatches
        ? inclSplit.vat
        : storedVat !== null
          ? storedVat
          : vatOf(supplyCents)
  const inclTotal = vatTotal !== null && supplyCents !== null ? supplyCents + vatTotal : null
  /** 포함금액 세팅이 지금 금액과 맞는지 (그 뒤에 금액을 또 고쳤으면 아니다). */
  function matchesInclusive(): boolean {
    if (inclSplit === null) return false
    if (inclOn) return inclCents !== null && inclTotal === inclCents
    return supplyCents !== null && inclSplit.supply === supplyCents
  }
  /** 저장할 세액 — 원화는 값, 영세율 원화는 0, 외화는 없음. */
  const vatToSave = (v: bigint | null | undefined): string | null =>
    vatApplies ? (v === null || v === undefined ? null : centsText(v)) : zeroRated ? '0' : null

  /** 부가세 포함금액을 넣으면 할인(언어 업무) 또는 합계(비언어)를 맞춘다. */
  const applyInclusive = (text: string, fresh = false) => {
    setInclInput(text)
    const key = linguistic ? 'jobPriceDis' : 'jobPriceSum'
    if (inclOrigin === null) setInclOrigin(form[key])
    const base = fresh ? form[key] : (inclBase ?? form[key])
    if (fresh) setInclBase(base)
    if (inclBase === null) setInclBase(base)
    const c = toCents(text)
    // 포함 단가면 폼 금액이 곧 포함 금액이다 — 나누지 않는다.
    const supply = c !== null && c > 0n ? (inclOn ? c : splitInclusive(c).supply) : null
    if (supply === null || (linguistic && (subtotalCents === null || supply > subtotalCents))) {
      // 맞출 수 없는 금액 — 치기 시작하기 전 값으로.
      if (form[key] !== base) set(key, base)
      return
    }
    set(key, centsText(linguistic ? subtotalCents! - supply : supply))
  }

  /**
   * 절사 (팀장님 2026-11-30): 지금 부가세 포함가에서 누른 자리와 그 아래를 0 으로 — 백 단위면 123,456 → 123,000,
   * 천 단위면 120,000, 만 단위면 100,000. 그 금액을 세팅 칸에 넣어 할인(비언어는 합계)을 맞춘다.
   */
  /** [초기화] — 세팅 칸을 비우고, 처음 쓰기 전의 할인(비언어는 합계)으로 되돌려 원래 총 합산 금액으로. */
  const resetInclusive = () => {
    const key = linguistic ? 'jobPriceDis' : 'jobPriceSum'
    if (inclOrigin !== null && form[key] !== inclOrigin) set(key, inclOrigin)
    setInclInput('')
    setInclBase(null)
    setInclOrigin(null)
  }

  const truncTo = (unit: bigint): string | null => {
    if (inclTotal === null) return null
    const won = inclTotal / 100n
    const cut = (won / (unit * 10n)) * unit * 10n
    return cut > 0n && cut !== won ? cut.toString() : null
  }

  /**
   * [공급가 ⇄ 부가세 포함] — 단가(비언어는 합계)를 어느 쪽으로 볼지. 숫자는 그대로 두고 뜻만 바꾼다. 기본은 공급가.
   * 언어 업무는 언어별 표의 단가 머리 칸에, 비언어는 합계 칸 머리에 (팀장님 2026-12-03). 켜면 모든 단가가
   * 부가세 포함 단가가 되고, 총 합산·공급가액·세액이 그 기준으로 다시 계산된다.
   */
  const changeVatIncl = (on: boolean) => {
    if (on === vatIncl) return
    setVatIncl(on)
    setVatTouched(true)
    // MICE 에서 고른 것은 기억하지 않는다 — IMC 의 기억값을 덮지 않게.
    if (!miceForm) rememberImcVat({ price: on })
    setDirty(true)
    setMoneyTouched(true)
    // 세팅 칸은 기준이 바뀌었으니 비운다(맞춘 할인·합계는 그대로).
    setInclInput('')
    setInclBase(null)
    setInclOrigin(null)
  }
  const vatBasisToggle =
    isKrw && !zeroRated ? (
      // 한 단추 전환 (팀장님 2026-12-03): 누르면 공급가 ⇄ 부가세 포함. 폭 고정 — 글자가 바뀌어도 크기 그대로.
      <button
        type="button"
        className={`${ui.vatBasisBtn} ${vatIncl ? ui.vatIncl : ui.vatSupply}`}
        aria-pressed={vatIncl}
        aria-label={`단가 기준: ${vatIncl ? '부가세 포함' : '공급가'} (눌러서 바꾸기)`}
        title={`지금: ${vatIncl ? '부가세 포함 금액으로 입력 — 공급가액·세액을 역산합니다' : '공급가로 입력'} · 누르면 ${vatIncl ? '공급가' : '부가세 포함'}로 바뀝니다`}
        disabled={pending}
        onClick={() => changeVatIncl(!vatIncl)}
      >
        <span className={ui.vatBasisIcon}>⇄</span>
        {vatIncl ? '부·포' : '공급가'}
      </button>
    ) : null

  const onSubmit = async () => {
    if (!project || name.length === 0) return
    // 선결제를 새로 고른 경우, 작업 금액(부가세 포함)이 잔액보다 크면 한 번 알린다 — 확인하면 연결은 된다.
    if (prepay && prepayTouched) {
      const amountCents = inclTotal ?? toCents(ksum) ?? 0n
      const notice = prepayShortNotice(prepay.balance, Number(amountCents) / 100)
      if (notice && !(await askConfirmText(notice, { title: '선결제 잔액 부족', confirmLabel: '그래도 연결', tone: 'warn' }))) return
    }
    if (linguistic) {
      await submitTargets()
      return
    }

    /*
     * 업무 구분에 맞는 쪽만 보낸다.
     *
     * 반대쪽을 `null` 로 보내도 서버는 무시한다(상세 테이블이 다르므로 그 컬럼이 아예 없다).
     * 그래도 보내지 않는 쪽이 낫다 — 요청 본문만 보고도 이 작업이 무엇인지 읽히고, 언젠가 서버가
     * 모르는 필드를 거절하게 되더라도 그대로 통한다.
     *
     * 물량·단위·단가·할인이 **언어 쪽에 함께 있는** 것이 이번 변경의 핵심이다. 그 네 값은
     * `job_detail_linguistic` 의 컬럼이고(db/012_job_pricing.sql), 비언어 작업에는 보낼 자리가
     * 없다 — 비언어 작업이 보내는 금액은 아래 `jobPriceSum`·`jobPriceKsum` 둘뿐이고, 그 둘은
     * 구분과 무관하게 `job` 에 있다.
     */
    const detail: Partial<JobUpdate> = linguistic
      ? {
          jobSlang: form.jobSlang.trim() || null,
          jobElang: form.jobElang.trim() || null,
          jobVolume: toDecimalInput(form.jobVolume),
          unitCode: form.unitCode.trim() || null,
          jobPrice: toDecimalInput(form.jobPrice),
          jobPriceDis: toDecimalInput(form.jobPriceDis),
        }
      : { jobCategory: form.jobCategory.trim() || null }

    const common: JobUpdate = {
      jobName: name,
      workCode: form.workCode.trim() || null,
      /*
       * The PM. An emptied picker sends `null`, and the server stores that as "no PM" rather than
       * falling back to the caller - the two emptinesses are different requests there.
       */
      jobPmId: pm?.id ?? null,
      jobType: form.jobType.trim() || null,
      ...detail,
      coinCode: form.coinCode.trim() || null,
      /*
       * 환율은 **정산 여부**로 결정된다. 사람이 적은 값을 그대로 보내던 자리다.
       *
       * 미정산 외화는 `null` 을 보낸다. 그 `null` 이 "이 금액은 아직 환전되지 않았으니 읽을 때마다
       * 현 시세로 계산하라" 는 지시이고(NeotmsMoney.ts 의 세 번째 경우), 여기서 대신 오늘 시세를
       * 숫자로 박아 보내면 **그 행은 정산된 것이 된다** — 환전하지도 않은 채권이 오늘 시세로
       * 영구히 굳고, 다음 주에 환율이 움직여도 리포트는 오늘 값을 계속 답한다.
       */
      coinRate: settled ? effectiveRate : null,
      // 포함 단가면 job_price_sum 도 공급가액 (포함 총액은 공급가액 + 세액).
      jobPriceSum: inclOn ? ksum : toDecimalInput(form.jobPriceSum),
      /*
       * 원화 금액은 폼 상태가 아니라 위에서 계산된 파생값을 보낸다.
       *
       * 미정산 행에서는 서버가 읽을 때마다 다시 계산하므로 이 값은 **시세를 모를 때의 대비책**일
       * 뿐이다. 그래도 보낸다 — 보내지 않으면 수집기가 아직 돌지 않은 통화에서 금액이 빈 값이 되고,
       * 그건 "조용한 분기" 로 보인다(db/004_rollup.sql 이 경고하는 실패 양상).
       */
      jobPriceKsum: ksum,
      jobPriceVat: vatToSave(vatTotal),
      jobPriceVatIncl: inclOn,
      jobSday: form.jobSday || null,
      jobSdayTime: form.jobSdayTime || null,
      jobEday: form.jobEday || null,
      jobEdayTime: form.jobEdayTime || null,
      jobState: form.jobState.trim() || null,
      jobMemo: form.jobMemo.trim() || null,
      ...prepayPart(),
      // IMC: 담당PM 여러 명(첫 사람이 대표) · 세부작업 (db/031).
      ...(imcForm
        ? {
            jobPmId: pmList[0]?.id ?? null,
            jobPmExtra: pmList.slice(1).map((o) => o.id),
            // MICE — 과업 일자 줄과, 작업 기간 = 가장 이른 시작일 · 가장 늦은 완료일 (db/041).
            ...(miceForm
              ? {
                  jobPeriods: periodsToSave(periods),
                  jobSday: periodSpan(periods)?.start ?? null,
                  jobEday: periodSpan(periods)?.end ?? null,
                }
              : {}),
            jobSubtasks: miceForm
              ? cleanMiceRows(finalizeMiceRows(subtasks, inclTotal, centsText))
              : subtasks
                  .filter((x) => !isBlankSubtask(x))
                  .map((x) => ({ ...x, major: x.major.trim(), minor: x.minor.trim(), face: toDecimalInput(x.face ?? ''), real: toDecimalInput(x.real ?? '') })),
          }
        : {}),
    }

    if (groupList) {
      // 비언어 그룹: 금액은 작업마다 다르므로 바꾼 공통 칸만 (금액을 고쳤으면 작업별로 — canSave 가 막는다).
      const changed = changedCommon()
      for (const j of groupList) {
        const input: JobUpdate = { ...changed, ...prepayPart(), ...(group && group !== j.jobGroup ? { jobGroup: group } : {}) }
        if (Object.keys(input).length > 0) await updateJob.mutateAsync({ id: j.id, input })
      }
      onSaved(`작업 그룹 ${groupList[0]?.jobGroup ?? ''} 의 작업 ${String(groupList.length)}건을 수정했습니다.`)
    } else if (job) {
      await updateJob.mutateAsync({ id: job.id, input: { ...common, ...(group && group !== job.jobGroup ? { jobGroup: group } : {}) } })
      onSaved(`${name} 작업을 수정했습니다.`)
    } else {
      const input: JobInput = { ...common, projectId: project.id, jobName: name, ...(group ? { jobGroup: group } : {}) }
      const created = await createJob.mutateAsync(input)
      onSaved(`${name} 작업을 등록했습니다. (코드: ${created.jobCode})`)
      onCreated?.([created.jobCode])
    }
    onClose()
  }

  /**
   * 입력한 합계가 `물량 × 단가 − 할인` 과 다른지. 다르면 그 사실을 숨기지 않고 보여 준다.
   *
   * **언어 업무에만 있는 비교다.** 비언어 업무의 합계는 계산 결과가 아니라 입력값이므로 견줄
   * 상대가 자기 자신이고, 전에 그 자리에 있던 `합계 × 환율` 비교는 원화 금액이 파생값이 된 지금
   * 구조적으로 어긋날 수 없다 — 경고로 둘 이유가 없어졌다.
   *
   * 환산 버튼을 누른 뒤에는 이 경고가 **거의 항상 켜진다.** 그게 맞다: 합계는 원화가 되었고
   * 단가는 외화로 남아 있으므로 둘은 정말로 더 이상 곱해서 맞지 않는다(`convertToKrw` 주석).
   */
  /**
   * 언어 작업 저장. 등록이면 도착어마다 작업 하나 — 언어별 값(도착어·담당PM·물량·기준·단가·
   * 가격 방식·금액)만 다르고 나머지는 같다. 할인은 언어별 합산 비율로 나눠 넣는다(끝수는 첫 작업).
   * 하나씩 차례로 만든다. 중간에 실패하면 이미 만든 작업을 알려 주고 멈춘다(만든 것은 남는다).
   */
  const submitTargets = async () => {
    if (!project) return
    const plan = planJobs(targets, form.jobPriceDis, toDecimalInput(form.jobPriceSum))
    if (!plan) return
    // 작업마다의 세액 — 합계가 위 세액 합계와 같게, 끝전은 첫 작업에서.
    const vats = vatApplies ? splitVat(plan.sums, vatTotal) : []
    const base = {
      jobName: name,
      workCode: form.workCode.trim() || null,
      jobType: form.jobType.trim() || null,
      jobSlang: form.jobSlang.trim() || null,
      coinCode: form.coinCode.trim() || null,
      coinRate: settled ? effectiveRate : null,
      jobSday: form.jobSday || null,
      jobSdayTime: form.jobSdayTime || null,
      jobEday: form.jobEday || null,
      jobEdayTime: form.jobEdayTime || null,
      jobState: form.jobState.trim() || null,
      jobMemo: form.jobMemo.trim() || null,
      ...prepayPart(),
    }
    const inputOf = (t: TargetLine, i: number): JobUpdate => {
      const sum = centsText(plan.sums[i]!)
      // 포함 단가: 이 작업의 포함 총액 → 공급가액(= 합계 = 원화)·세액.
      const part = inclOn ? inclParts?.[i] : undefined
      const money = part
        ? { jobPriceSum: centsText(part.supply), jobPriceKsum: centsText(part.supply), jobPriceVat: centsText(part.vat), jobPriceVatIncl: true }
        : {
            jobPriceSum: sum,
            // 수정 창에서 금액을 건드리지 않았으면 저장된 원화 값을 지킨다 (위 `ksum` 주석).
            jobPriceKsum: job && !moneyTouched ? ksum : effectiveRate !== null ? decimalMultiply(sum, effectiveRate) : null,
            jobPriceVat: vatToSave(vats[i]),
            jobPriceVatIncl: false,
          }
      return {
        ...base,
        jobPmId: t.pmId,
        jobElang: t.lang || null,
        jobVolume: toDecimalInput(t.face),
        jobRawVolume: toDecimalInput(t.rawVolume),
        jobBasis: t.basis || null,
        jobPriceMode: t.mode,
        unitCode: t.unit.trim() || null,
        jobPrice: t.mode === 'free' ? '0' : toDecimalInput(t.price),
        jobPriceDis: plan.discounts[i] === 0n ? null : centsText(plan.discounts[i]!),
        ...money,
      }
    }

    if (groupList) {
      await submitGroup(inputOf)
      return
    }
    if (job) {
      await updateJob.mutateAsync({ id: job.id, input: { ...inputOf(targets[0]!, 0), ...(group && group !== job.jobGroup ? { jobGroup: group } : {}) } })
      onSaved(`${name} 작업을 수정했습니다.`)
      onClose()
      return
    }
    const made: string[] = []
    // 첫 작업이 새 그룹 코드를 받으면 나머지도 그 코드로 (한 창 = 한 그룹, 팀장님 2026-11-25).
    let shared = group
    try {
      for (const [i, t] of targets.entries()) {
        const created = await createJob.mutateAsync({ ...inputOf(t, i), projectId: project.id, jobName: name, ...(shared ? { jobGroup: shared } : {}) } as JobInput)
        made.push(created.jobCode)
        if (!shared && created.jobGroup) {
          shared = created.jobGroup
          setGroup(shared)
        }
      }
    } catch (err) {
      if (made.length > 0) {
        // 만든 것까지는 남는다 — 무엇이 만들어졌는지 알려 주고, 나머지는 창에 남겨 다시 저장하게 한다.
        setTargets(targets.slice(made.length))
        onSaved(`${made.length}개 작업은 등록했습니다 (${made.join(', ')}). 나머지는 저장하지 못했습니다 — 창에서 다시 저장해 주세요.`)
      }
      throw err
    }
    onSaved(`${name} 작업 ${made.length}개를 등록했습니다. (${made.join(', ')})`)
    onCreated?.(made)
    onClose()
  }

  /**
   * 그룹 수정에서 바꾼 공통 칸 (팀장님 2026-11-30). 작업마다 다를 수 있는 작업명·날짜·상태·메모는 **바꿨을 때만**
   * 모든 작업에 보낸다 — 손대지 않은 칸까지 첫 작업 값으로 덮으면 작업마다 달랐던 값이 사라진다.
   */
  function changedCommon(): JobUpdate {
    const out: Record<string, string | null> = {}
    // 출발어는 줄마다 보낸다(언어별 설정 표) — 공통 칸에서 뺀다.
    const keys = ['jobName', 'workCode', 'jobType', 'jobCategory', 'jobSday', 'jobSdayTime', 'jobEday', 'jobEdayTime', 'jobState', 'jobMemo'] as const
    for (const k of keys) {
      if (form[k].trim() === initForm[k].trim()) continue
      out[k] = form[k].trim() || null
    }
    return out as unknown as JobUpdate
  }

  /**
   * 그룹 저장 — 줄(= 작업)마다 고친다. 금액을 건드리지 않았으면 금액 칸은 보내지 않아 작업마다 저장된 할인·합계·
   * 원화·세액이 그대로 남는다. 건드렸으면 등록창처럼 할인은 합산 비율로, 세액은 끝전을 첫 작업에 나눠 다시 낸다.
   */
  async function submitGroup(inputOf: (t: TargetLine, i: number) => JobUpdate) {
    if (!groupList) return
    const common = changedCommon()
    const done: string[] = []
    try {
      for (const [i, t] of targets.entries()) {
        const orig = groupList.find((j) => j.id === t.key)
        if (!orig) continue
        const full = inputOf(t, i)
        const input: JobUpdate = {
          ...common,
          ...prepayPart(),
          ...(t.pmId !== orig.jobPmId ? { jobPmId: t.pmId } : {}),
          ...((t.lang || null) !== (orig.jobElang || null) ? { jobElang: t.lang || null } : {}),
          // 출발어는 줄마다 — 바꾼 줄만 (팀장님 2026-11-30).
          ...((t.source || null) !== (orig.jobSlang || null) ? { jobSlang: t.source || null } : {}),
          ...(moneyTouched
            ? {
                jobVolume: full.jobVolume,
                jobRawVolume: full.jobRawVolume,
                jobBasis: full.jobBasis,
                jobPriceMode: full.jobPriceMode,
                unitCode: full.unitCode,
                jobPrice: full.jobPrice,
                jobPriceDis: full.jobPriceDis,
                jobPriceSum: full.jobPriceSum,
                jobPriceKsum: full.jobPriceKsum,
                jobPriceVat: full.jobPriceVat,
                jobPriceVatIncl: full.jobPriceVatIncl,
                coinCode: full.coinCode,
                coinRate: full.coinRate,
              }
            : {}),
          ...(group && group !== orig.jobGroup ? { jobGroup: group } : {}),
        }
        if (Object.keys(input).length > 0) await updateJob.mutateAsync({ id: orig.id, input })
        done.push(orig.jobCode)
      }
    } catch (err) {
      if (done.length > 0) onSaved(`${String(done.length)}건은 수정했습니다 (${done.join(', ')}). 나머지는 저장하지 못했습니다 — 다시 저장해 주세요.`)
      throw err
    }
    onSaved(`작업 그룹 ${groupList[0]?.jobGroup ?? ''} 의 작업 ${String(done.length)}건을 수정했습니다.`)
    onClose()
  }

  const differs =
    linguistic &&
    isEdit &&
    suggestedSum !== null &&
    toDecimalInput(form.jobPriceSum) !== null &&
    decimalSubtract(toDecimalInput(form.jobPriceSum), suggestedSum) !== '0.00'

  return (
    <Modal
      title={isGroup ? `작업 그룹 수정 — ${groupList?.[0]?.jobGroup ?? ''}` : isEdit ? '작업 수정' : '작업 등록'}
      onClose={onClose}
      isDirty={dirty && !pending}
      width={1040}
      footer={
        <>
          <button type="button" className={ui.btn} onClick={onClose} disabled={pending}>
            취소
          </button>
          <button
            type="button"
            className={`${ui.btn} ${ui.btnPrimary}`}
            onClick={() => {
              if (!project) {
                setNeedProject('프로젝트를 먼저 조회해서 선택해 주세요.')
                return
              }
              void onSubmit()
            }}
            // 프로젝트가 없을 때는 눌렀을 때 안내가 떠야 하므로 진짜 disabled 로 막지 않고 흐리게만 보인다.
            disabled={!canSave && !!project}
            aria-disabled={!canSave}
            style={!canSave ? { opacity: 0.5, cursor: 'not-allowed' } : undefined}
          >
            {pending ? '저장 중…' : '저장'}
          </button>
        </>
      }
    >
      <ErrorNotice error={createJob.error ?? updateJob.error} />
      <ErrorNotice error={needProject} onDone={() => setNeedProject(null)} />

      {isGroup ? (
        <p className={ui.hint}>
          작업 그룹 <strong>{groupList?.[0]?.jobGroup}</strong> 의 작업 {groupList?.length}건 ({groupList?.map((j) => j.jobCode).join(', ')}) — 언어별 설정의 한 줄이 작업 하나입니다.
          작업명·날짜·상태처럼 위의 공통 칸은 첫 작업 값으로 보이며, <b>바꾼 칸만</b> 그룹의 모든 작업에 저장합니다.
          {!linguistic ? ' 비언어 그룹의 금액은 그룹을 펼쳐 작업별로 수정해 주세요.' : ''}
        </p>
      ) : isEdit ? (
        <p className={ui.hint}>
          작업 코드 <strong>{job.jobCode}</strong> — 코드와 소속 프로젝트는 변경할 수 없습니다.
        </p>
      ) : null}

      <div className={ui.formGrid}>
        {/* 업무 구분 토글(언어 및 통번역 / MICE / IMC)을 프로젝트 왼쪽에 (팀장님 2026-12-14). 기본값은 사용자 역할. */}
        {/* 두 이름표는 같은 높이(위 맞춤), 토글은 오른쪽 프로젝트 칸 상자의 상하 가운데 (팀장님 2026-12-14). */}
        <div className={ui.fieldWide} style={{ display: 'grid', gridTemplateColumns: 'max-content minmax(0, 1fr)', gap: 14, alignItems: 'stretch' }}>
          <div className={ui.field}>
            <span className={ui.label}>업무 구분</span>
            <div style={{ flex: 1, display: 'flex', alignItems: 'center' }}>
            <span className={ui.jobTabs} style={{ whiteSpace: 'nowrap' }} role="group" aria-label="업무 구분">
              {JOB_TYPE_TOGGLE.map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  className={`${ui.jobTab} ${form.jobType === value ? ui.jobTabOn : ''}`}
                  aria-pressed={form.jobType === value}
                  disabled={pending || isGroup}
                  title={isGroup ? '작업 그룹은 업무 구분을 바꿀 수 없습니다' : undefined}
                  onClick={() => changeJobType(value)}
                >
                  {label}
                </button>
              ))}
            </span>
            </div>
          </div>
          <div>
          {/* 수정·고정 상태에서는 선택란을 그리지 않는다. 위 `project` 주석 참고. */}
          {isEdit || fixedProject ? (
            <div className={ui.field}>
              <span className={ui.label}>프로젝트</span>
              <div className={ui.pickerSelected}>
                <span className={ui.pickerSelectedText}>
                  <span className={ui.pickerItemTitle}>{project?.title ?? '-'}</span>
                  {project?.subtitle ? (
                    <span className={ui.pickerItemSub}>{project.subtitle}</span>
                  ) : null}
                </span>
              </div>
            </div>
          ) : (
            <ProjectPicker
              value={project}
              onChange={(option) => {
                setDirty(true)
                setProject(option)
              }}
              required
              disabled={pending}
            />
          )}
          </div>
        </div>




        {/* 작업명(절반) · 작업 종류 · 진행 상태 · 작업 그룹 — 한 줄 (업무 구분은 2026-12-14 부터 프로젝트 왼쪽 토글). */}
        {/* 작업명 폭 = 아래 시작일 칸(날짜+시간)과 같은 절반 — 오른쪽 끝을 맞춘다 (팀장님 2026-11-26). datePair 의 gap 14px 의 절반을 뺀다. */}
        <div className={ui.formRow} style={{ gridTemplateColumns: 'calc(50% - 7px) repeat(3, minmax(0, 1fr))' }}>
          <div className={ui.field}>
            <label className={`${ui.label} ${ui.required}`} htmlFor="job-name">
              작업명
            </label>
            <input
              id="job-name"
              className={ui.input}
              value={form.jobName}
              onChange={(e) => set('jobName', e.target.value)}
              required
            />
          </div>
          {imcForm ? (
            <div className={ui.field}>
              <label className={ui.label} htmlFor="job-category">
                업무 분류
              </label>
              <CodeSelect
                id="job-category"
                domain={CODE_DOMAIN.JOBCAT}
                only={jobCategoriesFor(mice)}
                value={form.jobCategory}
                onChange={(v) => set('jobCategory', v)}
              />
            </div>
          ) : (
          <div className={ui.field}>
            <label className={ui.label} htmlFor="job-work">
              작업 종류
            </label>
            {/*
             * `sys_code` 에서 온다. 전에는 이 파일에 하드코딩된 `WORK_CODES` 를 썼고, 그 목록이
             * DB 의 코드 테이블과 어긋나면 고를 수는 있지만 저장은 23503 으로 거절되는 선택지가
             * 되었다 — `job.work_code` 가 `sys_code (code)` 를 참조하는 외래키다.
             */}
            <CodeSelect
              id="job-work"
              domain={CODE_DOMAIN.WORK}
              value={form.workCode}
              onChange={(v) => set('workCode', v)}
              placeholder={unsetWork}
            />
          </div>
          )}
          <div className={ui.field}>
            <label className={ui.label} htmlFor="job-state">
              진행 상태
            </label>
            <select
              id="job-state"
              className={ui.select}
              value={form.jobState}
              onChange={(e) => {
                setStateTouched(true)
                set('jobState', e.target.value)
              }}
            >
              {unsetState ? <option value="">{unsetState}</option> : null}
              {codeOptions(JOB_STATES, form.jobState).map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
          {/*
           * 작업 그룹 (팀장님 2026-11-25) — 직접 쓸 수 없다. 새 코드(예정)이거나, 같은 프로젝트에 이미
           * 있는 그룹 중 하나. 이 창에서 만드는 작업(도착어마다)은 모두 같은 코드를 받는다.
           */}
          <div className={ui.field}>
            <label className={ui.label} htmlFor="job-group">
              작업 그룹
            </label>
            <select id="job-group" className={ui.select} value={group} onChange={(e) => { setDirty(true); setGroup(e.target.value) }} disabled={pending || !project}>
              {job ? null : <option value="">{peek.data?.code ? `${peek.data.code} (새 그룹)` : '새 그룹'}</option>}
              {groupChoices.map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/*
         * The job's own PM, which may differ from the project's - the whole reason the field is
         * here. One project routinely runs with its work split between two of them, and until this
         * picker existed the column was written only by the server's own default.
         */}
        {/* 언어 작업의 담당 PM 은 언어별 설정 표에서 줄마다 정한다. */}
        {linguistic ? null : imcForm ? (
          // 담당 PM — 한 줄 전체를 쓰고 고른 PM 은 입력칸 오른쪽에 (팀장님 2026-12-08)
          <div className={ui.fieldWide}>
            <MultiStaffPicker
              attribute={PM_ATTRIBUTE}
              id="job-pm"
              filter={mice ? (row) => row.roleName === MICE_ROLE_NAME : undefined}
              label="담당 PM"
              labelNote="*단일 또는 다수 선택 가능"
              chipsBeside
              value={pmList}
              onChange={(next) => {
                setDirty(true)
                setJobPms(next)
              }}
              disabled={pending}
            />
          </div>
        ) : (
          <div className={ui.field}>
            <StaffPicker
              attribute={PM_ATTRIBUTE}
              id="job-pm"
              label="담당 PM"
              value={pm}
              onChange={(option) => {
                setDirty(true)
                setPm(option)
              }}
              disabled={pending}
            />
          </div>
        )}

        {/*
         * 업무 구분. 아래 두 칸이 무엇이 될지를 이 값이 결정한다.
         *
         * 언어쌍 입력란 위에 두는 것은 순서 이상의 의미가 있다 — 담당자는 작업을 등록할 때 그것이
         * 번역인지 행사인지부터 알고 있고, 그걸 먼저 고르게 하면 쓰지 않을 칸을 보지 않는다.
         * MICE 작업을 출발어·도착어를 비워 둔 번역 작업으로 기록하던 것이 이 변경 전의 방식이었고,
         * 그렇게 들어간 행은 '담당자가 언어를 안 적은 번역 작업' 과 구별되지 않았다.
         */}

        {/* 시작일 · 납기 — 언어 칸 위로 (팀장님 2026-11-25). MICE 는 과업 일자 상자 (2026-12-10). */}
        {miceForm ? (
          <JobPeriodsBox
            lines={periods}
            onChange={(next) => {
              setDirty(true)
              if (periodSeeded === null) setPeriodSeeded('touched')
              setPeriods(next)
            }}
            disabled={pending}
          />
        ) : (
        <div className={ui.datePair}>
          <DateField
            id="job-sday"
            label="시작일"
            value={form.jobSday}
            onChange={(v) => setPeriod(v, form.jobEday, 'start')}
            disabled={pending}
            time={{
              value: form.jobSdayTime,
              onChange: (v) => set('jobSdayTime', v),
              ariaLabel: '시작 시각',
              presets: myPrefs.data?.view?.jobTimes,
              onPresetsChange: (next) => saveJobTimes.mutate(next),
            }}
          />

          <DateField
            id="job-eday"
            label={imcForm ? '완료일' : '납기'}
            value={form.jobEday}
            onChange={(v) => setPeriod(form.jobSday, v, 'end')}
            disabled={pending}
            time={{
              value: form.jobEdayTime,
              onChange: (v) => set('jobEdayTime', v),
              ariaLabel: imcForm ? '완료 시각' : '납기 시각',
              presets: myPrefs.data?.view?.jobTimes,
              onPresetsChange: (next) => saveJobTimes.mutate(next),
            }}
          />
        </div>
        )}

        {/*
         * 언어쌍, 혹은 업무 분류. 둘 중 하나만 그린다.
         *
         * 언어쌍은 자유 입력이었고, 그래서 **어떤 값도 저장되지 않았다.** `job_slang`·`job_elang` 은
         * `sys_code (code)` 를 참조하는 언어 컬럼이다. 입력란에 "한국어" 라는 placeholder 를 띄워
         * 두고 그대로 받았으니, 코드 테이블이 비어 있던 동안에는 작업 등록 자체가 불가능했다.
         * 리포트의 언어쌍별 집계가 이 값으로 묶이므로 드롭다운이 된 것은 집계 품질에도 직접 영향이
         * 있다 — 자유 입력에서는 '영어' 와 '영어 ' 와 'English' 가 서로 다른 언어쌍이 된다.
         *
         * DB 쪽에서는 **어느 쪽도 필수가 아니다.** 언어를 비워 둔 작업이 이미 수천 건 있고, 업무
         * 분류를 아직 모르는 MICE 작업도 저장될 수 있어야 한다 — 제약은 "틀린 조합을 금지" 할 뿐
         * "값을 요구" 하지 않는다(db/011_job_types.sql).
         *
         * 그 사실과 '선택 없음' 을 없앤 것은 서로 어긋나지 않는다. 화면이 거절하는 것이 아니라,
         * **신규 등록의 기본값을 빈 값에서 첫 언어로 옮긴 것**이다. 이미 비어 있는 행을 열면 그
         * 칸은 '지정 없음' 으로 남는다 — 저장되어 있는 사실을 화면이 바꾸지 않는다.
         */}
        {linguistic && isGroup ? null : linguistic ? (
          <LanguagePickers
            source={form.jobSlang}
            onSource={(v) => set('jobSlang', v)}
            sourcePlaceholder={unsetPlaceholder(isEdit, form.jobSlang) ?? undefined}
            onAddTarget={isEdit ? undefined : addTarget}
            disabled={pending}
          />
        ) : imcForm ? null : (
          <div className={ui.field}>
            <label className={ui.label} htmlFor="job-category">
              업무 분류
            </label>
            <CodeSelect
              id="job-category"
              domain={CODE_DOMAIN.JOBCAT}
              value={form.jobCategory}
              onChange={(v) => set('jobCategory', v)}
            />
          </div>
        )}

        {/*
         * 물량·단위·단가·할인 — **언어 업무에만 그린다.**
         *
         * 네 칸 모두 `job_detail_linguistic` 의 컬럼이다(db/012_job_pricing.sql). MICE·IMC 작업은
         * 단어나 시간으로 팔지 않으므로 곱할 물량이 없고, 아래 합계 칸에 금액을 직접 넣는다.
         *
         * 레거시에서는 이 칸들을 숨길 수 없었기 때문에 비언어 작업도 물량 1 / 단가 = 전체 금액으로
         * 적어 넣었고, 그 행은 "1 단어 번역" 과 생긴 것이 같아졌다. 칸을 없애는 것이 그 관행을
         * 없애는 유일한 방법이다 — 비워 두라고 안내하는 것으로는 안 된다.
         */}
        {/* 언어·PM 템플릿 — 바로가기와 언어별 설정 사이 (팀장님 2026-11-26). 등록 창에만. */}
        {linguistic && !isEdit ? (
          <LangTemplates source={form.jobSlang} targets={targets} customer={customerName} onApply={applyTemplate} disabled={pending} />
        ) : null}

        {/* 언어별 설정 표 (팀장님 2026-11-25). 할인·총 합산은 아래 금액 줄로. */}
        {linguistic ? (
          <TargetTable
            lines={targets}
            onChange={updateTargets}
            coin={form.coinCode}
            editMode={isEdit}
            perSource={isGroup}
            vatIncl={inclOn}
            priceToggle={vatBasisToggle}
            langPlaceholder={unsetPlaceholder(isEdit, form.jobElang)}
            disabled={pending}
          />
        ) : null}

        {/*
         * 할인금액 · 총 합산 · 통화 · 환율(외화) 또는 부가세 포함금액 세팅(원화) — 한 줄.
         * 그 아래 줄: 공급가액 · 세액 · 부가세 포함가 (팀장님 2026-11-30).
         */}
        <div className={ui.formRow} style={{ gridTemplateColumns: linguistic ? '1fr 1fr 0.8fr 1.4fr' : '1fr 0.8fr 1.4fr' }}>
          {linguistic ? (
            <>
              <div className={ui.field}>
                <label className={ui.label} htmlFor="job-dis">
                  할인금액 ({form.coinCode || 'KRW'})
                </label>
                <NumberInput
                  id="job-dis"
                  className={ui.discountInput}
                  // 끝의 .00 은 보이지 않게 (팀장님 2026-12-01).
                  value={form.jobPriceDis.replace(/\.0+$/, '')}
                  onValueChange={(v) => set('jobPriceDis', v)}
                />
                <span className={ui.hint}>{isEdit || targets.length < 2 ? '합계에서 빼는 금액입니다.' : '전체에서 빼는 금액입니다. 저장할 때 언어별 합산 비율로 나눠 넣습니다.'}</span>
              </div>
              <div className={ui.field}>
                {/* 공급가 ⇄ 부가세 포함 전환은 위 표의 단가 머리 칸으로 옮겼다 (팀장님 2026-12-03). */}
                <label className={ui.label} htmlFor="job-sum">
                  총 합산 금액 ({form.coinCode || 'KRW'}{inclOn ? ', 부·포' : ''})
                </label>
                <output id="job-sum" className={`${ui.input} ${ui.inputNum} ${ui.tgTotal}`}>
                  {formatMoney(toDecimalInput(form.jobPriceSum))}
                </output>
                <span className={ui.hint}>
                  언어별 합산 {formatMoney(targetsSubtotal)} − 할인 {formatMoney(toDecimalInput(form.jobPriceDis) ?? '0')}
                </span>
              </div>
            </>
          ) : (
            <div className={ui.field}>
              <div className={ui.inclLabelRow}>
                <label className={ui.label} htmlFor="job-sum">
                  {imcForm ? '매출액' : '합계'} ({form.coinCode || '외화'}{inclOn ? ', 부·포' : ''})
                </label>
                {vatBasisToggle}
              </div>
              <NumberInput
                id="job-sum"
                readOnly={form.jobType === JOB_TYPE_LINGUISTIC}
                value={form.jobPriceSum}
                onValueChange={(v) => {
                  if (linguistic) setSumEdited(true)
                  set('jobPriceSum', v)
                }}
              />
              {linguistic ? null : (
                <span className={ui.hint}>
                  {inclOn
                    ? '부가세 포함 전체 금액을 넣습니다. 공급가액·세액은 아래에 역산됩니다.'
                    : '물량·단가 없이 전체 금액을 직접 넣습니다. 원화 환산 합계는 환율을 곱해 따라옵니다.'}
                </span>
              )}
            </div>
          )}
          <div className={ui.field}>
            <label className={ui.label} htmlFor="job-coin">
              통화
            </label>
            <select
              id="job-coin"
              className={ui.select}
              value={form.coinCode}
              onChange={(e) => set('coinCode', e.target.value)}
            >
              {unsetCoin ? <option value="">{unsetCoin}</option> : null}
              {codeOptions(COIN_CODES, form.coinCode).map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
          {isKrw && imcForm ? null : isKrw ? (
            // 원화면 환율 칸 대신 '부가세 포함금액 세팅' (팀장님 2026-11-30).
            // IMC 작업 창에는 두지 않는다 — 매출액 칸의 부·포 토글로 충분 (팀장님 2026-12-09).
            <div className={ui.field}>
              {/* 제목 오른쪽 끝에 절사 [백][천][만] (팀장님 2026-12-01). */}
              <div className={ui.inclLabelRow}>
                <label className={ui.label} htmlFor="job-incl">
                  부가세 포함금액 세팅
                </label>
                {zeroRated ? null : (
                  <span className={ui.truncRow}>
                    <span className={ui.truncLabel}>절사</span>
                    {([['백', 100n], ['천', 1000n], ['만', 10000n]] as const).map(([label, unit]) => {
                      const cut = truncTo(unit)
                      return (
                        <button
                          key={label}
                          type="button"
                          className={ui.truncBtn}
                          disabled={pending || cut === null}
                          title={cut ? `부가세 포함가를 ${formatMoney(cut)} 으로` : `${label} 단위 아래가 이미 0 입니다`}
                          onClick={() => cut && applyInclusive(cut, true)}
                        >
                          {label}
                        </button>
                      )
                    })}
                  </span>
                )}
              </div>
              {zeroRated ? (
                <span className={ui.hint}>외화에서 원화로 환산한 작업입니다 — 영세율이라 세액이 없습니다.</span>
              ) : (
                <>
                  <div className={ui.inclInputRow}>
                  <NumberInput
                    id="job-incl"
                    value={inclInput}
                    // 비어 있으면 지금 부가세 포함가(공급가액 + 세액)를 회색으로 (팀장님 2026-11-30).
                    placeholder={inclTotal !== null ? formatMoney(centsText(inclTotal)) : '부가세 포함 금액'}
                    onValueChange={applyInclusive}
                    onFocus={() => setInclBase(null)}
                    disabled={pending}
                  />
                  {/* [초기화] — 원래의 총 합산 금액으로 (팀장님 2026-12-01). */}
                  <button
                    type="button"
                    className={`${ui.btn} ${ui.btnGhost} ${ui.btnSm}`}
                    onClick={resetInclusive}
                    disabled={pending || (inclOrigin === null && inclInput === '')}
                    title="세팅 칸을 비우고 원래의 총 합산 금액으로 되돌립니다"
                  >
                    초기화
                  </button>
                  </div>
                  <span className={inclTooBig ? ui.hintWarn : ui.hint}>
                    {inclSplit === null
                      ? linguistic
                        ? '넣으면 부가세 포함가가 이 금액이 되도록 할인금액을 맞춥니다.'
                        : '넣으면 부가세 포함가가 이 금액이 되도록 합계를 맞춥니다.'
                      : inclTooBig
                        ? `언어별 합산(${formatMoney(targetsSubtotal)})보다 큰 금액입니다 — 할인을 바꾸지 않았습니다.`
                        : matchesInclusive()
                          ? `공급가액 ${formatMoney(centsText(inclOn && supplyCents !== null ? supplyCents : inclSplit.supply))} + 세액 ${formatMoney(centsText(inclOn && vatTotal !== null ? vatTotal : inclSplit.vat))} (홈택스 방식)`
                          : '그 뒤에 금액이 바뀌어 지금 부가세 포함가와 다릅니다.'}
                  </span>
                </>
              )}
            </div>
          ) : (
          <div className={ui.field}>
            <span className={ui.label}>환율{fx.isFixed && !settled ? ' (지정 환율)' : ''}</span>
            {settled ? (
              <>
                <output className={ui.hint} htmlFor="job-coin">
                  1 {coin} = <strong>{formatMoney(storedRate)}</strong> KRW
                </output>
                <span className={ui.hint}>
                  이미 원화로 환산된 건입니다. 이 환율과 아래 원화 금액은 그대로 보존합니다.
                </span>
              </>
            ) : linguistic && (!isEdit || isGroup) ? (
              // 여러 언어를 한 번에 만들 때는 환산하지 않는다 — 합계만 원화로 바뀌고 언어별 단가는 외화로
              // 남아 어긋난다. 저장한 뒤 작업 수정에서 작업마다 환산한다.
              <span className={ui.hint}>
                {fx.isLoading ? '시세를 읽고 있습니다…' : fx.rate ? `현 시세 1 ${coin} = ${formatMoney(fx.rate)} KRW 기준. 원화 환산은 저장 뒤 작업 수정에서 합니다.` : '원화 환산은 저장 뒤 작업 수정에서 합니다.'}
              </span>
            ) : (
              <>
                <button
                  type="button"
                  className={`${ui.btn} ${ui.btnSm}`}
                  onClick={convertToKrw}
                  disabled={!convertible || pending}
                >
                  원화로 환산
                </button>
                {/*
                 * 누를 수 없을 때 **왜 없는지**를 쓴다. 이유가 셋이고 전부 오류가 아니다 —
                 * 시세를 읽는 중, 수집기가 아직 그 통화를 받아 오지 못함, 환산할 금액이 없음.
                 * "환산할 수 없습니다" 한 줄로 뭉치면 담당자는 셋 중 무엇인지 알 수 없고,
                 * 그중 둘은 기다리면 해결되는 것인데 고장으로 보고된다.
                 */}
                <span className={fx.canConvert ? ui.hint : ui.hintWarn}>
                  {fx.isLoading
                    ? '시세를 읽고 있습니다…'
                    : !fx.canConvert
                      ? `${coin} 시세가 아직 수집되지 않아 환산할 수 없습니다. 금액은 ${coin} 기준으로 그대로 저장됩니다.`
                      : toDecimalInput(form.jobPriceSum) === null
                        ? '환산할 합계를 먼저 입력하세요.'
                        : `현 시세 1 ${coin} = ${formatMoney(fx.rate)} KRW 기준`}
                </span>
              </>
            )}
          </div>
          )}
        </div>

        <div className={ui.formRow} style={{ gridTemplateColumns: '1fr 1fr 1fr' }}>
          <div className={ui.field}>
            <label className={ui.label} htmlFor="job-ksum">
              공급가액
            </label>
            <input
              id="job-ksum"
              className={`${ui.input} ${ui.inputNum}`}
              value={formatMoney(ksum)}
              readOnly
            />
            <span className={ui.hint}>
              {inclOn ? '부가세 포함 금액 ÷ 1.1 (원 미만 반올림, 작업마다). ' : ''}원화 기준이며, 리포트의 매출은 이 값의 합입니다.
              {settled ? null : effectiveRate === null ? null : (
                <>
                  {' '}
                  합계 × {formatMoney(effectiveRate)}
                  {fx.effectiveDate ? ` (${formatDate(fx.effectiveDate)} 기준)` : ''}
                </>
              )}
            </span>
          </div>
          <div className={ui.field}>
            <label className={ui.label} htmlFor="job-vat">
              세액
            </label>
            <input
              id="job-vat"
              className={`${ui.input} ${ui.inputNum}`}
              value={vatTotal === null ? '' : formatMoney(centsText(vatTotal))}
              placeholder={vatApplies ? '' : '영세율 — 없음'}
              readOnly
            />
            <span className={ui.hint}>
              {inclOn
                ? '부가세 포함 금액 − 공급가액 (홈택스 방식)'
                : vatApplies
                  ? '공급가액의 10% (원 미만 반올림)'
                  : '원화가 아닌(또는 외화에서 환산한) 작업은 영세율입니다.'}
            </span>
          </div>
          <div className={ui.field}>
            <label className={ui.label} htmlFor="job-incl-total">
              부가세 포함가
            </label>
            <input
              id="job-incl-total"
              className={`${ui.input} ${ui.inputNum}`}
              value={inclTotal === null ? '' : formatMoney(centsText(inclTotal))}
              placeholder={vatApplies ? '' : '영세율 — 없음'}
              readOnly
            />
            <span className={ui.hint}>공급가액 + 세액</span>
          </div>
        </div>

        {/* IMC 세부작업 — 공급가액 줄과 선결제 소진 사이 (팀장님 2026-12-07). MICE 는 MICE 세부작업 시트 (2026-12-10). */}
        {miceForm ? (
          <MiceSubtaskSheet
            rows={subtasks}
            salesIncl={inclTotal}
            onChange={(next) => {
              setDirty(true)
              setSubtasks(next)
            }}
            disabled={pending}
          />
        ) : imcForm ? (
          <SubtaskEditor
            rows={subtasks}
            onChange={(next) => {
              setDirty(true)
              setSubtasks(next)
            }}
            salesSupply={toCents(ksum)}
            salesIncl={inclTotal}
            disabled={pending}
            faceDefault={!job && (imcVatPref?.face ?? true)}
            realDefault={!job && (imcVatPref?.real ?? true)}
            diffDefault={imcVatPref?.diff ?? true}
            onPref={rememberImcVat}
            moreMajors={projectSubNames.majors}
            moreMinors={projectSubNames.minors}
          />
        ) : null}

        {/* 선결제 소진 (팀장님 2026-11-30) — 해당 없음 / [선결제 선택]. */}
        <div className={ui.fieldWide}>
          <PrepayField value={prepay} onChange={setPrepay} disabled={pending} mixed={prepayMixed && !prepayTouched} />
        </div>

        <div className={ui.fieldWide}>
          <label className={ui.label} htmlFor="job-memo">
            비고
          </label>
          <textarea
            id="job-memo"
            className={ui.textarea}
            rows={2}
            value={form.jobMemo}
            onChange={(e) => set('jobMemo', e.target.value)}
          />
        </div>
      </div>

      {/*
       * 미정산 외화라는 사실을 저장 전에 말한다.
       *
       * 담당자가 보고 있는 원화 금액은 **지금 시세로 계산된 값**이고, 다음 주에 같은 작업을 열면
       * 다른 숫자가 보인다. 그걸 말하지 않으면 그 차이가 버그로 보고된다 — 아무도 금액을 고치지
       * 않았는데 금액이 달라졌으니, 그렇게 보이는 것이 당연하다.
       *
       * 고정하고 싶으면 방법도 같은 화면에 있다: 위 환산 버튼이 그 동작이다.
       */}
      {!settled && effectiveRate !== null ? (
        <InfoNotice>
          표시된 원화 환산 값은 현 시점의 환율(지정 환율이 있으면 지정 환율)이 적용된 값이며, 추후 환율에 따라 변동이 생길 수
          있습니다. 금액을 고정하려면 <strong>원화로 환산</strong>을 누르세요.
        </InfoNotice>
      ) : null}

      {/*
       * 계산값과 입력값이 다르면 그 사실을 말한다.
       *
       * 조용히 두면 두 가지 실수가 똑같이 보인다 — 의도한 조정과 오타. 조정은 정당하므로 막지
       * 않고, 대신 계산값을 함께 보여 주고 되돌릴 버튼을 준다.
       */}
      {differs ? (
        <InfoNotice>
          입력한 합계가 <strong>물량 × 단가 − 할인</strong> 계산값({formatMoney(suggestedSum)}{' '}
          {form.coinCode})과 다릅니다. 의도한 조정이면 그대로 저장하세요.{' '}
          <button type="button" className={ui.btnLink} onClick={applySuggestion}>
            계산값으로 되돌리기
          </button>
        </InfoNotice>
      ) : null}
    </Modal>
  )
}
