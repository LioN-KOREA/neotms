import type { CodeRow } from './neotms.types'

/**
 * 상태값·구분값 목록.
 *
 * ## 서버에서 오는 코드와 여기 적힌 코드는 다른 것이다
 *
 * 이 파일의 목록은 **코드 테이블이 없는 자유 입력 컬럼**의 선택지다 — 진행 상태, 세금계산서
 * 상태, 통화. DB 에 `sys_code` 행이 없으므로 어딘가에는 적혀 있어야 하고, 그 어딘가가 여기다.
 *
 * 반대로 분야·작업 종류·단가 단위·언어·사용 프로그램은 `sys_code` 에 있고, 22개 컬럼이 그것을
 * 외래키로 참조한다. 그 다섯은 **서버에서 받아야 한다**(`useCodeOptions`) — 여기 적어 두면
 * 유지보수 화면에서 추가한 코드가 드롭다운에 나타나지 않는다. 아래 `WORK_CODES` 와
 * `UNIT_CODES` 가 남아 있는 것은 그 과도기의 대비책이며, 쓰임은 `codesToOptions` 주석에 있다.
 *
 * ## 아래 목록은 전부 잠정(PROVISIONAL)이다
 *
 * 레거시 LKTMS 의 `PRJ_STATE`, `JOB_STATE`, `PO_STATE` 는 코드 테이블이 없는 `nvarchar` 자유
 * 입력 컬럼이고, 값의 집합은 ASP 페이지 안에 하드코딩되어 있었다. 즉 **실제로 쓰이는 값은
 * 운영 데이터를 읽어야만 알 수 있다.** 백엔드도 그래서 이 컬럼들을 `text(50)` 자유 입력으로
 * 두었다(neotms.schemas.ts) — 지금 집합을 못 박으면 마이그레이션된 행의 절반이 스키마 검증에
 * 걸려 저장이 안 된다.
 *
 * 아래 목록은 화면에 쓸 만한 선택지를 제공하기 위한 것이고, 운영 데이터 확인 후 고쳐야 한다.
 * 고칠 때 기존 행은 건드릴 필요가 없다 — 그게 `codeOptions` 가 존재하는 이유다.
 */

export interface CodeOption {
  readonly value: string
  readonly label: string
}

const opt = (value: string, label?: string): CodeOption => ({ value, label: label ?? value })

/**
 * 진행 중을 뜻하는 상태값. 화면이 이 값으로 **거르기** 때문에 이름이 붙어 있다.
 *
 * 대시보드의 '나의 진행중인 프로젝트 목록' 이 `state: PROJECT_STATE_ACTIVE` 로 목록을 읽는다.
 * 거기에 `'진행'` 을 직접 적으면 이 파일의 목록과 그 화면이 **서로 독립적인 추측**이 되고, 그
 * 추측이 운영 데이터와 어긋나는 날 목록은 오류 없이 0건이 된다 — 비어 있는 목록은 '없음' 으로
 * 읽히므로 아무도 눈치채지 못한다. 서버가 같은 이유로 NeotmsProjectStates.ts 를 두고 있고, 이
 * 상수는 그 모듈의 `PROJECT_STATE_ACTIVE` 와 같은 값이어야 한다(운영 데이터 확인 시 함께 고친다).
 */
export const PROJECT_STATE_ACTIVE = '진행'

/**
 * 프로젝트가 **시작하는** 상태. 등록 폼의 기본값이기 때문에 이름이 붙어 있다.
 *
 * 전에는 '진행' 이 기본값이었고, 그건 사실이 아닌 쪽으로 기운 기본값이었다 — 프로젝트는 견적을
 * 내는 단계에서 등록되고, 수주 여부는 그 다음에 결정된다. 기본값이 '진행' 이면 아직 따지 못한
 * 일이 대시보드의 '나의 진행중인 프로젝트' 에 섞이고, 그 목록을 신뢰할 수 없게 되는 쪽이
 * 담당자가 상태를 한 번 더 고르는 것보다 비싸다.
 */
export const PROJECT_STATE_QUOTE = '견적'

/** 납품 — 일은 끝났고 청구는 아직 (팀장님 2026-12-04: 옛 '완료'). */
export const PROJECT_STATE_DONE = '납품'
/** 늦었는지 따지지 않는 상태 (서버 PROJECT_STATES_CLOSED 와 같은 값). '청구·정산'·'종료' 는 db/027 에서 빠짐 — 청구상태·정산상태로. */
export const PROJECT_STATES_CLOSED: readonly string[] = [PROJECT_STATE_DONE, '취소', '완료', '종료']

/** IMC·MICE 프로젝트 (IMC 2026-12-08, MICE 2026-12-31): '납품' 대신 '완료', 업무 워크시트에서 [아카이빙] 하면 '종료'. */
export const PROJECT_STATE_IMC_DONE = '완료'
export const PROJECT_STATE_IMC_ENDED = '종료'

/** 프로젝트 진행 상태. 첫 항목이 등록 기본값이다 — `PROJECT_STATE_QUOTE` 주석 참고. */
export const PROJECT_STATES: readonly CodeOption[] = [
  opt(PROJECT_STATE_QUOTE),
  opt(PROJECT_STATE_ACTIVE),
  opt('납품', '납품'),
  opt('보류', '보류'),
  opt('취소', '취소'),
]

