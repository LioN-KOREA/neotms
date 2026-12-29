/**
 * 업무 시트 조건부 서식 기본값 (팀장님 2026-12-03): 팀장님 시트에 설정된 규칙(40개)을 그대로 옮겼다.
 * 자기 조건부 서식을 한 번도 저장하지 않은 시트(앞으로 새로 생길 시트 포함)는 이 규칙으로 보인다.
 * 조건부 서식 창에서 고쳐 저장하면 그 시트만의 규칙이 된다. 기본 제공 규칙(defaults)은 끈 상태.
 * 2026-12-16: 시간 열(T·E·D) 규칙은 진행 상태가 번역 완·감수 완·납품 대기 이상이면 끈다(팀장님).
 * 만든 도구: `_db_tools/make_cf_defaults.py` (DB 의 pm_sheet_pref kind='cf' 를 읽어 만든다).
 *
 * 이 파일은 화면을 가져오지 않는다 — 서버 테스트가 그대로 시험할 수 있다.
 */
import type { PmCondRule } from '../../apis/pmsheet.types'

export const DEFAULT_SHEET_CF: { rules: PmCondRule[]; defaults: boolean } = {
  defaults: false,
  rules: [
    {
      "id": "mx6wlgtva4s0",
      "join": "and",
      "name": "납품 대기·납기 지남",
      "style": {
        "bg": "#BACFA6"
      },
      "clauses": [
        {
          "op": "formula",
          "value": "=AND({N|pmState}=\"납품 대기\", {N|jobEday}<>\"\", TODAY()>{N|jobEday})",
          "column": null
        }
      ],
      "columns": [
        "jobEday"
      ],
      "enabled": true
    },
    {
      "id": "mx6wlgtvybvx",
      "join": "and",
      "name": "홀딩/캔슬",
      "style": {
        "bg": "#434343",
        "fg": "#999999"
      },
      "clauses": [
        {
          "op": "equals",
          "value": "홀딩/캔슬",
          "column": "pmState"
        }
      ],
      "columns": [
        "rowNo",
        "handoverAt",
        "cusCodeName",
        "cusMgrName",
        "prjMgrName",
        "lang",
        "task",
        "translator",
        "trVolume",
        "trPo",
        "trEday",
        "trTime",
        "reviewer",
        "rvVolume",
        "rvPo",
        "rvEday",
        "rvTime",
        "jobEday",
        "jobTime",
        "pmState",
        "remark",
        "backup",
        "prjCode",
        "path"
      ],
      "enabled": true
    },
    {
      "id": "mx6wlgtv8404",
      "join": "and",
      "name": "별도 관리 프로젝트(시작)",
      "style": {
        "bg": "#990000",
        "fg": "#EFEFEF",
        "bold": true
      },
      "clauses": [
        {
          "op": "equals",
          "value": "별도 관리 프로젝트(시작)",
          "column": "pmState"
        }
      ],
      "columns": [
        "rowNo",
        "handoverAt",
        "cusCodeName",
        "cusMgrName",
        "prjMgrName",
        "lang",
        "task",
        "translator",
        "trVolume",
        "trPo",
        "trEday",
        "trTime",
        "reviewer",
        "rvVolume",
        "rvPo",
        "rvEday",
        "rvTime",
        "jobEday",
        "jobTime",
        "pmState",
        "remark",
        "backup",
        "prjCode",
        "path"
      ],
      "enabled": true
    },
    {
      "id": "mx6wlgtv1oxz",
      "join": "and",
      "name": "E·PO 미발행",
      "style": {
        "bg": "#FF0000"
      },
      "clauses": [
        {
          "op": "formula",
          "value": "=AND({N|reviewer}<>\"\", {N|rvPo}<>\"발행\", {N|rvPo}<>\"-\")",
          "column": null
        }
      ],
      "columns": [
        "rvPo"
      ],
      "enabled": true
    },
    {
      "id": "mx6wlgtvf1tt",
      "join": "and",
      "name": "T·PO 미발행",
      "style": {
        "bg": "#FF0000"
      },
      "clauses": [
        {
          "op": "formula",
          "value": "=AND({N|translator}<>\"\", {N|trPo}<>\"발행\", {N|trPo}<>\"-\")",
          "column": null
        }
      ],
      "columns": [
        "trPo"
      ],
      "enabled": true
    },
    {
      "id": "mx6wlgtvz8sm",
      "join": "and",
      "name": "감수자 문의 중",
      "style": {
        "bg": "#FF0000"
      },
      "clauses": [
        {
          "op": "equals",
          "value": "문의 중",
          "column": null
        }
      ],
      "columns": [
        "reviewer"
      ],
      "enabled": true
    },
    {
      "id": "mx6wlgtvgxqs",
      "join": "and",
      "name": "완료",
      "style": {
        "bg": "#CCCCCC"
      },
      "clauses": [
        {
          "op": "contains",
          "value": "완료",
          "column": "pmState"
        }
      ],
      "columns": [
        "rowNo",
        "handoverAt",
        "cusCodeName",
        "cusMgrName",
        "prjMgrName",
        "lang",
        "task",
        "translator",
        "trVolume",
        "trPo",
        "trEday",
        "trTime",
        "reviewer",
        "rvVolume",
        "rvPo",
        "rvEday",
        "rvTime",
        "jobEday",
        "jobTime",
        "pmState",
        "remark",
        "backup",
        "prjCode",
        "path"
      ],
      "enabled": true
    },
    {
      "id": "mx6wlgtvij8y",
      "join": "and",
      "name": "번역본 도착 오늘",
      "style": {
        "bg": "#FF9900",
        "fg": "#FFFFFF",
        "bold": true
      },
      "clauses": [
        {
          "op": "formula",
          "value": "=AND({N|trEday}=TODAY(), OR({N|pmState}=\"번역 의뢰\", {N|pmState}=\"번역 중\", {N|pmState}=\"번역 완\"))",
          "column": null
        }
      ],
      "columns": [
        "trEday"
      ],
      "enabled": true
    },
    {
      "id": "mx6wlgtvw12g",
      "join": "and",
      "name": "번역본 도착 지남",
      "style": {
        "bg": "#FF0000",
        "fg": "#FFFFFF",
        "bold": true
      },
      "clauses": [
        {
          "op": "formula",
          "value": "=AND({N|trEday}<>\"\", TODAY()>{N|trEday}, OR({N|pmState}=\"번역 의뢰\", {N|pmState}=\"번역 중\"))",
          "column": null
        }
      ],
      "columns": [
        "trEday"
      ],
      "enabled": true
    },
    {
      "id": "mx6wlgtvujxt",
      "join": "and",
      "name": "T·시간 지금",
      "style": {
        "bg": "#FF9900",
        "fg": "#FFFFFF",
        "bold": true
      },
      "clauses": [
        {
          "op": "formula",
          "value": "=AND({N|trEday}=TODAY(), {N|trTime}<>\"\", HOUR({N|trTime})=HOUR(NOW()), NOT(OR({N|pmState}=\"번역 완\", {N|pmState}=\"감수 의뢰\", {N|pmState}=\"감수 중\", {N|pmState}=\"감수 완\", {N|pmState}=\"후편집 요청\", {N|pmState}=\"후편집 중\", {N|pmState}=\"후편집 완\", {N|pmState}=\"납품 대기\", {N|pmState}=\"납품 완료\", {N|pmState}=\"홀딩/캔슬\", {N|pmState}=\"별도 관리 프로젝트(시작)\", {N|pmState}=\"별도 관리 프로젝트(종료)\")))",
          "column": null
        }
      ],
      "columns": [
        "trTime"
      ],
      "enabled": true
    },
    {
      "id": "mx6wlgtvo437",
      "join": "and",
      "name": "T·시간 지남",
      "style": {
        "bg": "#FF0000",
        "fg": "#FFFFFF",
        "bold": true
      },
      "clauses": [
        {
          "op": "formula",
          "value": "=AND({N|trEday}=TODAY(), {N|trTime}<>\"\", HOUR({N|trTime})<HOUR(NOW()), NOT(OR({N|pmState}=\"번역 완\", {N|pmState}=\"감수 의뢰\", {N|pmState}=\"감수 중\", {N|pmState}=\"감수 완\", {N|pmState}=\"후편집 요청\", {N|pmState}=\"후편집 중\", {N|pmState}=\"후편집 완\", {N|pmState}=\"납품 대기\", {N|pmState}=\"납품 완료\", {N|pmState}=\"홀딩/캔슬\", {N|pmState}=\"별도 관리 프로젝트(시작)\", {N|pmState}=\"별도 관리 프로젝트(종료)\")))",
          "column": null
        }
      ],
      "columns": [
        "trTime"
      ],
      "enabled": true
    },
    {
      "id": "mx6wlgtvdlld",
      "join": "and",
      "name": "D·시간 지금",
      "style": {
        "bg": "#FF9900",
        "fg": "#FFFFFF",
        "bold": true
      },
      "clauses": [
        {
          "op": "formula",
          "value": "=AND({N|jobEday}=TODAY(), {N|jobTime}<>\"\", HOUR({N|jobTime})=HOUR(NOW()), NOT(OR({N|pmState}=\"납품 대기\", {N|pmState}=\"납품 완료\", {N|pmState}=\"홀딩/캔슬\", {N|pmState}=\"별도 관리 프로젝트(시작)\", {N|pmState}=\"별도 관리 프로젝트(종료)\")))",
          "column": null
        }
      ],
      "columns": [
        "jobTime"
      ],
      "enabled": true
    },
    {
      "id": "mx6wlgtv6e2m",
      "join": "and",
      "name": "납품 대기",
      "style": {
        "bg": "#38414F",
        "fg": "#D5D5D5"
      },
      "clauses": [
        {
          "op": "equals",
          "value": "납품 대기",
          "column": "pmState"
        }
      ],
      "columns": [
        "rowNo",
        "handoverAt",
        "cusCodeName",
        "cusMgrName",
        "prjMgrName",
        "lang",
        "task",
        "translator",
        "trVolume",
        "trPo",
        "trEday",
        "trTime",
        "reviewer",
        "rvVolume",
        "rvPo",
        "rvEday",
        "rvTime",
        "jobEday",
        "jobTime",
        "pmState"
      ],
      "enabled": true
    },
    {
      "id": "mx6wlgtvdijz",
      "join": "and",
      "name": "D·시간 지남",
      "style": {
        "bg": "#FF0000",
        "fg": "#FFFFFF",
        "bold": true
      },
      "clauses": [
        {
          "op": "formula",
          "value": "=AND(TODAY()={N|jobEday}, {N|jobTime}<>\"\", HOUR({N|jobTime})<HOUR(NOW()), NOT(OR({N|pmState}=\"납품 대기\", {N|pmState}=\"납품 완료\", {N|pmState}=\"홀딩/캔슬\", {N|pmState}=\"별도 관리 프로젝트(시작)\", {N|pmState}=\"별도 관리 프로젝트(종료)\")))",
          "column": null
        }
      ],
      "columns": [
        "jobTime"
      ],
      "enabled": true
    },
    {
      "id": "mx6wlgtv7c01",
      "join": "and",
      "name": "E·시간 지금",
      "style": {
        "bg": "#FF9900",
        "fg": "#FFFFFF",
        "bold": true
      },
      "clauses": [
        {
          "op": "formula",
          "value": "=AND({N|rvEday}=TODAY(), {N|rvTime}<>\"\", HOUR({N|rvTime})=HOUR(NOW()), NOT(OR({N|pmState}=\"감수 완\", {N|pmState}=\"후편집 요청\", {N|pmState}=\"후편집 중\", {N|pmState}=\"후편집 완\", {N|pmState}=\"납품 대기\", {N|pmState}=\"납품 완료\", {N|pmState}=\"홀딩/캔슬\", {N|pmState}=\"별도 관리 프로젝트(시작)\", {N|pmState}=\"별도 관리 프로젝트(종료)\")))",
          "column": null
        }
      ],
      "columns": [
        "rvTime"
      ],
      "enabled": true
    },
    {
      "id": "mx6wlgtvul5s",
      "join": "and",
      "name": "감수 완",
      "style": {
        "bg": "#B89A00"
      },
      "clauses": [
        {
          "op": "equals",
          "value": "감수 완",
          "column": "pmState"
        }
      ],
      "columns": [
        "rowNo",
        "handoverAt",
        "cusCodeName",
        "cusMgrName",
        "prjMgrName",
        "lang",
        "task",
        "translator",
        "trVolume",
        "trPo",
        "trEday",
        "trTime",
        "reviewer",
        "rvVolume",
        "rvPo",
        "rvEday",
        "rvTime"
      ],
      "enabled": true
    },
    {
      "id": "mx6wlgtva5z6",
      "join": "and",
      "name": "E·시간 지남",
      "style": {
        "bg": "#FF0000",
        "fg": "#FFFFFF",
        "bold": true
      },
      "clauses": [
        {
          "op": "formula",
          "value": "=AND(TODAY()={N|rvEday}, {N|rvTime}<>\"\", HOUR({N|rvTime})<HOUR(NOW()), NOT(OR({N|pmState}=\"감수 완\", {N|pmState}=\"후편집 요청\", {N|pmState}=\"후편집 중\", {N|pmState}=\"후편집 완\", {N|pmState}=\"납품 대기\", {N|pmState}=\"납품 완료\", {N|pmState}=\"홀딩/캔슬\", {N|pmState}=\"별도 관리 프로젝트(시작)\", {N|pmState}=\"별도 관리 프로젝트(종료)\")))",
          "column": null
        }
      ],
      "columns": [
        "rvTime"
      ],
      "enabled": true
    },
    {
      "id": "mx6wlgtvihhp",
      "join": "and",
      "name": "번역가 문의 중",
      "style": {
        "bg": "#FF0000"
      },
      "clauses": [
        {
          "op": "equals",
          "value": "문의 중",
          "column": null
        }
      ],
      "columns": [
        "translator"
      ],
      "enabled": true
    },
    {
      "id": "mx6wlgtv599w",
      "join": "and",
      "name": "번역 중",
      "style": {
        "bg": "#669DF0"
      },
      "clauses": [
        {
          "op": "equals",
          "value": "번역 중",
          "column": "pmState"
        }
      ],
      "columns": [
        "rowNo",
        "handoverAt",
        "cusCodeName",
        "cusMgrName",
        "prjMgrName",
        "lang",
        "task",
        "translator"
      ],
      "enabled": true
    },
    {
      "id": "mx6wlgtvf4bm",
      "join": "and",
      "name": "번역 의뢰",
      "style": {
        "bg": "#BFE1F6"
      },
      "clauses": [
        {
          "op": "equals",
          "value": "번역 의뢰",
          "column": "pmState"
        }
      ],
      "columns": [
        "rowNo",
        "handoverAt",
        "cusCodeName",
        "cusMgrName",
        "prjMgrName",
        "lang",
        "task"
      ],
      "enabled": true
    },
    {
      "id": "mx6wlgtv2uqp",
      "join": "and",
      "name": "번역 완",
      "style": {
        "bg": "#0049B6",
        "fg": "#FFFFFF"
      },
      "clauses": [
        {
          "op": "equals",
          "value": "번역 완",
          "column": "pmState"
        }
      ],
      "columns": [
        "rowNo",
        "handoverAt",
        "cusCodeName",
        "cusMgrName",
        "prjMgrName",
        "lang",
        "task",
        "translator",
        "trVolume",
        "trPo"
      ],
      "enabled": true
    },
    {
      "id": "mx6wlgtvmqdp",
      "join": "and",
      "name": "감수 의뢰",
      "style": {
        "bg": "#FFE5A0"
      },
      "clauses": [
        {
          "op": "equals",
          "value": "감수 의뢰",
          "column": "pmState"
        }
      ],
      "columns": [
        "rowNo",
        "handoverAt",
        "cusCodeName",
        "cusMgrName",
        "prjMgrName",
        "lang",
        "task",
        "translator",
        "trVolume",
        "trPo",
        "trEday",
        "trTime",
        "reviewer"
      ],
      "enabled": true
    },
    {
      "id": "mx6wlgtv1r46",
      "join": "and",
      "name": "감수 중",
      "style": {
        "bg": "#F3CA62"
      },
      "clauses": [
        {
          "op": "equals",
          "value": "감수 중",
          "column": "pmState"
        }
      ],
      "columns": [
        "rowNo",
        "handoverAt",
        "cusCodeName",
        "cusMgrName",
        "prjMgrName",
        "lang",
        "task",
        "translator",
        "trVolume",
        "trPo",
        "trEday",
        "trTime",
        "reviewer",
        "rvVolume",
        "rvPo"
      ],
      "enabled": true
    },
    {
      "id": "mx6wlgtv4p02",
      "join": "and",
      "name": "납품일 오늘",
      "style": {
        "bg": "#FF9900",
        "fg": "#FFFFFF",
        "bold": true
      },
      "clauses": [
        {
          "op": "dateOn",
          "value": "today",
          "column": null
        }
      ],
      "columns": [
        "jobEday"
      ],
      "enabled": true
    },
    {
      "id": "mx6wlgtvj7mt",
      "join": "and",
      "name": "납품일 지남",
      "style": {
        "bg": "#FF0000",
        "fg": "#FFFFFF",
        "bold": true
      },
      "clauses": [
        {
          "op": "formula",
          "value": "=AND({N|jobEday}<>\"\", TODAY()>{N|jobEday}, {N|pmState}<>\"납품 완료\", {N|pmState}<>\"홀딩/캔슬\")",
          "column": null
        }
      ],
      "columns": [
        "jobEday"
      ],
      "enabled": true
    },
    {
      "id": "mx6wlgtv00tj",
      "join": "and",
      "name": "후편집 요청",
      "style": {
        "bg": "#D4EDBC"
      },
      "clauses": [
        {
          "op": "equals",
          "value": "후편집 요청",
          "column": "pmState"
        }
      ],
      "columns": [
        "rowNo",
        "handoverAt",
        "cusCodeName",
        "cusMgrName",
        "prjMgrName",
        "lang",
        "task",
        "translator",
        "trVolume",
        "trPo",
        "trEday",
        "trTime",
        "reviewer",
        "rvVolume",
        "rvPo",
        "rvEday",
        "rvTime",
        "jobEday"
      ],
      "enabled": true
    },
    {
      "id": "mx6wlgtv74kq",
      "join": "and",
      "name": "후편집 중",
      "style": {
        "bg": "#57C084"
      },
      "clauses": [
        {
          "op": "equals",
          "value": "후편집 중",
          "column": "pmState"
        }
      ],
      "columns": [
        "rowNo",
        "handoverAt",
        "cusCodeName",
        "cusMgrName",
        "prjMgrName",
        "lang",
        "task",
        "translator",
        "trVolume",
        "trPo",
        "trEday",
        "trTime",
        "reviewer",
        "rvVolume",
        "rvPo",
        "rvEday",
        "rvTime",
        "jobEday",
        "jobTime"
      ],
      "enabled": true
    },
    {
      "id": "mx6wlgtvqji7",
      "join": "and",
      "name": "후편집 완",
      "style": {
        "bg": "#11734B",
        "fg": "#C2E2AE"
      },
      "clauses": [
        {
          "op": "equals",
          "value": "후편집 완",
          "column": "pmState"
        }
      ],
      "columns": [
        "rowNo",
        "handoverAt",
        "cusCodeName",
        "cusMgrName",
        "prjMgrName",
        "lang",
        "task",
        "translator",
        "trVolume",
        "trPo",
        "trEday",
        "trTime",
        "reviewer",
        "rvVolume",
        "rvPo",
        "rvEday",
        "rvTime",
        "jobEday",
        "jobTime"
      ],
      "enabled": true
    },
    {
      "id": "mx6wlgtvstbu",
      "join": "and",
      "name": "감수본 도착 오늘",
      "style": {
        "bg": "#FF9900",
        "fg": "#FFFFFF",
        "bold": true
      },
      "clauses": [
        {
          "op": "dateOn",
          "value": "today",
          "column": null
        }
      ],
      "columns": [
        "rvEday"
      ],
      "enabled": true
    },
    {
      "id": "mx6wlgtv218n",
      "join": "and",
      "name": "감수본 도착 지남",
      "style": {
        "bg": "#FF0000",
        "fg": "#FFFFFF",
        "bold": true
      },
      "clauses": [
        {
          "op": "dateBefore",
          "value": "today",
          "column": null
        }
      ],
      "columns": [
        "rvEday"
      ],
      "enabled": true
    },
    {
      "id": "mx6wlgtvg4vl",
      "join": "and",
      "name": "대기 중",
      "style": {
        "bg": "#E6C4CD"
      },
      "clauses": [
        {
          "op": "formula",
          "value": "=OR({N|pmState}=\"인계 수령\", {N|pmState}=\"배포 대기\")",
          "column": null
        }
      ],
      "columns": [
        "rowNo",
        "handoverAt",
        "cusCodeName",
        "cusMgrName",
        "prjMgrName",
        "lang",
        "task",
        "translator",
        "trVolume",
        "trPo",
        "trEday",
        "trTime",
        "reviewer",
        "rvVolume",
        "rvPo",
        "rvEday",
        "rvTime",
        "jobEday",
        "jobTime",
        "pmState"
      ],
      "enabled": true
    },
    {
      "id": "mx6wlgtv6avi",
      "join": "and",
      "name": "선편집 요청",
      "style": {
        "bg": "#E6CFF2"
      },
      "clauses": [
        {
          "op": "equals",
          "value": "선편집 요청",
          "column": "pmState"
        }
      ],
      "columns": [
        "rowNo",
        "handoverAt"
      ],
      "enabled": true
    },
    {
      "id": "mx6wlgtvqqzp",
      "join": "and",
      "name": "선편집 중",
      "style": {
        "bg": "#D089F5"
      },
      "clauses": [
        {
          "op": "equals",
          "value": "선편집 중",
          "column": "pmState"
        }
      ],
      "columns": [
        "rowNo",
        "handoverAt",
        "cusCodeName"
      ],
      "enabled": true
    },
    {
      "id": "mx6wlgtvs2v1",
      "join": "and",
      "name": "선편집 완",
      "style": {
        "bg": "#A51BEC",
        "fg": "#FFFFFF"
      },
      "clauses": [
        {
          "op": "equals",
          "value": "선편집 완",
          "column": "pmState"
        }
      ],
      "columns": [
        "rowNo",
        "handoverAt",
        "cusCodeName",
        "cusMgrName",
        "prjMgrName",
        "lang"
      ],
      "enabled": true
    },
    {
      "id": "mx6wlgtvt4kh",
      "join": "and",
      "name": "비고 협업",
      "style": {
        "bg": "#46BDC6"
      },
      "clauses": [
        {
          "op": "contains",
          "value": "협업",
          "column": null
        }
      ],
      "columns": [
        "remark"
      ],
      "enabled": true
    },
    {
      "id": "mx6wlgtvesjw",
      "join": "and",
      "name": "비고 백업",
      "style": {
        "bg": "#FF9900"
      },
      "clauses": [
        {
          "op": "contains",
          "value": "백업",
          "column": null
        }
      ],
      "columns": [
        "remark"
      ],
      "enabled": true
    },
    {
      "id": "mx6wlgtvqkqw",
      "join": "and",
      "name": "비고 상동",
      "style": {
        "bg": "#D9D9D9"
      },
      "clauses": [
        {
          "op": "equals",
          "value": "상동",
          "column": null
        }
      ],
      "columns": [
        "remark"
      ],
      "enabled": true
    },
    {
      "id": "mx6wlgtvu5z5",
      "join": "and",
      "name": "비고 -",
      "style": {
        "bg": "#D9D9D9"
      },
      "clauses": [
        {
          "op": "equals",
          "value": "-",
          "column": null
        }
      ],
      "columns": [
        "remark"
      ],
      "enabled": true
    },
    {
      "id": "mx6wlgtvlk7u",
      "join": "and",
      "name": "별도 관리 프로젝트(종료)",
      "style": {
        "bg": "#8A0A18",
        "fg": "#EFEFEF"
      },
      "clauses": [
        {
          "op": "equals",
          "value": "별도 관리 프로젝트(종료)",
          "column": "pmState"
        }
      ],
      "columns": [
        "rowNo",
        "handoverAt",
        "cusCodeName",
        "cusMgrName",
        "prjMgrName",
        "lang",
        "task",
        "translator",
        "trVolume",
        "trPo",
        "trEday",
        "trTime",
        "reviewer",
        "rvVolume",
        "rvPo",
        "rvEday",
        "rvTime",
        "jobEday",
        "jobTime",
        "pmState",
        "remark",
        "backup",
        "prjCode",
        "path"
      ],
      "enabled": true
    },
    {
      "id": "mx6wlgtvt187",
      "join": "and",
      "name": "D·시간 11시",
      "style": {
        "bg": "#FFFFFF",
        "fg": "#FF0000",
        "bold": true
      },
      "clauses": [
        {
          "op": "equals",
          "value": "11",
          "column": null
        }
      ],
      "columns": [
        "jobTime"
      ],
      "enabled": true
    }
  ],
}
