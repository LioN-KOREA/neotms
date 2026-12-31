import { useState } from 'react'
import { useRegisterSelf, useSaveHiworksCredential } from '@/apis/queries/neotms.mutation'
import { STAFF_POSITIONS, type ProfilePrefill, type SelfProfileInput } from '@/apis/neotms.types'
import { LPX_ACCOUNTS_URL } from '@/shared/lpxAccounts'
import { ErrorNotice } from '@/shared/ui/Feedback'
import ui from '@/shared/ui/ui.module.css'
import { AuthGateCard } from './AuthGate'
import styles from './AuthGate.module.css'

/**
 * 회원가입 폼. `registration === 'unregistered'` 일 때만 보인다.
 *
 * ## 이 화면이 존재하는 이유
 *
 * NEOTMS 에는 관리자가 남의 계정을 만들어 주는 화면이 **없다**. `staff` 행은 `lpx_sub`(OIDC
 * subject)이 채워져야 쓸 수 있고 그 값은 남이 알 수 없는 값이므로, 관리자가 만든 행은 이메일이
 * 일치할 때까지 주인 없이 떠 있는 행이 된다. 그래서 신규 직원이 들어오는 경로는 이것 하나다.
 *
 * ## 제출하면 계정이 아니라 **요청**이 만들어진다
 *
 * 서버가 만드는 행은 `role_id` 가 비어 있다(db/009_selfservice.sql). 권한 행렬이 비므로 메뉴를
 * 보는 모든 API 가 여전히 거절한다. 달라지는 것은 `/api/v0/me` 가 `'unregistered'` 대신
 * `'pending'` 을 답하기 시작하는 것뿐이고, 그러면 셸이 이 폼을 승인 대기 안내로 바꾼다.
 *
 * ## 보낼 수 없는 것
 *
 * 역할·열람 범위·사용 여부·`mgr_id`·소속 법인·`lpx_sub`. 앞의 셋은 권한 체계이고 뒤의 셋은
 * 신원이다. 이 폼에 그중 하나라도 입력란이 생기면, 쿠키를 고쳐 역할을 바꿀 수 있었던 레거시의
 * 구멍을 다시 만드는 셈이 된다. 서버의 `SelfProfileSchema` 가 나머지를 전부 버리므로 실제로
 * 뚫리지는 않지만, 폼에 없는 것이 1차 방어선이다.
 *
 * ## 제출 성공 후에 이 컴포넌트는 사라지지 않는다 — 한 번은 더 그려진다
 *
 * `useRegisterSelf` 가 응답으로 받은 `ProfileView` 를 캐시에 바로 심으므로 셸이 다음 렌더에서
 * 대기 화면으로 바꾼다. 그 사이의 한 렌더를 위해 `submitted` 상태로 접수 확인 문구를 보여 준다.
 * 비워 두면 그 한 프레임 동안 방금 제출한 폼이 그대로 보이고, 사용자가 그 순간에 보는 것은
 * "저장이 안 됐다" 다.
 */

/** 폼이 들고 있는 값. 전부 문자열이다 — 입력란에서 나오는 것이 문자열뿐이기 때문이다. */
type FormState = {
  name: string
  nameEng: string
  email: string
  phone: string
  position: string
  /**
   * Hiworks 계정 (팀장님 2026-12-29) — **선택**. 회원가입 본문과 함께 가지 않는다.
   *
   * 저장 경로가 다르기 때문이다. 회원가입은 `POST /api/v0/registration` 이고 계정 저장은
   * `PUT .../hiworks/credential` 인데, 뒤쪽은 `anyStaff` 라서 **staff 행이 생긴 뒤에만** 부를 수
   * 있다. 그래서 한 번에 보내는 것이 아니라 가입이 끝난 뒤 이어서 보낸다 — `submit()` 참고.
   *
   * 비밀번호를 `FormState` 에 담아 두는 것은 이 화면이 사는 몇 초 동안뿐이고, 어디에도 저장하지
   * 않는다. 서버에서도 평문으로 남지 않는다(KMS 로 감싼 데이터 키 + AES-256-GCM, db/001 의
   * staff_hiworks_credential 주석).
   */
  hiworksId: string
  hiworksPassword: string
}