/** 목록 거르기용 — 번역의 다섯 + IMC·MICE 의 완료·종료. 등록·수정에는 쓰지 않는다. */
export const PROJECT_FILTER_STATES = (): readonly CodeOption[] => [...PROJECT_STATES, opt(PROJECT_STATE_IMC_DONE), opt(PROJECT_STATE_IMC_ENDED)]

/** IMC·MICE 프로젝트의 진행 상태 — 견적 / 진행 / 완료 / 보류 / 취소 (+ 아카이빙된 '종료'). */
export const IMC_PROJECT_STATES: readonly CodeOption[] = [
  opt(PROJECT_STATE_QUOTE),
  opt(PROJECT_STATE_ACTIVE),
  opt(PROJECT_STATE_IMC_DONE, PROJECT_STATE_IMC_DONE),
  opt('보류', '보류'),
  opt('취소', '취소'),
  opt(PROJECT_STATE_IMC_ENDED, `${PROJECT_STATE_IMC_ENDED} (아카이빙)`),
]

/** 그 프로젝트에 맞는 진행 상태 목록. */
export const projectStatesFor = (imcOrMice: boolean): readonly CodeOption[] => (imcOrMice ? IMC_PROJECT_STATES : PROJECT_STATES)

/**
 * 작업이 **시작하는** 상태. 이름이 붙은 이유는 `PROJECT_STATE_QUOTE` 와 같다 — 등록 폼의
 * 기본값이고, 복제한 작업이 되돌려지는 값이다(ProjectDetailView 의 복제 주석).
 *
 * 복제 쪽이 특히 리터럴로 적을 수 없는 자리다. '검수' 까지 간 작업을 복제했는데 새 작업이
 * 그대로 '검수' 로 태어나면, 아무도 손대지 않은 일이 검수 대기 목록에 섞인다.
 */
export const JOB_STATE_WAITING = '대기'

/** 작업 '진행' — IMC·MICE 작업의 등록 기본값 (팀장님 2026-12-10). */
export const JOB_STATE_IN_PROGRESS = '진행'

/** 작업(JOB) 진행 상태. 첫 항목이 등록 기본값이다. */
export const JOB_STATES: readonly CodeOption[] = [
  opt(JOB_STATE_WAITING),
  opt('진행', '진행'),
  opt('검수', '검수'),
  opt('완료', '완료'),
  opt('취소', '취소'),
  // '일부청구'·'전체청구' 는 뺐다 (팀장님 2026-12-15, db/046) — 청구는 프로젝트 청구상태(청구 칸)가 말한다.
]

/** 세금계산서 발행 상태. 프로젝트와 발주가 같은 집합을 쓴다. */
export const INVOICE_STATES: readonly CodeOption[] = [
  opt('미발행', '미발행'),
  opt('발행', '발행'),
  opt('보류', '보류'),
]

/*
 * 정산(입·출금) 상태의 세 값. 화면이 이 값으로 **비교한다** — 리터럴로 적으면 한 글자만 틀려도
 * 조건이 영원히 거짓이 되고 화면은 오류 없이 아무것도 하지 않는다. (PO 는 승인 여부와 이 정산
 * 상태 두 가지만 가진다. db/053 이 PO 진행 상태를 없앴다.)
 */

/** 미정산 — 아직 한 푼도 나가지 않았다. 모든 발주가 여기서 시작한다. */
export const MONEY_STATE_UNPAID = '미정산'

/** 부분정산 — 일부만 지급됨. */
export const MONEY_STATE_PARTIAL = '부분정산'

/** 정산완료 — 전액 지급됨. */
export const MONEY_STATE_PAID = '정산완료'

/** 입·출금 상태. */
export const MONEY_STATES: readonly CodeOption[] = [
  opt(MONEY_STATE_UNPAID),
  opt(MONEY_STATE_PARTIAL),
  opt(MONEY_STATE_PAID),
]

/**
 * 선결제 (db/018, 팀장님 2026-11-30). 프로젝트 입금 상태로만 쓰이고 DB 트리거가 맞춘다 — 작업 모두가 선결제로
 * 충당되면 '선결제 정산', 모자란 금액(부족액 + 선결제 없는 작업)이 남으면 '추가 정산 필요'.
 */
export const MONEY_STATE_PREPAID = '선결제 정산'
export const MONEY_STATE_EXTRA = '추가 정산 필요'

/** 프로젝트 입금 상태 — PO·인보이스의 MONEY_STATES 에 선결제 둘을 더한 것. */
export const PROJECT_MONEY_STATES: readonly CodeOption[] = [
  ...MONEY_STATES,
  opt(MONEY_STATE_PREPAID),
  opt(MONEY_STATE_EXTRA),
]

