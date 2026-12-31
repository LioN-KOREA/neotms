import { useState } from 'react'
import { useNavigate } from 'react-router'
import { useQueryClient } from '@tanstack/react-query'
import { assignSalesSheet, type SalesSheetMode } from '@/apis/neotms.api'
import { SalesSheetAssignModal } from './SalesSheetAssignModal'
import { useAddCustomerContact, useCreateProject, useUpdateProject } from '@/apis/queries/neotms.mutation'
import {
  CODE_DOMAIN,
  codeOptions,
  COIN_CODES,
  MONEY_STATE_UNPAID,
  PROJECT_MONEY_STATES,
  PROJECT_STATE_ACTIVE,
  PROJECT_STATE_QUOTE,
  projectStatesFor,
  unsetPlaceholder,
} from '@/apis/neotms.codes'
import { ASSIGNABLE_ATTRIBUTES, type ProjectInput, type ProjectRow } from '@/apis/neotms.types'
import { useAssignableStaff, useCodes, useCustomer, useProfile } from '@/apis/queries/neotms.query'
import { mayWriteBilling } from '@/shared/billingAccess'
import { NEOTMS_PERMISSION_CUSTOMER_UPDATE } from '@/apis/neotms.authorities'
import { isImcUser, isMiceUser, may } from '@/shared/permissions'
import { isL10nUser } from '@/shared/billingAccess'
import {
  fieldCodeByName,
  kindFieldCode,
  kindOfField,
  nextProjectKind,
  PROJECT_KIND_LABEL,
  type ProjectKind,
} from '@/features/imc/imc'
import { MultiStaffPicker } from '@/features/staff/MultiStaffPicker'
import { withLead } from './leadPm'
import { contactGhost, IMC_ROLE_NAME, isMiceRole, MICE_ROLE_NAME, teamLeadOf } from './miceForm'
import { CodeSelect } from '@/shared/ui/CodeSelect'
import { ErrorNotice, SuccessNotice } from '@/shared/ui/Feedback'
import { Modal } from '@/shared/ui/Modal'
import type { PickerOption } from '@/shared/ui/RecordPicker'
import { alignPeriod, nowTimeKst, toDateInputValue, todayKst } from '@/shared/utils/format'
import { DateField } from '@/shared/ui/DateField'
import { formatPhoneKr } from '@/shared/utils/inputText'
import ui from '@/shared/ui/ui.module.css'
import { CustomerPicker } from '@/features/customers/CustomerPicker'
import { StaffPicker } from '@/features/staff/StaffPicker'
import { useProjectBilling } from '@/apis/billing.api'
import { useMyPmPrefs, useSaveViewTimes } from '@/apis/pmsheet.api'
import { mayHandleBillingRequests } from '@/shared/billingAccess'
import { ProjectBillingTab } from './ProjectBillingTab'
import { defaultCorpPrefix, L10N_CORP_PREFIX, PROJECT_CORPS } from './corps'
import { askCloseUnconfirmed } from './billingClose'
import { emptyDraft, hasUnconfirmed } from './billingDraft'
import { billStateText, settleStateText } from './billingRequestMath'
import { StatusChip } from '@/shared/ui/StatusChip'

/** Index 0 is sales manager and 1 is PM - see `ASSIGNABLE_ATTRIBUTES`, which the server shares. */
const [SALES_MANAGER_ATTRIBUTE, PM_ATTRIBUTE] = ASSIGNABLE_ATTRIBUTES

interface Props {
  /** null 이면 신규. */
  project: ProjectRow | null
  onClose: () => void
  onSaved: (message: string) => void
  /** 처음 보일 탭 — 영업 시트의 정산 칸을 누르면 '청구·정산' (팀장님 2026-12-04). */
  initialTab?: 'general' | 'billing'
  /** 새 프로젝트의 미리 채울 값 (데일리리스트 PR생성, 팀장님 2026-12-17). */
  defaults?: ProjectDefaults
  /**
   * 새 프로젝트를 등록한 직후 — 주면 프로젝트 상세 화면으로 넘어가지 않고 이 창만 닫는다
   * (데일리리스트에서 이어서 JOB생성을 하려고).
   */
  onCreated?: (created: ProjectRow) => void
}

/** 새 프로젝트 창에 미리 채울 값. */
export interface ProjectDefaults {
  customer?: PickerOption
  cusMgrName?: string
  prjName?: string
  prjContent?: string
  /** 시작일 'YYYY-MM-DD'. */
  prjSday?: string
  salesManager?: PickerOption
}

/**
 * 프로젝트 등록·수정.
 *
 * ## 고객사가 필수다
 *
 * `ProjectInput.customerId` 는 선택값이 아니다. 매출은 작업(JOB)에 쌓이고 작업은 프로젝트에
 * 달리므로, 고객사가 비어 있는 프로젝트의 매출은 **어디에도 귀속되지 않는다** — 고객사별
 * 집계에서 조용히 빠지고, 합계가 맞지 않는 이유를 찾을 단서가 남지 않는다.
 *
 * 수정 화면에서는 이미 고른 고객사를 검색 없이 되살려야 한다. 서버가 목록에 조인해 주는
 * `cusCodeName` 이 그 역할을 한다 — 고객사를 한 건 더 조회하지 않아도 이름을 보여 줄 수 있다.
 *
 * ## The two assignees are pickers, and the server checks them
 *
 * `prjMgrId` (sales manager) and `prjPmId` (PM) are `staff` ids, and each picker lists only the people
 * carrying the matching attribute - `GET /api/v0/staff/assignable`. The server refuses an id that
 * does not carry it, so the picker is a convenience over the rule rather than the rule itself.
 *
 * The three parent fields sit on ONE ROW: a customer name, a PM's name and a sales manager's name are all
 * short, and the three together are "who this project belongs to". Before this they were a full-
 * width picker and two sentences of apology.
 *
 * ## The PM is who has to accept the project
 *
 * Naming a PM here puts the project in front of them: `acceptance_status` starts at 0 and the
 * project appears in that person's handover panel until they answer. CHANGING the PM on an
 * existing project resets the acceptance, because the previous PM's answer was theirs - so this
 * form is also how a rejected project is handed to somebody else.
 *
 * ## sales manager defaults to the person filling the form in
 *
 * If they hold the attribute. Whoever enters a project is almost always the salesperson who sold
 * it, and getting it wrong is cheap to fix here while leaving it blank is not: a project with no
 * sales manager has nobody who can ask its PM to look again after a rejection (that endpoint's authority
 * is `prj_mgr_id = <caller>`), so it quietly loses its only route out of that state.
 */
/** 입금 칸을 보일지. 경영지원부 역할이 정해지면 그 역할 권한으로 바꾼다. */
const SHOW_MONEY_STATE = false

/** 새 프로젝트의 진행 상태 기본값 — IMC·MICE 는 보통 확정된 건을 등록하므로 '진행' (팀장님 2026-12-10), 번역은 '견적'. */
const defaultStateFor = (kind: ProjectKind, l10n = false) => (kind === 'imc' || kind === 'mice' || l10n ? PROJECT_STATE_ACTIVE : PROJECT_STATE_QUOTE)

