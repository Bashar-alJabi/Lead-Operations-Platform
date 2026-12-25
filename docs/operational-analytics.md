# Analytics التشغيلية — Native169

## مصدر الأرقام والنطاق

كل الأرقام من PostgreSQL وخدمات المنصة، دون LLM أوProvider API. القيم المحسوبة في العميل تقتصر على formatting والتواريخ ومدخلات الفلاتر؛لا يُجمع المال في JavaScript. `analytics_payment_fact` read projection فوق Payment والطلب المالي الأصلي فقط، وليست مصدر صلاحية أوطريقة لإنشاء تأكيد مالي. Native guards السابقة تبقى المرجع للتأكيد وEnrollment.

تبدأ overview وgroups وHuman authors وdrilldown من نفس `leadPredicate` المشترك مع قائمة Leads. يتحقق من Organization وBranch وAssigned Agent الحالي، وعلاقة Campaign بالنطاق الحالي. يتطلب كل request Session حقيقية وحسابًا ودورًا ونطاقًا حاليين؛تُعاد فحوص Session قبل الرد، مع Audit آمنة لا تسجل قيم الفلاتر أوبيانات العميل. لا يكفي إخفاء Dashboard في Frontend. كل Role يرى المسموح له فقط، ولا يمكن للـAgent استخدام Analytics للوصول إلى Lead أخرى.

الفلاتر الحالية: Date وBranch وCampaign وcurrent Assigned Agent وSource وLifecycle وFollow-up وConversation state/controller وrelevant stored Field equality. أُضيفت Payment/Enrollment/Attention وfinancial mode إلى shared list/filter contract وSaved Views أيضًا. شرط Conversation state/controller يطابق Conversation واحدة تحقق الشرطين؛بعد اختيار مجموعة Leads يحسب التقرير تاريخها المرتبط كله، لا الرسائل من تلك Conversation وحدها.

Field filter يمر عبر نوع Field وvalidation وactive/filterable binding وcurrent role visibility، ويعيد فحص visibility ضمن query نفسها. لا تُستخدم Field مخفية للتسريب عبر counts. إذا لم يعد للـAgent أيLead مخولة فيCampaign،ترجع collection/aggregate نتيجة فارغة200 قبلقراءةField metadata أوvalidation قيمتها؛تبقىmetadata resource محجوبة404. هذايحافظعلىعقدالبحثالقديمدونكشفوجودField أوtypes منرسائلvalidation. يدعم editor القيم typed بما فيها false/zero وmulti-select/tags/currency؛المطابقة equality للقيمة المهيكلة المخزنة. Calculated Field filters تبقى محجوبة صراحة حتى استكمال query support المناسبة لها؛لا arbitrary formulas أوSQL من المستخدم.

## معنى التاريخ والتوقيت

الأساس المعروض هو **CURRENT_LEAD_CREATED_COHORT**: الفترة ترشح `lead.created_at` بشمول الحدين، ثم تعرض الحالة الحالية والتاريخ المرتبط بهذه المجموعة. لا تتحول Date Filters بصمت إلى `payment.confirmed_at` أووقت Message. تظهر timezone مدخلات المتصفح، وتُرسل ISO timestamps صريحة. query وkeyset cursors يحافظان على دقة PostgreSQL microseconds باستخدام text cast، دون إعادة تحويل cursor إلى JavaScript Date.

تصف مؤشرات الفرص التشغيلية المجموعة الواقعة حاليًا ضمن Scope المستخدم. بيانات الطلب المالية الأصلية تبقى immutable. تغيير الملكية يسحب وصول الموظف السابق ويحافظ على التاريخ ونسبة الرسائل إلى مؤلفها.

## Payment وEnrollment والعملات والأوضاع

تجمع [القراءة المالية الموحّدة](../src/financial-reporting.ts) مجاميع Analytics وDashboard من حقائق المال الحالية ومن [حقائق النقل المحمية](../migrations/257_protected_financial_reporting.sql) عند طلب Super Admin في المؤسسة فقط. تستخدم كل دفعة تاريخ فرعها وحملتها ومالكها الأصلي. تبقى الدفعة محسوبة مرة واحدة بعد النقل والعودة. تتبع الفترة تاريخ إنشاء Lead، ويعمل تصفية الدفع والتسجيل على الطلب الأصلي. تتعلق فلاتر الحقول والمتابعات والمحادثات والحاجة للتدخل بالعمل الحالي، ولذلك تستبعد السجل المؤرشف. `GET /api/analytics/financial-records` يوفّر تفاصيل مخوّلة ومقسّمة بالمؤشر الزمني، مع حالة السجل المحمي وحاجز الجلسة نفسه في التقارير. تستخدم Lead filters وexports وAutomation وAI Operations عرض المال التشغيلي القائم.

