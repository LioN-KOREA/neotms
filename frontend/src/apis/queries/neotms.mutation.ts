import {
  useMutation,
  useQueryClient,
  type InfiniteData,
  type QueryClient,
} from '@tanstack/react-query'
import {
  approvePurchaseOrder,
  createCode,
  addCustomerContact,
  createCustomer,
  createInvoice,
  createJob,
  createProject,
  createPurchaseOrder,
  createTranslator,
  deleteCode,
  deleteCustomer,
  deleteInvoice,
  deleteJob,
  deleteProject,
  deletePurchaseOrder,
  deleteTranslator,
  registerSelf,
  sendHandoverMail,
  settlePurchaseOrder,
  updateCode,
  updateCustomer,
  updateInvoice,
  updateJob,
  requestProjectAcceptanceAgain,
  setProjectAcceptance,
  updateProject,
  updatePurchaseOrder,
  createAttachmentUpload,
  createDocumentAttachmentUpload,
  createRole,
  forgetHiworksCredential,
  forgetSearch,
  recordSearch,
  saveHiworksCredential,
  sendPoRequestMail,
  uploadAttachmentBytes,
  updateMailSignatureNameEng,
  deleteRole,
  setRolePermissions,
  setStaffAttributes,
  updateRole,
  updateStaff,
  updateTranslator,
  createWorkspaceColumn,
  deleteWorkspaceColumn,
  renameWorkspaceColumn,
  reorderWorkspaceColumns,
  setWorkspaceLayout,
  setWorkspaceStyles,
  writeWorkspaceCell,
  createTranslatorFileUpload,
  deleteTranslatorFile,
} from '../neotms.api'
import type {
  CodeInput,
  CodeUpdateInput,
  CustomerContact,
  CustomerInput,
  HandoverMailInput,
  InvoiceInput,
  InvoiceUpdate,
  JobInput,
  JobUpdate,
  PoApprovalInput,
  PoSettlementInput,
  ProjectAcceptanceInput,
  ProjectInput,
  PurchaseOrderInput,
  PurchaseOrderUpdate,
  SelfProfileInput,
  AttachmentUploadInput,
  PoRequestMailInput,
  HiworksCredentialSaveInput,
  RecentSearchForgetInput,
  RecentSearchRecordInput,
  RoleCreateInput,
  RolePermissionsInput,
  RoleUpdateInput,
  StaffAttributesInput,
  StaffUpdateInput,
  TranslatorInput,
  WorkspaceColumnRef,
  WorkspaceSheet,
  WorkspaceStyle,
  TranslatorFileUploadInput,
} from '../neotms.types'
import { neotmsKeys } from './neotms.keys'

/**
 * 쓰기 훅.
 *
 * ## 무효화 범위를 넓게 잡는다
 *
 * `CUSTOMER → PROJECT → JOB → PO` 체인의 각 단계가 상위 단계의 이름을 **들고 온다**
 * (`JobRow.prjName`, `PurchaseOrderRow.jobName`, `ProjectRow.cusCodeName`). 서버가 조인해서
 * 내려주는 값이므로, 고객사 이름을 고치면 고객사 목록만이 아니라 프로젝트·작업·발주 목록의
 * 글자도 전부 낡는다.
 *
 * 그래서 영향 범위를 **좁히지 않는다**. 이게 비싸 보이지만 실제로는 그렇지 않다:
 * `invalidateQueries` 는 화면에 **떠 있는** 쿼리만 즉시 다시 읽고, 나머지는 '낡음' 으로
 * 표시만 해 둔다. 떠 있는 목록은 보통 하나이므로 호출 수는 1~2 회 늘어난다. 반대로 범위를
 * 좁히다가 틀리면 "고객사 이름을 바꿨는데 프로젝트 목록에는 옛 이름" 이 되고, 그건 사용자가
 * 버그로 인식하지 않는다 — **저장이 안 된 것으로** 인식해서 한 번 더 저장한다.
 *
 * ## 리포트는 금액이 바뀌는 모든 쓰기에서 무효화한다
 *
 * 작업은 매출, 발주는 원가다. 둘 중 하나라도 손대면 그 기간의 집계가 달라진다. 리포트는
 * staleTime 이 5분이고 `enabled` 로 수동 조회하므로, 무효화하지 않으면 방금 고친 금액이
 * 반영되지 않은 집계를 '조회' 버튼이 캐시에서 그대로 꺼내 준다.
 */

/** 이 쓰기가 영향을 주는 캐시 접두사들을 한 번에 무효화한다. */
function invalidateAll(qc: QueryClient, prefixes: readonly (readonly unknown[])[]): void {
  for (const queryKey of prefixes) void qc.invalidateQueries({ queryKey })
}

