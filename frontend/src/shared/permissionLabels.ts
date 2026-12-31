/**
 * 역할 권한 이름표 — 운영관리 > 역할 관리 > 권한 편집 (팀장님 2026-12-10 개편).
 *
 * 창의 모양을 그대로 따른다: 탭 = 왼쪽 메뉴 묶음, 왼쪽 열 = 그 묶음의 메뉴(그 메뉴를 여는 권한),
 * 오른쪽 열 = 그 메뉴 안의 세부 권한. 메뉴 하나에 여는 권한 하나 (db/039 로 메뉴별 권한을 나눴다).
 *
 * 권한 하나의 이름·설명은 `PERMISSION_LABELS` 에 **한 번만** 적는다 — 시험이 서버 목록과 1:1 로 맞춰 본다.
 * 한 세부 권한이 두 메뉴에 걸리면(정산 입력) 탭 구조에서 이름으로 두 번 가리킨다.
 */
import {
  NEOTMS_PERMISSION_BILLING_REQUEST_READ,
  NEOTMS_PERMISSION_CUSTOMER_CREATE,
  NEOTMS_PERMISSION_CUSTOMER_DELETE,
  NEOTMS_PERMISSION_CUSTOMER_READ,
  NEOTMS_PERMISSION_CUSTOMER_UPDATE,
  NEOTMS_PERMISSION_DASHBOARD_IMC_READ,
  NEOTMS_PERMISSION_DASHBOARD_MICE_READ,
  NEOTMS_PERMISSION_DASHBOARD_PM_READ,
  NEOTMS_PERMISSION_DASHBOARD_SALES_READ,
  NEOTMS_PERMISSION_INVOICE_CREATE,
  NEOTMS_PERMISSION_INVOICE_DELETE,
  NEOTMS_PERMISSION_INVOICE_READ,
  NEOTMS_PERMISSION_INVOICE_SUBMISSION_READ,
  NEOTMS_PERMISSION_INVOICE_UPDATE,
  NEOTMS_PERMISSION_JOB_CREATE,
  NEOTMS_PERMISSION_JOB_DELETE,
  NEOTMS_PERMISSION_JOB_READ,
  NEOTMS_PERMISSION_JOB_UPDATE,
  NEOTMS_PERMISSION_MAINTENANCE_CREATE,
  NEOTMS_PERMISSION_MAINTENANCE_DELETE,
  NEOTMS_PERMISSION_MAINTENANCE_READ,
  NEOTMS_PERMISSION_MAINTENANCE_UPDATE,
  NEOTMS_PERMISSION_MY_INFO_READ,
  NEOTMS_PERMISSION_PAYMENT_PO_READ,
  NEOTMS_PERMISSION_PO_APPROVE,
  NEOTMS_PERMISSION_PAYMENT_PO_APPROVE,
  NEOTMS_PERMISSION_PO_CREATE,
  NEOTMS_PERMISSION_PO_DELETE,
  NEOTMS_PERMISSION_PO_EMAIL,
  NEOTMS_PERMISSION_PO_READ,
  NEOTMS_PERMISSION_PO_UPDATE,
  NEOTMS_PERMISSION_PREPAYMENT_READ,
  NEOTMS_PERMISSION_PROJECT_CREATE,
  NEOTMS_PERMISSION_PROJECT_DELETE,
  NEOTMS_PERMISSION_PROJECT_EMAIL,
  NEOTMS_PERMISSION_PROJECT_READ,
  NEOTMS_PERMISSION_PROJECT_UPDATE,
  NEOTMS_PERMISSION_REPORT_READ,
  NEOTMS_PERMISSION_ROLE_ADMIN,
  NEOTMS_PERMISSION_ERROR_REPORT_READ,
  NEOTMS_PERMISSION_PROJECT_BILLING_READ,
  NEOTMS_PERMISSION_PROJECT_BILLING_REQUEST,
  NEOTMS_PERMISSION_PROJECT_BILLING_SECTION,
  NEOTMS_PERMISSION_PROJECT_BILLING_WRITE,
  NEOTMS_PERMISSION_WORKSPACE_PM_SHEET,
  NEOTMS_PERMISSION_WORKSPACE_SALES_SHEET,
  NEOTMS_PERMISSION_INVOICE_SUBMISSION_PROCESS,
  NEOTMS_PERMISSION_SETTLEMENT_DELETE,
  NEOTMS_PERMISSION_FX_RATE_ADMIN,
  NEOTMS_PERMISSION_PREPAYMENT_WRITE,
  NEOTMS_PERMISSION_WORKSPACE_IMC_SHEET,
  NEOTMS_PERMISSION_WORKSPACE_MICE_SHEET,
  NEOTMS_PERMISSION_PO_FINANCE_VIEW,
  NEOTMS_PERMISSION_PM_OWN_VIEW,
  NEOTMS_PERMISSION_PROJECT_TEMPLATE,
  NEOTMS_PERMISSION_SETTLEMENT_READ,
  NEOTMS_PERMISSION_STAFF_READ,
  NEOTMS_PERMISSION_STAFF_UPDATE,
  NEOTMS_PERMISSION_TRANSLATOR_CREATE,
  NEOTMS_PERMISSION_TRANSLATOR_DELETE,
  NEOTMS_PERMISSION_TRANSLATOR_READ,
  NEOTMS_PERMISSION_TRANSLATOR_UPDATE,
  NEOTMS_PERMISSION_WORKSPACE_READ,
  NEOTMS_USER_ATTRIBUTE_PM,
  NEOTMS_USER_ATTRIBUTE_HR_MANAGEMENT,
  NEOTMS_USER_ATTRIBUTE_IMC,
  NEOTMS_USER_ATTRIBUTE_MICE,
  NEOTMS_USER_ATTRIBUTE_SALES_MANAGER,
  NEOTMS_USER_ATTRIBUTE_SUPERUSER,
} from '@/apis/neotms.authorities'

