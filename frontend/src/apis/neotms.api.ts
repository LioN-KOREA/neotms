import { neotmsApi } from './neotms.client'
import type {
  AssignableAttribute,
  AssignableStaffView,
  AttachmentUpload,
  AttachmentUploadInput,
  CodeInput,
  CodeListView,
  CodeRow,
  CodeUpdateInput,
  CustomerContact,
  CustomerInput,
  CustomerRow,
  DashboardRole,
  DashboardSummary,
  FxRateListView,
  HandoverMailInput,
  HandoverMailSent,
  HiworksCredentialSaveInput,
  HiworksCredentialView,
  DocumentApprover,
  ExpenseDocumentInput,
  ExpenseDocumentPosted,
  HiworksMailListView,
  HiworksMailReplyView,
  InvoiceInput,
  InvoiceRow,
  InvoiceUpdate,
  JobInput,
  JobRow,
  JobUpdate,
  ListPage,
  ListQuery,
  PoApprovalInput,
  PoRequestMailInput,
  PoRequestMailSent,
  MailSignatureView,
  PoSettlementInput,
  ProfileView,
  ProjectAcceptanceInput,
  ProjectDetail,
  ProjectInput,
  ProjectRow,
  PurchaseOrderInput,
  PurchaseOrderRow,
  PurchaseOrderUpdate,
  RecentSearchForgetInput,
  RecentSearchRecordInput,
  RecentSearchView,
  ReportQuery,
  ReportResult,
  RoleAdminListView,
  RoleAdminRow,
  RoleCreateInput,
  RoleListView,
  RolePermissionsInput,
  RoleUpdateInput,
  SelfProfileInput,
  StaffAttributesInput,
  StaffListView,
  StaffRow,
  StaffUpdateInput,
  TranslatorInput,
  TranslatorFileRow,
  TranslatorRateRow,
  TranslatorFileUploadInput,
  TranslatorRow,
  WorkloadCounts,
  WorkspaceColumnDef,
  WorkspaceColumnRef,
  WorkspaceSheet,
  WorkspaceStyle,
} from './neotms.types'

/**
 * `/api/v0/*` 엔드포인트.
 *
 * 전부 얇은 래퍼다 — 재시도·토큰·오류 변환은 neotms.client.ts 가 하고, 캐시와 무효화는
 * queries/ 가 한다. 이 파일에 로직이 생기면 그건 세 레이어 중 하나에 있어야 할 것이 잘못
 * 들어온 것이다.
 *
 * 다섯 엔티티가 완전히 같은 모양(목록·생성·조회·수정·삭제)이라 함수가 반복적으로 보이지만
 * 제네릭으로 묶지 않았다. 묶으면 `resource('customers')` 같은 호출이 되는데, 그러면 경로가
 * 문자열 변수가 되어 "이 화면이 어떤 엔드포인트를 부르는가"를 grep 으로 찾을 수 없다. 두 명이
 * 유지보수하는 시스템에서는 그 검색 가능성이 중복 제거보다 가치 있다.
 */

/* -------------------------------------------------------------------------- */
/* 내 정보                                                                     */
/* -------------------------------------------------------------------------- */

export const fetchProfile = (signal?: AbortSignal) =>
  neotmsApi<ProfileView>('/api/v0/me', { signal })

/**
 * 회원가입 요청. `staff` 행을 만들지만 **역할은 비워 둔 채로** 만든다.
 *
 * 응답은 생성된 행이 아니라 `ProfileView` 다 — `/api/v0/me` 가 잠시 뒤에 줄 것과 같은 값이고,
 * 서버에서 같은 코드가 만든다. 그래서 성공 직후 `registration: 'pending'` 을 이 응답에서 바로
 * 읽을 수 있고, 대기 화면을 그리기 위해 한 번 더 왕복하지 않는다.
 *
 * 이것이 `staff` 행이 없어도 호출할 수 있는 두 엔드포인트 중 하나다(다른 하나는
 * `/api/v0/me`). 나머지 전부는 쓸 수 있는 `staff` 행을 요구하므로, 그 행을 만드는 이 호출이
 * 같은 요구를 하면 아무도 등록할 수 없다.
 */
export const registerSelf = (input: SelfProfileInput) =>
  neotmsApi<ProfileView>('/api/v0/registration', { method: 'POST', body: input })

/* -------------------------------------------------------------------------- */
/* 코드 (sys_code)                                                             */
/* -------------------------------------------------------------------------- */

/**
 * 드롭다운용 코드 목록. 활성 코드 전부를 **한 번에** 받는다.
 *
 * 도메인별로 나누어 받지 않는 이유는 수요의 모양이다 — 작업 등록 모달 하나가 작업 종류와 단가
 * 단위와 출발어와 도착어를 동시에 필요로 하므로, 도메인별 호출은 모달 하나를 그리는 데 네 번의
 * 왕복이 되고 그 네 번이 각각 Supavisor 커넥션을 하나씩 가져간다(총 한도 40). 전체가 60행
 * 남짓의 짧은 문자열이라 나눠서 얻을 것이 없다.
 *
 * 메뉴 권한을 보지 않는 `anyStaff` 엔드포인트다. 분야·작업 종류 없이는 어떤 폼도 그려지지
 * 않으므로, 유지보수 권한이 없는 PM 에게 이것을 거절하면 빈 드롭다운을 주는 것이 된다.
 */
export const fetchCodes = (signal?: AbortSignal) =>
  neotmsApi<CodeListView>('/api/v0/codes', { signal })

/**
 * 유지보수 화면용 목록. 비활성 코드까지 포함한다.
 *
 * 위 `fetchCodes` 에 `?includeInactive=true` 를 붙이는 대신 경로를 나눈 것은, "폐기된 코드를
 * 볼 수 있는가" 를 호출자가 넘기는 질의 문자열이 아니라 **도달한 경로**가 결정하게 하기
 * 위해서다. 그러면 그 판단이 `sys_role_auth` 의 유지보수 권한으로 환원된다.
 */
export const fetchAdminCodes = (signal?: AbortSignal) =>
  neotmsApi<CodeListView>('/api/v0/admin/codes', { signal })

export const createCode = (input: CodeInput) =>
  neotmsApi<CodeRow>('/api/v0/admin/codes', { method: 'POST', body: input })

