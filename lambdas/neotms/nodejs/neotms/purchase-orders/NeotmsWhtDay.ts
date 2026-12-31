// SPDX-License-Identifier: MIT
/** 오늘(한국 날짜) `YYYY-MM-DD`. */
export const todayKst = (now: Date = new Date()): string => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" }).format(now);