/* -------------------------------------------------------------------------- */
/* 회원가입                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * 회원가입 요청. 이 파일에서 **가장 좁은** 무효화다 — 프로필 하나뿐이고, 그게 맞다.
 *
 * 만들어지는 것은 역할이 없는 `staff` 행이므로 이 호출로 달라지는 목록이 하나도 없다. 호출한
 * 사람에게는 아직 어떤 목록도 보이지 않고(권한이 없다), 관리자의 사용자 관리 목록에는 새 요청이
 * 생기지만 그건 **다른 브라우저**의 캐시다. 여기서 `neotmsKeys.staff` 를 무효화해도 그 관리자
 * 화면에는 아무 영향이 없다 — 관리자는 자기 쪽 staleTime(30초)이 지나면 읽는다.
 *
 * 프로필 무효화가 하는 일은 하나이고 그게 전부다: `registration` 을 `'unregistered'` 에서
 * `'pending'` 으로 바꿔서 셸이 폼 대신 대기 안내를 그리게 한다.
 *
 * ## `setQueryData` 로 응답을 직접 심는다
 *
 * 서버가 돌려주는 것이 생성된 행이 아니라 완성된 `ProfileView` 이기 때문이다(neotms.api.ts).
 * 그래서 무효화 후의 재조회가 끝나기를 기다릴 필요가 없다 — 그 사이의 몇백 밀리초 동안
 * `registration` 은 여전히 `'unregistered'` 이고, 화면은 **방금 제출한 폼을 다시** 보여준다.
 * 사용자가 그 순간에 보는 것은 "저장이 안 됐다" 이고, 그러면 한 번 더 제출한다(서버는 409 로
 * 거절한다 — 정상이지만 보여줄 이유가 없는 오류다).
 *
 * 심은 뒤에 무효화도 함께 하는 이유는, 이 응답이 **그 시점의** 진실이기 때문이다. 관리자가
 * 그사이에 역할을 배정했다면 다음 재조회가 `'active'` 를 가져온다. 낙관적 갱신이 아니라
 * 서버가 준 값을 그대로 쓰는 것이므로 되돌릴 일도 없다.
 */
export function useRegisterSelf() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: SelfProfileInput) => registerSelf(input),
    onSuccess: (profile) => {
      qc.setQueryData(neotmsKeys.profile, profile)
      void qc.invalidateQueries({ queryKey: neotmsKeys.profile })
    },
  })
}

/* -------------------------------------------------------------------------- */
/* 코드 (sys_code) — 유지보수                                                  */
/* -------------------------------------------------------------------------- */

/**
 * 코드를 고치면 **모든** 목록이 낡는다.
 *
 * 이 파일에서 가장 넓은 무효화이고, 다른 것들과 달리 "이름을 들고 온다" 가 이유가 아니다. 분야·
 * 작업 종류·단가 단위·언어는 22개 컬럼에 **값으로** 들어 있고, 목록 화면들은 그 값을 그대로
 * 출력한다. 코드명을 고치면 드롭다운만이 아니라 작업 목록의 '작업 종류' 칸 글자도 달라져야 한다.
 *
 * `codes` 접두사 하나로 활성 목록과 유지보수 목록이 함께 무효화된다(neotms.keys.ts).
 */
const CODE_AFFECTS = [
  neotmsKeys.codes,
  neotmsKeys.customers,
  neotmsKeys.translators,
  neotmsKeys.projects,
  neotmsKeys.jobs,
  neotmsKeys.purchaseOrders,
  neotmsKeys.reports,
] as const

export function useCreateCode() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: CodeInput) => createCode(input),
    onSuccess: () => invalidateAll(qc, CODE_AFFECTS),
  })
}

export function useUpdateCode() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: CodeUpdateInput }) => updateCode(id, input),
    onSuccess: () => invalidateAll(qc, CODE_AFFECTS),
  })
}

/**
 * 물리 삭제. 참조가 있으면 서버가 409 로 거절하고, 그 본문이 "비활성화하십시오" 라고 설명한다.
 *
 * 거절이 정상 동작이므로 화면은 이 오류를 **읽을 수 있게** 보여 줘야 한다. `ErrorNotice` 가
 * 서버 본문을 그대로 출력하는 것에 의존한다 — "삭제에 실패했습니다" 로 뭉개면, 담당자는
 * 비활성화라는 대안이 있다는 사실을 알 길이 없다.
 */
export function useDeleteCode() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => deleteCode(id),
    onSuccess: () => invalidateAll(qc, CODE_AFFECTS),
  })
}

/* -------------------------------------------------------------------------- */
/* 직원·역할 — 사용자 관리                                                      */
/* -------------------------------------------------------------------------- */

/**
 * 역할 배정은 이 파일에서 **가장 넓은** 무효화다. 코드 수정보다도 넓다.
 *
 * 이유가 둘인데, 둘 다 "이름이 낡는다" 가 아니다:
 *
 *   1. `profile` — 관리자가 **자기 자신의** 행을 고칠 수 있다(역할 회수와 자기 비활성화만 서버가
 *      막는다). 열람 범위를 바꾸거나 자기 역할을 다른 역할로 바꾸면 사이드바의 메뉴 구성과
 *      `mayDo` 의 답이 그 순간 달라져야 한다. 프로필을 무효화하지 않으면 권한은 이미 바뀌었는데
 *      화면은 옛 메뉴를 그리고, 누르면 서버가 403 을 준다 — 사용자에게는 앱이 고장 난 것으로
 *      보인다.
 *   2. 업무 목록 전부 — `view_scope` 는 목록 쿼리의 **WHERE 절**이다('내 행만' 과 '전부'). 이
 *      값이 바뀌면 같은 조건으로 읽은 목록의 **행 수**가 달라진다. 캐시에 남은 목록은 단순히
 *      낡은 것이 아니라 틀린 범위로 읽힌 것이다.
 *
 * 그래서 담당자 이름이 나타나는 목록들(`projects`·`jobs`)만 고르는 식의 최적화를 하지 않는다.
 */
