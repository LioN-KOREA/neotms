/**
 * API 가 주고받는 형태.
 *
 * ## 백엔드 타입의 사본이다
 *
 * lambdas/neotms/nodejs/neotms/*&#47;*.dbops.ts 의 `*Row` 타입과 필드가 1:1로 대응한다. 공유
 * 패키지로 묶지 않은 이유는 빌드 구조다 — Lambda 는 CommonJS tsconfig 로, 콘솔은 bundler
 * moduleResolution 으로 컴파일되고, 둘을 하나의 프로젝트 참조로 묶으면 둘 중 하나는 자기
 * 설정이 아닌 설정으로 빌드된다. MVP 단계에서 그 복잡도를 지불할 이유가 없다.
 *
 * 대신 **사본이라는 사실을 아는 상태로** 둔다. 필드가 어긋나면 `tsc` 는 아무 말도 하지 않고
 * (서버가 보내는 JSON 은 런타임 값이다) 화면에 `undefined` 가 뜬다. 필드를 추가할 때는 양쪽을
 * 같이 고쳐야 한다.
 *
 * ## 금액과 물량은 모두 string 이다
 *
 * `number` 가 아닌 것은 타이포가 아니다. PostgreSQL 의 `numeric` 을 JS number 로 받으면 2^53
 * 이상에서 정밀도가 사라지고, 0.1+0.2 가 0.30000000000000004 가 된다. 돈을 다루는 컬럼은
 * 전부 10진 문자열로 오고, 계산은 서버가 한다(shared/utils/money.ts 주석 참고).
 */

/* -------------------------------------------------------------------------- */
/* 공통                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 목록 응답. `total` 이 없는 것은 누락이 아니다.
 *
 * 키셋 페이지네이션을 쓰므로 전체 건수를 세려면 매 페이지마다 `COUNT(*)` 를 한 번 더 돌려야
 * 한다. 수십만 행에서 그 쿼리가 목록 쿼리보다 비싸고, DB 가 용량 고정인 소형 인스턴스이므로
 * 그 비용이 그대로 응답 시간이 된다. 화면은 "1/37 페이지" 대신 '더 보기' 를 쓴다.
 */
export interface ListPage<T> {
  items: T[]
  /** 다음 페이지 커서. 없으면 마지막 페이지다. */
  cursor?: string
}

/** 목록 공통 질의 파라미터. */
export interface ListQuery {
  limit?: number
  cursor?: string | null
  /** 정렬 키. 엔티티마다 허용 목록이 다르다(서버의 *_SORTS). */
  sort?: string
  dir?: 'asc' | 'desc'
  /** 검색어. 서버가 PGroonga 색인으로 부분일치 검색한다 — 두 글자 한국어도 걸린다. */
  q?: string
}

/* -------------------------------------------------------------------------- */
/* 내 정보 / 권한                                                              */
/* -------------------------------------------------------------------------- */

/**
 * One menu, for navigation only.
 *
 * It used to carry five action flags per menu. Rights are a flat list of permission names now,
 * sent once on the profile - so a menu says where a screen sits and nothing about whether it can
 * be used, and there is no second answer that could disagree with the first.
 */
export interface MenuGrant {
  menuId: string
  name: string
  parent: string | null
  depth: number
  url: string | null
  ordNo: number | null
}

/**
 * 이 계정이 NEOTMS 안에서 어디까지 와 있는지. 화면이 셋으로 갈린다.
 *
 *   * `unregistered` — LPX 계정은 확인됐지만 `staff` 행이 없다. 회원가입 폼을 보여준다.
 *   * `pending`      — `staff` 행은 있고 역할이 아직 없다. 승인 대기 안내를 보여준다.
 *   * `active`       — 역할이 배정됐다. 애플리케이션을 보여준다.
 *
 * 비활성 계정(`active = false`)은 여기 없다. 서버가 403 으로 거절하므로 이 타입에 담길 일이
 * 없고, 담겨서도 안 된다 — 관리자가 끈 계정에 회원가입 폼을 주면 새 `mgr_id` 로 다시 들어올 수
 * 있다.
 */
export type RegistrationStatus = 'unregistered' | 'pending' | 'active'

/**
 * 회원가입 폼의 초기값. LPX `/userInfo` 에서 그대로 온다.
 *
 * 세 상태 모두에서 내려온다. 대기 화면에서도 폼으로 돌아갈 수 있어야 하기 때문이다 — 기다리는
 * 동안 사람이 고치는 것은 대개 자기 이름이다.
 *
 * null 이 아니라 빈 문자열인 이유: 이 값들은 곧바로 `<input value={...}>` 에 들어가고,
 * `value={null}` 은 React 의 입력을 제어 불가 상태로 만든다.
 */
export interface ProfilePrefill {
  name: string
  email: string
}

/**
 * `/api/v0/me`. 로그인 후 한 번 읽고, 화면 구성 전체의 기준이 된다.
 *
 * 메뉴를 숨기는 것은 편의일 뿐 보안 장치가 아니다. 모든 API 는 서버에서 같은 권한을 다시
 * 확인한다(NeotmsAuthGuard). 숨겨진 메뉴의 URL 을 직접 입력해도 403 이 온다.
 *
 * ## `registration` 이 판별자이고, `staff` 행에서 읽는 값은 전부 선택적이다
 *
 * 아직 등록되지 않은 계정에는 `staffId` 도 `mgrId` 도 **없다**. `''` 같은 가짜 값을 채워
 * 보내지 않는 쪽을 택했다 — `staffId: ''` 는 id 처럼 보이는 id 아닌 값이고, 그게
 * `created_by` 비교로 흘러 들어가면 "아무것도 내 것이 아니다" 로 조용히 틀린다. 없으면 쓰는
 * 쪽이 없음을 처리하게 된다.
 *
 * `menus`, `permissions` and `attributes` are the exceptions: always present, `[]` before
 * approval. No role therefore no grants is the honest answer, and a field that is always there
 * means the permission helper needs no special case to fail closed - an empty list refuses
 * everything by itself.
 */
export interface ProfileView {
  registration: RegistrationStatus
  prefill: ProfilePrefill
  /** OIDC subject. 등록 전에도 아는 유일한 식별자. */
  sub: string
  /**
   * Whether submitting the sign-up form will be approved on the spot. Sent only with
   * `'unregistered'`.
   *
   * True for an account holding the LPX bootstrap authority (`lpx.admin.access`). It is sent
   * because the form's wording has to change: without it the form promises that an administrator
   * will review the request, and the person is inside the application a second later. One of those
   * two sentences is false.
   *
   * A LABEL, not a capability. Approval is decided again on the server when the form is submitted,
   * from the authority list on the verified token, so a client that sets this on itself gains
   * nothing but a wrong sentence.
   */
  bootstrapAdmin?: boolean
  staffId?: string
  /** 레거시 `MGR_ID`. 동료와 옛 문서가 쓰는 식별자라서 화면에 보여준다. */
  mgrId?: string
  name?: string
  email?: string
  /** 내 정보 (팀장님 2026-12-09) — 팀·직위는 시스템관리자가 사용자 관리에서 정한다. */
  nameEng?: string | null
  phone?: string | null
  team?: string | null
  position?: string | null
  corpCode?: string | null
  roleCode?: string | null
  roleName?: string | null
  /**
   * 모든 행을 볼 수 있는지. false 면 서버가 쿼리에 범위 조건을 붙인다.
   *
   * 화면에서 이 값으로 행을 걸러내지 않는다 — 걸러낼 행이 애초에 오지 않는다. 이 값은
   * "이 목록이 전체인가, 내 담당분인가" 를 **설명하기 위해서만** 쓴다. 그 설명이 없으면
   * 담당자는 자기가 보는 숫자가 회사 전체 숫자라고 착각한다.
   */
  seesEveryRow?: boolean
  menus: MenuGrant[]
  /**
   * The permission names this account holds.
   *
   * A superuser is sent the WHOLE list rather than a flag, so the console never has to implement
   * the override rule a second time - what arrives is what they can actually do.
   */
  permissions: string[]
  /**
   * What this person may be named as: NEOTMS_USER_ATTRIBUTE_PM, _SALES_MANAGER, _SUPERUSER.
   *
   * Not a right over any screen. The project form reads it to explain why somebody's own name is
   * missing from the 담당PM picker instead of leaving them to guess.
   */
  attributes: string[]
  /** 계정 전환 중이면 진짜 시스템관리자 (팀장님 2026-12-08). 이때 나머지 칸은 전환한 사람의 것이다. */
  actingAs?: { staffId: string; name: string }
  /** 계정 전환을 서버가 거절한 까닭. */
  actAsRefused?: string
  /** [계정 전환]·[계정 복귀] 단추를 보일까 (진짜 사람이 시스템관리자). */
  mayActAs?: boolean
}

/**
 * `POST /api/v0/registration` 의 본문. 서버의 `SelfProfileSchema` 와 같다.
 *
 * 여기 **없는** 것이 중요하다: `roleId`, `viewScope`, `active`, `mgrId`, `corpCode`, `lpxSub`.
 * 앞의 셋은 권한 체계이고 뒤의 셋은 신원이다. 여섯 중 하나라도 보낼 수 있는 폼이면, 쿠키를
 * 고쳐 역할을 바꿀 수 있었던 레거시의 구멍을 예의만 갖춰 다시 만드는 셈이 된다.
 *
 * 이름이 필수인 이유는 서버 주석과 같다 — `mgr_name` 은 발주서와 청구서에 찍히는 담당자이고,
 * 비어 있으면 쓸 수 없는 문서가 된다.
 */
export interface SelfProfileInput {
  name: string
  nameEng?: string | null
  email?: string | null
  phone?: string | null
  position?: string | null
}

/* -------------------------------------------------------------------------- */
/* 코드 (sys_code)                                                             */
/* -------------------------------------------------------------------------- */

/**
 * `sys_code` 한 행. 분야·작업 종류·단가 단위·언어·사용 프로그램이 모두 이 테이블에 있다.
 *
 * 스키마 전체에서 22개 컬럼이 `sys_code (code)` 를 `ON DELETE RESTRICT` 로 참조한다. 그래서
 * **`code` 는 바꿀 수 없다** — 수정 화면은 이름(`codeName`)만 고치고, 잘못 만든 코드는
 * 비활성화하고 새로 만든다. 자세한 이유는 NeotmsCode.dbops.ts 의 파일 주석에 있다.
 */
export interface CodeRow {
  id: string
  /** FK 대상값. 실제로 업무 테이블에 저장되는 문자열이고, 생성 후 변경 불가다. */
  code: string
  codeName: string | null
  codeEngName: string | null
  /** 상위 도메인의 `code`. null 이면 이 행 자체가 도메인이다. */
  codeParent: string | null
  ordNo: number | null
  active: boolean
}

/** `GET /api/v0/codes` 와 `GET /api/v0/admin/codes` 의 응답. 커서가 없다 — 전체를 한 번에 준다. */
export interface CodeListView {
  items: CodeRow[]
}

export interface CodeInput {
  code: string
  codeName?: string | null
  codeEngName?: string | null
  codeParent?: string | null
  ordNo?: number | null
  active?: boolean
}

/** 수정 입력. `code` 가 없는 것이 핵심이다 — 위 `CodeRow.code` 주석 참고. */
export type CodeUpdateInput = Partial<Omit<CodeInput, 'code'>>

/* -------------------------------------------------------------------------- */
/* 환율 (fx_rate_latest)                                                       */
/* -------------------------------------------------------------------------- */

