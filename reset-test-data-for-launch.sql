-- ==========================================================
-- تصفير بيانات التجارب فقط قبل الانطلاق اللايف (Bclass Go-Live Reset)
-- آمن 100%: لا يمسح الحسابات ولا الأصناف ولا العملاء ولا خط السير ولا الشعار!
-- ==========================================================

delete from public.visits;
delete from public.shelf_checks;
delete from public.field_photos;
delete from public.extra_visit_requests;

-- تصفير عداد الفتح من المتصفح لجميع المناديب ليبدؤوا من 0/2
update public.users set browser_opens = 0;
