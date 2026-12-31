import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { corpNameOf } from './corps'
import { BillingLinesModal } from './BillingLinesModal'
import { BillingRequestModal } from './BillingRequestModal'
import { progressColor, projectMoneyFacts } from './billingRequestMath'
import { useProjectBilling } from '@/apis/billing.api'
import { mayHandleBillingRequests, mayRequestBilling, mayViewProjectBillingSection, mayWriteBilling } from '@/shared/billingAccess'
import { ProjectBillingRequests } from './ProjectBillingRequests'
import { ProjectSettlements } from './ProjectSettlements'
import { isImcProject, kindOfField } from '@/features/imc/imc'
import { ImcPoModal } from '@/features/imc/ImcPoModal'
import { MicePoModal } from '@/features/mice/MicePoModal'
import { SubtaskTableRow } from '@/features/imc/SubtaskTableRow'
import { Link, useLocation, useNavigate, useParams } from 'react-router'
import { isPoAction, type PoAction, type PoDraft } from '@/features/purchaseorders/poDraft'
import {
  useCodeNames,
  useCodes,
  useCodeText,
  useJobs,
  useProfile,
  useProject,
  usePurchaseOrder,
  usePurchaseOrders,
} from '@/apis/queries/neotms.query'
import {
  useApprovePurchaseOrder,
  useCreateJob,
  useCreatePurchaseOrder,
  useDeleteJob,
  useDeletePurchaseOrder,
  useUpdateJob,
  useUpdateProject,
  useUpdatePurchaseOrder,
} from '@/apis/queries/neotms.mutation'
import { CODE_DOMAIN, codeOptions, JOB_STATES, PROJECT_STATES_CLOSED, projectStatesFor } from '@/apis/neotms.codes'
import {
  type JobRow,
  type PurchaseOrderRow,
} from '@/apis/neotms.types'
import { DETAIL_PAGE_SIZE } from '@/shared/config'
import { useRowSelection } from '@/shared/hooks/useRowSelection'
import { may } from '@/shared/permissions'
import {
  NEOTMS_PERMISSION_JOB_CREATE,
  NEOTMS_PERMISSION_JOB_DELETE,
  NEOTMS_PERMISSION_JOB_READ,
  NEOTMS_PERMISSION_JOB_UPDATE,
  NEOTMS_PERMISSION_PO_APPROVE,
  NEOTMS_PERMISSION_PO_CREATE,
  NEOTMS_PERMISSION_PO_DELETE,
  NEOTMS_PERMISSION_PO_EMAIL,
  NEOTMS_PERMISSION_PO_READ,
  NEOTMS_PERMISSION_PO_UPDATE,
  NEOTMS_PERMISSION_PROJECT_UPDATE,
} from '@/apis/neotms.authorities'
import { Amount } from '@/shared/ui/Amount'
import { ErrorNotice, InfoNotice, LoadMore, SuccessNotice, TableState } from '@/shared/ui/Feedback'
import { Icon } from '@/shared/ui/Icon'
import {
  InlineDateCell,
  InlinePickerCell,
  InlineSelectCell,
  InlineTextCell,
} from '@/shared/ui/InlineEditCell'
import type { PickerOption } from '@/shared/ui/RecordPicker'
import { AcceptanceChip, ApprovalChip, StatusChip } from '@/shared/ui/StatusChip'
import { describeBulk, runSequential } from '@/shared/utils/bulk'
import { formatDate, formatDateTime, formatTime, isOverdue } from '@/shared/utils/format'
import { decimalPercent, decimalSubtract, decimalSum, krwToShow } from '@/shared/utils/money'
import ui from '@/shared/ui/ui.module.css'
import {
  ALL_ALREADY_APPROVED,
  approvalPrompt,
  unapprovedOf,
} from '@/features/payment/poBulkApprove'
import { duplicateJobInput } from '@/features/jobs/jobDuplicate'
import { JobFormModal } from '@/features/jobs/JobFormModal'
import { useProjectHandovers } from '@/apis/pmsheet.api'
import { HandoverStateCell } from './HandoverStateCell'
import { latestHandoverByJob, tidyNumber } from './handoverState'
import { JobHandoverFlow } from './JobHandoverFlow'
import { JobGroupModal } from './JobGroupModal'
import { ProjectJobGroups } from './ProjectJobGroups'
import { isLinguistic } from '@/apis/neotms.codes'
import { ConfirmDialog } from '@/shared/ui/ConfirmDialog'
import { PathCopy } from '@/shared/ui/PathCopy'
import { useApplyJobGroup } from '@/apis/jobGroup.api'
import { JobPmName, JobPmSwapModal } from '@/features/jobs/JobPmSwapModal'
import { JobTypeSwapModal } from '@/features/jobs/JobTypeSwapModal'
import { PoDocButtons, type PoPrintRequest } from '@/features/payment/print/PoDocButtons'
import { PoPrintModal } from '@/features/payment/print/PoPrintModal'
import { PoRequestMailModal } from '@/features/purchaseorders/PoRequestMailModal'
import { PoRequestPickModal } from '@/features/purchaseorders/PoRequestPickModal'
import { PoApprovalModal, PoApprovalPickModal } from '@/features/purchaseorders/PoApprovalModal'
import { imcSheetKeys } from '@/apis/imcSheet.api'
import { useQueryClient } from '@tanstack/react-query'
import { assignSalesSheet, type SalesSheetMode } from '@/apis/neotms.api'
import { SalesSheetAssignModal } from './SalesSheetAssignModal'
import { sameTranslator } from '@/features/purchaseorders/requestMailTemplate'
import { duplicatePurchaseOrderInput } from '@/features/purchaseorders/poDuplicate'
import { downloadPurchaseOrders } from '@/features/payment/print/downloadPos'
import { PurchaseOrderFormModal } from '@/features/purchaseorders/PurchaseOrderFormModal'
import {
  mayChangeTranslator,
  translatorLockReason,
  TranslatorSwapModal,
} from '@/features/purchaseorders/TranslatorSwapModal'
import { ProjectFormModal } from './ProjectFormModal'
import { useCustomer, useMailSignature, useStaff } from '@/apis/queries/neotms.query'
import { todayKst } from '@/shared/utils/format'
import { QuoteModal } from '@/features/quotes/QuoteModal'
import { QuotePickModal } from '@/features/quotes/QuotePickModal'
import { newQuoteDoc, type QuoteDoc } from '@/features/quotes/quoteModel'
import { askConfirm, askConfirmText } from '@/shared/ui/dialogs'

/**
 * 프로젝트 한 건.
 *
 * ## 이 화면이 라우터를 쓰는 이유다
 *
 * 담당자들은 "이 프로젝트 좀 봐 달라" 를 주소로 전달한다. 레거시에서는 그걸 화면 캡처로
 * 주고받았다 — 캡처에는 금액이 찍혀 있지만 그 금액이 지금도 그 값인지 알 수 없다.
 *
 * ## 마진을 여기서 계산한다
 *
 * 서버에 '프로젝트 마진' 엔드포인트가 없다. 매출은 작업에, 원가는 PO에 있으므로 두 목록을
 * 읽어 합산한다. 합산은 `BigInt` 10진 연산으로 한다 — `Number` 로 더하면 0.1+0.2 문제가 그대로
 * 금액에 남고, 그 1원은 정산할 때 발견된다.
 *
 * **합계는 읽어 온 행의 합이다.** 한 프로젝트의 작업이 200건을 넘으면 첫 페이지만으로는
 * 전체가 아니고, 그때 화면은 합계 옆에 그 사실을 명시한다. 금액이 틀린 화면은 금액이 없는
 * 화면보다 나쁘다.
 *
 * ## PO가 없는 작업을 드러낸다
 *
 * 원가가 비어 있는 작업은 마진이 100% 로 보인다. 그건 이 시스템이 만들어 내는 가장 비싼
 * 착각이므로, 작업 표에서 PO 건수를 함께 보여 주고 0건이면 표시를 남긴다.
 *
 * ## 두 표가 **편집 가능한 표**다
 *
 * 다른 목록 화면과 달리 여기서는 체크박스로 여러 건을 골라 한꺼번에 지우거나 복제할 수 있고,
 * 이름·납기·상태는 칸을 두 번 눌러 바로 고칠 수 있다. 이 화면만 그런 이유가 있다.
 *
 * 프로젝트 한 건의 작업들은 **서로 같은 종류의 일**이다. 같은 고객사, 같은 언어쌍, 비슷한 단가
 * 이고, 그래서 담당자가 하는 일도 묶음 단위다 — 작업 열 건을 만들고(복제), 납기를 하루씩
 * 미루고, 끝난 것들을 '완료' 로 바꾼다. 그 묶음을 모달로 처리하면 건당 네 번씩 클릭하게 되고,
 * 더 비싼 것은 열려 있는 모달이 **금액 칸까지 들고 있다**는 점이다: 상태만 바꾸려고 열었다가
 * 환산 금액을 건드려 저장하는 사고가 그 자리에서 난다. 제자리 수정은 바뀐 한 칸만 보낸다
 * (`InlineEditCell`).
 *
 * 반대로 작업 목록·발주 목록 화면은 여러 프로젝트가 섞여 있어 묶음 조작의 뜻이 약하고, 거기서
 * 서른 건을 한꺼번에 지우는 버튼은 안전장치가 아니라 사고 장치다. 그래서 **체크박스와 일괄
 * 조작은 이 화면에만** 있다.
 *
 * 제자리 수정은 그렇지 않다. 한 칸만 보내는 것은 어느 화면에서나 같은 이유로 안전하므로, 발주
 * 목록에도 번역가 칸 하나가 제자리 수정으로 열려 있다(그쪽 머리말 — 그 화면에서 왜 그 칸
 * **하나만** 인지가 적혀 있다). 두 성질을 한 문단에서 같이 정당화했던 것이 전에 이 자리에
 * 있었고, 그 논거는 묶음 조작에만 들어맞았다.
 */
