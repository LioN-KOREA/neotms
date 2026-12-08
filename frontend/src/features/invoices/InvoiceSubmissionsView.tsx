/**
 * 업무 > 인보이스 확인·제출 (팀장님 2026-12-07, db/029).
 *
 *   탭: [전체] (기본, 팀장님 2026-12-08 — 내 인보이스 + 확인요청, 같은 상태 거르기) [내 인보이스] — 내가 올린 것 (상태로 거르기)   [확인요청 N] — 다른 PM 이 나에게 확인을 요청한 PO 가 든 인보이스
 *   [+ 인보이스 등록] → 등록 창 (파일 끌어다 놓기 → [분석] → PO 목록 → 확인 → 제출).
 *   제출된 것은 경영지원부가 결제 > 번역가 인보이스에서 처리한다. 돌려보내면 다시 '작성중' 으로 사유와 함께 돌아온다.
 */
import { useState } from "react";
import {
  SUBMISSION_STATES_UI,
  useInvoiceSubmissions,
  type InvoiceSubmission,
} from "@/apis/invoiceSubmission.api";
import { useProfile } from "@/apis/queries/neotms.query";
import { ErrorNotice } from "@/shared/ui/Feedback";
import ui from "@/shared/ui/ui.module.css";
import { InvoiceRegisterModal } from "./InvoiceRegisterModal";
import { InvoiceSubmissionCard } from "./InvoiceSubmissionCard";

export function InvoiceSubmissionsView() {
  const profile = useProfile().data;
  const me = profile?.staffId;
  const [tab, setTab] = useState<"all" | "mine" | "requested">("all");
  const [states, setStates] = useState<string[]>(["작성중", "제출"]);
  const [adding, setAdding] = useState(false);
  const mine = useInvoiceSubmissions("mine", states, tab !== "requested");
  const requested = useInvoiceSubmissions("requested");
  const reqCount = requested.data?.items.length ?? 0;
  const q = tab === "requested" ? requested : mine;
  /** 전체 = 내 인보이스(상태 거르기) + 확인요청(같은 상태로 거름), 겹치면 한 번, 최근 등록 먼저. */
  const all = (() => {
    if (tab !== "all") return [];
    const seen = new Set<string>();
    const out: InvoiceSubmission[] = [];
    for (const s of [
      ...(mine.data?.items ?? []),
      ...(requested.data?.items ?? []).filter(
        (r) => states.length === 0 || states.includes(r.state),
      ),
    ]) {
      if (seen.has(s.id)) continue;
      seen.add(s.id);
      out.push(s);
    }
    return out.sort((a, b) =>
      (b.createdAt ?? "").localeCompare(a.createdAt ?? ""),
    );
  })();
  const items = tab === "all" ? all : (q.data?.items ?? []);
  const loading =
    tab === "all" ? mine.isLoading || requested.isLoading : q.isLoading;
  const toggle = (s: string) =>
    setStates((p) => (p.includes(s) ? p.filter((x) => x !== s) : [...p, s]));

  return (
    <div className={ui.page}>
      <div className={ui.pageBar}>
        <p className={ui.pageNote}>
          벤더 인보이스를 올리면 PO 번호와 금액을 읽어 PO 를 찾아 줍니다. 내 PO
          는 <b>확인</b>, 다른 PM 의 PO 는 직접 <b>확인</b>하거나{" "}
          <b>확인요청</b>을 보내세요. 모든 PO 가 확인되면 경영지원부에{" "}
          <b>제출</b>합니다. PO 금액과 인보이스 금액이 다르면 주황 글씨로
          보입니다.
        </p>
        <span className={ui.spacer} />
        <button
          type="button"
          className={`${ui.btn} ${ui.btnPrimary}`}
          onClick={() => setAdding(true)}
        >
          + 인보이스 등록
        </button>
      </div>

      <div className={ui.card}>
        <div
          className={ui.cardHeader}
          style={{
            display: "flex",
            alignItems: "center",
            gap: 10,
            flexWrap: "wrap",
          }}
        >
          <span className={ui.jobTabs} role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={tab === "all"}
              className={`${ui.jobTab} ${tab === "all" ? ui.jobTabOn : ""}`}
              onClick={() => setTab("all")}
            >
              전체
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "mine"}
              className={`${ui.jobTab} ${tab === "mine" ? ui.jobTabOn : ""}`}
              onClick={() => setTab("mine")}
            >
              내 인보이스
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "requested"}
              className={`${ui.jobTab} ${tab === "requested" ? ui.jobTabOn : ""}`}
              onClick={() => setTab("requested")}
            >
              확인요청{reqCount ? ` ${String(reqCount)}` : ""}
            </button>
          </span>
          {tab !== "requested" ? (
            <>
              {/* 탭과 상태 토글 사이 구분 (팀장님 2026-12-08) — 회색, 굵지 않게 */}
              <span
                aria-hidden="true"
                style={{
                  color: "#AEAEAE",
                  fontWeight: 400,
                  fontSize: 18,
                  lineHeight: 1,
                  padding: "0 2px",
                }}
              >
                |
              </span>
              <span
                className={ui.jobTabs}
                role="group"
                aria-label="상태 (여러 개 선택)"
              >
                {SUBMISSION_STATES_UI.map((s) => (
                  <button
                    key={s}
                    type="button"
                    className={`${ui.jobTab} ${states.includes(s) ? ui.jobTabOn : ""}`}
                    aria-pressed={states.includes(s)}
                    title="눌러서 켜기·끄기 (여러 개 선택, 모두 끄면 전체)"
                    onClick={() => toggle(s)}
                  >
                    {s}
                  </button>
                ))}
              </span>
            </>
          ) : null}
          <span className={ui.spacer} />
          <span className={ui.hint}>
            {loading ? "불러오는 중…" : `${String(items.length)}건`}
          </span>
        </div>
      </div>
      <ErrorNotice
        error={tab === "all" ? (mine.error ?? requested.error) : q.error}
      />
      {!loading && items.length === 0 ? (
        <p className={ui.hint}>
          {tab === "requested"
            ? "나에게 온 확인요청이 없습니다."
            : "인보이스가 없습니다. [+ 인보이스 등록] 으로 올려 주세요."}
        </p>
      ) : null}
      {items.map((s) => {
        // 전체 탭: 내가 올린 것은 내 인보이스처럼, 남이 올린 것은 확인요청처럼.
        const mode =
          tab === "requested" || (tab === "all" && s.submittedBy !== me)
            ? "requested"
            : "owner";
        return (
          <InvoiceSubmissionCard
            key={s.id}
            sub={s}
            me={me}
            mode={mode}
            collapsed={mode === "owner" && s.state !== "작성중"}
          />
        );
      })}
      {adding ? (
        <InvoiceRegisterModal me={me} onClose={() => setAdding(false)} />
      ) : null}
    </div>
  );
}