export interface PermissionLabel {
  name: string
  label: string
  /** 그 권한으로 무엇을 할 수 있는지 한 줄. */
  hint: string
  /** 켜기 전에 한 번 더 생각할 권한 — 창에 '주의' 표시. */
  sensitive?: true
}

export const PERMISSION_LABELS: readonly PermissionLabel[] = [
  { name: NEOTMS_PERMISSION_DASHBOARD_SALES_READ, label: '대시보드(영업)', hint: '영업 담당자용 요약 화면을 연다.' },
  { name: NEOTMS_PERMISSION_DASHBOARD_PM_READ, label: '대시보드(PM)', hint: 'PM 용 요약 화면을 연다.' },
  { name: NEOTMS_PERMISSION_DASHBOARD_MICE_READ, label: '대시보드(MICE)', hint: '모든 MICE 프로젝트 현황 시트를 연다. MICE 역할·시스템관리자가 함께 고친다.' },
  { name: NEOTMS_PERMISSION_DASHBOARD_IMC_READ, label: '대시보드(IMC)', hint: '팀 IMC 프로젝트 관리 현황 시트를 연다. 같은 팀 사람들이 함께 보고 고친다.' },
  { name: NEOTMS_PERMISSION_WORKSPACE_READ, label: '나의 업무', hint: '업무 워크시트(PM·영업·IMC 시트)를 연다. 어떤 시트가 보이는지는 그 사람의 속성(영업담당·IMC 등)이 정한다.' },
  { name: NEOTMS_PERMISSION_PROJECT_READ, label: '프로젝트', hint: '프로젝트 목록과 상세를 연다.' },
  { name: NEOTMS_PERMISSION_PROJECT_CREATE, label: '등록', hint: '새 프로젝트를 만든다.' },
  { name: NEOTMS_PERMISSION_PROJECT_UPDATE, label: '수정', hint: '고객사·기간·담당자·금액을 고친다.' },
  { name: NEOTMS_PERMISSION_PROJECT_DELETE, label: '삭제', hint: '프로젝트를 삭제 처리한다. 달린 작업과 PO 도 함께 보이지 않게 된다.', sensitive: true },
  { name: NEOTMS_PERMISSION_PROJECT_EMAIL, label: '인계메일 발송', hint: '프로젝트 내용을 메일로 보낸다(인계 메일).' },
  { name: NEOTMS_PERMISSION_JOB_READ, label: '작업', hint: '작업 목록과 상세를 연다.' },
  { name: NEOTMS_PERMISSION_JOB_CREATE, label: '등록', hint: '프로젝트에 작업을 추가한다.' },
  { name: NEOTMS_PERMISSION_JOB_UPDATE, label: '수정', hint: '작업의 내용·기간·금액을 고친다.' },
  { name: NEOTMS_PERMISSION_JOB_DELETE, label: '삭제', hint: '작업을 삭제 처리한다.' },
  { name: NEOTMS_PERMISSION_PO_READ, label: 'PO', hint: 'PO 목록과 상세, 발주서 출력본을 연다.' },
  { name: NEOTMS_PERMISSION_PO_CREATE, label: '등록', hint: '작업에 PO 를 만든다. PM 의 일상 업무다.' },
  { name: NEOTMS_PERMISSION_PO_UPDATE, label: '수정', hint: 'PO 의 단가·수량·기간을 고친다. 금액을 바꾸는 권한이다.' },
  { name: NEOTMS_PERMISSION_PO_DELETE, label: '삭제', hint: 'PO 를 삭제 처리한다.' },
  { name: NEOTMS_PERMISSION_PO_APPROVE, label: '승인', hint: 'PO 금액을 승인한다. PO 를 등록하는 사람이 승인까지 하는 흐름이면 등록과 함께 준다. 승인되지 않은 PO 는 출력도 발송도 되지 않는다.' },
  { name: NEOTMS_PERMISSION_PO_EMAIL, label: '발주서 발송', hint: '아직 기능이 없다. 발주서를 메일로 보내는 화면이 생기면 이 권한이 그 문을 지킨다.' },
  { name: NEOTMS_PERMISSION_INVOICE_SUBMISSION_READ, label: '인보이스 확인·제출', hint: '벤더 인보이스를 올려 PO 를 확인하고 경영지원부에 제출하는 화면을 연다.' },
  { name: NEOTMS_PERMISSION_CUSTOMER_READ, label: '고객사', hint: '고객사 목록과 담당자를 연다.' },
  { name: NEOTMS_PERMISSION_CUSTOMER_CREATE, label: '등록', hint: '고객사를 등록한다.' },
  { name: NEOTMS_PERMISSION_CUSTOMER_UPDATE, label: '수정', hint: '고객사 정보와 담당자를 고친다.' },
  { name: NEOTMS_PERMISSION_CUSTOMER_DELETE, label: '삭제', hint: '고객사를 삭제 처리한다.' },
  { name: NEOTMS_PERMISSION_TRANSLATOR_READ, label: '번역가', hint: '번역가 명부와 단가를 연다.' },
  { name: NEOTMS_PERMISSION_TRANSLATOR_CREATE, label: '등록', hint: '번역가를 등록한다.' },
  { name: NEOTMS_PERMISSION_TRANSLATOR_UPDATE, label: '수정', hint: '연락처·계좌·단가를 고친다.' },
  { name: NEOTMS_PERMISSION_TRANSLATOR_DELETE, label: '삭제', hint: '번역가를 삭제 처리한다.' },
  { name: NEOTMS_PERMISSION_PAYMENT_PO_READ, label: 'PO 승인·정산', hint: '기간별 PO 의 승인·지급 상태를 보는 화면을 연다. 이 화면의 승인·정산·인보이스 발행은 아래 세부 권한으로 준다.' },
  { name: NEOTMS_PERMISSION_PAYMENT_PO_APPROVE, label: '승인', hint: '결제 > PO 승인·정산 화면에서 PO 금액을 승인·미승인하고 품의를 올린다. 업무 화면의 PO 승인과는 따로다.' },
  { name: NEOTMS_PERMISSION_INVOICE_READ, label: '번역가 인보이스', hint: '번역가 인보이스 목록과 상세를 연다.' },
  { name: NEOTMS_PERMISSION_INVOICE_CREATE, label: '인보이스 발행', hint: '번역가 인보이스를 만든다.' },
  { name: NEOTMS_PERMISSION_INVOICE_UPDATE, label: '정산 입력', hint: '입금 사실과 금액을 적는다 — 번역가 인보이스와 PO 승인·정산 화면 둘 다에 쓰인다.' },
  { name: NEOTMS_PERMISSION_INVOICE_DELETE, label: '인보이스 취소', hint: '발행한 인보이스를 취소한다.' },
  { name: NEOTMS_PERMISSION_PREPAYMENT_READ, label: '선결제', hint: '선결제 장부 화면을 연다. (프로젝트·작업 창에서 선결제를 고르는 것은 이 권한과 상관없이 된다.)' },
  { name: NEOTMS_PERMISSION_BILLING_REQUEST_READ, label: '청구 요청', hint: '청구 요청 목록을 열고 [발행 완료]·[반려]로 처리한다.' },
  { name: NEOTMS_PERMISSION_SETTLEMENT_READ, label: '정산 확인', hint: '정산 확인 화면을 열고 정산 내역을 일괄 등록한다.' },
  { name: NEOTMS_PERMISSION_FX_RATE_ADMIN, label: '환율 설정', hint: '원화 환산에 쓰는 환율을 지정·해제한다. 회사 전체의 원화 금액이 함께 바뀐다.', sensitive: true },
  { name: NEOTMS_PERMISSION_REPORT_READ, label: '보고서', hint: '기간별·법인별·고객별·번역가별·PM별·사업분야별 매출·청구·정산·지출·집행·수익 집계를 연다(엑셀 다운로드 포함). 회사 전체 실적이 보인다.' },
  { name: NEOTMS_PERMISSION_MAINTENANCE_READ, label: '각종 코드 및 변수 관리', hint: '폐기된 코드까지 포함한 전체 목록을 연다.' },
  { name: NEOTMS_PERMISSION_MAINTENANCE_CREATE, label: '등록', hint: '새 코드를 추가한다.' },
  { name: NEOTMS_PERMISSION_MAINTENANCE_UPDATE, label: '수정', hint: '코드의 이름·순서·사용 여부를 고친다. 모든 화면의 드롭다운이 바뀐다.' },
  { name: NEOTMS_PERMISSION_MAINTENANCE_DELETE, label: '삭제', hint: '아무도 쓰지 않는 코드를 지운다.' },
  { name: NEOTMS_PERMISSION_STAFF_READ, label: '사용자 관리', hint: '직원 목록과 각자의 역할을 연다.' },
  { name: NEOTMS_PERMISSION_STAFF_UPDATE, label: '역할 배정·정보 수정', hint: '다른 사람의 역할을 바꾼다. 이 권한을 가진 사람은 누구에게든(자기 자신에게도) 어떤 역할이든 줄 수 있다.', sensitive: true },
  { name: NEOTMS_PERMISSION_ROLE_ADMIN, label: '역할 관리', hint: '역할을 만들고 역할마다 권한을 정하는 이 화면을 연다. 이 권한을 가진 사람은 어느 역할에든 모든 권한을 줄 수 있다.', sensitive: true },
  { name: NEOTMS_PERMISSION_PROJECT_BILLING_READ, label: '프로젝트 청구', hint: '업무 > 프로젝트 청구 화면을 열어, 프로젝트별 [청구 요청]·[청구] 를 한 번에 처리한다.' },
  { name: NEOTMS_PERMISSION_PROJECT_BILLING_REQUEST, label: '청구 요청', hint: '프로젝트 상세에서 [청구 요청] 버튼을 눌러 경영지원부에 청구를 요청한다. 청구 요청 화면에서 처리하는 것은 결제 > 청구 요청 권한이다.' },
  { name: NEOTMS_PERMISSION_PROJECT_BILLING_WRITE, label: '청구·정산 등록', hint: '프로젝트 수정 창의 [청구·정산] 탭과 [청구·정산 등록]·[+ 확인 추가] 버튼을 쓴다(상세의 버튼은 \'청구·정산 확인 칸\' 권한도 있어야 보인다). 끄면 탭과 버튼이 숨고 저장도 막힌다.' },
  { name: NEOTMS_PERMISSION_PROJECT_BILLING_SECTION, label: '청구·정산 확인 칸', hint: '프로젝트 상세 아래쪽의 청구 확인·정산 확인 칸을 본다. 끄면 이 칸이 통째로 숨는다.' },
  { name: NEOTMS_PERMISSION_WORKSPACE_PM_SHEET, label: 'PM 업무 워크시트', hint: '나의 업무에서 PM 업무 워크시트를 쓴다. 같은 시트를 쓰는 사람끼리 서로의 시트를 보는 묶음은 PM 역할 기준이다.' },
  { name: NEOTMS_PERMISSION_WORKSPACE_SALES_SHEET, label: '영업 업무 워크시트', hint: '나의 업무에서 영업 업무 워크시트를 쓴다.' },
  { name: NEOTMS_PERMISSION_INVOICE_SUBMISSION_PROCESS, label: '제출된 인보이스 처리', hint: '제출된 인보이스를 확인하고 지급 처리한다. 결제 메뉴의 인보이스 숫자 배지도 이 권한이 있어야 뜬다.' },
  { name: NEOTMS_PERMISSION_SETTLEMENT_DELETE, label: '삭제', hint: '정산 확인 화면에서 정산 내역과 이월금을 삭제·수정한다.' },
  { name: NEOTMS_PERMISSION_PREPAYMENT_WRITE, label: '등록·수정·삭제', hint: '선결제를 만들고 고치고 지운다. (보기만 하는 것은 선결제 권한.)' },
  { name: NEOTMS_PERMISSION_WORKSPACE_IMC_SHEET, label: 'IMC 업무 워크시트', hint: '나의 업무에서 IMC 업무 워크시트를 쓰고, 이 시트의 주인 목록에 오른다. 켠 역할의 사람만 보인다 — 직원 속성과 상관없다.' },
  { name: NEOTMS_PERMISSION_WORKSPACE_MICE_SHEET, label: 'MICE 업무 워크시트', hint: '나의 업무에서 MICE 업무 워크시트를 쓰고, MICE 대시보드를 고친다. 켠 역할의 사람만 보인다 — 직원 속성·역할 이름과 상관없다.' },
  { name: NEOTMS_PERMISSION_PO_FINANCE_VIEW, label: '경영지원부 화면', hint: 'PO 목록이 \'승인된 것\' 기본으로 열리고, PO 창의 세금·지급 칸을 고칠 수 있다. 경영지원부 역할에 켠다.' },
  { name: NEOTMS_PERMISSION_PM_OWN_VIEW, label: 'PM 화면', hint: 'PO·작업 목록이 \'내 것\' 위주로 열리고 금액·인보이스 조건이 숨는다. 시스템관리자와 경영지원부 화면 권한이 있는 사람은 이 권한이 있어도 전체 화면을 본다.' },
  { name: NEOTMS_PERMISSION_PROJECT_TEMPLATE, label: '템플릿 프로젝트 생성', hint: '프로젝트 목록의 [템플릿 프로젝트 생성] 단추로 날짜별 프로젝트·세부작업·PO 를 한꺼번에 만들고(PO 는 자동 승인), 템플릿을 만들고 고친다. 프로젝트·작업·PO 만들기와 PO 승인 권한도 함께 있어야 끝까지 만들어진다.' },
  { name: NEOTMS_PERMISSION_ERROR_REPORT_READ, label: '오류보고', hint: '직원들이 [오류 보고] 로 보낸 보고(캡처·행동 기록)를 보고 처리 체크를 한다. 새 보고 알림도 받는다.' },
  { name: NEOTMS_PERMISSION_MY_INFO_READ, label: '내 정보', hint: '내 정보 메뉴(내 연락처·하이웍스 계정 저장)를 연다. 끄면 메뉴만 숨고 메일 보내기 등은 그대로 된다.' },
]