const STAFF_AFFECTS = [
  neotmsKeys.staff,
  neotmsKeys.profile,
  neotmsKeys.customers,
  neotmsKeys.translators,
  neotmsKeys.projects,
  neotmsKeys.jobs,
  neotmsKeys.purchaseOrders,
  neotmsKeys.reports,
  // 대시보드도 2번 이유 그대로다. `view_scope` 는 대시보드 쿼리의 `scopeClause` 이기도 하므로,
  // 범위가 바뀌면 타일의 **건수 자체**가 달라진다.
  neotmsKeys.dashboards,
] as const

/**
 * 역할·열람 범위·사용 여부를 쓴다.
 *
 * 서버가 409 로 거절하는 두 경우(자기 역할 회수, 자기 비활성화)가 **정상 동작**이므로, 화면은
 * 이 오류를 읽을 수 있게 보여 줘야 한다 — `useDeleteCode` 와 같은 이유다. 서버 본문이 왜 거절했고
 * 무엇을 하면 되는지("다른 관리자에게 요청하십시오")를 설명하고 있다.
 */
export function useUpdateStaff() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: StaffUpdateInput }) => updateStaff(id, input),
    onSuccess: () => invalidateAll(qc, STAFF_AFFECTS),
  })
}

/* -------------------------------------------------------------------------- */
/* PO 의뢰 메일                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * 파일 하나를 등록하고 곧바로 올린다.
 *
 * 두 단계를 한 뮤테이션으로 묶은 이유는 **중간 상태가 쓸모없기 때문**이다. 등록만 되고 업로드가
 * 안 된 토큰은 가리킬 파일이 없는 토큰이고, 화면이 그걸 들고 할 수 있는 일이 없다. 묶어 두면
 * 호출하는 쪽은 "파일을 추가했다" 와 "실패했다" 두 가지만 다루면 된다.
 *
 * 무효화할 것이 없다 — 이 호출은 어떤 목록도 바꾸지 않는다.
 */
export function useUploadAttachment() {
  return useMutation({
    mutationFn: async ({ input, file }: { input: AttachmentUploadInput; file: File }) => {
      const registered = await createAttachmentUpload(input)
      await uploadAttachmentBytes(registered.uploadUrl, file)
      return registered
    },
  })
}

/**
 * 품의 첨부파일 하나를 등록하고 곧바로 올린다 (팀장님 2026-12-16).
 *
 * 위의 의뢰메일용과 두 단계를 묶는 방식은 같고, **등록 주소만 다르다**
 * (`createDocumentAttachmentUpload`). 같은 뮤테이션에 플래그를 하나 받는 대신 함수를 나눈 것은,
 * 부르는 쪽에서 '메일 첨부인지 품의 첨부인지' 를 고르는 일이 없게 하기 위해서다 — 잘못 고르면
 * 화면에서는 아무 일도 안 일어나고 서버에서 403 이나 크기 초과로 떨어진다.
 */
export function useUploadDocumentAttachment() {
  return useMutation({
    mutationFn: async ({ input, file }: { input: AttachmentUploadInput; file: File }) => {
      const registered = await createDocumentAttachmentUpload(input)
      await uploadAttachmentBytes(registered.uploadUrl, file)
      return registered
    },
  })
}

/**
 * 의뢰 메일을 보낸다.
 *
 * 무효화하지 않는다. 메일을 보내도 PO 의 어떤 칸도 바뀌지 않기 때문이다 — 발송 기록을 남기는
 * 칸이 아직 없고, 그건 이 기능의 남은 일이다(보냈는지 확인하려면 Hiworks 의 보낸편지함을 본다).
 */
export function useSendPoRequestMail() {
  return useMutation({
    mutationFn: ({ poId, input }: { poId: string; input: PoRequestMailInput }) =>
      sendPoRequestMail(poId, input),
  })
}

/* -------------------------------------------------------------------------- */
/* 최근 검색어                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * 검색 한 번을 기록한다.
 *
 * **오류를 삼킨다.** 이 파일의 다른 모든 쓰기와 반대이므로 적어 둔다: 이 호출은 사용자가 요청한
 * 검색이 이미 끝난 뒤에 부수적으로 일어난다. 실패를 화면에 띄우면 원하던 일은 다 됐는데 오류가
 * 보이고, 실제로 잃은 것은 제안 목록의 한 줄이다. 서버도 같은 이유로 204 를 준다.
 *
 * 성공하면 검색어 목록만 무효화한다 — 목록 데이터와는 무관하다.
 */
export function useRecordSearch() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: RecentSearchRecordInput) => recordSearch(input),
    onSuccess: () => invalidateAll(qc, [neotmsKeys.recentSearches]),
    // react-query 가 오류를 "처리됐다" 고 보게 해서, 화면에 올라가지 않게 한다.
    onError: (error) => {
      console.warn('최근 검색어를 기록하지 못했습니다. 검색 자체에는 영향이 없습니다.', error)
    },
  })
}

/**
 * 검색어를 지운다. 이쪽은 **오류를 보여 준다** — 사용자가 지우라고 했으므로 "지웠다" 가 참이어야
 * 한다. 조용히 실패하면 지운 제안이 그대로 남고, 사용자는 한 번 더 지운다.
 */
export function useForgetSearch() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: RecentSearchForgetInput) => forgetSearch(input),
    onSuccess: () => invalidateAll(qc, [neotmsKeys.recentSearches]),
  })
}

/* -------------------------------------------------------------------------- */
/* 내 정보 — Hiworks 계정                                                      */
/* -------------------------------------------------------------------------- */

