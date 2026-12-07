/** 청구·정산 입력란 — [확인] 을 누르지 않고 닫을 때 묻는 창 (팀장님 2026-12-07). */
import { askConfirm } from '@/shared/ui/dialogs'

/** 확인하지 않은 입력이 있을 때 닫을지 묻는다. */
export function askCloseUnconfirmed(word: string): Promise<boolean> {
  return askConfirm({
    title: '확인하지 않은 입력',
    message: `[확인] 을 누르지 않은 ${word} 입력이 있습니다. 닫을까요?`,
    detail: `닫으면 확인하지 않은 ${word} 입력은 저장되지 않습니다. 저장하려면 [계속 작성] 을 누르고 [확인] 을 눌러 주세요.`,
    confirmLabel: '저장하지 않고 닫기',
    cancelLabel: '계속 작성',
    tone: 'warn',
  })
}
