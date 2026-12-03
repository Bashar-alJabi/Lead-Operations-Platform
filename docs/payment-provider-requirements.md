# متطلبات مزودي الدفع وأولوية التنفيذ

## توضيح النطاق — 2026-10-07

المواصفات الأصلية تطلب **دعم** تعدد Payment Providers/Connections وprovider-independent architecture:

- `docs/03-integrations-ui-requirements.md` §32: دعم عدة Providers/Connections، و§33: الإعداد من داخل المنصة.
- `AGENTS.md` §12: إمكانية دعم أكثر من Payment provider/account دون ربط Core بمزوّد واحد.
- `docs/00-comprehensive-functional-concept.md` §3.7: تعدد الحسابات والاتصالات والمزودين عند الحاجة.
- `docs/01-domain-model.md` §51: Stripe وOther payment provider أمثلة وليست قائمة قبول محددة.
- `README.md` §13 و`docs/06-final-completeness-and-acceptance.md` §14: التدفق المالي الموثوق وإدارة حالات الفشل.

هذه النصوص لا تحدد عدد adapters يجب تنفيذها end-to-end ولا تفرض Mollie أو اسمًا ثانيًا بعينه. لا يكفي وجود abstraction لإعلان اكتمال المنتج، ولا يجوز تحويل اختيار هندسي لمزوّد إضافي إلى Requirement مفترضة.

تعليمات المستخدم في 2026-10-07 تحدد القائمة الملزمة التالية وترتيب dependencies:

1. **Stripe:** المحافظة على التدفق الحالي واختبارات regression؛ إكمال الفجوات العامة اللازمة دون تحسينات Stripe اختيارية تؤخر بقية النطاق.
2. **PayPal:** إعداد Connection/credentials ومعلومات callback، خيارات الحساب، إنشاء Checkout، الأفعال المالية اللازمة للمزوّد، independent trusted confirmation، history/UI/recovery واختبارات سلبية كاملة.
3. **Alma:** adapter مستقلة وإعداد الواجهة وcallback والتحقق من merchant/payment/exact money حسب عقد API الموثوق، دون خلطها بStripe أوPayPal.
4. **Bank Transfer:** طريقة دفع مستقلة؛ طلب/مرجع التحويل ليس Payment Confirmed. تحتاج trusted verification/reconciliation لعملية بنكية حقيقية أوtest double معتمد، مع exact amount/currency/beneficiary/reference وdedup/history/Audit وصلاحيات الإدارة ضمن النطاق. قول العميل أوإيصال يرفعه وحده لا يؤكد المال ولا ينشئ Enrollment.

Mollie ليست Requirement حالية. الكود الخاص بها لم يُفعّل ولم تُطبق migration مسودته؛ حُفظت خمسة ملفات أصلية مع SHA-256 داخل `.local/recovered-mollie/2026-10-07/`، وهي ignored وغير مطلوبة للتشغيل أوالاستكمال. فُصلت منه حماية DB العامة لهوية Payment Connection إلى migration070 مستقلة؛ لا تفعيل لأي Provider فيها.

## القواعد المشتركة

يستند فحص أهلية التفعيل وإعداد طلب الدفع إلى الأدلة الحالية لكل مزود. يستخدم Stripe قائمة العملات المثبتة على نسخة الاتصال الحالية وحالة التحصيل وWebhook الموثق. يستخدم PayPal نطاق عملات Orders الكامل المطلوب للوسيلة، والـmerchant المتوقع وWebhook الموثق. يستخدم Alma تمثيل EUR والـmerchant المثبت وIPN النشطة وخطة مسموحة يتقاطع نطاقها مع المبالغ المقبولة في عقد Alma. يستخدم التحويل البنكي العملات المسجلة في الحساب النشط ضمن الفرع والوضع المحددين. تُطبق حدود تمثيل المبلغ في Checkout فوق تقاطع العملات. وتبقى الشروط الخاصة بالطلب مثل مبلغ Alma وخطته المحددة خاضعة للتحقق عند استخدامه.

