import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import {
  codeText,
  COIN_CODES,
  HIDDEN_CODE_DOMAINS,
  isHiddenCodeDomain,
} from "../frontend/src/apis/neotms.codes";

/*
 * 코드값이 화면·문서·메일에 그대로 새어 나오지 않는가 (팀장님 2026-12-21).
 *
 * ## 왜 한 파일이 필요한가
 *
 * `sys_code.code` 는 식별자이고 `code_name` 이 읽을 글자다. 씨드가 한동안 **코드값 자리에 한글
 * 이름을 넣고 있었기 때문에**(`code='한국어'`) 코드를 그대로 찍는 화면이 전부 멀쩡해 보였고,
 * 코드값을 `<DOMAIN>_0000NN` 으로 바로잡자 열일곱 자리가 한꺼번에 코드를 드러냈다 — 번역가
 * 목록, 작업 표, PM 시트, 번역가에게 나가는 발주서, 고객사에게 나가는 견적서, 의뢰메일 제목,
 * 서버가 보내는 인수인계 메일, 마진 리포트의 언어쌍 축까지.
 *
 * 고친 것은 씨드가 아니라 **씨드가 가리고 있던 결함**이다. 그래서 이 시험들은 "지금 이름이
 * 보이는가" 가 아니라 **"코드를 그대로 찍는 모양이 다시 생기지 않는가"** 를 지킨다 — 앞의 것은
 * 같은 사고가 한 자리에서 다시 나도 통과한다.
 */

const here = __dirname;
const read = (...segments: string[]) => readFileSync(path.join(here, "..", ...segments), "utf8");
const frontend = (...segments: string[]) => read("frontend", "src", ...segments);
/** 주석을 뗀 소스. 결함을 설명하는 주석이 결함의 모양을 그대로 인용하기 때문이다. */
const stripped = (text: string) =>
  text.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/^\s*\/\/[^\n]*$/gm, " ");

/* -------------------------------------------------------------------------- */
/* The resolver                                                               */
/* -------------------------------------------------------------------------- */

describe("codeText — 코드에서 보이는 글자로", () => {
  const rows = [
    { code: "LANG_000001", codeName: "한국어", codeEngName: "KOR", codeParent: "LANG" },
    { code: "LANG_000002", codeName: "영어", codeEngName: "ENG", codeParent: "LANG" },
    { code: "UNIT_000001", codeName: "단어수", codeEngName: "WORD", codeParent: "UNIT" },
    { code: "WORK_000002", codeName: "번역", codeEngName: null, codeParent: "WORK" },
    { code: "GIVE_000001", codeName: "2주(국내)", codeEngName: null, codeParent: "GIVE" },
  ] as never;
  const names = codeText(rows);

  test("이름으로 바꾸고, 못 찾으면 코드를 그대로 돌려준다", () => {
    expect(names.name("LANG_000001")).toBe("한국어");
    expect(names.name("GIVE_000001")).toBe("2주(국내)");
    /*
     * 못 찾은 코드는 **빈 글자가 아니라 코드**다. 빈 칸은 "값이 없다" 로 읽히는데 실제로는 값이
     * 있고 이름만 없는 상태이고, 그 둘을 섞으면 비어 보이는 칸을 채우려고 담당자가 멀쩡한 값을
     * 덮어쓴다. 못생긴 사실이 예쁜 거짓보다 낫다.
     */
    expect(names.name("LANG_999999")).toBe("LANG_999999");
    /* 값이 아예 없을 때만 빈 글자. 이쪽은 정말로 "값이 없다" 가 맞다. */
    expect(names.name(null)).toBe("");
    expect(names.name("  ")).toBe("");
  });

  test("도메인을 묻지 않는다 — 코드가 테이블 전체에서 유일하므로", () => {
    /*
     * `sys_code.code` 는 UNIQUE 제약이 테이블 전체에 걸려 있다(001). 도메인까지 맞춰 보게 하면
     * "코드는 맞는데 도메인이 달라서" 이름을 못 찾는 경우가 생기고, 그때 화면에 떨어지는 것은 빈
     * 칸이 아니라 **코드값 그대로** — 막으려던 바로 그것이다.
     */
    expect(names.name("UNIT_000001")).toBe("단어수");
    expect(names.name("WORK_000002")).toBe("번역");
  });

  test("영문 이름은 영문 → 한글 → 코드 순으로 떨어진다", () => {
    expect(names.eng("LANG_000001")).toBe("KOR");
    /*
     * 영문 이름이 없으면 한글로. 영문 발주서의 언어 칸이 비는 것보다 '번역' 이 찍히는 쪽이
     * 번역가에게 읽히고, 영문 이름은 유지보수 화면에서 채우면 다음 발행부터 반영된다.
     */
    expect(names.eng("WORK_000002")).toBe("번역");
    expect(names.eng("LANG_999999")).toBe("LANG_999999");
  });

  test("언어쌍은 한쪽만 있어도 읽히고, 둘 다 없으면 빈 글자다", () => {
    expect(names.pair("LANG_000001", "LANG_000002")).toBe("한국어 → 영어");
    expect(names.pair("LANG_000001", "LANG_000002", { eng: true, arrow: " > " })).toBe("KOR > ENG");
    /* 도착어만 정해진 작업이 실제로 있다. 없는 쪽을 빈 칸으로 두면 화살표가 허공을 가리킨다. */
    expect(names.pair("LANG_000001", null, { missing: "?" })).toBe("한국어 → ?");
    expect(names.pair(null, null)).toBe("");
  });

  test("코드 목록이 아직 없어도 터지지 않는다 — 코드를 그대로 보여 준다", () => {
    /*
     * 응답이 도착하기 전의 한 번의 렌더가 이 상태다. 여기서 빈 글자를 돌려주면 표가 한 번
     * 깜빡이며 비었다가 채워지고, 그 사이에 저장을 누른 사람이 빈 값을 저장한다.
     */
    const empty = codeText(undefined);
    expect(empty.name("LANG_000001")).toBe("LANG_000001");
    expect(empty.pair("LANG_000001", "LANG_000002")).toBe("LANG_000001 → LANG_000002");
  });
});

