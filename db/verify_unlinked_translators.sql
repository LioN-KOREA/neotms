-- Purchase orders that show a translator's NAME but are not linked to a translator record.
--
-- READ-ONLY. Nothing here changes data; the repair is at the bottom, commented out, and wants a
-- decision per row before it is run.
--
-- WHY THESE EXIST
--
-- `purchase_order.po_tran_name` is derived on every write by the application:
--
--     (SELECT t.tran_name FROM translator t WHERE t.id = :translator_id AND t.deleted = false)
--
-- so a PO this application wrote cannot have a name without an id -- the name comes FROM the id.
-- A row with a name and no id therefore came in with the LKTMS load and was never reconciled,
-- which is what `001_schemas.sql` warns about: "ETL NOTE: references to deleted translators must
-- be reconciled before translator_id will validate."
--
-- WHY IT MATTERS
--
-- Every invoice attaches its POs with `AND po.translator_id = :translator_id`
-- (`PoInvoiceAssignOps`). A PO with no `translator_id` can never be billed, from any screen, to
-- anybody -- while the list shows a translator's name as if all were well.

-- 1. How many, and whose name is on them.
SELECT po.po_tran_name                                        AS "표에 보이는 이름",
       count(*)                                               AS "PO 건수",
       count(*) FILTER (WHERE po.po_approved)                 AS "청구 가능(승인됨)",
       min(po.po_eday)                                        AS "가장 이른 마감",
       max(po.po_eday)                                        AS "가장 늦은 마감",
       -- Does a translator of that exact name exist, and is there exactly one?
       (SELECT count(*) FROM translator t
         WHERE t.deleted = false AND btrim(t.tran_name) = btrim(po.po_tran_name)) AS "이름이 같은 번역가 수"
  FROM purchase_order po
 WHERE po.deleted = false
   AND po.translator_id IS NULL
   AND btrim(coalesce(po.po_tran_name, '')) <> ''
 GROUP BY po.po_tran_name
 ORDER BY count(*) DESC;

-- 2. The individual POs, for the four you just tried.
SELECT po.po_code, po.po_tran_name, po.po_approved, po.po_price_sum, po.po_coin_code, po.po_eday
  FROM purchase_order po
 WHERE po.deleted = false
   AND po.translator_id IS NULL
   AND btrim(coalesce(po.po_tran_name, '')) <> ''
 ORDER BY po.po_eday DESC NULLS LAST
 LIMIT 100;

-- 3. THE REPAIR -- read before running.
--
-- Matching on a name is a guess, and this one is about who gets paid. It is restricted to names
-- that resolve to EXACTLY ONE living translator, so two people sharing a name are left alone
-- rather than merged onto whichever row sorted first. Run query 1 first: any name whose
-- "이름이 같은 번역가 수" is 0 or more than 1 is NOT touched here and needs a person to decide.
--
-- Re-linking in the console instead: open the PO and use '번역가 교체' to pick the translator.
-- That sets `translator_id` and re-derives the name through the application's own path, which is
-- the safer route for a handful of POs. This statement is for a backlog too large to click
-- through.
--
-- UPDATE purchase_order po
--    SET translator_id = t.id,
--        po_tran_name  = t.tran_name,   -- re-derived, so the copy and the link agree
--        updated_at    = now()
--   FROM translator t
--  WHERE po.deleted = false
--    AND po.translator_id IS NULL
--    AND t.deleted = false
--    AND btrim(t.tran_name) = btrim(po.po_tran_name)
--    AND (SELECT count(*) FROM translator t2
--          WHERE t2.deleted = false AND btrim(t2.tran_name) = btrim(po.po_tran_name)) = 1;