export const updateCode = (id: string, input: CodeUpdateInput) =>
  neotmsApi<CodeRow>(`/api/v0/admin/codes/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: input,
  })

/**
 * 물리 삭제. 이 API 에서 유일하게 행을 실제로 지우는 삭제다.
 *
 * `sys_code` 에는 `deleted` 컬럼이 없고, 폐기는 `active = false` 로 한다. 참조가 하나라도
 * 있으면 22개 제약 중 하나가 거절하므로 대개 실패하고, 서버가 그 거절을 "비활성화하십시오" 라는
 * 문장으로 바꿔서 돌려준다(NeotmsCodeManager.ts).
 */
export const deleteCode = (id: string) =>
  neotmsApi<{ id: string }>(`/api/v0/admin/codes/${encodeURIComponent(id)}`, { method: 'DELETE' })

/* -------------------------------------------------------------------------- */
/* 환율                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 통화별 최신 고시 환율. 코드 목록과 함께 `anyStaff` 로 열려 있는 둘뿐인 읽기다.
 *
 * `fetchCodes` 와 합치지 않았다. 읽는 쪽이 같고(작업·발주 폼이 둘 다 필요로 한다) 권한도 같아서
 * 합치고 싶어지지만, **캐시 수명이 다르다** — 코드는 1년에 두 번 바뀌고 환율은 영업일마다
 * 바뀐다. 합치면 30분 캐시인 코드 목록이 환율의 주기로 다시 읽히거나, 환율이 코드의 주기로
 * 낡는다. 서버 쪽 판단도 같다(NeotmsFxRateManager.ts).
 *
 * **빈 목록은 오류가 아니다.** 수집기가 아직 한 번도 성공하지 못한 상태가 정상적인 초기 상태이고,
 * 그때 화면이 할 일은 에러를 띄우는 것이 아니라 환산 버튼을 비활성화하는 것이다.
 */
export const fetchFxRates = (signal?: AbortSignal) =>
  neotmsApi<FxRateListView>('/api/v0/fx-rates', { signal })

/* -------------------------------------------------------------------------- */
/* 직원·역할 — 사용자 관리                                                      */
/* -------------------------------------------------------------------------- */

/**
 * 직원 전체. 역할 미배정(가입 요청) 행이 맨 위로 온다.
 *
 * 커서가 없다. `staff` 는 회사 직원이라 수십 행이고, 한 화면에 들어가는 목록에 페이지 처리를
 * 붙이면 클라이언트가 다뤄야 할 상태만 늘어난다.
 *
 * 정렬이 기능이다 — 가입 요청을 알려 주는 알림 경로가 이 시스템에 없으므로(메일을 보내지
 * 않는다), 새 동료가 무한정 기다리지 않게 하는 유일한 장치는 그 행이 이 목록의 첫 줄이라는
 * 사실이다. 그래서 정렬은 서버가 하고 화면은 다시 정렬하지 않는다.
 */
export const fetchStaff = (signal?: AbortSignal) =>
  neotmsApi<StaffListView>('/api/v0/admin/staff', { signal })

/** 배정 가능한 역할. 드롭다운 하나를 채우는 용도다. */
export const fetchRoles = (signal?: AbortSignal) =>
  neotmsApi<RoleListView>('/api/v0/admin/roles', { signal })

/**
 * 역할·열람 범위·사용 여부를 쓴다. **이 앱에서 가장 위험한 호출이다.**
 *
 * `staff.role_id` 가 모든 권한의 출처이므로, 이 PATCH 에 도달할 수 있는 계정은 누구에게든
 * 무엇이든 부여할 수 있다. 그래서 짝이 되는 POST 도 DELETE 도 없다 — 직원 행은 ETL 과 본인
 * 가입으로만 생기고, 접근을 끝내는 방법은 삭제가 아니라 `active: false` 다.
 *
 * 서버는 호출자가 **자기 자신의** 역할을 회수하거나 자기를 비활성화하는 것을 409 로 거절한다.
 * 그 거절을 되돌릴 화면에 스스로 접근할 수 없게 되기 때문이다.
 */
export const updateStaff = (id: string, input: StaffUpdateInput) =>
  neotmsApi<StaffRow>(`/api/v0/admin/staff/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: input,
  })

/* -------------------------------------------------------------------------- */
/* PO 의뢰 메일과 첨부파일                                                      */
/* -------------------------------------------------------------------------- */

/**
 * 파일 하나를 등록하고 presigned PUT 주소를 받는다.
 *
 * 바이트는 **이 서버를 거치지 않는다** — 브라우저가 S3 로 바로 PUT 한다. 100MB 파일을 Lambda 로
 * 흘리면 6MB 응답 한도에 걸리고 전송 요금도 양쪽으로 붙는다. 첨부 버킷의 CORS 규칙이 그
 * 브라우저 PUT 을 위해 존재한다.
 */
export const createAttachmentUpload = (input: AttachmentUploadInput) =>
  neotmsApi<AttachmentUpload>('/api/v0/attachments/uploads', { method: 'POST', body: input })

/**
 * 품의 첨부파일을 등록한다 (팀장님 2026-12-16). 몸통은 위와 같고 **주소가 다르다**.
 *
 * 주소를 나눈 이유는 권한과 상한이 다르기 때문이다. 의뢰메일 첨부는 PO_EMAIL 권한에 1.5GB 까지,
 * 품의 첨부는 품의를 올릴 수 있는 권한에 한 개당 10MB 까지다. 10MB 는 정책이 아니라 시간이다 —
 * 품의는 29초짜리 요청 하나 안에서 하이웍스까지 올라간다(서버의 `MAX_DOCUMENT_UPLOAD_BYTES`).
 */
export const createDocumentAttachmentUpload = (input: AttachmentUploadInput) =>
  neotmsApi<AttachmentUpload>('/api/v0/attachments/document-uploads', { method: 'POST', body: input })

/**
 * 번역가 파일첨부 등록 (레거시 파일첨부, TRAN_FILE_1..5).
 *
 * `translatorId` 가 **없을 수 있다** — 신규 등록 창에서는 번역가가 아직 저장되지 않았고, 그래서
 * 아이디가 없다. 서버는 토큰만으로 파일을 붙일 수 있게 되어 있다(`createTranslatorFileUpload`).
 */
export const createTranslatorFileUpload = (input: TranslatorFileUploadInput) =>
  neotmsApi<AttachmentUpload>('/api/v0/attachments/translator-uploads', { method: 'POST', body: input })

export const fetchTranslatorRates = (translatorId: string, signal?: AbortSignal) =>
  neotmsApi<{ items: TranslatorRateRow[] }>(
    `/api/v0/translators/${encodeURIComponent(translatorId)}/rates`,
    { signal },
  )

export const fetchTranslatorFiles = (translatorId: string, signal?: AbortSignal) =>
  neotmsApi<{ items: TranslatorFileRow[] }>(
    `/api/v0/translators/${encodeURIComponent(translatorId)}/files`,
    { signal },
  )

export const deleteTranslatorFile = (translatorId: string, fileId: string) =>
  neotmsApi<{ id: string }>(
    `/api/v0/translators/${encodeURIComponent(translatorId)}/files/${encodeURIComponent(fileId)}`,
    { method: 'DELETE' },
  )

/**
 * 내려받기 주소를 **받아 온다**. 바로 링크를 걸지 않는 이유가 있다.
 *
 * 이 라우트에는 권한이 걸려 있고, 브라우저가 스스로 따라가는 링크에는 `Authorization` 헤더가
 * 붙지 않는다 — 누가 눌러도 401 이다. 그래서 토큰을 붙여 주소를 먼저 받고, 받은 S3 서명 주소로
 * 이동한다. 바이트는 브라우저와 S3 사이에서만 오가므로 Lambda 응답 한도(6MB)와 무관하다.
 */