/* -------------------------------------------------------------------------- */
/* The shapes that must not come back                                         */
/* -------------------------------------------------------------------------- */

describe("코드값을 그대로 찍는 모양이 돌아오지 않는가", () => {
  /**
   * 코드 칸을 들고 있는 접근자들. 이 이름들이 **JSX 중괄호 안이나 글자 이어붙이기 안에** 그대로
   * 들어가면 화면에 코드가 찍힌다.
   */
  const RAW = String.raw`(?:\w+\??\.)(?:jobSlang|jobElang|poSlang|poElang|unitCode|poUnitCode|poWorkCode|tranUpro|tranWorkCon|tranGiveBasis)`;

  /**
   * 해석기를 거친 자리를 줄에서 **통째로 들어낸다.**
   *
   * `names.pair(j.jobSlang, j.jobElang)` 안에도 `j.jobSlang` 이라는 글자가 그대로 들어 있어서,
   * 들어내지 않으면 **고쳐 놓은 줄이 전부 걸린다.** 괄호를 세어서 인자까지 잘라내야 하는 이유는
   * 인자 안에 또 괄호가 들어가기 때문이다 (`names.pair(a, b, { missing: '?' })`).
   *
   * `label`·`lname` 같은 지역 이름까지 넣는 것은, 발주서가 국·영문에 따라 `names.eng` 와
   * `names.name` 을 갈아 끼우려고 해석기를 한 번 감싸 두었기 때문이다.
   */
  const RESOLVERS = /\b(?:(?:names|codeName)\.(?:name|eng|pair)|label|lname|workName|fieldName|subFieldName|langText|volumeOf|jobPair|str)\s*\(/;
  const withoutResolved = (line: string): string => {
    let out = line;
    for (;;) {
      const hit = RESOLVERS.exec(out);
      if (!hit) return out;
      let depth = 0;
      let end = hit.index + hit[0].length - 1;
      for (; end < out.length; end += 1) {
        if (out[end] === "(") depth += 1;
        else if (out[end] === ")") {
          depth -= 1;
          if (depth === 0) break;
        }
      }
      /* 괄호가 다음 줄에서 닫히면 여기까지만 잘라낸다 — 무한 반복을 막는 것이 먼저다. */
      out = out.slice(0, hit.index) + " " + out.slice(end + 1);
    }
  };

  /** 화면을 그리는 파일 전부 (시험·테스트 보조 제외). */
  const viewFiles = (() => {
    const out: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir)) {
        const full = path.join(dir, entry);
        if (statSync(full).isDirectory()) walk(full);
        else if (/\.tsx?$/.test(entry)) out.push(full);
      }
    };
    walk(path.join(here, "..", "frontend", "src"));
    return out;
  })();

  test("코드 칸을 표의 한 칸이나 이어붙인 글자에 그대로 넣지 않는다", () => {
    /*
     * 찾는 모양 두 가지:
     *   `<td>{row.jobSlang}`        — 칸에 코드를 그대로
     *   `${row.unitCode ?? ''}`     — 글자 안에 코드를 그대로
     *
     * 저장·전달은 걸리지 않는다. `poSlang: row.slang` 처럼 코드를 코드로 넘기는 것은 맞는
     * 동작이고(발주에 들어갈 값이다), 그 줄은 `키:` 모양이라 아래 정규식에 걸리지 않는다.
     */
    const offenders: string[] = [];
    for (const file of viewFiles) {
      const src = stripped(readFileSync(file, "utf8"));
      const lines = src.split("\n");
      lines.forEach((raw, i) => {
        const line = withoutResolved(raw);
        const inCell = new RegExp(String.raw`<(?:td|strong|span)[^>]*>\s*\{[^}]*${RAW}`).test(line);
        const inTemplate = new RegExp(String.raw`\$\{[^}]*${RAW}`).test(line);
        const inJoin = new RegExp(String.raw`\[\s*${RAW}\s*,\s*${RAW}\s*\]`).test(line);
        if (inCell || inTemplate || inJoin) {
          offenders.push(`${path.relative(path.join(here, ".."), file)}:${String(i + 1)}: ${raw.trim()}`);
        }
      });
    }
    expect(offenders).toEqual([]);
  });

  test("번역가에게 나가는 발주서는 코드를 인쇄하지 않는다", () => {
    /*
     * 종이다. 화면이면 고치는 순간 나아지지만, 발행된 발주서는 이미 번역가의 메일함에 있다 —
     * `LANGUAGE: LANG_000001 > LANG_000002` 와 금액표 머리글 `UNIT_000001` 이 그렇게 나갔다.
     */
    const doc = stripped(frontend("features", "payment", "print", "PoPrintDoc.tsx"));
    expect(doc).toContain("names.pair(po.poSlang, po.poElang");
    expect(doc).toContain("label(po.poUnitCode)");
    expect(doc).toContain("label(po.poCategory)");
    expect(doc).not.toContain("text(po.poSlang)");
    expect(doc).not.toContain("text(po.poUnitCode)");

    /*
     * 영문 서식은 `code_eng_name` 을 먼저 쓴다 — 영문 발주서에 '한국어' 가 찍히면 해외 번역가가
     * 읽을 수 없다.
     */
    expect(doc).toContain("const label = eng ? names.eng : names.name");

    /*
     * `names` 는 **prop 이고 훅이 아니다.** PDF 다운로드가 이 컴포넌트를 `createRoot` 로 떼어낸
     * 트리에 그리는데(화면 밖에서 PDF 로 뜨려고) 거기에는 `QueryClientProvider` 가 없다. 훅이면
     * 그 자리에서 터지고, 터지는 것은 화면이 아니라 [다운로드] 단추다.
     */
    expect(doc).toContain("names: CodeText");
    expect(doc).not.toMatch(/useCodeText\(\)/);
    const download = frontend("features", "payment", "print", "downloadPos.tsx");
    expect(download).toContain("names: CodeText");
    expect(download).toContain("names={names}");
  });

  test("고객사에게 나가는 견적서는 — 글자를 저장하므로 더욱 — 코드를 적지 않는다", () => {
    /*
     * `QuoteDoc.lines[].lang` 은 만들 때 한 번 계산되어 **문서에 박힌다**(담당자가 고칠 수 있는
     * 칸이라서). 다른 화면은 그릴 때마다 새로 읽으므로 고치면 그 순간 나아지지만, 이 칸만은
     * 이미 만든 견적서가 낫지 않는다 — 다시 만드는 수밖에 없다.
     */
    const model = stripped(read("frontend", "src", "features", "quotes", "quoteModel.ts"));
    expect(model).toContain("names.pair(j.jobSlang, j.jobElang");
    expect(model).toContain("names.name(j.jobCategory)");
    /* 필수 필드다. 선택이면 안 넘긴 자리가 조용히 코드를 적는다. */
    expect(model).toMatch(/names: CodeText\s*\n\}/);

    /*
     * 다만 `jobKey` 는 코드 그대로여야 한다. 그 값은 "견적서를 만든 뒤 작업이 바뀌었는가" 를
     * 따지는 키이고 비교 대상은 저장된 데이터다 — 이름으로 만들면 유지보수 화면에서 '영어' 를
     * 고치는 것만으로 모든 옛 견적서가 '바뀜' 으로 표시된다.
     */
    expect(model).toMatch(/const base = \[j\.jobName, j\.jobSlang, j\.jobElang, j\.jobCategory/);
  });

  test("의뢰메일은 국문 제목에서도 이름을 쓴다", () => {
    /*
     * 영문 제목은 처음부터 `names.workEng` 를 거치고 있었는데 국문 제목만 코드를 그대로 이어
     * 붙이고 있었다 — "…까지 WORK_000002 요청" 이라는 제목의 메일이 번역가에게 나갔다는 뜻이다.
     * `MailNames` 주석이 바로 그 사고를 막으려고 적혀 있는데 그 한 줄만 길을 비껴갔다.
     */
    const tpl = stripped(read("frontend", "src", "features", "purchaseorders", "requestMailTemplate.ts"));
    expect(tpl).toContain("names.nameKo('WORK', p.poWorkCode.trim())");
    expect(tpl).not.toMatch(/uniq\(pos\.map\(\(p\) => p\.poWorkCode\?\.trim\(\) \?\? ''\)\)/);
  });

  test("서버가 보내는 인수인계 메일은 SQL 에서 이름을 읽는다", () => {
    /*
     * 메일을 만드는 함수는 순수 함수라 DB 가 없고, 같은 메일을 **두 질의**가 먹인다
     * (`HandoverJobsOps` 와 `HandedJobsOps`). 그래서 조인을 SQL 에 둔다 — 어느 쪽도 잊을 수 없다.
     */
    for (const file of [
      ["lambdas", "neotms", "nodejs", "neotms", "handover", "NeotmsHandover.dbops.ts"],
      ["lambdas", "neotms", "nodejs", "neotms", "handover", "NeotmsJobHandover.dbops.ts"],
    ]) {
      const src = read(...file);
      expect(src).toContain("LEFT JOIN sys_code sc_s ON sc_s.code = jdl.job_slang");
      expect(src).toContain("LEFT JOIN sys_code sc_e ON sc_e.code = jdl.job_elang");
      /* 코드로 떨어지는 것이 맨 끝 — 은퇴한 코드라도 언어 칸이 비는 것보다는 낫다. */
      expect(src).toContain("COALESCE(NULLIF(btrim(sc_s.code_name), ''), jdl.job_slang) AS job_slang");
      expect(src).not.toMatch(/jdl\.job_slang\s+AS job_slang/);
    }
  });

  test("인계 시트가 읽는 snapshot 도 이름으로 얼린다", () => {
    /*
     * `job_handover.snapshot` 은 인계한 순간의 값을 그대로 굳혀 두고 인계 시트가 그것을 그대로
     * 찍는다. 나중에 화면을 고쳐도 **이미 저장된 행에는 닿지 않으므로**, 코드로 얼려 두면 그
     * 인계 기록은 영원히 `WORK_000002` 다.
     */
    const ops = read("lambdas", "neotms", "nodejs", "neotms", "pmsheet", "NeotmsPmSheet.dbops.ts");
    expect(ops).toContain("'workCode', COALESCE(NULLIF(btrim(sc_w.code_name), ''), j.work_code)");
    expect(ops).toContain("LEFT JOIN sys_code sc_w ON sc_w.code = j.work_code");
    expect(ops).not.toContain("'workCode', j.work_code,");
    expect(ops).not.toContain("'lang', concat_ws('→', jdl.job_slang, jdl.job_elang)");
  });

  test("PM 시트는 언어 칸을 이름으로 묶고, 업무 칸만 코드를 남긴다", () => {
    /*
     * 두 칸을 **다르게** 다룬다.
     *
     * 언어 칸은 `fixedRaw` 가 처음부터 이름으로 만든다 — 합쳐진 글자라(`한국어→영어·일본어`)
     * 저장되는 값도 코드와 비교되는 값도 아니다. 이름으로 바꾼 **뒤에** 중복을 없애야 보이는
     * 글자와 묶임이 일치한다.
     *
     * 업무 칸은 반대로 `fixedRaw` 가 코드를 그대로 돌려주고 `cellValue` 가 보일 때만 이름으로
     * 바꾼다: 그 값이 업무 선택 메뉴의 '지금 고른 것'(`TaskMenu` 의 `current`)으로 쓰이고
     * 거기서는 코드끼리 맞춰 보기 때문이다. 이름을 넘기면 메뉴에서 현재 값 표시가 사라진다.
     *
     * 거르기 목록과 정렬은 둘 다 `shown` 을 보므로(`shownFor`·`distinctValues`) 어느 쪽이든
     * 이름으로 걸러지고 이름으로 정렬된다.
     */
    const model = read("frontend", "src", "features", "pmsheet", "sheetModel.ts");
    expect(model).toContain("const sources = [...new Set(all.map((r) => names.name(r.slang)))]");
    expect(model).toContain("if (column.key === 'task') {");
    expect(model).toContain("return { raw, shown: ctx.names.name(raw) }");
    /* 업무 칸의 raw 는 코드 그대로 — `row.workCode` 를 이름으로 바꾸지 않는다. */
    expect(model).toContain("return row.fields.task || row.workCode || ''");
    /* 거르기 목록이 이름을 쓰려면 해석기가 거기까지 가야 한다. */
    expect(model).toMatch(/export function distinctValues\([\s\S]*?names: CodeText,\n\)/);
  });

  test("마진 리포트의 언어쌍 축은 영문 약칭으로 읽힌다", () => {
    /*
     * 여기 있던 주석은 "두 조인을 더 쓰면서까지 한글 전체 이름을 찍을 것 없다, 회사는 KO > EN
     * 이라고 말한다" 였다. 두 가지가 다 틀렸다 — 조인이 없으면 축의 이름이 `LANG_000001 >
     * LANG_000002` 가 되고, 회사가 말하는 그 약칭은 `code_eng_name` 에 들어 있다(KOR·ENG·JPN).
     */
    const ops = read("lambdas", "neotms", "nodejs", "neotms", "reports", "NeotmsReport.dbops.ts");
    expect(ops).toContain("LEFT JOIN sys_code scsl ON scsl.code = jdl.job_slang");
    expect(ops).toMatch(/NULLIF\(btrim\(\$\{alias\}\.code_eng_name\), ''\)/);
    /* 코드가 맨 끝에 남아야 '?' 가 "빈 언어" 라는 뜻을 유지한다 — 리포트 시험의 긴 주석 참고. */
    expect(ops).toMatch(/NULLIF\(\$\{column\}, ''\), '\?'/);
  });
});

