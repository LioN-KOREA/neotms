import { changedKakaoDocs, kakaoDocOfKey, splitKakaoCells } from "../lambdas/neotms/nodejs/neotms/imcsheet/NeotmsKakaoChunk";
import { haveOf, mergeKakao } from "../frontend/src/features/kakao/kakaoSync";

/* 카카오 시트 나눠 담기 (팀장님 2026-12-29). */
test("줄 번호로 200줄씩, 나머지는 기본 문서", () => {
  expect(kakaoDocOfKey("d1:B")).toBe("@KAKAO#0");
  expect(kakaoDocOfKey("d200:_dB")).toBe("@KAKAO#0");
  expect(kakaoDocOfKey("d201:B")).toBe("@KAKAO#1");
  for (const k of ["h1:_month", "h1:H", "ex:1:B", "d1|H"]) expect(kakaoDocOfKey(k)).toBe("@KAKAO");
  const split = splitKakaoCells({ "d1:B": 1, "d201:B": null, "d2:C": 3, "h1:H": 4 });
  expect([...split.keys()].sort()).toEqual(["@KAKAO", "@KAKAO#0", "@KAKAO#1"]);
  expect(split.get("@KAKAO#1")).toEqual({ "d201:B": null });
});

test("바뀐 문서만 — 기본 먼저, 최근 블록부터", () => {
  const versions = { "@KAKAO": "a", "@KAKAO#2": "b", "@KAKAO#10": "c", "@KAKAO#1": "d" };
  expect(changedKakaoDocs(versions, {})).toEqual(["@KAKAO", "@KAKAO#10", "@KAKAO#2", "@KAKAO#1"]);
  expect(changedKakaoDocs(versions, { ...versions, "@KAKAO#2": "old" })).toEqual(["@KAKAO#2"]);
});

const doc = (cells: Record<string, { v: string }>) => ({ cells, cols: {}, rowH: {}, colOrder: [], extraRows: [] });
const view = (parts: object, versions: object) => ({ format: doc({}), parts, versions, staff: [], handovers: {} }) as never;

test("합치기 — 바뀐 블록만 갈아 끼우고, 안 바뀌면 같은 format", () => {
  const first: any = mergeKakao(undefined, view({ "@KAKAO": doc({ "h1:H": { v: "김" } }), "@KAKAO#0": doc({ "d1:B": { v: "1" }, "d2:B": { v: "2" } }) }, { "@KAKAO": "a", "@KAKAO#0": "b" }));
  expect(Object.keys(first.format.cells).sort()).toEqual(["d1:B", "d2:B", "h1:H"]);
  expect(haveOf(first)).toEqual({ "@KAKAO": "a", "@KAKAO#0": "b" });
  const same: any = mergeKakao(first, view({}, { "@KAKAO": "a", "@KAKAO#0": "b" }));
  expect(same.format).toBe(first.format);
  // 지운 칸은 그 블록을 새로 받으면 사라진다.
  const next: any = mergeKakao(first, view({ "@KAKAO#0": doc({ "d1:B": { v: "9" } }) }, { "@KAKAO": "a", "@KAKAO#0": "c" }));
  expect(Object.keys(next.format.cells).sort()).toEqual(["d1:B", "h1:H"]);
});

test("한 번에 다 못 받은 문서는 옛 판으로 다시 청한다", () => {
  const names = ["@KAKAO", "@KAKAO#0", "@KAKAO#1"];
  const first: any = mergeKakao(undefined, view(Object.fromEntries(names.map((n) => [n, doc({})])), Object.fromEntries(names.map((n) => [n, "old"]))));
  const next: any = mergeKakao(first, view({ "@KAKAO": doc({}) }, Object.fromEntries(names.map((n) => [n, "new"]))));
  expect(haveOf(next)).toEqual({ "@KAKAO": "new", "@KAKAO#0": "old", "@KAKAO#1": "old" });
});
