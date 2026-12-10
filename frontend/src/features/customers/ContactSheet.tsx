/**
 * 고객사 담당자 시트 (팀장님 2026-12-10) — 입력창 시트(`shared/ui/InputSheet.tsx`, ReactGrid)에 담당자 열을 얹은 것.
 * 고객사 등록·수정창의 '담당자 입력'·'담당자 목록'과 [담당자 등록] 창이 같이 쓴다.
 * 열: 이름* · 부서 · 직책 · 연락처 · 핸드폰 · 이메일* · 비고 (연락처·핸드폰은 하이픈 자동). 칸·줄 다루기는 contactSheetModel.ts.
 */
import { InputSheet, type InputSheetColumn } from '@/shared/ui/InputSheet'
import { formatPhoneKr } from '@/shared/utils/inputText'
import { blankContactRow, CONTACT_COLUMNS, type ContactSheetRow } from './contactSheetModel'

const WIDTH: Record<string, number> = { name: 90, dept: 95, position: 75, phone: 118, mobile: 118, email: 185, note: 130 }
const COLUMNS: InputSheetColumn[] = CONTACT_COLUMNS.map((c) => ({
  key: c.key,
  label: c.label,
  width: WIDTH[c.key] ?? 100,
  required: c.required,
  normalize: c.key === 'phone' || c.key === 'mobile' ? formatPhoneKr : undefined,
}))

export function ContactSheet(props: {
  rows: ContactSheetRow[]
  onChange: (rows: ContactSheetRow[]) => void
  bad?: ReadonlyMap<number, string>
  disabled?: boolean
  height?: number
  /** false = 줄을 늘리지 않는다 (저장된 담당자 목록). */
  grow?: boolean
  emptyText?: string
}) {
  return (
    <InputSheet
      columns={COLUMNS}
      rows={props.rows}
      onChange={props.onChange}
      makeRow={blankContactRow}
      bad={props.bad}
      disabled={props.disabled}
      grow={props.grow}
      height={props.height}
      emptyText={props.emptyText}
    />
  )
}