/* -------------------------------------------------------------------------- */
/* 번역가 창의 비슷한 이름 세 칸                                                 */
/* -------------------------------------------------------------------------- */

describe("지급 방법 · 지급 기준 · 소득세율 (팀장님 2026-12-21)", () => {
  const form = () => read("frontend", "src", "features", "translators", "TranslatorFormModal.tsx");

  test("지급 기준은 새 칸이고, 지급 방법을 밀어내지 않았다", () => {
    /*
     * 지급 방법(어떻게 보내는가: 계좌이체·Paypal)과 지급 기준(언제 정산하는가: 2주(국내)·
     * 1달(해외거주))은 다른 질문이고, 한 칼럼에 둘 다 담을 수 없다. 그래서 db/005 가 칼럼을
     * 하나 더 만든다 — 레거시 `TRANTB_MAIN` 에는 이 값을 담는 칸이 없었다(2026-10-26 덤프 확인).
     */
    const src = form();
    expect(src).toContain("지급 기준");
    expect(src).toContain("domain={CODE_DOMAIN.GIVE}");
    /* 지급 방법은 그대로 — 자동 입력까지. 2026-12-17 의 결정을 되돌리지 않는다. */
    expect(src).toMatch(/const GIVE_CHOICES = \['계좌이체', 'Paypal'\]/);
    expect(src).toContain("BANK_TRANSFER_ICTAX");
    expect(src).toContain("PAYPAL_ICTAX");

    /*
     * db/005_translator_give_basis.sql 은 2026-12-29 스쿼시 때 001 로 접혔다. 칼럼은 이제
     * CREATE TABLE translator 안에 있다 — ALTER 가 아니라.
     */
    const schema = read("db", "001_schemas.sql");
    expect(schema).toMatch(
      /CREATE TABLE translator \([\s\S]*?tran_give_basis text REFERENCES sys_code \(code\) ON DELETE RESTRICT/,
    );
    /* 옮겨 올 값이 없다는 사실은 칼럼 설명에 남는다 — 비어 있는 것이 정상이고 빠뜨린 게 아니다. */
    expect(schema).toMatch(/Not legacy: TRANTB_MAIN has no such column/);
  });

  test("지급 기준은 비워 둘 수 있다 — 옮겨 온 번역가는 전부 비어 있으므로", () => {
    /*
     * `placeholder` 를 `null` 로 주면 `CodeSelect` 가 빈 값을 첫 코드로 채운다. 이 칸에서 그러면
     * 전화번호만 고치려고 연 창이 저장되는 순간 모든 번역가가 '2주(국내)' 가 된다.
     */
    const src = form();
    const block = /지급 기준[\s\S]{0,900}?<\/div>/.exec(src)?.[0] ?? "";
    expect(block).toBeTruthy();
    expect(block).toContain('placeholder="선택 없음"');
    expect(block).not.toContain("placeholder={null}");
  });

  test("원천징수는 라벨만 소득세율로 바뀌었다 — 저장되는 값도 자동 입력도 그대로", () => {
    /*
     * `sys_code` 에 같은 이름의 ICTAX 도메인이 있고 그 이름이 곧 세율이지만(ICTAX_000002 =
     * '3.3'), **이 칸은 그 코드를 저장하지 않는다**(팀장님 2026-12-21: 지금 로직을 그대로 둔다).
     * 라벨이 같다고 해서 같은 칸이 아니다 — `CodeSelect` 로 바꾸면 안 된다.
     */
    const src = form();
    expect(src).toContain("소득세율");
    expect(src).not.toMatch(/>\s*원천징수\s*</);
    /* 글자 입력 + 다섯 개 추천. 드롭다운이었다면 -10 과 옮겨 온 예외값이 지워진다. */
    expect(src).toMatch(/const ICTAX_RATES = \['0', '2.2', '3.3', '8.8', '10', '-10'\]/);
    expect(src).toContain('list="tran-ictax-rates"');
    expect(src).not.toContain("domain={CODE_DOMAIN.ICTAX}");
    /* ICTAX 코드는 은퇴시킬지 따로 정하기로 했다 — 아직 씨드에 남아 있어야 한다. */
    expect(read("db", "004_initial_seeding.sql")).toContain("('ICTAX_000002', '3.3'");
  });

  test("번역가 목록은 세 칸 모두 읽히는 글자로 보여 준다", () => {
    /*
     * 팀장님이 처음 짚은 자리다 — 사용 프로그램과 근무형태가 `UPRO_000003 · WORKC_000001` 로
     * 보이고 있었다. 통화(`KRW`)와 지급 방법('계좌이체')은 코드가 아니므로 그대로 둔다: 앞쪽은
     * `currency` 를 가리키고, 뒤쪽은 외래키 없는 자유 입력이다.
     */
    const view = stripped(frontend("features", "translators", "TranslatorsView.tsx"));
    expect(view).toContain("codeName.name(row.tranUpro)");
    expect(view).toContain("codeName.name(row.tranWorkCon)");
    expect(view).toContain("codeName.name(row.tranGiveBasis)");
    expect(view).not.toContain("[row.tranUpro, row.tranWorkCon]");
    /* 머리글도 — 칼럼은 근무형태이지 '작업 조건' 이 아니다(db/001 의 COMMENT). */
    expect(view).toContain("사용 프로그램 · 근무형태");
  });

  test("새 칸이 저장까지 이어져 있다 — 폼에만 있으면 고른 값이 사라진다", () => {
    const schemas = read("lambdas", "neotms", "nodejs", "neotms", "neotms.schemas.ts");
    const dbops = read("lambdas", "neotms", "nodejs", "neotms", "translators", "NeotmsTranslator.dbops.ts");
    /* 쓰기 검증은 `CodeSchema` — 외래키가 있는 칼럼이므로, 23503 보다 필드 이름이 낫다. */
    expect(schemas).toContain("tranGiveBasis: settable(CodeSchema)");
    expect(dbops).toContain('${q}.tran_give_basis AS tran_give_basis');
    expect(dbops).toContain('tranGiveBasis: readText(row, "tran_give_basis")');
    expect(dbops).toContain('{ column: "tran_give_basis", kind: "text", read: (i) => i.tranGiveBasis }');
  });
});


/* -------------------------------------------------------------------------- */
/* 유지보수 화면에서 숨기는 도메인                                                */
/* -------------------------------------------------------------------------- */
/*
 * COIN is on the maintenance screen but nothing on that screen can affect anything: the twelve
 * `*_coin` / `coin_code` columns are foreign keys onto `currency`, and the dropdowns read the
 * hardcoded `COIN_CODES` constant rather than the server. So the tab was a settings page that
 * showed values and then ignored every edit (팀장님 2026-12-23).
 */
describe("hidden code domains", () => {
  test("COIN is hidden", () => {
    expect(HIDDEN_CODE_DOMAINS).toContain("COIN");
    expect(isHiddenCodeDomain("COIN")).toBe(true);
  });

  /*
   * The children too. MaintenanceView builds its tabs from the rows whose parent is null and files
   * every code whose parent is not one of those under 분류 없음 - so hiding the domain row alone
   * would move COIN_000001..5 into that tab instead of removing them, which is worse than the tab.
   */
  test("the COIN_* children are hidden with it", () => {
    for (const child of ["COIN_000001", "COIN_000002", "COIN_000005"]) {
      // the child's own code is not hidden; it is hidden by its PARENT, which is how the view filters
      expect(isHiddenCodeDomain(child)).toBe(false);
      expect(isHiddenCodeDomain("COIN")).toBe(true);
    }
  });

  test("a domain that is actually read is not hidden", () => {
    for (const live of ["FIELD", "PRJCAT", "WORK", "UNIT", "LANG", "UPRO", "WORKC", "GIVE"]) {
      expect(isHiddenCodeDomain(live)).toBe(false);
    }
  });

  test("blank and null are not hidden domains", () => {
    // `codeParent` is null on every domain row; a true here would hide the entire screen
    expect(isHiddenCodeDomain(null)).toBe(false);
    expect(isHiddenCodeDomain(undefined)).toBe(false);
    expect(isHiddenCodeDomain("")).toBe(false);
    expect(isHiddenCodeDomain("   ")).toBe(false);
  });

  /*
   * The currency dropdowns must keep working after the tab is gone - they never read sys_code in
   * the first place, which is the entire reason the tab could go.
   */
  test("hiding the tab does not touch the currency list the dropdowns use", () => {
    expect(COIN_CODES.map((c) => c.value)).toEqual(["KRW", "USD", "EUR", "JPY", "CNH", "GBP", "HKD"]);
  });
});

/*
 * The maintenance screen filters BOTH the domain row and its children, which is the part that is
 * easy to get wrong. Reproduced here against the same shape the view works on, because the view
 * itself is a React component and this repo has no DOM test harness.
 */
describe("the maintenance filter", () => {
  type Row = { code: string; codeParent: string | null };
  const visible = (rows: readonly Row[]): Row[] =>
    rows.filter((row) => !isHiddenCodeDomain(row.code) && !isHiddenCodeDomain(row.codeParent));

  test("removes the COIN domain and its five codes, and nothing else", () => {
    const rows: Row[] = [
      { code: "COIN", codeParent: null },
      { code: "COIN_000001", codeParent: "COIN" },
      { code: "COIN_000005", codeParent: "COIN" },
      { code: "FIELD", codeParent: null },
      { code: "FIELD_000001", codeParent: "FIELD" },
      { code: "PRJCAT", codeParent: null },
      { code: "PRJCAT_000007", codeParent: "PRJCAT" },
    ];
    expect(visible(rows).map((r) => r.code)).toEqual([
      "FIELD",
      "FIELD_000001",
      "PRJCAT",
      "PRJCAT_000007",
    ]);
  });

  /*
   * A code genuinely misfiled under a parent that is not a domain still has to reach 분류 없음.
   * Over-filtering here would hide the one tab that exists to surface data problems.
   */
  test("leaves a genuinely orphaned code alone", () => {
    const rows: Row[] = [{ code: "SOMETHING_000001", codeParent: "SYCD_000001" }];
    expect(visible(rows)).toHaveLength(1);
  });
});
