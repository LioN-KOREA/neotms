import { readFileSync } from "node:fs";
import { join } from "node:path";
import { stepAddr } from "../frontend/src/shared/sheetRefPick";

/* 수식 중 방향키로 칸 고르기 (팀장님 2026-12-29). */
test("주소 한 칸 옮기기", () => {
  expect(stepAddr("C5", 1, 0)).toBe("D5");
  expect(stepAddr("Z1", 1, 0)).toBe("AA1");
  expect(stepAddr("C5", 0, -1)).toBe("C4");
  expect(stepAddr("A1", -1, 0)).toBeNull();
  expect(stepAddr("A1", 0, -1)).toBeNull();
  expect(stepAddr("", 1, 0)).toBeNull();
});

test("칸 안 입력칸·수식 입력줄이 지금 칸 주소를 알려 준다", () => {
  const read = (f: string) => readFileSync(join(__dirname, "../frontend/src/features/pmsheet", f), "utf8");
  expect(read("sheetCells.tsx")).toContain("data-self-addr={cell.addrA1 ?? cell.addr}");
  expect(read("PmSheet.tsx")).toContain("data-self-addr={props.address}");
});
