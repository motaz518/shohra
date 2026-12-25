import { useI18n } from '../lib/i18n';
import { usePageMeta } from '../lib/seo';
import { Icon } from '../components/ui';

interface Section {
  heading: [string, string];
  body: Array<[string, string]>;
}

function LegalPage({ titleAr, titleEn, path, intro, sections }: { titleAr: string; titleEn: string; path: string; intro: [string, string]; sections: Section[] }) {
  const { t, lang } = useI18n();
  usePageMeta(t(`${titleAr} | شهرة`, `${titleEn} | Shohra`), lang === 'ar' ? intro[0] : intro[1], path);
  return (
    <article className="max-w-3xl mx-auto px-5 py-10 anim-in">
      <h1 className="text-3xl font-extrabold text-white">{lang === 'ar' ? titleAr : titleEn}</h1>
      <p className="mt-3 text-slate-300 leading-relaxed">{lang === 'ar' ? intro[0] : intro[1]}</p>
      <div className="mt-8 space-y-6">
        {sections.map((s, i) => (
          <section key={i} className="card p-5">
            <h2 className="font-bold text-white mb-2 flex items-center gap-2">
              <span className="w-6 h-6 rounded-lg bg-brand-500/20 border border-brand-500/30 grid place-items-center text-brand-300 text-[11px] font-bold num">{i + 1}</span>
              {lang === 'ar' ? s.heading[0] : s.heading[1]}
            </h2>
            {s.body.map((p, j) => (
              <p key={j} className="text-sm text-slate-300 leading-relaxed mt-2">{lang === 'ar' ? p[0] : p[1]}</p>
            ))}
          </section>
        ))}
      </div>
      <p className="mt-8 text-xs text-slate-500 flex items-center gap-1.5">
        <Icon name="clock" className="w-3.5 h-3.5" />
        {t('آخر تحديث: ديسمبر 2026', 'Last updated: December 2026')}
      </p>
    </article>
  );
}

export function Terms() {
  return (
    <LegalPage
      titleAr="شروط الاستخدام"
      titleEn="Terms of service"
      path="/terms"
      intro={[
        'باستخدامك منصة شهرة فإنك توافق على هذه الشروط. يرجى قراءتها بعناية.',
        'By using Shohra you agree to these terms. Please read them carefully.',
      ]}
      sections={[
        {
          heading: ['الحساب والأهلية', 'Accounts and eligibility'],
          body: [
            ['يجب أن يكون عمرك 18 عاماً أو أكثر لإنشاء حساب أو الاشتراك في محتوى مدفوع. أنت مسؤول عن سرية بيانات الدخول وعن كل نشاط يحدث في حسابك.', 'You must be 18 or older to open an account or subscribe to paid content. You are responsible for keeping your sign-in details private and for all activity in your account.'],
            ['يحق للإدارة تعليق أو إيقاف أي حساب يخالف هذه الشروط أو سياسة المحتوى.', 'We may suspend or close any account that breaks these terms or the content policy.'],
          ],
        },
        {
          heading: ['الاشتراكات والمدفوعات', 'Subscriptions and payments'],
          body: [
            ['تُجدّد الاشتراكات الشهرية تلقائياً ما لم تُلغِها قبل نهاية الفترة الحالية. يمكنك إلغاء التجديد في أي وقت من حسابك.', 'Monthly subscriptions renew automatically unless you cancel before the end of the current period. You can cancel renewal at any time from your account.'],
            ['المحتوى الرقمي غير قابل للاسترداد بعد فتحه أو تنزيله، إلا في حالات الخطأ التقني أو الخصم المكرر.', 'Digital content is not refundable after it is opened or downloaded, except for technical errors or duplicate charges.'],
            ['تتم المدفوعات عبر مزودي بطاقات وعملات رقمية معتمدين. تحتفظ المنصة بعمولة معلنة تُخصم من إيراد المبدع.', 'Payments run through approved card and crypto providers. The platform keeps a published fee taken from the creator’s revenue.'],
          ],
        },
        {
          heading: ['المحتوى والملكية الفكرية', 'Content and intellectual property'],
          body: [
            ['يحتفظ المبدع بملكية محتواه. بتحميل المحتوى يمنح المنصة ترخيصاً محدوداً لاستضافته وعرضه وحمايته للمشتركين.', 'Creators keep ownership of their content. By uploading, a creator gives the platform a limited licence to host it, show it and protect it for subscribers.'],
            ['يُمنع إعادة نشر المحتوى أو تسجيله أو مشاركة روابطه. كل مشاهدة تحمل علامة مائية قابلة للتتبع.', 'Republishing, recording or sharing content links is not allowed. Each view carries a traceable watermark.'],
          ],
        },
        {
          heading: ['الاستخدام المحظور', 'Forbidden use'],
          body: [
            ['يُمنع استخدام المنصة في المحتوى المخالف للقانون أو المحرض أو المنتهك لحقوق الآخرين أو الذي يتضمن احتيالاً أو انتحال شخصية.', 'Do not use the platform for illegal, hateful, infringing, fraudulent or impersonating content.'],
            ['قد يؤدي الانتهاك إلى حذف المحتوى، إيقاف البث فوراً، وإيقاف الحساب.', 'A violation can lead to content removal, an instant stop of a live stream and account closure.'],
          ],
        },
        {
          heading: ['تعديل الشروط', 'Changes to these terms'],
          body: [
            ['قد نحدّث هذه الشروط وننشر تاريخ آخر تحديث في هذه الصفحة. استمرارك في استخدام المنصة بعد التحديث يعني موافقتك عليه.', 'We may update these terms and publish the new date on this page. Using the platform after an update means you accept it.'],
          ],
        },
      ]}
    />
  );
}