const byName = new Map(PERMISSION_LABELS.map((p) => [p.name, p]))
const label = (name: string): PermissionLabel => byName.get(name)!

/** 왼쪽 열의 메뉴 한 줄 — 메뉴를 여는 권한과 그 안의 세부 권한. */
export interface PermissionMenu {
  read: PermissionLabel
  details: readonly PermissionLabel[]
}

/** 탭 하나 = 왼쪽 메뉴 묶음 하나 (시스템관리자 화면 기준 순서). */
export interface PermissionTab {
  id: string
  label: string
  menus: readonly PermissionMenu[]
}

const tab = (id: string, tabLabel: string, menus: readonly (readonly [string, readonly string[]])[]): PermissionTab => ({
  id,
  label: tabLabel,
  menus: menus.map(([read, details]) => ({ read: label(read), details: details.map(label) })),
})

export const PERMISSION_TABS: readonly PermissionTab[] = [
  tab('dashboard', '대시보드', [
    [NEOTMS_PERMISSION_DASHBOARD_SALES_READ, []],
    [NEOTMS_PERMISSION_DASHBOARD_PM_READ, []],
    [NEOTMS_PERMISSION_DASHBOARD_IMC_READ, []],
    [NEOTMS_PERMISSION_DASHBOARD_MICE_READ, []],
  ]),
  tab('sheet', '업무 워크시트', [
    [NEOTMS_PERMISSION_WORKSPACE_READ, [NEOTMS_PERMISSION_WORKSPACE_PM_SHEET, NEOTMS_PERMISSION_WORKSPACE_SALES_SHEET, NEOTMS_PERMISSION_WORKSPACE_IMC_SHEET, NEOTMS_PERMISSION_WORKSPACE_MICE_SHEET]],
  ]),
  tab('work', '업무', [
    [NEOTMS_PERMISSION_PROJECT_READ, [NEOTMS_PERMISSION_PROJECT_CREATE, NEOTMS_PERMISSION_PROJECT_UPDATE, NEOTMS_PERMISSION_PROJECT_DELETE, NEOTMS_PERMISSION_PROJECT_EMAIL, NEOTMS_PERMISSION_PROJECT_BILLING_REQUEST, NEOTMS_PERMISSION_PROJECT_BILLING_SECTION, NEOTMS_PERMISSION_PROJECT_BILLING_WRITE, NEOTMS_PERMISSION_PROJECT_TEMPLATE]],
    [NEOTMS_PERMISSION_JOB_READ, [NEOTMS_PERMISSION_JOB_CREATE, NEOTMS_PERMISSION_JOB_UPDATE, NEOTMS_PERMISSION_JOB_DELETE]],
    [NEOTMS_PERMISSION_PO_READ, [NEOTMS_PERMISSION_PO_CREATE, NEOTMS_PERMISSION_PO_UPDATE, NEOTMS_PERMISSION_PO_DELETE, NEOTMS_PERMISSION_PO_APPROVE, NEOTMS_PERMISSION_PO_EMAIL, NEOTMS_PERMISSION_PO_FINANCE_VIEW, NEOTMS_PERMISSION_PM_OWN_VIEW]],
    [NEOTMS_PERMISSION_INVOICE_SUBMISSION_READ, [NEOTMS_PERMISSION_INVOICE_SUBMISSION_PROCESS]],
    [NEOTMS_PERMISSION_PROJECT_BILLING_READ, []],
  ]),
  tab('party', '고객', [
    [NEOTMS_PERMISSION_CUSTOMER_READ, [NEOTMS_PERMISSION_CUSTOMER_CREATE, NEOTMS_PERMISSION_CUSTOMER_UPDATE, NEOTMS_PERMISSION_CUSTOMER_DELETE]],
  ]),
  tab('trn', '번역가', [
    [NEOTMS_PERMISSION_TRANSLATOR_READ, [NEOTMS_PERMISSION_TRANSLATOR_CREATE, NEOTMS_PERMISSION_TRANSLATOR_UPDATE, NEOTMS_PERMISSION_TRANSLATOR_DELETE]],
  ]),
  tab('payment', '결제', [
    [NEOTMS_PERMISSION_PAYMENT_PO_READ, [NEOTMS_PERMISSION_PAYMENT_PO_APPROVE, NEOTMS_PERMISSION_INVOICE_UPDATE, NEOTMS_PERMISSION_INVOICE_CREATE]],
    [NEOTMS_PERMISSION_INVOICE_READ, [NEOTMS_PERMISSION_INVOICE_CREATE, NEOTMS_PERMISSION_INVOICE_UPDATE, NEOTMS_PERMISSION_INVOICE_DELETE]],
    [NEOTMS_PERMISSION_PREPAYMENT_READ, [NEOTMS_PERMISSION_PREPAYMENT_WRITE]],
    [NEOTMS_PERMISSION_BILLING_REQUEST_READ, []],
    [NEOTMS_PERMISSION_SETTLEMENT_READ, [NEOTMS_PERMISSION_SETTLEMENT_DELETE]],
    [NEOTMS_PERMISSION_FX_RATE_ADMIN, []],
  ]),
  tab('insight', '리포트', [
    [NEOTMS_PERMISSION_REPORT_READ, []],
  ]),
  tab('admin', '운영관리', [
    [NEOTMS_PERMISSION_MAINTENANCE_READ, [NEOTMS_PERMISSION_MAINTENANCE_CREATE, NEOTMS_PERMISSION_MAINTENANCE_UPDATE, NEOTMS_PERMISSION_MAINTENANCE_DELETE]],
    [NEOTMS_PERMISSION_STAFF_READ, [NEOTMS_PERMISSION_STAFF_UPDATE]],
    [NEOTMS_PERMISSION_ROLE_ADMIN, []],
    [NEOTMS_PERMISSION_ERROR_REPORT_READ, []],
  ]),
  tab('me', '내 정보', [
    [NEOTMS_PERMISSION_MY_INFO_READ, []],
  ]),
]

