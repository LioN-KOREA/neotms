-- 034: IMC 업무 워크시트 서식 (팀장님 2026-12-08)
--
-- IMC 시트를 PM 시트처럼 엑셀 모양으로 다시 짜면서, 칸 꾸밈(굵게·색·테두리·정렬·줄바꿈·글자 크기)·칸 메모·열 폭을
-- 프로젝트(시트 한 장)마다 저장한다. 시트는 그 프로젝트를 보는 IMC 직원이 함께 보므로 서식도 함께 쓴다
-- (배율·틀 고정 같은 보기 설정은 저장하지 않는다 — 각자 브라우저).
--
--   data = { "cells": { "<칸 열쇠>": { "s": { …PmStyle… }, "n": "메모" } }, "cols": { "<열>": 폭(px) } }
--   칸 열쇠는 '<행 열쇠>:<열>' — 행 열쇠는 내용에 묶인다(세부작업 줄 = 작업·순서, 사용내역 줄 = 줄 id / PO id).
--
-- 다시 실행해도 안전하다.

CREATE TABLE IF NOT EXISTS imc_sheet_format (
  project_id bigint PRIMARY KEY REFERENCES project(id) ON DELETE CASCADE,
  data       jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text,
  CHECK (pg_column_size(data) <= 262144)
);

COMMENT ON TABLE imc_sheet_format IS
  'IMC work-sheet formatting, one document per IMC project (팀장님 2026-12-08): data.cells = { "<rowKey>:<col>": { s: cell style (same shape as pm_sheet_cell.style), n: note } }, data.cols = { "<col>": width px }. Shared by everyone who sees the sheet. Written by PATCH /api/v0/imc-sheet/projects/:id/format, which merges keys (null removes).';