/**
 * 통화 하나의 최신 고시 환율. `sys_code` 와 함께 `anyStaff` 로 열려 있는 둘뿐인 읽기다.
 *
 * ## 화면이 환율을 직접 받는 이유
 *
 * **리포트에 집계되는 금액은 전부 서버가 SQL 에서 환산한다**(`fx_rate_latest` 조인). 그런데도
 * 클라이언트가 환율을 받는 이유는 버튼 하나 때문이다 — '원화로 환산' 은 서버에 "이게 얼마냐" 를
 * 묻는 것이 아니라 **행을 다시 쓴다**(`coinCode` → KRW, 합계 → 환산액, `coinRate` → 1). 사용자가
 * 그 숫자를 **확정하기 전에 봐야** 하고, 폼은 금액을 입력하는 동안 원화 환산 합계를 실시간으로
 * 미리 보여준다. 둘 다 저장된 행에 대한 질의로는 답할 수 없는 값이다.
 */
export interface FxRateRow {
  /** ISO 4217 세 글자. `JobRow.coinCode` 와 정확히 같은 값이다. */
  currencyCode: string
  /**
   * 1 단위당 원화. 10진 문자열.
   *
   * `number` 가 아닌 이유는 이 파일 머리말과 같다 — 게다가 환율은 시스템에서 유일하게 **합계에
   * 곱해지는** 값이라, 정밀도 손실이 금액에 그대로 증폭된다. 쓰는 곳에서 파싱한다.
   *
   * JPY 도 1엔당 값이다. 고시 원문은 100엔당이지만 수집기가 나누어 넣으므로, 어떤 통화가 100
   * 단위로 고시되는지를 화면이 알 필요가 없다.
   */
  rate: string
  /**
   * 이 고시가 적용되는 영업일(KST).
   *
   * **화면에 반드시 같이 보여준다.** 뷰는 의도적으로 기간 제한이 없어서(db/014_fx_rates.sql),
   * 수집기가 조용히 죽으면 "환율 없음" 이 아니라 **오래된 환율**이 나온다. 그것이 안전한 유일한
   * 이유가 날짜가 금액 옆에 보인다는 점이다.
   */
  effectiveDate: string | null
  /** `'koreaexim'`, 또는 운영자가 직접 넣은 행이면 `'manual'`. */
  source: string | null
}

/**
 * `GET /api/v0/fx-rates` 의 응답. 커서가 없다 — 통화는 많아도 다섯 개다.
 *
 * **빈 배열은 오류가 아니라 정상 응답이다.** 수집기가 한 번도 성공하지 못했으면 비어 있고,
 * 수집 대상이 아닌 통화는 영구히 없다. 두 경우 모두 화면의 올바른 반응은 에러를 띄우는 것이
 * 아니라 **그 통화의 환산 버튼을 비활성화**하는 것이다 — 사용자는 원래 통화로 금액을 기록할 수
 * 있고, 열린 포지션 모델이 정확히 그것을 위해 있다.
 */
export interface FxRateListView {
  items: FxRateRow[]
}

/* -------------------------------------------------------------------------- */
/* 직원·역할 (staff, sys_role) — 사용자 관리                                    */
/* -------------------------------------------------------------------------- */

/**
 * `staff` 한 행, 관리자 화면용.
 *
 * `roleId` 와 `viewScope` 두 칸이 이 앱의 모든 권한을 결정한다 — `roleId` 는 `sys_role_auth` 를
 * 거쳐 메뉴 x 동작 행렬이 되고, `viewScope` 는 "내 행만" 과 "전부" 를 가른다. 그래서 이 두 칸을
 * 쓰는 화면은 하나뿐이고, 서버에도 쓰는 문장이 하나뿐이다(NeotmsStaffAdmin.dbops.ts).
 */
export interface StaffRow {
  id: string
  /** 레거시 `MGR_ID`. 이 사람이 만든 모든 행의 `created_by` 에 남아 있어서 바꿀 수 없다. */
  mgrId: string
  name: string | null
  nameEng: string | null
  email: string | null
  phone: string | null
  /** 직위 — 매니저·파트장·팀장·이사·대표 (팀장님 2026-12-08). 옛 값('PM' 등)이 남아 있을 수 있다. */
  position: string | null
  /** 팀 (db/033). */
  team?: string | null
  /** null 이면 역할 미배정 — 가입 요청 상태다. 로그인은 되지만 아무것도 할 수 없다. */
  roleId: string | null
  roleCode: string | null
  roleName: string | null
  viewScope: string | null
  active: boolean
  /**
   * LPX 신원이 붙어 있는지.
   *
   * `lpx_sub` 자체는 서버가 **내려주지 않는다**(다른 사람 계정의 식별 토큰이고, 화면에 쓸 일이
   * 없다). 화면에 필요한 것은 이 불린뿐이다 — false 면 ETL 로 들어왔고 아직 아무도 그 계정으로
   * 로그인하지 않은 행이라는 뜻이고, 그래서 역할은 있는데 연락처가 비어 있을 수 있다.
   */
  linked: boolean
  /**
   * What this person may BE named as — 담당영업, 담당PM — plus the superuser override.
   *
   * `NEOTMS_USER_ATTRIBUTE_*` names, from `staff_attribute`. Per person rather than per role,
   * because "may be named as the PM of a project" is a fact about an individual: two people
   * holding the same role can differ on it.
   *
   * Nothing here lets its holder open a screen. That is the role's job, and keeping the two apart
   * is why there are two tables and two endpoints.
   */
  attributes: string[]
  createdAt: string | null
}

export interface StaffListView {
  items: StaffRow[]
}

/** 배정할 수 있는 역할. `sys_role.active = true` 인 것만 내려온다. */
export interface RoleOption {
  id: string
  roleCode: string
  roleName: string | null
}

export interface RoleListView {
  items: RoleOption[]
}

/**
 * One role as the 역할 관리 screen sees it: with its grants, and with how many people hold it.
 *
 * Richer than `RoleOption`, which is the assignment dropdown's shape, and read from a different
 * endpoint for a different audience — `GET /api/v0/admin/role-grants`, superuser only.
 */
/**
 * 목록 화면의 검색창이 제안할, 그 사람이 최근에 쓴 검색어.
 *
 * `scope` 는 그 화면의 **라우트 경로**다('projects', 'payment/invoices'). 이름 체계를 둘로 두지
 * 않기 위한 선택이고, 서버의 `RECENT_SEARCH_SCOPES` 와 DB 의 CHECK 가 같은 일곱 값을 쓴다.
 *
 * 이 앱에서 **한 사람에게만 속하는 유일한 데이터**다. 다른 모든 목록은 열람 범위가 '내 것' 과
 * '전체' 를 가르지만, 이건 전체가 없다 — 남의 검색어를 읽는 요청 모양이 서버에 존재하지 않는다.
 */
/** 원본 문서가 될 수 있는 형식. 서버의 `PO_ORIGINAL_FORMATS` 와 같은 값이어야 한다. */
export const PO_ORIGINAL_FORMATS = ['PDF', 'PPT', 'WORD', 'HWP', 'OTHERS'] as const
/** 작업파일이 될 수 있는 형식. 위와 같되 Trados 패키지가 추가된다. */
export const PO_WORKSPACE_FORMATS = ['SDLPPX', 'PDF', 'PPT', 'WORD', 'HWP', 'OTHERS'] as const

export type PoOriginalFormat = (typeof PO_ORIGINAL_FORMATS)[number]
export type PoWorkspaceFormat = (typeof PO_WORKSPACE_FORMATS)[number]

/** 화면에 쓰는 이름. 코드 쪽은 영문이고, 보이는 쪽만 한국어다. */
export const PO_FORMAT_LABELS: Record<string, string> = {
  PDF: 'PDF',
  PPT: 'PPT',
  WORD: 'WORD',
  HWP: 'HWP',
  SDLPPX: 'sdlppx',
  OTHERS: '기타',
}

/** 파일 하나를 S3 에 올리기 전에 서버에 등록한다. */
export interface AttachmentUploadInput {
  poId: string
  fileName: string
  contentType: string
  sizeBytes: number
}

export interface AttachmentUpload {
  /** 여기로 PUT 한다. 15분 뒤 만료된다. */
  uploadUrl: string
  /** 메일을 보낼 때 서버에 넘기는 값. 화면은 S3 키를 보지 않는다. */
  token: string
  fileName: string
}

/**
 * 의뢰메일 (팀장님 2026-12-01): 같은 번역가의 PO 여럿을 한 통으로. 제목·본문은 편집창에서 고친 그대로.
 * 첨부 링크는 서버가 본문의 `<!--neotms-attachments-->` 자리에 넣는다.
 */
export interface PoRequestMailInput {
  /** 이 메일이 다루는 PO 전부 (주소의 PO 포함). */
  poIds: string[]
  subject: string
  html: string
  recipients: string[]
  cc: string[]
  bcc: string[]
  /** URL 이 아니라 토큰이다. 링크는 서버가 만든다. */
  attachments: string[]
  /** 선택이다. 비우면 내 정보에 저장한 계정으로 보낸다 — `HandoverMailInput` 의 같은 필드 참고. */
  hiworksId?: string
  hiworksPassword?: string
}

/**
 * 발주 요청 메일 **접수** 응답(202). 보냈다는 뜻이 아니다.
 *
 * 첨부가 하이웍스로 올라가면서 발송이 요청 경로를 떠났다 — 100MB 파일 다섯 개면 몇 분이고,
 * API Gateway 는 30초에 끊는다. 그래서 서버는 검증·로그인·큐 적재까지만 하고 202 를 돌려주며,
 * 실제 결과는 알림(`mail_sent` / `mail_failed`)으로 온다.
 *
 * `queued` 가 타입에 있는 이유는 화면이 "보냈습니다" 와 "요청했습니다" 를 구분해야 하기
 * 때문이다. 구분할 수 없는 응답 모양이 곧 사실과 다른 문구로 이어진다.
 */
export interface PoRequestMailSent {
  subject: string
  recipient: string
  attachments: number
  poCodes: string[]
  queued: true
}

/** `/api/v0/me/mail-signature` — 메일 서명에 쓰는 내 정보. 영문 이름만 내가 고친다. */
export interface MailSignatureView {
  name: string | null
  nameEng: string | null
  position: string | null
  phone: string | null
  email: string | null
  /** L10N 역할 — 고정 L10N 서명만 (팀장님 2026-12-17). */
  l10n?: boolean
}

export interface RecentSearchRow {
  scope: string
  /** 최신순, 최대 5개. */
  terms: string[]
}

export interface RecentSearchView {
  items: RecentSearchRow[]
}

export interface RecentSearchRecordInput {
  scope: string
  term: string
}

/* -------------------------------------------------------------------------- */
/* 내 정보 — Hiworks 계정 (db/013)                                             */
/* -------------------------------------------------------------------------- */

/**
 * 저장된 Hiworks 계정의 **상태**. 비밀번호도, 전체 아이디도 들어 있지 않다.
 *
 * `hiworksIdHint` 는 서버가 저장할 때 만든 가린 아이디(`ab***@lionkorea.co.kr`)다. 전체 아이디를
 * 돌려주려면 매번 복호화해야 하고, 그러면 설정 화면을 여는 것만으로 KMS 호출이 생긴다 — 어느
 * 계정인지 알아보는 데는 가린 형태로 충분하다.
 */
export interface HiworksCredentialView {
  /**
   * 이 시스템에 저장 기능이 설정되어 있는지(KMS 키가 있는지).
   *
   * false 는 고장이 아니라 설정이 없는 상태다. 화면은 폼을 보여 주는 대신 그 사실을 적고,
   * 메일은 전처럼 보낼 때마다 계정을 묻는다.
   */
  vaultConfigured: boolean
  registered: boolean
  /** 가린 아이디. 저장된 계정이 없으면 null. */
  hiworksIdHint: string | null
  createdAt: string | null
  updatedAt: string | null
}