export const fetchTranslatorFileLink = (translatorId: string, fileId: string) =>
  neotmsApi<{ location: string }>(
    `/api/v0/translators/${encodeURIComponent(translatorId)}/files/${encodeURIComponent(fileId)}`,
  )

/**
 * 받은 주소로 파일을 올린다. **`neotmsApi` 가 아니라 평범한 `fetch` 다.**
 *
 * 대상이 우리 API 가 아니라 S3 이기 때문이다 — 액세스 토큰을 붙이면 안 되고(남의 도메인으로
 * 우리 토큰을 보내는 셈이다), 401 재시도 로직도 의미가 없다. 서명이 곧 권한이다.
 *
 * `Content-Type` 은 서명할 때 쓴 값과 **같아야** 한다. 다르면 S3 가 403 으로 거절하는데, 그
 * 오류 본문에는 이유가 적히지 않아서 네트워크 문제처럼 보인다.
 */
export async function uploadAttachmentBytes(
  uploadUrl: string,
  file: File,
): Promise<void> {
  const res = await fetch(uploadUrl, {
    method: 'PUT',
    body: file,
    headers: { 'content-type': file.type || 'application/octet-stream' },
  })
  if (!res.ok) {
    throw new Error(`파일을 올리지 못했습니다 (${String(res.status)}). 잠시 후 다시 시도해 주세요.`)
  }
}

/**
 * 번역가에게 의뢰 메일을 보낸다.
 *
 * 첨부는 **토큰 목록**으로 보낸다. 화면은 S3 키도 링크도 만들지 않는다 — 어떤 파일을 이 메일이
 * 가리켜도 되는지는 서버가 정하고, 서버는 자기가 쓴 행만 믿는다.
 *
 * 같은 번역가의 PO 여럿을 한 통으로 보낼 수 있고, 미승인 PO 도 보낼 수 있다 (팀장님 2026-12-01).
 */
export const sendPoRequestMail = (poId: string, input: PoRequestMailInput) =>
  neotmsApi<PoRequestMailSent>(
    `/api/v0/purchase-orders/${encodeURIComponent(poId)}/request-mail`,
    { method: 'POST', body: input },
  )

/* -------------------------------------------------------------------------- */
/* 최근 검색어 — 본인 것만                                                      */
/* -------------------------------------------------------------------------- */
//
// 세 호출 모두 **누구의 것인지를 보내지 않는다.** 서버가 토큰에서 호출자를 정하고 그 사람의 행만
// 읽고 쓴다 — 남의 검색어를 읽는 요청 모양이 아예 없으므로, 그걸 막는 검사도 필요하지 않다.

/** 화면별 최근 검색어 전체. 한 번에 받아서 캐시한다 — 전부 합쳐도 짧은 문자열 서른다섯 개다. */
export const fetchRecentSearches = (signal?: AbortSignal) =>
  neotmsApi<RecentSearchView>('/api/v0/me/recent-searches', { signal })

/**
 * 검색 한 번을 기록한다. **실패해도 204 다.**
 *
 * 검색 자체는 이미 성공한 뒤에 부수적으로 부르는 호출이다. 여기서 오류를 띄우면 사용자가 원한
 * 일은 다 됐는데 화면에 빨간 상자가 뜨고, 실제로 잃은 것은 제안 목록의 한 줄이다. 서버가 그
 * 판단을 하고 로그만 남긴다.
 */
export const recordSearch = (input: RecentSearchRecordInput) =>
  neotmsApi<void>('/api/v0/me/recent-searches', { method: 'POST', body: input })

/**
 * 검색어를 지운다. `term` 을 비우면 그 화면의 전체.
 *
 * DELETE 에 본문을 싣는 것이 드문 모양이지만 일부러 그렇게 했다 — 대안은 경로에 검색어를 넣는
 * 것이고(`/recent-searches/projects/현대차`), 그러면 검색어가 접속 로그와 브라우저 기록과 중간의
 * 모든 프록시에 남는다. 거래처 일을 찾느라 입력한 말이 들어갈 자리는 본문이다.
 */
export const forgetSearch = (input: RecentSearchForgetInput) =>
  neotmsApi<{ forgotten: number }>('/api/v0/me/recent-searches', {
    method: 'DELETE',
    body: input,
  })

/* -------------------------------------------------------------------------- */
/* 내 정보 — Hiworks 계정 (db/013)                                             */
/* -------------------------------------------------------------------------- */
//
// 세 호출 모두 위의 최근 검색어와 같은 성격이다 — **누구의 것인지를 보내지 않는다.** 서버가
// 토큰에서 호출자를 정하므로, 남의 계정을 읽는 요청 모양이 아예 없다.
//
// 비밀번호는 **보낼 때만** 이 모듈을 지나간다. 응답에는 들어오지 않고(`hiworksIdHint` 는 가린
// 아이디다), 어디에도 저장하지 않는다 — `localStorage` 도, 쿼리 캐시도 마찬가지다. 캐시에 남는
// 것은 아래 `HiworksCredentialView` 뿐이다.

/** 저장된 Hiworks 계정이 있는지, 있다면 어느 계정인지(가린 형태). */
/** 메일 서명에 쓰는 내 정보 (의뢰메일, 2026-12-01). */
export const fetchMailSignature = (signal?: AbortSignal) =>
  neotmsApi<MailSignatureView>('/api/v0/me/mail-signature', { signal })

/** 내 영문 이름 — 영문 메일 서명에 찍힌다. */
export const updateMailSignatureNameEng = (nameEng: string | null) =>
  neotmsApi<MailSignatureView>('/api/v0/me/mail-signature', { method: 'PATCH', body: { nameEng } })

export const fetchHiworksCredential = (signal?: AbortSignal) =>
  neotmsApi<HiworksCredentialView>('/api/v0/me/hiworks-credential', { signal })

/**
 * 계정을 저장하거나 바꾼다. PUT 이다 — 두 번 저장하는 것이 한 번 저장하는 것과 같다.
 *
 * 서버가 저장 전에 Hiworks 로그인을 한 번 해 본다. 그래서 이 호출은 **느릴 수 있고**(한 번의
 * 외부 왕복) 비밀번호가 틀리면 400 으로 거절된다 — 틀린 비밀번호가 조용히 저장된 뒤 마감
 * 직전의 인계메일에서 처음 드러나는 것보다 낫다.
 */
export const saveHiworksCredential = (input: HiworksCredentialSaveInput) =>
  neotmsApi<HiworksCredentialView>('/api/v0/me/hiworks-credential', {
    method: 'PUT',
    body: input,
  })

/** 저장된 계정을 지운다. 지워져 있어도 성공이다 — 요청한 상태가 이미 그것이기 때문이다. */
export const forgetHiworksCredential = () =>
  neotmsApi<void>('/api/v0/me/hiworks-credential', { method: 'DELETE' })