/**
 * 통화. **이 일곱 개가 전부다.**
 *
 * 다른 목록들과 달리 서버에서 받아오지 않는다 — 통화 조회 엔드포인트는 없다. 이 상수와
 * `db/010_currency.sql` 의 seed, 그리고 람다의 `CURRENCY_CODES`(NeotmsCurrency.ts)가 맞물린
 * 한 벌이고, 세 곳이 어긋나지 않도록 테스트가 비교한다. 어긋나면 **고를 수는 있는데 저장은
 * 안 되는 값**이 드롭다운에 생기고, 사용자는 필드 이름이 아니라 제약 조건 이름을 보게 된다.
 *
 * 환율은 **저장된 값이 아니라 조회 시점의 시세**로 환산된다(`fx_rate_latest`). 단, 한 번
 * 원화로 환산해 정산한 행은 그 금액이 영구히 고정된다 — 두 경우를 가르는 것이 `coinRate` 이고,
 * 전체 규칙은 람다의 `NeotmsMoney.ts` 헤더에 있다.
 *
 * 중국 위안은 `CNY` 가 아니라 **`CNH`(역외 위안)** 다. 한국수출입은행이 고시하는 쪽이 CNH 이고
 * (CNY 는 고시표에 아예 없다), 중국 고객이 국내 결제수단이 아니라 해외송금으로 한국 계좌에
 * 입금하는 거래는 실제로 역외에서 체결된다. 과거 데이터의 `CNY` 행은 남아 있을 수 있는데,
 * 목록에 없는 값은 `codeOptions` 가 `CNY (등록되지 않은 값)` 로 보여 주므로 KRW 로 조용히
 * 바뀌지 않는다.
 */
export const COIN_CODES: readonly CodeOption[] = [
  opt('KRW', 'KRW 원'),
  opt('USD', 'USD 달러'),
  opt('EUR', 'EUR 유로'),
  opt('JPY', 'JPY 엔'),
  opt('CNH', 'CNH 위안(역외)'),
  opt('GBP', 'GBP 파운드'),
  opt('HKD', 'HKD 홍콩 달러'),
]

/* -------------------------------------------------------------------------- */
/* 코드값은 한글 이름이 아니다                                                    */
/* -------------------------------------------------------------------------- */
/**
 * `sys_code.code` 는 **레거시 식별자**(`WORK_000002`·`UNIT_000001`)이고, 화면에 보이는 한글은
 * `code_name` 이다. db/002_initial_seeding.sql 이 sy_code.csv 를 그대로 옮겨 넣는다.
 *
 * 전에는 `code` 에도 한글 이름이 들어 있어서 `workCode === '번역'` 이 읽기 좋았고, 두 가지를
 * 치렀다. `code` 는 **표 전체에서** UNIQUE 이므로 '기타' 는 DB 에 한 번만 있을 수 있었고(그래서
 * 분야 목록이 '일반·기타' 를 지어내야 했다), 유지보수 화면에서 이름을 고치면 그 코드를 참조하는
 * 모든 행을 함께 고쳐야 했다. 불투명한 코드값에는 둘 다 없다 — '번역' 을 '번역(일반)' 으로
 * 바꿔도 아래 상수들은 그대로다.
 *
 * **아래 상수가 하는 일은 그 식별자에 이름을 붙이는 것뿐이다.** 화면 어디에도 날것의
 * `'WORK_000002'` 를 적지 않는다.
 */

/** 번역 — 작업 구분(WORK)의 기본값. 작업·발주 등록 폼이 처음 고르는 값이다. */
export const WORK_CODE_TRANSLATION = 'WORK_000002'
/** 감수 — 나의 업무 시트가 감수자 칸에 넣을 PO 를 고르는 기준(서버 NeotmsWorkCodes.ts 와 같은 값). */
export const WORK_CODE_REVIEW = 'WORK_000001'
/** 기타 — 언어가 아닌 업무(MICE·IMC)의 작업 구분 기본값. */
export const WORK_CODE_OTHER = 'WORK_000007'

/** 단어수 — 단가 단위(UNIT)의 기본값. */
export const UNIT_CODE_WORD = 'UNIT_000001'
/** 글자수 — 단어수와 함께 '몇 단어/글자당 얼마' 기준 목록을 가지는 두 단위 중 하나. */
export const UNIT_CODE_CHAR = 'UNIT_000004'

/**
 * 단가 기준 단위. **db/002_initial_seeding.sql 의 UNIT 블록과 값이 같아야 한다.**
 *
 * 1차 출처는 `sys_code` 이고 이 목록은 서버가 그 도메인에 대해 아무 행도 주지 않을 때만
 * 쓰인다(`codesToOptions`). 그래도 값을 맞춰 두어야 하는 이유는, 어긋나면 그 대비책이 저장할 수
 * 없는 값을 선택지로 내놓기 때문이다 — 고르면 23503 으로 거절된다.
 */
export const UNIT_CODES: readonly CodeOption[] = [
  opt(UNIT_CODE_WORD, '단어수'),
  opt('UNIT_000002', '줄수'),
  opt('UNIT_000003', '페이지수'),
  opt(UNIT_CODE_CHAR, '글자수'),
  opt('UNIT_000005', '시간'),
  opt('UNIT_000006', '기타'),
  opt('UNIT_000007', '일'),
]