/* -------------------------------------------------------------------------- */
/* 내 Hiworks 메일함 — 스레드로 답장 보내기 (2026-12-02)                        */
/* -------------------------------------------------------------------------- */
//
// **저장된 계정이 있을 때만** 쓸 수 있다. 서버가 그렇게 막고 있고, 화면은 애초에 버튼을 숨긴다 —
// 직접 입력한 계정으로 보내는 중이라면 읽히는 메일함과 보내는 계정이 달라지고, 그러면 모르는
// 사람의 메일을 인용한 답장이 나간다.

/** 목록 한 줄. 서버가 스팸 점수·발신 IP 같은 것은 내려주지 않는다 — 고를 때 쓸 것이 아니다. */
export interface HiworksMailRow {
  /** 문자열이다. URL 에 들어가고, 식별자는 계산할 수 있는 수가 아니다. */
  mailNo: string
  subject: string
  sender: string
  recipients: string[]
  cc: string[]
  receivedAt: string
  hasAttachments: boolean
  isNew: boolean
}

export interface HiworksMailListView {
  total: number
  offset: number
  limit: number
  items: HiworksMailRow[]
}

/**
 * 고른 메일 하나를 **답장으로** 쓰기 위한 모든 것.
 *
 * 받는 사람과 제목을 서버가 계산한다. 규칙이기 때문이다 — 내가 보낸 메일(b0 는 전체 메일함이라
 * 보낸 메일도 들어 있다)에 답장할 때는 원래 받는 사람을 그대로 써야 하고, 이미 `RE:` 가 붙은
 * 제목에 또 붙이지 않아야 한다. 화면에서 다시 구현하면 답이 두 개가 된다.
 */
export interface HiworksMailReplyView {
  mailNo: string
  subject: string
  /** 보낼 제목. `RE: ` 가 붙는다 — Hiworks API 에 `In-Reply-To` 가 없어서 제목이 유일한 단서다. */
  replySubject: string
  to: string[]
  cc: string[]
  /** 원문. 서버가 이미 감싼 HTML 이다(`WRAP_ORIGINAL_EMAIL`). 화면은 만들지 않고 그대로 붙인다. */
  quotedHtml: string
  receivedAt: string
}

/* -------------------------------------------------------------------------- */
/* 품의 올리기 — 지출결의서 (2026-12-10)                                        */
/* -------------------------------------------------------------------------- */
//
// 메일 스레드 기능과 같은 조건이다: **내 정보에 계정을 저장한 사람만** 쓸 수 있다. 결재는 내
// 이름으로 올라가므로, 직접 입력한 계정으로 올리면 올린 사람과 결재선에 찍히는 사람이 달라진다.

/** 결재선에 세울 수 있는 사람. 사실상 회사의 정직원 전체다. */
export interface DocumentApprover {
  userId: string
  userName: string
  /** 부서명. 동명이인을 가려내는 유일한 단서라서 목록에 같이 보여 준다. */
  groupName: string
  userPosition: string
}

/** 결재 역할. 순서는 결재가 도는 순서다. */
export type ApprovalRole = 'approver' | 'consent' | 'financial' | 'cc'

export const APPROVAL_ROLE_LABEL: Record<ApprovalRole, string> = {
  approver: '결재자',
  consent: '합의',
  financial: '재무합의',
  cc: '참조',
}

/** 한 PO 에 대한 자유 입력. 적요는 비어 있는 채로 시작하고, 비고는 PO 코드로 시작한다. */
export interface ExpenseDocumentLineInput {
  poId: string
  summary?: string
  remark?: string
}

export interface ExpenseDocumentInput {
  /** 품의 제목. 결재 목록에 보이는 이름이라 빈 제목은 서버가 거절한다. */
  title: string
  poIds: string[]
  lines: ExpenseDocumentLineInput[]
  approvers: { userId: string; role: ApprovalRole }[]
  /**
   * 첨부파일 토큰 (팀장님 2026-12-16). S3 에 먼저 올리고 받은 토큰만 보낸다 — 화면은 S3 키도
   * 링크도 만들지 않는다. 어떤 파일을 이 품의가 달 수 있는지는 서버가 정한다.
   */
  attachmentTokens?: string[]
}

export interface ExpenseDocumentPosted {
  documentNo: number
  poCodes: string[]
  /** 원화 합계, 천 단위 구분 포함. 화면이 다시 계산하지 않도록 서버가 문자열로 준다. */
  total: string
}

export interface HiworksCredentialSaveInput {
  hiworksId: string
  hiworksPassword: string
}

/** `term` 이 없으면 그 화면의 검색어 **전체**를 지운다. */
export interface RecentSearchForgetInput {
  scope: string
  term?: string | null
}

export interface RoleAdminRow {
  id: string
  /**
   * The internal identifier. Minted by the server (`ROLE_` plus a UUID), and not editable.
   *
   * Not editable because things resolve a role BY this value: the two bootstrap functions look up
   * the role to give an administrator, the seed re-asserts grants `ON CONFLICT (role_code)`, and
   * `sys_role_grant_all_permissions(text)` takes one as its argument. The human-readable label is
   * `roleName`, and that can be changed.
   *
   * Only the RESERVED codes mean anything - `NEOTMS_SYSADMIN` and the ones the ETL carried over
   * from legacy. A code minted for a new role means nothing at all.
   */
  roleCode: string
  roleName: string | null
  active: boolean
  /** `NEOTMS_PERMISSION_*` names this role grants, sorted. */
  permissions: string[]
  /** Administrable holders: `deleted = false`, matching what the 사용자 관리 screen lists. */
  staffCount: number
  /**
   * Every staff row pointing at this role, removed ones included — the number that decides whether
   * it can be deleted.
   *
   * Different from `staffCount` and that difference is the confusing case: `staff.role_id` is
   * `ON DELETE RESTRICT` and a removed staff row is still a row, so a role held only by leavers
   * shows 0 above and still refuses to delete.
   */
  holders: number
}

export interface RoleAdminListView {
  items: RoleAdminRow[]
}

/**
 * Creating a role. **There is no `roleCode` field.**
 *
 * The server mints it (`newRoleCode()`). Asking a person for a surrogate key made a box whose
 * rules they had no reason to know: a Korean label is refused by the shape rule, which reads as the
 * form being broken, and a plausible English one typed in a hurry is PERMANENT, because nothing
 * here can rename a code.
 *
 * `roleName` is therefore required. It is now the only thing that tells two roles apart on screen,
 * and a nameless role shows as a line of hexadecimal in the assignment dropdown.
 */
export interface RoleCreateInput {
  roleName: string
  active?: boolean
}

/** `roleCode` is absent - see `RoleAdminRow.roleCode`. The name may be changed, never blanked. */
export interface RoleUpdateInput {
  roleName?: string
  active?: boolean
}

/**
 * The COMPLETE set, not a change list.
 *
 * A replace, so that two administrators editing one role in two tabs produce one of their
 * intentions rather than the union of both. An empty array is valid and means the role grants
 * nothing.
 */
export interface RolePermissionsInput {
  permissions: string[]
}

/** The complete attribute set, same replace-the-set shape as `RolePermissionsInput`. */
export interface StaffAttributesInput {
  attributes: string[]
}

/**
 * 관리자가 쓸 수 있는 세 칸. **이 타입이 곧 권한 경계다.**
 *
 * 이름·메일·전화·직급이 없는 것은 의도다 — 그건 본인이 자기 프로필에서 관리하고, 역할을
 * 배정하는 관리자가 남의 전화번호를 고칠 이유는 없다. `mgrId`·`lpxSub` 가 없는 것은 그게
 * 신원이기 때문이다.
 *
 * `roleId: null` 은 "역할 회수" 이고, 키를 생략하는 것과 다르다 — 생략은 "건드리지 않음" 이다.
 */
export interface StaffUpdateInput {
  roleId?: string | null
  /*
   * `viewScope` 는 여기 없다. 행 단위 열람 제한을 쓰지 않으므로(서버의 `NeotmsAuthGuard`)
   * 서버 스키마에서도 빠졌고, 보내면 400 이다 — 조용히 무시되는 것보다 낫다.
   */
  active?: boolean
  /** 팀 (db/033, 팀장님 2026-12-08). 빈 값 = 지움. */
  team?: string | null
  /** 직위 — STAFF_POSITIONS 중 하나. IMC 시트의 '팀장 이상' 권한을 정하므로 관리자만 바꾼다. */
  position?: string | null
  /** 이름·영문 이름·이메일·전화 — 시스템관리자만 (팀장님 2026-12-09, 사용자 관리 [수정]). */
  name?: string
  nameEng?: string | null
  email?: string | null
  phone?: string | null
}

/** 직위 — 낮은 것부터 (팀장님 2026-12-08). 서버 neotms.schemas.ts 의 STAFF_POSITIONS 와 같다. */
export const STAFF_POSITIONS = ['매니저', '파트장', '팀장', '이사', '대표'] as const

/* -------------------------------------------------------------------------- */
/* 고객사                                                                      */
/* -------------------------------------------------------------------------- */

export interface CustomerRow {
  id: string
  cusCode: string
  cusName: string | null
  cusEmail: string | null
  cusPhone: string | null
  cusZip: string | null
  cusAddr: string | null
  cusNation: string | null
  /** 기본 통화. */
  cusCoin: string | null
  /**
   * 사용 프로그램(UPRO) — **등급이 아니다.** 이 주석은 한때 "등급/단가 밴드"라고 적혀 있었고,
   * 그것은 틀린 설명이었다. 고객사가 주로 쓰는 번역 프로그램(Trados 등)을 가리키는
   * `sys_code` 'UPRO' 도메인의 코드값이다.
   *
   * **읽기 전용이다.** 모든 고객사가 번역을 발주하는 것은 아니므로 등록 화면에서 묻지 않고,
   * `CustomerInput` 에도 없다. 그래도 타입에 남겨 두는 이유는 ETL 이 레거시 `CUS_UPRO` 를
   * 이 컬럼에 적재하고, 그 값이 화면에서 보이지 않는 것과 타입에서 사라지는 것은 다르기 때문이다.
   * 번역가의 `TranslatorRow.tranUpro` 는 계속 입력받는다 — 배포 대상을 고르는 데 필요하다.
   */
  cusUpro: string | null
  /** 최소 수주 금액. 10진 문자열(`numeric(18,2)`), 통화는 `cusCoin`. */
  cusMincost: string | null
  /** 주요 분야. `sys_code` 참조 코드값. */
  cusField: string | null
  active: boolean
  createdAt: string | null
  updatedAt: string | null
  /** 거래 중인 담당자들 (팀장님 2026-12-02, db/021). 없으면 빈 배열. 옛 서버 응답엔 없을 수 있다. */
  contacts?: CustomerContact[]
}

/** 고객사 담당자 (레거시 CUSTB_MGR). 이름·이메일은 화면에서 필수. */
export interface CustomerContact {
  /** 저장된 담당자의 id. 새로 추가한 줄은 null. */
  id: string | null
  name: string | null
  dept: string | null
  position: string | null
  phone: string | null
  mobile: string | null
  email: string | null
  note: string | null
}

