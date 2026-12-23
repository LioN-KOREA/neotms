import { describe, expect, it } from '@jest/globals'
import { defaultPath, bulletAfterBreak, bulletEnter, bulletLevel, bulletPaste, cleanRemark, createValues, formProblem, isBlankRow, langCode, type KakaoForm } from '../frontend/src/features/kakao/kakaoCreate'

const form: KakaoForm = {
  day: '2026-12-23', agit: '번역', manager: ' 민지 ', content: '시트', source: '한국어', targets: ['H', 'I'], prjCode: 'PRJ_000001',
  due: '2027-01-05', time: '오후', remark: '* 27년 1차 시트\n- 영, 일: 8~10행\n* ', path: '', agitText: '', gdocs: '', words: '1,200', chars: '',
}

describe('카카오 업무 생성', () => {
  it('언어 칸 글', () => {
    expect(langCode('한국어', ['H', 'I'])).toBe('한다')
    expect(langCode('한국어', ['H'])).toBe('한영')
    expect(langCode('영어', ['T'])).toBe('영아')
    expect(langCode('한국어', ['J', 'K'])).toBe('한다')
    expect(langCode('', ['H'])).toBe('')
  })
  it('빈 줄 판정', () => {
    expect(isBlankRow({ 'd2:B': '12/23', 'd1:B': '' }, 'd1')).toBe(true)
    expect(isBlankRow({ 'd1:x1': '메모' }, 'd1')).toBe(false)
  })
  it('칸 값 — 도착어만 착수, 날짜는 mm/dd 와 전체 날짜, 오후는 글자 그대로', () => {
    const v = createValues(form, 'd3', 2026)
    expect(v).toMatchObject({ 'd3:B': '12/23', 'd3:_dB': '2026-12-23', 'd3:Z': '01/05', 'd3:_dZ': '2027-01-05', 'd3:D': '민지', 'd3:F': '한다', 'd3:H': '착수', 'd3:I': '착수', 'd3:X': '1200', 'd3:AA': '오후' })
    expect(v['d3:J']).toBeUndefined()
    expect(v['d3:AC']).toBeUndefined()
    expect(v['d3:AB']).toBe('* 27년 1차 시트\n- 영, 일: 8~10행')
  })
  it('출발어와 도착어는 함께', () => {
    expect(formProblem({ ...form, source: '' })).toContain('출발어')
    expect(formProblem({ ...form, targets: [] })).toContain('도착어')
    expect(formProblem({ ...form, source: '', targets: [] })).toBe('')
  })
  it('경로 기본값과 글로 적은 분량', () => {
    expect(defaultPath('2026-12-23', '2027-01-05')).toBe('Z:\\PM\\★ 프로젝트\\ㅋ\\카카오\\이재원\\2026년\\12월\\20270105\\order')
    expect(createValues({ ...form, words: '영: 1,200\n일: 300' }, 'd1', 2026)['d1:X']).toBe('영: 1,200\n일: 300')
  })
  it('말머리', () => {
    expect(bulletEnter({ text: '- 가', start: 3, end: 3 })).toEqual({ text: '- 가\n- ', start: 6, end: 6 })
    expect(bulletLevel({ text: '* 가\n* 나', start: 6, end: 6 }, '-')).toEqual({ text: '* 가\n- 나', start: 6, end: 6 })
    expect(bulletLevel({ text: '- 가', start: 3, end: 3 }, '*').text).toBe('* 가')
    expect(bulletPaste({ text: '* ', start: 2, end: 2 }, '첫 줄\n- 둘째').text).toBe('* 첫 줄\n- 둘째')
    expect(cleanRemark('* \n')).toBe('')
    // 한글 조합 중 Enter — 줄이 먼저 바뀐 뒤 윗줄 단계의 말머리
    expect(bulletAfterBreak({ text: '- 가\n', start: 4, end: 4 })).toEqual({ text: '- 가\n- ', start: 6, end: 6 })
    expect(bulletAfterBreak({ text: '* 가\n\n- 다', start: 4, end: 4 }).text).toBe('* 가\n* \n- 다')
    expect(cleanRemark('말머리 없음')).toBe('* 말머리 없음')
  })
})
