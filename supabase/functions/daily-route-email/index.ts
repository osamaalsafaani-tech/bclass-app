// Supabase Edge Function: Automated 6:00 PM Daily Route Report (Sat–Thu, Excludes Friday)
// Table format with explicit Visit Status column (حالة الزيارة: ✅ تمت الزيارة / ❌ لم تُنفذ)

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const EMAIL_WEBHOOK_URL = Deno.env.get("EMAIL_WEBHOOK_URL") || "https://script.google.com/macros/s/AKfycbx4C6oyaVQZ8wCtgXrpZtHDoV8Y47sHs0A3HathpZY8ZwCoNtOabS1W7y-eWcK8JSLUnQ/exec";
const BREVO_API_KEY = Deno.env.get("BREVO_API_KEY") || "";
const SENDER_EMAIL = Deno.env.get("SENDER_EMAIL") || "";
const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY") || "";
const FROM_EMAIL = Deno.env.get("FROM_EMAIL") || "Bclass Reports <onboarding@resend.dev>";
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
const SUPABASE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Content-Type": "application/json",
};

function getRiyadhDateInfo() {
  const now = new Date();
  const riyadh = new Date(now.getTime() + 3 * 60 * 60 * 1000);
  return { dayOfWeek: riyadh.getUTCDay(), isoDate: riyadh.toISOString().slice(0, 10) };
}

function fmtTime(iso?: string | null) {
  if (!iso) return "—";
  const d = new Date(new Date(iso).getTime() + 3 * 60 * 60 * 1000);
  return d.toISOString().slice(11, 16);
}

async function sendEmail(to: string, subject: string, html: string, companyName = "Bclass") {
  if (!to) return { ok: false, error: "Missing recipient" };

  // Priority 1: Free Google Apps Script Gmail Sender (100% Free, sends to ANY email!)
  if (EMAIL_WEBHOOK_URL) {
    const res = await fetch(EMAIL_WEBHOOK_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ to, subject, html, senderName: `${companyName} Reports` }),
    });
    const txt = await res.text();
    let parsed: any = {};
    try { parsed = JSON.parse(txt); } catch {}
    return { ok: res.ok && parsed.ok !== false, provider: "google-script", status: res.status, detail: txt.slice(0, 200) };
  }

  // Priority 2: Brevo
  if (BREVO_API_KEY) {
    const senderEmail = SENDER_EMAIL || to;
    const res = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: {
        "api-key": BREVO_API_KEY,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        sender: { name: `${companyName} Reports`, email: senderEmail },
        to: [{ email: to }],
        subject,
        htmlContent: html,
      }),
    });
    const txt = await res.text();
    return { ok: res.ok, provider: "brevo", status: res.status, detail: txt };
  }

  // Fallback: Resend
  if (!RESEND_API_KEY) return { ok: false, error: "BREVO_API_KEY missing" };
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${RESEND_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ from: FROM_EMAIL, to: [to], subject, html }),
  });
  const txt = await res.text();
  return { ok: res.ok, provider: "resend", status: res.status, detail: txt };
}