تعرض Analytics حالات `payment_record`. تطبّق مرشحات الدفع والتسجيل على الصف نفسه في الملخص المالي والتفاصيل، ويُقبل دليل التسجيل المرتبط بمعرّف Payment المؤكدة وبمعرّف Lead نفسه. يحتفظ البحث في قائمة Leads بدلالة وجود سجل مطابق لدى Lead. يحسب Dashboard عدد Leads المفتوحة ذات طلب معلّق في النطاق المالي الحالي مرة واحدة لكل Lead. حسم التحويل البنكي `NOT_SETTLED_FINAL` ينهي الانتظار، ولا تُظهر العودة إلى الفرع مساهمة السجل التاريخي المحمي في عدّاد الفرع. تجمع Revenue قيمة `amount::numeric` من الطلب المؤكد دون مضاعفتها بالتسجيل.

`paymentMode` افتراضيًا **LIVE** للقراءة. يستطيع Manager وSuper Admin طلب TEST وALL ضمن النطاق المسموح. يقتصر Agent على LIVE في التشغيل، ويبقى اختيار TEST في بيئة الاختبار الاصطناعي المعزولة الموثقة. عند ALL تفصل Analytics حالات الدفع وسجلات التسجيل وعدادات Leads المالية والتحويل المالي حسب الوضع، وتفصل الإيراد حسب الوضع والعملة. يعرض `/api/analytics/overview` القيم المفصّلة في `financial_by_mode`، و`/api/analytics/groups` التحويل المالي في `conversion_by_mode`. يعرض كلاهما التحويل حسب حقل الحملة في `field_conversion` مرة واحدة. تظل الحقول العددية السابقة للمجاميع المالية الفردية `null` في ALL. تتطلب تفاصيل `PAID` و`ENROLLED` في ALL تحديد `financialMetricMode`. يعرض `CONVERTED` التحويل المالي عند تحديد `financialMetricMode`، ويعرض تحويل الحقل عند غيابه. تعيد الواجهات المال والعدادات كسلاسل عشرية دقيقة.

## Conversion

يقرأ التقرير `campaign.conversion_config` الحالية ونسخة Campaign. يدعم الإعداد تأكيد Payment أو Enrollment أو مطابقة قيمة مخزنة في Campaign Field. يختار المستخدم الحقل والقيمة صراحة، بما فيها خيارات Campaign Status. يتأكد Backend وPostgreSQL من صحة القيمة ونطاق الحقل النشط المرتبط بالحملة.

يضم المقام الفرص ذات التعريف الحالي المتاح للقراءة، ويضم البسط الفرص التي حققت تعريف حملتها. يتشارك التجميع وDrill-down شرط المطابقة ومجموعة Lead حسب تاريخ الإنشاء. يقارن ALL الوضعين على المجموعة نفسها. تبقى مطابقة حقل الحملة مستقلة عن الوضع المالي. تستخدم حقائق المساعد التشغيلي التحويل القائم على المال والتسجيل المؤكد من نطاق التشغيل الحالي في LIVE. يعامل التقرير التعريف كغير محدد عند إخفاء الحقل عن الدور الحالي أو تعطيل تعريفه أو رابط الحملة أو الخيار المعتمد. تعرض مجموعة الحملة نوع التعريف ونسخة الإعداد الحالية.

## التواصل والأداء البشري

المقاييس مستقلة:

- Lead received: `lead.created_at`.
- First platform contact: أقدم OUTBOUND ذات `sent_at`، من أي author type.
- First AI/Human contact: أقدم OUTBOUND مقبولة من النوع المعني؛تبقى هذه حقائق تاريخية للـLead ولا تعني attribution إلى مالكه الحالي.
- First customer response: أقدم INBOUND بعد أول platform outbound؛الاستفسار inbound قبل تواصل المنصة ليس ردًا عليه.
- AI/Human attempts: عدد Message records المرسلة ذات `sent_at`، وليس raw HTTP retries أوqueued/UNKNOWN بلا وقت إرسال موثوق.
- **رد الموظف منذ استلام المحادثة:** يبدأ من الوقت الأحدث بين أول رسالة عميل لم يُجب عنها وآخر استلام للمسؤولية، وينتهي بأول رد مرسل للموظف على العميل. التعريف الكامل في [سرعة الاستجابة](performance-routing.md#سرعة-الاستجابة).
- **انتظار العميل الكامل:** من أول رسالة للعميل إلى أول رد بشري من أي موظف. هذا مقياس الفرع، ولا يظهر في العرض الشخصي للموظف.
- **رد المساعد:** أول رد للمساعد بعد أول رسالة للعميل.
- كل متوسط يُحسب من العينات المتاحة ويظهر معه عددها. عند غياب العينة تكون القيمة فارغة، وليست صفرًا.

Human attempts/response وauthor performance تستخدم `author_user_id` الحقيقي. Agent يرى attribution لنفسه فقط ضمن Leads المسموح بها حاليًا. عند اختيار Agent في تقرير الإدارة يُرشح current lead ownership ويُقيد Human attribution لذلك الكاتب؛AI metrics تبقى منفصلة. جدول Human authors يجمع الرسائل حسب كاتبها الفعلي، ولا ينسب رسائل موظف سابق أوسرعة AI إلى المالك الحالي. لا تُفعّل هذه الشريحة Performance routing قبل sample/scoring policy واختباراتها.

## اكتمال التأهيل

تحسب Analytics عدد الفرص المكتملة وغير المكتملة من `ai_current_qualification_outcome`. يستخدم PostgreSQL تعريف الحملة الحالي والقيم المهيكلة الحالية وإجابات الأسئلة المطابقة لتعريفها. يدخل في الحساب ما يستطيع الدور الحالي تقييمه بالكامل ضمن المجموعة المرشحة. تستبعد الحملة ذات التأهيل المعطل، والفرع المعطل، والنتيجة التي يحجبها حقل أو يمنعها تعريف غير صالح. تتحقق صلاحية الحقول لكل حملة قبل احتساب مستوى الفرصة.

تستخدم بطاقتا الاكتمال وعدم الاكتمال نفس الشرط في التفاصيل محدودة الصفحات. يعيد التقرير أعدادًا ومعرّفات فرص مخوّلة، ويحفظ `ANALYTICS_READ` دون محتوى الإجابات أو قيمها. لا تستدعي صفحات التجميع العام أو أداء الموظفين حساب النتيجة إذا لم تطلبه. تبقى مؤشرات الإجابات المجمعة منفصلة بحسب المصدر، ويظل تعريف Conversion مستقلًا عن نتيجة التأهيل.

## Backend/UI والتشغيل

واجهات GET التالية تشترك في query/filter contract:

- `/api/analytics/overview`: scalar/grouped server-side facts وas-of ومعلومات cohort/mode.
- `/api/analytics/groups`: Branch/Campaign/Source مع keyset pagination والتعريف المناسب.
- `/api/analytics/agents`: Human message authors وعينات استجابتهم؛لاAI credit.
- `/api/analytics/leads`: metric-specific Lead drilldown بصفحات حتى50، مع first-contact timestamps وروابط تفاصيل Lead الحالية.

لا تُحمّل آلاف Lead/Message rows في العميل. القراءة داخل CTEs/aggregates في قاعدة البيانات، مع فهارس cohort/message/conversation/follow-up وstatement timeout8s وlock timeout750ms. date filters تساعد على تضييق datasets الكبيرة. الصفحات bounds وليست Capacity guarantee. لا caching يتجاوز ACL أوrollup يختلق حالة حالية. التقارير متعددة الطلبات حية، وليست snapshot مشتركة عابرة للطلبات.

من Analytics اختر الفلاتر ثم Load؛تظهر الأرقام وتعريفاتها ومجاميع العملة والمجموعات وأداء Human authors. اضغط metric لفتح Lead drilldown، أوFilter this group لتطبيق نطاق المجموعة، ثم افتح Lead عبر نفس backend authorization. أي read فاشلة تمسح التقرير القديم، والواجهة تدعم loading/empty/error وar/en/fr وRTL. Saved Views والبحث يعيدان استخدام نفس typed filters.

Native169 views/indexes فقط؛لا backfill أوتغيير مالي أوAI/customer send. قبل rollout يلزم قياس validation/index creation/locks على staging ووضع خطة migration المناسبة لحجم البيانات، وتنسيق API/UI مع وجود projection. لاproduction deployment مصرح حاليًا.

## التحقق والتغطية الحالية

البوابة النهائية المحلية ناجحة: migrations001–169 على development/test وBackend/Web build/typecheck و180/180 unit و104/104 full Docker PostgreSQL integration (338.5s) و60/60 full Edge Browser E2E (8.2m). focused regression7PG و2Browser ناجحة أيضًا. الاختبارات تشمل actual trusted Bank approval/duplicate confirmation وmulti-currency/TEST-LIVE/decimal sums فوق JS safe range،وactual proven AI send بلا Human credit،وملكية ورسائل مؤلفين مختلفين وField visibility،وmicrosecond pagination،وrevoked Session/Audit rollback،و5000 Lead مع response bounds. لا تمثل هذه القياسات sustained production capacity guarantee.

Browser تثبت actual Leads/Bank/Enrollment وdrilldown وscope revocation وfailed-read clearing وar/en/fr وArabic390px/Revenue cards بلا overflow/XSS/duplicate keys. صفحات25 اختيارًا تختبر بـHTTP mock معزولة عن catalog المشتركة؛تحتفظ UI بالاختيار وتعود لأول صفحة ثم API catalog الحقيقية. لم تُخفف اختبارات startup catalog أوPayment Methods أوtemplates القديمة لإرضاء البيانات الجديدة.

تبقى مقاييس اكتمال Qualification وإسناد المصدر واختبارات الأحمال المستمرة وقبول الرحلات بين الوحدات ضمن مراجعة الفجوات. حالة التكاملات الحية هي Live Verification Pending External Credential/Approval.

## قياس الإنجازات بحسب تاريخ الحدث

تفتح صفحة **أدائي** للموظف على إنجازات الشهر حتى اليوم ضمن الفرص المسندة إليه حاليًا. يختار الموظف اليوم أو الأسبوع أو الشهر أو فترة مخصصة، ويستطيع الانتقال إلى تقرير دفعة الإنشاء. تحتفظ الإدارة بتجميعات الحملة والفرع والمصدر ومؤشرات كتّاب الرسائل. تستخدم الدفعة تعريف التحويل الحالي لكل حملة ويقتصر المقام على الفرص التي لها تعريف قابل للتقييم.

| المؤشر | تاريخ الاحتساب | وحدة العدّ |
|---|---|---|
| التسجيلات المكتملة | `enrollment.enrolled_at` | سجل تسجيل مرتبط بدفع مؤكد |
| تأكيدات الدفع والمبالغ المؤكدة | `payment_record.confirmed_at` | سجل دفع مؤكد، ومبلغ دقيق لكل عملة ووضع مالي |
| التسويات المصرفية | `bank_transfer_confirmation.settled_at` | سجل دفع مربوط بإثبات تسوية مستقل، سواء ورد من مصدر مصرفي موثوق أو تحقّق منه موظف مخول |
| المتابعات البشرية المكتملة | `follow_up.completed_at` | مهمة بشرية مكتملة، تُنسب إلى `completed_by` ضمن نطاق الوصول الحالي |

تُحتسب مؤشرات الإنجاز بحسب عدد الأحداث. يظل التحويل من قيمة حقل الحملة في تقرير دفعة الإنشاء حيث يُعرف المقام. يتطلب قياس التحويل التاريخي بتغير قيمة الحقل تعريفًا معتمدًا لحدث التحويل ومقامه.

يستخدم التقرير المنطقة الزمنية للفرع الحالي أو المحدد، أو فرع الحملة المحددة عند غياب الفرع، أو `UTC` للتقرير المؤسسي غير المقيد بفرع أو حملة. تشمل الحدود منتصف الليل المحلي في تاريخ البداية وتمتد إلى ما قبل بداية اليوم التالي لتاريخ النهاية. يبدأ الأسبوع يوم الاثنين. تقارن الفترات الجارية الأيام المنقضية من الفترة بفترة سابقة من العدد نفسه من الأيام المحلية. يبدأ نطاق المقارنة الشهرية عادةً في أول الشهر السابق. إذا كان الشهر السابق أقصر، تبدأ المقارنة أبكر لتساوي مدة الفترتين. تقارن الفترة المخصصة بفترة مماثلة تسبقها مباشرةً.

تعيد `GET /api/analytics/achievements` المؤشرات وبيانات مقارنة مجمّعة في 14 مجموعة زمنية كحد أقصى. تعيد `GET /api/analytics/achievement-records` سجلات المؤشر المحدد وفق النطاق والفترة والوضع المالي والعملة الاختيارية مع حد 50 سجلًا في الصفحة. يستخدم المساران `period`، وتحدد الفترة المخصصة عبر `from` و`to` بصيغة `YYYY-MM-DD`. تقبل تقارير الدفعة الحالية `calendarPeriod` و`startDate` و`endDate` للفترة المحلية، كما تقبل المعاملات الزمنية السابقة.

تبقى السجلات المالية المحمية لدى المسؤول الأعلى منسوبة إلى فرع الطلب وحملته الأصليين وفق عقد التقرير المالي القائم. تستخدم القراءة صلاحيات الجلسة الحالية وتُدقّق قبل إرجاع الأرقام والسجلات. عند فتح التفاصيل، يعاد تطبيق النطاق على التاريخ المحلي المعروض. تغيّر الملكية أو الصلاحية بين طلب الملخص وطلب التفاصيل ينعكس فورًا على النتائج المتاحة.