/** 작업 종류. **db/002_initial_seeding.sql 의 WORK 블록과 값이 같아야 한다** — `UNIT_CODES` 주석 참고. */
export const WORK_CODES: readonly CodeOption[] = [
  opt(WORK_CODE_REVIEW, '감수'),
  opt(WORK_CODE_TRANSLATION, '번역'),
  opt('WORK_000003', '영상'),
  opt('WORK_000004', '통역'),
  opt('WORK_000005', '편집'),
  opt('WORK_000006', '딕테이션'),
  opt(WORK_CODE_OTHER, '기타'),
  opt('WORK_000008', 'PE'),
]

/**
 * 근무형태. **db/002_initial_seeding.sql 의 WORKC 블록과 값이 같아야 한다** —
 * `UNIT_CODES` 주석 참고.
 *
 * 번역가가 **어떤 자격으로 일하는가**다. 이 번역가가 맡는 작업의 종류(`WORK_CODES`: 번역/감수/
 * DTP)와 다른 질문이고, 번역가 화면은 한동안 둘을 바꿔 묻고 있었다 — 레거시 `TRAN_WORK_CON` 에는
 * 프리랜서·번역업체가 들어 있는데 화면은 작업 종류를 물었으므로, 옮겨 온 값은 고를 수 없는 값이
 * 되어 화면에서 사라졌다(2026-12-18 레거시 폼 확인).
 */
export const WORKCON_CODES: readonly CodeOption[] = [
  /*
   * 코드값은 **레거시 코드 그대로** `WORKC_000001..3` 이다. 한글을 코드로 쓰면 안 된다 —
   * `translator.tran_work_con` 은 `sys_code` 를 가리키는 외래키이고, db/002 가 넣는 코드값이
   * 이 세 글자다. 한글을 저장하면 외래키 위반으로 저장 자체가 막힌다. 보이는 글은 label 이다.
   */
  opt('WORKC_000001', '프리랜서'),
  opt('WORKC_000002', '인하우스'),
  opt('WORKC_000003', '번역업체'),
]

/**
 * 업무 구분. **db/002_initial_seeding.sql 의 JOBTYPE 블록과 값이 같아야 한다** — `UNIT_CODES` 주석 참고.
 *
 * 다른 하드코딩 목록들보다 어긋났을 때의 피해가 크다. 업무 구분은 어느 상세 테이블에 출발어·도착어
 * 혹은 업무 분류를 넣을지 결정하는 값이고, `job.job_type` 은 NOT NULL 이다. 그래서 이 목록은
 * `CODE_FALLBACKS` 에 들어가 있다 — 서버가 JOBTYPE 도메인을 비워 보내면 작업 등록 자체가 막히므로,
 * 빈 드롭다운을 사실대로 보여주는 것이 답이 되지 않는 유일한 도메인이다.
 */
export const JOBTYPE_CODES: readonly CodeOption[] = [
  opt('LINGUISTICS', '언어 및 통번역 (LINGUISTICS)'),
  opt('MICE', 'MICE'),
  opt('IMC', 'IMC'),
]

/** 언어쌍을 가지는 업무 구분의 코드. `job.job_type`·`purchase_order.po_type` 의 DEFAULT 이기도 하다. */
export const JOB_TYPE_LINGUISTIC = 'LINGUISTICS'

/**
 * 이 업무 구분이 언어쌍을 가지는가(아니라면 업무 분류를 가진다).
 *
 * 서버의 NeotmsJobTypes.ts 와 **같은 방향으로** 판정한다 — '언어 및 통번역' 인지를 묻고, 나머지는
 * 모두 비언어로 본다. 반대로 비언어 목록을 열거하면, 유지보수 화면에서 네 번째 구분이 추가되는 순간
 * 그 작업에 쓸데없는 언어쌍 입력란이 나오고 업무 분류는 입력할 수 없게 된다. 모르는 구분은 비언어로
 * 두는 쪽이 피해가 작고, DB 의 CHECK 제약(`job_type <> 'LINGUISTICS'`)도 그 방향이다.
 *
 * 빈 값·`null` 은 'LINGUISTICS' 로 본다. 서버에서 NOT NULL DEFAULT 인 컬럼이라, 값이 없다는 것은
 * 아직 아무것도 고르지 않았다는 뜻이고 그때 저장되는 값이 'LINGUISTICS' 다.
 */
export const isLinguistic = (jobType: string | null | undefined): boolean =>
  (jobType?.trim() || JOB_TYPE_LINGUISTIC) === JOB_TYPE_LINGUISTIC

/** 리포트 집계 기준. 서버의 ReportQuerySchema 의 picklist 와 **정확히** 같아야 한다. */
export const REPORT_GROUPS: readonly CodeOption[] = [
  opt('date', '일자별'),
  opt('month', '월별'),
  opt('year', '연도별'),
  opt('translator', '번역가별'),
  opt('customer', '고객사별'),
  opt('pm', 'PM별'),
  opt('salesManager', '영업담당자별'),
  opt('corp', '법인별'),
  opt('category', '분야별'),
  opt('langPair', '언어쌍별'),
  opt('jobType', '업무 구분별'),
  opt('jobCategory', '업무 분류별'),
]

