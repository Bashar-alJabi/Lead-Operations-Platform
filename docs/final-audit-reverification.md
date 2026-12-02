# إعادة التحقق المستقلة النهائية

## حالة التدقيق — 2026-12-03

التدقيق جارٍ. أُعيد بناء النسخة `4c37366efdb29bc2011b5ff3d381e6bf277330b1` على فرع `codex/full-platform-build`. تطابق SHA المحلي مع مرجع origin المقروء مباشرة، وكانت شجرة العمل نظيفة. النسخة الوظيفية المدققة أصلًا `291be07`، وتقريرها في `708d1fa`. بقي التقرير الأصلي وسجل الإصلاحات تاريخيين.

تتبع المراجعة نتائج [التدقيق الأصلي](final-requirements-audit.md) إلى commits وخدمات وأدلة قاعدة البيانات والواجهات واختبارات القبول. يُستخدم [سجل الإصلاحات](functional-security-remediation.md) لفهرسة الأدلة السابقة. أحكام الإغلاق في هذا التقرير تستند إلى فحص الكود ودليل جُمِع مجددًا.

## بوابات هذه الجلسة

| البوابة | النتيجة المستقلة الحالية |
| --- | --- |
| Backend/Web build وtypecheck | نجحت باستخدام Node v24.22.3 |
| Unit | **221/221** |
| تحقق تشخيصي بلا sockets | استعمل SMTP في مساري verify/send عنوان DNS الذي تم فحصه، واحتفظ باسم الخادم لفحص TLS، وألزم STARTTLS على 587. كان AI Runtime `OFF` في اختبار إعدادات الإنتاج الافتراضية داخل العملية الاصطناعية |
| ترحيل قاعدة PostgreSQL Docker فارغة | **269** ترحيلًا من `001_core.sql` إلى `269_identity_email_attempts.sql` |
| ترقية 268 → 269 | صُنّفت 3 مهام بريد قديمة ذات نتيجة غير مثبتة ضمن UNKNOWN ومنعت قاعدة البيانات إعادتها. بقيت 4 مهام ضابطة في حالاتها |
| PostgreSQL Integration وEdge E2E | جاريتان على القاعدتين المعزولتين 55434 و55435 |
| الاستعادة والرحلات المترابطة | الاستعادة مقررة من بيانات Edge بعد انتهاء الاختبارات. لا إعادة استخدام لأرشيف المرحلة السابقة |

## نتائج مؤكدة قبل إنهاء البوابات

### CFG-02 — PARTIALLY RESOLVED، ومانع قبول وظيفي

