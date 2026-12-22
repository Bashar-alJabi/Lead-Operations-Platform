# إعادة التحقق المستقلة النهائية

> وثيقة مؤرخة بحدود النسخة المذكورة أدناه. راجع [سجل القرارات والقبول الحالي](product-decisions.md) قبل اعتماد أي صلاحية أو نتيجة.

## الملخص التنفيذي — 2026-12-03

**القبول الوظيفي والأمني المحلي لم ينجح.** ثبت إغلاق 13 من نتائج P1/P2 الأربع عشرة، واجتاز IAM-03 التحقق المحلي. بقيت CFG-02 مفتوحة جزئيًا: يسمح التفعيل بحملة تتطلب الدفع عندما لا توجد عملة قابلة للاستخدام في الوسيلة الوحيدة بعد تحديث خيارات المزود. تكشف هذه الحالة مانعًا وظيفيًا رغم نجاح البوابات الشاملة.

أُعيد بناء النسخة `4c37366efdb29bc2011b5ff3d381e6bf277330b1` على فرع `codex/full-platform-build`. تطابق SHA المحلي مع مرجع origin المقروء مباشرة، وكانت شجرة العمل نظيفة. النسخة الوظيفية المدققة أصلًا `291be07`، وتقريرها في `708d1fa`. بقي التقرير الأصلي وسجل الإصلاحات تاريخيين.

البيئة Windows وNode v24.22.3 وDocker PostgreSQL 18.6 وMicrosoft Edge 158.0.4370.45. خُصصت 55434 لـIntegration و55435 لـEdge و55436 للتشخيص الوظيفي والحمل، مع قواعد جديدة منفصلة للترحيل والاستعادة. شغلت البوابات من البناء نفسه. اقتصر الفرق بعد `4c37366` على مستند إعادة التحقق. لم تعدّل هذه الجلسة كود المنتج أو migrations أو الاختبارات.

تتبع المراجعة نتائج [التدقيق الأصلي](final-requirements-audit.md) إلى commits وخدمات وأدلة قاعدة البيانات والواجهات واختبارات القبول. يُستخدم [سجل الإصلاحات](functional-security-remediation.md) لفهرسة الأدلة السابقة. أحكام الإغلاق في هذا التقرير تستند إلى فحص الكود ودليل جُمِع مجددًا.

## بوابات هذه الجلسة

| البوابة | النتيجة المستقلة الحالية |
| --- | --- |
| Backend/Web build وtypecheck | نجحت باستخدام Node v24.22.3 |
| Unit | **221/221** |
| تحقق تشخيصي بلا sockets | استعمل SMTP في مساري verify/send عنوان DNS الذي تم فحصه، واحتفظ باسم الخادم لفحص TLS، وألزم STARTTLS على 587. كان AI Runtime `OFF` في اختبار إعدادات الإنتاج الافتراضية داخل العملية الاصطناعية |
| ترحيل قاعدة PostgreSQL Docker فارغة | **269** ترحيلًا من `001_core.sql` إلى `269_identity_email_attempts.sql` |
| ترقية 268 → 269 | صُنّفت 3 مهام بريد قديمة ذات نتيجة غير مثبتة ضمن UNKNOWN ومنعت قاعدة البيانات إعادتها. بقيت 4 مهام ضابطة في حالاتها |
| PostgreSQL Integration | **234/234** على قاعدة الاختبار المعزولة 55434، من البناء المترجم |
| Edge E2E | **128/128** على قاعدة الاختبار المعزولة 55435 |
| الاستعادة والرحلات المترابطة | نجحت استعادة عينة Edge الجديدة ومطابقة البصمات والإقلاع المترجم محليًا |
| REL-02 · حمل Messaging المحلي | نجحت إعادة قياس 800 واردة و800 صادرة و2400 حدث تسليم عبر Docker ومحاكاة المزود |

## مانع القبول المؤكد

### CFG-02 — PARTIALLY RESOLVED، ومانع قبول وظيفي