export interface CustomerInput {
  /** 유일한 필수 항목. 코드(`cusCode`)는 서버가 시퀀스로 발급한다. */
  cusName: string
  cusEmail?: string | null
  cusPhone?: string | null
  cusZip?: string | null
  cusAddr?: string | null
  cusNation?: string | null
  cusCoin?: string | null
  // cusUpro 는 여기에 없다. 서버의 CUSTOMER_FIELDS 에서도 빠졌으므로 보내도 조용히 버려진다.
  // 폼에서 묻지 않는 값을 입력 타입에 남겨 두면, 빈 문자열로 저장을 덮어쓰는 코드가 다시 생긴다.
  cusMincost?: string | null
  /** 주요 분야. `sys_code` 'FIELD' 도메인의 코드값 — 드롭다운에서 고른다. */
  cusField?: string | null
  active?: boolean | null
  /** 담당자 목록 전체 — 보내면 "이제 이 목록이다". 빠진 담당자는 서버가 '사용 안 함' 으로 둔다. */
  contacts?: CustomerContact[]
}

/* -------------------------------------------------------------------------- */
/* 번역가                                                                      */
/* -------------------------------------------------------------------------- */

export interface TranslatorRow {
  id: string
  tranCode: string
  tranName: string | null
  tranPhone: string | null
  tranEmail: string | null
  /** 중복 등록 메모. 레거시 컬럼을 그대로 유지한다. */
  tranDup: string | null
  tranMsg: string | null
  tranWorkCon: string | null
  /** CAT 툴 사용 여부. */
  tranCatUse: boolean
  tranCalc: string | null
  /**
   * 사용 프로그램(UPRO). `sys_code` 'UPRO' 도메인의 코드값 — 등급이 아니다.
   *
   * 고객사의 `cusUpro` 와 달리 이 값은 계속 입력받는다. Trados 패키지를 Trados 를 쓰지 않는
   * 번역가에게 보내면 그대로 되돌아오므로, 배포 대상을 고를 때 실제로 쓰이는 값이다.
   */
  tranUpro: string | null
  /** 가능 분야. `sys_code` 참조 코드값. */
  tranField: string | null
  /** 불가 분야. `sys_code` 참조 코드값. */
  tranUnfield: string | null
  tranCoin: string | null
  /**
   * 지급 방법 — **어떻게** 보내는가. 계좌이체 / Paypal / 직접 적은 글 (팀장님 2026-12-17).
   *
   * 코드가 아니라 글자다. 컬럼에 외래키가 없고(db/001 의 COMMENT), 화면의 세 번째 선택지가
   * 직접입력이다. 그래서 이 값만은 이름으로 바꾸지 않고 **그대로 보여 준다** — 바꿀 이름이 없다.
   */
  tranGive: string | null
  /**
   * 지급기준 — **언제** 정산하는가. `sys_code` 'GIVE' 도메인의 코드값 (db/005, 팀장님 2026-12-21).
   *
   * 지급 방법(`tranGive`)과 다른 질문이고 두 칸을 함께 쓴다. 레거시 `TRANTB_MAIN` 에는 이 칸이
   * 없었으므로 옮겨 온 행은 전부 `null` 이다 — 비어 있는 것이 정상이고, 빠뜨린 것이 아니다.
   */
  tranGiveBasis: string | null
  /**
   * 원천징수(ICTAX). **세율이 맞다** — 0 / 3.3 / 8.8 / 10 / -10 (2026-12-18 레거시 폼 확인).
   *
   * 그래도 숫자로 다루면 안 된다. `-10` 이 있고, `nvarchar(20)` 이었던 레거시 컬럼에 다섯 중
   * 어디에도 없는 값이 들어 있을 수 있다. 화면 라벨은 '소득세율' 이다(팀장님 2026-12-21) —
   * `sys_code` 의 ICTAX 도메인과 같은 이름이지만 **이 칸은 그 코드를 저장하지 않는다.**
   */
  tranIctax: string | null
  tranBank: string | null
  tranAcc: string | null
  tranPaypal: string | null
  tranRegDay: string | null
  active: boolean
  createdAt: string | null
  updatedAt: string | null
  /** 단가표의 언어쌍 코드 — `출발>도착` 을 쉼표로 (PO 번역가 추천에 보인다). */
  tranLangs?: string | null
  /**
   * CAT 가중치 일곱 구간 (레거시 TRAN_CAT_0..6). 정해 둔 것이 없으면 `null` 이다 — 0 일곱 개와
   * 다르다. PO 등록 창이 이 값을 기본 가중치로 쓴다.
   */
  catWeights?: number[] | null
}

export interface TranslatorInput {
  tranName: string
  tranPhone?: string | null
  tranEmail?: string | null
  tranDup?: string | null
  tranMsg?: string | null
  tranWorkCon?: string | null
  tranCatUse?: boolean | null
  tranCalc?: string | null
  tranUpro?: string | null
  tranField?: string | null
  tranUnfield?: string | null
  tranCoin?: string | null
  tranGive?: string | null
  tranGiveBasis?: string | null
  tranIctax?: string | null
  tranBank?: string | null
  tranAcc?: string | null
  tranPaypal?: string | null
  tranRegDay?: string | null
  active?: boolean | null
  /** 올렸지만 아직 이 번역가에게 붙지 않은 파일들의 토큰. 저장할 때 서버가 붙인다. */
  attachmentTokens?: string[]
  /**
   * CAT 가중치 일곱 구간, `CAT_BANDS` 순서 (레거시 TRAN_CAT_0..6).
   *
   * **빼면 건드리지 않는다.** 0 일곱 개는 "전부 공짜" 라는 진짜 지시이므로, 안 보내는 것과
   * 0 을 보내는 것은 다르다.
   */
  catWeights?: number[]
}

/* -------------------------------------------------------------------------- */
/* 프로젝트                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * The three values of `project.acceptance_status`, mirroring the server's own constants in
 * NeotmsProject.dbops.ts.
 *
 * Retyped rather than imported, like every other value in this file - the two sides of the wire are
 * built separately. What keeps them honest is that both compare against the same three integers,
 * and the database refuses anything else at a CHECK constraint.
 *
 * ASSIGNED is not "waiting for an administrator": it means the project has been put in front of its
 * PM and the PM has not answered yet. It is also what a reassignment resets to.
 */
export const PROJECT_ACCEPTANCE_ASSIGNED = 0
export const PROJECT_ACCEPTANCE_ACCEPTED = 1
export const PROJECT_ACCEPTANCE_REJECTED = -1

/**
 * The two attributes a project assigns, as the picker and the server name them.
 *
 * Retyped from `NEOTMS_ASSIGNABLE_ATTRIBUTES` on the server. The superuser attribute is not here on
 * purpose: it is not assignable to a project, and `GET /api/v0/staff/assignable` refuses it rather
 * than becoming "who are the administrators" for every staff member.
 */
export const ASSIGNABLE_ATTRIBUTES = [
  'NEOTMS_USER_ATTRIBUTE_SALES_MANAGER',
  'NEOTMS_USER_ATTRIBUTE_PM',
] as const

export type AssignableAttribute = (typeof ASSIGNABLE_ATTRIBUTES)[number]

/**
 * One person who may be named in a project's PM or sales manager seat.
 *
 * The whole shape the server sends - no email, no phone, no role. This is the only endpoint about
 * OTHER people that any staff member may read, and it answers exactly the question the pickers ask.
 */
export interface AssignableStaff {
  id: string
  name: string | null
  /** The legacy readable key, shown as the picker's subtitle so two two namesakes can be told apart. */
  mgrId: string
  /** 역할 이름·팀·직위 (팀장님 2026-12-10 — MICE 창: MICE 역할만, 총괄PM 기본 = 내 팀 팀장). */
  roleName?: string | null
  team?: string | null
  position?: string | null
  /** 영업담당 속성 또는 영업담당자 역할 (팀장님 2026-12-24 — IMC·MICE 역할이 영업담당 목록에 함께 오므로 번역 창은 이것으로 거른다). */
  salesEligible?: boolean
}

export interface AssignableStaffView {
  attribute: AssignableAttribute
  items: AssignableStaff[]
}

/** One answer a PM gave, newest first in `ProjectDetail.acceptance`. */
export interface ProjectAcceptanceRow {
  id: string
  staffId: string | null
  staffName: string | null
  /** `PROJECT_ACCEPTANCE_ACCEPTED` or `_REJECTED`. Never 0 - an unanswered project has no row. */
  status: number
  note: string | null
  createdAt: string | null
}

/** `POST /api/v0/projects/{id}/acceptance`. The server decides which integer `accepted` means. */
export interface ProjectAcceptanceInput {
  accepted: boolean
  note?: string | null
}

export interface ProjectRow {
  id: string
  prjCode: string
  prjName: string | null
  corpId: string | null
  /** 법인 이름·코드 앞 글자 (db/032, 2026-12-08). */
  corpName?: string | null
  corpPrefix?: string | null
  coinCode: string | null
  /** 영업담당자. */
  prjMgrId: string | null
  prjMgrName: string | null
  /** 직전 영업담당 (db/008) — 영업담당이 바뀐 적이 있으면 값이 있다. */
  prjMgrPrevId?: string | null
  /** PM. */
  prjPmId: string | null
  prjPmName: string | null
  /** 추가 총괄PM (db/031) — 대표 PM 과 동등. */
  prjPmExtra?: string[]
  prjPmExtraNames?: string[]
  customerId: string | null
  cusCodeName: string | null
  customerContactId: string | null
  cusMgrName: string | null
  prjField: string | null
  prjField2: string | null
  prjState: string | null
  prjInvoiceState: string | null
  prjMoneyState: string | null
  /** 정산 결제 방식 — 세금계산서 | 카드결제 | 나라빌 (db/024, 영업 업무 워크시트). */
  prjPayMethod?: string | null
  /** 정산일 — 세금계산서 발행일·카드결제일 (db/024). */
  prjPayDay?: string | null
  /** 선결제 밖에서 더 받아야 할 금액 (db/018). 선결제 작업이 없으면 null. */
  prjPrepayShort?: string | null
  /** 청구상태 (db/027, 서버 계산): null=미청구 · 일부 청구 요청 · 전체 청구 요청 · 일부 발행 · 전체 발행. */
  prjBillState?: string | null
  /** 정산상태 (db/027, 서버 계산): null=미정산 · 일부 정산 · 전체 정산. */
  prjSettleState?: string | null
  invCode: string | null
  invDt: string | null
  prjSday: string | null
  prjSdayTime: string | null
  prjEday: string | null
  prjEdayTime: string | null
  prjContent: string | null
  /** NAS 경로 (db/015, 팀장님 2026-11-25). */
  prjPath?: string | null
  /**
   * Whether `prjPmId` has taken the project on - one of the three `PROJECT_ACCEPTANCE_*` values.
   *
   * Read-only here, and absent from `ProjectInput` because no project edit can write it: the server
   * has no writable-field spec for the column, and the only endpoint that assigns it requires the
   * caller to BE the assigned PM. Changing the PM resets it to ASSIGNED, which is a server-side
   * consequence of that edit rather than a field this screen sends.
   */
  acceptanceStatus: number
  createdAt: string | null
  updatedAt: string | null
}

/**
 * What `GET /api/v0/projects/{id}` answers - the row plus the acceptance history.
 *
 * A separate interface rather than optional fields on `ProjectRow`, because the LIST endpoint does
 * not return the history and never will: fifty projects would mean fifty extra queries for
 * something the list does not show. A field that is present on one read and absent on the other is
 * what leaves a `?? []` in a screen forever.
 */
export interface ProjectDetail extends ProjectRow {
  acceptance: ProjectAcceptanceRow[]
}

