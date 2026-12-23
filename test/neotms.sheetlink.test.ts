import { dragRef } from "../frontend/src/shared/sheetRefPick";
import { cellLink, findUrl, normalizeUrl, safeUrl } from '../frontend/src/shared/sheetLink'
import { putRef, rangeRef, takesRef } from '../frontend/src/shared/sheetRefPick'
import { PmStyleSchema } from '../lambdas/neotms/nodejs/neotms/pmsheet/NeotmsPmSheet.schemas'
import * as v from 'valibot'

describe('시트 링크', () => {
  it('글 속의 주소', () => {
    expect(findUrl('참고 https://a.com/b.')).toEqual({ url: 'https://a.com/b', start: 3, end: 18 })
    expect(findUrl('www.example.com')?.url).toBe('https://www.example.com')
    expect(findUrl('보고서.docx/수정')).toBeNull()
    expect(findUrl('a@www.com')).toBeNull()
    expect(findUrl('docs.google.com/d/1')).toBeNull()
    expect(findUrl('docs.google.com/d/1', true)?.url).toBe('https://docs.google.com/d/1')
  })
  it('위험한 주소는 걸지 않는다', () => {
    expect(safeUrl('javascript:alert(1)')).toBeUndefined()
    expect(normalizeUrl('javascript:alert(1)')).toBeNull()
    expect(normalizeUrl('naver.com')).toBe('https://naver.com')
    expect(cellLink('x', 'javascript:alert(1)')).toBeNull()
  })
  it('넣은 링크·지운 링크', () => {
    expect(cellLink('보기', 'https://a.com')).toEqual({ url: 'https://a.com', start: 0, end: 2 })
    expect(cellLink('', 'https://a.com')).toBeNull()
    expect(cellLink('https://a.com', '!https://a.com')).toBeNull()
    expect(cellLink('https://b.com', '!https://a.com')?.url).toBe('https://b.com')
  })
  it('서버가 링크를 받는다', () => {
    expect(v.safeParse(PmStyleSchema, { link: 'https://a.com' }).success).toBe(true)
    expect(v.safeParse(PmStyleSchema, { link: '!https://a.com' }).success).toBe(true)
    expect(v.safeParse(PmStyleSchema, { link: 'javascript:1' }).success).toBe(false)
  })
})

describe('수식에 칸 넣기', () => {
  it('넣을 수 있는 자리', () => {
    expect(takesRef('=', 1)).toBe(true)
    expect(takesRef('=SUM(', 5)).toBe(true)
    expect(takesRef('=A1', 3)).toBe(false)
    expect(takesRef('="a,', 4)).toBe(false)
    expect(takesRef('a=', 2)).toBe(false)
  })
  it('범위와 끼워 넣기', () => {
    expect(rangeRef('C3', 'A1')).toBe('A1:C3')
    expect(rangeRef('AA2', 'B1')).toBe('B1:AA2')
    expect(rangeRef('B2', 'B2')).toBe('B2')
    expect(putRef('=SUM()', 5, 5, 'A1:C3')).toEqual({ value: '=SUM(A1:C3)', caret: 10 })
  })
})

test("drag from a [column] cell still makes an A1 range", () => {
  const start = { addr: "[분량]", a1: "B2" };
  expect(dragRef(start, start)).toBe("[분량]");
  expect(dragRef(start, { addr: "C3", a1: "C3" })).toBe("B2:C3");
});
