import { parseTimeText } from "../frontend/src/shared/utils/inputText";
import { BUILTIN_STATES } from "../frontend/src/features/pmsheet/pmStates";
import { editState, editTaskLine, insertEditTask, inputDay, readEditDay } from "../frontend/src/features/pmsheet/editTask";

/* PM 시트 [편집업무 등록] (팀장님 2026-12-29). */
test("날짜 — 해를 안 적으면 오늘에서 가까운 해", () => {
  expect(readEditDay("1/5", "2026-12-29")).toBe("2027-01-05");
  expect(readEditDay("0105", "2026-12-29")).toBe("2027-01-05");
  expect(readEditDay("12/28", "2027-01-04")).toBe("2026-12-28");
  expect(readEditDay("1/5(화)", "2026-12-29")).toBe("2027-01-05");
  expect(readEditDay("2026-01-05", "2026-12-29")).toBe("2026-01-05");
  expect(readEditDay("내일", "2026-12-29")).toBeNull();
  expect(inputDay("2027-01-05")).toBe("1/5(화)");
});

test("한 줄 모양 — 빈 항목은 뺀다", () => {
  expect(editTaskLine({ kind: "선", day: "2027-01-05", time: "15:00", person: "민혜인" })).toBe("* 선편집: 01.05(화) 15시 / 민혜인");
  expect(editTaskLine({ kind: "후", day: "2027-01-05", time: "", person: "모아름" })).toBe("* 후편집: 01.05(화) / 모아름");
  expect(editTaskLine({ kind: "후", day: "", time: "17:30", person: "" })).toBe("* 후편집: 17:30");
  expect(editTaskLine({ kind: "선", day: "", time: "", person: " 민혜인 " })).toBe("* 선편집: 민혜인");
  expect(editTaskLine({ kind: "선", day: "", time: "", person: "" })).toBe("* 선편집:");
});

test("비고에 넣는 자리", () => {
  expect(insertEditTask("", "* 새")).toBe("* 새");
  expect(insertEditTask("* a\n* b\n메모", "* 새")).toBe("* a\n* b\n* 새\n메모");
  expect(insertEditTask("메모1\r\n메모2\n\n", "* 새")).toBe("메모1\n메모2\n* 새");
});

test("시간 읽기", () => {
  expect(["15", "15시", "15시 30분", "1530", "15:30", ""].map(parseTimeText)).toEqual(["15:00", "15:00", "15:30", "15:30", "15:30", ""]);
  expect(parseTimeText("오후")).toBeNull();
});

test("진행 상태 이름은 목록에 있는 것", () => {
  for (const kind of ["선", "후"] as const) expect(BUILTIN_STATES).toContain(editState(kind));
});
