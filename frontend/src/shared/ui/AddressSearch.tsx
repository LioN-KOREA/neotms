/**
 * 주소 검색 (팀장님 2026-12-02) — 동·번지, 도로명, 건물 이름으로 찾아 고르면 우편번호와 주소가 채워진다.
 *
 * 카카오(다음) 우편번호 서비스를 쓴다: 무료, 키 없음, 서버·DB 변경 없음. 스크립트는 [주소 검색] 을
 * 처음 누를 때만 불러온다 — 주소를 쓰지 않는 화면은 아무것도 받지 않는다. 검색창은 새 창(팝업)이
 * 아니라 우리 앱의 창 안에 넣는다(embed). 고른 뒤에도 주소 칸은 손으로 고칠 수 있다 — 층·호수는 직접.
 *
 * 카카오가 멈추거나 막혀 스크립트를 못 받으면 안내만 하고, 손으로 입력하는 것은 그대로 된다.
 */
import { useEffect, useRef, useState } from 'react'
import { Modal } from './Modal'
import ui from './ui.module.css'
import { formatKrAddress, type PostcodeData } from '@/shared/utils/address'

const SCRIPT_URL = 'https://t1.kakaocdn.net/mapjsapi/bundle/postcode/prod/postcode.v2.js'

interface PostcodeCtor {
  new (opts: { oncomplete: (d: PostcodeData) => void; width: string; height: string }): { embed: (el: HTMLElement) => void }
}

declare global {
  interface Window {
    daum?: { Postcode?: PostcodeCtor }
    kakao?: { Postcode?: PostcodeCtor }
  }
}

let loading: Promise<PostcodeCtor> | null = null
function loadPostcode(): Promise<PostcodeCtor> {
  const ready = () => window.kakao?.Postcode ?? window.daum?.Postcode
  const have = ready()
  if (have) return Promise.resolve(have)
  if (loading) return loading
  loading = new Promise<PostcodeCtor>((resolve, reject) => {
    const s = document.createElement('script')
    s.src = SCRIPT_URL
    s.async = true
    s.onload = () => {
      const ctor = ready()
      if (ctor) resolve(ctor)
      else reject(new Error('주소 검색 서비스를 불러오지 못했습니다.'))
    }
    s.onerror = () => reject(new Error('주소 검색 서비스(카카오)에 연결하지 못했습니다. 주소는 손으로 입력해 주세요.'))
    document.head.appendChild(s)
  }).catch((e: unknown) => {
    loading = null
    throw e
  })
  return loading
}

/** [주소 검색] 단추 + 검색 창. 고르면 onPick(우편번호, 주소 한 줄). */
export function AddressSearchButton(props: { onPick: (zip: string, address: string) => void; className?: string }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        type="button"
        className={props.className ?? ui.btn}
        title="동·번지, 도로명, 건물 이름으로 찾아 우편번호와 주소를 채웁니다"
        onClick={() => setOpen(true)}
      >
        🔍 주소 검색
      </button>
      {open ? (
        <AddressSearchModal
          onClose={() => setOpen(false)}
          onPick={(zip, addr) => {
            setOpen(false)
            props.onPick(zip, addr)
          }}
        />
      ) : null}
    </>
  )
}

function AddressSearchModal(props: { onClose: () => void; onPick: (zip: string, address: string) => void }) {
  const box = useRef<HTMLDivElement>(null)
  const [error, setError] = useState<string | null>(null)
  const pick = useRef(props.onPick)
  useEffect(() => {
    pick.current = props.onPick
  })
  useEffect(() => {
    let alive = true
    loadPostcode()
      .then((Postcode) => {
        if (!alive || !box.current) return
        new Postcode({
          oncomplete: (d) => pick.current(d.zonecode, formatKrAddress(d)),
          width: '100%',
          height: '100%',
        }).embed(box.current)
      })
      .catch((e: unknown) => {
        if (alive) setError(e instanceof Error ? e.message : String(e))
      })
    return () => {
      alive = false
    }
  }, [])
  return (
    <Modal title="주소 검색" onClose={props.onClose} width={520}>
      <p className={ui.hint} style={{ marginTop: 0 }}>
        예: 역삼동 737 · 테헤란로 152 · 건물 이름. 고르면 우편번호와 주소가 채워지고, 층·호수는 주소 칸 끝에 직접 적어 주세요.
      </p>
      {error ? <p style={{ color: '#d93025', fontSize: 13 }}>{error}</p> : null}
      <div ref={box} style={{ height: 460, border: '1px solid var(--border, #d9dde3)', borderRadius: 6, overflow: 'hidden' }} />
    </Modal>
  )
}