export interface ProjectInput {
  prjName: string
  /** 필수. 고객사 없는 프로젝트는 매출 귀속이 불가능하다. */
  customerId: string
  corpId?: string | null
  /** 법인 앞 글자 PRJ·LPJ·BPJ·WPJ·JPJ·TRJ (db/032) — 등록 때 필수, 프로젝트 코드 앞 글자. */
  corpPrefix?: string
  coinCode?: string | null
  prjMgrId?: string | null
  prjPmId?: string | null
  prjPmExtra?: string[]
  customerContactId?: string | null
  /** 업체 담당자 이름(자유 입력). */
  cusMgrName?: string | null
  prjField?: string | null
  prjField2?: string | null
  prjState?: string | null
  prjInvoiceState?: string | null
  prjMoneyState?: string | null
  /** 정산 결제 방식·정산일 (db/024). */
  prjPayMethod?: '세금계산서' | '카드결제' | '나라빌' | null
  prjPayDay?: string | null
  invCode?: string | null
  invDt?: string | null
  prjSday?: string | null
  prjSdayTime?: string | null
  prjEday?: string | null
  prjEdayTime?: string | null
  prjContent?: string | null
  prjPath?: string | null
}

/* -------------------------------------------------------------------------- */
/* Handover mail                                                               */
/* -------------------------------------------------------------------------- */

/**
 * The editing formats and the layouts, exactly as the handover spec's page-3 form lists them.
 *
 * They live here rather than in `neotms.codes.ts` because of the boundary that file's own header
 * draws: the lists over there are VALUES OF DB COLUMNS (project state, currency), and none of
 * these seven words is stored in any column. They are part of the mail template, and the only
 * thing stored is the mail that was sent.
 *
 * They MUST match the server's `HANDOVER_FORMATS` / `HANDOVER_LAYOUTS` (NeotmsHandoverMail.ts).
 * The server schema's picklists are built from those arrays, so a value missing there is a 400,
 * and a value missing here is one the screen never offers. A test reconciles the two lists.
 */
export const HANDOVER_FORMATS = ['WORD', 'HWP', 'PPT', 'EXCEL'] as const
export const HANDOVER_LAYOUTS = ['보기좋게', '표 병기', 'DTP'] as const

export type HandoverFormat = (typeof HANDOVER_FORMATS)[number]
export type HandoverLayout = (typeof HANDOVER_LAYOUTS)[number]

/**
 * A request to send the handover mail. Every field is required.
 *
 * Not one field here is a column. These are the five answers the mail cannot be composed without,
 * not values being stored, which is why - unlike every other `*Input` in this file - none of them
 * carries `?`. "Leave this one alone" is not a reading an omitted field could have.
 */
export interface HandoverMailInput {
  formats: HandoverFormat[]
  layouts: HandoverLayout[]
  /** The recipient: the operating PM. */
  recipient: string
  /**
   * 기타요청 - whatever the sales manager wants to add when sending.
   *
   * The one optional field here, and optional means an EMPTY STRING rather than an absent key:
   * the row is part of the official form and is rendered blank when nothing was asked for.
   */
  note: string
  /**
   * 스레드로 답장할 때만 채워진다(2026-12-02). 비어 있으면 지금까지와 똑같이 동작한다.
   *
   * `quotedHtml` 은 서버가 감싼 원문이고 화면은 그대로 되돌려 보낸다 — 인용문을 화면이 만들지
   * 않는다. `subject` 는 서버가 조립한 제목을 덮어쓴다: Hiworks API 에 `In-Reply-To` 가 없으므로
   * 받는 사람 쪽에서 스레드로 묶이게 하는 것은 제목뿐이다.
   */
  cc?: string[]
  bcc?: string[]
  quotedHtml?: string
  subject?: string
  /** 보내는 사람 서명 (팀장님 2026-12-07) — 인계 양식 아래에 붙는다. */
  signatureHtml?: string
  /**
   * The caller's OWN Hiworks account. The mail goes out FROM THIS ACCOUNT.
   *
   * OPTIONAL since db/013. Omitted or empty means "use the account I saved on 내 정보"; filled in
   * means "use this one, for this send only". Both halves must be given together - the server
   * refuses a half-filled pair rather than quietly falling back, because the success notice names
   * the recipient and not the sender, so sending from an unintended account would be invisible.
   *
   * What has NOT changed: the server signs in and discards them, these values never reach
   * `localStorage`, and nothing echoes them back. A SAVED credential is a different thing in a
   * different place - sealed under a KMS data key, and never returned by any endpoint.
   */
  hiworksId?: string
  hiworksPassword?: string
}

/** What the server reports back after sending. The body does not come back. */
export interface HandoverMailSent {
  subject: string
  recipient: string
}

/* -------------------------------------------------------------------------- */
/* 나의 업무                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * 네 가지 꾸밈. 각각 `null` 이면 **지정하지 않음**이고, 색이 없다는 뜻이 아니다.
 *
 * 시트는 칸 → 행 → 열 순서로 합친다. 어느 단계에서 비어 있으면 다음 단계의 값이 그대로 보이므로,
 * 노랗게 칠한 행은 '굵게' 만 지정한 열 안에서도 노란색을 유지한다.
 */
export interface WorkspaceStyle {
  bgColor: string | null
  textColor: string | null
  textSize: number | null
  bold: boolean | null
  italic: boolean | null
  underline: boolean | null
  strike: boolean | null
  /** 'left' | 'center' | 'right', 또는 null(물려받음). 서버의 CHECK 가 이 세 낱말을 정한다. */
  textAlign: string | null
}

/**
 * 시트의 열 하나에 대한 **이 사람의 설정**.
 *
 * `key` 가 있으면 앱이 제공하는 14개 열 중 하나이고(그 열의 이름은 화면 코드에 있다), 없으면
 * 사람이 만든 열이라 `label` 이 그 이름이다.
 *
 * 모든 칸이 `null` 일 수 있다. 행 자체가 **필요할 때만** 생기기 때문이다 — 납품일을 한 번도
 * 건드리지 않은 사람에게는 그 열의 행이 없고, 없다는 것이 곧 "기본 위치, 기본 너비, 꾸밈 없음"
 * 이라는 완전한 답이다.
 */
export interface WorkspaceColumnDef {
  id: string
  key: string | null
  label: string | null
  ordNo: number | null
  width: number | null
  style: WorkspaceStyle
}

/** 꾸밈을 보낼 대상 열. 고정 열은 `key`, 내가 만든 열은 `id` — 둘 중 하나만 보낸다. */
export interface WorkspaceColumnRef {
  key?: string
  id?: string
}

/**
 * 시트의 한 행 = PO 한 건. 프로젝트와 작업 값이 함께 실려 온다.
 *
 * `poApproved` 와 `poMoneyState` 는 어느 열에도 그려지지 않는다. 번역가 칸을 **잠그는** 데
 * 쓴다 — 승인된 PO 와 정산이 끝난 PO 의 번역가는 바꿀 수 없고(`mayChangeTranslator`), 서버가
 * 판정만 보내 주면 그 규칙이 두 군데에 생긴다.
 *
 * `jobType` 도 같은 성격이다. MICE·IMC 작업에는 언어쌍이 없으므로 출발어·도착어 칸에 고칠
 * 것이 없다.
 */
export interface WorkspaceRow {
  poId: string
  poCode: string
  jobId: string
  jobCode: string
  jobName: string | null
  projectId: string
  prjCode: string
  prjName: string | null
  /** 인계일 — 이 PM 이 프로젝트를 수락한 시각. */
  handoverAt: string | null
  cusCodeName: string | null
  cusMgrName: string | null
  prjMgrName: string | null
  prjField: string | null
  jobType: string | null
  jobSlang: string | null
  jobElang: string | null
  translatorId: string | null
  poTranName: string | null
  poVolume: string | null
  poUnitCode: string | null
  poEday: string | null
  poApproved: boolean
  poMoneyState: string | null
  /** PO 의 통화. 열로 그리지 않는다 — 번역가 변경 대화상자가 이 값을 쓴다. */
  poCoinCode: string | null
  /**
   * PO 자신의 업무 구분. 작업의 것과 **다를 수 있다** — MICE 행사에 통역 PO 가 달린다.
   *
   * 분량 칸을 여는 기준이다. 분량은 `po_detail_linguistic` 의 컬럼이므로 비언어 PO 에는
   * 쓸 자리가 없고, 작업의 구분으로 판단하면 그 칸이 숫자를 받고도 저장하지 않는다.
   */
  poType: string | null
  /** 추가 열의 값. 열 id 가 키이고, 없는 키는 빈 칸이다. */
  cells: Record<string, string>
  /**
   * 이 행에서 **칸 단위로** 지정된 꾸밈. 열 id 가 키다.
   *
   * 값(`cells`)과 따로 오는 이유는 둘이 답하는 질문이 다르기 때문이다 — 값은 추가 열에만 있고,
   * 꾸밈은 고정 열에도 붙는다. 대부분의 행은 꾸밈이 없으므로 보통 빈 객체다.
   */
  cellStyles: Record<string, WorkspaceStyle>
  /** 행 전체의 꾸밈. 칸보다 약하고 열보다 세다. */
  rowStyle: WorkspaceStyle | null
}

/**
 * 시트 한 페이지.
 *
 * 열 정의와 '행이 없는 작업' 건수가 페이지마다 함께 온다. 화면은 **첫 페이지의 것만** 읽으면
 * 되지만, 매 페이지에 실려 오는 쪽이 안전하다 — 열 목록을 따로 받아 두면 행과 열이 서로 다른
 * 시점의 것이 될 수 있고, 그 증상은 값이 엉뚱한 열에 들어가 보이는 것이다.
 */
export interface WorkspaceSheet extends ListPage<WorkspaceRow> {
  columns: WorkspaceColumnDef[]
  /** 수락한 프로젝트의 작업 중 살아 있는 PO 가 없어서 이 시트에 행이 없는 건수. */
  unplacedJobs: number
}

/* -------------------------------------------------------------------------- */
/* 작업(JOB) — 매출                                                            */
/* -------------------------------------------------------------------------- */

/** IMC 세부작업 한 줄 (db/031). face = 액면 예산(입력한 그대로 — faceVatIncl 이면 부가세 포함가), real = 실 예산(공급가). */
export interface JobSubtask {
  major: string
  minor: string
  face: string | null
  faceVatIncl: boolean
  real: string | null
  /** 실 예산을 부가세 포함가로 넣었는가 (2026-12-08). 없으면 공급가. */
  realVatIncl?: boolean
  /* MICE 세부작업 (2026-12-10) — 내용 · 단가 × 수량 [× 수량2] (단위는 글자) · 금액 · 비고. */
  content?: string
  unitPrice?: string | null
  qty1?: string | null
  unit1?: string
  qty2?: string | null
  unit2?: string
  amount?: string | null
  amountVatIncl?: boolean
  note?: string
  /**
   * MICE 시트의 특별한 줄 (2026-12-10): 'adjust' = 매출액 맞춤 줄(지울 수 없음, 금액 자동),
   * 'calc' = 아래 계산 칸 설정(보이지 않음 — 일반관리비·이윤 %, 뺐는지, 절사 단위). 없으면 보통 줄.
   */
  kind?: 'adjust' | 'calc'
  mgmtRate?: string
  profitRate?: string
  mgmtOn?: boolean
  profitOn?: boolean
  cut?: number
}

/** 과업 일자 한 줄 (db/041, MICE 작업). */
export interface JobPeriod {
  start: string
  end: string | null
  oneDay: boolean
}