/**
 * 내 Hiworks 메일함 한 페이지(전체 메일함, 최신순).
 *
 * 저장된 계정이 없으면 서버가 400 으로 거절한다 — 화면은 그 전에 버튼을 숨기므로, 이 오류를
 * 보는 것은 다른 탭에서 계정을 지운 경우뿐이다.
 *
 * 한 번의 호출에 Hiworks 로그인 한 번이 포함되므로 빠르지 않다. 그래서 화면은 모달을 열 때
 * 한 번만 부르고, '더 보기' 로만 추가로 부른다.
 */
export const fetchHiworksMails = (limit: number, offset: number, signal?: AbortSignal) =>
  neotmsApi<HiworksMailListView>(
    `/api/v0/me/hiworks-mails?limit=${String(limit)}&offset=${String(offset)}`,
    { signal },
  )

/**
 * 결재선에 세울 수 있는 사람 목록(회사 조직도).
 *
 * 한 번의 호출에 Hiworks 로그인 한 번이 들어 있어 빠르지 않다. 창을 열 때 한 번만 부르고,
 * 목록은 화면에서 걸러 쓴다 — 서버에 검색어를 보내지 않는 이유다.
 */
export const fetchDocumentApprovers = (signal?: AbortSignal) =>
  neotmsApi<{ items: DocumentApprover[] }>('/api/v0/me/hiworks-approvers', { signal })

/**
 * 지출결의서 품의를 올린다.
 *
 * 금액·업체명·날짜는 **보내지 않는다.** 서버가 PO 행에서 직접 읽는다 — 돈이 얼마나 나가는지를
 * 말하는 문서이고, 그 숫자는 화면이 아니라 서버가 가진 값이어야 한다. 화면이 보내는 것은 사람이
 * 타이핑한 제목·적요·비고와 결재선뿐이다.
 */
export const submitExpenseDocument = (input: ExpenseDocumentInput) =>
  neotmsApi<ExpenseDocumentPosted>('/api/v0/purchase-orders/expense-document', {
    method: 'POST',
    body: input,
  })

/** 고른 메일 하나 — 받는 사람·제목·감싼 원문까지 서버가 계산해서 준다. */
export const fetchHiworksMailForReply = (mailNo: string, signal?: AbortSignal) =>
  neotmsApi<HiworksMailReplyView>(
    `/api/v0/me/hiworks-mails/${encodeURIComponent(mailNo)}`,
    { signal },
  )

/* -------------------------------------------------------------------------- */
/* 역할 관리 — what a role means, and what a person may be named as            */
/* -------------------------------------------------------------------------- */
//
// Every call below is superuser-only on the server. That is not the same gate as the staff screen's
// `NEOTMS_PERMISSION_STAFF_UPDATE`, and the difference is the point: handing somebody an existing
// role affects that person, while changing what the role permits affects everybody who holds it,
// retroactively and without any of them being told. A role that could edit grants could grant
// itself everything, so the gate cannot itself be a grant.

/** Every role with its permission list and holder counts. The 역할 관리 screen's listing. */
export const fetchRoleGrants = (signal?: AbortSignal) =>
  neotmsApi<RoleAdminListView>('/api/v0/admin/role-grants', { signal })

/**
 * 역할을 만든다. **권한은 하나도 없는 상태로 만들어진다.**
 *
 * 서버가 그렇게 설계되어 있고, 그게 안전한 방향이다 — 권한이 없는 새 역할은 "화면이 비어 있다"
 * 로 나타나서 한 시간 안에 신고가 들어온다. 반대로 그럴듯한 기본 권한을 물려받은 새 역할은
 * 아무 증상도 내지 않는다. 받지 않았어야 할 권한을 받은 사람은 그걸 신고하지 않는다.
 */
export const createRole = (input: RoleCreateInput) =>
  neotmsApi<RoleAdminRow>('/api/v0/admin/roles', { method: 'POST', body: input })

/** 이름을 고치거나 사용을 중지한다. `roleCode` 는 바꿀 수 없다. */
export const updateRole = (id: string, input: RoleUpdateInput) =>
  neotmsApi<RoleAdminRow>(`/api/v0/admin/roles/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: input,
  })

/**
 * 역할을 삭제한다. 아무도 쓰고 있지 않을 때만 된다.
 *
 * `staff.role_id` 가 `ON DELETE RESTRICT` 이므로 보유자가 있으면 서버가 409 로 거절하고, 그
 * 본문에 몇 명이 들고 있는지가 적혀 있다 — 화면에 그대로 보여 주면 된다. 퇴사 처리된 행도
 * 역할을 들고 있어서 거절 사유가 되는데, 그건 직원 목록에 보이지 않으므로 그 숫자를 따로
 * 적어 준다.
 */
export const deleteRole = (id: string) =>
  neotmsApi<{ id: string }>(`/api/v0/admin/roles/${encodeURIComponent(id)}`, { method: 'DELETE' })

/**
 * 이 역할이 가질 권한 **전체**를 보낸다.
 *
 * 추가·삭제 목록이 아니라 "저장 후의 상태" 를 보낸다. PUT 이 더 맞는 동사지만 서버의 CORS
 * 허용 목록이 PUT 을 일부러 빼고 있다(neotms.handler.ts 의 PO 승인 라우트 주석) — 허용 목록에
 * 없는 동사는 브라우저에서 CORS 오류로 실패하고, 그 오류에는 어느 라우트인지가 적히지 않는다. 서버가 트랜잭션 안에서 테이블을 그 상태로
 * 맞춘다. 차이 계산을 클라이언트가 하면, 두 관리자가 두 탭에서 같은 역할을 고쳤을 때 결과가
 * 둘 중 하나가 아니라 **둘의 합집합**이 된다.
 *
 * 서버는 마지막 `STAFF_UPDATE` 권한을 거두는 저장을 409 로 거절한다 — 그 저장을 되돌릴 화면이
 * 바로 그 권한으로 열리는 화면이기 때문이다.
 */
export const setRolePermissions = (id: string, input: RolePermissionsInput) =>
  neotmsApi<RoleAdminRow>(`/api/v0/admin/roles/${encodeURIComponent(id)}/permissions`, {
    method: 'PATCH',
    body: input,
  })

/**
 * 이 사람이 가질 속성 **전체**를 보낸다.
 *
 * 역할과 다른 질문이다. 역할은 "무엇을 할 수 있는가" 이고 속성은 "무엇으로 지명될 수 있는가"
 * 다 — 담당영업·담당PM 피커가 이 속성을 가진 사람만 보여 주고, 서버는 그 밖의 사람이 적힌
 * `prj_pm_id` 를 거절한다.
 *
 * 서버는 호출자가 **자기 자신의** 시스템관리자 속성을 떼는 것을 409 로 거절한다. 역할이 잘못
 * 설정됐을 때도 작동하는 우회로가 그 속성이므로, 그걸 스스로 내려놓는 것은 이 화면이 되돌려
 * 줄 수 없는 유일한 변경이다.
 */
export const setStaffAttributes = (id: string, input: StaffAttributesInput) =>
  neotmsApi<StaffRow>(`/api/v0/admin/staff/${encodeURIComponent(id)}/attributes`, {
    method: 'PATCH',
    body: input,
  })

/* -------------------------------------------------------------------------- */
/* 고객사                                                                      */
/* -------------------------------------------------------------------------- */

export const fetchCustomers = (query: ListQuery, signal?: AbortSignal) =>
  neotmsApi<ListPage<CustomerRow>>('/api/v0/customers', { query: { ...query }, signal })

export const fetchCustomer = (id: string, signal?: AbortSignal) =>
  neotmsApi<CustomerRow>(`/api/v0/customers/${encodeURIComponent(id)}`, { signal })

export const createCustomer = (input: CustomerInput) =>
  neotmsApi<CustomerRow>('/api/v0/customers', { method: 'POST', body: input })

/** 담당자 한 명 추가 (팀장님 2026-12-02) — 프로젝트 창에서 목록에 없는 담당자를 적었을 때. */
export const addCustomerContact = (customerId: string, input: Omit<CustomerContact, 'id'>) =>
  neotmsApi<CustomerContact>(`/api/v0/customers/${encodeURIComponent(customerId)}/contacts`, { method: 'POST', body: input })

export const updateCustomer = (id: string, input: Partial<CustomerInput>) =>
  neotmsApi<CustomerRow>(`/api/v0/customers/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: input,
  })