/** 탭 안의 모든 권한 이름 (메뉴 + 세부). */
export const tabPermissions = (t: PermissionTab): string[] => [...new Set(t.menus.flatMap((m) => [m.read.name, ...m.details.map((d) => d.name)]))]

export const LABELLED_PERMISSIONS: readonly string[] = PERMISSION_LABELS.map((p) => p.name)

export interface AttributeLabel {
  name: string
  label: string
  hint: string
  sensitive?: true
}

/**
 * The per-person attributes.
 *
 * Deliberately worded as "may be named as", not "can do". Nothing here opens a screen, and that is
 * the distinction the 사용자 관리 screen has to make legible: somebody can hold the PM role and not
 * the PM attribute, which means they do PM work but cannot be recorded as a project's PM.
 */
export const ATTRIBUTE_LABELS: readonly AttributeLabel[] = [
  {
    name: NEOTMS_USER_ATTRIBUTE_SALES_MANAGER,
    label: '영업담당',
    hint: '프로젝트의 영업담당으로 지정될 수 있다. 프로젝트 폼의 영업담당 피커가 이 속성을 가진 사람만 보여 준다.',
  },
  {
    name: NEOTMS_USER_ATTRIBUTE_PM,
    label: 'PM',
    hint: '프로젝트와 작업의 PM 으로 지정될 수 있다. 영업담당과 함께 가질 수 있다 — 두 역할을 겸하는 사람이 자기를 PM 으로 둔 프로젝트를 만드는 것은 정상이다.',
  },
  /*
   * 아래 셋은 **지정 대상이 아니다.**
   *
   * 위 둘은 칸을 지킨다 — 프로젝트의 영업담당·PM 칸에 이 속성이 없는 사람을 적으면 서버가
   * 거절한다. 이 셋에는 대응하는 칸이 없으므로(어느 표에도 'IMC 매니저' 칸은 없다) 지금은
   * **사람에 대한 사실**일 뿐이고, 그래서 설명도 "~로 지정될 수 있다" 가 아니라 소속을 적는
   * 말로 쓴다. 서버의 `NEOTMS_ASSIGNABLE_ATTRIBUTES` 에 들어 있지 않은 것이 그 차이다.
   */
  {
    name: NEOTMS_USER_ATTRIBUTE_HR_MANAGEMENT,
    label: '경영지원부',
    hint: '경영지원부 소속임을 나타낸다. 메뉴는 역할 권한이 정한다(청구 요청·정산 확인도 2026-12-10 부터 역할 권한). 인보이스 확인·제출의 경영지원부 칸·지급 처리와 청구 알림 받는 사람에 쓰인다.',
  },
  {
    name: NEOTMS_USER_ATTRIBUTE_IMC,
    label: 'IMC 매니저',
    hint: 'IMC 업무를 맡는 사람임을 나타낸다. 업무 구분이 IMC 인 프로젝트와는 별개의 값이다 — 이쪽은 사람, 그쪽은 일이다.',
  },
  {
    name: NEOTMS_USER_ATTRIBUTE_MICE,
    label: 'MICE 매니저',
    hint: 'MICE 업무를 맡는 사람임을 나타낸다. IMC 매니저와 함께 가질 수 있다.',
  },
  {
    name: NEOTMS_USER_ATTRIBUTE_SUPERUSER,
    label: '시스템관리자',
    hint: '**모든 권한 검사를 통과한다.** 역할에 무엇이 들어 있든 상관없이 모든 화면이 열리고, 역할 관리 화면(역할의 권한을 바꾸는 화면)에 들어갈 수 있는 것도 이 속성뿐이다. 역할 설정이 잘못되어 아무도 들어갈 수 없게 됐을 때의 복구 경로이기도 하다. 열람 범위는 넓히지 않는다 — 어느 행을 보는지는 별개의 설정이다.',
    sensitive: true,
  },
]
