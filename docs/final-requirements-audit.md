# التدقيق النهائي المستقل لمتطلبات Lead Operations Platform

## 1. الملخص التنفيذي

**الحالة بتاريخ 2026-12-01: التدقيق جارٍ.** ثُبّتت النسخة المرجعية محليًا وعلى الفرع البعيد. تُحفظ النتائج هنا على مراحل. اجتياز اختبار أو توفر مسار في الواجهة لا يكفي للحكم على المتطلب المركّب.

## 2. النسخة والبيئة

| التحقق | النتيجة |
| --- | --- |
| نقطة الأساس | `291be07d55ef2d1e59be24cadb38512d58cdb8bc` على `codex/full-platform-build` |
| Git قبل التدقيق | شجرة نظيفة، لا فرق مع الفرع المتتبّع، و`git ls-remote` أعاد الـSHA نفسه للمرجع البعيد الفعلي |
| بيئة التدقيق | Windows، Node.js 24، Docker Desktop 29.8.1، PostgreSQL 18 للاختبار، وEdge/Playwright |
| تحقق الجلسة السابقة | 215 Unit و222 PostgreSQL و122 Browser، وmigrations 001–256 ونجاح البناء وفحص الأنواع. نتائج تاريخية منفصلة عن نتائج هذا التدقيق |
| تحقق الجلسة الحالية | Unit: ‏215 نجاحًا من 215، بلا فشل أو تجاوز. طُبقت 001–256 على قاعدتي PostgreSQL Docker معزولتين. نجح بناء Backend وWeb. فحص الأنواع وPostgreSQL Integration وBrowser E2E قيد التشغيل |

## 3. النطاق والمنهجية

- متطلبات المنتج والقواعد من [المفهوم الوظيفي](00-comprehensive-functional-concept.md)، [النموذج](01-domain-model.md)، [الصلاحيات](02-business-rules-permissions.md)، [التكاملات والواجهة](03-integrations-ui-requirements.md)، [AI والمحادثات](04-ai-agents-conversations.md)، [عقد Messaging وAI](05-messaging-ai-final-architecture.md) و[القبول](06-final-completeness-and-acceptance.md)، مع [AGENTS.md](../AGENTS.md) و[README.md](../README.md). تُراجع القرارات اللاحقة ضمن موضوعاتها، ومنها [أولوية مزودي الدفع](payment-provider-requirements.md) وقاعدة نقل Lead وسجلها الأصلي.
- تُستخدم [التغطية](requirement-coverage.md) و[التقدم](codex-progress.md) و[مراجعة الفجوات](platform-gap-review.md) و[الخطة](implementation-plan.md) كفهارس للتتبّع. يُسند الحكم إلى الكود والقيود ونتائج التحقق والسلوك الموثّق من الاختبارات.
- السجل أدناه يربط قواعد ومخرجات القبول باستخدام معرفات ثابتة. يُراجع لكل صف الحكم من الواجهة وAPI والخدمة وقاعدة البيانات والعامل واختبار النجاح والفشل حيث ينطبق. مرور اختبار موجود لا يثبت الحالات التي لا يغطيها.
- الاختبارات على قواعد Docker مخصصة للبيانات الاصطناعية. يقتصر التغيير المتتبّع على تقرير التدقيق.

### سجل الاستئناف

| المجموعة | حالة مراجعة الأدلة |
| --- | --- |
| Accounts، Organization، CRM، Routing، Intake | سجلت أدلة التنفيذ وملاحظات OFF-01 وCRM-01. ينتظر الحكم على القبول الكامل البوابة الشاملة ومراجعة الرحلات المترابطة |
| Messaging، Knowledge، Customer AI، Handoff، Copilot، Operations AI | في قائمة التدقيق |
| Payments، Enrollment، تاريخ النقل المالي | في قائمة التدقيق |
| Import/Export، Google Sheets، Email، Staff Messaging، Notifications، Automation، Analytics، Integrations | في قائمة التدقيق |
| قبول الرحلات المركبة، Security، Reliability، Backup/Restore، Production Readiness | في قائمة التدقيق |

## 4. مصفوفة التتبّع

### الحسابات والتنظيم وCRM والإدخال