export function ProjectFormModal({ project, onClose, onSaved, initialTab = 'general', defaults, onCreated }: Props) {
  const isEdit = !!project
  const navigate = useNavigate()
  const createProject = useCreateProject()
  const updateProject = useUpdateProject()
  const qc = useQueryClient()
  // 영업담당을 바꿨을 때 시트 배정 방식을 묻는 창 (팀장님 2026-12-21) — 고를 때까지 저장을 기다린다.
  const [askSheet, setAskSheet] = useState<{ resolve: (m: SalesSheetMode | null) => void } | null>(null)
  /*
   * 청구·정산 탭 (팀장님 2026-12-04, db/026). 일반 탭에 있던 정산 방식·정산일은 여기로 옮겼다.
   * 새 프로젝트는 작업(매출)이 아직 없어 탭을 쓸 수 없다 — 등록한 뒤 수정 창에서.
   */
  const [picked, setTab] = useState<'general' | 'billing'>(isEdit ? initialTab : 'general')
  const billingQuery = useProjectBilling(project?.id ?? null)
  // 청구·정산 입력란 (팀장님 2026-12-07) — [확인] 을 누르면 바로 저장된다. 확인하지 않은 입력이 있으면 닫을 때 묻는다.
  const [billingInputs, setBillingInputs] = useState(emptyDraft)
  const [billingNotice, setBillingNotice] = useState<string | null>(null)
  const unconfirmed = hasUnconfirmed(billingInputs)
  const pending = createProject.isPending || updateProject.isPending
  const close = () => {
    if (!unconfirmed) {
      onClose()
      return
    }
    void askCloseUnconfirmed('청구·정산').then((ok) => {
      if (ok) onClose()
    })
  }

  /**
   * 고른 고객사. 수정 화면에서는 기존 값으로 시작한다.
   *
   * `cusCodeName` 은 서버가 `코드 이름` 형태로 합쳐 준 표시용 문자열이다. 그대로 제목에 넣고
   * 부제는 비운다 — 코드를 한 번 더 보여 줄 필요가 없다.
   */
  const [customer, setCustomer] = useState<PickerOption | null>(
    project?.customerId
      ? { id: project.customerId, title: project.cusCodeName ?? project.customerId }
      : (defaults?.customer ?? null),
  )

  /*
   * The two assignees, as picker selections.
   *
   * On an edit they start from the ids already on the project, titled with the denormalised names
   * the server keeps for the list screen - so the dialog opens showing who is assigned without a
   * second read. On a NEW project the sales manager starts as the current user when they are eligible;
   * see the file header for why that default and not a blank.
   *
   * `profile.attributes` is the same list the server would check, so an ineligible user is not
   * offered themselves and then refused on save. A user whose profile has not loaded yet gets no
   * default, which is the honest answer at that moment rather than a guess that may need undoing.
   */
  const { data: profile } = useProfile()
  // '청구·정산 등록' 권한이 없으면 탭 자체가 없다 (팀장님 2026-12-29) — 영업 시트 정산 칸으로 열어도 일반 탭.
  const mayBilling = mayWriteBilling(profile)
  const tab = mayBilling ? picked : 'general'
  /** L10N 역할 — 새 프로젝트 기본값: 법인 LioNKOREA·분야 L10N·진행 상태 '진행' (팀장님 2026-12-17). */
  const l10n = isL10nUser(profile)
  const [pm, setPm] = useState<PickerOption | null>(
    project?.prjPmId
      ? { id: project.prjPmId, title: project.prjPmName ?? project.prjPmId }
      : null,
  )
  /*
   * 창 모양 [번역 ⇄] 토글 탭 (팀장님 2026-12-08) — 누를 때마다 번역 → IMC → MICE.
   * 기본: 새 프로젝트는 IMC 매니저 → IMC, MICE 매니저 → MICE, 나머지(영업담당·PM 등) → 번역.
   * 수정은 저장된 분야로 (IMC → IMC, MICE → MICE, 나머지 → 번역).
   * IMC·MICE 는 총괄PM 한 명 + 담당PM 여러 명 (팀장님 2026-12-09) — 총괄PM 을 고르면 담당PM 맨 앞에 자동으로 들어가고,
   * 저장은 총괄PM = prjPmId, 나머지 담당PM = prjPmExtra (db/031 칸 그대로). 권한·수락·시트는 총괄PM 과 담당PM 이 같다.
   * MICE 전용 칸은 아직 없어 IMC 창과 같다. 작업·PO 창은 지금처럼 사람(속성) 기준.
   */
  const codeItems = useCodes().data?.items
  /** 그 모양의 기본 분야 — L10N 역할의 번역 모양은 분야 'L10N' (팀장님 2026-12-17). */
  const fieldFor = (k: ProjectKind) => (l10n && k === 'translation' ? (fieldCodeByName(codeItems, 'L10N') ?? kindFieldCode(k, codeItems)) : kindFieldCode(k, codeItems))
  const [kindChoice, setKindChoice] = useState<ProjectKind | null>(null)
  const kind: ProjectKind =
    kindChoice ??
    (project
      ? kindOfField(project.prjField, codeItems)
      : isMiceRole(profile?.roleName)
        ? 'mice' // MICE 역할 사용자는 언제나 MICE 로 (팀장님 2026-12-10)
        : isImcUser(profile)
          ? 'imc'
          : isMiceUser(profile)
            ? 'mice'
            : 'translation')
  const multiPm = kind !== 'translation'
  /**
   * MICE 창 (팀장님 2026-12-10): 총괄PM 한 명(prjPmId)과 담당PM 여러 명(prjPmExtra)을 **따로** 고른다 —
   * IMC 처럼 총괄PM 을 담당PM 에 자동으로 넣지 않고, 같은 사람을 두 칸에 다 넣어도 된다.
   * 두 칸 모두 역할이 'MICE' 인 사람만 보이고(회색 추천·Tab), 새 프로젝트의 총괄PM 기본값은 등록하는 사람 팀의 팀장.
   */
  const mice = kind === 'mice'
  /**
   * 법인 (팀장님 2026-12-08, db/032) — 필수. 기본: IMC·MICE 매니저 (주)워드캣, 나머지 (주)라이온코리아.
   * 프로젝트 코드 앞 글자가 법인에서 나온다(PRJ·LPJ·BPJ·WPJ·JPJ·TRJ). 수정 때 바꿔도 코드는 그대로.
   */
  const [corpPrefix, setCorpPrefix] = useState<string>(
    () => project?.corpPrefix ?? (project ? '' : l10n ? L10N_CORP_PREFIX : defaultCorpPrefix(isImcUser(profile) || isMiceUser(profile) || isMiceRole(profile?.roleName))),
  )
  /** 법인을 손으로 고른 적이 있는지 — 없으면 [번역 ⇄] 으로 모양을 바꿀 때 기본 법인도 따라간다(MICE·IMC = (주)워드캣). */
  const [corpTouched, setCorpTouched] = useState(false)
  /** 담당PM (IMC·MICE) — 총괄PM 이 늘 맨 앞에 있다. */
  /*
   * 담당PM — 저장된 추가 PM 그대로로 시작한다. IMC 창은 화면·저장 때 총괄PM 을 맨 앞에 붙이고(예전과 같음),
   * MICE 창은 총괄PM 을 자동으로 넣지 않는다 (팀장님 2026-12-10).
   */
  const [pms, setPms] = useState<PickerOption[]>(() => {
    const names = project?.prjPmExtraNames ?? []
    return (project?.prjPmExtra ?? []).map((id, i) => ({ id, title: names[i] ?? id }))
  })
  /** 총괄PM 칸을 건드렸는지 — 건드리지 않은 새 MICE 프로젝트는 내 팀 팀장이 기본값. */
  const [pmTouched, setPmTouched] = useState(isEdit)
  const pmCandidates = useAssignableStaff(PM_ATTRIBUTE).data?.items
  const defaultLead = mice && !pmTouched ? teamLeadOf(pmCandidates, profile?.team) : null
  const lead = pm ?? defaultLead
  const onlyMice = (row: { roleName?: string | null }) => row.roleName === MICE_ROLE_NAME
  /* 영업담당 목록 (팀장님 2026-12-24) — IMC 창은 IMC 역할, MICE 창은 MICE 역할, 번역 창은 지금까지대로. */
  const salesRole = mice ? MICE_ROLE_NAME : kind === 'imc' ? IMC_ROLE_NAME : null
  const salesFilter = (row: { roleName?: string | null; salesEligible?: boolean }) => (salesRole ? row.roleName === salesRole : row.salesEligible !== false)
  const [salesTouched, setSalesTouched] = useState(false)
  const [salesManager, setSalesManager] = useState<PickerOption | null>(() => {
    if (project) {
      return project.prjMgrId
        ? { id: project.prjMgrId, title: project.prjMgrName ?? project.prjMgrId }
        : null
    }
    if (defaults?.salesManager) return defaults.salesManager
    const mine = profile?.staffId
    // 영업담당 속성 또는 역할 '영업담당자'(SALES_MGR) — 서버의 지정 가능 기준과 같다 (팀장님 2026-12-03). 고칠 수 있다.
    const eligible = (profile?.attributes.includes(SALES_MANAGER_ATTRIBUTE) ?? false) || profile?.roleCode === 'SALES_MGR'
    return mine && eligible ? { id: mine, title: profile?.name ?? mine } : null
  })

  // 새 프로젝트에서 자동으로 채운 '나' 는 IMC·MICE 창에서는 그 역할일 때만 남긴다.
  const salesValue = !project && !defaults?.salesManager && !salesTouched && salesRole && profile?.roleName !== salesRole ? null : salesManager
  const [form, setForm] = useState({
    prjName: project?.prjName ?? defaults?.prjName ?? '',
    coinCode: project?.coinCode ?? 'KRW',
    cusMgrName: project?.cusMgrName ?? defaults?.cusMgrName ?? '',
    prjField: project?.prjField ?? '',
    prjField2: project?.prjField2 ?? '',
    prjState: project?.prjState ?? defaultStateFor(kind, l10n),
    prjMoneyState: project?.prjMoneyState ?? MONEY_STATE_UNPAID,
    /*
     * 신규는 시작일이 **지금**이다. 거의 모든 프로젝트가 등록하는 날 시작하므로, 비워 두고
     * 매번 고르게 하면 그 칸은 셋 중 하나가 된다 — 오늘로 채워지거나, 빈 채로 저장되거나,
     * 틀린 날짜로 저장된다.
     *
     * `??` 가 아니라 `project ? :` 로 갈라야 한다. `project?.prjSdayTime ?? nowTimeKst()` 는
     * **시작 시각이 비어 있는 기존 행을 수정할 때 현재 시각을 집어넣는다** — 폼을 열었다
     * 그대로 저장하면 없던 시각이 생긴다. 기본값은 신규에만 해당한다.
     */
    prjSday: project ? toDateInputValue(project.prjSday) : (defaults?.prjSday || todayKst()),
    // IMC·MICE 창은 시간이 중요하지 않아 새 프로젝트도 시간 칸 공란이 기본 (팀장님 2026-12-08).
    prjSdayTime: project ? (project.prjSdayTime ?? '') : kind === 'translation' ? nowTimeKst() : '',
    prjEday: toDateInputValue(project?.prjEday),
    prjEdayTime: project?.prjEdayTime ?? '',
    prjContent: project?.prjContent ?? defaults?.prjContent ?? '',
    prjPath: project?.prjPath ?? '',
  })
  const [dirty, setDirty] = useState(false)

  /** 분야 — 새 프로젝트는 비어 있으면 창 모양과 같은 이름의 분야(번역·IMC·MICE)로 (팀장님 2026-12-08). 바꿀 수 있다. */
  const fieldValue = form.prjField || (!isEdit ? (fieldFor(kind) ?? '') : '')
  const myPrefs = useMyPmPrefs()
  const savePrjTimes = useSaveViewTimes('prjTimes')
  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => {
    setDirty(true)
    setForm((prev) => ({ ...prev, [key]: value }))
  }
  /** [번역 ⇄] 탭을 다시 누르면 다음 모양으로 — 분야도 그 이름으로 바꾸고(나중에 바꿀 수 있음), IMC·MICE 면 담당PM 칸이 생긴다. */
  const switchKind = () => {
    const next = nextProjectKind(kind)
    setKindChoice(next)
    set('prjField', fieldFor(next) ?? '')
    // 새 프로젝트: IMC·MICE 는 시작 시간 공란, 번역으로 돌아오면 비어 있을 때만 지금 시각 (팀장님 2026-12-08).
    if (!isEdit) {
      if (next !== 'translation') set('prjSdayTime', '')
      else if (!form.prjSdayTime) set('prjSdayTime', nowTimeKst())
      // 진행 상태 기본값도 모양을 따라간다(IMC=진행) — 손으로 바꾼 값이면 그대로 둔다.
      if (form.prjState === defaultStateFor(kind, l10n)) set('prjState', defaultStateFor(next, l10n))
    }
    // 법인 기본값도 모양을 따라간다 — 손으로 고른 법인은 그대로 (팀장님 2026-12-10).
    if (!isEdit && !corpTouched) setCorpPrefix(l10n && next === 'translation' ? L10N_CORP_PREFIX : defaultCorpPrefix(next !== 'translation'))
    // 총괄PM 은 어느 모양이든 한 명(팀장님 2026-12-09) — IMC 로 가면 담당PM 맨 앞에 넣는다. MICE 는 따로 고른다.
    if (next === 'imc') setPms((list) => withLead(list, lead, lead))
    else if (next === 'mice') setPms((list) => list.filter((o) => o.id !== lead?.id))
  }

  /**
   * 시작일·마감일을 **함께** 넣는다. 거꾸로 된 기간은 `alignPeriod` 가 맞춘다.
   *
   * 두 칸을 각각 `set` 으로 넣지 않는 이유는 `alignPeriod` 가 두 값을 보고 한 쌍을 돌려주기
   * 때문이다. 한 번에 넣어야 "시작일을 밀었더니 마감일이 따라온" 것이 한 번의 렌더로 보인다 —
   * 두 번 나누면 중간에 거꾸로 된 기간이 한 프레임 섞인다.
   */
  const setPeriod = (start: string, end: string, changed: 'start' | 'end') => {
    const next = alignPeriod(start, end, changed)
    setDirty(true)
    setForm((prev) => ({ ...prev, prjSday: next.start, prjEday: next.end }))
  }

  const name = form.prjName.trim()
  /*
   * 업체 담당자 (팀장님 2026-12-02) — 고객사 담당자 목록에서 자동완성으로 고른다. 목록에 없는 이름을
   * 적으면 저장 전에 '새 담당자' 입력란이 떠서 고객사 담당자로 같이 추가한다 (이메일 필수).
   */
  const customerDetail = useCustomer(customer?.id ?? null)
  const contacts = customerDetail.data?.contacts ?? []
  /**
   * 새 프로젝트 — 고객사를 고르면 프로젝트 통화가 그 고객사의 통화(cusCoin)로 따라간다 (팀장님 2026-12-17).
   * 고객사를 고를 때마다 한 번만 맞춘다 — 그 뒤 통화를 손으로 바꾸면 그 값이 남는다. 수정 창은 저장된 통화를 지킨다.
   */
  const [coinSyncedFor, setCoinSyncedFor] = useState<string | null>(null)
  const cusCoin = customerDetail.data?.cusCoin?.trim() || null
  if (!isEdit && customer && customerDetail.data?.id === customer.id && coinSyncedFor !== customer.id) {
    setCoinSyncedFor(customer.id)
    if (cusCoin && cusCoin !== form.coinCode) setForm((prev) => ({ ...prev, coinCode: cusCoin }))
  }
  const addContact = useAddCustomerContact()
  const mayAddContact = may(profile, NEOTMS_PERMISSION_CUSTOMER_UPDATE)
  const mgrName = form.cusMgrName.trim()
  const matchedContact = mgrName ? contacts.find((c) => (c.name ?? '').trim().toLowerCase() === mgrName.toLowerCase()) : undefined
  /** 목록에 없는 이름 — 고객사 담당자를 다 불러온 뒤에만 판단한다. */
  const unknownName = !!customer && mgrName !== '' && !matchedContact && customerDetail.isSuccess
  const [newContact, setNewContact] = useState({ dept: '', position: '', phone: '', mobile: '', email: '', note: '' })
  /** 업체 담당자 회색 추천 (팀장님 2026-12-10, 모든 창) — 칸에 있을 때만, 친 글자로 시작하는 담당자 이름. Tab 으로 완성. */
  const [mgrFocused, setMgrFocused] = useState(false)
  const mgrGhost = mgrFocused && !pending ? contactGhost(form.cusMgrName, contacts.map((c) => c.name)) : null
  const [showNewContact, setShowNewContact] = useState(false)
  /** [추가하지 않기] 를 누른 이름 — 그 이름은 목록에 넣지 않고 이름만 저장한다. */
  const [skipName, setSkipName] = useState<string | null>(null)
  const [contactError, setContactError] = useState<string | null>(null)
  /** 새 담당자 입력란에서 [확인] 을 누른 이름 (팀장님 2026-12-03) — 입력란은 닫히고, 저장할 때 그 내용으로 추가한다. */
  const [confirmedName, setConfirmedName] = useState<string | null>(null)
  const askNewContact = unknownName && mayAddContact && skipName !== mgrName
  const setNew = (key: keyof typeof newContact, value: string) => {
    setDirty(true)
    setContactError(null)
    setNewContact((prev) => ({ ...prev, [key]: value }))
  }

  const canSave = name.length > 0 && !!customer && !!corpPrefix && !pending && !addContact.isPending

  /*
   * 다섯 칸('진행 상태'·'통화'·'입금'·'분야'·'세부 분야')은 '선택 없음' 을 제공하지 않는다. 비워 둘
   * 이유가 없는 칸이고, 그 항목이 첫 번째에 있으면 기본값이 빈 값이 된다 — 판단과 이유는 전부
   * `unsetPlaceholder` 주석에 있다. 이미 비어 있는 행을 수정할 때만 항목이 돌아온다.
   *
   * 통화의 '선택 없음' 은 조금 다른 이유로 없어진다. 비워 두어도 **고장나지는 않는다** — 서버는
   * `COALESCE(coin_code, 'KRW')` 로 읽고, 통화가 없는 금액은 이미 원화라고 결론 내린다
   * (NeotmsMoney.ts 가 그 선택을 명시해 두고 있다). 문제는 그 다음이다: 빈 값은 `KRW` 와 효과가
   * 완전히 같은데 화면에는 "통화 미지정" 으로 보인다. 같은 사실을 두 가지로 적는 선택지이고,
   * 둘이 다르다고 믿게 만드는 쪽이 비싸다. 기본값은 이미 `KRW` 였다.
   */
  const unsetState = unsetPlaceholder(isEdit, form.prjState)
  const unsetCoin = unsetPlaceholder(isEdit, form.coinCode)
  const unsetMoney = unsetPlaceholder(isEdit, form.prjMoneyState)

  const onSubmit = async () => {
    if (!customer || name.length === 0) return

    /* 목록에 없는 업체 담당자 — 저장 전에 새 담당자 입력란을 채우게 하고, 고객사 담당자로 추가한다. */
    let contactId: string | null = matchedContact?.id ?? null
    if (askNewContact) {
      // [확인] 을 눌렀거나, 입력란이 열린 채 이메일을 적었으면 그대로 추가한다 — 확인을 안 눌러도 저장하면 등록 (팀장님 2026-12-03).
      const ready = newContact.email.trim() !== '' && (showNewContact || confirmedName === mgrName)
      if (!ready) {
        setShowNewContact(true)
        setContactError(`'${mgrName}' 님은 고객사 담당자 목록에 없습니다. 이메일을 적어 담당자로 추가하거나, [추가하지 않기] 를 눌러 주세요.`)
        return
      }
      try {
        const added = await addContact.mutateAsync({
          customerId: customer.id,
          input: {
            name: mgrName,
            dept: newContact.dept.trim() || null,
            position: newContact.position.trim() || null,
            phone: newContact.phone.trim() || null,
            mobile: newContact.mobile.trim() || null,
            email: newContact.email.trim(),
            note: newContact.note.trim() || null,
          },
        })
        contactId = added.id
      } catch (e) {
        setContactError(`담당자를 추가하지 못했습니다: ${e instanceof Error ? e.message : String(e)}`)
        return
      }
    } else if (!contactId && project && mgrName === (project.cusMgrName ?? '').trim()) {
      // 이름을 그대로 둔 기존 프로젝트 — 원래 연결(레거시 담당자 등)을 지우지 않는다.
      contactId = project.customerContactId ?? null
    }

    /*
     * 빈 문자열은 null 로 보낸다 — 고객사 폼과 같은 이유다(CustomerFormModal 주석).
     *
     * 납기 시각(`prjEdayTime`)만 따로 볼 필요가 있다: 날짜는 있는데 시각이 비어 있는 것이
     * 정상이다("그날 중"). 반대로 시각만 있고 날짜가 없으면 의미가 없지만, 그 조합을 막지는
     * 않는다 — 레거시 데이터에 실제로 있고, 저장을 막으면 그 행은 수정조차 못 하게 된다.
     */
    const input: ProjectInput = {
      prjName: name,
      customerId: customer.id,
      ...(corpPrefix ? { corpPrefix } : {}),
      coinCode: form.coinCode.trim() || null,
      prjField: fieldValue.trim() || null,
      prjField2: form.prjField2.trim() || null,
      prjState: form.prjState.trim() || null,
      /*
       * `prjInvoiceState` 와 `invCode` 가 여기 없는 것은 **의도다.** 세금계산서와 세금계산서 번호
       * 두 칸을 화면에서 뺐고, 보내지 않으므로 수정 경로에서 기존 값이 지워지지 않는다 — 부분
       * 수정이고, 본문에 없는 필드는 서버가 건드리지 않는다. 컬럼(`project.prj_invoice_state`,
       * `project.inv_code`)과 쓰기 스키마, 타입은 그대로 남아 있으므로 되돌리는 것은 칸을 다시
       * 그리고 이 두 줄을 넣는 일이다.
       */
      prjMoneyState: form.prjMoneyState.trim() || null,
      prjSday: form.prjSday || null,
      prjSdayTime: form.prjSdayTime || null,
      prjEday: form.prjEday || null,
      prjEdayTime: form.prjEdayTime || null,
      prjContent: form.prjContent.trim() || null,
      prjPath: form.prjPath.trim() || null,
      cusMgrName: form.cusMgrName.trim() || null,
      customerContactId: mgrName ? contactId : null,
      /*
       * The two assignees, always sent - including as `null` when the box is empty.
       *
       * `null` is how a field is CLEARED, and clearing an assignee is a real edit: a project
       * between PMs has none. Omitting them instead would mean this form could never take an
       * assignee off a project, which is the state a rejected project has to be able to reach
       * before it is handed to somebody else.
       *
       * Sending the PM unchanged is harmless and is what makes the acceptance reset behave: the
       * server compares the id against the stored one and resets `acceptance_status` only when it
       * actually differs (see `ProjectUpdateOps`), so saving a typo fix does not re-ask the PM.
       */
      prjPmId: lead?.id ?? null,
      prjMgrId: salesValue?.id ?? null,
      // IMC 창 — 총괄PM 한 명 + 담당PM(총괄PM 빼고)을 추가 PM 으로 (팀장님 2026-12-09).
      // MICE 창 — 담당PM 은 고른 그대로 (총괄PM 과 같은 사람이어도 됨, 팀장님 2026-12-10).
      ...(multiPm
        ? { prjPmId: lead?.id ?? null, prjPmExtra: [...new Set((mice ? pms : pms.filter((o) => o.id !== lead?.id)).map((o) => o.id))] }
        : {}),
    }

    if (project) {
      let sheetMode: SalesSheetMode | null = null
      if (project.prjMgrId && input.prjMgrId && input.prjMgrId !== project.prjMgrId) {
        sheetMode = await new Promise<SalesSheetMode | null>((resolve) => setAskSheet({ resolve }))
        setAskSheet(null)
        if (!sheetMode) return // 취소 — 저장도 하지 않는다
      }
      await updateProject.mutateAsync({ id: project.id, input })
      if (sheetMode) {
        await assignSalesSheet(project.id, sheetMode)
        void qc.invalidateQueries()
      }
      // 청구·정산은 탭의 [확인] 이 바로 저장한다 (팀장님 2026-12-07) — 여기서는 저장하지 않는다.
      onSaved(`${name} 프로젝트를 수정했습니다.`)
    } else {
      const created = await createProject.mutateAsync(input)
      onSaved(`${name} 프로젝트를 등록했습니다. (코드: ${created.prjCode})`)
      if (onCreated) {
        // 부르는 쪽이 이어서 처리한다 (데일리리스트 PR생성) — 상세 화면으로 넘어가지 않는다.
        onCreated(created)
        onClose()
        return
      }
      // 등록하면 그 프로젝트 상세 화면으로 간다 — 어디서 열었든 (팀장님 2026-12-10, 전체 공통).
      onClose()
      void navigate(`/projects/${created.id}`)
      return
    }
    close()
  }

  // IMC 등록 창 배치 (팀장님 2026-12-10): 진행 상태는 업체 담당자 오른쪽, 통화는 분야 왼쪽 — 같은 칸을 두 자리에서 쓴다.
  const imc = kind === 'imc'
  const stateField = (
    <div className={ui.field}>
      <label className={ui.label} htmlFor="prj-state">
        진행 상태
      </label>
      <select
        id="prj-state"
        className={ui.select}
        value={form.prjState}
        onChange={(e) => set('prjState', e.target.value)}
      >
        {/*
         * '선택 없음' 이 없다. 상태 없는 프로젝트는 업무상 존재하지 않고, 그 항목이 첫
         * 번째에 있던 동안에는 기본값이 사실상 "상태 없음" 이었다 — 지금은 `견적` 이다.
         *
         * 이미 비어 있는 행을 수정할 때만 항목이 돌아온다(`unsetPlaceholder` 주석). 그
         * 라벨이 '지정 없음' 인 것도 그 함수가 정한다.
         */}
        {unsetState ? <option value="">{unsetState}</option> : null}
        {/* 목록에 없는 값이 저장되어 있어도 지워지지 않게 한다 — neotms.codes.ts */}
        {codeOptions(projectStatesFor(kind !== 'translation'), form.prjState).map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  )
  /* 영업담당 — 번역·IMC 는 총괄PM 줄 끝, MICE 는 업체 담당자 오른쪽 (팀장님 2026-12-10). */
  const salesField = (
    <div className={ui.field}>
      <StaffPicker
        attribute={SALES_MANAGER_ATTRIBUTE}
        id="prj-sales-manager"
        label="영업담당"
        suggest
        value={salesValue}
        filter={salesFilter}
        onChange={(option) => {
          setSalesTouched(true)
          setDirty(true)
          setSalesManager(option)
        }}
        disabled={pending}
      />
    </div>
  )
  /** 줄 맞춤(.alignRow) — IMC·MICE 창 (팀장님 2026-12-10: MICE 도 입력란 수평 단이 언제나 맞게). */
  const aligned = imc || mice
  /* 통화 — 번역은 진행 상태 바로 오른쪽 (팀장님 2026-12-07), IMC 는 분야 왼쪽 (2026-12-10), MICE 는 진행 상태 · 통화 · 분야 한 줄 (2026-12-10). */
  const coinField = (
    <div className={ui.field}>
      <label className={ui.label} htmlFor="prj-coin">
        통화
      </label>
      <select
        id="prj-coin"
        className={ui.select}
        value={form.coinCode}
        onChange={(e) => set('coinCode', e.target.value)}
      >
        {/* '선택 없음' 이 없다 — 통화 없는 금액은 금액이 아니다. `unsetCoin` 주석 참고. */}
        {unsetCoin ? <option value="">{unsetCoin}</option> : null}
        {codeOptions(COIN_CODES, form.coinCode).map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  )

  return (
    <Modal
      title={isEdit ? '프로젝트 수정' : '프로젝트 등록'}
      onClose={close}
      isDirty={dirty && !pending && !unconfirmed}
      width={720}
      footer={
        <>
          <button type="button" className={ui.btn} onClick={close} disabled={pending}>
            취소
          </button>
          <button
            type="button"
            className={`${ui.btn} ${ui.btnPrimary}`}
            onClick={() => void onSubmit()}
            disabled={!canSave}
          >
            {pending ? '저장 중…' : '저장'}
          </button>
        </>
      }
    >
      <ErrorNotice error={createProject.error ?? updateProject.error ?? billingQuery.error} />
      {billingNotice && tab === 'billing' ? <SuccessNotice>{billingNotice}</SuccessNotice> : null}

      {/* 탭 — [번역 ⇄] / 청구·정산 (팀장님 2026-12-04, 2026-12-08 첫 탭은 누를 때마다 번역 → IMC → MICE) */}
      <div role="tablist" style={{ display: 'flex', gap: 2, borderBottom: '1px solid #d0d4da', marginBottom: 12 }}>
        {(
          [
            ['general', PROJECT_KIND_LABEL[kind]],
            ['billing', '청구·정산'],
          ] as const
        ).filter(([key]) => key === 'general' || mayBilling).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            disabled={key === 'billing' && !isEdit}
            title={
              key === 'billing'
                ? !isEdit
                  ? '프로젝트를 등록한 뒤 수정 창에서 적을 수 있습니다'
                  : undefined
                : tab === 'general'
                  ? `누르면 ${PROJECT_KIND_LABEL[nextProjectKind(kind)]}(으)로 바뀝니다`
                  : undefined
            }
            onClick={() => (key === 'general' && tab === 'general' ? switchKind() : setTab(key))}
            style={{
              border: 'none',
              background: 'none',
              padding: '6px 14px',
              cursor: key === 'billing' && !isEdit ? 'not-allowed' : 'pointer',
              fontWeight: tab === key ? 700 : 400,
              color: key === 'billing' && !isEdit ? '#9aa0a6' : undefined,
              borderBottom: tab === key ? '3px solid #EC9820' : '3px solid transparent',
              marginBottom: -1,
            }}
          >
            {label}
            {key === 'general' ? (
              <span aria-hidden style={{ marginLeft: 6, color: '#EC9820', fontWeight: 700 }}>
                ⇄
              </span>
            ) : null}
          </button>
        ))}
      </div>

      {tab === 'billing' && project ? (
        <ProjectBillingTab
          projectId={project.id}
          data={billingQuery.data}
          loading={billingQuery.isLoading}
          inputs={billingInputs}
          onInputs={setBillingInputs}
          showRequests
          canProcess={mayHandleBillingRequests(profile)}
          onNotice={setBillingNotice}
          disabled={pending}
        />
      ) : null}

      <div style={tab === 'general' ? undefined : { display: 'none' }}>

      {isEdit ? (
        <p className={ui.hint}>
          프로젝트 코드 <strong>{project.prjCode}</strong> — 코드는 변경할 수 없습니다.
        </p>
      ) : null}

      <div className={ui.formGrid}>
        {/*
         * 프로젝트명 + 오른쪽 법인 (팀장님 2026-12-08). IMC·MICE 창은 아래 줄들(.alignRow 3칸)과 단을 맞춘다 —
         * 프로젝트명 = 1~2칸, 법인 = 3칸(영업담당과 같은 단) (팀장님 2026-12-10).
         */}
        <div
          className={ui.fieldWide}
          style={
            aligned
              ? { display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', columnGap: 14, alignItems: 'end' }
              : { display: 'flex', gap: 12, alignItems: 'flex-end' }
          }
        >
          <div style={aligned ? { gridColumn: '1 / 3', minWidth: 0, display: 'flex', flexDirection: 'column' } : { flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
            <label className={`${ui.label} ${ui.required}`} htmlFor="prj-name">
              프로젝트명
            </label>
            <input
              id="prj-name"
              className={ui.input}
              value={form.prjName}
              onChange={(e) => set('prjName', e.target.value)}
              required
            />
          </div>
          <div style={aligned ? { minWidth: 0, display: 'flex', flexDirection: 'column' } : { width: 190, flex: 'none', display: 'flex', flexDirection: 'column' }}>
            <label className={`${ui.label} ${ui.required}`} htmlFor="prj-corp">
              법인
            </label>
            <select
              id="prj-corp"
              className={ui.select}
              value={corpPrefix}
              onChange={(e) => {
                setDirty(true)
                setCorpTouched(true)
                setCorpPrefix(e.target.value)
              }}
              required
              title={isEdit ? '법인을 바꿔도 프로젝트 코드는 그대로입니다' : '프로젝트 코드 앞 글자가 법인에 따라 정해집니다'}
            >
              {corpPrefix ? null : <option value="">법인 선택</option>}
              {PROJECT_CORPS.map((c) => (
                <option key={c.prefix} value={c.prefix}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/*
          고객사 · PM · 영업담당 한 줄. 세 칸 모두 `.field` 이므로 `.formGrid` 의 자동 열 수가
          모달 폭(720px)에서 셋을 한 줄에 놓는다. 좁은 화면에서는 둘 + 하나로 접히고, 그때도
          순서는 그대로다 — 고객사가 먼저인 것은 셋 중 유일한 필수 항목이기 때문이다.
        */}
        {/* 같은 줄 칸끼리 입력란 높이를 맞춘다(.alignRow) — IMC·MICE, 번역은 예전 자동 배치(.contentsBox) (팀장님 2026-12-10). */}
        <div className={aligned ? ui.alignRow : ui.contentsBox}>
        <div className={ui.field}>
          <CustomerPicker
            suggest
            value={customer}
            onChange={(option) => {
              setDirty(true)
              setCustomer(option)
            }}
            required
            disabled={pending}
          />
        </div>

        {/* 업체 담당자 — 이름을 자유롭게 적는다 (팀장님 2026-11-25). 고객사 바로 옆: 같은 쪽 사람이다. */}
        <div className={ui.field}>
          <label className={ui.label} htmlFor="prj-cus-mgr">
            업체 담당자
          </label>
          <div className={ui.suggestWrap}>
            <input
              id="prj-cus-mgr"
              className={ui.input}
              maxLength={100}
              value={form.cusMgrName}
              onChange={(e) => {
                set('cusMgrName', e.target.value)
                setContactError(null)
              }}
              onFocus={() => setMgrFocused(true)}
              onKeyDown={(e) => {
                // 회색 추천을 Tab 으로 받아들인다 — 이름을 채우고 칸에 머문다(다시 Tab 이면 다음 칸).
                if (e.key === 'Tab' && !e.shiftKey && mgrGhost) {
                  e.preventDefault()
                  set('cusMgrName', mgrGhost)
                  setContactError(null)
                }
              }}
              onBlur={() => {
                setMgrFocused(false)
                if (askNewContact && confirmedName !== mgrName) setShowNewContact(true)
              }}
              disabled={pending}
              list="prj-cus-mgr-list"
              autoComplete="off"
              placeholder={customer ? (contacts.length > 0 ? '담당자 이름 — 목록에서 고르기' : '예: 홍길동') : '고객사를 먼저 고르세요'}
            />
            {mgrGhost ? (
              <div className={`${ui.input} ${ui.suggestGhost}`} aria-hidden="true">
                <span style={{ color: 'transparent' }}>{form.cusMgrName}</span>
                <span>{mgrGhost.slice(form.cusMgrName.length)}</span>
                <span className={ui.suggestTab}>Tab</span>
              </div>
            ) : null}
          </div>
          <datalist id="prj-cus-mgr-list">
            {contacts.map((c) => (
              <option key={c.id ?? ''} value={c.name ?? ''}>
                {[c.position, c.dept, c.email].filter(Boolean).join(' · ')}
              </option>
            ))}
          </datalist>
          {matchedContact ? (
            <span className={ui.hint}>{[matchedContact.position, matchedContact.email].filter(Boolean).join(' · ') || '고객사 담당자'}</span>
          ) : null}
          {askNewContact && !showNewContact && confirmedName === mgrName ? (
            <span className={ui.hint}>
              새 담당자로 추가 예정 · {newContact.email.trim()}{' '}
              <button type="button" className={`${ui.btn} ${ui.btnGhost} ${ui.btnSm}`} onClick={() => setShowNewContact(true)} disabled={pending}>
                고치기
              </button>
            </span>
          ) : null}
        </div>

        {imc ? stateField : mice ? salesField : null}
        </div>

        {askNewContact && showNewContact ? (
          <div className={`${ui.fieldWide} ${ui.tgPanel}`}>
            <div className={ui.tgTitle}>
              새 담당자 — {mgrName} <span className={ui.hint}>고객사 담당자 목록에 없습니다. 저장하면 이 고객사의 담당자로 같이 추가됩니다 (이메일 필수).</span>
            </div>
            <div className={ui.formGrid} style={{ padding: '6px 10px 10px' }}>
              {(
                [
                  ['dept', '부서'],
                  ['position', '직책'],
                  ['phone', '연락처'],
                  ['mobile', '핸드폰'],
                  ['email', '이메일'],
                  ['note', '비고'],
                ] as const
              ).map(([key, label]) => (
                <div key={key} className={ui.field}>
                  <label className={`${ui.label} ${key === 'email' ? ui.required : ''}`} htmlFor={`prj-nc-${key}`}>
                    {label}
                  </label>
                  <input
                    id={`prj-nc-${key}`}
                    className={ui.input}
                    type={key === 'email' ? 'email' : 'text'}
                    value={newContact[key]}
                    onChange={(e) => setNew(key, key === 'phone' || key === 'mobile' ? formatPhoneKr(e.target.value) : e.target.value)}
                    disabled={pending}
                  />
                </div>
              ))}
            </div>
            {/* [추가하지 않기] [확인] — 오른쪽 정렬, 확인은 색 단추 (팀장님 2026-12-03). */}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, padding: '0 10px 10px' }}>
              <button
                type="button"
                className={`${ui.btn} ${ui.btnGhost} ${ui.btnSm}`}
                onClick={() => {
                  setSkipName(mgrName)
                  setConfirmedName(null)
                  setShowNewContact(false)
                  setContactError(null)
                }}
                disabled={pending}
              >
                추가하지 않기
              </button>
              <button
                type="button"
                className={`${ui.btn} ${ui.btnPrimary} ${ui.btnSm}`}
                onClick={() => {
                  if (newContact.email.trim() === '') {
                    setContactError('새 담당자의 이메일을 적어 주세요.')
                    return
                  }
                  setConfirmedName(mgrName)
                  setShowNewContact(false)
                  setContactError(null)
                }}
                disabled={pending}
              >
                확인
              </button>
            </div>
          </div>
        ) : null}
        {contactError ? (
          <p className={`${ui.fieldWide} ${ui.hint}`} style={{ color: '#d93025' }} role="alert">
            {contactError}
          </p>
        ) : null}

        {/* 총괄PM · 담당PM (· 영업담당) 한 줄 — 담당PM 설명·칩이 늘어도 입력란 줄은 맞는다 (IMC 2026-12-10, MICE 2026-12-10). */}
        <div className={aligned ? ui.alignRow : ui.contentsBox}>
        <div className={ui.field}>
          <StaffPicker
            attribute={PM_ATTRIBUTE}
            id="prj-pm"
            label="총괄PM"
            suggest
            filter={mice ? onlyMice : undefined}
            value={lead}
            onChange={(option) => {
              setDirty(true)
              setPmTouched(true)
              setPm(option)
              // IMC — 총괄PM 은 담당PM 맨 앞에 자동으로 (바꾸면 옛 총괄PM 자리를 새 사람으로). MICE 는 따로.
              if (imc) setPms((list) => withLead(list, lead, option))
            }}
            disabled={pending}
          />
        </div>

        {mice ? (
          <div className={ui.field}>
            <MultiStaffPicker
              attribute={PM_ATTRIBUTE}
              id="prj-pm-members"
              label="담당PM"
              labelNote="*여러 명 선택 가능"
              filter={onlyMice}
              firstIsLead={false}
              value={pms}
              onChange={(next) => {
                setDirty(true)
                setPms(next)
              }}
              disabled={pending}
            />
          </div>
        ) : multiPm ? (
          <div className={ui.field}>
            <MultiStaffPicker
              attribute={PM_ATTRIBUTE}
              id="prj-pm-members"
              label="담당PM"
              labelNote="*단일 또는 다수 선택 가능 · 총괄PM 은 자동으로 들어갑니다"
              value={lead && !pms.some((o) => o.id === lead.id) ? [lead, ...pms] : pms}
              onChange={(next) => {
                setDirty(true)
                // 총괄PM 은 뺄 수 없다 — 담당PM 에 늘 들어 있다.
                setPms(lead && !next.some((o) => o.id === lead.id) ? [lead, ...next] : next)
              }}
              disabled={pending}
            />
          </div>
        ) : null}

        {mice ? null : salesField}

        </div>

        {aligned ? null : stateField}
        {aligned ? null : coinField}

        {/* 청구상태·정산상태 — 통화 아래 한 줄에 나란히 (팀장님 2026-12-07). (2026-12-04, db/027) 고치는 칸이 아니라 청구 요청·청구·정산 탭에서 자동으로 정해진다. */}
        {project ? (
          <div className={ui.datePair}>
            <div className={ui.field}>
              <span className={ui.label}>청구상태</span>
              <span title="[청구] 요청과 청구·정산 탭의 발행 기록으로 자동으로 정해집니다">
                <StatusChip value={billStateText(project.prjBillState)} />
              </span>
            </div>
            <div className={ui.field}>
              <span className={ui.label}>정산상태</span>
              <span title="청구·정산 탭의 정산 기록과 선결제로 자동으로 정해집니다">
                <StatusChip value={settleStateText(project.prjSettleState)} />
              </span>
            </div>
          </div>
        ) : null}


        {/*
         * '세금계산서' 가 있던 자리. 지금 쓰지 않으므로 뺐다 — 컬럼과 쓰기 스키마는 그대로이고,
         * 저장 본문에서 빠진 이유와 그 안전함은 위 `input` 주석에 적혀 있다.
         */}
        {/*
         * 입금 — 등록·수정 창에서는 숨긴다 (팀장님 2026-11-25). 경영지원부 역할이 정해지면 그 역할에만
         * 보이게 할 자리다 (`SHOW_MONEY_STATE`). 숨겨도 값은 그대로 저장된다 — 새 프로젝트는 '미정산',
         * 고치는 프로젝트는 원래 값. 프로젝트 상세 화면에는 지금처럼 보인다.
         */}
        {SHOW_MONEY_STATE ? (
          <div className={ui.field}>
            <label className={ui.label} htmlFor="prj-money-state">
              입금
            </label>
            <select
              id="prj-money-state"
              className={ui.select}
              value={form.prjMoneyState}
              onChange={(e) => set('prjMoneyState', e.target.value)}
            >
              {/* 진행 상태와 같은 이유로 '선택 없음' 이 없다. 기본값은 `미정산` 이다. */}
              {unsetMoney ? <option value="">{unsetMoney}</option> : null}
              {codeOptions(PROJECT_MONEY_STATES, form.prjMoneyState).map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
        ) : null}

        {/*
         * 시작일·마감일을 날짜와 시각 두 칸으로 나눈 것은 컬럼이 그렇게 생겼기 때문이다
         * (`prj_sday` 는 date, `prj_sday_time` 은 별도 text). 하나의 datetime 입력으로 합치면
         * 시각이 비어 있는 기존 행에 00:00 이 들어가고, "그날 중" 이 "자정까지" 로 바뀐다.
         *
         * 둘을 `.datePair` 로 묶어 **한 줄을 통째로** 쓴다. 자동 열 수(`.formGrid`)에 맡기면
         * 열이 셋일 때 기간의 두 끝 사이에 '분야' 가 끼어들어, 한 쌍으로 읽혀야 할 것이 셋으로
         * 보이고 '분야' 는 제 짝인 '세부 분야' 와 떨어진다.
         */}
        <div className={ui.datePair}>
          <DateField
            id="prj-sday"
            label="시작일"
            value={form.prjSday}
            onChange={(v) => setPeriod(v, form.prjEday, 'start')}
            disabled={pending}
            time={{
              value: form.prjSdayTime,
              onChange: (v) => set('prjSdayTime', v),
              ariaLabel: '시작 시각',
              presets: myPrefs.data?.view?.prjTimes,
              onPresetsChange: (next) => savePrjTimes.mutate(next),
              // IMC·MICE 는 시각을 보통 쓰지 않아 빈 칸을 '-' 로 (팀장님 2026-12-10).
              emptyText: multiPm ? '-' : undefined,
            }}
          />

          <DateField
            id="prj-eday"
            label="마감일"
            value={form.prjEday}
            onChange={(v) => setPeriod(form.prjSday, v, 'end')}
            disabled={pending}
            time={{
              value: form.prjEdayTime,
              onChange: (v) => set('prjEdayTime', v),
              ariaLabel: '마감시각',
              presets: myPrefs.data?.view?.prjTimes,
              onPresetsChange: (next) => savePrjTimes.mutate(next),
              emptyText: multiPm ? '-' : undefined,
            }}
          >
            <span className={ui.hint}>시각을 비워 두면 '그날 중' 으로 봅니다.</span>
          </DateField>
        </div>

        {/*
         * 두 칸은 **서로 다른 목록**에서 고른다. 분야는 `PRJCAT`(큰 분류, 일곱 개), 세부 분야는
         * `FIELD`(세부, 열여덟 개)다.
         *
         * 전에는 둘 다 `FIELD` 였고, 그래서 세부 분야 칸은 첫 칸을 되풀이하거나 모순되게 만드는
         * 것 외에 할 수 있는 일이 없었다 — 그 사실을 칸 아래 힌트가 "같은 분야 목록에서
         * 고릅니다" 라고 적어 두고 있었다. 더 중요한 쪽은 리포트다: 분야별 집계가 `prj_field` 로
         * 묶이는데 거기 세부 값이 들어 있었으니 열여덟 갈래로 쪼개진 막대가 나왔고, 그건 "사업의
         * 어느 쪽이 버는가" 에 대한 답이 아니다. `PRJCAT` 도메인과 기존 값의 이전은
         * db/016_project_fields.sql 에 있다.
         *
         * 두 칸의 값이 서로 맞는지는 **아무도 검사하지 않는다.** '기술·공학 / 의학·제약' 같은
         * 조합이 저장될 수 있다는 뜻이다. 그 짝을 코드로 못박으려면 분류마다 어떤 세부 분야가
         * 속하는지의 표가 있어야 하는데, 그 표는 이 회사가 정할 일이고 유지보수 화면에서 목록을
         * 고치면 곧 어긋난다 — 016 헤더가 같은 판단을 적어 두고 있다.
         */}
        <div className={aligned ? ui.alignRow : ui.contentsBox}>
        {mice ? stateField : null}
        {aligned ? coinField : null}
        <div className={ui.field}>
          <label className={ui.label} htmlFor="prj-field">
            분야
          </label>
          <CodeSelect
            id="prj-field"
            domain={CODE_DOMAIN.PRJCAT}
            value={fieldValue}
            onChange={(v) => set('prjField', v)}
            placeholder={unsetPlaceholder(isEdit, fieldValue)}
          />
        </div>

        {/* 세부 분야 — IMC·MICE 창에서는 없앰 (팀장님 2026-12-10). 저장된 값은 그대로 둔다. */}
        {multiPm ? null : (
          <div className={ui.field}>
            <label className={ui.label} htmlFor="prj-field2">
              세부 분야
            </label>
            <CodeSelect
              id="prj-field2"
              domain={CODE_DOMAIN.FIELD}
              value={form.prjField2}
              onChange={(v) => set('prjField2', v)}
              placeholder={unsetPlaceholder(isEdit, form.prjField2)}
            />
          </div>
        )}

        </div>

        {/* 경로 — 프로젝트의 NAS 경로를 붙여 넣는 칸 (팀장님 2026-11-25). */}
        <div className={ui.fieldWide}>
          <label className={ui.label} htmlFor="prj-path">
            경로
          </label>
          <input
            id="prj-path"
            className={ui.input}
            maxLength={1000}
            placeholder="NAS 경로를 붙여 넣으세요 (예: \\nas01\프로젝트\2026\...)"
            value={form.prjPath}
            onChange={(e) => set('prjPath', e.target.value)}
          />
        </div>

        {/* '세금계산서 번호' 가 있던 자리 — 위 세금계산서 칸과 같은 이유로 뺐다. */}
        <div className={ui.fieldWide}>
          <label className={ui.label} htmlFor="prj-content">
            비고
          </label>
          <textarea
            id="prj-content"
            className={ui.textarea}
            rows={3}
            value={form.prjContent}
            onChange={(e) => set('prjContent', e.target.value)}
          />
        </div>
      </div>
      </div>
      {askSheet ? (
        <SalesSheetAssignModal
          prevName={project?.prjMgrName}
          currentName={salesValue?.title}
          onChoose={(m) => askSheet.resolve(m)}
          onCancel={() => askSheet.resolve(null)}
        />
      ) : null}
    </Modal>
  )
}