/**
 * Hiworks 계정을 저장하거나 바꾼다.
 *
 * **오류를 숨기지 않는다.** 최근 검색어 기록과 정반대다 — 저장이 실패했는데 성공처럼 보이면,
 * 사용자는 다음부터 계정을 묻지 않을 것이라고 믿고 마감 직전에 그렇지 않다는 것을 알게 된다.
 *
 * 서버가 저장 전에 Hiworks 로그인을 해 보므로 이 호출은 외부 왕복 한 번만큼 느리다. 화면은 그
 * 동안 버튼을 잠근다 — 두 번 누르면 로그인 시도가 두 번 간다.
 *
 * 성공하면 상태를 다시 읽는다. 응답이 이미 새 상태를 담고 있지만, 이 값을 읽는 곳이 세 군데라서
 * (내 정보 화면과 메일 대화상자 둘) 캐시를 무효화하는 쪽이 한 곳만 갱신되는 것보다 안전하다.
 */
export function useSaveHiworksCredential() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: HiworksCredentialSaveInput) => saveHiworksCredential(input),
    onSuccess: () => invalidateAll(qc, [neotmsKeys.hiworksCredential]),
  })
}

/**
 * 저장된 계정을 지운다.
 *
 * 지운 뒤에는 메일 대화상자가 다시 아이디·비밀번호를 묻는 상태로 돌아가야 하므로, 무효화가
 * 선택이 아니다 — 하지 않으면 대화상자는 최대 30초 동안 "저장된 계정으로 보냅니다" 를 계속
 * 보여 주고, 보내기는 400 으로 거절된다.
 */
export function useForgetHiworksCredential() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => forgetHiworksCredential(),
    onSuccess: () => invalidateAll(qc, [neotmsKeys.hiworksCredential]),
  })
}

/* -------------------------------------------------------------------------- */
/* 역할 관리                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * 역할을 고치면 무효화해야 하는 것들. **`profile` 이 여기 있는 것이 핵심이다.**
 *
 * 역할의 권한을 바꾸면 그 역할을 가진 사람의 `/api/v0/me` 응답이 달라진다 — 사이드바 구성과
 * `may()` 의 답이 거기서 나온다. 무효화하지 않으면 자기 역할을 고친 관리자의 화면이 옛 메뉴를
 * 그리고, 누르면 서버가 403 을 준다. 사용자에게는 앱이 고장 난 것으로 보인다.
 *
 * `staff` 도 넣는다. 직원 목록이 역할 이름을 함께 보여 주므로 이름을 고치면 같이 낡는다.
 *
 * **다른 사람의 화면은 여기서 고칠 수 없다.** 다른 관리자의 브라우저 캐시는 이 무효화가 닿지
 * 않는 곳이고, 서버의 `callerCache`(60초)도 따로 돈다 — 즉 권한 변경이 모두에게 보이기까지는
 * 최대 1분 정도 걸린다. 그건 캐시 설계의 결과이고, 역할 관리 화면이 그렇게 적어 둔다.
 */
const ROLE_AFFECTS = [neotmsKeys.roles, neotmsKeys.profile, neotmsKeys.staff] as const

export function useCreateRole() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: RoleCreateInput) => createRole(input),
    onSuccess: () => invalidateAll(qc, ROLE_AFFECTS),
  })
}

export function useUpdateRole() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: RoleUpdateInput }) => updateRole(id, input),
    onSuccess: () => invalidateAll(qc, ROLE_AFFECTS),
  })
}

/**
 * 역할을 삭제한다.
 *
 * 서버가 409 로 거절하는 경우가 **정상 동작**이다(보유자가 있는 역할, 부트스트랩 역할). 그래서
 * 화면은 이 오류 본문을 읽을 수 있게 보여 줘야 한다 — `useDeleteCode` 와 같은 이유로, 본문에
 * 몇 명이 들고 있고 대신 무엇을 하면 되는지가 적혀 있다.
 */
export function useDeleteRole() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => deleteRole(id),
    onSuccess: () => invalidateAll(qc, ROLE_AFFECTS),
  })
}

/**
 * 역할의 권한 전체를 바꾼다. **이 앱에서 가장 넓은 범위의 쓰기다.**
 *
 * 한 사람이 아니라 그 역할을 가진 **모든 사람**의 권한이 이 한 번의 저장으로 바뀌고, 그들에게는
 * 아무 알림도 가지 않는다. 그래서 무효화 목록이 `ROLE_AFFECTS` 로 넓고, 화면은 저장 전에 몇 명이
 * 영향을 받는지 보여 준다.
 *
 * 서버는 마지막 `STAFF_UPDATE` 를 거두는 저장을 409 로 거절한다.
 */
export function useSetRolePermissions() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: RolePermissionsInput }) =>
      setRolePermissions(id, input),
    onSuccess: () => invalidateAll(qc, ROLE_AFFECTS),
  })
}

/**
 * 한 사람의 속성 전체를 바꾼다.
 *
 * 역할과 달리 이 사람 한 명에게만 영향이 있다. 다만 담당영업·담당PM 속성은 프로젝트 폼의
 * 담당자 피커가 읽는 값이므로, 속성을 떼면 그 사람이 피커에서 사라진다 — 이미 그 사람이 적혀
 * 있는 프로젝트는 그대로지만, 다음 수정에서 서버가 거절할 수 있다. 그래서 `projects` 와 `jobs`
 * 까지 무효화한다.
 */