/**
 * 삭제. 서버는 실제로 지우지 않고 `deleted = true, active = false` 로 표시한다.
 *
 * 고객사를 물리 삭제하면 그 고객사의 프로젝트·작업이 참조를 잃고, 작년 매출 리포트의 고객사명이
 * 빈칸이 된다. 이미 끝난 회계 기간의 숫자는 바뀌어선 안 된다.
 */
export const deleteCustomer = (id: string) =>
  neotmsApi<void>(`/api/v0/customers/${encodeURIComponent(id)}`, { method: 'DELETE' })

/* -------------------------------------------------------------------------- */
/* 번역가                                                                      */
/* -------------------------------------------------------------------------- */

export interface TranslatorListQuery extends ListQuery {
  /** 가능 분야. */
  field?: string | null
  /** 불가 분야. */
  unfield?: string | null
  /** 단가 기준. */
  upro?: string | null
  workCon?: string | null
  coin?: string | null
}

export const fetchTranslators = (query: TranslatorListQuery, signal?: AbortSignal) =>
  neotmsApi<ListPage<TranslatorRow>>('/api/v0/translators', { query: { ...query }, signal })

export const fetchTranslator = (id: string, signal?: AbortSignal) =>
  neotmsApi<TranslatorRow>(`/api/v0/translators/${encodeURIComponent(id)}`, { signal })

export const createTranslator = (input: TranslatorInput) =>
  neotmsApi<TranslatorRow>('/api/v0/translators', { method: 'POST', body: input })

export const updateTranslator = (id: string, input: Partial<TranslatorInput>) =>
  neotmsApi<TranslatorRow>(`/api/v0/translators/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: input,
  })

export const deleteTranslator = (id: string) =>
  neotmsApi<void>(`/api/v0/translators/${encodeURIComponent(id)}`, { method: 'DELETE' })

/* -------------------------------------------------------------------------- */
/* 프로젝트                                                                    */
/* -------------------------------------------------------------------------- */

export interface ProjectListQuery extends ListQuery {
  state?: string | null
  invoiceState?: string | null
  moneyState?: string | null
  customerId?: string | null
  corpId?: string | null
  /** 법인 앞 글자(PRJ·LPJ…)로 거르기 (팀장님 2026-12-17). */
  corpPrefix?: string | null
  field?: string | null
  pmId?: string | null
  salesManagerId?: string | null
  /**
   * The PM acceptance, as the integer the column holds, stringified: '0', '1' or '-1'.
   *
   * A string because it travels in a query string and comes out of a `<select>`. The server
   * validates it against those three values and treats anything else as no filter at all - the one
   * `int` filter in the API, so a NaN would otherwise reach PostgreSQL and come back a 500.
   */
  acceptanceStatus?: string | null
  /**
   * 기간 검색. `YYYY-MM-DD`, 양끝 포함.
   *
   * 두 쌍이 **서로 독립**이다. `startFrom`/`startTo` 는 "2월에 **시작한** 프로젝트",
   * `dueFrom`/`dueTo` 는 "2월에 **납기인** 프로젝트" 이고, 둘을 같이 보내면 "2월에 시작해서
   * 2월에 끝나는" 프로젝트만 남는다(서버가 AND 로 묶는다). 화면에서는 기준 하나를 골라
   * 한 쌍만 채우지만, 타입에 둘 다 있는 이유는 서버가 둘 다 받기 때문이고 — 쌍을 하나로
   * 줄이고 '기준' 플래그를 두면 "2월에 시작해서 2월에 끝나는" 을 표현할 길이 없어진다.
   */
  startFrom?: string | null
  startTo?: string | null
  dueFrom?: string | null
  dueTo?: string | null
  /** 한 칸만 찾기 — 서버의 PROJECT_FIELD_SEARCH 키와 찾을 말 (팀장님 2026-12-01). */
  searchField?: 'all' | 'prjCode' | 'prjName' | 'customer' | 'sales' | 'pm' | null
  searchTerm?: string | null
}

export const fetchProjects = (query: ProjectListQuery, signal?: AbortSignal) =>
  neotmsApi<ListPage<ProjectRow>>('/api/v0/projects', { query: { ...query }, signal })

export const fetchProject = (id: string, signal?: AbortSignal) =>
  neotmsApi<ProjectDetail>(`/api/v0/projects/${encodeURIComponent(id)}`, { signal })

export const createProject = (input: ProjectInput) =>
  neotmsApi<ProjectRow>('/api/v0/projects', { method: 'POST', body: input })

/** 영업 시트 배정 (db/008, 팀장님 2026-12-21) — all: 전체 작업 이전, future: 이후 등록 작업 한정 이전. */
export type SalesSheetMode = 'all' | 'future'
export const assignSalesSheet = (id: string, mode: SalesSheetMode) =>
  neotmsApi<{ moved: number }>(`/api/v0/projects/${encodeURIComponent(id)}/sales-sheet`, { method: 'POST', body: { mode } })
export const updateProject = (id: string, input: Partial<ProjectInput>) =>
  neotmsApi<ProjectRow>(`/api/v0/projects/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: input,
  })

/**
 * 프로젝트 일괄 완료처리 (팀장님 2026-12-29) — 기준 날짜 이전의 '진행' 프로젝트를 완료로.
 *
 * `basis` 는 어느 날짜를 볼지다: `'start'` = 시작일(prj_sday), `'end'` = 종료일(prj_eday).
 * `dryRun` 이면 아무것도 바꾸지 않고 **바뀔 건수만** 센다 — 창이 확인 단추에 그 수를 적는다.
 */
