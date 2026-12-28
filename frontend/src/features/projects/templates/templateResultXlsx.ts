/**
 * 템플릿 프로젝트 생성 결과 엑셀 (팀장님 2026-12-18) — 옛 프로그램의 '기록표(!_Table_TMS_Project.xlsx)' 를 대신한다.
 * 화면의 결과 표와 같은 열. exceljs 는 무거워서 누를 때만 불러온다.
 */
import { WEEKDAY_KO, weekdayOf, type TaskResult } from './templateRun'

export const RESULT_HEADERS = ['날짜', '템플릿', '프로젝트명', '프로젝트 코드', '작업 코드', 'PO 코드', '결과', '비고'] as const

export const statusLabel = (r: Pick<TaskResult, 'status' | 'projectExisted'>): string =>
  r.status === 'done' ? (r.projectExisted ? '완료(기존 프로젝트 이어서)' : '완료') : r.status === 'failed' ? '실패' : r.status === 'running' ? '진행 중' : '대기'

export async function buildTemplateResultXlsx(rows: readonly TaskResult[]): Promise<Blob> {
  const ExcelJS = (await import('exceljs-community')).default
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('템플릿 프로젝트 생성')
  ws.columns = [{ width: 16 }, { width: 18 }, { width: 38 }, { width: 16 }, { width: 14 }, { width: 40 }, { width: 22 }, { width: 60 }]
  const head = ws.addRow([...RESULT_HEADERS])
  head.font = { bold: true }
  head.alignment = { horizontal: 'center', vertical: 'middle' }
  head.eachCell((c) => {
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFDE7C4' } }
    c.border = { bottom: { style: 'thin', color: { argb: 'FF999999' } } }
  })
  for (const r of rows) {
    ws.addRow([
      `${r.date}(${WEEKDAY_KO[weekdayOf(r.date)]})`,
      r.templateLabel,
      r.projectName,
      r.projectCode ?? '',
      r.jobCode ?? '',
      r.poCodes.join(', '),
      statusLabel(r),
      [...r.warnings, r.error ? `오류: ${r.error}` : ''].filter(Boolean).join(' / '),
    ])
  }
  ws.views = [{ state: 'frozen', ySplit: 1 }]
  const buf = await wb.xlsx.writeBuffer()
  return new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
}
