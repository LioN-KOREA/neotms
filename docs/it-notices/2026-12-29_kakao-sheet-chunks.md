# Kakao sheet: cells split into 200-row documents (backend change, no schema change)

- Why: `imc_dash_sheet.data` is capped at 512KB and about 2,800 rows of Kakao history are being loaded.
- Storage: row cells now live in `team = '@KAKAO#<block>'` (200 rows each); header, extra rows, widths and rules stay in `'@KAKAO'`.
- `GET /api/v0/pm-kakao?have=<json>` returns only the documents that changed (6 per response); without `have` it returns everything as before.
- `PATCH /api/v0/pm-kakao/format` saves only the touched documents, in one transaction.
- No DDL, no CDK change.