export type BulkCompleteBasis = 'start' | 'end'
export interface BulkCompleteResult {
  count: number
  basis: BulkCompleteBasis
  before: string
  dryRun: boolean
}
export const bulkCompleteProjects = (basis: BulkCompleteBasis, before: string, dryRun: boolean) =>
  neotmsApi<BulkCompleteResult>('/api/v0/projects/bulk-complete', {
    method: 'POST',
    body: { basis, before, dryRun },
  })

export const deleteProject = (id: string) =>
  neotmsApi<void>(`/api/v0/projects/${encodeURIComponent(id)}`, { method: 'DELETE' })

/**
 * The assigned PM accepts or rejects a project.
 *
 * What goes over the wire is ONE BOOLEAN, which the server translates into 1 or -1. The third value,
 * 0 ("has not answered"), cannot be sent, and that is the design: there is no un-accept. A PM who
 * accepted and can no longer take the work is handled by reassigning the project, and the server
 * resets the status as part of that edit.
 *
 * Refusals arrive as 403 and 409 - not the assigned PM, and already answered - and both carry a
 * sentence meant to be read, which `ErrorNotice` shows verbatim.
 */
export const setProjectAcceptance = (id: string, input: ProjectAcceptanceInput) =>
  neotmsApi<ProjectRow>(`/api/v0/projects/${encodeURIComponent(id)}/acceptance`, {
    method: 'POST',
    body: input,
  })

/**
 * Sends the handover mail.
 *
 * The path hangs off the project and SO DOES THE AUTHORITY (`PROJECT:read`) - the opposite case to
 * the PO's `/approval`. Everything leaving the server is a value the caller can already read on
 * screen, and the mail goes out from the caller's OWN Hiworks account, so this call grants nothing
 * new. That is clearest from what it replaces: the original requirement was "copy to the clipboard
 * and paste it into Hiworks".
 *
 * POST, not PATCH. In this repository PATCH means a partial edit, and not one row changes here.
 * What changes is the PM's inbox.
 *
 * **NOT idempotent.** Call it twice and two mails go out. That is why the screen locks the button
 * while it is sending, and why the server cannot deduplicate for us - handing the same project over
 * a second time is a legitimate thing to do.
 */
export const sendHandoverMail = (id: string, input: HandoverMailInput) =>
  neotmsApi<HandoverMailSent>(`/api/v0/projects/${encodeURIComponent(id)}/handover-mail`, {
    method: 'POST',
    body: input,
  })

/* -------------------------------------------------------------------------- */
/* 작업(JOB)                                                                   */
/* -------------------------------------------------------------------------- */

export interface JobListQuery extends ListQuery {
  projectId?: string | null
  state?: string | null
  workCode?: string | null
  /** 업무 구분. `JOBTYPE` 코드 그대로 — 서버가 `j.job_type` 에 등호로 맞춘다. */
  jobType?: string | null
  /**
   * 업무 분류. `jobType` 과 같이 보내면 교집합이다.
   *
   * 업무 분류는 비언어 작업에만 있으니 이것만 보내도 사실상 MICE·IMC 로 좁혀진다. 반대로
   * `slang`·`elang` 은 언어 작업만 고르게 된다 — 상세 테이블이 다르기 때문이고, 그래서 둘을 한꺼번에
   * 보내면 결과가 비는 것이 정상이다.
   */
  jobCategory?: string | null
  slang?: string | null
  elang?: string | null
  pmId?: string | null
  customerId?: string | null
  corpId?: string | null
  /** 마감일·시작일 범위 — 작업 목록의 기준 토글 (팀장님 2026-12-01). 한 쌍만 보낸다. */
  dueFrom?: string | null
  dueTo?: string | null
  startFrom?: string | null
  startTo?: string | null
  /** 한 칸만 찾기 — 서버의 JOB_FIELD_SEARCH 키와 찾을 말 (부분 일치). */
  searchField?: 'all' | 'jobCode' | 'jobName' | 'prjName' | 'customer' | 'pm' | null
  searchTerm?: string | null
}

/* -------------------------------------------------------------------------- */
/* 나의 업무                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * 시트 한 페이지.
 *
 * 걸러내기 파라미터가 없다. 서버가 '내가 PM 이고 내가 수락한 프로젝트의 PO' 만 돌려주므로
 * 범위를 좁힐 조건이 요청에 들어갈 자리가 없다 — 그 조건 자체가 이 화면의 정의다.
 */
export const fetchWorkspace = (query: ListQuery, signal?: AbortSignal) =>
  neotmsApi<WorkspaceSheet>('/api/v0/workspace', { query: { ...query }, signal })

export const createWorkspaceColumn = (input: { label: string }) =>
  neotmsApi<WorkspaceColumnDef>('/api/v0/workspace/columns', { method: 'POST', body: input })

export const renameWorkspaceColumn = (id: string, input: { label: string }) =>
  neotmsApi<WorkspaceColumnDef>(`/api/v0/workspace/columns/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: input,
  })

export const deleteWorkspaceColumn = (id: string) =>
  neotmsApi<{ deleted: boolean }>(`/api/v0/workspace/columns/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  })

/**
 * 열 순서. **전체 목록을 보낸다.**
 *
 * 일부만 보내면 빠진 열은 '그대로' 가 아니라 **낡은 위치**에 남는다 — 움직인 열들 사이
 * 어딘가로 끼어들고, 서버는 그런 요청을 거절한다.
 */
export const reorderWorkspaceColumns = (columnIds: string[]) =>
  neotmsApi<WorkspaceColumnDef[]>('/api/v0/workspace/columns', {
    method: 'PUT',
    body: { columnIds },
  })

export const writeWorkspaceCell = (input: { columnId: string; poId: string; value: string }) =>
  neotmsApi<{ saved: boolean }>('/api/v0/workspace/cells', { method: 'PUT', body: input })

/**
 * 열의 **전체 배치** — 어디에 있고 얼마나 넓은지.
 *
 * 한 열만 보내지 않는다. 열 하나를 끌면 그 뒤의 열들이 전부 한 칸씩 밀리므로, 바뀐 것은 언제나
 * '배치' 이지 '열 하나' 가 아니다. 일부만 보내면 빠진 열이 낡은 위치에 남아 움직인 열들 사이로
 * 끼어든다.
 */
export const setWorkspaceLayout = (
  columns: { key?: string; id?: string; ordNo: number; width: number }[],
) => neotmsApi<WorkspaceColumnDef[]>('/api/v0/workspace/layout', { method: 'PUT', body: { columns } })

/**
 * 고른 범위에 꾸밈 하나를 적용한다.
 *
 * `style` 에서 **보내지 않은 속성은 그대로 두고**, `null` 로 보낸 속성은 지운다. 배경색을 칠하는
 * 것이 지난주에 걸어 둔 굵게를 지우면 안 되고, '꾸밈 지우기' 는 네 가지를 모두 `null` 로 보내는
 * 일이어야 하기 때문이다.
 */