export function useSetStaffAttributes() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: StaffAttributesInput }) =>
      setStaffAttributes(id, input),
    onSuccess: () =>
      invalidateAll(qc, [
        neotmsKeys.staff,
        neotmsKeys.profile,
        neotmsKeys.roles,
        neotmsKeys.projects,
        neotmsKeys.jobs,
      ]),
  })
}

/* -------------------------------------------------------------------------- */
/* 고객사                                                                      */
/* -------------------------------------------------------------------------- */

/** 고객사는 프로젝트·작업·발주 목록에 이름으로 나타난다. 리포트도 고객사별 집계를 한다. */
const CUSTOMER_AFFECTS = [
  neotmsKeys.customers,
  neotmsKeys.projects,
  neotmsKeys.jobs,
  neotmsKeys.purchaseOrders,
  neotmsKeys.reports,
] as const

export function useCreateCustomer() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: CustomerInput) => createCustomer(input),
    onSuccess: () => invalidateAll(qc, CUSTOMER_AFFECTS),
  })
}

export function useUpdateCustomer() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: Partial<CustomerInput> }) =>
      updateCustomer(id, input),
    onSuccess: () => invalidateAll(qc, CUSTOMER_AFFECTS),
  })
}

export function useAddCustomerContact() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ customerId, input }: { customerId: string; input: Omit<CustomerContact, 'id'> }) =>
      addCustomerContact(customerId, input),
    onSuccess: () => invalidateAll(qc, CUSTOMER_AFFECTS),
  })
}

export function useDeleteCustomer() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => deleteCustomer(id),
    onSuccess: () => invalidateAll(qc, CUSTOMER_AFFECTS),
  })
}

/* -------------------------------------------------------------------------- */
/* 번역가                                                                      */
/* -------------------------------------------------------------------------- */

/** 번역가 이름은 발주 목록에 나타난다(`poTranName`). */
const TRANSLATOR_AFFECTS = [neotmsKeys.translators, neotmsKeys.purchaseOrders] as const

/**
 * 번역가 파일 한 개 올리기. 등록 + S3 PUT 을 한 번에 한다.
 *
 * `useUploadDocumentAttachment` 와 같은 모양이고, 다른 것은 보내는 주소와 `translatorId` 가
 * 없어도 된다는 점뿐이다 — 신규 등록 창에서는 번역가가 아직 없다.
 */
export function useUploadTranslatorFile() {
  return useMutation({
    mutationFn: async ({ input, file }: { input: TranslatorFileUploadInput; file: File }) => {
      const registered = await createTranslatorFileUpload(input)
      await uploadAttachmentBytes(registered.uploadUrl, file)
      return registered
    },
  })
}

export function useDeleteTranslatorFile() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ translatorId, fileId }: { translatorId: string; fileId: string }) =>
      deleteTranslatorFile(translatorId, fileId),
    onSuccess: () => invalidateAll(qc, TRANSLATOR_AFFECTS),
  })
}

export function useCreateTranslator() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: TranslatorInput) => createTranslator(input),
    onSuccess: () => invalidateAll(qc, TRANSLATOR_AFFECTS),
  })
}

export function useUpdateTranslator() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: Partial<TranslatorInput> }) =>
      updateTranslator(id, input),
    onSuccess: () => invalidateAll(qc, TRANSLATOR_AFFECTS),
  })
}

export function useDeleteTranslator() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => deleteTranslator(id),
    onSuccess: () => invalidateAll(qc, TRANSLATOR_AFFECTS),
  })
}

/* -------------------------------------------------------------------------- */
/* 프로젝트                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * `dashboards` 가 `reports` 와 **따로** 적혀 있는 것에 주의한다.
 *
 * 두 키는 접두사를 공유하지 않으므로(neotms.keys.ts 의 이유) `reports` 를 무효화해도 대시보드는
 * 낡은 채로 남는다. 그리고 프로젝트 수정은 대시보드의 **모든** 숫자를 움직인다 — 진행 상태를
 * 바꾸면 타일이, 납기일을 바꾸면 지연 타일이, 영업담당이나 PM 을 바꾸면 그 프로젝트가 누구의
 * 대시보드에 속하는지가 달라진다. 마지막 경우는 **두 사람의** 대시보드가 동시에 낡는 것인데,
 * 역할이 키에 들어 있으므로 `dashboards` 접두사 하나가 내 쪽 두 역할을 함께 처리한다(남의
 * 브라우저 캐시는 어차피 여기서 손댈 수 없고, 5분 뒤 자동으로 다시 읽힌다).
 */
const PROJECT_AFFECTS = [
  neotmsKeys.projects,
  neotmsKeys.jobs,
  neotmsKeys.purchaseOrders,
  neotmsKeys.reports,
  neotmsKeys.dashboards,
] as const

export function useCreateProject() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: ProjectInput) => createProject(input),
    onSuccess: () => invalidateAll(qc, PROJECT_AFFECTS),
  })
}

export function useUpdateProject() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: Partial<ProjectInput> }) =>
      updateProject(id, input),
    onSuccess: () => invalidateAll(qc, PROJECT_AFFECTS),
  })
}

/**
 * Accept or reject. One of the NARROWEST write invalidations in this file - a single key.
 *
 * Not `PROJECT_AFFECTS`, because this call moves no money. The jobs and the purchase orders are
 * untouched, and no figure on any report or dashboard reads whether a PM accepted. Invalidating all
 * five out of habit would re-read the list, the jobs, the POs, the reports and both dashboards on
 * every button press, and this system's cost is essentially its call count.
 *
 * `neotmsKeys.projects` covers the list AND the detail, because those two keys share that prefix
 * (neotms.keys.ts). The detail must be included: it carries the history this call appends to.
 */