/**
 * 선택지 목록에, 현재 값이 목록에 없으면 그 값을 끼워 넣는다.
 *
 * `<select>` 의 동작을 막기 위해 반드시 필요하다. 어떤 option 의 value 와도 맞지 않는 value 를
 * 주면 브라우저는 **첫 번째 option 을 선택된 것으로 표시한다.** 위 목록이 운영 데이터와 한
 * 글자라도 다르면, 담당자가 행을 열어 다른 필드만 고치고 저장하는 순간 상태값이 조용히
 * 바뀐다 — '검수' 였던 작업이 '대기' 로 돌아가고, 아무 오류도 나지 않는다.
 *
 * 위 목록이 잠정이라는 사실과 이 함수는 한 쌍이다. 목록을 못 박을 수 없으니, 목록이 틀렸을 때
 * 데이터가 망가지지 않게 만드는 쪽을 택했다.
 */
export function codeOptions(
  known: readonly CodeOption[],
  current: string | null | undefined,
): readonly CodeOption[] {
  const value = current?.trim()
  if (!value) return known
  if (known.some((o) => o.value === value)) return known
  return [...known, { value, label: `${value} (등록되지 않은 값)` }]
}

/**
 * 등록 폼에서 '값 없음' 항목을 그릴지 — 그린다면 어떤 라벨로.
 *
 * ## '선택 없음' 을 없애는 것과 '비어 있음' 을 숨기는 것은 다른 일이다
 *
 * 비워 둘 이유가 없는 칸에서 '선택 없음' 은 쓸모가 없다. 담당자가 그걸 고를 일이 없고, 그런데도
 * 그 항목이 첫 번째에 있으면 **신규 등록의 기본값이 빈 값**이 된다 — 아무것도 고르지 않고 저장한
 * 작업은 작업 종류가 없는 작업이 되고, 그 행은 어느 집계에도 잡히지 않는다.
 *
 * 그래서 신규에서는 그 항목을 없애고 첫 코드를 기본값으로 쓴다(`CodeSelect` 의 `placeholder`
 * 주석). 그런데 **수정에서 값이 이미 비어 있는 행에는 같은 처방을 쓸 수 없다.** 언어를 비워 둔
 * 작업이 수천 건 있고(db/011_job_types.sql 의 "금지하되 요구하지 않는다"), 그 행을 열었다는
 * 이유만으로 드롭다운이 첫 코드를 집어 넣으면 — 담당자는 메모만 고쳤는데 출발어가 '한국어' 로
 * 생겨난다. 없는 사실이 저장되는 것이고, 어느 화면에서도 틀려 보이지 않는다.
 *
 * 그 한 경우에만 항목을 남기고, 라벨은 '선택 없음'(고르라는 제안)이 아니라 **'지정 없음'(사실의
 * 보고)** 으로 적는다. 값을 하나 고르면 이 함수가 `null` 을 돌려주므로 그 항목은 사라진다 — 즉
 * 한번 채운 칸을 다시 비울 수는 없다. 그쪽이 맞다: 비어 있는 것은 보존할 과거이고, 새로 만들
 * 상태가 아니다.
 */
export const unsetPlaceholder = (isEdit: boolean, current: string | null | undefined) =>
  isEdit && !current?.trim() ? '지정 없음' : null

/* -------------------------------------------------------------------------- */
/* sys_code — 서버에서 오는 코드                                               */
/* -------------------------------------------------------------------------- */

/**
 * `sys_code` 의 도메인 코드. 서버의 `NeotmsCodeDomain` 과 같은 문자열이어야 한다.
 *
 * 도메인 코드는 모두 ASCII 이고, 자식 코드는 `<도메인>_0000NN` 이다(팀장님 2026-12-21: 한국어
 * 코드는 쓰지 않는다). 둘을 가르는 것은 쓰임이다 — 도메인 코드는 이렇게 상수와 비교되는 식별자이고,
 * 자식 코드는 `job.work_code` 처럼 실제로 저장되는 값이라 라벨과 따로 놀 수 있어야 한다.
 *
 * 예외는 `JOBTYPE` 의 세 자식(`LINGUISTICS`·`MICE`·`IMC`) 하나뿐이고, 이유는 스키마가 그 값을
 * 직접 적고 있기 때문이다 — `job.job_type`·`purchase_order.po_type` 의 DEFAULT 이자 상세 테이블
 * 네 곳의 CHECK 에 박혀 있어서, 이름을 바꾸면 작업 등록이 `job_job_type_fkey` 로 막힌다.
 */