export function ProjectDetailView() {
  const { id = '' } = useParams()
  const { data: profile } = useProfile()

  const projectQuery = useProject(id || null)
  const jobsQuery = useJobs({ limit: DETAIL_PAGE_SIZE, projectId: id }, !!id)
  const posQuery = usePurchaseOrders({ limit: DETAIL_PAGE_SIZE, projectId: id }, !!id)

  const deleteJob = useDeleteJob()
  const deletePo = useDeletePurchaseOrder()
  const approvePo = useApprovePurchaseOrder()
  const createJob = useCreateJob()
  const createPo = useCreatePurchaseOrder()
  const updateJob = useUpdateJob()
  const updatePo = useUpdatePurchaseOrder()

  const workName = useCodeNames(CODE_DOMAIN.WORK)
  /*
   * 분야 두 칸도 코드가 아니라 이름으로 읽는다. **도메인이 서로 다르다** — 분야(`prjField`)는
   * `PRJCAT`(큰 분류 일곱 개), 세부 분야(`prjField2`)는 `FIELD`(열여덟 개)에서 고른다. 한
   * 함수로 둘을 다 찾으면 상대 도메인의 코드가 이름을 못 찾고 코드로 떨어지므로, 고치기 전과
   * 똑같이 보이는 칸이 하나 남는다. 그 사정은 `NeotmsCodeDomain` 의 `PRJCAT` 주석에 있다.
   */
  const fieldName = useCodeNames(CODE_DOMAIN.PRJCAT)
  /** 분야 IMC 프로젝트 — 견적서·인계 단추를 숨긴다 (팀장님 2026-12-07). */
  const codesAll = useCodes().data?.items
  const updateProject = useUpdateProject()
  const [stateError, setStateError] = useState<unknown>(null)
  const subFieldName = useCodeNames(CODE_DOMAIN.FIELD)
  /*
   * 언어·단위는 도메인을 묻지 않는 쪽으로 읽는다. 작업 표의 언어쌍 칸과 물량 칸이 코드값을 그대로
   * 찍고 있었고(`LANG_000001 → LANG_000002`, `3,000 UNIT_000001`), 위의 `workName`·`fieldName` 과
   * 달리 두 도메인을 한 칸에서 쓰므로 훅을 더 늘리지 않는다 — `codeText` 주석.
   *
   * [다운로드] 가 화면 밖에 그리는 발주서도 이 객체를 받는다(떼어낸 트리라 훅을 쓸 수 없다).
   */
  const names = useCodeText()

  const [editingProject, setEditingProject] = useState(false)
  const [requestingBilling, setRequestingBilling] = useState(false)
  /** [청구·정산 등록] 창 (팀장님 2026-12-17). */
  const [registeringBilling, setRegisteringBilling] = useState(false)
  /*
   * Which answer the dialog is open for: true accepting, false rejecting, null closed.
   *
   * One state rather than two booleans, because the two are mutually exclusive by nature - nobody
   * is accepting and rejecting at once - and two flags would make that an invariant somebody has to
   * maintain instead of one the type states.
   */
  const [editingJob, setEditingJob] = useState<JobRow | null | undefined>(undefined)
  const [editingPo, setEditingPo] = useState<PurchaseOrderRow | null | undefined>(undefined)
  /** IMC 프로젝트 'PO 수정' — 고른 IMC PO 들(없으면 전부)을 IMC PO 표에 채워 한꺼번에 고친다 (팀장님 2026-12-08). */
  const [bulkPos, setBulkPos] = useState<PurchaseOrderRow[] | null>(null)
  /** MICE PO 여러 건 수정 (팀장님 2026-12-10) — 작업별 구역·작업 합계·전체 합계. */
  const [bulkMicePos, setBulkMicePos] = useState<PurchaseOrderRow[] | null>(null)
  /** 'PO 추가' 를 누른 작업. PO는 작업에 달리므로 어느 작업인지가 먼저 정해져야 한다. */
  const [poForJob, setPoForJob] = useState<PickerOption | null>(null)

  /*
   * '나의 업무' 시트의 [발행]·[보기]·[변경] 으로 왔을 때 (팀장님 2026-11-26) — 주소 이동에 실린 값으로
   * PO 등록·수정 창을 바로 연다. 한 번 쓴 값은 기록에서 지워 새로고침·뒤로 가기에 다시 열리지 않게 한다.
   */
  const location = useLocation()
  const navigate = useNavigate()
  const incoming = (location.state as { poAction?: unknown } | null)?.poAction
  const [poAction, setPoAction] = useState<PoAction | null>(() => (isPoAction(incoming) ? incoming : null))
  const [poDraft, setPoDraft] = useState<PoDraft | null>(null)
  const actionPo = usePurchaseOrder(poAction?.mode === 'edit' ? poAction.poId : null)
  if (poAction) {
    if (poAction.mode === 'new') {
      setPoForJob({ id: poAction.jobId, title: poAction.jobTitle })
      setPoDraft(poAction.draft)
      setEditingPo(null)
      setPoAction(null)
    } else if (actionPo.data) {
      setPoDraft(poAction.draft ?? null)
      setEditingPo(actionPo.data)
      setPoAction(null)
    } else if (actionPo.isError) {
      setPoAction(null)
    }
  }
  useEffect(() => {
    if (incoming !== undefined) void navigate(location.pathname, { replace: true, state: null })
  }, [incoming, location.pathname, navigate])
  /** 지금 뽑으려는 PO 문서와 그 서식. 모달은 화면 밑단에 하나만 둔다 — `PoDocButtons` 주석. */
  const [printing, setPrinting] = useState<PoPrintRequest | null>(null)
  /** 번역가를 바꾸려고 연 발주. 같은 이유로 행이 아니라 화면이 들고 있다. */
  const [swapping, setSwapping] = useState<PurchaseOrderRow | null>(null)
  /**
   * 업무 구분을 바꾸려고 연 작업. `editingJob`(서식)과 따로 두는 이유는 두 대화상자가 **다른
   * 것을 저장**하기 때문이다 — 서식은 작업의 모든 칸을, 이쪽은 구분과 그에 딸린 값만 보낸다.
   */
  const [swappingType, setSwappingType] = useState<JobRow | null>(null)
  /** The job whose PM is being reassigned. Kept apart from the form for the reason above. */
  const [swappingPm, setSwappingPm] = useState<JobRow | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  /**
   * 일괄 작업 중 **첫 번째** 실패의 오류.
   *
   * 뮤테이션 훅의 `error` 를 그대로 쓸 수 없다. 순차로 열 건을 돌리면 마지막 건이 성공하는
   * 순간 훅의 `error` 가 지워지고(react-query 가 호출마다 상태를 덮는다), 중간에 실패한 세
   * 건의 이유가 화면에서 사라진다. 요약 문장은 "3건 실패" 라고 적혀 있는데 왜인지는 어디에도
   * 없는 상태가 된다.
   */
  const [bulkError, setBulkError] = useState<unknown>(null)
  const [poDownloading, setPoDownloading] = useState(false)
  /** 인계 창 — 열려 있으면 미리 고른 작업 번호들(빈 배열이면 작업 선택 창부터). */
  const [handingOver, setHandingOver] = useState<string[] | null>(null)
  // 영업 시트 배정 창 (팀장님 2026-12-21, db/008)
  const [sheetAssign, setSheetAssign] = useState(false)
  const [sheetAssignBusy, setSheetAssignBusy] = useState(false)
  const staffList = useStaff().data?.items
  const staffNameOf = (id: string | null | undefined) => (id ? (staffList?.find((x) => x.id === id)?.name ?? null) : null)
  /** 견적서 (팀장님 2026-12-01): 고르기 창(미리 고른 작업) → 편집 창(저장된 것 또는 새것). */
  const [quotePick, setQuotePick] = useState<string[] | null>(null)
  const [quoteOpen, setQuoteOpen] = useState<{ id: string | null; seed?: QuoteDoc } | null>(null)
  const mailSig = useMailSignature()
  /** 견적서 고객 칸 자동 채움 — 프로젝트 고객사의 담당자 (팀장님 2026-12-02). 견적서 창을 열 때만 읽는다. */
  const quoteCustomer = useCustomer(quotePick || quoteOpen ? (projectQuery.data?.customerId ?? null) : null)
  const [groupingOpen, setGroupingOpen] = useState(false)
  const [splitting, setSplitting] = useState<JobRow | null>(null)
  /** 작업 목록 탭 — 작업 / 그룹 (팀장님 2026-11-30). */
  const [jobTab, setJobTabRaw] = useState<'jobs' | 'groups'>('jobs')
  /*
   * 작업/그룹을 바꿔도 화면이 움직이지 않게 (팀장님 2026-11-30): 바꾸기 직전 작업 카드의 높이를 최소 높이로 잡는다 —
   * 그룹 목록이 짧으면 페이지가 줄어 스크롤 위치가 당겨지고, 그 위의 프로젝트 정보가 움직여 보였다.
   */
  const jobCardRef = useRef<HTMLDivElement>(null)
  const [jobCardMin, setJobCardMin] = useState(0)
  const setJobTab = (tab: 'jobs' | 'groups') => {
    const h = jobCardRef.current?.offsetHeight ?? 0
    setJobCardMin((prev) => Math.max(prev, h))
    setJobTabRaw(tab)
  }
  /** [그룹] 탭에서 수정하려고 연 그룹의 작업들. */
  const [editingGroup, setEditingGroup] = useState<JobRow[] | null>(null)

  const project = projectQuery.data
  // 프로젝트 정보란의 청구·청구 유형·정산 (팀장님 2026-12-04).
  const billingQuery = useProjectBilling(project?.id ?? null)
  const money = billingQuery.data ? projectMoneyFacts(billingQuery.data) : null
  const jobs = useMemo(() => jobsQuery.data?.pages.flatMap((p) => p.items) ?? [], [jobsQuery.data])
  const pos = useMemo(() => posQuery.data?.pages.flatMap((p) => p.items) ?? [], [posQuery.data])

  /*
   * 매출·원가·마진. 저장된 금액이 아니라 **지금 시점의 가치**를 더한다 — 이유는 `krwToShow` 에
   * 적혀 있고, 여기서는 하나 더 있다: 마진은 이 둘의 차이다. 한쪽만 현 시세로 계산하면 마진이
   * 어느 시점의 숫자도 아닌 값이 된다.
   */
  const revenue = useMemo(
    () => decimalSum(jobs.map((j) => krwToShow(j.jobPriceKrw, j.jobPriceKsum))),
    [jobs],
  )
  const cost = useMemo(
    () => decimalSum(pos.map((p) => krwToShow(p.poPriceKrw, p.poPriceKsum))),
    [pos],
  )
  const margin = useMemo(() => decimalSubtract(revenue.total, cost.total), [revenue, cost])

  /**
   * 수익률 = 수익 ÷ 매출. **매출이 0 이면 `null` 이고, 그 null 을 숫자로 바꾸지 않는다.**
   *
   * 전에는 이 줄이 없었고, 없는 이유를 "매출이 0 인 프로젝트(견적 단계)가 흔하고 그때 비율은
   * 0 으로 나누는 값이다" 라고 적어 두었다. 그 관찰은 지금도 맞지만 결론이 과했다 — 0 으로
   * 나누는 경우가 **있다**는 것이 비율 자체를 보여 주지 않을 이유는 아니다. 담당자가 수익
   * 금액만 보고 하는 일은 그 금액을 매출로 나누는 것이고, 그 나눗셈을 머릿속에서 하면 틀린다.
   *
   * 대신 못 세는 경우를 숫자로 둔갑시키지 않는다. `decimalPercent` 가 분모 0 에서 `null` 을
   * 돌려주므로(그쪽 주석), 그때 화면은 퍼센트 대신 **왜 못 세는지**를 적는다. 0% 로 적으면
   * 거짓이고, '-' 로 적으면 "계산이 안 되는 화면" 으로 읽힌다 — 셋 중 문장만이 사실이다.
   *
   * 원가가 매출을 넘긴 프로젝트에서는 음수다. 깎지 않는다. 그 음수가 이 화면이 알려 줄 수 있는
   * 가장 중요한 사실이고, 같은 판단이 `decimalPercent` 머리말에도 적혀 있다.
   */
  const marginRate = useMemo(() => decimalPercent(margin, revenue.total), [margin, revenue])

  /*
   * 두 표의 선택. 저장은 id 로 하고 **읽을 때 현재 행과 교집합**을 낸다 — 왜 그래야 하는지는
   * `useRowSelection` 에 적혀 있다. 요점은 이 화면에서 행이 실제로 사라진다는 것이다(일괄
   * 삭제가 지우고 '더 보기' 가 늘린다).
   */
  const jobSel = useRowSelection(jobs)
  const applyGroup = useApplyJobGroup()
  /** [작업 그룹] 단추 — 고른 개수에 따라 (팀장님 2026-11-25). */
  const onGroupButton = async () => {
    if (!project) return
    const picked = jobSel.selected
    if (picked.length === 0) {
      setGroupingOpen(true)
      return
    }
    if (picked.length === 1) {
      const one = picked[0]!
      const shared = !!one.jobGroup && jobs.some((j) => j.id !== one.id && j.jobGroup === one.jobGroup)
      if (!shared) {
        setGroupingOpen(true)
        return
      }
      setSplitting(one) // 예쁜 확인 창으로 묻는다 (팀장님 2026-11-25)
      return
    }
    const res = await applyGroup.mutateAsync({ projectId: project.id, mode: 'merge', jobIds: picked.map((j) => j.id) })
    setNotice(`작업 ${picked.length}건을 작업 그룹 ${res.code} 으로 합쳤습니다.`)
    jobSel.clear()
  }
  const [groupBarEl, setGroupBarEl] = useState<HTMLElement | null>(null)
  const handoversQuery = useProjectHandovers(id ?? '')
  const handoverOf = useMemo(() => latestHandoverByJob(handoversQuery.data), [handoversQuery.data])
  const poSel = useRowSelection(pos)

  /** 작업별 PO 건수. 위 주석의 "PO 없는 작업" 을 세우기 위한 것이다. */
  const poCountByJob = useMemo(() => {
    const out = new Map<string, number>()
    for (const po of pos) out.set(po.jobId, (out.get(po.jobId) ?? 0) + 1)
    return out
  }, [pos])

  const mayUpdateProject = may(profile, NEOTMS_PERMISSION_PROJECT_UPDATE)
  const mayReadJob = may(profile, NEOTMS_PERMISSION_JOB_READ)
  const mayCreateJob = may(profile, NEOTMS_PERMISSION_JOB_CREATE)
  const mayUpdateJob = may(profile, NEOTMS_PERMISSION_JOB_UPDATE)
  const mayDeleteJob = may(profile, NEOTMS_PERMISSION_JOB_DELETE)
  const mayReadPo = may(profile, NEOTMS_PERMISSION_PO_READ)
  const mayCreatePo = may(profile, NEOTMS_PERMISSION_PO_CREATE)
  const mayMailPo = may(profile, NEOTMS_PERMISSION_PO_EMAIL)
  /*
   * 의뢰메일 (팀장님 2026-12-01): 고른 PO 가 없거나 번역가가 섞여 있으면 PO 선택창부터. 같은 번역가의
   * PO 하나 이상이 정해지면 편집창.
   */
  const [mailPick, setMailPick] = useState<{ initial: string[]; message: string | null } | null>(null)
  const [mailPos, setMailPos] = useState<PurchaseOrderRow[] | null>(null)
  /* 품의 기안 (팀장님 2026-12-14) — IMC·MICE 프로젝트: PO 관리 열 [품의](한 건), 의뢰메일 옆 [품의 기안](여러 건). */
  const [approvalPick, setApprovalPick] = useState<string[] | null>(null)
  const [approvalIds, setApprovalIds] = useState<string[] | null>(null)
  const queryClient = useQueryClient()
  const approvalKind = project ? kindOfField(project.prjField, codesAll) : null
  const approvalProject = approvalKind === 'imc' || approvalKind === 'mice'
  const isApprovalPo = (po: PurchaseOrderRow) => po.poType === 'IMC' || po.poType === 'MICE'
  const approvalPos = pos.filter(isApprovalPo)
  /** 언어 및 통번역 PO — 어느 프로젝트든 한 건씩 품의서(1431)를 올린다 (팀장님 2026-12-14). */
  const isLingPo = (po: PurchaseOrderRow) => isLinguistic(po.poType)
  const mayUpdatePo = may(profile, NEOTMS_PERMISSION_PO_UPDATE)
  const mayDeletePo = may(profile, NEOTMS_PERMISSION_PO_DELETE)
  /*
   * Approving a PO's amount is PAYMENT:update, not a purchase-order right - the same split the
   * route table makes and the same one the payment screen checks. Someone who may raise and edit
   * POs here is not thereby someone who may sign off what they cost; that is the whole point of
   * the approval gate, and it would be defeated by reading `mayUpdatePo` instead.
   */
  const mayApprovePo = may(profile, NEOTMS_PERMISSION_PO_APPROVE)

  /*
   * 삭제 두 개. 문구는 각 목록 화면의 것과 **같은 문장**이다(JobsView·PurchaseOrdersView) —
   * 같은 동작을 두 화면에서 다르게 설명하면 어느 쪽이 맞는지 담당자가 확인할 방법이 없다.
   *
   * 작업 삭제는 PO 가 달려 있으면 서버가 거절한다. 그 거절은 정상 동작이고, 본문이 이유를
   * 설명하므로 아래에서 `ErrorNotice` 로 그대로 내보낸다 — 여기서 뭉개면 담당자는 'PO 를 먼저
   * 지워야 한다' 는 사실을 알 길이 없고, 삭제가 그냥 안 되는 화면으로 읽는다.
   */
  const onDeleteJob = async (row: JobRow) => {
    const label = row.jobName || row.jobCode
    if (
      !(await askConfirmText(
        `${label} 작업을 삭제할까요?\n이 작업의 매출이 집계에서 빠집니다. PO 가 달려 있으면 삭제할 수 없습니다.`,
        { title: '작업 삭제', confirmLabel: '삭제', tone: 'danger' },
      ))
    ) {
      return
    }
    await deleteJob.mutateAsync(row.id)
    setNotice(`${label} 작업을 삭제했습니다.`)
  }

  const onDeletePo = async (row: PurchaseOrderRow) => {
    // PO명 은 화면에서 빠졌으므로 코드가 그 PO를 가리키는 유일한 이름이다.
    const label = row.poCode
    if (!(await askConfirm({ title: 'PO 삭제', message: `${label} PO를 삭제할까요?`, confirmLabel: '삭제', tone: 'danger' }))) return
    await deletePo.mutateAsync(row.id)
    setNotice(`PO [${label}]를 삭제했습니다.`)
  }

  /*
   * ── 일괄 작업 네 개 ────────────────────────────────────────────────────
   *
   * 공통 규칙 셋:
   *
   *   1. **순차로 돌고 부분 실패를 허용한다.** 근거는 `runSequential` 에 전부 있다 — 커넥션
   *      예산과 무효화 폭풍, 그리고 "PO 가 달린 작업은 지워지지 않는다" 가 정상 동작이라는 것.
   *   2. **끝나면 선택을 비운다.** 비우지 않으면 지워진 행의 id 가 남아 다음 조작이 없는 행을
   *      건드리려 든다. 복제 쪽도 비운다 — 복제가 끝난 뒤 남아 있는 선택은 "원본이 아직
   *      선택되어 있다" 는 뜻이고, 한 번 더 누르면 조용히 두 벌이 더 생긴다.
   *   3. **확인 문구가 결과를 말한다.** 건수만 묻지 않고 그 조작이 집계에 무엇을 하는지 적는다.
   *      복제는 특히 그렇다 — 매출과 원가가 그만큼 **늘어난다.**
   */

  const runBulk = async <T,>(
    rows: readonly T[],
    confirmText: string,
    verb: string,
    clear: () => void,
    run: (row: T) => Promise<unknown>,
  ) => {
    if (rows.length === 0) return
    if (!(await askConfirmText(confirmText, { title: `선택 ${verb}`, confirmLabel: verb, tone: verb.includes('삭제') ? 'danger' : 'question' }))) return
    setBulkError(null)
    const result = await runSequential(rows, run)
    setBulkError(result.firstError)
    setNotice(describeBulk(result, rows.length, verb))
    clear()
  }

  const onBulkDeleteJobs = () =>
    runBulk(
      jobSel.selected,
      `선택한 작업 ${jobSel.selected.length}건을 삭제할까요?\n이 작업들의 매출이 집계에서 빠집니다. PO 가 달려 있는 작업은 삭제되지 않고 남습니다.`,
      '삭제',
      jobSel.clear,
      (row) => deleteJob.mutateAsync(row.id),
    )

  const onBulkDeletePos = () =>
    runBulk(
      poSel.selected,
      `선택한 PO ${poSel.selected.length}건을 삭제할까요?\n이 PO들의 원가가 집계에서 빠지고, 그만큼 마진이 올라갑니다.`,
      '삭제',
      poSel.clear,
      (row) => deletePo.mutateAsync(row.id),
    )

  /*
   * 복제 두 개. 무엇을 베끼고 무엇을 되돌리는지는 `duplicateJobInput`·
   * `duplicatePurchaseOrderInput` 이 들고 있다 — 요약하면 일과 값은 베끼고, 그 일에 **일어난
   * 사건**(진행 상태, 세금계산서, 지급)은 베끼지 않는다.
   *
   * JOB·PO 코드는 보내지 않는다. 서버가 민든다. 그게 이 기능이 성립하는 이유다.
   */
  const onBulkCopyJobs = () =>
    runBulk(
      jobSel.selected,
      `선택한 작업 ${jobSel.selected.length}건을 복제할까요?\n새 JOB 코드로 같은 내용의 작업이 생기고, 이 프로젝트의 매출이 그만큼 늘어납니다. 진행 상태는 '대기' 로 시작합니다.`,
      '복제',
      jobSel.clear,
      (row) => createJob.mutateAsync(duplicateJobInput(row)),
    )

  /*
   * Bulk approval, through the same confirm-then-run helper as the other four. The one thing it
   * does first is narrow the selection: already-approved POs are dropped, so the count in the
   * prompt, the count run and the count reported are all the same number.
   *
   * The rule and the wording live in `poBulkApprove`, shared with the payment desk - the same act
   * on the same rows should not be described two different ways depending on which screen it was
   * started from.
   */
  const onBulkApprovePos = () => {
    const pending = unapprovedOf(poSel.selected)
    if (poSel.selected.length > 0 && pending.length === 0) {
      setNotice(ALL_ALREADY_APPROVED)
      return
    }
    return runBulk(
      pending,
      approvalPrompt(pending, poSel.selected.length),
      '승인',
      poSel.clear,
      (row) => approvePo.mutateAsync({ id: row.id, input: { approved: true } }),
    )
  }

  const onBulkCopyPos = () =>
    runBulk(
      poSel.selected,
      `선택한 PO ${poSel.selected.length}건을 복제할까요?\n새 PO 코드로 같은 내용의 PO가 생기고, 원가가 그만큼 늘어납니다. 승인·세금계산서·지급 기록은 복제되지 않습니다 — 새 PO는 미승인·미정산으로 시작합니다.`,
      '복제',
      poSel.clear,
      (row) => createPo.mutateAsync(duplicatePurchaseOrderInput(row)),
    )

  /*
   * 제자리 수정. 본문에 **바뀐 한 칸만** 담는다 — 서버의 수정은 부분 수정이고, 보내지 않은
   * 금액은 바뀔 수가 없다(`InlineEditCell` 머리말).
   */
  const patchJob = (row: JobRow, input: Parameters<typeof updateJob.mutateAsync>[0]['input']) =>
    void updateJob.mutateAsync({ id: row.id, input })

  const patchPo = (
    row: PurchaseOrderRow,
    input: Parameters<typeof updatePo.mutateAsync>[0]['input'],
  ) => void updatePo.mutateAsync({ id: row.id, input })

  /*
   * 저장이 도는 동안은 제자리 수정을 잠근다.
   *
   * 저장이 끝나면 목록 질의가 무효화되고 다시 읽히는데, 그 왕복 사이에 같은 칸을 또 고치면
   * 두 번째 수정이 **되돌려진 값**을 바탕으로 만들어진다. 되돌아온 화면이 자기가 보낸 값과
   * 다른 이유를 설명할 방법이 없다.
   */
  const jobBusy = deleteJob.isPending || createJob.isPending || updateJob.isPending
  const poBusy =
    deletePo.isPending || createPo.isPending || updatePo.isPending || approvePo.isPending

  /** 이 프로젝트를 `JobFormModal` 에 넘길 형태로. 작업 등록 시 프로젝트는 고정이다. */
  const projectOption: PickerOption | null = project
    ? {
        id: project.id,
        title: project.prjName || project.prjCode,
        subtitle: [project.prjCode, project.cusCodeName].filter(Boolean).join(' · '),
      }
    : null

  if (projectQuery.isLoading) {
    return (
      <div className={ui.page}>
        <p className={ui.placeholder}>불러오는 중…</p>
      </div>
    )
  }

  if (projectQuery.error || !project) {
    return (
      <div className={ui.page}>
        {/*
         * 여기는 제목을 남긴다.
         *
         * 다른 화면의 제목을 없앤 근거는 "경로 표시줄이 이미 같은 말을 한다" 였다. 이 분기는
         * 그 경로 표시줄이 '업무 › 프로젝트' 라고 적고 있는데 화면에는 아무것도 없는 상태이고,
         * 사용자가 알아야 하는 것은 메뉴 이름이 아니라 **방금 누른 링크가 실패했다**는 사실이다.
         */}
        <h1 className={ui.pageTitle}>프로젝트를 불러올 수 없습니다</h1>
        <ErrorNotice error={projectQuery.error} sticky />
        <p className={ui.pageHint}>
          <Link className={ui.btnLink} to="/projects">
            프로젝트 목록으로 돌아가기
          </Link>
        </p>
      </div>
    )
  }

  const overdue =
    isOverdue(project.prjEday) && !PROJECT_STATES_CLOSED.includes(project.prjState ?? '')

  return (
    <div className={ui.page}>
      {/*
       * 여기도 제목을 남긴다 — 목록 화면들과 달리.
       *
       * 목록에서 제목을 없앤 근거는 '프로젝트' 라는 **메뉴 이름**이 좌측 패널과 경로 표시줄에
       * 이미 두 번 적혀 있다는 것이었다. 이 화면의 제목은 메뉴 이름이 아니라 **이 한 건의
       * 이름**이고, 그건 셸의 어디에도 없다. 담당자들이 주소를 서로 보내는 화면이므로(파일 머리
       * 주석) 받은 사람이 가장 먼저 확인하는 것이 이 줄이다.
       *
       * 다만 크기는 15px 다(`.pageTitle`). 20px 짜리 큰 글자를 쓰지 않는 이유는 아래 표가
       * 12px 이고, 그 사이에 20px 이 끼면 한 화면 안에서 글자 크기가 세 단으로 뛰기 때문이다.
       */}
      <div className={ui.pageBar}>
        <div className={ui.recordHead}>
          <Link className={ui.btnLink} to="/projects">
            <Icon name="chevronLeft" size={11} />
            프로젝트 목록
          </Link>
          <h1 className={ui.pageTitle}>{project.prjName || '(이름 없음)'}</h1>
          <span className={ui.cellMono}>{project.prjCode}</span>
          {project.cusCodeName ? <span className={ui.hint}>{project.cusCodeName}</span> : null}
          {/* 상태 두 개를 제목 줄에 붙인다. 아래 '프로젝트 정보' 카드에도 같은 값이 있지만,
              이 화면에서 가장 먼저 묻는 질문이 "이거 지금 어디까지 왔나" 다.

              세금계산서 칩이 여기 있었다. 프로젝트 등록 폼에서 세금계산서와 세금계산서 번호 두
              칸을 뺐으므로 `prj_invoice_state` 를 쓰는 화면이 하나도 남지 않았고, 아무도 채울
              수 없는 값은 늘 같은 칩으로만 서 있게 된다. 컬럼과 타입은 그대로이므로 되돌리는
              것은 이 줄을 다시 넣는 일이다(`ProjectsView` 머리말 참고). */}
          <StatusChip value={project.prjState} />
          <StatusChip value={project.prjMoneyState} />
          <AcceptanceChip status={project.acceptanceStatus} />
        </div>
        <div className={ui.rowActions}>
          {/* 총괄PM 배정 수락·거절 단추는 상세창에서 뺐다 (팀장님 2026-12-07) — 대시보드 '인계받은 프로젝트 목록' 에서 답한다. */}
          {/* 청구 (팀장님 2026-12-04) — 영업담당 역할의 모든 사람과 시스템관리자. 경영지원부에 청구 요청. */}
          {mayRequestBilling(profile) ? (
            <button type="button" className={`${ui.btn} ${ui.btnBilling}`} onClick={() => setRequestingBilling(true)}>
              청구 요청
            </button>
          ) : null}
          {/* 청구·정산 등록 (팀장님 2026-12-17) — 확인 칸을 보고 프로젝트를 고칠 수 있으며 '청구·정산 등록' 권한도 있는 사람 (팀장님 2026-12-29). 청구·정산 입력창이 한 번에 뜬다. */}
          {mayViewProjectBillingSection(profile) && mayWriteBilling(profile) && mayUpdateProject ? (
            <button type="button" className={`${ui.btn} ${ui.btnBilling}`} onClick={() => setRegisteringBilling(true)}>
              청구·정산 등록
            </button>
          ) : null}
          {mayUpdateProject ? (
            <button type="button" className={ui.btn} onClick={() => setEditingProject(true)}>
              <Icon name="pencil" size={13} />
              프로젝트 수정
            </button>
          ) : null}
        </div>
      </div>

      {notice ? <SuccessNotice>{notice}</SuccessNotice> : null}

      {/* 수락 이력 카드는 뺐다 (팀장님 2026-12-07 — 필요 없음). */}
      {/* 삭제 거절을 읽을 수 있는 자리. 두 표가 멀리 떨어져 있어 각 표 안에 두면 스크롤
          밖에서 사라지므로, 알림은 화면 머리에 모아 둔다. */}
      <ErrorNotice error={deleteJob.error} />
      <ErrorNotice error={deletePo.error} />
      {/* 복제와 제자리 수정의 거절. `bulkError` 가 따로 있는 이유는 그 상태의 주석에 있다. */}
      <ErrorNotice error={createJob.error} />
      <ErrorNotice error={createPo.error} />
      <ErrorNotice error={updateJob.error} />
      <ErrorNotice error={updatePo.error} />
      <ErrorNotice error={bulkError} />

      {/*
       * 매출·원가·수익 세 숫자. 수익률은 **네 번째 상자가 아니라 수익 상자의 둘째 줄**이다.
       *
       * 비율은 금액에 대한 설명이고, 설명은 설명하는 대상 옆에 있어야 한다. 넷으로 늘리면
       * `.statGrid` 의 `auto-fit` 이 한 줄에 네 상자를 밀어 넣어 좁은 화면에서 2+2 로 접히고,
       * 그때 수익률이 매출 아래에 서서 **매출의 비율처럼** 읽힌다.
       */}
      <div className={ui.statGrid}>
        <div className={ui.stat}>
          <span className={ui.statLabel}>매출 (작업 {revenue.counted}건)</span>
          <span className={ui.statValue}>
            <Amount value={revenue.total} kind="revenue" />
          </span>
        </div>
        <div className={ui.stat}>
          <span className={ui.statLabel}>원가 (PO {cost.counted}건)</span>
          <span className={ui.statValue}>
            <Amount value={cost.total} kind="cost" />
          </span>
        </div>
        <div className={ui.stat}>
          <span className={ui.statLabel}>수익 · 수익률</span>
          {/* 수익률도 같은 큰 글씨로 수익 옆에 ' | ' 로 (팀장님 2026-12-07). 셀 수 없으면 작은 안내만. */}
          <span className={ui.statValue}>
            <Amount value={margin} kind="margin" />
            {marginRate !== null ? (
              <>
                {/* 구분선은 회색·보통 굵기·작게 — 숫자가 아니라 칸막이로만 보이게 (팀장님 2026-12-07). */}
                <span style={{ color: 'var(--nt-ink3)', fontWeight: 400, fontSize: '0.75em', margin: '0 0.4em', verticalAlign: '0.1em' }}>|</span>
                {marginRate}%
              </>
            ) : null}
          </span>
          {marginRate === null ? <span className={ui.hint}>매출이 0이라 수익률을 셀 수 없습니다.</span> : null}
        </div>
      </div>

      {/*
       * 합계가 전체가 아닐 수 있는 두 가지 경우를 각각 말한다.
       *
       * 하나는 금액이 비어 있는 행(`skipped`), 다른 하나는 아직 안 읽은 페이지(`hasNextPage`).
       * 둘 다 합계를 실제보다 작게 만들고, 마진은 그 반대 방향으로 틀린다.
       */}
      {revenue.skipped > 0 || cost.skipped > 0 ? (
        <InfoNotice>
          금액이 입력되지 않은 PO가 있습니다 — 작업 {revenue.skipped}건, PO {cost.skipped}건.
          위 합계에서 제외되었으므로 위에 표시되는 수익은 실제와 다를 수 있습니다.
        </InfoNotice>
      ) : null}

      {jobsQuery.hasNextPage || posQuery.hasNextPage ? (
        <InfoNotice>
          이 프로젝트의 하위 건수가 한 페이지를 넘습니다. 아래 '더 보기' 를 눌러 전부 불러온 뒤의
          합계가 전체 합계입니다.
        </InfoNotice>
      ) : null}

      <div className={ui.card}>
        <div className={ui.cardHeader}>
          <span>프로젝트 정보</span>
        </div>
        <div className={ui.cardBody}>
          <div className={ui.detailGrid}>
            {/* 두 상태는 위 제목 줄에도 칩으로 서 있다. 여기 한 번 더 두는 이유는 이 격자가
                '이 프로젝트의 모든 필드' 를 훑는 자리이고, 그 목록에서 상태만 빠지면 "여기
                없다 = 값이 없다" 로 읽히기 때문이다.

                같은 이유로 세금계산서 칸은 **남겨 두지 않았다.** 등록 폼에 그 칸이 없어진 뒤로는
                여기 서 있는 값이 영원히 같은 값이고, '모든 필드' 격자에 바뀔 수 없는 칸이 끼면
                담당자는 어디서 고치는지를 찾게 된다. */}
            {/* 법인 — 정보란 맨 앞 (팀장님 2026-12-08, db/032) */}
            <div className={ui.detailItem}>
              <span className={ui.detailLabel}>법인</span>
              <span className={ui.detailValue}>{project.corpName || corpNameOf(project.corpPrefix) || '-'}</span>
            </div>
            <div className={ui.detailItem}>
              <span className={ui.detailLabel}>진행 상태</span>
              <span className={ui.detailValue}>
                {/* 정보란에서 바로 바꾸기 (팀장님 2026-12-08) — 프로젝트를 고칠 수 있는 사람. IMC 는 '완료'. */}
                {mayUpdateProject ? (
                  <select
                    className={ui.select}
                    style={{ width: 'auto', minWidth: 110, height: 28, padding: '0 8px' }}
                    value={project.prjState ?? ''}
                    disabled={updateProject.isPending}
                    aria-label="진행 상태"
                    onChange={(e) => {
                      const next = e.target.value
                      setStateError(null)
                      updateProject.mutate({ id: project.id, input: { prjState: next } }, { onError: (err) => setStateError(err) })
                    }}
                  >
                    {project.prjState ? null : <option value="">(없음)</option>}
                    {codeOptions(projectStatesFor(kindOfField(project.prjField, codesAll) !== 'translation'), project.prjState).map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                ) : (
                  <StatusChip value={project.prjState} />
                )}
                {stateError ? <ErrorNotice error={stateError} /> : null}
              </span>
            </div>
            {/*
             * 청구 · 청구 유형 · 정산 (팀장님 2026-12-04) — '금액/전체매출액', 다 되면 초록·일부면 주황·0 이면 그대로.
             * 금액은 청구·정산 탭(발행·정산 기록)과 선결제 소진에서 나온다 — projectMoneyFacts.
             */}
            <div className={ui.detailItem}>
              <span className={ui.detailLabel}>청구</span>
              <span className={ui.detailValue}>
                {money ? (
                  <MoneyOfSales value={money.billed} sales={money.sales} title="발행된 금액(선결제 소진 포함) / 전체 매출액(공급가)" />
                ) : (
                  '…'
                )}
                {project.prjBillState?.includes('요청') ? <span className={ui.hint}> ({project.prjBillState})</span> : null}
              </span>
            </div>
            <div className={ui.detailItem}>
              <span className={ui.detailLabel}>청구 유형</span>
              <span className={ui.detailValue}>
                {money && money.billTypes.length > 0 ? money.billTypes.join(', ') : <span className={ui.cellMuted}>-</span>}
              </span>
            </div>
            <div className={ui.detailItem}>
              <span className={ui.detailLabel}>정산</span>
              <span className={ui.detailValue}>
                {money ? (
                  <MoneyOfSales value={money.settled} sales={money.sales} title="입금액(선결제 소진 포함) / 전체 매출액(공급가)" />
                ) : (
                  '…'
                )}
              </span>
            </div>
            <div className={ui.detailItem}>
              <span className={ui.detailLabel}>통화</span>
              <span className={ui.detailValue}>{project.coinCode || '-'}</span>
            </div>
            {/* 시작일/마감일 한 칸 — '시작 → 마감' (팀장님 2026-12-07) */}
            <div className={ui.detailItem}>
              <span className={ui.detailLabel}>시작일/마감일</span>
              <span className={ui.detailValue}>
                {formatDate(project.prjSday)}
                {project.prjSdayTime ? ` ${formatTime(project.prjSdayTime)}` : ''}
                {' → '}
                <span className={overdue ? ui.amountNeg : undefined}>
                  {formatDate(project.prjEday)}
                  {project.prjEdayTime ? ` ${formatTime(project.prjEdayTime)}` : ''}
                  {overdue ? ' (지남)' : ''}
                </span>
              </span>
            </div>
            <div className={ui.detailItem}>
              <span className={ui.detailLabel}>영업담당 / 총괄PM</span>
              <span className={ui.detailValue}>
                {[project.prjMgrName, project.prjPmName].filter(Boolean).join(' / ') || '-'}
                {/* IMC·MICE 담당PM (팀장님 2026-12-09) — 총괄PM 포함 */}
                {(project.prjPmExtraNames ?? []).length > 0 ? (
                  <span className={ui.hint} style={{ display: 'block' }}>
                    담당PM {[...new Set([project.prjPmName, ...(project.prjPmExtraNames ?? [])].filter(Boolean))].join(', ')}
                  </span>
                ) : null}
              </span>
            </div>
            {/* 고객사/담당자 한 칸 (팀장님 2026-12-07) */}
            <div className={ui.detailItem}>
              <span className={ui.detailLabel}>고객사/담당자</span>
              <span className={ui.detailValue}>{[project.cusCodeName, project.cusMgrName].filter(Boolean).join(' / ') || '-'}</span>
            </div>
            <div className={ui.detailItem}>
              <span className={ui.detailLabel}>분야</span>
              {/*
               * 저장된 것은 코드(`PRJ_FIELD1`)이고, 읽을 수 있는 것은 이름('번역')이다. 코드를
               * 그대로 찍으면 이 칸은 **서식에서 고른 것과 다른 글자**를 보여 준다 — 드롭다운에는
               * 이름이 떠 있었으므로, 담당자는 저장이 엉뚱하게 됐다고 읽는다.
               *
               * 이름이 없으면 코드로 떨어진다(`useCodeNames`). 은퇴한 코드가 `PRJ_FIELD1` 로
               * 읽히는 것은 사실의 보고이고, 빈 칸으로 읽히는 것은 거짓이다.
               */}
              <span className={ui.detailValue}>
                {[fieldName(project.prjField), subFieldName(project.prjField2)]
                  .filter(Boolean)
                  .join(' · ') || '-'}
              </span>
            </div>
            {/* 경로 — 분야 옆 (팀장님 2026-11-26). */}
            <div className={ui.detailItem}>
              <span className={ui.detailLabel}>경로</span>
              <span className={ui.detailValue}>
                {project.prjPath ? <PathCopy path={project.prjPath} /> : '-'}
              </span>
            </div>
            <div className={ui.detailItem}>
              <span className={ui.detailLabel}>최종 수정</span>
              <span className={ui.detailValue}>{formatDateTime(project.updatedAt)}</span>
            </div>
          </div>

          {project.prjContent ? (
            <div className={ui.detailItem}>
              <span className={ui.detailLabel}>비고</span>
              <span className={ui.detailValue}>{project.prjContent}</span>
            </div>
          ) : null}
        </div>
      </div>

      {/* ── 작업 ─────────────────────────────────────────────────────────── */}

      <div className={ui.card} ref={jobCardRef} style={jobCardMin > 0 ? { minHeight: jobCardMin } : undefined}>
        <div className={ui.cardHeader}>
          <span>작업 {jobs.length}건</span>
          {/* 탭: 작업 / 그룹 (팀장님 2026-11-30). */}
          {mayReadJob ? (
            <span className={ui.jobTabs} role="tablist" aria-label="작업 목록 보기">
              <button type="button" role="tab" aria-selected={jobTab === 'jobs'} className={`${ui.jobTab} ${jobTab === 'jobs' ? ui.jobTabOn : ''}`} onClick={() => setJobTab('jobs')}>
                작업
              </button>
              <button type="button" role="tab" aria-selected={jobTab === 'groups'} className={`${ui.jobTab} ${jobTab === 'groups' ? ui.jobTabOn : ''}`} onClick={() => setJobTab('groups')}>
                그룹
              </button>
            </span>
          ) : null}
          {/*
           * 선택 건수를 적는다. 체크박스만 있으면 스크롤을 내린 상태에서 몇 건을 골랐는지 알
           * 수 없고, 일괄 삭제는 되돌릴 수 없는 조작이다. 이 숫자는 `useRowSelection` 이 현재
           * 행과 교집합을 낸 결과이므로 **화면에 보이는 체크 개수와 항상 같다.**
           */}
          {jobTab === 'jobs' && jobSel.selected.length > 0 ? (
            <span className={ui.badge}>{jobSel.selected.length}건 선택</span>
          ) : null}
          <span className={ui.spacer} />
          {/*
           * 일괄 버튼은 **고른 것이 있을 때만** 나온다. 늘 보이게 두고 비활성으로 두는 쪽은
           * 택하지 않았다 — 카드 머리글에 늘 떠 있는 '선택 삭제' 는 아무것도 고르지 않은
           * 상태에서 누르는 사람을 만들고, 그 클릭은 아무 일도 하지 않으므로 화면이 고장난
           * 것으로 읽힌다.
           */}
          {jobTab === 'jobs' && jobSel.selected.length > 0 && mayCreateJob ? (
            <button
              type="button"
              className={`${ui.btn} ${ui.btnGhost} ${ui.btnSm}`}
              onClick={() => void onBulkCopyJobs()}
              disabled={jobBusy}
            >
              선택 복제
            </button>
          ) : null}
          {jobTab === 'jobs' && jobSel.selected.length > 0 && mayDeleteJob ? (
            <button
              type="button"
              className={`${ui.btn} ${ui.btnDanger} ${ui.btnSm}`}
              onClick={() => void onBulkDeleteJobs()}
              disabled={jobBusy}
            >
              선택 삭제
            </button>
          ) : null}
          {/*
           * 인계 (팀장님 2026-11-25) — 늘 보인다. 고른 작업이 없으면 작업 선택 창부터, 있으면 바로
           * 인계정보 입력으로 (담당PM 이 빈 작업이 섞여 있으면 작업 선택 창부터).
           */}
          {/* [그룹] 탭: 안내·[인계]·[작업 그룹] 을 ProjectJobGroups 가 이 자리에 그린다 — 단추가 제자리 (팀장님 2026-12-01). */}
          {jobTab === 'groups' && mayReadJob && project ? <span ref={setGroupBarEl} style={{ display: 'contents' }} /> : null}
          {/* 시트 배정 (팀장님 2026-12-21) — 영업담당이 바뀐 적이 있는 프로젝트에서, 영업 역할인 사람만. */}
          {jobTab === 'jobs' && mayUpdateProject && mayRequestBilling(profile) && project?.prjMgrPrevId ? (
            <button type="button" className={`${ui.btn} ${ui.btnSm}`} onClick={() => setSheetAssign(true)} title="영업담당이 바뀐 이 프로젝트의 작업이 어느 영업 업무 시트에 올라갈지 정합니다">
              시트 배정
            </button>
          ) : null}
          {jobTab === 'jobs' && mayUpdateProject && project && !isImcProject(project.prjField, codesAll) ? (
            <button
              type="button"
              className={`${ui.btn} ${ui.btnSm}`}
              onClick={() => setHandingOver(jobSel.selected.map((j) => j.id))}
              title="작업을 각 담당PM 에게 인계합니다"
            >
              인계
            </button>
          ) : null}
          {jobTab === 'jobs' && mayReadJob && project && !isImcProject(project.prjField, codesAll) ? (
            <button type="button" className={`${ui.btn} ${ui.btnSm}`} onClick={() => setQuotePick(jobSel.selected.map((j) => j.id))} title="작업이나 그룹을 골라 견적서를 만듭니다 · 저장된 견적서 열기">
              견적서 생성
            </button>
          ) : null}
          {/* 작업 그룹 (팀장님 2026-11-25) — 여럿: 합치기, 하나: 분리 또는 조정 창, 없음: 조정 창. */}
          {jobTab === 'jobs' && mayUpdateJob && project ? (
            <button
              type="button"
              className={`${ui.btn} ${ui.btnSm}`}
              disabled={applyGroup.isPending}
              onClick={() => void onGroupButton().catch((e: unknown) => setNotice(`작업 그룹을 바꾸지 못했습니다: ${e instanceof Error ? e.message : String(e)}`))}
              title="고른 작업을 한 그룹으로 합치거나, 분리하거나, 그룹을 조정합니다"
            >
              작업 그룹
            </button>
          ) : null}
          {mayCreateJob ? (
            <button
              type="button"
              className={`${ui.btn} ${ui.btnSm}`}
              onClick={() => setEditingJob(null)}
            >
              작업 추가
            </button>
          ) : null}
        </div>

        {!mayReadJob ? (
          <div className={ui.cardBody}>
            <p className={ui.hint}>작업 조회 권한이 없어 이 프로젝트의 매출을 볼 수 없습니다.</p>
          </div>
        ) : jobTab === 'groups' && project ? (
          <>
            <ProjectJobGroups
              jobs={jobs}
              handoverOf={handoverOf}
              poCountByJob={poCountByJob}
              mayUpdateJob={mayUpdateJob}
              mayDeleteJob={mayDeleteJob}
              mayHandover={mayUpdateProject && !isImcProject(project.prjField, codesAll)}
              hideQuote={isImcProject(project.prjField, codesAll)}
              busy={jobBusy || applyGroup.isPending}
              onMerge={async (jobIds) => (await applyGroup.mutateAsync({ projectId: project.id, mode: 'merge', jobIds })).code}
              onSplit={async (jobIds) => (await applyGroup.mutateAsync({ projectId: project.id, mode: 'new', jobIds })).code}
              onOpenGroupModal={() => setGroupingOpen(true)}
              onHandover={(ids) => setHandingOver(ids)}
              onQuote={(ids) => setQuotePick(ids)}
              onEditGroup={(list) => {
                // 언어·비언어 작업이 섞인 그룹은 한 창에 담을 수 없다 — 작업별로.
                if (new Set(list.map((j) => isLinguistic(j.jobType))).size > 1) {
                  setNotice('언어 작업과 비언어 작업이 섞인 그룹입니다. 그룹을 펼쳐 작업별로 수정해 주세요.')
                  return
                }
                if (list.length === 1) setEditingJob(list[0]!)
                else setEditingGroup(list)
              }}
              onDeleteGroup={(list) =>
                void runBulk(
                  list,
                  `작업 그룹 ${list[0]?.jobGroup ?? ''} 의 작업 ${String(list.length)}건을 모두 삭제할까요?
(${list.map((j) => j.jobCode).join(', ')})
이 작업들의 매출이 집계에서 빠집니다. PO 가 달려 있는 작업은 삭제되지 않고 남습니다.`,
                  '삭제',
                  () => undefined,
                  (row) => deleteJob.mutateAsync(row.id),
                )
              }
              onEditJob={(j) => setEditingJob(j)}
              onNotice={setNotice}
              barEl={groupBarEl}
            />
            <LoadMore
              hasNextPage={!!jobsQuery.hasNextPage}
              isFetchingNextPage={jobsQuery.isFetchingNextPage}
              onClick={() => void jobsQuery.fetchNextPage()}
            />
          </>
        ) : (
          <>
            <div className={`${ui.cardBodyFlush} ${ui.tableWrap}`}>
              <table className={ui.table}>
                <thead>
                  <tr>
                    {/*
                     * 머리글 체크박스. **지금 화면의 행만** 켜고 끈다 — '더 보기' 로 아직
                     * 불러오지 않은 행까지 고를 수는 없고, 고른 척하면 일괄 삭제가 사용자가
                     * 본 적 없는 행을 지운다.
                     *
                     * `ref` 로 `indeterminate` 를 세운다. 이 속성은 HTML 속성이 아니라 DOM
                     * 프로퍼티라서 JSX 로 줄 수 없다. 일부만 골랐을 때 체크박스가 **꺼진**
                     * 모양이면 '전체 선택' 과 '전체 해제' 중 어느 쪽이 일어날지 알 수 없다.
                     */}
                    <th className={ui.cellCheck}>
                      <input
                        type="checkbox"
                        aria-label="작업 전체 선택"
                        checked={jobSel.allSelected}
                        ref={(el) => {
                          if (el) el.indeterminate = jobSel.someSelected
                        }}
                        onChange={jobSel.toggleAll}
                      />
                    </th>
                    <th>JOB 그룹</th>
                    <th>JOB코드</th>
                    <th>작업명</th>
                    {/* 작업 목록 화면과 같은 열이다 — `JobPmName` 머리말 참고. */}
                    <th>담당 PM</th>
                    {/* 작업 목록 화면과 같은 한 열이다 — JobsView 의 같은 열 주석 참고. */}
                    {/* 언어 페어 — 업무 구분과 상관없이 출발어 → 도착어 (팀장님 2026-11-25). 작업 종류는 오른쪽 열. */}
                    <th>언어 페어</th>
                    <th>작업 종류</th>
                    <th>물량 · 단가</th>
                    <th>매출(원화)</th>
                    <th>PO</th>
                    <th>마감일</th>
                    <th>상태</th>
                    <th>인계 여부</th>
                    {/* 수정 · PO 추가 · 견적서 생성 · 삭제 — '관리' 열 (팀장님 2026-12-02). */}
                    <th>관리</th>
                  </tr>
                </thead>
                <tbody>
                  <TableState
                    isLoading={jobsQuery.isLoading}
                    error={jobsQuery.error}
                    isEmpty={jobs.length === 0}
                    emptyText="이 프로젝트에는 작업이 없습니다. 작업을 추가하면 매출이 잡힙니다."
                    colSpan={14}
                  />
                  {jobs.map((job) => {
                    const poCount = poCountByJob.get(job.id) ?? 0
                    const on = jobSel.isSelected(job.id)
                    return (
                      <Fragment key={job.id}>
                      <tr className={on ? ui.rowSelected : ''}>
                        <td className={ui.cellCheck}>
                          <input
                            type="checkbox"
                            aria-label={`${job.jobCode} 선택`}
                            checked={on}
                            onChange={() => jobSel.toggle(job.id)}
                          />
                        </td>
                        <td className={ui.cellMono}>{job.jobGroup ?? '-'}</td>
                        <td className={ui.cellMono}>{job.jobCode}</td>
                        {/*
                         * 두 번 눌러 고치는 칸 셋 중 첫째 — 작업명. 권한이 없으면 평범한
                         * 칸으로 그려진다(점선 밑줄도 없다): 고칠 수 없는 칸에 고칠 수 있다는
                         * 단서를 붙이면 두 번 눌러 보고 아무 일도 안 일어나는 것을 겪게 된다.
                         */}
                        <InlineTextCell
                          value={job.jobName}
                          editable={mayUpdateJob && !jobBusy}
                          ariaLabel={`${job.jobCode} 작업명`}
                          onCommit={(jobName) => patchJob(job, { jobName })}
                        />
                        {/*
                         * Double-click to reassign the PM. Same cell and same dialog as 작업 목록,
                         * from the same file - a job table that drew this one differently would be
                         * the pair of ternaries the job-type cell above exists to avoid.
                         */}
                        <InlinePickerCell
                          editable={mayUpdateJob && !jobBusy}
                          title="두 번 눌러 담당 PM 변경"
                          onOpen={() => setSwappingPm(job)}
                        >
                          <JobPmName job={job} />
                        </InlinePickerCell>
                        {/*
                         * 두 번 눌러 업무 구분을 바꾼다. 작업 목록(`JobsView`)의 같은 칸과 **같은
                         * 함수로 그리고 같은 대화상자를 연다** — 두 화면이 각자 삼항 연산자를 들고
                         * 있었고, 그런 쌍은 한쪽만 고쳐지는 날이 온다.
                         *
                         * 저장은 대화상자가 자기 뮤테이션으로 한다. 그래서 `patchJob` 을 거치지
                         * 않고, `jobBusy` 도 보지 않는다 — 여는 일만 하는 칸이다.
                         */}
                        <InlinePickerCell
                          editable={mayUpdateJob && !jobBusy}
                          title="두 번 눌러 업무 구분·언어 변경"
                          className={ui.cellMuted}
                          onOpen={() => setSwappingType(job)}
                        >
                          {names.pair(job.jobSlang, job.jobElang) || '-'}
                        </InlinePickerCell>
                        <td>{workName(job.workCode) || '-'}</td>
                        {/*
                         * 비언어 작업에서는 두 줄 모두 `-` 가 된다 — 의도한 모습이고, JobsView 의
                         * 같은 칸에 이유가 적혀 있다. 네 값 모두 언어 상세 테이블의 컬럼이므로
                         * (db/012_job_pricing.sql) 서버가 null 을 돌려준다.
                         */}
                        <td className={ui.cellMuted}>
                          <div>
                            {tidyNumber(job.jobVolume) || '-'} {names.name(job.unitCode)}
                          </div>
                          <div>
                            <Amount value={job.jobPrice} coinCode={job.coinCode} />
                          </div>
                        </td>
                        <td>
                          <Amount
                            value={krwToShow(job.jobPriceKrw, job.jobPriceKsum)}
                            kind="revenue"
                          />
                          {/* 선결제 소진 (팀장님 2026-11-30): 코드 · 충당 · 부족(추가 정산). */}
                          {job.prepayId ? (
                            <div className={ui.cellMuted} title={job.prepayName ?? undefined} style={{ fontSize: 11, whiteSpace: 'nowrap' }}>
                              {job.prepayCode} · 충당 {Number(job.prepayAllocated ?? 0).toLocaleString('ko-KR')}
                              {Number(job.prepayShortfall ?? 0) > 0 ? (
                                <b style={{ color: '#d93025' }}> · 부족 {Number(job.prepayShortfall).toLocaleString('ko-KR')}</b>
                              ) : null}
                            </div>
                          ) : null}
                        </td>
                        <td>
                          {poCount > 0 ? (
                            <span className={ui.badge}>{poCount}건</span>
                          ) : (
                            // 원가가 없는 작업. 마진이 과대계상된 상태다 — 위 주석 참고.
                            <span className={`${ui.badge} ${ui.badgeWarn}`}>없음</span>
                          )}
                        </td>
                        <InlineDateCell
                          value={job.jobEday}
                          editable={mayUpdateJob && !jobBusy}
                          ariaLabel={`${job.jobCode} 마감일`}
                          className={
                            isOverdue(job.jobEday) &&
                            job.jobState !== '완료' &&
                            job.jobState !== '취소'
                              ? ui.amountNeg
                              : ui.cellMuted
                          }
                          onCommit={(jobEday) => patchJob(job, { jobEday })}
                        />
                        {/*
                         * 상태는 `codeOptions` 를 거친 목록으로 고친다. 그러지 않으면 운영
                         * 데이터의 레거시 상태값이 목록에 없을 때 `<select>` 가 첫 항목('대기')을
                         * 고른 것처럼 그리고, 아무것도 안 고르고 닫은 담당자의 '검수' 작업이
                         * 대기로 돌아간 것처럼 보인다.
                         */}
                        <InlineSelectCell
                          value={job.jobState}
                          options={codeOptions(JOB_STATES, job.jobState)}
                          editable={mayUpdateJob && !jobBusy}
                          ariaLabel={`${job.jobCode} 상태`}
                          onCommit={(jobState) => patchJob(job, { jobState })}
                        />
                        <HandoverStateCell handover={handoverOf.get(job.id)} jobLabel={`${job.jobCode} ${job.jobName ?? ''}`.trim()} />
                        <td>
                          <div className={ui.rowActions}>
                            {mayUpdateJob ? (
                              <button
                                type="button"
                                className={`${ui.btn} ${ui.btnGhost} ${ui.btnSm}`}
                                onClick={() => setEditingJob(job)}
                              >
                                수정
                              </button>
                            ) : null}
                            {mayCreatePo ? (
                              <button
                                type="button"
                                className={`${ui.btn} ${ui.btnGhost} ${ui.btnSm}`}
                                onClick={() => {
                                  setPoForJob({
                                    id: job.id,
                                    title: job.jobName || job.jobCode,
                                    subtitle: job.jobCode,
                                  })
                                  setEditingPo(null)
                                }}
                              >
                                PO 추가
                              </button>
                            ) : null}
                            {/* 이 작업을 고른 채로 견적서 창 (팀장님 2026-12-02). */}
                            {mayReadJob && project && !isImcProject(project.prjField, codesAll) ? (
                              <button
                                type="button"
                                className={`${ui.btn} ${ui.btnGhost} ${ui.btnSm}`}
                                onClick={() => setQuotePick([job.id])}
                                title="이 작업으로 견적서를 만듭니다 · 저장된 견적서 열기"
                              >
                                견적서 생성
                              </button>
                            ) : null}
                            {mayDeleteJob ? (
                              <button
                                type="button"
                                className={`${ui.btn} ${ui.btnDanger} ${ui.btnSm}`}
                                onClick={() => void onDeleteJob(job)}
                                disabled={deleteJob.isPending}
                              >
                                삭제
                              </button>
                            ) : null}
                          </div>
                        </td>
                      </tr>
                      {/* IMC 세부작업 — 그 작업 아래 별도 표 (팀장님 2026-12-08, 전에는 'ㄴ' 줄). */}
                      <SubtaskTableRow job={job} lead={3} span={11} />
                      </Fragment>
                    )
                  })}
                </tbody>
              </table>
            </div>

            <LoadMore
              hasNextPage={!!jobsQuery.hasNextPage}
              isFetchingNextPage={jobsQuery.isFetchingNextPage}
              onClick={() => void jobsQuery.fetchNextPage()}
            />
          </>
        )}
      </div>

      {splitting && project ? (
        <ConfirmDialog
          title="작업 그룹 분리"
          message="해당 작업을 별도의 작업 그룹으로 분리하시겠습니까?"
          detail={
            <>
              <b>{splitting.jobCode}</b> {splitting.jobName ?? ''}
              <br />
              지금 그룹 <b>{splitting.jobGroup ?? '-'}</b> (작업 {jobs.filter((j) => j.jobGroup === splitting.jobGroup).length}건) → 새 그룹 코드를 받습니다.
            </>
          }
          confirmLabel="분리"
          pending={applyGroup.isPending}
          onCancel={() => setSplitting(null)}
          onConfirm={() => {
            const one = splitting
            void applyGroup
              .mutateAsync({ projectId: project.id, mode: 'new', jobIds: [one.id] })
              .then((res) => {
                setNotice(`${one.jobCode} 작업을 새 작업 그룹 ${res.code} 으로 분리했습니다.`)
                jobSel.clear()
              })
              .catch((e: unknown) => setNotice(`작업 그룹을 바꾸지 못했습니다: ${e instanceof Error ? e.message : String(e)}`))
              .finally(() => setSplitting(null))
          }}
        />
      ) : null}

      {groupingOpen && project ? (
        <JobGroupModal projectId={project.id} jobs={jobs} onClose={() => setGroupingOpen(false)} onNotice={setNotice} />
      ) : null}

      {quotePick && project ? (
        <QuotePickModal
          projectId={project.id}
          jobs={jobs}
          initial={quotePick}
          mayWrite={mayUpdateProject}
          onClose={() => setQuotePick(null)}
          onNotice={setNotice}
          onOpen={(id) => {
            setQuotePick(null)
            setQuoteOpen({ id })
          }}
          onCreate={(picked) => {
            setQuotePick(null)
            setQuoteOpen({
              id: null,
              seed: newQuoteDoc({ project, contacts: quoteCustomer.data?.contacts, jobs: picked, me: mailSig.data ?? null, today: todayKst(), names }),
            })
          }}
        />
      ) : null}
      {quoteOpen && project ? (
        <QuoteModal
          projectId={project.id}
          quoteId={quoteOpen.id}
          seed={quoteOpen.seed}
          jobs={jobs}
          jobsComplete={!jobsQuery.hasNextPage}
          contacts={quoteCustomer.data?.contacts ?? []}
          onRegenerate={(ids) => {
            setQuoteOpen(null)
            setQuotePick(ids.filter((jid) => jobs.some((j) => j.id === jid)))
          }}
          onClose={() => setQuoteOpen(null)}
          onNotice={setNotice}
        />
      ) : null}

      {sheetAssign && project ? (
        <SalesSheetAssignModal
          prevName={staffNameOf(project.prjMgrPrevId)}
          currentName={project.prjMgrName}
          pending={sheetAssignBusy}
          confirmLabel="배정"
          onCancel={() => setSheetAssign(false)}
          onChoose={(m: SalesSheetMode) => {
            setSheetAssignBusy(true)
            void assignSalesSheet(project.id, m)
              .then(() => {
                setSheetAssign(false)
                void queryClient.invalidateQueries()
              })
              .catch((e: unknown) => setBulkError(e))
              .finally(() => setSheetAssignBusy(false))
          }}
        />
      ) : null}
      {handingOver && project ? (
        <JobHandoverFlow
          projectId={project.id}
          projectLabel={`${project.prjCode} ${project.prjName ?? ''}`.trim()}
          projectPath={project.prjPath ?? ''}
          preselected={handingOver}
          onClose={() => setHandingOver(null)}
          onDone={(m) => {
            setNotice(m)
            jobSel.clear()
          }}
        />
      ) : null}

      {/* ── PO ─────────────────────────────────────────────────────────── */}

      <div className={ui.card}>
        <div className={ui.cardHeader}>
          <span>PO {pos.length}건</span>
          {poSel.selected.length > 0 ? (
            <span className={ui.badge}>{poSel.selected.length}건 선택</span>
          ) : null}
          <span className={ui.spacer} />
          {/*
           * 'PO 추가'. 전에는 이 자리에 버튼이 없었고, 그 이유는 "PO 는 작업에 달리므로 어느
           * 작업인지가 먼저 정해져야 한다" 였다 — 그래서 등록 입구가 위 작업 표의 행별
           * 'PO 추가' 하나뿐이었다.
           *
           * 그 전제는 맞지만 결론이 틀렸다. 작업이 먼저 정해져야 한다는 것은 **폼에 작업
           * 선택란이 필요하다**는 뜻이고, 그 선택란은 이미 있다(`JobPicker`). 입구를 막을
           * 이유가 아니다. 막아 둔 결과는 "이 프로젝트에 발주를 하나 더 넣자" 를 하려면 작업
           * 표까지 거슬러 올라가 **어느 작업이었는지 먼저 기억해 내야** 하는 것이었고, 작업이
           * 스무 건인 프로젝트에서 그건 기억이 아니라 추측이다.
           *
           * 행별 버튼은 그대로 남는다 — 작업을 보면서 그 작업의 발주를 넣는 것이 더 빠른 경우가
           * 실제로 많고, 그쪽은 작업이 **정해진 채로** 열린다(`fixedJob`).
           *
           * 여기서 여는 폼의 작업 검색은 **이 프로젝트로 한정**한다(`jobScopeProjectId`). 한정하지
           * 않으면 다른 프로젝트의 작업을 고를 수 있고, 그러면 이 프로젝트의 원가가 저쪽 매출에
           * 붙는다 — `JobPicker` 주석에 그 사고가 적혀 있다.
           */}
          {mayMailPo && pos.length > 0 ? (
            <button
              type="button"
              className={`${ui.btn} ${ui.btnGhost} ${ui.btnSm}`}
              title="번역가에게 의뢰메일 — 같은 번역가의 PO 여럿을 한 통으로 보낼 수 있습니다"
              onClick={() => {
                const picked = [...poSel.selected]
                if (picked.length > 0 && sameTranslator(picked)) setMailPos(picked)
                else
                  setMailPick({
                    initial: picked.map((p) => p.id),
                    message: picked.length > 0 ? '번역가가 다른 PO 가 섞여 있습니다. 한 번역가의 PO 만 골라 주세요.' : null,
                  })
              }}
              disabled={poBusy}
            >
              <Icon name="mail" size={13} />
              의뢰메일
            </button>
          ) : null}
          {mayReadPo && pos.length > 0 ? (
            <button
              type="button"
              className={`${ui.btn} ${ui.btnGhost} ${ui.btnSm}`}
              title="고른 PO 를 PDF 로 받습니다 (여러 건은 zip 하나로)"
              disabled={poBusy || poDownloading}
              onClick={() =>
                void (async () => {
                  if (poSel.selected.length === 0) {
                    setBulkError('다운로드할 PO 를 먼저 골라 주세요.')
                    return
                  }
                  setPoDownloading(true)
                  try {
                    const name = await downloadPurchaseOrders(poSel.selected, names)
                    setNotice(`PO ${String(poSel.selected.length)}건을 내려받았습니다 — ${name}`)
                  } catch (e) {
                    setBulkError(e)
                  } finally {
                    setPoDownloading(false)
                  }
                })()
              }
            >
              {poDownloading ? '만드는 중…' : '다운로드'}
            </button>
          ) : null}
          {mayReadPo && project && ((approvalProject && approvalPos.length > 0) || pos.some(isLingPo)) ? (
            <button
              type="button"
              className={`${ui.btn} ${ui.btnGhost} ${ui.btnSm}`}
              title="고른 PO 로 하이웍스 품의를 올립니다 (IMC·MICE 는 여러 건, 언어 및 통번역은 한 건씩) — 미리보기에서 확인·수정 후 제출"
              onClick={() => {
                const lingPicked = poSel.selected.filter(isLingPo)
                if (lingPicked.length > 0) {
                  if (lingPicked.length === 1 && poSel.selected.length === 1) setApprovalIds([lingPicked[0]!.id])
                  else setBulkError('언어 및 통번역 PO 는 품의를 한 건씩 올립니다. PO 하나만 골라 주세요.')
                  return
                }
                const picked = poSel.selected.filter((p) => isApprovalPo(p)).map((p) => p.id)
                if (picked.length > 0) setApprovalIds(picked)
                else if (approvalProject && approvalPos.length > 0) setApprovalPick([])
                else setBulkError('품의를 올릴 PO 를 하나 골라 주세요.')
              }}
              disabled={poBusy}
            >
              품의 기안
            </button>
          ) : null}
          {mayApprovePo && mayReadPo && pos.length > 0 ? (
            <button
              type="button"
              className={`${ui.btn} ${ui.btnGhost} ${ui.btnSm}`}
              title="고른 PO 를 승인합니다 (이미 승인된 PO 는 건너뜁니다)"
              onClick={() => void onBulkApprovePos()}
              disabled={poBusy || poSel.selected.length === 0}
            >
              승인
            </button>
          ) : null}
          {mayUpdatePo && project && kindOfField(project.prjField, codesAll) === 'mice' && pos.length > 0 ? (
            <button
              type="button"
              className={`${ui.btn} ${ui.btnGhost} ${ui.btnSm}`}
              title="고른 PO(고르지 않으면 이 프로젝트의 MICE PO 전부)를 작업별로 표에 채워 한꺼번에 수정합니다"
              onClick={() => {
                const picked = poSel.selected.length > 0 ? [...poSel.selected] : pos
                const micePos = picked.filter((p) => p.poType === 'MICE')
                if (micePos.length === 0) {
                  setNotice('고칠 MICE PO가 없습니다 — 번역·IMC PO는 각 줄의 [수정]으로 고쳐 주세요.')
                  return
                }
                if (micePos.length < picked.length) setNotice(`번역·IMC PO ${String(picked.length - micePos.length)}건은 빼고 MICE PO ${String(micePos.length)}건을 엽니다.`)
                setBulkMicePos(micePos)
              }}
              disabled={poBusy}
            >
              <Icon name="pencil" size={13} />
              PO 수정
            </button>
          ) : null}
          {mayUpdatePo && project && isImcProject(project.prjField, codesAll) && pos.length > 0 ? (
            <button
              type="button"
              className={`${ui.btn} ${ui.btnGhost} ${ui.btnSm}`}
              title="고른 PO(고르지 않으면 이 프로젝트의 IMC PO 전부)를 표에 채워 한꺼번에 수정합니다"
              onClick={() => {
                const picked = poSel.selected.length > 0 ? [...poSel.selected] : pos
                const imcPos = picked.filter((p) => p.poType === 'IMC')
                if (imcPos.length === 0) {
                  setNotice('고친 IMC PO가 없습니다 — 번역 PO는 각 줄의 [수정]으로 고쳐 주세요.')
                  return
                }
                if (imcPos.length < picked.length) setNotice(`번역 PO ${String(picked.length - imcPos.length)}건은 빼고 IMC PO ${String(imcPos.length)}건을 엽니다.`)
                setBulkPos(imcPos)
              }}
              disabled={poBusy}
            >
              <Icon name="pencil" size={13} />
              PO 수정
            </button>
          ) : null}
          {mayCreatePo ? (
            <button
              type="button"
              className={`${ui.btn} ${ui.btnGhost} ${ui.btnSm}`}
              onClick={() => {
                setPoForJob(null)
                setEditingPo(null)
              }}
              disabled={poBusy}
            >
              <Icon name="plus" size={13} />
              PO 추가
            </button>
          ) : null}
          {poSel.selected.length > 0 && mayApprovePo ? (
            <button
              type="button"
              className={`${ui.btn} ${ui.btnPrimary} ${ui.btnSm}`}
              onClick={() => void onBulkApprovePos()}
              disabled={poBusy}
            >
              선택 승인
            </button>
          ) : null}
          {poSel.selected.length > 0 && mayCreatePo ? (
            <button
              type="button"
              className={`${ui.btn} ${ui.btnGhost} ${ui.btnSm}`}
              onClick={() => void onBulkCopyPos()}
              disabled={poBusy}
            >
              선택 복제
            </button>
          ) : null}
          {poSel.selected.length > 0 && mayDeletePo ? (
            <button
              type="button"
              className={`${ui.btn} ${ui.btnDanger} ${ui.btnSm}`}
              onClick={() => void onBulkDeletePos()}
              disabled={poBusy}
            >
              선택 삭제
            </button>
          ) : null}
        </div>

        {!mayReadPo ? (
          <div className={ui.cardBody}>
            <p className={ui.hint}>PO 조회 권한이 없어 이 프로젝트의 원가를 볼 수 없습니다.</p>
          </div>
        ) : (
          <>
            <div className={`${ui.cardBodyFlush} ${ui.tableWrap}`}>
              <table className={ui.table}>
                <thead>
                  <tr>
                    {/* 작업 표의 머리글 체크박스와 같다 — 그쪽 주석 참고. */}
                    <th className={ui.cellCheck}>
                      <input
                        type="checkbox"
                        aria-label="PO 전체 선택"
                        checked={poSel.allSelected}
                        ref={(el) => {
                          if (el) el.indeterminate = poSel.someSelected
                        }}
                        onChange={poSel.toggleAll}
                      />
                    </th>
                    <th>PO코드</th>
                    <th>작업</th>
                    <th>번역가</th>
                    <th>원가(원화)</th>
                    <th>납기</th>
                    {/*
                     * The approval column exists because the 선택 승인 button above it does. Bulk
                     * approving without it would be blind in both directions: no way to see which
                     * of the selected rows the action will actually change, and no way to see
                     * afterwards that it changed them. The payment screen shows the same chip.
                     */}
                    <th>승인</th>
                    <th>지급</th>
                    <th>관리</th>
                  </tr>
                </thead>
                <tbody>
                  <TableState
                    isLoading={posQuery.isLoading}
                    error={posQuery.error}
                    isEmpty={pos.length === 0}
                    emptyText="이 프로젝트에는 PO가 없습니다. 원가가 0이므로, 수익과 매출은 동일합니다."
                    colSpan={9}
                  />
                  {pos.map((po) => {
                    const on = poSel.isSelected(po.id)
                    return (
                      <tr key={po.id} className={on ? ui.rowSelected : ''}>
                        <td className={ui.cellCheck}>
                          <input
                            type="checkbox"
                            aria-label={`${po.poCode} 선택`}
                            checked={on}
                            onChange={() => poSel.toggle(po.id)}
                          />
                        </td>
                        <td className={ui.cellMono}>{po.poCode}</td>
                        <td className={ui.cellMuted}>{po.jobName || po.jobCode || '-'}</td>
                        {/*
                         * 번역가는 칸 안에서 고를 수 없어 대화상자로 연다 — 고르는 방법이
                         * 검색이기 때문이다(`InlinePickerCell`). 승인·정산완료에서 막는 이유는
                         * `TranslatorSwapModal` 이 들고 있고, 이 칸과 그 대화상자가 같은 함수로
                         * 판단한다.
                         */}
                        <InlinePickerCell
                          editable={mayUpdatePo && !poBusy && mayChangeTranslator(po)}
                          title={translatorLockReason(po) ?? '두 번 눌러 번역가 변경'}
                          onOpen={() => setSwapping(po)}
                        >
                          {po.poTranName ? (
                            po.poTranName
                          ) : (
                            <span className={`${ui.badge} ${ui.badgeWarn}`}>미지정</span>
                          )}
                        </InlinePickerCell>
                        <td>
                          <Amount value={krwToShow(po.poPriceKrw, po.poPriceKsum)} kind="cost" />
                        </td>
                        <InlineDateCell
                          value={po.poEday}
                          editable={mayUpdatePo && !poBusy}
                          ariaLabel={`${po.poCode} 납기`}
                          className={
                            isOverdue(po.poEday) && !po.poApproved
                              ? ui.amountNeg
                              : ui.cellMuted
                          }
                          onCommit={(poEday) => patchPo(po, { poEday })}
                        />
                        <td>
                          <ApprovalChip approved={po.poApproved} />
                          {/*
                           * Who approved it and when. Approval is the act of accepting
                           * responsibility for an amount, so the record of it belongs on screen -
                           * the same reasoning, and the same two lines, as the payment screen.
                           */}
                          {po.poApproved && po.poApprovedAt ? (
                            <div className={ui.cellMuted}>
                              {formatDateTime(po.poApprovedAt)}
                              {po.poApprovedBy ? ` · ${po.poApprovedBy}` : ''}
                            </div>
                          ) : null}
                        </td>
                        {/*
                         * 지급 상태는 **제자리 수정 대상이 아니다.** 셋 중 하나만 평범한 칸으로
                         * 남은 것이 의도다.
                         *
                         * `poMoneyState` 를 바꾸는 것은 "번역가에게 돈을 줬다" 고 적는 일이고, 그
                         * 기록에는 금액(`poMoneyPrice`)과 날짜(`poMoneyDay`)와 수단
                         * (`poMoneyGubun`)이 함께 있어야 뜻이 생긴다. 상태 한 칸만 '정산완료' 로
                         * 바꾸면 **얼마를 언제 줬는지가 비어 있는 정산완료**가 만들어지고, 그 행은
                         * 정산 대상 목록에서 사라지는데 지급 기록은 어디에도 없다. 그래서 지급은
                         * 결제 화면의 정산 모달만 쓴다 — 서버도 같은 판단이고, 그 네 칸을 묶어
                         * 받는 별도 엔드포인트(`PoSettlementInput`)를 두고 있다.
                         */}
                        <td>
                          <StatusChip value={po.poMoneyState} />
                        </td>
                        <td>
                          <div className={ui.rowActions}>
                            {/*
                             * 국 / 영 발주서. 미승인 PO 에서 비활성인 이유까지 전부
                             * `PoDocButtons` 에 있다 — 세 화면이 같은 컴포넌트를 쓴다.
                             */}
                            <PoDocButtons po={po} onPick={setPrinting} />
                            {(approvalProject && isApprovalPo(po)) || isLingPo(po) ? (
                              <button
                                type="button"
                                className={`${ui.btn} ${ui.btnGhost} ${ui.btnSm}`}
                                title="이 PO 로 하이웍스 품의를 올립니다 — 미리보기에서 확인·수정 후 제출"
                                onClick={() => setApprovalIds([po.id])}
                              >
                                품의
                              </button>
                            ) : null}
                            {mayApprovePo && !po.poApproved ? (
                              <button
                                type="button"
                                className={`${ui.btn} ${ui.btnGhost} ${ui.btnSm}`}
                                title="이 PO 를 승인합니다"
                                disabled={poBusy}
                                onClick={() => void runBulk([po], approvalPrompt([po], 1), '승인', poSel.clear, (row) => approvePo.mutateAsync({ id: row.id, input: { approved: true } }))}
                              >
                                승인
                              </button>
                            ) : null}
                            {mayCreatePo ? (
                              <button
                                type="button"
                                className={`${ui.btn} ${ui.btnGhost} ${ui.btnSm}`}
                                title="같은 내용의 PO 를 새 PO 코드로 하나 더 만듭니다 (승인·지급 기록은 복사되지 않습니다)"
                                disabled={poBusy}
                                onClick={() =>
                                  void (async () => {
                                    if (!(await askConfirmText(`PO [${po.poCode}] 를 복사할까요?\n새 PO 코드로 같은 내용의 PO 가 하나 더 생깁니다. 승인·지급 기록은 복사되지 않고, 새 PO 는 미승인으로 시작합니다.`, { title: 'PO 복사', confirmLabel: '복사' }))) return
                                    const made = await createPo.mutateAsync(duplicatePurchaseOrderInput(po))
                                    setNotice(`PO [${po.poCode}] 를 복사했습니다 — 새 PO ${made.poCode}`)
                                  })()
                                }
                              >
                                복사
                              </button>
                            ) : null}
                            {mayUpdatePo ? (
                              <button
                                type="button"
                                className={`${ui.btn} ${ui.btnGhost} ${ui.btnSm}`}
                                onClick={() => {
                                  setPoForJob(null)
                                  setEditingPo(po)
                                }}
                              >
                                수정
                              </button>
                            ) : null}
                            {mayDeletePo ? (
                              <button
                                type="button"
                                className={`${ui.btn} ${ui.btnDanger} ${ui.btnSm}`}
                                onClick={() => void onDeletePo(po)}
                                disabled={deletePo.isPending}
                              >
                                삭제
                              </button>
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>

            <LoadMore
              hasNextPage={!!posQuery.hasNextPage}
              isFetchingNextPage={posQuery.isFetchingNextPage}
              onClick={() => void posQuery.fetchNextPage()}
            />
          </>
        )}
      </div>

      {/* ── 청구 확인·정산 확인 (팀장님 2026-12-07) — 세부 권한 '청구·정산 확인 칸'이 없으면 둘 다 숨김 (db/050, 예전: PM 역할) ── */}
      {mayViewProjectBillingSection(profile) ? (
        <>
          <ProjectBillingRequests
            projectId={project.id}
            billing={billingQuery.data}
            canProcess={mayHandleBillingRequests(profile)}
            canAdd={mayUpdateProject && mayWriteBilling(profile)}
            loading={billingQuery.isLoading}
          />
          <ProjectSettlements projectId={project.id} billing={billingQuery.data} canAdd={mayUpdateProject && mayWriteBilling(profile)} loading={billingQuery.isLoading} />
        </>
      ) : null}

      {requestingBilling ? (
        <BillingRequestModal projectId={project.id} prjCode={project.prjCode} onClose={() => setRequestingBilling(false)} onDone={setNotice} />
      ) : null}
      {registeringBilling ? <BillingLinesModal projectId={project.id} onClose={() => setRegisteringBilling(false)} /> : null}

      {editingProject ? (
        <ProjectFormModal
          project={project}
          onClose={() => setEditingProject(false)}
          onSaved={setNotice}
        />
      ) : null}

      {editingJob !== undefined ? (
        <JobFormModal
          job={editingJob}
          fixedProject={projectOption}
          projectKind={project ? kindOfField(project.prjField, codesAll) : undefined}
          onClose={() => setEditingJob(undefined)}
          onSaved={setNotice}
        />
      ) : null}

      {/* [그룹] 탭의 그룹 수정 — 작업 등록창 모양으로 그룹의 작업 전부 (팀장님 2026-11-30). */}
      {editingGroup ? (
        <JobFormModal
          job={null}
          groupJobs={editingGroup}
          fixedProject={projectOption}
          onClose={() => setEditingGroup(null)}
          onSaved={setNotice}
        />
      ) : null}

      {editingPo !== undefined ? (
        <PurchaseOrderFormModal
          purchaseOrder={editingPo}
          fixedJob={poForJob}
          projectKind={project ? kindOfField(project.prjField, codesAll) : undefined}
          /*
           * 작업이 정해져 있지 않을 때(PO 카드의 'PO 추가')만 뜻이 있다. 수정이거나 `fixedJob`
           * 이 있으면 폼이 작업 선택란 대신 정해진 작업을 글로 보여 주므로 쓰이지 않는다.
           */
          jobScopeProjectId={id}
          draft={poDraft}
          onClose={() => {
            setEditingPo(undefined)
            setPoForJob(null)
            setPoDraft(null)
          }}
          onSaved={setNotice}
        />
      ) : null}

      {bulkPos ? (
        <ImcPoModal
          purchaseOrder={null}
          bulkPos={bulkPos}
          fixedJob={null}
          jobScopeProjectId={id}
          onKindChange={() => undefined}
          onClose={() => {
            setBulkPos(null)
            poSel.clear()
          }}
          onSaved={setNotice}
        />
      ) : null}

      {bulkMicePos ? (
        <MicePoModal
          purchaseOrder={null}
          bulkPos={bulkMicePos}
          fixedJob={null}
          jobScopeProjectId={id}
          onKindChange={() => undefined}
          onClose={() => {
            setBulkMicePos(null)
            poSel.clear()
          }}
          onSaved={setNotice}
        />
      ) : null}

      {printing ? (
        <PoPrintModal
          po={printing.po}
          lang={printing.lang}
          onClose={() => setPrinting(null)}
          onMailSent={setNotice}
          onApprove={
            mayApprovePo && !printing.po.poApproved
              ? () => {
                  const target = printing.po
                  setPrinting(null)
                  void runBulk([target], approvalPrompt([target], 1), '승인', () => undefined, (row) => approvePo.mutateAsync({ id: row.id, input: { approved: true } }))
                }
              : undefined
          }
        />
      ) : null}
      {mailPick ? (
        <PoRequestPickModal
          pos={pos}
          initial={mailPick.initial}
          message={mailPick.message}
          onClose={() => setMailPick(null)}
          onConfirm={(picked) => {
            setMailPick(null)
            setMailPos(picked)
          }}
        />
      ) : null}
      {approvalPick ? (
        <PoApprovalPickModal
          pos={approvalPos}
          initial={approvalPick}
          onClose={() => setApprovalPick(null)}
          onConfirm={(ids) => {
            setApprovalPick(null)
            setApprovalIds(ids)
          }}
        />
      ) : null}
      {approvalIds ? (
        <PoApprovalModal
          poIds={approvalIds}
          onClose={() => setApprovalIds(null)}
          onDone={(message) => {
            setNotice(message)
            // 지출상세내역 품의 진행 칸이 '완료' 로 바뀌었다 — 시트를 다시 읽게.
            void queryClient.invalidateQueries({ queryKey: imcSheetKeys.sheet(project.id) })
            poSel.clear()
          }}
        />
      ) : null}
      {mailPos ? (
        <PoRequestMailModal
          pos={mailPos}
          customerName={project.cusCodeName ?? ''}
          onClose={() => setMailPos(null)}
          onSent={(message) => {
            setNotice(message)
            poSel.clear()
          }}
        />
      ) : null}

      {swapping ? (
        <TranslatorSwapModal
          purchaseOrder={swapping}
          onClose={() => setSwapping(null)}
          onSaved={setNotice}
        />
      ) : null}

      {swappingType ? (
        <JobTypeSwapModal
          job={swappingType}
          onClose={() => setSwappingType(null)}
          onSaved={setNotice}
        />
      ) : null}

      {swappingPm ? (
        <JobPmSwapModal
          job={swappingPm}
          onClose={() => setSwappingPm(null)}
          onSaved={setNotice}
        />
      ) : null}
    </div>
  )
}

/** '금액/전체매출액' — 다 되면 초록, 일부면 주황, 0 이면 원래 글자색 (팀장님 2026-12-04). */
function MoneyOfSales({ value, sales, title }: { value: number; sales: number; title: string }) {
  const f = (n: number) => n.toLocaleString('ko-KR', { maximumFractionDigits: 2 })
  return (
    <span title={title} style={{ color: progressColor(value, sales), fontWeight: value > 0 ? 600 : undefined }}>
      {f(value)}/{f(sales)}
    </span>
  )
}