export function useSetProjectAcceptance() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: ProjectAcceptanceInput }) =>
      setProjectAcceptance(id, input),
    onSuccess: () => invalidateAll(qc, [neotmsKeys.projects, neotmsKeys.dashboards]),
  })
}

/**
 * Ask a rejected project's PM again. Invalidates the same single key as the answer itself.
 *
 * `neotmsKeys.projects` covers the list and the detail; `neotmsKeys.dashboards` is ALSO needed here
 * and is the reason this is not identical to `useSetProjectAcceptance` - this call is made FROM the
 * dashboard, whose panel is what has to change when it succeeds. (The answer hook gets away without
 * it only because the dashboard's own panel re-reads on the same invalidation of its own key; both
 * now name it, so neither depends on the other's net.)
 */
export function useRequestAcceptanceAgain() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => requestProjectAcceptanceAgain(id),
    onSuccess: () => invalidateAll(qc, [neotmsKeys.projects, neotmsKeys.dashboards]),
  })
}

export function useDeleteProject() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => deleteProject(id),
    onSuccess: () => invalidateAll(qc, PROJECT_AFFECTS),
  })
}

/**
 * Sends the handover mail. THE ONE WRITE HOOK HERE THAT INVALIDATES NOTHING.
 *
 * It is the exception to this file's header rule of casting the invalidation net wide, and the
 * reason is simple: this call changes no row in the database. What changes is the operating PM's
 * inbox, which is not a value this cache holds. Attaching `PROJECT_AFFECTS` out of habit would
 * re-read the project list, the jobs, the purchase orders, the reports and the dashboards on every
 * mail sent - and this system's cost is essentially its call count.
 *
 * It is still a `useMutation`, because it is not a query: it happens only when a button is pressed,
 * it happens twice if pressed twice, and its result is not something to cache and reuse.
 */
export function useSendHandoverMail() {
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: HandoverMailInput }) =>
      sendHandoverMail(id, input),
  })
}

/* -------------------------------------------------------------------------- */
/* 작업(JOB) — 매출                                                            */
/* -------------------------------------------------------------------------- */

/**
 * 작업을 고치면 프로젝트 목록도 낡는다 — 프로젝트 화면이 소속 작업의 합계를 보여 주기 때문이다.
 * 발주 목록도 작업명을 들고 있다.
 *
 * 대시보드는 금액 때문에 들어간다: 작업은 매출이고, 대시보드의 '수익' 은 매출에서 원가를 뺀
 * 값이므로 작업 하나의 금액이 세 숫자를 모두 움직인다. 타일(건수)은 작업과 무관하다.
 */
const JOB_AFFECTS = [
  neotmsKeys.jobs,
  neotmsKeys.projects,
  neotmsKeys.purchaseOrders,
  neotmsKeys.reports,
  neotmsKeys.dashboards,
  // 나의 업무 시트가 작업의 출발어·도착어를 그린다. 그 시트에서 고친 경우에도 필요하다 —
  // 시트는 서버가 돌려준 행을 그리므로, 무효화하지 않으면 저장된 값과 보이는 값이 갈린다.
  neotmsKeys.workspace,
  // 선결제 소진액·장부는 작업 금액으로 그때그때 계산된다 (db/018).
  neotmsKeys.prepayments,
] as const

export function useCreateJob() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: JobInput) => createJob(input),
    onSuccess: () => invalidateAll(qc, JOB_AFFECTS),
  })
}

export function useUpdateJob() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: Partial<JobUpdate> }) => updateJob(id, input),
    onSuccess: () => invalidateAll(qc, JOB_AFFECTS),
  })
}

export function useDeleteJob() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => deleteJob(id),
    onSuccess: () => invalidateAll(qc, JOB_AFFECTS),
  })
}

/* -------------------------------------------------------------------------- */
/* 나의 업무                                                                    */
/* -------------------------------------------------------------------------- */

/*
 * 추가 열과 그 값. **작업·PO 를 건드리지 않으므로 `workspace` 하나만 무효화한다.**
 *
 * 시트의 기본 열을 고치는 것은 이 묶음이 아니다 — 그쪽은 `useUpdateJob`·
 * `useUpdatePurchaseOrder` 를 그대로 쓰고, 그 두 훅의 무효화 목록에 `workspace` 가 들어 있다.
 * 같은 화면에서 일어나는 두 종류의 쓰기가 서로 다른 엔드포인트로 가는 것이 이 기능의 설계이고,
 * 그 이유는 서버의 `NeotmsWorkspaceManager` 머리말에 있다.
 */
const WORKSPACE_AFFECTS = [neotmsKeys.workspace] as const

export function useCreateWorkspaceColumn() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (label: string) => createWorkspaceColumn({ label }),
    onSuccess: () => invalidateAll(qc, WORKSPACE_AFFECTS),
  })
}

export function useRenameWorkspaceColumn() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, label }: { id: string; label: string }) =>
      renameWorkspaceColumn(id, { label }),
    onSuccess: () => invalidateAll(qc, WORKSPACE_AFFECTS),
  })
}

export function useDeleteWorkspaceColumn() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => deleteWorkspaceColumn(id),
    onSuccess: () => invalidateAll(qc, WORKSPACE_AFFECTS),
  })
}