export const CODE_DOMAIN = {
  /**
   * 분야 — **세부** 목록. 고객사의 분야, 번역가의 가능·불가 분야, 그리고 프로젝트의 `prj_field2`.
   *
   * 프로젝트의 `prj_field`(분야)도 전에는 이 목록을 읽었고, 그것이 db/016_project_fields.sql 이
   * 고친 결함이다 — 여기 씨드된 열여덟 개는 `IT·소프트웨어`·`의학·제약`·`특허·지식재산` 처럼
   * 구체적인 주제 영역이므로 레거시가 PRJ_FIELD2 라 부른 쪽이고, 그것들을 묶는 큰 분류가 아예
   * 없었다. 열여덟 개를 PRJCAT 으로 옮기지 않은 이유는 두 가지다: 고객사와 번역가의 분야도
   * 세부 분야이고, `sys_code.code` 는 테이블 전체에서 유일해서 같은 값이 두 도메인에 동시에
   * 있을 수 없다.
   */
  FIELD: 'FIELD',
  /**
   * 프로젝트 분야 — **큰** 분류. `project.prj_field` 만 이 목록을 읽는다.
   *
   * db/016_project_fields.sql 이 추가했다. 두 칸이 같은 목록을 쓰던 동안 세부 분야 칸은 첫 칸을
   * 되풀이하거나 모순되게 만드는 것 외에 할 수 있는 일이 없었고, 더 중요하게는 마진 보고서의
   * 분야별 집계가 `prj_field` 로 묶이는데 열여덟 갈래로 쪼개진 막대는 "사업의 어느 쪽이 버는가"
   * 에 답하지 못했다.
   */
  PRJCAT: 'PRJCAT',
  /** 작업 종류. */
  WORK: 'WORK',
  /** 근무형태 — 프리랜서/인하우스/번역업체. `WORKCON_CODES` 주석 참고. */
  WORKC: 'WORKC',
  /** 단가 단위. */
  UNIT: 'UNIT',
  /** 언어. 출발어·도착어 모두 이 도메인에서 고른다. */
  LANG: 'LANG',
  /** 사용 프로그램(CAT 툴). 번역가에게만 묻는다 — `CustomerRow.cusUpro` 주석 참고. */
  UPRO: 'UPRO',
  /**
   * 업무 구분. `job.job_type`·`purchase_order.po_type` 에 저장된다.
   *
   * 작업과 발주의 폼이 출발어·도착어를 물을지 업무 분류를 물을지 결정하는 값이다. 'LINGUISTICS'
   * 하나만 언어쌍을 가지고, 나머지는 모두 업무 분류를 가진다 — 목록에 없는 네 번째 구분이 유지보수
   * 화면에서 추가되더라도 그렇다(서버의 NeotmsJobTypes.ts 의 `isLinguistic` 과 같은 규칙).
   */
  JOBTYPE: 'JOBTYPE',
  /** 업무 분류. MICE·IMC 작업의 `job_category`·`po_category`. 두 구분이 같은 목록을 공유한다. */
  JOBCAT: 'JOBCAT',
  /**
   * 지급기준 — 번역가에게 **언제** 지급하는가. `translator.tran_give_basis` 만 읽는다.
   *
   * 지급 **방법**(`tran_give`: 계좌이체·Paypal)과 다른 질문이고, 두 칸은 함께 쓴다 —
   * 팀장님 2026-12-21. 씨드의 두 값이 '2주(국내)'·'1달(해외거주)' 인 데서 보이듯 이것은
   * 정산 주기이지 송금 수단이 아니다.
   *
   * 레거시 `TRANTB_MAIN` 에는 이 값을 담는 칼럼이 **없었다**. SY_CODE 에 GIVE 도메인만 있고
   * 쓰는 칸이 없었으므로(002 의 'Reference only'), 옮겨 올 값도 없다 — 새로 쌓이는 값이다.
   */
  GIVE: 'GIVE',
} as const

export type CodeDomainId = (typeof CODE_DOMAIN)[keyof typeof CODE_DOMAIN]

/**
 * 도메인별 화면 표기. 유지보수 화면의 그룹 제목으로도 쓰고(`code_name` 이 비었을 때만),
 * `CodeSelect` 가 "등록된 OO 코드가 없습니다" 경고를 쓸 때 쓴다.
 *
 * `FIELD` 가 '세부 분야' 가 아니라 그냥 '분야' 인 것은 의도다. 프로젝트 화면에서만 세부 분야이고,
 * 고객사의 분야와 번역가의 가능 분야에서는 그냥 분야다 — 경고문이 "등록된 세부 분야 코드가
 * 없습니다" 가 되면 고객사 등록 화면에서 틀린 말이 된다. 유지보수 탭 제목은 `sys_code.code_name`
 * 이 이기므로(db/007 은 '분야', db/016 은 '프로젝트 분야') 두 탭이 헷갈리지 않는다.
 */
export const CODE_DOMAIN_LABELS: Readonly<Record<CodeDomainId, string>> = {
  FIELD: '분야',
  PRJCAT: '프로젝트 분야',
  WORK: '작업 종류',
  WORKC: '근무형태',
  UNIT: '단가 단위',
  LANG: '언어',
  UPRO: '사용 프로그램',
  JOBTYPE: '업무 구분',
  JOBCAT: '업무 분류',
  GIVE: '지급기준',
}