/**
 * 빈 문자열을 null 로 바꿔서 보낸다.
 *
 * 서버의 `settable(...)` 은 `undefined`("건드리지 말 것")와 `null`("비울 것")을 구분하지만,
 * 생성에는 구분할 것이 없다 — 둘 다 결국 NULL 로 저장된다(함수가 `NULLIF(btrim(...), '')` 로
 * 감싼다). 그래도 `''` 를 그대로 보내지 않는 이유는 `mgr_email IS NULL` 로 비교하는 코드가
 * 서버에 있기 때문이다: `''` 로 저장된 행은 그 비교에서 "이메일이 있는 행" 으로 분류되고,
 * 그러면 이메일로 하는 모든 조회가 조용히 틀린다.
 */
const nullIfBlank = (value: string): string | null => {
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

export function SignupView({
  prefill,
  bootstrapAdmin,
  onLogout,
}: {
  prefill: ProfilePrefill
  /**
   * Whether submitting this form is approved on the spot (`ProfileView.bootstrapAdmin`).
   *
   * True for an account holding the LPX administrator authority. It changes the form's WORDING and
   * nothing else - approval is decided by the server, from the authority list on the token. A wrong
   * value here gains and loses no access; it only produces a wrong sentence.
   */
  bootstrapAdmin: boolean
  onLogout: () => void
}) {
  /*
   * 초기값은 LPX `/userInfo` 에서 온 것이고, **이름까지 고칠 수 있다.**
   *
   * 의도적이다. `mgr_name` 은 PO 문서와 청구서에 찍히는 담당자 이름이고, SSO 계정의 이름이 그
   * 사람이 업무에서 쓰는 이름과 항상 같지는 않다(영문 표기만 등록된 계정, 개명, 사내 통용명).
   * 고칠 수 있게 두는 것이 공식 문서로 보이는 서류와 잘못 보이는 서류의 차이다.
   *
   * `useState` 초기값으로만 쓰므로 prefill 이 뒤늦게 바뀌어도 입력 중인 값을 덮지 않는다 —
   * 프로필 재조회가 사용자가 타이핑하던 이름을 되돌리는 일은 이 앱에서 가장 알아내기 어려운
   * 버그가 될 것이다.
   */
  const [form, setForm] = useState<FormState>({
    name: prefill.name,
    nameEng: '',
    email: prefill.email,
    phone: '',
    position: '',
    hiworksId: '',
    hiworksPassword: '',
  })
  const [submitted, setSubmitted] = useState(false)
  const register = useRegisterSelf()
  const saveHiworks = useSaveHiworksCredential()
  /** Hiworks 저장만 실패했을 때의 안내. 가입 자체는 이미 끝났으므로 오류가 아니라 안내다. */
  const [hiworksProblem, setHiworksProblem] = useState<string | null>(null)

  const set = (key: keyof FormState) => (event: { target: { value: string } }) =>
    setForm((previous) => ({ ...previous, [key]: event.target.value }))

  // 서버의 `v.minLength(1)` 과 같은 조건. 버튼을 잠가서 400 을 한 번 덜 받는다.
  const nameGiven = form.name.trim().length > 0

  /** Hiworks 두 칸을 **둘 다** 채웠을 때만 저장을 시도한다. 한쪽만 채운 것은 저장 의사가 아니다. */
  const wantsHiworks = form.hiworksId.trim() !== '' && form.hiworksPassword !== ''
  const busy = register.isPending || saveHiworks.isPending

  /**
   * 가입 → (선택) Hiworks 저장. 순서가 뒤집힐 수 없는 이유와, 실패가 가입을 되돌리지 않는 이유.
   *
   * ## 왜 두 번 부르는가
   *
   * Hiworks 계정 저장은 `anyStaff` 라우트다 — 부르려면 staff 행이 있어야 한다. 가입 전에는 그
   * 행이 없으므로 한 번에 보낼 방법이 없고, 보낼 수 있게 만들려면 회원가입 엔드포인트가 받는
   * 것을 늘려야 한다. 그 엔드포인트는 **승인받지 않은 계정이 닿을 수 있는 유일한 쓰기 경로**라
   * 받는 것을 늘리지 않는 것 자체가 설계다(이 파일 머리말). 그래서 두 번 부른다.
   *
   * 가입이 `role_id NULL` 로 끝나는 사람도 바로 저장할 수 있다 — `staff_self_register()` 가
   * `active = true` 로 행을 만들기 때문에 `anyStaff` 를 통과한다. 승인 대기 중인 사람과 LPX
   * 관리자가 **같은 경로**로 저장되는 것이고, 그래서 이 화면은 둘을 구분하지 않는다.
   *
   * ## Hiworks 저장이 실패해도 가입은 그대로다
   *
   * 서버는 저장 전에 Hiworks 로그인을 한 번 확인한다(비밀번호가 틀리면 저장하지 않는다). 그
   * 실패로 가입까지 되돌리면, 사내 메일 비밀번호를 잘못 친 사람이 **TMS 계정을 못 만든다.**
   * 둘은 그만큼 다른 일이다. 그래서 여기서는 안내만 남기고, 계정은 [내 정보]에서 다시 등록한다.
   *
   * `setHiworksProblem` 이 이미 사라진 컴포넌트에 닿을 수 있다 — 가입이 끝나면 셸이 프로필
   * 캐시를 보고 이 화면을 바로 바꾸기 때문이다. React 18 에서 그 호출은 아무 일도 하지 않으므로
   * 해롭지 않고, 화면이 아직 남아 있는 경우에만 보인다. 그 경우를 위해 아래 입력란 설명이 실패해도
   * 나중에 등록할 수 있다는 것을 **미리** 말해 둔다 — 안내가 보이지 않을 수 있는 쪽이 기본이다.
   */
  const submit = async () => {
    if (!nameGiven || busy) return
    const input: SelfProfileInput = {
      name: form.name.trim(),
      nameEng: nullIfBlank(form.nameEng),
      email: nullIfBlank(form.email),
      phone: nullIfBlank(form.phone),
      position: nullIfBlank(form.position),
    }
    await register.mutateAsync(input)
    setSubmitted(true)
    if (!wantsHiworks) return
    try {
      await saveHiworks.mutateAsync({
        hiworksId: form.hiworksId.trim(),
        hiworksPassword: form.hiworksPassword,
      })
    } catch {
      setHiworksProblem(
        'TMS 가입은 완료되었지만 Hiworks 계정은 저장되지 않았습니다. 아이디나 비밀번호를 다시 확인하신 뒤 [내 정보] 화면에서 등록해 주십시오.',
      )
    }
  }

  if (submitted) {
    /*
     * The receipt. This is the one render mentioned above, visible until the shell swaps to the
     * next screen.
     *
     * Its sentence differs from the waiting screen's (`PendingApprovalView`) deliberately. This
     * place reports WHAT JUST HAPPENED; that one describes the CURRENT STATE. Telling somebody who
     * has just signed in again that their request "has been received" reads as if they had
     * accidentally submitted a second one.
     *
     * An LPX administrator has nothing to wait for: the server gave them the system administrator
     * role on submission and the next render takes them into the application. Promising them a
     * review would leave them waiting for an approval that is never coming, or signing up twice.
     */
    return (
      <AuthGateCard>
        <div className={`${ui.alert} ${ui.alertSuccess}`} role="status">
          {bootstrapAdmin
            ? '등록이 완료되었습니다.'
            : '회원가입 요청이 정상적으로 접수되었습니다.'}
        </div>
        <p className={styles.lead}>
          {bootstrapAdmin
            ? 'LPX 관리자 계정이므로 별도 승인 없이 시스템관리자 권한으로 등록되었습니다. 곧 화면이 전환됩니다.'
            : '시스템 관리자님께서 요청을 신속히 검토한 후, 승인 처리를 진행할 예정입니다. 잠시만 기다려주시면 감사드리겠습니다.'}
        </p>
        {/* Hiworks 저장만 실패했을 때. 가입은 성공했으므로 성공 안내 아래에 둔다. */}
        {hiworksProblem ? (
          <div className={`${ui.alert} ${ui.alertWarn}`} role="status">
            {hiworksProblem}
          </div>
        ) : null}
      </AuthGateCard>
    )
  }

  return (
    <AuthGateCard wide>
      <p className={styles.lead}>
        {bootstrapAdmin
          ? 'TMS 를 처음 사용하는 계정입니다. LPX 관리자 권한이 확인되었으므로, 아래 정보로 등록하시면 승인 절차 없이 시스템관리자 권한으로 바로 사용하실 수 있습니다.'
          : 'TMS 를 처음 사용하는 계정입니다. 아래 정보로 회원가입을 요청하면 관리자 승인 후 사용할 수 있습니다.'}
      </p>

      {/*
        초기 비밀번호 안내 (팀장님 2026-12-29) — 승인 여부와 **무관하게** 둘 다에게 보인다.
        초기 비밀번호를 아직 쓰고 있을 확률이 가장 높은 사람이 지금 이 화면을 보고 있는 사람이고,
        그 사실은 그 사람이 관리자인지 아닌지와 아무 상관이 없다. 오히려 관리자 쪽이 더 급하다 —
        승인 없이 바로 들어가므로 이 화면을 다시 볼 일이 없다.

        `alertWarn` 이고 `alertInfo` 가 아닌 이유: 읽고 넘겨도 되는 설명이 아니라 하라는 일이다.

        `<a href>` 로 두는 이유, 새 창으로 여는 이유, `rel="noopener noreferrer"` 를 붙이는
        이유는 [내 정보] 화면의 같은 버튼과 같다 — MyInfoView 의 긴 주석 참고. 여기서는 하나가
        더 있다: 가입 폼을 **채우던 중**일 수 있으므로, 같은 탭에서 떠나면 입력한 것이 사라진다.
      */}
      <div className={`${ui.alert} ${ui.alertWarn}`}>
        만약 현재 사용중인 계정이 초기 비밀번호를 사용중일 경우, 반드시 다음 링크로 이동하시어
        로그인 비밀번호를 변경해 주시기 바랍니다.
        <div className={ui.formActions}>
          <a
            className={`${ui.btn} ${ui.btnPrimary}`}
            href={LPX_ACCOUNTS_URL}
            target="_blank"
            rel="noopener noreferrer"
          >
            계정관리시스템으로 이동
          </a>
          <span className={ui.hint}>새 창으로 열립니다. 작성 중인 내용은 그대로 남습니다.</span>
        </div>
      </div>

      {/*
        폼 요소로 감싼다. `onSubmit` 이 있으면 입력란에서 Enter 를 눌러도 제출되고, 그게 이
        화면에서 사람이 가장 자연스럽게 하는 동작이다. `preventDefault` 가 없으면 브라우저가
        페이지를 다시 불러오면서 방금 받은 토큰을 들고 처음부터 시작한다.
      */}
      <form
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
      >
        <div className={ui.formGrid}>
          <div className={ui.field}>
            <label className={`${ui.label} ${ui.required}`} htmlFor="signup-name">
              이름
            </label>
            <input
              id="signup-name"
              className={ui.input}
              value={form.name}
              onChange={set('name')}
              // 비어 있으면 안 되는 유일한 칸이라 포커스를 여기에 둔다.
              autoFocus
              maxLength={300}
            />
            <span className={ui.hint}>PO 문서·청구서에 담당자로 표시되는 이름입니다.</span>
          </div>

          <div className={ui.field}>
            <label className={ui.label} htmlFor="signup-name-eng">
              영문 이름
            </label>
            <input
              id="signup-name-eng"
              className={ui.input}
              value={form.nameEng}
              onChange={set('nameEng')}
              maxLength={300}
            />
            <span className={ui.hint}>영문 서류에 쓰입니다. 비워 두어도 됩니다.</span>
          </div>

          <div className={ui.field}>
            <label className={ui.label} htmlFor="signup-email">
              이메일
            </label>
            <input
              id="signup-email"
              className={ui.input}
              type="email"
              value={form.email}
              onChange={set('email')}
              maxLength={300}
            />
          </div>

          <div className={ui.field}>
            <label className={ui.label} htmlFor="signup-phone">
              연락처
            </label>
            <input
              id="signup-phone"
              className={ui.input}
              value={form.phone}
              onChange={set('phone')}
              maxLength={100}
            />
          </div>

          <div className={ui.field}>
            <label className={ui.label} htmlFor="signup-position">
              직위
            </label>
            {/* 매니저·파트장·팀장·국장·이사·대표 중에서 (팀장님 2026-12-08, 국장은 2026-12-31). 관리자가 승인할 때 다시 확인한다. */}
            <select id="signup-position" className={ui.select} value={form.position} onChange={set('position')}>
              <option value="">(고르지 않음)</option>
              {STAFF_POSITIONS.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/*
          Hiworks 계정 (팀장님 2026-12-29) — 선택.

          회원가입 칸들과 **다른 묶음**으로 둔다. 위는 이 사람이 누구인지이고 이것은 다른
          시스템의 로그인이다. 한 격자에 섞으면 이름·이메일과 같은 무게로 보이고, 그러면
          비워 두어도 된다는 것이 보이지 않는다.

          `type="password"`·`autoComplete="new-password"`: 브라우저가 방금 쓴 SSO 비밀번호를
          여기에 채워 넣지 않게 한다. 같은 화면에 비밀번호 칸이 하나뿐일 때 자동완성이 가장
          자주 틀리는 자리이고, 틀리면 사용자는 **자기 SSO 비밀번호를 Hiworks 칸에 저장하려고**
          한다.
        */}
        <div className={ui.field}>
          {/* 묶음 제목이라 `htmlFor` 가 없다 — 아래 두 칸에는 각자의 라벨이 따로 있다. */}
          <span className={ui.label}>
            Hiworks 계정 <span className={ui.badge}>선택</span>
          </span>
          <span className={ui.hint}>
            인계메일과 PO 발주 요청은 <b>본인의 Hiworks 계정</b>으로 나갑니다. 지금 저장해 두면
            메일을 보낼 때마다 입력하지 않아도 됩니다. 비워 두셔도 가입에는 아무 지장이 없고,
            나중에 [내 정보] 화면에서 언제든 등록·변경하실 수 있습니다.
          </span>
          <div className={ui.formGrid}>
            <div className={ui.field}>
              <label className={ui.label} htmlFor="signup-hiworks-id">
                Hiworks 아이디
              </label>
              <input
                id="signup-hiworks-id"
                className={ui.input}
                value={form.hiworksId}
                onChange={set('hiworksId')}
                autoComplete="off"
                maxLength={300}
              />
            </div>
            <div className={ui.field}>
              <label className={ui.label} htmlFor="signup-hiworks-password">
                Hiworks 비밀번호
              </label>
              <input
                id="signup-hiworks-password"
                className={ui.input}
                type="password"
                value={form.hiworksPassword}
                onChange={set('hiworksPassword')}
                autoComplete="new-password"
                maxLength={300}
              />
            </div>
          </div>
          {/* 서버가 저장 전에 Hiworks 로그인을 한 번 확인한다 — 그 사실을 누르기 전에 말해 둔다. */}
          {wantsHiworks ? (
            <span className={ui.hint}>
              저장하기 전에 Hiworks 로그인을 한 번 확인합니다. 비밀번호가 맞지 않으면 Hiworks
              계정만 저장되지 않고, <b>TMS 가입은 그대로 완료됩니다.</b>
            </span>
          ) : null}
        </div>

        {/*
          오류를 서버 본문 그대로 보여 준다(`ErrorNotice`). 이 엔드포인트의 거절은 전부 사람이
          읽어야 하는 문장이다 — 409 는 "이미 신청되어 있습니다", 403 은 "비활성화된
          계정입니다" 이고, 둘 다 "실패했습니다" 로 뭉개면 무엇을 해야 하는지 알 수 없다.
        */}
        {register.isError ? <ErrorNotice error={register.error} /> : null}

        <div className={ui.formActions}>
          <button
            type="submit"
            className={`${ui.btn} ${ui.btnPrimary}`}
            disabled={!nameGiven || busy}
          >
            {busy
              ? bootstrapAdmin
                ? '등록 중…'
                : '요청 중…'
              : bootstrapAdmin
                ? '등록하기'
                : '회원가입 요청'}
          </button>
        </div>
      </form>

      <div className={styles.altActions}>
        {/* 다른 계정으로 신청해야 하는 경우가 실제로 있다 — 개인 계정으로 먼저 로그인된 상태. */}
        <button type="button" className={styles.linkButton} onClick={onLogout}>
          다른 계정으로 로그인
        </button>
      </div>
    </AuthGateCard>
  )
}