export function useReorderWorkspaceColumns() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (columnIds: string[]) => reorderWorkspaceColumns(columnIds),
    onSuccess: () => invalidateAll(qc, WORKSPACE_AFFECTS),
  })
}

/**
 * 칸 하나를 저장한다.
 *
 * 성공했을 때 **무효화하지 않는다.** 시트는 한 칸을 고치면 바로 다음 칸으로 넘어가는 화면이고,
 * 매 칸마다 200 건을 다시 읽으면 입력 중에 표가 갈아끼워진다 — 커서가 튀고, 아직 보내지 않은
 * 편집이 있으면 그 칸이 옛 값으로 되돌아간다. 화면이 보낸 값을 그대로 들고 있으므로(낙관적
 * 반영) 다시 읽을 것이 없다.
 *
 * **실패했을 때는** 화면이 그 칸을 서버 값으로 되돌린다(`PmSheet`). 저장되지 않은 값이
 * 저장된 것처럼 남아 있는 것이 이 화면에서 가장 비싼 거짓말이다.
 */
/**
 * 배치와 꾸밈. 성공해도 **다시 읽지 않는다.**
 *
 * 둘 다 사용자가 방금 화면에서 한 일이고 화면은 그 결과를 이미 그리고 있다 — 열을 끌어 놓은
 * 직후에 시트를 다시 읽으면 200건이 갈아끼워지면서 방금 잡은 스크롤 위치와 선택이 사라진다.
 * 서버가 거절하면 그때 화면이 되돌린다(`PmSheet`).
 */
export function useSetWorkspaceLayout() {
  return useMutation({
    mutationFn: (columns: { key?: string; id?: string; ordNo: number; width: number }[]) =>
      setWorkspaceLayout(columns),
  })
}

/**
 * 꾸밈을 칠한 **즉시** 화면에 반영한다.
 *
 * ## 왜 무효화가 아닌가
 *
 * 처음에는 아무것도 하지 않았고, 그래서 칠한 색이 F5 를 누르거나 메뉴를 다시 들어와야 보였다 —
 * 시트는 서버가 준 `cellStyles`·`rowStyle`·`columns` 를 그리는데 그 데이터를 다시 읽지 않았기
 * 때문이다.
 *
 * 고치는 방법이 둘인데 무효화는 나쁜 쪽이다. `useInfiniteQuery` 를 무효화하면 **이미 읽은
 * 모든 페이지를 다시 읽는다** — 200건씩 세 페이지를 열어 둔 사람이 색 한 번 칠할 때마다 600건을
 * 다시 받는다. 그래서 캐시를 **그 자리에서 고친다.** 요청이 성공했으므로 서버 상태는 이미 알고
 * 있고, 다시 물어볼 것이 없다.
 *
 * ## 서버가 열 목록을 돌려주는 이유가 여기 있다
 *
 * 고정 열의 칸을 칠하면 그 열의 행이 **이 요청에서 처음 만들어질 수 있다.** 칸 꾸밈은 열 행의
 * id 로 묶이므로, 브라우저는 그 id 를 알 방법이 없다 — 응답이 열 목록을 싣고 오지 않으면 결국
 * 전체를 다시 읽어야 한다.
 */
export function useSetWorkspaceStyles() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: {
      style: Partial<WorkspaceStyle>
      cells?: { key?: string; id?: string; poId: string }[]
      columns?: WorkspaceColumnRef[]
      rows?: string[]
    }) => setWorkspaceStyles(input),
    onSuccess: (result, input) => {
      /** 열 참조(고정 키 또는 추가 열 id)를 **열 행 id** 로. 서버가 방금 준 목록으로 푼다. */
      const idOf = (ref: { key?: string; id?: string }): string | null => {
        if (ref.id) return ref.id
        const row = result.columns.find((column) => column.key === ref.key)
        return row?.id ?? null
      }
      const cellTargets = new Map<string, Set<string>>()
      for (const ref of input.cells ?? []) {
        const id = idOf(ref)
        if (!id) continue
        const set = cellTargets.get(ref.poId) ?? new Set<string>()
        set.add(id)
        cellTargets.set(ref.poId, set)
      }
      const rowTargets = new Set(input.rows ?? [])

      qc.setQueriesData<InfiniteData<WorkspaceSheet>>(
        { queryKey: neotmsKeys.workspace },
        (data) => {
          if (!data) return data
          return {
            ...data,
            pages: data.pages.map((page) => ({
              ...page,
              // 열 목록은 서버가 준 것으로 통째로 갈아끼운다 — 꾸밈과 새 행 id 가 함께 온다.
              columns: result.columns,
              items: page.items.map((row) => {
                const columnIds = cellTargets.get(row.poId)
                const touchesRow = rowTargets.has(row.poId)
                if (!columnIds && !touchesRow) return row
                const cellStyles = { ...row.cellStyles }
                for (const columnId of columnIds ?? []) {
                  cellStyles[columnId] = mergeStyle(cellStyles[columnId], input.style)
                }
                return {
                  ...row,
                  cellStyles,
                  rowStyle: touchesRow ? mergeStyle(row.rowStyle, input.style) : row.rowStyle,
                }
              }),
            })),
          }
        },
      )
    },
  })
}

/**
 * 보낸 속성만 덮어쓴 꾸밈. **서버의 규칙과 같아야 한다.**
 *
 * 보내지 않은 속성은 그대로, `null` 로 보낸 속성은 지움 — 서버의 `provided` 의미 그대로다. 두
 * 쪽이 어긋나면 화면과 저장된 값이 달라지고, 그 차이는 새로 고치기 전까지 보이지 않는다.
 */