أضاف `bf514ea` المعالج واشتراط وضع دفع مطابق. يعتمد [فحص جاهزية الحملة](../src/payments/readiness.ts#L13) على `preparationIssues`. يفحص هذا المسار لمزوّد Stripe إصدار دليل الخيارات وإتاحة الرسوم وWebhook. يتحقق [إنشاء طلب الدفع](../src/routes/payment-links.ts#L195) أيضًا من أن عملة الطلب موجودة في إعداد الوسيلة **وفي خيارات المزود الحالية**.

أثبت تشخيص اصطناعي مستقل على PostgreSQL المعزولة أن وسيلة USD صالحة عند إعدادها. بعد فحص خيارات المزود ثانيةً عبر واجهة الإدارة المعتادة، أعاد المزود EUR فقط مع بقاء نفس الحساب ووضع TEST وإتاحة الرسوم. أبلغت شاشة الجاهزية `ready=true` بلا موانع، وأعاد التفعيل HTTP 200. رفض طلب الدفع الوحيد HTTP 400 مع `PAYMENT_CURRENCY_NOT_OFFERED`، وظل عدد طلبات الدفع المنشأة صفرًا. تدعم النتيجة `.local/reverify-campaign-currency.log`.

**الأثر** يستطيع مدير تفعيل حملة تشترط الدفع مع انعدام أي عملة قابلة للاستخدام في الوسيلة الوحيدة. **الخطورة P2** وتمنع إقرار القرار المعتمد. الإصلاح المقترح توحيد شرط الجاهزية مع تحقق الخيارات الفعلية، وإضافة حالة انعدام التقاطع بعد تحديث خيارات المزود إلى القبول. يبقى فصل TEST وLIVE والحجب عند غياب الوسيلة مثبتين من المسارات التي يغطيها `bank-transfer.test.ts` ومعالج Edge.

## مصفوفة النتائج والأدلة

تُربط معايير القبول في [06](06-final-completeness-and-acceptance.md) بقواعد [02](02-business-rules-permissions.md)، ونموذج [01](01-domain-model.md)، ورحلات [03](03-integrations-ui-requirements.md)، وسياق المنتج [00](00-comprehensive-functional-concept.md)، وعقدَي [AI](04-ai-agents-conversations.md) و[Messaging](05-messaging-ai-final-architecture.md). تراجع هذه الجولة حدود التغييرات والاعتماديات المتأثرة، وتستخدم نتائج التدقيق الأصلي للوظائف المجاورة خارج تلك الحدود.

| النتيجة ومرجع الإصلاح | المسار والأدلة القابلة لإعادة الفحص | الحكم المستقل |
| --- | --- | --- |
| SEC-01 · `1a6ad72` | [التحقق من المضيف والمنفذ وDNS](../src/smtp-destination.ts#L31) وخيارات [النقل SMTP](../src/identity-email.ts#L15) تطبّقان سياسة الوجهة المشتركة. [SMTP Unit](../test/smtp-destination.test.ts) و[email-connections PG](../test-integration/email-connections.test.ts) و[Edge](../test-e2e/email-connections.spec.ts) تغطي الرفض ونسخ الاتصال. | **VERIFIED CLOSED** محليًا |
| SEC-02 · `1a6ad72`، `f4d13b4` | [lockCurrentSession](../src/security.ts#L39) يربط الحساب والمؤسسة والدور والفرع والجلسة ويقيس الانتهاء بعد القفل. [Campaigns PG](../test-integration/campaigns.test.ts#L166) و[Auth PG](../test-integration/auth-reliability.test.ts#L35) يختبران الانتظار والسحب دون كتابة. يتضمن الفحص مسارات meta catalog/subscription وmapping وsource review. | **VERIFIED CLOSED** محليًا |
| ANA-02 · `f4233ea` | [257](../migrations/257_protected_financial_reporting.sql) تحفظ نسبة السجل المؤرشف إلى الأصل. يحصر [reportingPayments](../src/financial-reporting.ts#L10) الاتحاد في Super Admin، ويحافظ على فلاتر الوضع وفصل العملة. [PG](../test-integration/bank-transfer.test.ts#L315) و[Edge](../test-e2e/financial-attribution.spec.ts) يغطيان العودة للأصل والمجاميع والقراءة المحمية. يشمل الفحص Dashboard وLead filters وExport وOperations Assistant. | **VERIFIED CLOSED** محليًا |
| OFF-01 · `3daf53f` | [معاملة التعطيل](../src/staff-deactivation.ts#L62)، و[258](../migrations/258_staff_deactivation_work.sql)، و[259](../migrations/259_staff_dispatch_revocation.sql) تحفظ العبء النشط وقفل الإسناد وأثر سحب التفويض. [PG](../test-integration/staff-deactivation.test.ts) و[Edge](../test-e2e/agent-deactivation.spec.ts) يغطيان إعادة الإسناد والمراجعة والجلسات وتاريخ العمل. | **VERIFIED CLOSED** محليًا |
| AI-01 · `2ad66b2`، `23eb8d1` | [Runtime authorization](../src/ai/runtime-authorization.ts#L15) و[حجز الميزانية](../src/ai/runtime-authorization.ts#L54) و[عامل الإرسال](../src/messaging/send-worker.ts#L191) تقيد التنفيذ بالسياق والإصدار وقدرة منفصلة. [PG](../test-integration/ai-initial-contact.test.ts) و[Edge approvals](../test-e2e/ai-runtime-approval.spec.ts) و[Edge dispatch](../test-e2e/ai-initial-contact.spec.ts#L8) تغطي السحب والحدود بمزوّد اصطناعي. | **VERIFIED CLOSED** محليًا |
| MSG-01 · `8a22280` | [ترتيب المرسل](../src/messaging/policy.ts#L25) و[الربط الفعلي](../src/messaging/sender-resolution.ts#L8) و[تجهيز العامل](../src/messaging/send-worker.ts#L160) تفصل الإعداد الغائب من الصريح غير المتاح. [Unit](../test/messaging.test.ts) و[PG](../test-integration/messaging-setup.test.ts) لأولوية pin والحجب والإتاحة والتسليم. | **VERIFIED CLOSED** محليًا |
| FIN-06 · `dbb11b2` | [Hosted](../src/payments/link-intent.ts#L67) و[Bank](../src/routes/bank-transfers.ts#L75) يربطان العرض بإثبات Enrollment، مع [مكوّن UI](../web/src/EnrollmentEvidence.tsx#L19). [Stripe workflow](../test-integration/payment-workflow.test.ts)، و[PayPal](../test-integration/paypal-financial.test.ts)، و[Alma](../test-integration/alma-dispatch.test.ts) وBank. | **VERIFIED CLOSED** محليًا |
| FIN-07 · `dbb11b2` | [265](../migrations/265_bank_transfer_non_settlement.sql#L16) تقفل الحسم والتسوية والنقل وتتحقق من الدليل والمخوّل. [PG](../test-integration/bank-transfer.test.ts#L367) يراجع غياب الإثبات وتضارب الدليل اللاحق والإحالة دون أثر مالي. | **VERIFIED CLOSED** محليًا |
| NOT-02 · `f9aa24c` | [تصنيف 266](../migrations/266_mandatory_operational_notifications.sql#L120) و[In-App](../src/routes/notifications.ts#L24) يمنعان كتم الحرج مع بقاء `notification_access`. [PG alerts](../test-integration/operational-notifications.test.ts)، و[PG bank](../test-integration/bank-transfer.test.ts)، و[Edge preferences](../test-e2e/notifications.spec.ts). | **VERIFIED CLOSED** محليًا |
| CRM-01 · `d16c2b9` | [نطاق الحقل والبحث typed](../src/lead-query.ts#L68)، و[Lead API](../src/routes/operations.ts#L137)، و[PG](../test-integration/ai-operations-facts.test.ts#L179) و[Edge](../test-e2e/dynamic-field-operations.spec.ts). تُعاد صلاحيات الحقل بعد حفظ View وتغيير الإتاحة. | **VERIFIED CLOSED** محليًا |
| AI-02 · `d16c2b9` | [خدمة بيانات ناقصة](../src/ai/operations-missing-data.ts#L8) تقفل Lead والحملة وتراجع الصلاحيات قبل كشف الملصقات. [PG](../test-integration/ai-operations-facts.test.ts#L179) و[Edge](../test-e2e/dynamic-field-operations.spec.ts) يغطيان اللغات وحجب الحقل والإسناد. | **VERIFIED CLOSED** محليًا |
| CFG-02 · `bf514ea` | [معالج](../web/src/CampaignSetupGuide.tsx) و[267](../migrations/267_campaign_payment_workflow.sql) و[اختبار Edge](../test-e2e/campaign-setup-guide.spec.ts) لمسار الإعداد. المانع المؤكد أعلاه يتعلق بتغير خيارات الوسيلة. | **PARTIALLY RESOLVED** · يمنع القبول |
| EXP-01 · `bf514ea` | [XLSX writer](../src/exports/xlsx.ts) و[manifest migration 268](../migrations/268_lead_export_format.sql) و[تحميل مقسّم مع إعادة التحقق](../src/routes/lead-exports.ts#L67). [Unit](../test/xlsx-export.test.ts) و[PG](../test-integration/lead-exports.test.ts#L76) و[Edge](../test-e2e/lead-exports.spec.ts) تقرأ الملف الفعلي وتغطي الإلغاء وسحب النطاق. | **VERIFIED CLOSED** محليًا |
| REL-01 · `f4d13b4` | [269](../migrations/269_identity_email_attempts.sql) و[عامل SMTP](../src/identity-email.ts#L207)، و[PG](../test-integration/identity-email-reliability.test.ts) و[Edge](../test-e2e/admin-password-reset.spec.ts) تثبت fencing وUNKNOWN وتأخر ACK وإصدار رابط جديد. | **VERIFIED CLOSED** محليًا |
| IAM-03 · `f4d13b4` | [PG](../test-integration/auth-reliability.test.ts) يفحص حدود الطلبات ورفض forwarding غير الموثوق، مع سحب جلسة تغيير كلمة المرور. تبقى تجربة الحدود المشتركة عبر trusted proxy متطلب نشر. | **VERIFIED CLOSED** للنطاق المحلي |

## الاستعادة والقبول المترابط

نجحت الاستعادة على قاعدة فارغة جديدة من أرشيف PostgreSQL custom مولّد في هذه الجلسة. تطابقت أعداد وبصمات **40** جدولًا وإسقاطًا ماليًا. كان تطبيق القيود جزءًا من `pg_restore --exit-on-error --single-transaction`. سجلت الترحيلات 269 إصدارًا وكانت **18/18** مسودة Knowledge صالحة مع `search_path` فارغ. ظل منع إعادة بريد UNKNOWN وتعديل صيغة XLSX فعالًا. قرأ المالك المصرّح له إثبات Payment وEnrollment وAnalytics بعد الاستعادة وأعيد للوكيل غير المسند 404. اجتازت عملية Backend المترجمة محليًا liveness/readiness واختبارات Origin والجلسة وخصائص Secure/HttpOnly. [طريقة الاستعادة](runbook.md#نسخ-postgresql-واستعادتها).

أثبتت عينة رحلة Meta وجود إدخال مصدر واحد، وإجابة تأهيل AI، ورد بشري مرسل، ودفعة TEST مؤكدة، وتسجيل واحد. نجحت أيضًا رحلة Generic intake مع AI معطّل، وقبول الدعوة واستعادة الحساب مع تعافي UNKNOWN، ضمن Edge الشاملة. سجلات هذه الجولة في `.local/reverify-browser.log` و`.local/reverify-restore.log` و`.local/reverify-load.log` و`.local/reverify-smtp-transport.log` و`.local/reverify-legacy-upgrade.log`.

## أثر الإصلاحات والاختبارات المجاورة

- يعالج [261](../migrations/261_preserve_uncertain_dispatch_on_reassignment.sql#L53) أثر إعادة الإسناد بإبقاء سبب `SEND_OUTCOME_UNKNOWN` للمراجعة. أعادت [رحلة الإشعار](../test-e2e/conversation-notifications.spec.ts) إثبات بقاء التاريخ والحالة ومنع إعادة الإرسال عند إدارة التنبيه. يتفق تغيير assertions الإلزام مع قرار NOT-02 ويحتفظ باختبارات scope والحالات السابقة.
- غيّر `872dc3f` محدد البحث في [اختبار الأسماء](../test-e2e/lead-search-names.spec.ts#L32) إلى اسم الحقل الميسّر. بقيت assertions الحملة والفرع والمالك وسحب الإسناد، واجتازت الرحلة إعادة Edge الشاملة.
- اطلعت المراجعة على استخدام الإسقاطات الحالية في Analytics وDashboard وAI Operations، وعلى الاعتماديات المجاورة في Intake وGoogle Sheets وAutomation وStaff Messaging. أعادت الاختبارات إثبات الرحلات المترابطة، مع فصل التقييم الخارجي أدناه.
- [عقد التصدير التاريخي](lead-export.md#المعالجة-الخلفية-والملف-الخاص) يصف CSV وحدها. توثّق [مواصفة الواجهة](03-integrations-ui-requirements.md#98-export-ui) و[دليل التشغيل](runbook.md#إعداد-الحملة-والتصدير) CSV وXLSX الحالية. هذا تفاوت توثيقي لا يمنع القبول الوظيفي لـEXP-01.

## حدود التحقق والقبول

| البند | الحالة والنطاق |
| --- | --- |
| المزودون والنموذج الحقيقي | **LIVE VERIFICATION PENDING**. بقيت في هذه الجلسة كل اتصالات Meta وWhatsApp وStripe وPayPal وAlma والمصرف وGoogle وSMTP وAI في المحاكاة أو الاختبار المحلي. يتطلب تحقق المزود الحقيقي حسابًا وبيانات اعتماد وموافقات وبيئة مسموحًا بها. يشمل تقييم AI جودة النموذج وقواعد الأدوات والمعرفة وسياسة البيانات عند الإعداد المصرح به. |
| IAM-03 عبر النسخ | **PRODUCTION READINESS PENDING** لحدود مركزيّة بين نسخ التطبيق وسلوك trusted proxy في بيئة النشر. غطى القبول المحلي حدود الطلبات ورفض ادعاء IP بالـheaders. |
| REL-02 | **PRODUCTION READINESS PENDING** لاختبار حمل مختلط مستمر مع AI وcallbacks وتحليلات وأثر اتصال ضعيف. تحقق حمل Messaging المحلي على 8 مرسلين و8 عمال و4 نسخ API داخل عملية واحدة، مع 800 رسالة في كل اتجاه و2400 حدث تسليم وحد تزامن واحد لكل مرسل. |
| OPS-01 | **PRODUCTION READINESS PENDING** لـTLS وegress ودور DB وworker lag والتعافي بالـS3 ومفاتيح بيئة النشر وRPO/RTO والمراقبة. أثبت الإقلاع والاستعادة المحليان سلامة رحلة القبول الاصطناعية. |
| UX-01 | **UI/UX ACCEPTANCE DEFERRED** لمصفوفة القبول البصري الكاملة حسب الدور والحجم واللغة. أعيدت رحلات Edge المؤثرة في العربية والفرنسية والإنجليزية وRTL ضمن القبول الوظيفي. |
| توسعات خارجة عن القبول | **OPTIONAL / DEFERRED** لمزوّدين إضافيين ومزامنة Sheets ثنائية مستمرة، وفق [نطاق التدقيق الأصلي](final-requirements-audit.md#12-التحسينات-الاختيارية-والمؤجلة). |

## قرارات المنتج المعتمدة

| القرار | الحكم المستقل |
| --- | --- |
| MSG-01 | **VERIFIED CLOSED**. تستمر المحادثة على المرسل المثبّت عند صلاحيته. الحجب عند فساد المرجع الصريح يحفظ هوية المرسل، والوراثة تعمل عند غيابه. |
| FIN-07 | **VERIFIED CLOSED**. يسجل المسؤول المخوّل دليلًا مصرفيًا مستقلًا وموثوقًا على عدم التسوية وانتهاء إمكانية التسوية. يبقى النقل محجوبًا عند غياب الدليل وUNKNOWN. يُحال الإثبات اللاحق المتعارض للمراجعة دون إنشاء Payment أو Enrollment أو Revenue من الحسم. |
| NOT-02 | **VERIFIED CLOSED**. تتجاوز الأحداث الحرجة تفضيل In-App المعطّل فقط ضمن النطاق الحالي. تظل تفضيلات الإشعارات العادية وأذون القنوات الخارجية فعالة. |
| OFF-01 | **VERIFIED CLOSED**. تعالج الخطة الفرص والمتابعات والتحكم بالمحادثة وتُبطل الجلسات. يبقى مسار المراجعة متاحًا دون بديل، ويحفظ العمل التاريخي ويستبقي التحكم البشري. |
| CFG-02 | **PARTIALLY RESOLVED**. الدفع الاختياري وفصل TEST عن LIVE يعملان. حالة Stripe المثبتة تُجيز التفعيل مع وسيلة عديمة العملات القابلة للاستخدام، لذلك شرط الجاهزية غير مكتمل. |

## قرار الانتقال

تتطلب إعادة تصميم UI/UX إغلاق CFG-02 بإثبات منع التفعيل عند فقد جميع عملات الوسيلة المدعومة، ثم إعادة التحقق من القبول المحلي للقرار. اجتازت البوابات الأساسية ونجحت الاستعادة، وتظل حالات التحقق الحي والجاهزية الإنتاجية والقبول البصري في نطاقاتها أعلاه. سجل PostgreSQL النهائي في `.local/reverify-pg.log` وسجلات البناء والاختبارات في `.local/reverify-build.log` و`.local/reverify-unit.log` و`.local/reverify-browser.log`.

**INDEPENDENT FINAL AUDIT RE-VERIFICATION COMPLETED**

**FUNCTIONAL & SECURITY ACCEPTANCE NOT PASSED**

**ADDITIONAL REMEDIATION REQUIRED BEFORE UI/UX REDESIGN**