export interface JobRow {
  id: string
  jobCode: string
  /** 작업 그룹 코드 (db/014) — J6000 처럼. */
  jobGroup?: string | null
  projectId: string
  prjCode: string | null
  prjName: string | null
  cusCodeName: string | null
  jobName: string | null
  workCode: string | null
  jobPmId: string | null
  jobPmName: string | null
  /** 추가 담당PM (db/031). */
  jobPmExtra?: string[]
  jobPmExtraNames?: string[]
  /** IMC 세부작업 (db/031). */
  jobSubtasks?: JobSubtask[]
  /** MICE 과업 일자 (db/041). 하루 일정이면 end = start. */
  jobPeriods?: JobPeriod[]
  /**
   * 업무 구분. `JOBTYPE` 코드이고, 이 작업이 언어쌍을 가지는지 업무 분류를 가지는지 결정한다.
   *
   * 서버에서 NOT NULL 이라 `null` 로 오지 않지만, 타입은 다른 코드 필드와 같은 모양으로 둔다 —
   * 이 값만 `string` 으로 두면 `CodeSelect` 와 필터 처리에서 혼자 예외가 된다.
   */
  jobType: string | null
  /** 출발어. 'LINGUISTICS' 작업에만 있다(서버의 `job_detail_linguistic`). */
  jobSlang: string | null
  /** 도착어. 출발어와 같은 조건이다. */
  jobElang: string | null
  /** 업무 분류. `JOBCAT` 코드. MICE·IMC 작업에만 있다(`job_detail_non_linguistic`). */
  jobCategory: string | null
  /** 물량. 10진 문자열. */
  jobVolume: string | null
  /** db/011 — 원래 물량 · 기준 · 가격 방식 (액면 물량은 jobVolume). */
  jobRawVolume?: string | null
  jobBasis?: string | null
  jobPriceMode?: string | null
  unitCode: string | null
  jobPriceSel: string | null
  /** 단가. 10진 문자열. */
  jobPrice: string | null
  /** 할인. 10진 문자열. */
  jobPriceDis: string | null
  coinCode: string | null
  /**
   * **환전된 환율. 환전하지 않았으면 `null`.** 값이 붙은 정산 플래그로 읽는다.
   *
   * 외화 작업인데 이 값이 `null` 이면 아직 환전하지 않은 **열린 포지션**이고, 그 원화 가치는
   * 아래 `jobPriceKrw` 이며 매일 움직인다. `null` 이 아니면 **정산 완료**이고 `jobPriceKsum` 이
   * 그대로 고정된 금액이다. 콘솔의 '원화로 환산' 버튼이 `coinCode` 를 KRW 로 바꾸는 것과 동시에
   * 이 값을 1 로 쓴다 — 환전과 고정이 한 동작이다. db/014_fx_rates.sql 참고.
   */
  coinRate: string | null
  /** 외화 기준 합계. 10진 문자열. */
  jobPriceSum: string | null
  /** **장부상 원화 합계.** 폼이 편집하는 값이고, 발행된 계산서에 적힌 금액이다. */
  jobPriceKsum: string | null
  /** 세액(원, db/017). 공급가액 = `jobPriceKsum`, 부가세 포함가 = 둘의 합. 외화·환산 작업은 null(영세율). */
  jobPriceVat: string | null
  /** 단가·할인(비언어는 입력한 합계)이 부가세 포함 금액인지 (db/023). 금액은 그대로 공급가액 + 세액. */
  jobPriceVatIncl?: boolean
  /**
   * **지금 시점의 원화 가치 = 이 작업의 매출.** 리포트의 revenue 가 이 값의 합이다.
   *
   * 정산된 작업에서는 `jobPriceKsum` 과 같다. 환전하지 않은 외화 작업에서만 다르고, 그때는
   * `jobPriceSum` × 오늘 환율이다 — 서버가 `fx_rate_latest` 를 조인해 **읽을 때마다** 계산하므로
   * 저장된 컬럼이 아니다.
   *
   * 등록·수정 응답(`RETURNING` 경로)에서는 `null` 이다. 목록과 상세 조회에는 항상 있다. 화면에
   * 금액을 보여줄 때는 이 값을, 폼에서 편집할 때는 `jobPriceKsum` 을 쓴다.
   */
  jobPriceKrw: string | null
  jobSday: string | null
  jobSdayTime: string | null
  jobEday: string | null
  jobEdayTime: string | null
  jobMemo: string | null
  jobState: string | null
  /** 선결제 소진 (db/018). 충당액·부족액은 서버가 그때그때 계산한다 (먼저 연결한 작업부터). */
  prepayId?: string | null
  prepayCode?: string | null
  prepayName?: string | null
  prepayAllocated?: string | null
  prepayShortfall?: string | null
  createdAt: string | null
  updatedAt: string | null
}

export interface JobInput {
  /** 필수. 작업은 프로젝트 없이 존재하지 않는다. */
  projectId: string
  jobName: string
  workCode?: string | null
  jobPmId?: string | null
  jobPmExtra?: string[]
  jobSubtasks?: JobSubtask[]
  jobPeriods?: JobPeriod[]
  /** 업무 구분. 생략하면 서버가 'LINGUISTICS' 로 둔다(컬럼의 DEFAULT). */
  jobType?: string | null
  jobSlang?: string | null
  jobElang?: string | null
  /** 업무 분류. 언어쌍과 둘 중 하나만 보낸다 — 어긋나면 서버가 400 으로 거절한다. */
  jobCategory?: string | null
  jobVolume?: string | null
  jobRawVolume?: string | null
  jobBasis?: string | null
  jobPriceMode?: 'unit' | 'fixed' | 'free' | null
  unitCode?: string | null
  jobPriceSel?: string | null
  jobPrice?: string | null
  jobPriceDis?: string | null
  coinCode?: string | null
  coinRate?: string | null
  jobPriceSum?: string | null
  jobPriceKsum?: string | null
  jobPriceVat?: string | null
  jobPriceVatIncl?: boolean
  jobSday?: string | null
  jobSdayTime?: string | null
  jobEday?: string | null
  jobEdayTime?: string | null
  jobMemo?: string | null
  jobState?: string | null
  /** 선결제 소진 — null = 해당 없음 (db/018). */
  prepayId?: string | null
  /** 작업 그룹 — 빼면 새 코드, 주면 같은 프로젝트에 있는 그룹 (db/014). */
  jobGroup?: string
}

/** 수정에는 `projectId` 가 없다. 작업을 다른 프로젝트로 옮기는 것은 매출 이동이므로 막혀 있다. */
export type JobUpdate = Omit<JobInput, 'projectId'>

/* -------------------------------------------------------------------------- */
/* 발주(PO) — 원가                                                             */
/* -------------------------------------------------------------------------- */

/** 번역가에게 붙여 둔 파일 한 개 (레거시 파일첨부, TRAN_FILE_1..5). */
/** 단가표 한 줄 (레거시 TRANTB_LANG). */
export interface TranslatorRateRow {
  id: string
  tranLaSeq: string
  workCode: string | null
  /** 출발어 */
  slang: string | null
  /** 도착어 */
  elang: string | null
  /** 기준 — 단어수·페이지수 등 */
  unit: string | null
  coinCode: string | null
  /** 단가. 숫자가 아니라 **글자**다 — 돈은 float 을 거치지 않는다. */
  cost: string | null
}

/** 저장할 때 보내는 단가표 한 줄. `id` 가 없으면 새 줄. */
export interface TranslatorRateInput {
  id?: string
  workCode?: string | null
  slang?: string | null
  elang?: string | null
  unit?: string | null
  coinCode?: string | null
  cost?: string | null
}

export interface TranslatorFileRow {
  id: string
  /** 표시 순서. 저장할 때 서버가 지금 있는 것 다음 번호로 매긴다. */
  seq: number
  fileName: string
  contentType: string | null
  byteSize: number | null
  uploadedAt: string | null
}

/** 번역가 파일 등록. `translatorId` 는 신규 등록 창에서 아직 없을 수 있다. */
export interface TranslatorFileUploadInput {
  translatorId?: string
  fileName: string
  contentType: string
  sizeBytes: number
}

export interface PurchaseOrderRow {
  id: string
  poCode: string
  jobId: string
  projectId: string
  jobCode: string | null
  jobName: string | null
  prjCode: string | null
  prjName: string | null
  /** 프로젝트의 법인 이름 (PO 승인·정산 화면 법인 열). */
  corpName?: string | null
  poName: string | null
  poWorkCode: string | null
  /** CAT 분석 사용 여부. */
  poCatUse: boolean
  poCatWord: string | null
  poCatMid: string | null
  poCatStotal: string | null
  /** CAT 분량 표 (db/013) — 일곱 구간 단어 수와 적용 가중치(%). */
  poCatDetail?: { words: (number | null)[]; weights: number[] } | null
  poPmId: string | null
  poPmName: string | null
  translatorId: string | null
  poTranName: string | null
  /**
   * 인쇄용 발주서에 찍히는 연락처. `translator` 와 `staff` 에서 **지금 값을** 읽어 온다.
   *
   * 옆의 `poTranName`·`poPmName` 과 성격이 다르다. 그 둘은 발주 시점에 복사해 둔 값이고(보낸
   * 기록이므로 그래야 한다), 이 셋은 **답장이 닿아야 하는 주소**다 — 번역가가 이메일을 바꿨다면
   * 바뀐 쪽으로 가는 것이 맞다.
   *
   * 번역가나 PM 이 지정되지 않은 발주에서는 null 이고, 서식은 그 줄을 비워 둔다.
   */
  poTranEmail: string | null
  poPmEmail: string | null
  poPmPhone: string | null
  /**
   * 업무 구분. **작업의 업무 구분과 별개다** — MICE 행사에 통역 발주를 내는 것이 정상이다.
   *
   * `poLang`(인쇄용 발주서의 한/영 서식)과 `poCatWord` 등 `poCat*`(CAT 분석 수치)은 전혀 다른
   * 필드다. 이름이 비슷해서 자주 혼동된다.
   */
  poType: string | null
  poSlang: string | null
  poElang: string | null
  /** 업무 분류. `JOBCAT` 코드. MICE·IMC 발주에만 있다. */
  poCategory: string | null
  /** 물량. 10진 문자열. */
  poVolume: string | null
  poUnitCode: string | null
  poPriceSel: string | null
  /** 단가. 10진 문자열. */
  poPrice: string | null
  poCoinCode: string | null
  /** 환전된 환율. 환전하지 않았으면 `null`. `JobRow.coinRate` 와 의미가 완전히 같다. */
  poCoinRate: string | null
  poPriceSum: string | null
  /** **장부상 원화 합계.** 폼이 편집하는 값이다. */
  poPriceKsum: string | null
  /**
   * **지금 시점의 원화 가치 = 이 발주의 원가.** 리포트의 cost 가 이 값의 합이다.
   *
   * `JobRow.jobPriceKrw` 와 같은 규칙이다 — 정산된 발주에서는 `poPriceKsum` 과 같고, 환전하지
   * 않은 외화 발주에서만 `poPriceSum` × 오늘 환율이다. 등록·수정 응답에서는 `null`.
   */
  poPriceKrw: string | null
  poTax: string | null
  poTaxPrice: string | null
  poTaxSum: string | null
  poSday: string | null
  poSdayTime: string | null
  poEday: string | null
  poEdayTime: string | null
  poLang: string | null
  poContent: string | null
  /** IMC PO 소분류 (db/031). */
  poSubtask?: string | null
  /** MICE PO 대분류·협력업체·결제방식·지출자명 (db/042). */
  poMajor?: string | null
  poVendor?: string | null
  poPayMethod?: string | null
  poSpender?: string | null
  /**
   * 이 발주의 금액이 승인되었는가. (PO 는 승인 여부와 정산 상태 두 가지만 가진다 — db/053.)
   *
   * 화면이 그 별개를 지켜야 한다. 승인되지 않은 발주는 **상태가 무엇이든** 출력도 발송도 되지
   * 않고, 반대로 승인된 발주가 아직 '미승인' 상태로 있는 것도 정상이다 — 금액은 결재됐고 일은
   * 아직 시작하지 않은 경우다. 이 둘을 한 칸으로 합쳐 두었던 것이 db/015_payment.sql 이 고친
   * 문제이고, 화면에서 다시 합치면 그 수정이 되돌아간다.
   *
   * **읽기 전용이다** — `PurchaseOrderInput` 에 없다. 승인은 `approvePurchaseOrder`(결제 권한)만
   * 쓰고, 발주 수정 폼은 이 값을 건드릴 수 없다. 발주를 올릴 수 있는 사람이 자기 발주를 스스로
   * 승인할 수 있다면 승인 절차가 아니라 형식이다.
   *
   * 기본값은 false 이고, ETL 이 넣는 행도 그렇다. 틀릴 때 안전한 방향이다 — 출력 화면이 잘못
   * 거절한 발주는 그 자리에서 보고되지만, 잘못 발송된 발주는 아무도 보고하지 않는다.
   */
  poApproved: boolean
  /** 승인 시각. 서버가 찍는다. 미승인이면 `null`. */
  poApprovedAt: string | null
  /** 승인한 사람의 `mgr_id`. 015 가 상태로 미루어 넣은 행에서는 `backfill-015`. */
  poApprovedBy: string | null
  /**
   * 이 발주가 청구된 번역가 인보이스. 아직 청구되지 않았으면 `null`.
   *
   * 묶음의 **기준이 이 값이다** — 출력되는 인보이스의 발주 목록은 한 인보이스를 가리키는 발주들로
   * 만든다. 아래 `invCode` 는 ETL·레거시 리포트를 위해 남긴 비정규 사본이고, 이 값이 `null` 인데
   * `invCode` 가 채워져 있을 수 있다(뒤에 삭제된 인보이스의 번호).
   *
   * 읽기 전용이다. 이 값은 인보이스 발행·취소가 쓴다.
   */
  invoiceTranslatorId: string | null
  poInvoiceState: string | null
  poMoneyState: string | null
  poMoneyDay: string | null
  poMoneyPrice: string | null
  poMoneyGubun: string | null
  invCode: string | null
  invDt: string | null
  createdAt: string | null
  updatedAt: string | null
}