function mergeStyle(
  current: WorkspaceStyle | null | undefined,
  patch: Partial<WorkspaceStyle>,
): WorkspaceStyle {
  const base: WorkspaceStyle = current ?? {
    bgColor: null,
    textColor: null,
    textSize: null,
    bold: null,
    italic: null,
    underline: null,
    strike: null,
    textAlign: null,
  }
  return { ...base, ...patch }
}

export function useWriteWorkspaceCell() {
  return useMutation({
    mutationFn: (input: { columnId: string; poId: string; value: string }) =>
      writeWorkspaceCell(input),
  })
}

/* -------------------------------------------------------------------------- */
/* 발주(PO) — 원가                                                             */
/* -------------------------------------------------------------------------- */

/**
 * 발주를 만들면 그 작업의 '발주 없음' 상태가 사라진다(`WorkloadCounts.jobsWithoutPo`). 그 숫자는
 * 리포트 키 아래에 있으므로 `reports` 무효화가 같이 처리한다.
 */
const PO_AFFECTS = [
  neotmsKeys.purchaseOrders,
  neotmsKeys.jobs,
  neotmsKeys.projects,
  neotmsKeys.reports,
  // 발주는 원가다. 대시보드의 원가와 수익이 함께 달라진다 — JOB_AFFECTS 와 같은 이유.
  neotmsKeys.dashboards,
  /*
   * 인보이스 목록은 발주의 합계를 들고 있다(`InvoiceRow.poSum`·`poKsum`·`poCount`). 발주 금액을
   * 고치면 그 발주가 올라간 인보이스 행의 "발주들이 말하는 금액" 이 달라지고, 그 숫자는 번역가가
   * 청구한 금액과 **맞춰 보기 위해** 있는 값이다. 낡은 사본을 비교하면 비교의 뜻이 없어진다.
   *
   * 발주 삭제도 같은 이유로 여기 걸린다 — 삭제된 발주는 `poCount` 에서 빠진다.
   */
  neotmsKeys.invoices,
  // 나의 업무 시트는 PO 한 건이 한 행이다. 번역가·분량·납품일·진행상태를 고치면 그 행이 바뀐다.
  neotmsKeys.workspace,
] as const

export function useCreatePurchaseOrder() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: PurchaseOrderInput) => createPurchaseOrder(input),
    onSuccess: () => invalidateAll(qc, PO_AFFECTS),
  })
}

export function useUpdatePurchaseOrder() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: Partial<PurchaseOrderUpdate> }) =>
      updatePurchaseOrder(id, input),
    onSuccess: () => invalidateAll(qc, PO_AFFECTS),
  })
}

export function useDeletePurchaseOrder() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => deletePurchaseOrder(id),
    onSuccess: () => invalidateAll(qc, PO_AFFECTS),
  })
}

/* -------------------------------------------------------------------------- */
/* 결제 — 승인·정산·인보이스                                                    */
/* -------------------------------------------------------------------------- */

/**
 * 결제 쪽 쓰기의 영향 범위. `PO_AFFECTS` 와 **같다**.
 *
 * 따로 이름을 둔 이유는 범위가 다르기 때문이 아니라 **이유가 다르기** 때문이다. 발주 수정이
 * 리포트를 무효화하는 것은 금액이 바뀌기 때문이고, 승인·정산·인보이스가 무효화하는 것은
 * 그 세 가지가 전부 발주 행을 고치기 때문이다(`po_approved`, `po_money_state`,
 * `invoice_translator_id`). 범위가 같으니 `PO_AFFECTS` 를 그대로 가리키고, 한쪽의 이유가 달라져
 * 범위가 갈라지는 날 여기서 갈라지면 된다.
 *
 * 승인과 정산은 금액을 바꾸지 않으므로 리포트의 숫자는 그대로다. 그래도 범위를 좁히지 않는 것이
 * 이 파일의 방침이다 — 좁히다 틀리면 증상이 "저장이 안 됐다" 로 나타난다(파일 머리 주석).
 */
const PAYMENT_AFFECTS = PO_AFFECTS

export function useApprovePurchaseOrder() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: PoApprovalInput }) =>
      approvePurchaseOrder(id, input),
    onSuccess: () => invalidateAll(qc, PAYMENT_AFFECTS),
  })
}

export function useSettlePurchaseOrder() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: PoSettlementInput }) =>
      settlePurchaseOrder(id, input),
    onSuccess: () => invalidateAll(qc, PAYMENT_AFFECTS),
  })
}

export function useCreateInvoice() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: InvoiceInput) => createInvoice(input),
    onSuccess: () => invalidateAll(qc, PAYMENT_AFFECTS),
  })
}

export function useUpdateInvoice() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: InvoiceUpdate }) => updateInvoice(id, input),
    onSuccess: () => invalidateAll(qc, PAYMENT_AFFECTS),
  })
}

export function useDeleteInvoice() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => deleteInvoice(id),
    onSuccess: () => invalidateAll(qc, PAYMENT_AFFECTS),
  })
}

/** 내 영문 이름 저장 (영문 메일 서명, 2026-12-01). */
export function useSaveMailNameEng() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (nameEng: string | null) => updateMailSignatureNameEng(nameEng),
    onSuccess: () => invalidateAll(qc, [neotmsKeys.mailSignature]),
  })
}
