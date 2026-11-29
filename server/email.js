// Email — Resend (free tier: 3,000 emails/month, 100/day).
// Verification codes are ONLY ever sent by email. They are never returned
// in an API response in production.
// Resend's free test sender (onboarding@resend.dev) is for testing only:
// to deliver codes to every new user, verify your own domain in Resend
// and set EMAIL_FROM to an address on that domain (free).

import { Resend } from "resend";

let resend = null;

export function emailConfigured() {
  return Boolean(process.env.RESEND_API_KEY);
}

export async function sendVerificationEmail(to, code) {
  if (!process.env.RESEND_API_KEY) {
    const err = new Error(
      "خدمة البريد غير مضبوطة — أضف RESEND_API_KEY في متغيرات بيئة الخادم ليصل رمز التفعيل بالإيميل",
    );
    err.code = "EMAIL_NOT_CONFIGURED";
    throw err;
  }
  resend ??= new Resend(process.env.RESEND_API_KEY);
  const from =
    process.env.EMAIL_FROM || "عالم الرقمية <onboarding@resend.dev>";
  const { error } = await resend.emails.send({
    from,
    to,
    subject: "رمز تفعيل حسابك في عالم الرقمية",
    html: `<div dir="rtl" style="font-family:sans-serif;line-height:1.8">
      <h2>أهلاً بك في عالم الرقمية 🌐</h2>
      <p>رمز تفعيل حسابك هو:</p>
      <p style="font-size:32px;font-weight:700;letter-spacing:8px" dir="ltr">${code}</p>
      <p>الرمز صالح 10 دقائق فقط. إذا لم تطلب إنشاء هذا الحساب فتجاهل هذه الرسالة.</p>
    </div>`,
    text: `رمز تفعيل حسابك في عالم الرقمية: ${code} (صالح 10 دقائق)`,
  });
  if (error) {
    const err = new Error(
      `تعذّر إرسال رمز التفعيل بالإيميل: ${error.message || "خطأ غير معروف"}`,
    );
    err.code = "EMAIL_SEND_FAILED";
    throw err;
  }
}