/**
 * 각종 코드 및 변수 관리 화면에서 **숨기는** 도메인.
 *
 * 유지보수 화면은 탭을 `sys_code` 의 최상위 행(`code_parent === null`)에서 만든다. 그래서 씨드된
 * 스물두 개가 전부 탭이 되는데, 그중 열넷은 db/002 의 주석이 "Reference only" 라고 적은 대로
 * 아무 컬럼도 읽지 않는 목록이다. 그래도 대부분은 레거시 값의 사전으로서 남겨 둘 이유가 있다.
 *
 * `COIN` 은 다르다. **통화는 `sys_code` 가 아니라 `currency` 표가 정답이고**, 두 곳이 어긋날 수
 * 있다 — `*_coin`·`coin_code` 컬럼은 열두 개 전부 `currency (coin_code)` 를 가리키는 FK 이고,
 * 화면의 드롭다운은 서버가 아니라 이 파일의 `COIN_CODES` 상수를 읽는다(통화 조회 엔드포인트는
 * 없다). 즉 유지보수 화면의 COIN 탭에서 무엇을 고치거나 더해도 **어느 드롭다운에도 나타나지
 * 않고 어느 행도 저장되지 않는다.** 보이기만 하고 듣지 않는 설정 화면이라 지운다 (팀장님
 * 2026-12-23).
 *
 * ## 행을 지우지 않고 화면에서만 숨기는 이유
 *
 * `COIN_0000NN` 행에는 살아 있는 독자가 **하나** 있다 — LKTMS 이관의 `coin_map`
 * (`etl/etl_lktms_02_transform.sql`) 이다. 레거시는 통화를 `COIN_000001` 로 적고 NEOTMS 는
 * `'KRW'` 로 적는데, 그 둘을 잇는 다리가 COIN 도메인의 `code_name` 이다. 행을 지우면 이관이
 * `no COIN_* code resolves to a currency` 로 멈춘다. 이관이 완전히 끝난 뒤에 지우면 된다.
 *
 * ## 자식까지 걸러야 한다
 *
 * 도메인 행만 빼면 `COIN_0000NN` 다섯 개는 부모를 잃고 **분류 없음** 탭으로 떨어진다 — 탭 하나가
 * 사라지는 대신 정말로 잘못 들어간 코드들 사이에 다섯 줄이 섞인다. 그래서 거르는 쪽은
 * `MaintenanceView` 의 `items` 이고, 거기서 도메인과 그 자식을 함께 뺀다.
 */
export const HIDDEN_CODE_DOMAINS: readonly string[] = ['COIN']

/** 유지보수 화면이 숨기는 도메인인가. 도메인 행과 그 자식 행 양쪽에 쓴다. */
export function isHiddenCodeDomain(code: string | null | undefined): boolean {
  return !!code && HIDDEN_CODE_DOMAINS.includes(code.trim())
}

/** 서버가 그 도메인에 대해 아무 행도 주지 않았을 때 쓰는 대비책. 없는 도메인은 빈 목록이다. */
const CODE_FALLBACKS: Readonly<Partial<Record<CodeDomainId, readonly CodeOption[]>>> = {
  WORK: WORK_CODES,
  /*
   * 번역가 등록은 근무형태 없이도 되지만, 목록이 비면 **옮겨 온 값이 화면에서 사라진다** —
   * 프리랜서로 등록된 번역가를 열었을 때 빈 칸이 보이고, 그대로 저장하면 값이 지워진다.
   */
  WORKC: WORKCON_CODES,
  UNIT: UNIT_CODES,
  // 작업을 등록하는 데 반드시 필요한 도메인만 여기 둔다 — `JOBTYPE_CODES` 주석 참고.
  JOBTYPE: JOBTYPE_CODES,
}

/**
 * 한 도메인의 코드들을 `<select>` 선택지로 바꾼다.
 *
 * ## 라벨은 이름이고 값은 코드다
 *
 * 저장되는 것은 `code` 이고 보이는 것은 `codeName` 이다. 씨드 데이터에서는 둘이 같아서 차이가
 * 드러나지 않지만, 담당자가 `code='의료기기'`, `codeName='의료기기(MD)'` 처럼 다르게 만들 수
 * 있다. 그럴 때만 라벨에 코드를 덧붙인다 — 같을 때 덧붙이면 모든 항목이 `번역 (번역)` 이 된다.
 *
 * ## 비어 있으면 하드코딩 목록으로 떨어진다 (작업 종류·단가 단위·업무 구분만)
 *
 * `sys_code` 가 비어 있는 것은 가상의 상황이 아니다. db/007_codes.sql 을 적용하기 전까지 이
 * 시스템이 정확히 그 상태였고, 그 상태에서 분야를 자유 입력으로 받던 화면은 **어떤 값을 넣어도
 * 저장되지 않았다.** 그러니 빈 드롭다운은 거짓말이 아니라 사실의 보고다 — 고를 것이 없으면
 * 저장될 것도 없다.
 *
 * 그래도 `CODE_FALLBACKS` 의 세 도메인에만 대비책을 두는 이유는 이들이 작업·발주 등록의
 * **필수** 값이라는 것이다. 분야가 비면 분야 없는 고객사가 저장되지만, 작업 종류가 비면 작업을
 * 아예 만들 수 없고, 업무 구분이 비면 언어쌍과 업무 분류 중 어느 칸을 보여 줄지조차 고를 수
 * 없다. 대비책의 값은 씨드 파일과 같으므로, 씨드를 적용하면 같은 목록이 서버에서 온다.
 *
 * 업무 분류(`JOBCAT`)는 일부러 빼 두었다. 비언어 작업에서도 **필수가 아니고**(db/011 의
 * "금지하되 요구하지 않는다"), 분류 없이도 저장된다. 대비책이 있으면 서버에 없는 코드를 고를
 * 수 있게 되고, 그 저장은 외래키에서 거절된다.
 */