| المعرف ومصدر القبول | المتطلب ودليل التنفيذ | تحقق السلوك والحالة |
| --- | --- | --- |
| IAM-01 · README، 02 §§2–12، 06 §§5–6 | Bootstrap مرة واحدة وlogin/logout/change password وexpiry/revoke وdisable. رمز الجلسة مجزّأ في قاعدة البيانات، Cookie ‏HttpOnly/SameSite وSecure في الإنتاج. [auth.ts L14–118](../src/routes/auth.ts#L14)، [security.ts L21–64](../src/security.ts#L21)، [003](../migrations/003_identity.sql) | [api.test L45](../test-integration/api.test.ts#L45) يثبت محاولة bootstrap المتزامنة والرمز غير الصحيح وإعادة الاستخدام. [L321](../test-integration/api.test.ts#L321) يفحص تعطيل المستخدم وخروج الجلسة وتغيير كلمة المرور وانتهاء الجلسة. الحكم على المسارات الأساسية ينتظر نتيجة القبول الجديدة |
| IAM-02 · 02 §§3–6، 06 §§5/21 | دعوات واستعادة ذات صلاحيات، token أحادي بمدة، عامل بريد واستعادة إدارية وتبديل فرع/دور. [auth.ts L122](../src/routes/auth.ts#L122)، [004](../migrations/004_identity_jobs.sql)، [233](../migrations/233_staff_operational_scope.sql)، [واجهة إعادة التعيين](../web/src/UserPasswordReset.tsx) | [identity.test L95–140](../test-integration/identity.test.ts#L95) يثبت استخدامًا واحدًا، انتظار البريد، reset متزامن، وإبطال الجلسة، [admin-password-reset.spec](../test-e2e/admin-password-reset.spec.ts) نجح في إعادة التشغيل. SMTP — **MOCK/SANDBOX VERIFIED — LIVE VERIFICATION PENDING** بعد اكتمال تحقق البوابة المحلية |
| IAM-03 · AGENTS §8، 06 §§5/22 | منع الإساءة وتقييد HTTP methods/Origins وRBAC الحالي. حدود bootstrap/login/reset مُعلنة في [auth.ts](../src/routes/auth.ts#L41)، والـstore الافتراضي في التسجيل [app.ts L127](../src/app.ts#L127) لا يظهر فيه shared limiter. scope يُقرأ من user/session الحالية مع [جلسات مقفلة للكتابات الحساسة](../src/security.ts#L40) | Origin الخاطئ مرفوض في [api.test L64](../test-integration/api.test.ts#L64)، و[staff-operational-scope.test](../test-integration/staff-operational-scope.test.ts) هو اختبار تغير النطاق أثناء login. **IMPLEMENTED BUT INSUFFICIENTLY TESTED** لحدود الإساءة عبر أكثر من نسخة أو خلف proxy. تُراجع إعدادات النشر في الجاهزية |
| ORG-01 · 00 §8، 01 §§3–7، 02 §§5–6/33 | إنشاء وقراءة فروع بنطاق المؤسسة، تعيين أدوار، تعديل timezone وساعات عمل وسعة الموظف من الواجهة ونسخ تاريخية. [operations.ts L24](../src/routes/operations.ts#L24)، [branch-timezone.ts L46](../src/routes/branch-timezone.ts#L46)، [agent-profile.ts](../src/routes/agent-profile.ts)، [working-hours.ts](../src/routes/working-hours.ts)، [main.tsx L391](../web/src/main.tsx#L391) | [branch-timezone.test](../test-integration/branch-timezone.test.ts) يثبت رفض النطاق الآخر وتاريخ النسخة، واختبار [agent-profile.spec](../test-e2e/agent-profile.spec.ts) نجح في إعادة التشغيل. تستكمل مراجعة الجاهزية والقبول للمؤسسة |
| OFF-01 · 02 §§30–31، 06 §9 | منع الموظف المعطّل من التوزيع والجلسات موجود. مسار التعطيل يغيّر الحساب والجلسات ويكتب Audit، بلا معالجة configured للأعمال النشطة أو Human Controller. قارن [auth.ts L298–317](../src/routes/auth.ts#L298) و[routing.ts L64–95](../src/routing.ts#L64) و[lead-workflow.ts L302](../src/routes/lead-workflow.ts#L302) | [api.test L321](../test-integration/api.test.ts#L321) يثبت منع السير كحساب نشط. لم يثبت الإغلاق التشغيلي للـoffboarding. **PARTIALLY IMPLEMENTED** |
| CRM-01 · 00 §§48–50، 03 §94، 06 §17 | البحث بالأسماء/الهاتف/البريد/المعرّف والفرع والحملة والوكيل، وفلتر حقل منفصل بقيمة typed وإعادة التحقق عند فتح Saved View. [lead-query.ts L27–108](../src/lead-query.ts#L27)، [lead-views.ts L26](../src/routes/lead-views.ts#L26)، [LeadSearch.tsx L159](../web/src/LeadSearch.tsx#L159)، [238](../migrations/238_saved_lead_view_field_columns.sql) و[241](../migrations/241_shared_calculated_lead_values.sql) | [lead-search-names.spec](../test-e2e/lead-search-names.spec.ts)، [lead-table-fields.spec](../test-e2e/lead-table-fields.spec.ts)، [calculated-field-filters.spec](../test-e2e/calculated-field-filters.spec.ts) تخص قدرات مستقلة. نص البحث نفسه لا يفحص قيم الحقول المخصصة التي يحق للمستخدم رؤيتها. **PARTIALLY IMPLEMENTED** |
| CRM-02 · 00 §§9/20، 01 §§8–10/77، 02 §§14–15، 06 §7 | فصل Contact وLead، التطبيع، إدخال يدوي/مصدر، وقائمة ambiguity ومراجعة المشاركة وتاريخ التعديل. [contacts.ts L6](../src/contacts.ts#L6)، [contacts routes L79](../src/routes/contacts.ts#L79)، [operations.ts L49](../src/routes/operations.ts#L49)، [005](../migrations/005_contacts.sql) و[006](../migrations/006_contact_constraints.sql) | تحقق [api.test](../test-integration/api.test.ts) من نطاق Contact وaccess أثناء انتظار القفل، [source-intake.test](../test-integration/source-intake.test.ts) من المطابقة وأصل السجل و[optional-contact.test](../test-integration/optional-contact.test.ts) من استمرار CRM مع غياب Contact دون إرسال. [contact-sharing.spec](../test-e2e/contact-sharing.spec.ts) يغطي حل المشاركة. الحكم النهائي ينتظر البوابة |
| CRM-03 · 00 §§20/28/37، 02 §§15/30/63، 06 §7 | Lifecycle مستقل، timeline، notes وإسناد؛ نقل فرع إداري مع فصل أصل السجل والانتقال الحالي. [lead-workflow.ts L93–178](../src/routes/lead-workflow.ts#L93)، [L222–330](../src/routes/lead-workflow.ts#L222)، [LeadBranchTransfer.tsx](../web/src/LeadBranchTransfer.tsx)، [232](../migrations/232_lead_branch_transfer.sql)، [254](../migrations/254_protected_lead_branch_transfer.sql)، [255](../migrations/255_transfer_runtime_fences.sql) | [lead-workflow.test](../test-integration/lead-workflow.test.ts) يغطي الوصول وإعادة التعيين وسجل الملاحظات، [lead-branch-transfer.test](../test-integration/lead-branch-transfer.test.ts) و[lead-branch-transfer.spec](../test-e2e/lead-branch-transfer.spec.ts) يغطيان تضارب النقل والتاريخ. تفصيل القيد المالي تحت Payments |
| CFG-01 · 00 §§11–12/15–19/44، 01 §§13–26، 02 §§16–25، 06 §8 | تهيئة وتفعيل/تعطيل الحملة، readiness للإسناد والمصادر وMessaging وAI، configuration وإصدارات حقول حسب النوع/الرؤية/التحرير/Required stage، حدّ عمليات الكتابة وحسابات منفصلة للاتصال. [campaigns.ts L176](../src/routes/campaigns.ts#L176) و[L259–373](../src/routes/campaigns.ts#L259)، [fields routes](../src/routes/fields.ts)، [FieldWorkspace.tsx L72](../web/src/FieldWorkspace.tsx#L72)، [fields.ts L4](../src/fields.ts#L4)، [007](../migrations/007_dynamic_fields.sql)، [009](../migrations/009_field_required_stage.sql)، [241](../migrations/241_shared_calculated_lead_values.sql) | [campaigns.test](../test-integration/campaigns.test.ts)، [fields.test](../test-integration/fields.test.ts)، [source-readiness.test](../test-integration/source-readiness.test.ts)، [campaign-conversion.spec](../test-e2e/campaign-conversion.spec.ts) أدلة سلوك مستقلة. مراجعة القبول للـwizard ولشروط التحويل في مراحل التشغيل مستمرة |
| RTE-01 · 00 §§24–29، 02 §§26–33، 06 §9 | Manual/Round Robin/Weighted/Performance. تصفية العضوية والحساب والسعة والتوقيت، fallback عند عينة بشرية غير كافية وAudit للقرار. قفل Branch/Snapshot للعد ثم اختيار، وسجل Assignment. [routing.ts L25–100](../src/routing.ts#L25)، [performance-routing.ts](../src/performance-routing.ts)، [217](../migrations/217_human_performance_routing.sql) | [api.test](../test-integration/api.test.ts) للتزامن والسعة، [campaigns.test L164](../test-integration/campaigns.test.ts#L164) يختبر استخدام human work وعزل Campaign والـfallback، [performance-routing-policy.spec](../test-e2e/performance-routing-policy.spec.ts) لإدارة السياسة. OFF-01 منفصل عن صحة خوارزميات التوزيع |
| SRC-01 · 00 §§10/13–14، 02 §§19–20، 03 §§9–17/41، 06 §10 | استقلال الإعداد وSecrets وPage/Form وbinding وmapping وraw snapshots؛ قبول webhook أصيل وdedupe وعمليات retrieval/history ومراجعة عدم المطابقة. [meta-sources.ts L38–125](../src/routes/meta-sources.ts#L38)، [meta-source-webhook.ts](../src/routes/meta-source-webhook.ts)، [source-history.ts](../src/routes/source-history.ts)، [source-mapping.ts L43](../src/routes/source-mapping.ts#L43)، [source worker](../src/source-retrieval-worker.ts)، [043–047 من سجل migrations](../migrations) | [source-webhook.test](../test-integration/source-webhook.test.ts) للتحقق من authenticity، batch atomicity، replay؛ [source-history.test](../test-integration/source-history.test.ts) للمراجعة والإلغاء؛ [source-mapping.test](../test-integration/source-mapping.test.ts) لانحراف الربط والحقول. Meta — **MOCK/SANDBOX VERIFIED — LIVE VERIFICATION PENDING** |
| SRC-02 · 02 §19، 03 §41 | Generic endpoint بإعداد ومصدر وmapping من UI، signed lead ingestion وrate limit وidempotency وحفظ original وoperator recovery. [generic-sources.ts](../src/routes/generic-sources.ts)، [GenericSourceWorkspace](../web/src/GenericSourceWorkspace.tsx)، [227](../migrations/227_generic_source_setup.sql)، [228](../migrations/228_generic_source_mapping.sql)، [229](../migrations/229_generic_source_intake.sql) | [generic-sources.test L17 وL122](../test-integration/generic-sources.test.ts#L17) يسند عزل الجلسة والrotation وretry والـdedupe وإعادة المعالجة المخوّلة. [generic-sources.spec](../test-e2e/generic-sources.spec.ts) رحلة الواجهة. ينتظر إغلاق بوابة ما بعد إعادة التشغيل |

## 5. حالة الوحدات

**فجوتان وظيفيتان مسجلتان** في إدارة الموظفين وCRM. بقية الوحدات تحت التحقق. يجري تمييز مسارات الإدارة والعمليات المثبتة من التحقق الحي.

## 6. الفجوات الوظيفية

- **OFF-01 — مرتفع، يمنع الانتقال.** تعطيل Agent يحمي الدخول والتوزيع الجديد، لكنه لا يطبّق قرارًا تشغيليًا على Leads والمتابعات والمحادثات المملوكة له. الموظف البديل قد يحتاج تدخل Manager على كل سجل، مع خطر بقاء HUMAN controller معطّلًا أو انقضاء متابعة دون وكيل نشط. مسار reassignment موجود كعملية مستقلة. الإصلاح المقترح تطبيق خطة أو disposition مصرح بها ومثبتة في Audit دون حذف التاريخ، مع تحقق من التزامن مع التوزيع وتسليم الرسائل. إذا لم تحدد المواصفات سياسة افتراضية تجاه workload المفتوح، يطلب قرارًا لهذه النقطة فقط. [02 §31](02-business-rules-permissions.md#31-agent-deactivation)، [مسار التعطيل](../src/routes/auth.ts#L298).
- **CRM-01 — متوسط.** نص البحث الموحّد لا يطابق حقول الحملة المسموحة، مع أن شاشة filters تدعم اختيار حقل صريح. للمطابقة عبر البحث أثر وظيفي على العثور على فرص لم يتذكر المستخدم الحقل الذي سجّل فيه القيمة. الإصلاح المقترح بحث permission-aware محدود وفق النوع والفهرسة، ورفض ظهور أي سجل نتيجة حقل غير مرئي، بما في ذلك القيم المحسوبة والحقول المرتبطة بفرع سابق. [03 §94](03-integrations-ui-requirements.md#94-search--filters-ui)، [predicate](../src/lead-query.ts#L72).

## 7. الأمان والصلاحيات وقواعد الأعمال

قيد التدقيق.

## 8. نتائج الاختبارات وفجوات التحقق

قيد التشغيل والمراجعة.

## 9. التناقضات بين المواصفات والتنفيذ

قيد التدقيق.

## 10. التحقق الحي

لم يُفعّل أي تكامل حي في جلسة التدقيق.

## 11. الجاهزية للإنتاج

قيد التدقيق.

## 12. التحسينات الاختيارية والمؤجلة

قيد التدقيق.

## 13. ترتيب الإصلاح حسب الأولوية والاعتماديات

يُحدّث مع تسجيل النتائج.

## 14. قرار الانتقال إلى إعادة تصميم UI/UX

قرار الجاهزية مفتوح حتى اكتمال التدقيق.