export interface PurchaseOrderInput {
  /** 필수. 발주는 작업에 달린다 — 그래서 원가가 매출에 대응된다. */
  jobId: string
  /**
   * 화면에서 더 이상 입력받지 않는다. 폼은 null 을 보낸다.
   *
   * 타입에서 지우지 않은 것은 서버가 아직 이 칸을 받기 때문이다 — 쓸 곳이 생기면 화면만 고치면
   * 되고, 마이그레이션도 스키마 변경도 필요하지 않다. 빈 문자열이 아니라 null 인 이유는
   * 서버 쪽 `poName` 주석에 적혀 있다.
   */
  poName?: string | null
  poWorkCode?: string | null
  poCatUse?: boolean | null
  poCatWord?: string | null
  poCatMid?: string | null
  poCatStotal?: string | null
  poCatDetail?: { words: (number | null)[]; weights: number[] } | null
  poPmId?: string | null
  translatorId?: string | null
  /** 업무 구분. 등록할 때 생략하면 서버가 **작업의 업무 구분**을 따른다. 그 뒤로는 따로 고친다. */
  poType?: string | null
  poSlang?: string | null
  poElang?: string | null
  /** 업무 분류. 언어쌍과 둘 중 하나만 보낸다. */
  poCategory?: string | null
  poVolume?: string | null
  poUnitCode?: string | null
  poPriceSel?: string | null
  poPrice?: string | null
  poCoinCode?: string | null
  poCoinRate?: string | null
  poPriceSum?: string | null
  poPriceKsum?: string | null
  poTax?: string | null
  poTaxPrice?: string | null
  poTaxSum?: string | null
  poSday?: string | null
  poSdayTime?: string | null
  poEday?: string | null
  poEdayTime?: string | null
  poLang?: string | null
  poContent?: string | null
  poSubtask?: string | null
  /** MICE PO 대분류·협력업체·결제방식·지출자명 (db/042). */
  poMajor?: string | null
  poVendor?: string | null
  poPayMethod?: string | null
  poSpender?: string | null
  poInvoiceState?: string | null
  poMoneyState?: string | null
  poMoneyDay?: string | null
  poMoneyPrice?: string | null
  poMoneyGubun?: string | null
  invCode?: string | null
  invDt?: string | null
}

/** 수정에는 `jobId` 가 없다. 발주를 다른 작업으로 옮기면 원가 귀속이 바뀐다. */
export type PurchaseOrderUpdate = Omit<PurchaseOrderInput, 'jobId'>

/**
 * 발주 금액 승인·승인취소. `PATCH /api/v0/purchase-orders/:id/approval`.
 *
 * 발주 수정과 **다른 권한**으로 들어간다(결제:수정). 그래서 본문이 이 한 칸뿐이다 — 승인하는
 * 사람이 금액을 바꿀 수 있는 사람이 되지 않게 하는 것이 이 엔드포인트가 따로 있는 이유다.
 *
 * `false` 로 보내면 승인이 내려간다. 승인 시각·승인자는 지워지지 않는다(누가 한 번 승인했었다는
 * 사실은 기록이다) — 서버가 승인할 때만 그 둘을 덮어쓴다.
 */
export interface PoApprovalInput {
  approved: boolean
}

/**
 * 발주의 입금 기록. `PATCH /api/v0/purchase-orders/:id/settlement`.
 *
 * 역시 결제:수정 권한이고, 본문은 돈에 관한 다섯 칸으로 **좁혀져 있다**. 금액·물량·환율·납기·
 * 번역가는 이 경로로 바꿀 수 없다 — 입금을 확인해 주는 사람이 얼마를 줘야 했는지를 고칠 수 있는
 * 사람은 아니다.
 */
export interface PoSettlementInput {
  poInvoiceState?: string | null
  poMoneyState?: string | null
  poMoneyDay?: string | null
  poMoneyPrice?: string | null
  poMoneyGubun?: string | null
}

/* -------------------------------------------------------------------------- */
/* 번역가 인보이스 — 지급 문서                                                  */
/* -------------------------------------------------------------------------- */

/**
 * 번역가 인보이스 한 건. `invoice_translator` 한 행.
 *
 * ## 발주가 이미 하는 일과 다른 일을 한다
 *
 * 발주는 번역가 한 사람과 작업 하나에 대한 약속이고, 인보이스는 **번역가의 일을 청구하는 문서**다.
 * 이 모듈이 따로 있어야 하는 이유는 하나의 인보이스가 **여러 발주**를 덮는다는 업무 사실 때문이다 —
 * 한 달에 네 건을 한 번역가가 했으면 인보이스는 한 장이다. 그래서 묶음을 발주 쪽 플래그로 둘 수
 * 없다. "이 인보이스에 어떤 발주들이 있는가" 는 집합이고, 집합은 걸릴 행이 필요하다.
 *
 * 역할 분담:
 *
 *   * `invoice_translator` — 문서. 번호, 발행일, 인쇄된 합계, 그 문서에 대해 기록된 입금.
 *   * `purchase_order` — 일, 그리고 **지급 상태의 유일한 출처**.
 *
 * 인보이스는 발주의 상태를 소유하지 않는다. 인보이스를 발행했다고 발주가 '완료' 가 되지는 않는다 —
 * 돈이 그렇게 만들고, '완료' 는 전액 지급을 뜻한다.
 */
export interface InvoiceRow {
  id: string
  /** `POL_000123`. 한 번 발급되고, 번역가에게 통보된 뒤로는 다시 만들지 않는다. */
  invTranCode: string
  coinCode: string | null
  translatorId: string | null
  /**
   * 번역가 이름. **읽기 전용이다** — `InvoiceInput` 에 없다.
   *
   * 이 행은 인쇄되어 발송된다. 이름을 보낼 수 있게 두면 지급 문서에 누구 이름이 찍히는지를
   * 클라이언트가 정하게 된다. 서버가 `translatorId` 로 조회해 넣는다.
   */
  tranName: string | null
  /** 발행 담당자의 `mgr_id`. 역시 서버가 `invPmId` 로 조회해 넣는 사본이다. */
  pmCode: string | null
  pmName: string | null
  invPmId: string | null
  /** 발행일. 인보이스 서식의 DATE. */
  invDay: string | null
  /** 인쇄된 Sub Total. **다시 계산하지 않는다** — 보낸 문서에 적혀 있던 금액이다. */
  invSum: string | null
  /** 인쇄된 Tax. 세율이 아니라 **금액**이다. */
  invTax: string | null
  /** 지급 예정일. 서식의 PAYMENT DATE. */
  invMoPday: string | null
  invMoState: string | null
  invMoGubun: string | null
  /** 실제로 지급한 날. */
  invMoDay: string | null
  invMoSum: string | null
  invMoTax: string | null
  invState: string | null
  /**
   * 이 인보이스에 달린 (삭제되지 않은) 발주 수.
   *
   * 목록 행이 이 값을 들고 있는 이유는 **0 건인 인보이스가 실수의 모양**이기 때문이다 — 아무것도
   * 청구하지 않는 문서다. 행마다 따로 조회하지 않고 보려면 여기 있어야 한다.
   */
  poCount: number
  /**
   * 달린 발주들의 합계(발주 통화)와 같은 합계의 원화 환산.
   *
   * `invSum` 과 **다른 질문이고**, 둘 다 보여 주는 것이 요점이다. `invSum` 은 번역가가 자기 문서에
   * **청구한** 금액이고, `poSum` 은 발주들이 **일의 값이라고 말하는** 금액이다. 둘은 같아야 하며,
   * 다르다는 것을 알아차릴 시점은 돈이 나가기 전이다.
   */
  poSum: string | null
  poKsum: string | null
  /**
   * 인쇄용 LIST OF INVOICE 에 찍히는 연락처. 발주 쪽 `poTranEmail` 과 같은 이유로 **지금 값**이다.
   */
  tranEmail: string | null
  pmEmail: string | null
  pmPhone: string | null
  createdAt: string | null
  updatedAt: string | null
}

/**
 * 인보이스 발행.
 *
 * `poIds` 가 이것이 테이블인 이유다. 인쇄 서식의 머리글이 LIST OF INVOICE 이고 한 번호 아래 여러
 * 발주를 하나의 Sub Total / Tax / Total 로 청구한다 — 발주 한 행이 가질 수 없는 신원이다.
 *
 * **비어 있을 수 없다.** 아무것도 청구하지 않는 인보이스는 돈을 받을 번역가에게 합계 0 짜리 문서를
 * 보내는 일이고, 이 설계 전체가 막으려는 조용한 계산 오류가 바로 그것이다. 서버는 그 밖에도
 * 다른 번역가의 발주, 아직 납품되지 않은 발주, 이미 다른 인보이스에 들어간 발주를 거절한다.
 *
 * `invTranCode` 는 없다. 서버가 시퀀스에서 뽑는다 — 다른 모든 문서 번호와 같다.
 *
 * 문서 언어 칸도 없다. 발주서는 주소를 적어 보내는 문서라 `poLang` 을 저장하지만, 인보이스는
 * 필요할 때 다시 뽑는 문서이고 한/영 중 어느 서식을 원하는지는 **인쇄하는 순간의 질문**이다.
 * 출력 화면이 그 토글을 들고 있다.
 */