تتسلسل نتيجة تحديث الاتصال وتفعيل الحملة عبر قفل صف الاتصال نفسه. تُحسب الجاهزية من الإثبات المحفوظ بعد انتظار القفل، ويُعاد فحص العملة عند طلب الدفع. يستمر العامل في فحص أهلية الطلب قبل الكتابة الخارجية. عند فقد أهلية جميع الوسائل المطلوبة تظهر المشكلة في المعالج، وتبقى حالة الحملة المفعّلة والسجلات التاريخية محفوظة.

- Provider-independent Connection/checkout/receipt contracts تبقى؛ financial Domain لا يستخدم provider-specific raw payload لتقرير Paid.
- Current authorization وBranch/Lead/Method isolation، encrypted credentials، immutable original merchant/config/request/attempt evidence وbounded retries لا تتغير.
- success page وcustomer claim وauthorization غير مكتملة ليست trusted confirmation. Callback تحتاج authenticity/replay/idempotency والتحقق من الهوية والمال حسب المزود.
- Operations التي تحتاج capture أوreconciliation تنفذ كأفعال واضحة قابلة للتتبع مع durable idempotency؛ لا تُضاف كhidden retry داخل adapter.
- Payment وEnrollment كيانان منفصلان؛ Enrollment من trusted confirmation transaction فقط، ولا automatic Lead closure.
- إدماج Alma لا يعني بناء Installment schedules/Payment Plans أوAccounting/Ledger داخل المنصة؛ نطاقها يبقى تكامل Provider checkout وtrusted merchant confirmation. قواعد أقساط المزود لا تُخمن ولا يُعتبر اختيار العميل خطةً دليل دفع.
- لا توصف Provider بأنها مكتملة دون Backend/DB/Authorization/Business rules/UI وIntegration tests وBrowser E2E ناجحة.
- كل مزود يُصنف على حدة: Implemented،Mock/Sandbox Verified،Live Provider Verified،أوLive Verification Pending External Credential/Approval. غياب live credentials لا يبرر ترك adapter أوsetup أوtests غير منفذة.

## الحالة المثبتة عند تغيير الأولوية

| المسار | الحالة |
|---|---|
| Stripe core issuance/receipt/confirmation/Enrollment/repair/share | Mock/PostgreSQL/Local Browser Verified؛ 99unit/40integration/19Browser في50820cf؛ ليست Payments module Complete أوLive Verified |
| PayPal | required financial baseline end-to-end: Authentication/expected merchant/Webhook/issuance/durable capture/signed receipt→independent financial proof/native Payment/separate Enrollment/read-only repair/history/scoped UI؛121unit/53PostgreSQL/23Browser وmigrations001–077؛Implemented وMock/Sandbox Verified محليًا (HTTP mocks،لاSandbox account خارجي)؛Live Verification Pending External Credential/Approval |
| Alma | required financial baseline مفعّلة end-to-end: secure setup/current Merchant/Offers/explicit plan/unsigned IPN، public scoped Lead issuance/native one-write/NEVER policy، independent original-account exact-money captured proof→Payment/Enrollment، proof-backed safe link recovery/read-only credential repair/history وUI؛147 unit/57 PostgreSQL/26 Browser وfocused3/3 و001–086/build/typecheck؛Implemented وMock/Sandbox Verified محليًا فقط، لا external Sandbox account؛Live Verification Pending External Credential/Approval |
| Bank Transfer | required baseline Implemented وMock/Sandbox Verified محليًا: managed account/method وimmutable request،AUTHORIZED_MANUAL وTRUSTED_FEED منفصلتان،native trusted financial proof/Payment/Enrollment وdurable reconciliation/Audit/history/scoped UI؛149unit/59PostgreSQL/27Edge وfocused1/1 و001–089/build/typecheck؛Live Verification Pending External Credential/Approval،لا Bank API أوexternal bank/account verification |
| Mollie | خارج القائمة الحالية؛ مسودة محفوظة محليًا وغير مفعلة، بلاVerification claim |

التقدم الحالي والاختبارات الجديدة في `codex-progress.md` و`requirement-coverage.md`، وتحديد الأولوية هذا لا يُسقط أي متطلب آخر فيProduct docs.