export function codesToOptions(
  items: readonly CodeRow[] | undefined,
  domain: CodeDomainId,
): readonly CodeOption[] {
  const inDomain = (items ?? [])
    .filter((row) => row.codeParent === domain)
    .map((row) => {
      const name = row.codeName?.trim()
      if (!name) return opt(row.code)
      return opt(row.code, name === row.code ? name : `${name}`)
    })
  // 서버 쪽에서 이미 ord_no, code 순으로 정렬해서 보내므로 여기서 다시 정렬하지 않는다.
  return inDomain.length > 0 ? inDomain : (CODE_FALLBACKS[domain] ?? [])
}

/* -------------------------------------------------------------------------- */
/* 코드 → 화면에 보이는 글자                                                     */
/* -------------------------------------------------------------------------- */

/**
 * 저장된 코드값을 사람이 읽는 이름으로 바꾸는 한 곳.
 *
 * ## 이것이 없으면 화면에 `LANG_000001` 이 찍힌다
 *
 * `sys_code.code` 는 **식별자**이고 `code_name` 이 **읽을 글자**다. 한동안 둘이 같았기 때문에
 * (씨드가 `code='한국어'` 로 넣고 있었다) 코드를 그대로 찍는 화면이 멀쩡해 보였고, 코드값을
 * `<DOMAIN>_0000NN` 로 바로잡자 그 화면들이 한꺼번에 코드를 드러냈다 — 목록·시트·발주서·견적서·
 * 메일까지. 고친 것은 씨드가 아니라 **씨드가 가리고 있던 결함**이다.
 *
 * ## 도메인을 묻지 않는다
 *
 * `sys_code.code` 는 테이블 전체에서 UNIQUE 이므로(001 의 UNIQUE 제약) 코드 하나로 행이
 * 정해진다. 도메인을 함께 받아 걸러내면 "코드는 맞는데 도메인이 달라서" 이름을 못 찾는 경우가
 * 생기고, 그때 화면에 떨어지는 것은 빈 칸이 아니라 **코드값 그대로**다 — 막으려던 바로 그것이다.
 *
 * ## 못 찾으면 코드를 그대로 돌려준다
 *
 * 빈 글자가 아니다. 빈 칸은 "값이 없다" 로 읽히지만 실제로는 값이 **있고** 이름만 없는 상태이며,
 * 그 둘을 섞으면 비어 보이는 칸을 고치려고 담당자가 값을 다시 넣는다. 코드가 보이면 못생겼지만
 * 사실이고, 유지보수 화면에서 이름을 채우라는 신호가 된다.
 */
export interface CodeText {
  /** 코드 → `code_name`. 못 찾으면 코드 그대로, 값이 없으면 빈 글자. */
  name: (code: string | null | undefined) => string
  /**
   * 코드 → `code_eng_name`. 영문 이름이 없으면 한글 이름으로, 그것도 없으면 코드 그대로.
   *
   * 한글로 떨어뜨리는 것이 맞다 — 영문 발주서의 언어 칸이 비는 것보다 '한국어' 가 찍히는 쪽이
   * 번역가에게 읽히고, 영문 이름은 `sys_code` 에서 채우면 다음 발행부터 반영된다.
   */
  eng: (code: string | null | undefined) => string
  /**
   * 출발어 → 도착어 한 칸. 둘 다 비면 빈 글자다.
   *
   * 한쪽만 있는 작업이 실제로 있으므로(도착어만 정해진 상태) 없는 쪽은 `missing` 으로 적는다.
   */
  pair: (
    slang: string | null | undefined,
    elang: string | null | undefined,
    opts?: { readonly arrow?: string; readonly missing?: string; readonly eng?: boolean },
  ) => string
}

/** 이름을 하나도 못 찾는 `CodeText` — 코드 목록이 아직 도착하지 않았을 때. */
const EMPTY_ROWS: readonly CodeRow[] = []

/**
 * `CodeRow[]` 로 `CodeText` 를 만든다. 훅이 아니므로 리액트 밖에서도 쓴다 — 발주서·견적서·
 * 메일 본문·PM 시트 모델이 전부 순수 함수이고, 그 안에서 이름이 필요하다.
 *
 * `Map` 을 한 번 만든다. 호출마다 `find` 를 돌면 PM 시트처럼 수백 행 × 여러 칸을 그리는 화면에서
 * 목록 길이(255행)를 매번 훑게 된다.
 */
export function codeText(items: readonly CodeRow[] | undefined): CodeText {
  const byCode = new Map<string, CodeRow>()
  for (const row of items ?? EMPTY_ROWS) byCode.set(row.code, row)

  const name: CodeText['name'] = (code) => {
    const key = code?.trim()
    if (!key) return ''
    return byCode.get(key)?.codeName?.trim() || key
  }
  const eng: CodeText['eng'] = (code) => {
    const key = code?.trim()
    if (!key) return ''
    const row = byCode.get(key)
    return row?.codeEngName?.trim() || row?.codeName?.trim() || key
  }
  return {
    name,
    eng,
    pair: (slang, elang, opts) => {
      const label = opts?.eng ? eng : name
      const s = label(slang)
      const e = label(elang)
      if (!s && !e) return ''
      const missing = opts?.missing ?? '-'
      return `${s || missing}${opts?.arrow ?? ' → '}${e || missing}`
    },
  }
}