export interface InvoiceInput {
  /** 이 인보이스가 청구하는 번역가 한 사람. 필수 — 받을 사람 없는 인보이스는 보낼 수 없다. */
  translatorId: string
  /**
   * 인보이스에 올릴 발주. 최소 1건, 최대 200건.
   *
   * 인쇄 서식의 열 칸보다 훨씬 위로 잡았다. 두 장으로 넘어가는 것은 서식의 문제이지만, 상한이
   * 없는 배열은 상한 없는 `IN` 목록이고 요청 한 번으로 비용을 키울 수 있는 자리가 된다.
   */
  poIds: string[]
  /** 발행일. 생략하면 서버가 오늘로 찍는다. */
  invDay?: string | null
  /** 발행 담당자. 이름·연락처가 서식의 서명란에 찍힌다. 생략하면 요청한 사람. */
  invPmId?: string | null
  coinCode?: string | null
  invSum?: string | null
  invTax?: string | null
  invMoPday?: string | null
  invMoState?: string | null
  invMoGubun?: string | null
  invMoDay?: string | null
  invMoSum?: string | null
  invMoTax?: string | null
  invState?: string | null
}

/**
 * 인보이스 수정.
 *
 * `translatorId` 가 없다. 인보이스를 다른 번역가에게 돌려 놓는 것은 잘못을 고치는 일이 아니라 한
 * 사람의 일을 다른 사람에게 조용히 다시 청구하는 일이다. 취소하고 새로 발행하면 두 문서가 모두
 * 기록에 남는다.
 *
 * `poIds` 는 남아 있고 **교체**다 — 생략하면 묶음을 그대로 두고, 보내면 "이것들만" 이다. 빠뜨린
 * 발주를 넣는 것이 가장 흔한 수정이고, 그러려고 인보이스를 지워야 할 이유는 없다.
 */
export type InvoiceUpdate = Partial<Omit<InvoiceInput, 'translatorId'>>

/* -------------------------------------------------------------------------- */
/* 리포트                                                                      */
/* -------------------------------------------------------------------------- */

export type ReportGroupBy =
  | 'date'
  | 'month'
  | 'year'
  | 'translator'
  | 'customer'
  | 'pm'
  | 'salesManager'
  | 'corp'
  | 'category'
  | 'langPair'
  | 'jobType'
  | 'jobCategory'

export interface ReportQuery {
  /** `YYYY-MM-DD`. 필수. */
  from: string
  to: string
  groupBy: ReportGroupBy
  customerId?: string | null
  pmId?: string | null
  salesManagerId?: string | null
  corpId?: string | null
  /**
   * 막대 그래프에 보여 줄 줄 수. 1~30(서버의 `REPORT_TOP_N_MAX`).
   *
   * 숫자가 아니라 **문자열**인 이유: 이 값은 `<select>` 의 `value` 에서 그대로 오고, 쿼리
   * 문자열로 나갈 때도 문자열이다. 중간에서 `Number()` 로 바꾸면 빈 값이 `0` 이 되고
   * (`Number('') === 0`), 0 은 서버 스키마가 거부하므로 "조회를 눌렀는데 400" 이 된다.
   * 서버의 `ReportTopNSchema` 가 문자열·숫자를 모두 받으니, 문자열로 흘려보내면 변환 지점이
   * 아예 없어서 이 함정이 생길 자리가 없다.
   *
   * 비어 있으면 서버 상한(1000줄)까지 돌려준다 — 화면은 항상 값을 보낸다.
   */
  limit?: string | null
}

/** 집계 한 줄. 세 값 모두 10진 문자열이다. margin = revenue - cost 를 서버가 계산한 값. */
export interface ReportLine {
  key: string
  label: string
  revenue: string
  cost: string
  margin: string
  /** 청구액 — 세금계산서·나라빌 + 선결제 소진 (팀장님 2026-12-17). */
  billed: string
  /** 정산액 — 정산 줄 + 선결제 소진. */
  settled: string
  /** 집행액 — IMC·MICE PO 전부, 번역 PO 는 승인 + 정산완료만. */
  executed: string
}

export interface ReportTotals {
  revenue: string
  cost: string
  margin: string
  billed: string
  settled: string
  executed: string
  /** 집계에 들어간 행 수. */
  rows: number
}

export interface ReportResult {
  query: ReportQuery
  totals: ReportTotals
  lines: ReportLine[]
  /**
   * 결과가 잘렸는지. 잘렸다면 합계는 **전체 합계가 아니다.**
   *
   * 이 값을 무시하면 화면이 부분 합계를 전체 합계처럼 보여 준다. 금액이 틀린 리포트는 없는
   * 리포트보다 나쁘다 — 그래서 화면은 이 값이 true 일 때 경고를 반드시 띄운다.
   */
  truncated: boolean
  /**
   * 이 응답을 만든 시각. **데이터의 기준 시점이 아니다.**
   *
   * 서버가 요청마다 원본 테이블을 집계하므로 "어디까지 반영된 데이터" 라는 개념이 없다 — 이
   * 값은 Lambda 가 응답을 조립한 순간이고, 숫자는 그 순간의 숫자다. 야간 집계표를 읽던 구조에
   * 서는 같은 필드가 "집계가 돌아간 시각" 을 뜻했고 그때는 반영 시점이었다. 이름이 그대로라서
   * 뜻도 그대로라고 읽기 쉬우니, 화면 라벨을 '집계 시각' 이 아니라 '조회 시각' 으로 두는 것
   * 까지가 이 필드의 계약이다 — ReportsView 의 해당 주석.
   */
  computedAt: string
}

/** 마감 임박 현황. 기본 기간은 오늘부터 7일. */
export interface WorkloadCounts {
  jobsDue: number
  posDue: number
  /** 발주가 아직 없는 작업 수. 원가가 비어 있으니 마진이 과대계상된 상태다. */
  jobsWithoutPo: number
}

/* -------------------------------------------------------------------------- */
/* 대시보드                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * '내 프로젝트' 의 정의. 이 값이 대시보드 두 개를 가르는 **유일한** 차이다.
 *
 * `sales` 는 `project.prj_mgr_id`(영업담당), `pm` 은 `project.prj_pm_id`(PM)를 나의 것으로 센다.
 * 한 사람이 어떤 프로젝트에서는 영업담당이고 다른 프로젝트에서는 PM 인 것이 정상이므로 두 숫자는
 * 서로 다르고, 어느 쪽을 보고 있는지는 화면 제목이 밝혀야 한다.
 */
export type DashboardRole = 'sales' | 'pm'

/** 대시보드 한 장. `GET /api/v0/dashboard/sales` 와 `GET /api/v0/dashboard/pm` 의 응답. */
export interface DashboardSummary {
  /**
   * 요청한 역할을 서버가 되돌려준 값.
   *
   * 캐시 두 개를 들고 있는 화면이 둘을 구별할 수 있게 하기 위한 것이다 — 탭을 옮긴 직후
   * 이전 역할의 응답이 잠깐 그려지는 일을 이 값으로 확인할 수 있다.
   */
  role: DashboardRole
  /** 삭제되지 않은 내 프로젝트 전부. 아래 세 타일을 읽는 분모다. */
  projects: number
  /** 진행. */
  inProgress: number
  /**
   * 납기일이 지났고 완료·취소가 아닌 것.
   *
   * **다른 두 타일과 겹친다.** 납기가 지난 진행 프로젝트는 진행이면서 동시에 지연이고, 납기가
   * 지난 보류 프로젝트는 보류이면서 동시에 지연이다. 셋은 같은 집합에 던지는 세 가지 질문이고
   * 집합의 분할이 아니므로 **합이 `projects` 와 같지 않다** — 화면이 그 사실을 적어 두어야
   * 한다. 그러지 않으면 담당자가 세 숫자를 더해 보고 데이터가 틀렸다고 판단한다.
   */
  overdue: number
  /** 보류. 레거시 화면의 'Holding 프로젝트' 타일. */
  onHold: number
  /**
   * 이 빌드가 모르는 `prj_state` 값을 가진 프로젝트 수.
   *
   * **0 이 아니면 위의 세 숫자를 믿을 수 없다.** `prj_state` 는 제약이 없는 자유 텍스트이고,
   * 운영 데이터의 어휘가 우리 목록과 다르면 타일은 오류 없이 0 을 가리킨다. 0 을 가리키는
   * 타일은 좋은 소식으로 읽히므로, 이 숫자가 옆에 있어야 '정말 없음' 과 '못 세었음' 이
   * 구별된다. 화면은 이 값이 0 보다 클 때 경고를 반드시 띄운다.
   */
  unrecognisedState: number
  /** 10진 문자열. 기간 제한 없는 **전체** 금액이다 — 화면 라벨이 그렇게 밝혀야 한다. */
  revenue: string
  cost: string
  margin: string
  /**
   * The projects waiting on somebody, and what the two roles mean by that.
   *
   *   * `pm` - projects assigned to me that I have NOT answered. Accept or reject them from here.
   *   * `sales` - my projects that are not accepted, whether nobody has answered yet or the PM
   *     rejected them. For a rejected one, `note` carries the reason.
   *
   * Part of the dashboard response rather than a second call: the reason a project came back is not
   * on the project row - see `DashboardAcceptanceOps` on the server for why it is not.
   */
  pendingAcceptance: DashboardAcceptanceRow[]
}

/** One row of the dashboard's acceptance panel. Smaller than `ProjectRow` on purpose. */
export interface DashboardAcceptanceRow {
  id: string
  prjCode: string
  prjName: string | null
  cusCodeName: string | null
  prjPmName: string | null
  prjMgrName: string | null
  prjEday: string | null
  acceptanceStatus: number
  /** The LATEST answer on this project. All three are null on one nobody has answered. */
  note: string | null
  answeredBy: string | null
  answeredAt: string | null
}

/** 선결제 (db/018, 팀장님 2026-11-30). 원화만, 합계 = 공급가 + 세액. */
export interface PrepaymentRow {
  id: string
  prepayCode: string
  customerId: string | null
  customerName: string | null
  /** 고객사 쪽 담당자. */
  contactName: string | null
  prepayName: string
  supplyAmount: string
  vatAmount: string
  totalAmount: string
  /** 선결제액 입금일 (YYYY-MM-DD). */
  paidDay: string | null
  /** 결제 방식 — 세금계산서 | 카드결제 | 현금영수증 (db/019). */
  payMethod: string | null
  /** 세금계산서 발행일 (결제 방식이 세금계산서일 때). */
  taxInvoiceDay: string | null
  /** 현금영수증 발행일 (결제 방식이 현금영수증일 때). */
  cashReceiptDay: string | null
  memo: string | null
  createdAt: string | null
  /** 충당된 금액 합 — 최대 합계. */
  usedAmount: string
  /** 잔액이 모자라 추가 정산이 필요한 금액 합. */
  overAmount: string
  jobCount: number
}

export interface PrepaymentInput {
  customerId?: string | null
  contactName?: string | null
  prepayName: string
  supplyAmount: string
  vatAmount: string
  paidDay?: string | null
  payMethod?: string | null
  taxInvoiceDay?: string | null
  cashReceiptDay?: string | null
  memo?: string | null
}

/** 장부 한 줄 = 연결된 작업 하나 (연결 순서). */
export interface PrepayLedgerRow {
  jobId: string
  jobCode: string | null
  jobName: string | null
  projectId: string
  prjCode: string | null
  prjName: string | null
  linkedAt: string | null
  supply: string | null
  vat: string | null
  total: string | null
  allocated: string | null
  shortfall: string | null
  balanceAfter: string | null
}

export interface PrepaymentDetail {
  prepayment: PrepaymentRow
  ledger: PrepayLedgerRow[]
}