function buildDetailTable(rowsHtml: string, includeRepCol: boolean) {
  return `
    <table style="width:100%;border-collapse:collapse;text-align:right;font-size:13px;margin-top:10px;">
      <thead>
        <tr style="background:#f1f5f9;color:#0f172a;">
          <th style="padding:9px;border:1px solid #cbd5e1;">#</th>
          ${includeRepCol ? '<th style="padding:9px;border:1px solid #cbd5e1;">المندوب</th>' : ""}
          <th style="padding:9px;border:1px solid #cbd5e1;">رقم العميل</th>
          <th style="padding:9px;border:1px solid #cbd5e1;">اسم العميل</th>
          <th style="padding:9px;border:1px solid #cbd5e1;">وقت الوصول</th>
          <th style="padding:9px;border:1px solid #cbd5e1;">المدة</th>
          <th style="padding:9px;border:1px solid #cbd5e1;">حالة الزيارة</th>
        </tr>
      </thead>
      <tbody>${rowsHtml || '<tr><td colspan="7" style="padding:14px;text-align:center;color:#64748b;">لا توجد زيارات مجدولة اليوم</td></tr>'}</tbody>
    </table>`;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS_HEADERS });

  const { dayOfWeek, isoDate } = getRiyadhDateInfo();
  const body = await req.json().catch(() => ({}));
  const targetDate = body.date || isoDate;

  // Skip Friday automatically unless manually forced
  if (dayOfWeek === 5 && !body.force) {
    return new Response(JSON.stringify({ skipped: true, reason: "Friday off" }), { headers: CORS_HEADERS });
  }

  const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);

  const [{ data: branding }, { data: allUsers }, { data: schedule }, { data: customers }, { data: visits }] =
    await Promise.all([
      supabase.from("app_branding").select("*").eq("id", "default").single(),
      supabase.from("users").select("*").eq("is_active", true),
      supabase.from("route_schedule").select("*").eq("visit_date", targetDate),
      supabase.from("customers").select("*"),
      supabase.from("visits").select("*").eq("visit_date", targetDate),
    ]);

  const reps = (allUsers || []).filter((u: any) => u.role === "rep");
  const supervisors = (allUsers || []).filter((u: any) => u.role === "supervisor");
  const custMap = new Map((customers || []).map((c: any) => [String(c.customer_code), c]));
  const companyName = branding?.company_name || "Bclass";
  const masterEmail = body.supervisorEmail || branding?.supervisor_email || "";
  const errors: any[] = [];

  let allDetailRows = "";
  let allSummaryRows = "";
  const detailRowsBySup: Record<string, string> = {};
  const summaryRowsBySup: Record<string, string> = {};
  let globalIdx = 1;
  let sentCount = 0;

  for (const rep of reps) {
    const repSched = (schedule || []).filter((s: any) => String(s.rep_code) === String(rep.rep_code));
    const repVisits = (visits || []).filter((v: any) => String(v.rep_code) === String(rep.rep_code));
    const visitByCust = new Map(repVisits.map((v: any) => [String(v.customer_code), v]));

    // Combine scheduled customers + any extra visits done today
    const seenCust = new Set<string>();
    const combined: any[] = [];
    repSched.forEach((s: any) => {
      const code = String(s.customer_code);
      seenCust.add(code);
      const c = custMap.get(code);
      combined.push({ code, name: c?.name_ar || code, isExtra: false });
    });
    repVisits.forEach((v: any) => {
      const code = String(v.customer_code);
      if (!seenCust.has(code)) {
        seenCust.add(code);
        combined.push({ code, name: v.customer_name || code, isExtra: true });
      }
    });

    let doneCnt = 0;
    let missedCnt = 0;
    let repTableRows = "";

    combined.forEach((item, idx) => {
      const v = visitByCust.get(item.code);
      const isDone = Boolean(v);
      if (isDone) doneCnt++;
      else missedCnt++;

      const statusBadge = isDone
        ? `<span style="background:#dcfce7;color:#15803d;padding:3px 10px;border-radius:999px;font-weight:bold;">✅ تمت الزيارة${item.isExtra ? " (إضافية)" : ""}</span>`
        : `<span style="background:#fee2e2;color:#b91c1c;padding:3px 10px;border-radius:999px;font-weight:bold;">❌ لم تُنفذ</span>`;

      const rowBg = isDone ? "#ffffff" : "#fff5f5";
      const arrivalStr = isDone ? fmtTime(v.arrival_time) : "—";
      const durStr = isDone ? `${v.duration_minutes || 1} د` : "—";

      repTableRows += `
        <tr style="background:${rowBg};">
          <td style="padding:8px;border:1px solid #e2e8f0;">${idx + 1}</td>
          <td style="padding:8px;border:1px solid #e2e8f0;font-family:monospace;">${item.code}</td>
          <td style="padding:8px;border:1px solid #e2e8f0;"><strong>${item.name}</strong></td>
          <td style="padding:8px;border:1px solid #e2e8f0;">${arrivalStr}</td>
          <td style="padding:8px;border:1px solid #e2e8f0;">${durStr}</td>
          <td style="padding:8px;border:1px solid #e2e8f0;">${statusBadge}</td>
        </tr>`;

      const supRow = `
        <tr style="background:${rowBg};">
          <td style="padding:8px;border:1px solid #e2e8f0;">${globalIdx++}</td>
          <td style="padding:8px;border:1px solid #e2e8f0;">${rep.full_name} (${rep.rep_code})</td>
          <td style="padding:8px;border:1px solid #e2e8f0;font-family:monospace;">${item.code}</td>
          <td style="padding:8px;border:1px solid #e2e8f0;"><strong>${item.name}</strong></td>
          <td style="padding:8px;border:1px solid #e2e8f0;">${arrivalStr}</td>
          <td style="padding:8px;border:1px solid #e2e8f0;">${durStr}</td>
          <td style="padding:8px;border:1px solid #e2e8f0;">${statusBadge}</td>
        </tr>`;
      allDetailRows += supRow;
      const supKey = String(rep.supervisor_username || "").toLowerCase();
      if (supKey) detailRowsBySup[supKey] = (detailRowsBySup[supKey] || "") + supRow;
    });

    const total = combined.length;
    const pct = total > 0 ? Math.round((doneCnt / total) * 100) : 0;
    const sumRow = `
      <tr>
        <td style="padding:8px;border:1px solid #e2e8f0;">${rep.rep_code}</td>
        <td style="padding:8px;border:1px solid #e2e8f0;"><strong>${rep.full_name}</strong></td>
        <td style="padding:8px;border:1px solid #e2e8f0;">${total}</td>
        <td style="padding:8px;border:1px solid #e2e8f0;color:#15803d;"><strong>${doneCnt}</strong></td>
        <td style="padding:8px;border:1px solid #e2e8f0;color:#b91c1c;"><strong>${missedCnt}</strong></td>
        <td style="padding:8px;border:1px solid #e2e8f0;"><strong>${pct}%</strong></td>
      </tr>`;
    allSummaryRows += sumRow;
    const supKey = String(rep.supervisor_username || "").toLowerCase();
    if (supKey) summaryRowsBySup[supKey] = (summaryRowsBySup[supKey] || "") + sumRow;

    // 1) Email individual Rep
    const repTo = rep.email || rep.username;
    if (repTo && repTo.includes("@")) {
      const repHtml = `
        <div dir="rtl" style="font-family:Tahoma,Arial,sans-serif;max-width:740px;margin:auto;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
          <div style="background:#1c3178;color:#fff;padding:16px 20px;">
            <h2 style="margin:0;">${companyName} — تقرير زياراتك اليوم (${targetDate})</h2>
            <p style="margin:4px 0 0;opacity:0.9;">المندوب: ${rep.full_name} (${rep.rep_code}) • الإنجاز: ${pct}% (${doneCnt} ناجحة / ${missedCnt} لم تُنفذ)</p>
          </div>
          <div style="padding:18px;">
            ${buildDetailTable(repTableRows, false)}
            <p style="text-align:center;color:#94a3b8;font-size:11px;margin-top:20px;">By Osama Al-Safaani</p>
          </div>
        </div>`;
      const r = await sendEmail(repTo, `تقرير زياراتك اليوم (${targetDate}) — ${companyName}`, repHtml);
      if (r.ok) sentCount++; else errors.push({ to: repTo, ...r });
    }
  }

  function buildSummaryTable(rows: string) {
    return `
      <table style="width:100%;border-collapse:collapse;text-align:right;font-size:13px;margin-bottom:18px;">
        <thead>
          <tr style="background:#1c3178;color:#fff;">
            <th style="padding:8px;border:1px solid #1c3178;">الرقم</th>
            <th style="padding:8px;border:1px solid #1c3178;">المندوب</th>
            <th style="padding:8px;border:1px solid #1c3178;">الإجمالي</th>
            <th style="padding:8px;border:1px solid #1c3178;">تمت ✅</th>
            <th style="padding:8px;border:1px solid #1c3178;">لم تُنفذ ❌</th>
            <th style="padding:8px;border:1px solid #1c3178;">نسبة الإنجاز</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>`;
  }

  // 2) Email each Supervisor (their team only)
  for (const sup of supervisors) {
    const k = String(sup.username || "").toLowerCase();
    const to = sup.email || sup.username;
    if (to && to.includes("@") && detailRowsBySup[k]) {
      const html = `
        <div dir="rtl" style="font-family:Tahoma,Arial,sans-serif;max-width:900px;margin:auto;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
          <div style="background:#1c3178;color:#fff;padding:18px 22px;">
            <h2 style="margin:0;">${companyName} — تقرير فريقك لنهاية الدوام (${targetDate})</h2>
            <p style="margin:4px 0 0;opacity:0.9;">المشرف: ${sup.full_name}</p>
          </div>
          <div style="padding:18px;">
            ${buildSummaryTable(summaryRowsBySup[k] || "")}
            <h3 style="margin:0 0 6px;color:#0f172a;">جدول تفاصيل وحالة الزيارات:</h3>
            ${buildDetailTable(detailRowsBySup[k], true)}
            <p style="text-align:center;color:#94a3b8;font-size:11px;margin-top:20px;">By Osama Al-Safaani</p>
          </div>
        </div>`;
      const r = await sendEmail(to, `تقرير فريقك اليومي (${targetDate}) — ${companyName}`, html);
      if (r.ok) sentCount++; else errors.push({ to, ...r });
    }
  }

  // 3) Email Super Admin / Multiple Management Emails (supports , / ; separators)
  const masterList = String(masterEmail || "")
    .split(/[,/;]+/)
    .map((e) => e.trim())
    .filter((e) => e.includes("@"));

  if (masterList.length > 0) {
    const html = `
      <div dir="rtl" style="font-family:Tahoma,Arial,sans-serif;max-width:920px;margin:auto;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
        <div style="background:#1c3178;color:#fff;padding:18px 22px;">
          <h2 style="margin:0;">${companyName} — التقرير الشامل لنهاية الدوام (${targetDate})</h2>
          <p style="margin:4px 0 0;opacity:0.9;">ملخص وجدول حالة الزيارات لجميع المناديب</p>
        </div>
        <div style="padding:18px;">
          ${buildSummaryTable(allSummaryRows)}
          <h3 style="margin:0 0 6px;color:#0f172a;">جدول تفاصيل وحالة الزيارات:</h3>
          ${buildDetailTable(allDetailRows, true)}
          <p style="text-align:center;color:#94a3b8;font-size:11px;margin-top:20px;">By Osama Al-Safaani</p>
        </div>
      </div>`;
    for (const mEmail of masterList) {
      const r = await sendEmail(mEmail, `تقرير نهاية الدوام الشامل (${targetDate}) — ${companyName}`, html);
      if (r.ok) sentCount++; else errors.push({ to: mEmail, ...r });
    }
  }

  return new Response(JSON.stringify({ ok: true, date: targetDate, masterEmail, emailsSent: sentCount, errors }), { headers: CORS_HEADERS });
});