أضاف `bf514ea` المعالج واشتراط وضع دفع مطابق. يعتمد [فحص جاهزية الحملة](../src/payments/readiness.ts#L13) على `preparationIssues`. يفحص هذا المسار لمزوّد Stripe إصدار دليل الخيارات وإتاحة الرسوم وWebhook. يتحقق [إنشاء طلب الدفع](../src/routes/payment-links.ts#L195) أيضًا من أن عملة الطلب موجودة في إعداد الوسيلة **وفي خيارات المزود الحالية**.

أثبت تشخيص اصطناعي مستقل على PostgreSQL المعزولة أن وسيلة USD صالحة عند إعدادها. بعد فحص خيارات المزود ثانيةً عبر واجهة الإدارة المعتادة، أعاد المزود EUR فقط مع بقاء نفس الحساب ووضع TEST وإتاحة الرسوم. أبلغت شاشة الجاهزية `ready=true` بلا موانع، وأعاد التفعيل HTTP 200. رفض طلب الدفع الوحيد HTTP 400 مع `PAYMENT_CURRENCY_NOT_OFFERED`، وظل عدد طلبات الدفع المنشأة صفرًا. تدعم النتيجة `.local/reverify-campaign-currency.log`.

**الأثر** يستطيع مدير تفعيل حملة تشترط الدفع مع انعدام أي عملة قابلة للاستخدام في الوسيلة الوحيدة. **الخطورة P2** وتمنع إقرار القرار المعتمد. الإصلاح المقترح توحيد شرط الجاهزية مع تحقق الخيارات الفعلية، وإضافة حالة انعدام التقاطع بعد تحديث خيارات المزود إلى القبول. يبقى فصل TEST وLIVE والحجب عند غياب الوسيلة مثبتين من المسارات التي يغطيها `bank-transfer.test.ts` ومعالج Edge.

## مصفوفة الأدلة الجاري اعتمادها

تُربط معايير القبول في [06](06-final-completeness-and-acceptance.md) بقواعد [02](02-business-rules-permissions.md)، ونموذج [01](01-domain-model.md)، ورحلات [03](03-integrations-ui-requirements.md)، وسياق المنتج [00](00-comprehensive-functional-concept.md)، وعقدَي [AI](04-ai-agents-conversations.md) و[Messaging](05-messaging-ai-final-architecture.md). تراجع هذه الجولة حدود التغييرات والاعتماديات المتأثرة، وتستخدم نتائج التدقيق الأصلي للوظائف المجاورة خارج تلك الحدود.

| النتيجة ومرجع الإصلاح | المسار والأدلة القابلة لإعادة الفحص |
| --- | --- |
| SEC-01 · `1a6ad72` | [التحقق من المضيف والمنفذ وDNS](../src/smtp-destination.ts#L31) وخيارات [النقل SMTP](../src/identity-email.ts#L15) تطبّقان سياسة الوجهة المشتركة. [SMTP Unit](../test/smtp-destination.test.ts) و[email-connections PG](../test-integration/email-connections.test.ts) و[Edge](../test-e2e/email-connections.spec.ts) تغطي الرفض ونسخ الاتصال. |
| SEC-02 · `1a6ad72`، `f4d13b4` | [lockCurrentSession](../src/security.ts#L39) يربط الحساب والمؤسسة والدور والفرع والجلسة ويقيس الانتهاء بعد القفل. [Campaigns PG](../test-integration/campaigns.test.ts#L166) و[Auth PG](../test-integration/auth-reliability.test.ts#L35) يختبران الانتظار والسحب دون كتابة. يتضمن الفحص مسارات meta catalog/subscription وmapping وsource review. |
| ANA-02 · `f4233ea` | [257](../migrations/257_protected_financial_reporting.sql) تحفظ نسبة السجل المؤرشف إلى الأصل. يحصر [reportingPayments](../src/financial-reporting.ts#L10) الاتحاد في Super Admin، ويحافظ على فلاتر الوضع وفصل العملة. [PG](../test-integration/bank-transfer.test.ts#L315) و[Edge](../test-e2e/financial-attribution.spec.ts) يغطيان العودة للأصل والمجاميع والقراءة المحمية. يشمل الفحص Dashboard وLead filters وExport وOperations Assistant. |
| OFF-01 · `3daf53f` | [معاملة التعطيل](../src/staff-deactivation.ts#L62)، و[258](../migrations/258_staff_deactivation_work.sql)، و[259](../migrations/259_staff_dispatch_revocation.sql) تحفظ العبء النشط وقفل الإسناد وأثر سحب التفويض. [PG](../test-integration/staff-deactivation.test.ts) و[Edge](../test-e2e/agent-deactivation.spec.ts) يغطيان إعادة الإسناد والمراجعة والجلسات وتاريخ العمل. |
| AI-01 · `2ad66b2`، `23eb8d1` | [Runtime authorization](../src/ai/runtime-authorization.ts#L15) و[حجز الميزانية](../src/ai/runtime-authorization.ts#L54) و[عامل الإرسال](../src/messaging/send-worker.ts#L191) تقيد التنفيذ بالسياق والإصدار وقدرة منفصلة. [PG](../test-integration/ai-initial-contact.test.ts) و[Edge approvals](../test-e2e/ai-runtime-approval.spec.ts) و[Edge dispatch](../test-e2e/ai-initial-contact.spec.ts#L8) تغطي السحب والحدود بمزوّد اصطناعي. |
| MSG-01 · `8a22280` | [ترتيب المرسل](../src/messaging/policy.ts#L25) و[الربط الفعلي](../src/messaging/sender-resolution.ts#L8) و[تجهيز العامل](../src/messaging/send-worker.ts#L160) تفصل الإعداد الغائب من الصريح غير المتاح. [Unit](../test/messaging.test.ts) و[PG](../test-integration/messaging-setup.test.ts) لأولوية pin والحجب والإتاحة والتسليم. |
| FIN-06 · `dbb11b2` | [Hosted](../src/payments/link-intent.ts#L67) و[Bank](../src/routes/bank-transfers.ts#L75) يربطان العرض بإثبات Enrollment، مع [مكوّن UI](../web/src/EnrollmentEvidence.tsx#L19). [Stripe workflow](../test-integration/payment-workflow.test.ts)، و[PayPal](../test-integration/paypal-financial.test.ts)، و[Alma](../test-integration/alma-dispatch.test.ts) وBank. |
| FIN-07 · `dbb11b2` | [265](../migrations/265_bank_transfer_non_settlement.sql#L16) تقفل الحسم والتسوية والنقل وتتحقق من الدليل والمخوّل. [PG](../test-integration/bank-transfer.test.ts#L367) يراجع غياب الإثبات وتضارب الدليل اللاحق والإحالة دون أثر مالي. |
| NOT-02 · `f9aa24c` | [تصنيف 266](../migrations/266_mandatory_operational_notifications.sql#L120) و[In-App](../src/routes/notifications.ts#L24) يمنعان كتم الحرج مع بقاء `notification_access`. [PG alerts](../test-integration/operational-notifications.test.ts)، و[PG bank](../test-integration/bank-transfer.test.ts)، و[Edge preferences](../test-e2e/notifications.spec.ts). |
| CRM-01 · `d16c2b9` | [نطاق الحقل والبحث typed](../src/lead-query.ts#L68)، و[Lead API](../src/routes/operations.ts#L137)، و[PG](../test-integration/ai-operations-facts.test.ts#L179) و[Edge](../test-e2e/dynamic-field-operations.spec.ts). تُعاد صلاحيات الحقل بعد حفظ View وتغيير الإتاحة. |
| AI-02 · `d16c2b9` | [خدمة بيانات ناقصة](../src/ai/operations-missing-data.ts#L8) تقفل Lead والحملة وتراجع الصلاحيات قبل كشف الملصقات. [PG](../test-integration/ai-operations-facts.test.ts#L179) و[Edge](../test-e2e/dynamic-field-operations.spec.ts) يغطيان اللغات وحجب الحقل والإسناد. |
| CFG-02 · `bf514ea` | [معالج](../web/src/CampaignSetupGuide.tsx) و[267](../migrations/267_campaign_payment_workflow.sql) و[اختبار Edge](../test-e2e/campaign-setup-guide.spec.ts) لمسار الإعداد. المانع المؤكد أعلاه يتعلق بتغير خيارات الوسيلة. |
| EXP-01 · `bf514ea` | [XLSX writer](../src/exports/xlsx.ts) و[manifest migration 268](../migrations/268_lead_export_format.sql) و[تحميل مقسّم مع إعادة التحقق](../src/routes/lead-exports.ts#L67). [Unit](../test/xlsx-export.test.ts) و[PG](../test-integration/lead-exports.test.ts#L76) و[Edge](../test-e2e/lead-exports.spec.ts) تقرأ الملف الفعلي وتغطي الإلغاء وسحب النطاق. |
| REL-01 · `f4d13b4` | [269](../migrations/269_identity_email_attempts.sql) و[عامل SMTP](../src/identity-email.ts#L207)، و[PG](../test-integration/identity-email-reliability.test.ts) و[Edge](../test-e2e/admin-password-reset.spec.ts) تثبت fencing وUNKNOWN وتأخر ACK وإصدار رابط جديد. |
| IAM-03 · `f4d13b4` | [PG](../test-integration/auth-reliability.test.ts) يفحص حدود الطلبات ورفض forwarding غير الموثوق، مع سحب جلسة تغيير كلمة المرور. تبقى تجربة الحدود المشتركة عبر trusted proxy متطلب نشر. |

## الاستمرارية

تتبّع الاختبارات الجارية عبر `.local/reverify-pg.log` و`.local/reverify-browser.log`. سجل SMTP والنقل الافتراضي في `.local/reverify-smtp-transport.log`، والترقية التاريخية في `.local/reverify-legacy-upgrade.log`. اعتمد أحكام المصفوفة بعد البوابات، واستعد عينة Edge الجديدة، ثم ثبّت قرار القبول.