export function Privacy() {
  return (
    <LegalPage
      titleAr="سياسة الخصوصية"
      titleEn="Privacy policy"
      path="/privacy"
      intro={[
        'نحترم خصوصيتك ونجمع أقل قدر ممكن من البيانات اللازمة لتشغيل الخدمة وحمايتها.',
        'We respect your privacy and collect only the data needed to run and protect the service.',
      ]}
      sections={[
        {
          heading: ['البيانات التي نجمعها', 'Data we collect'],
          body: [
            ['بيانات الحساب: الاسم، البريد الإلكتروني، وكلمة المرور مشفّرة. وبيانات الدفع تُدار عبر مزودي الدفع ولا نخزّن أرقام البطاقات كاملة.', 'Account data: name, email and a hashed password. Payment data is handled by payment providers and we do not store full card numbers.'],
            ['بيانات الاستخدام: سجل الجلسات والأجهزة وعناوين IP لأغراض الأمان ومكافحة الاحتيال.', 'Usage data: sessions, devices and IP addresses for security and fraud prevention.'],
          ],
        },
        {
          heading: ['كيف نستخدم البيانات', 'How we use data'],
          body: [
            ['لتشغيل الحساب والاشتراكات، وتوصيل المحتوى للمشتركين، وحماية حقوق المبدعين، والرد على طلبات الدعم.', 'To run accounts and subscriptions, deliver content to subscribers, protect creators’ rights and answer support requests.'],
            ['لا نبيع بياناتك الشخصية لأي طرف ثالث.', 'We never sell your personal data to third parties.'],
          ],
        },
        {
          heading: ['ملفات التعريف وقياس الزيارات', 'Cookies and analytics'],
          body: [
            ['نستخدم تخزيناً محلياً ضرورياً لتسجيل الدخول وتفضيل اللغة. لا نستخدم ملفات تعريف إعلانية.', 'We use local storage that is needed for sign-in and language choice. We do not use advertising cookies.'],
          ],
        },
        {
          heading: ['حقوقك', 'Your rights'],
          body: [
            ['يمكنك طلب نسخة من بياناتك أو تصحيحها أو حذف حسابك عبر مركز الدعم.', 'You can ask for a copy of your data, a correction, or account deletion through the support center.'],
          ],
        },
        {
          heading: ['أمان البيانات', 'Data security'],
          body: [
            ['نستخدم اتصالات مشفّرة (HTTPS)، وتخزيناً خاصاً للوسائط، وروابط تشغيل موقّعة قصيرة العمر، ومراقبة للجلسات المشبوهة.', 'We use encrypted connections (HTTPS), private media storage, short-lived signed playback links and monitoring of suspicious sessions.'],
          ],
        },
      ]}
    />
  );
}

export function ContentPolicy() {
  return (
    <LegalPage
      titleAr="سياسة المحتوى وحقوق النشر"
      titleEn="Content and copyright policy"
      path="/content-policy"
      intro={[
        'توضح هذه السياسة ما هو مسموح على شهرة وكيف نتعامل مع البلاغات وحقوق النشر.',
        'This policy explains what is allowed on Shohra and how we handle reports and copyright.',
      ]}
      sections={[
        {
          heading: ['المحتوى المسموح', 'Allowed content'],
          body: [
            ['محتوى أصلي يملك المبدع حقوقه، أو محتوى مرخّص له، ضمن حدود القانون المحلي والدولي.', 'Original content the creator owns or is licensed to use, within local and international law.'],
          ],
        },
        {
          heading: ['المحتوى الممنوع', 'Forbidden content'],
          body: [
            ['محتوى يخصّ القاصرين، أو إرهاب، أو عنف صريح، أو مواد غير قانونية، أو انتحال شخصية، أو احتيال، أو خطاب كراهية.', 'Content involving minors, terrorism, graphic violence, illegal material, impersonation, fraud or hate speech.'],
            ['يُمنع رفع محتوى شخص آخر دون إذن، أو إعادة نشر محتوى مدفوع من المنصة.', 'Do not upload another person’s content without permission or repost paid content from the platform.'],
          ],
        },
        {
          heading: ['الإشراف والمراجعة', 'Moderation and review'],
          body: [
            ['يراجع فريق الإشراف المحتوى المبلّغ عنه ويستطيع إخفاؤه أو حذفه وإيقاف البث فوراً عند وجود مخالفة.', 'The moderation team reviews reported content and may hide or remove it and stop a live stream at once when there is a violation.'],
            ['يتم إبلاغ المبدع بقرار الإشراف مع سبب واضح.', 'The creator is told about the moderation decision with a clear reason.'],
          ],
        },
        {
          heading: ['الإبلاغ عن محتوى', 'Report content'],
          body: [
            ['استخدم نموذج التواصل في مركز الدعم واختر موضوع «الإبلاغ عن محتوى». اذكر الرابط وسبب البلاغ.', 'Use the contact form in the support center and pick the “Report content” topic. Add the link and the reason.'],
            ['يتم التعامل مع بلاغات الأمان العاجلة بأولوية قصوى.', 'Urgent security reports get top priority.'],
          ],
        },
        {
          heading: ['حقوق النشر (DMCA)', 'Copyright (DMCA)'],
          body: [
            ['يمكن لصاحب الحق إرسال بلاغ عبر مركز الدعم يتضمن وصف العمل، مكان الانتهاك، وبيانات التواصل. نراجع البلاغ وقد نزيل المحتوى ونُخطر المبدع.', 'A rights holder can send a report through the support center with the work, where it is used and contact details. We review it, may remove the content and tell the creator.'],
            ['يُعدّ التكرار سبباً لإيقاف الحساب.', 'Repeated violations can lead to account closure.'],
          ],
        },
      ]}
    />
  );
}
