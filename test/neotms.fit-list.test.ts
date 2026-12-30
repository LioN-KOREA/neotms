import { dropPlacement } from "../frontend/src/shared/ui/dropPlacement";

/* 입력칸에 붙는 목록 (팀장님 2026-12-30). */
const screen = { top: 0, bottom: 800 };

test("아래에 들어가면 아래, 안 들어가고 위가 넓으면 위", () => {
  expect(dropPlacement({ top: 100, bottom: 130 }, 240, screen).up).toBe(false);
  expect(dropPlacement({ top: 700, bottom: 730 }, 240, screen)).toEqual({ up: true, room: 692 });
  // 위가 더 좁으면 아래에 두고 높이를 줄인다.
  expect(dropPlacement({ top: 100, bottom: 130 }, 900, screen)).toEqual({ up: false, room: 662 });
});