export const setWorkspaceStyles = (input: {
  style: Partial<WorkspaceStyle>
  cells?: { key?: string; id?: string; poId: string }[]
  columns?: WorkspaceColumnRef[]
  rows?: string[]
}) =>
  neotmsApi<{ styled: number; columns: WorkspaceColumnDef[] }>('/api/v0/workspace/styles', {
    method: 'PUT',
    body: input,
  })

export const fetchJobs = (query: JobListQuery, signal?: AbortSignal) =>
  neotmsApi<ListPage<JobRow>>('/api/v0/jobs', { query: { ...query }, signal })

export const fetchJob = (id: string, signal?: AbortSignal) =>
  neotmsApi<JobRow>(`/api/v0/jobs/${encodeURIComponent(id)}`, { signal })

export const createJob = (input: JobInput) =>
  neotmsApi<JobRow>('/api/v0/jobs', { method: 'POST', body: input })

export const updateJob = (id: string, input: Partial<JobUpdate>) =>
  neotmsApi<JobRow>(`/api/v0/jobs/${encodeURIComponent(id)}`, { method: 'PATCH', body: input })

export const deleteJob = (id: string) =>
  neotmsApi<void>(`/api/v0/jobs/${encodeURIComponent(id)}`, { method: 'DELETE' })

/* -------------------------------------------------------------------------- */
/* PO                                                                          */
/* -------------------------------------------------------------------------- */

export interface PurchaseOrderListQuery extends ListQuery {
  jobId?: string | null
  projectId?: string | null
  state?: string | null
  translatorId?: string | null
  pmId?: string | null
  invoiceState?: string | null
  moneyState?: string | null
  /** 지급 상태 여러 개, 쉼표로 — 비면 모두 (팀장님 2026-12-03). 옛 빈 값은 미정산. */
  moneyStates?: string | null
  /**
   * 승인 여부. `'true'` 또는 `'false'` — **불리언이 아니라 문자열이다.**
   *
   * 질의 문자열은 문자열만 나른다. 여기에 `boolean` 을 두면 `false` 가 쿼리에서 빠지거나
   * `'false'` 로 실려 가고, 서버의 `Boolean('false')` 는 `true` 다. 서버는 그래서 이 값을
   * `=== "true"` 로만 참으로 읽는다 — 즉 **빈 값은 "거르지 않는다"** 이고 `'false'` 는
   * "미승인만" 이다.
   */
  approved?: string | null
  /**
   * `'true'` 면 **아직 어떤 인보이스에도 올라가지 않은** PO만.
   *
   * 결제 화면의 'PO 고르기' 가 `state=납품` 과 함께 쓴다. 등호 필터로는 표현할 수 없는
   * 조건(`invoice_translator_id IS NULL`)이라 따로 있다.
   */
  uninvoiced?: string | null
  /**
   * 이 인보이스에 올라간 PO만.
   *
   * 인보이스의 명세(출력 문서의 PO 목록)를 이것으로 읽는다. 전용 조회를 따로 만들지 않은 것이
   * 의도다 — 인쇄되는 문서가 다른 모든 화면과 **같은 권한 범위의 목록**을 통해 PO를 읽는다.
   */
  invoiceTranslatorId?: string | null
  /**
   * 마감일(`poEday`) 범위. `YYYY-MM-DD`, 양끝 포함.
   *
   * 서버에는 처음부터 있었고(`PO_FILTERS` 의 `dueFrom`/`dueTo`) 이 타입에만 없었다 — 즉 화면이
   * 보낼 수단이 없었다. PO 목록은 날짜로 자르지 않으면 **전 기간**을 읽으므로, 결제 화면은 이
   * 두 칸을 기본값으로 채워서 들어온다(`PoPaymentView` 의 `DEFAULT_*`).
   */
  dueFrom?: string | null
  dueTo?: string | null
  /**
   * 실제 지급일(`poMoneyDay`) 범위. 마감일과 **독립**이다.
   *
   * 서버가 두 범위를 AND 로 묶으므로 네 칸을 다 채우면 "마감이 이 안에 있고 **그리고** 지급도 이
   * 안에 있는" 이라는 다른 질문이 된다. 화면이 기준 선택으로 한 쌍만 보내는 이유다
   * (`ProjectsView` 의 `PERIOD_BASES` 와 같은 규칙).
   */
  paidFrom?: string | null
  paidTo?: string | null
  /** 시작일(`poSday`) 범위 — PO 화면의 '시작일' 토글 (팀장님 2026-11-30). */
  startFrom?: string | null
  startTo?: string | null
  /** 한 칸만 찾기 — `prjCode` · `pm` · `translator` 중 하나와 찾을 말 (부분 일치). */
  searchField?: 'all' | 'prjCode' | 'pm' | 'translator' | null
  searchTerm?: string | null
}

export const fetchPurchaseOrders = (query: PurchaseOrderListQuery, signal?: AbortSignal) =>
  neotmsApi<ListPage<PurchaseOrderRow>>('/api/v0/purchase-orders', {
    query: { ...query },
    signal,
  })

export const fetchPurchaseOrder = (id: string, signal?: AbortSignal) =>
  neotmsApi<PurchaseOrderRow>(`/api/v0/purchase-orders/${encodeURIComponent(id)}`, { signal })

export const createPurchaseOrder = (input: PurchaseOrderInput) =>
  neotmsApi<PurchaseOrderRow>('/api/v0/purchase-orders', { method: 'POST', body: input })

export const updatePurchaseOrder = (id: string, input: Partial<PurchaseOrderUpdate>) =>
  neotmsApi<PurchaseOrderRow>(`/api/v0/purchase-orders/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: input,
  })

export const deletePurchaseOrder = (id: string) =>
  neotmsApi<void>(`/api/v0/purchase-orders/${encodeURIComponent(id)}`, { method: 'DELETE' })

/* -------------------------------------------------------------------------- */
/* 결제 — PO 승인·정산, 번역가 인보이스                                          */
/* -------------------------------------------------------------------------- */

/**
 * PO 금액 승인·승인취소.
 *
 * 경로는 PO에 달려 있지만 **권한은 결제**다(`PAYMENT:update`). 바꾸는 값이 PO의 컬럼이므로
 * 경로가 PO를 가리키고, 그 값을 바꿀 자격은 라우트가 선언하는 메뉴가 정한다 — 이 시스템에서
 * 권한은 언제나 "도달한 경로" 의 성질이다.
 *
 * `/approval` 이라는 부속 경로로 나눈 것이 요점이다. `updatePurchaseOrder` 는 PO 권한으로
 * 들어가고 금액을 바꿀 수 있으므로, 승인이 그 본문의 한 칸이면 PO를 올린 사람이 자기 PO를
 * 스스로 승인할 수 있다. 서버는 그래서 승인 컬럼들을 PO 수정의 필드 목록에서 **빼** 두었다.
 *
 * 멱등이다 — 이미 승인된 PO를 다시 승인해도 오류가 아니다. 두 사람이 같은 목록을 보고 같은
 * PO를 누르는 일이 실제로 있고, 두 번째 사람에게 오류를 보여 줄 이유가 없다.
 */
export const approvePurchaseOrder = (id: string, input: PoApprovalInput) =>
  neotmsApi<PurchaseOrderRow>(
    `/api/v0/purchase-orders/${encodeURIComponent(id)}/approval`,
    { method: 'PATCH', body: input },
  )

/**
 * PO의 입금 기록.
 *
 * 역시 결제 권한이고 본문은 돈에 관한 여섯 칸으로 좁혀져 있다 — `PoSettlementInput` 주석 참고.
 * 서버는 **취소된 PO**와 **승인되지 않은 PO**의 정산을 거절한다. 둘 다 한국어 문장으로
 * 돌아오므로 화면은 본문을 그대로 보여 주면 된다.
 */
export const settlePurchaseOrder = (id: string, input: PoSettlementInput) =>
  neotmsApi<PurchaseOrderRow>(
    `/api/v0/purchase-orders/${encodeURIComponent(id)}/settlement`,
    { method: 'PATCH', body: input },
  )

export interface InvoiceListQuery extends ListQuery {
  translatorId?: string | null
  pmId?: string | null
  coinCode?: string | null
  invState?: string | null
  moneyState?: string | null
  /** 발행일(`invDay`) 범위. `YYYY-MM-DD`, 양끝 포함. */
  issuedFrom?: string | null
  issuedTo?: string | null
  /** 실제 지급일(`invMoDay`) 범위. 발행일과 **독립**이다 — `ProjectListQuery` 의 두 쌍과 같다. */
  paidFrom?: string | null
  paidTo?: string | null
  /** 검색어를 한 열로만 — code=인보이스 코드, translator=번역가 (팀장님 2026-12-17). */
  searchField?: 'code' | 'translator' | null
}

export const fetchInvoices = (query: InvoiceListQuery, signal?: AbortSignal) =>
  neotmsApi<ListPage<InvoiceRow>>('/api/v0/invoices', { query: { ...query }, signal })

export const fetchInvoice = (id: string, signal?: AbortSignal) =>
  neotmsApi<InvoiceRow>(`/api/v0/invoices/${encodeURIComponent(id)}`, { signal })

/**
 * 인보이스 발행. `poIds` 가 비어 있으면 서버가 거절한다.
 *
 * 서버는 인보이스 행과 발주 연결을 **한 트랜잭션**에서 만들고, 요청한 발주 중 하나라도 올릴 수
 * 없으면 전부 되돌린다. 그래서 실패한 요청이 발주 절반만 올라간 인보이스를 남기지 않는다 —
 * 그런 인보이스는 번역가가 네 건을 청구했는데 세 건만 지급되는 상태이고, 그 사실을 이 시스템도
 * 알려 주지 못한다.
 */
export const createInvoice = (input: InvoiceInput) =>
  neotmsApi<InvoiceRow>('/api/v0/invoices', { method: 'POST', body: input })

/** `poIds` 를 보내면 **교체**다. 생략하면 묶음을 그대로 둔다 — `InvoiceUpdate` 주석 참고. */
export const updateInvoice = (id: string, input: InvoiceUpdate) =>
  neotmsApi<InvoiceRow>(`/api/v0/invoices/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: input,
  })

/**
 * 인보이스 취소(소프트 삭제).
 *
 * 달려 있던 발주들의 연결이 같은 트랜잭션에서 풀린다. 풀지 않으면 그 발주들은 취소된 문서에
 * 묶인 채로 남아 **다시는 청구할 수 없게** 된다 — 다른 인보이스에 이미 올라간 발주로 보이기
 * 때문이다.
 */
export const deleteInvoice = (id: string) =>
  neotmsApi<{ id: string }>(`/api/v0/invoices/${encodeURIComponent(id)}`, { method: 'DELETE' })

/* -------------------------------------------------------------------------- */
/* 리포트                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * 매출·원가·마진 집계.
 *
 * `from`·`to`·`groupBy` 가 모두 필수인 것은 서버 스키마가 강제한 것이고, 그 이유가 이 시스템의
 * 설계와 직결된다 — 레거시의 가장 느린 화면이 기간 제한 없이 전체를 집계하던 이 화면이었다.
 * 기간을 묶으면 롤업 테이블의 인덱스 스캔이 되고, 묶지 않으면 전체 스캔이 된다.
 */
export const fetchReportSummary = (query: ReportQuery, signal?: AbortSignal) =>
  neotmsApi<ReportResult>('/api/v0/reports/summary', { query: { ...query }, signal })

export const fetchWorkload = (
  range: { from?: string; to?: string } = {},
  signal?: AbortSignal,
) => neotmsApi<WorkloadCounts>('/api/v0/reports/workload', { query: { ...range }, signal })

/* -------------------------------------------------------------------------- */
/* 대시보드                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * 내 프로젝트 현황 한 장.
 *
 * `role` 이 **경로**에 들어간다. 한동안 `?as=` 였고, 두 화면이 메뉴 권한을 하나씩 갖게 되면서
 * 옮겼다 — 서버는 권한을 경로마다 선언하므로(라우트 표), 질의 문자열에 따라 달라지는 게이트는
 * 그 표에 적을 수가 없다. 그래서 `/api/v0/dashboard/sales` 와 `/api/v0/dashboard/pm` 이다.
 *
 * 기본값도 두지 않는다. 영업과 PM 을 겸하는 사람에게 두 응답은 같은 제목 아래의 **다른 숫자**
 * 이고, 기본값이 있으면 어느 쪽을 보고 있는지 알 방법이 없다. 화면은 경로로 역할을 이미 알고
 * 있으므로 모르는 채로 부르는 경우가 없다.
 *
 * 리포트와 달리 기간 인자가 없다. 기간은 리포트에서 집계 비용을 묶는 장치이고, 여기서는 '내
 * 프로젝트' 라는 소유 조건이 같은 일을 한다(`ix_prj_mgr`·`ix_prj_pm`).
 */
export const fetchDashboard = (role: DashboardRole, signal?: AbortSignal) =>
  neotmsApi<DashboardSummary>(`/api/v0/dashboard/${role}`, { signal })

/**
 * The people who may be named in one of a project's two assignee seats.
 *
 * `anyStaff` on the server - any usable staff row may read it - because the project form cannot be
 * filled in without it. The answer is short and changes rarely, so the query hook caches it for
 * longer than a list screen would.
 */
export const fetchAssignableStaff = (attribute: AssignableAttribute, signal?: AbortSignal) =>
  neotmsApi<AssignableStaffView>('/api/v0/staff/assignable', {
    query: { attribute },
    signal,
  })

/**
 * The sales manager asks a rejected project's PM to look at it again.
 *
 * Only from REJECTED, and only by that project's own sales manager: the server refuses an accepted one,
 * because resetting it would withdraw the PM's acceptance from the other side. Reassigning the PM
 * is the supported way to take a project off somebody.
 */
export const requestProjectAcceptanceAgain = (id: string) =>
  neotmsApi<ProjectRow>(`/api/v0/projects/${encodeURIComponent(id)}/acceptance/again`, {
    method: 'POST',
  })
