# دليل التشغيل والتطوير

## تشغيل المنصة محليًا بضغطة واحدة

على Windows، افتح مجلد المشروع واضغط مرتين على ملف البيئة المطلوبة.

| البيئة | تشغيل | إيقاف | الواجهة |
|---|---|---|---|
| Preview المعزولة | [start-preview.cmd](../start-preview.cmd) | [stop-preview.cmd](../stop-preview.cmd) | [localhost:5174](http://localhost:5174) |
| Development | [start-development.cmd](../start-development.cmd) | [stop-development.cmd](../stop-development.cmd) | [127.0.0.1:5173](http://127.0.0.1:5173) |

**المعاينة.** سجّل الدخول بالحساب `preview.admin@example.test` وافتح `.local/preview/login.json` محليًا لقراءة كلمة المرور. يلزم إبقاء ملفات `.local/preview/` ووحدة `lop-visual-preview_preview_pgdata` الموجودة. تُقرأ إعدادات Docker من `docker.env` ورابط القاعدة ومفتاحها الأصلي من `config.json` دون طباعتها. إذا فقدت هذه الملفات أو الـvolume، استعد النسخة المعتمدة قبل التشغيل. يبقى عنوان الواجهة `http://localhost:5174` والـAPI على `3300`. يعيد المشغّل استخدام منفذ قاعدة Preview القائم أو يفحص المنفذ المُعدّ و`55432` ثم `55550–55581` على loopback. عند الحاجة، اضبط `$env:LOP_PREVIEW_DB_PORT='55551'` في PowerShell وشغّل `scripts\local-platform.cmd start preview --no-browser`. يتحقق المشغّل من المنفذ المطلوب ويترك إعدادات Windows كما هي. يحتفظ Docker ببيانات وحدة Preview عند تبديل المنفذ. يتطلب ملف تجاوز Compose إصدارًا يدعم `!override` ‏(2.24.4 فأحدث).

**التطوير.** يلزم Docker Desktop بحاويات Linux وNode.js 24 أو أحدث. تستخدم نافذة التشغيل `.env` مع Compose، و`.local/database-url` مع الـBackend. يبدأ المشغّل PostgreSQL التطوير على `5432` وClamAV على `3310`، ويخدم الـAPI على `3000`. في قاعدة تطوير فارغة فقط، افتح صفحة التهيئة وأدخل رمز `.local/platform/development/bootstrap-token` محليًا، أو استخدم `BOOTSTRAP_TOKEN` الذي ضبطته مسبقًا في جلسة المشغّل. يعيد التطبيق التحقق من عدم وجود مستخدم ويمنع استخدام الرمز بعد إنشاء أول Super Admin. عند وجود سجلات مشفّرة، احفظ **مفتاح التطوير الأصلي** في الملف المحلي المتجاهل `.local/platform/development/encryption-key` أو مرّره عبر `CREDENTIAL_ENCRYPTION_KEY`. بعد تغيير الإعدادات، استخدم ملف الإيقاف ثم التشغيل لتحميلها. لرابط قاعدة أو حاوية تطوير غير مهيّأة بعد، اتبع [الإعداد الأولي في هذا الدليل](#تشغيل-محلي). قواعد الاختبار وبيانات Browser E2E منفصلة عن البيئتين.

**ماذا يحدث عند الضغط.** تستدعي ملفات Windows الأربعة مشغّل Node واحدًا يستخدم Docker Compose و`tsx` وVite الحاليين. يفتح المتصفح بعد التحقق عبر Vite من HTML ووحدة التطبيق وAPI وقراءة حالة تهيئة الحساب. يكتشف التشغيل القائم وتغيّر بصمة المصدر. يُشغّل `npm ci` فقط عند اختلاف المكتبات المثبتة عن ملف القفل، ويعمل من المصدر مباشرةً. عند وجود ترحيلات جديدة فقط، يحفظ أرشيف PostgreSQL في `.local/platform/<environment>/backups/`، ويقرأ محتواه بـ`pg_restore` ويثبت SHA‑256، ثم يستخدم `scripts/migrate.ts` ويتحقق من سجل الترحيلات. احتفظ بالأرشيفات والأسرار محليًا لأن النسخة تشمل بيانات القاعدة.

تغطي بصمة التشغيل مصدر API والواجهة وأصولها العامة، ومدخل HTML، وإعدادات TypeScript وVite وCompose، وملفات الاعتماديات والترحيلات ومشغّلات Windows. يُحسب الإصدار من المصدر المشترك خارج بيانات وأسرار كل بيئة. تطابق البصمة يثبت تطابق المدخلات البرمجية. للتحقق من اكتمال الترحيلات قارِن سجل `schema_migration` في القاعدتين المعزولتين بقراءة فقط مع ملفات المستودع.

**الإيقاف والتشخيص.** يُغلق مشرف Node خادمي الواجهة والـAPI للبيئة المطلوبة ثم يوقف PostgreSQL الخاصة بها. وتبقى ClamAV المشتركة متاحة للاختبارات، ويبقى PostgreSQL قيد التشغيل إذا كشف المشغّل عملاء لقاعدة أخرى في الحاوية نفسها. الحاويات والـvolumes محفوظة. عند تعارض منفذ، يعرض المشغّل المنفذ ويترك العملية الموجودة لصاحبها. اقرأ `.local/platform/<environment>/runtime.log` للتشخيص. مسارا التشغيل المحليّان يقيّدان نقل الـAPI إلى الموارد المحلية ولا يشغّلان الـworkers. فحص ClamAV متاح في Development.

**الصيانة.** عند تعديل Node أو Docker أو Vite أو مسارات الإعداد أو قاعدة البيانات، راجع `scripts/local-platform.cmd` و`scripts/local-platform.mjs` و`scripts/local-platform-runtime.mjs` والأوامر الأربعة في العمل نفسه. أعد اختبار البدء والإيقاف وإعادة التشغيل للبيئتين، وفتح الواجهة عبر المنفذ الموثّق، ورفض تعارض منفذ، وتطابق قاعدة البيئة ووحدتها، وصلاحية النسخة الاحتياطية عند تطبيق ترحيل. يمكن تشغيل الفحص من الطرفية باستخدام `scripts\local-platform.cmd start preview --no-browser` ومثيله `development`، ثم `scripts\local-platform.cmd stop preview`. اترك المعاينة قيد التشغيل فقط عندما يكون ذلك مطلوبًا.

### بنية Docker والاختبارات المعزولة

| مشروع Compose | الموارد المحفوظة |
|---|---|
| `lead-operations-platform` | PostgreSQL على `127.0.0.1:5432` في `lead-operations-platform_postgres_data`، وClamAV على `127.0.0.1:3310` مع `lead-operations-platform_clamav_signatures`. |
| `lop-visual-preview` | PostgreSQL على المنفذ المحلي الذي يعلنه المشغّل، في `lop-visual-preview_preview_pgdata` وعلى شبكة منفصلة. |
| `n8n-local` | مشروع مستقل وبياناته خارج دورة تشغيل المنصة. |

استخدم `node scripts/isolated-test-docker.mjs -- node --test dist/test-integration/<name>.test.js` بعد البناء، أو `node scripts/isolated-test-docker.mjs -- node node_modules/@playwright/test/cli.js test <spec>` بعد بناء الـAPI والواجهة. ينشئ المشغّل قاعدة `lead_operations_test` من الصفر على منفذ loopback يختاره Docker، ويطبّق الترحيلات ويعرض تمرير متغيّرات الاختبار للعملية التابعة فقط. بيانات PostgreSQL في `tmpfs`، وتُزال الحاوية تلقائيًا عند الخروج المعتاد أو الإيقاف المنظّم. إذا قُتلت العملية قسرًا، تحقّق من اسم الحاوية ووسم `lead-operations.disposable-test` وهويتها قبل إيقاف تلك الحاوية وحدها. لا تُستخدم عمليات التنظيف العامة.

## الاختبار المعزول

يشغّل هذا الأمر اختبارات التكامل على خوادم PostgreSQL خاصة ومؤقتة. لا يحتاج إلى Docker، ولا يقرأ `.env`، ولا يتصل بأي قاعدة موجودة.

```powershell
npm run test:isolated
```

لتشغيل ملفات محددة، مرّر جزءًا من اسم الملف. لتغيير عدد الملفات المتزامنة استخدم `--jobs`:

```powershell
npm run test:isolated -- --jobs 4 messaging bank-transfer
```

لسيناريوهات المتصفح، ومعها أي خيارات Playwright:

```powershell
npm run test:e2e:isolated -- conversation.spec.ts
```

لكل ملف تكامل قاعدة مستقلة منسوخة من قالب. يُبنى القالب مرة واحدة لكل نسخة من الترحيلات. تُحفظ السجلات و`summary.json` في `lop-isolated-tests` داخل مجلد الجهاز المؤقت، أو في المسار المحدد في `LOP_TEST_ROOT`. يستخدم المتصفح المنفذ 4100، لذلك لا تشغّل نسختين منه معًا.

يتحقق المشغّل من أن كل الترحيلات مثبتة في القالب قبل استخدامه. إذا ظهرت رسالة عن قالب ناقص فأعد التشغيل: يُبنى القالب من جديد.

يحتاج اختباران في `lead-imports` إلى ClamAV على المنفذ 3310. دونه يفشلان، ولا يعني ذلك خللًا في الاستيراد.

## تعطيل وكيل وتحويل الأعمال النشطة

يفتح Manager ضمن فرعه أو Super Admin في المؤسسة **Users → Disable** من صف الوكيل. تظهر معاينة العمل النشط، ويمكن اختيار Routing أو وكيل بديل أو مراجعة الإدارة. يتحقق الخادم من الأهلية والسعة والدوام عند التطبيق. إذا تعذّر إسناد أي فرصة، تظهر للإدارة في قائمة العمل الذي يحتاج إلى تدخل. تبقى المتابعات دون مالك ضمن قائمة المتابعات المخولة للمدير، وتنتظر المحادثة موظفًا بشريًا. يؤدي حفظ القرار إلى إبطال الجلسات في المعاملة نفسها. تسجل Audit الإجراء `USER_DISABLED` وملخص التحويل، ويسجل Lead وFollow-up وConversation تفاصيل التاريخ كلٌ ضمن نطاقه.

يستخدم أي مستهلك سابق لـ`PATCH /api/users/:id/status` مع `active:false` مراجعة الإدارة تلقائيًا عند غياب خطة. يعني `STAFF_WORKLOAD_CHANGED` استمرار تغيّر العبء بعد محاولات المعاملة المحدودة. أعد فتح معاينة العمل لتحديث الأرقام. تعني `STAFF_DEACTIVATION_SCOPE_CHANGED` أن الدور أو الفرع لم يطابق المعاينة. لا تتطلب معالجة هاتين الحالتين تعديل قاعدة البيانات. يحتفظ سجل التسليم بمحاولات الرسائل السابقة التي فُوضت بالفعل، ويحجب التحضير الجديد لرسالة سابقة للتعطيل عبر `AUTHOR_NO_LONGER_AUTHORIZED`.

## حدود SMTP قبل التشغيل

ضبط `SMTP_ALLOWED_DESTINATIONS` مسؤولية مشغّل بيئة التطبيق، ويفصل اعتماد وجهة الشبكة عن إنشاء الحساب أو تدوير كلمة المرور من داخل المنصة. القيمة قائمة مفصولة بفواصل من `hostname:port` مطابقة تمامًا. المثال الاصطناعي `smtp.relay.example:465` يوضح الصيغة. لا تقبل السياسة wildcard أو عنوان IP في إعدادات الاتصال. تتطلب 465 بوضع TLS مباشر و587 بوضع STARTTLS، وتتحقق من اسم المضيف في شهادة TLS 1.2 أو أحدث.

يرفض النقل كل وجهة عند فراغ القائمة أو تعذّر حل العناوين أو وجود عنوان غير عام في أي إجابة. يتصل العارض بعنوان IP من الرد المتحقق ويطلب شهادة الاسم الموافق عليه. عند رفض وجهة موجودة، راجع سياسة الشبكة وجودة DNS ثم أصلح الإعداد من الواجهة وأعد الفحص. سياسات egress البيئية وTLS مع مزود معتمد تُختبر عند تجهيز بيئة النشر. سجلات النطاقات الخاصة هنا مرجع للمنع التحفظي. [IANA IPv4](https://www.iana.org/assignments/iana-ipv4-special-registry)، [IANA IPv6](https://www.iana.org/assignments/iana-ipv6-special-registry).

شغّل بوابة Browser الشاملة مع الخادم المجمّع من `npm run test:e2e`. يعتمد فحص CSV/Excel على عامل تحليل منفصل يبدأ من `parse-child.js` ضمن مخرجات البناء.

## إعداد الحملة والتصدير

من Campaigns افتح تفاصيل الحملة واختر «إعداد الحملة خطوة بخطوة». يراجع الخادم وسيلة دفع جاهزة ومصرّح بها عند اختيار TEST أو LIVE كمتطلب، ويستمر تفعيل الحملات التي يكون الدفع فيها اختياريًا حسب متطلباتها الأخرى. اختر «العودة إلى إعداد الحملة» بعد إكمال Payment setup أو Automation ثم راجع الموانع قبل التفعيل.

يستخدم CSV وXLSX عامل `worker:exports` نفسه لحفظ manifest التصدير. عند التنزيل تتحقق الخدمة من الجلسة والأعمدة وصفحة الفرص الحالية وتكتب XLSX كأرشيف متدفق. عند قطع التنزيل بسبب الإلغاء أو انتهاء الصلاحية أو صلاحية غُيّرت راجع حالة الطلب ثم أنشئ طلبًا جديدًا بالنطاق الحالي عند الحاجة. لا تُحفظ نسخة أخرى من خلايا الملف على قرص الخادم.

## تعافي بريد الحساب عند فقدان نتيجة SMTP

تعرض صفحة Account email نتيجة `ACCEPTED` بعد قبول الـrelay، و`UNKNOWN` عندما يُفقد دليل النتيجة بعد اعتماد الإرسال. يمكن للمخوّل إعادة محاولة فشل مؤكد بعد إصلاح الاتصال، إذا بقي الرمز صالحًا. إذا كانت النتيجة `UNKNOWN`، افحص الاتصال مجددًا عند ظهور Warning، ثم استخدم «إعادة الدعوة» من Users أو مسار استعادة كلمة المرور المصرّح به. يصدر هذا المسار رابطًا جديدًا ويبطل السابق. قد تعيد الاستعادة استجابة الطلب الحديث خلال نافذة الدقيقتين المعتادة.

يحفظ `identity_email_attempt` محاولة مفوّضة واحدة قيد التنفيذ لكل طلب. تستعيد دورة العامل حجزًا منتهيًا بقي في `CLAIMED` ضمن ميزانية المحاولات. تحفظ دورة الاستعادة `UNKNOWN` إذا انتهت المهلة بعد `DISPATCHING`، بما فيها حالة عطل حفظ نتيجة SMTP. يحتفظ كل من المحاولة والرابط السابق بسجله عند التعافي. عند ترقية 269، تُحجب المهام القديمة الجارية أو المسجلة بفشل تسليم عام عن الإعادة لحين إصدار رابط مخوّل جديد. افصل تشغيل العامل القديم عن الترحيل قبل بدء العامل الجديد.

## تحقق الهوية خلف شبكة النشر

شمل القبول المحلي حدود bootstrap/login/forgot/reset/accept-invitation وعزل محاولات عميلين اصطناعيين. اختبر في النشر trusted proxy hops وعناوين العملاء الفعلية ورفض رؤوس forwarding المباشرة. يلزم إثبات حد موحّد على المسارات الحساسة عند تشغيل أكثر من نسخة، بقياس حد المرور عبر النسخ وإعادة التشغيل، ومراقبة 429 دون تسجيل معرّفات أو رموز حساسة.

## مسودات Human Copilot

يفتح الموظف المتحكّم بالمحادثة المفتوحة «مسودات Copilot» ويختار السؤال التالي أو مسودة متابعة. تأتي الأسئلة من إعداد التأهيل والحقول المتاحة للموظف. بعد المراجعة، ينقل زر «استخدمها في محرّر الرسالة» المسودة الحالية إلى محرّر نص فارغ. إذا تغيّرت الإجابات أو إعداد التأهيل، راجع المسودة الجديدة قبل نقلها. يظل الإرسال خاضعًا للزر البشري وسياسة الرسائل، وتعمل الأداتان محليًا من بيانات المنصة.

يعرض «اقترح ردًا» إجابة من FAQ واحدة عندما يطابقها أحدث سؤال نصّي في المحادثة. تظهر نسخة المعرفة المنشورة بجانب المسودة. يعيد المحرّر فحص أحدث سؤال والنسخة المنشورة قبل النسخ ويطلب مراجعة جديدة عند تغيّر المصدر.

يعرض «تفسير المحادثة» النية المحتملة بجانب مقتطفات العميل وحقائق المنصة. لاقتراح صياغة بديلة، اكتب في محرّر الرسائل واضغط «أعد صياغة المسودة»، ثم راجع الناتج واختر «استخدم الصياغة الجديدة». يرسل المسار النص المحجوب وحده إلى المزوّد المحاكَى ويعيد الأرقام والروابط من المسودة الأصلية. سجل Audit يتضمن هوية العملية ونتيجتها، ويظل النص في المحرّر فقط.

## مساعد العمليات

اختر الحملة والفترة في «مساعد العمليات». يعرض سؤال أداء الحملة شرحًا مبنيًا على أعداد Analytics مع فصل تواصل الموظفين عن AI. يعرض سؤال الأسئلة والاعتراضات المتكررة تحليلًا لأحدث 40 رسالة واردة مؤهّلة من الفرص المتاحة للمستخدم. تبيّن النتيجة حجم العينة وتفتح الفرص المصرّح بها من كل موضوع.

تتطلب المهمة ملف `ANALYSIS` نشطًا ترثه الحملة أو تعيّنه صراحة من إعداد AI. يستبعد الخادم المقتطفات الحساسة ويحجب الروابط والبريد والأرقام من مدخلات التحليل. اختُبر المسار عبر HTTP mocks على قاعدة `lead_operations_test` المعزولة. يبقى نقل البيانات إلى AI الحي معطّلًا.

## لوحة العمل

افتح «لوحة العمل» لعرض فرص نطاقك الحالية والمحادثات التي تحتاج موظفًا والمتابعات التالية. اضغط اسم الفرصة لفتح سجلها. يعرض المسؤول العام توزيع الفرص على الفروع، ويعرض المدير عبء الوكلاء والفرص غير المسندة في فرعه. يرى الوكيل العمل الموجود ضمن إسناده الحالي.

تستخدم اللوحة توقيت الفرع في عدّ الإسناد والاستحقاق اليومي، وتستخدم UTC لملخص المؤسسة. تبقى المدفوعات والتسجيلات منفصلة حسب وضع السجل المالي. استخدم «عرض التحليلات والأداء» للفترة وتقارير التحويل والإيراد والأداء البشري. تربط اللوحة قوائم العمل المختصرة بمسارات المتابعات والإشعارات والتكاملات المصرح بها.

## إدارة Integrations

يفتح Super Admin أو Manager «التكاملات» ويحدد نوع الاتصال. يرى Super Admin اتصالات المؤسسة وفروعها، ويدير Manager اتصالات فرعه. تظهر الاتصالات المشتركة للتشغيل في واجهات الربط المصرّح بها للفرع. يعرض «فتح الإعدادات» الاتصال المحدد لإدارته، وتفتح «إضافة اتصال» واجهة الإعداد المناسبة للنوع المختار. استخدم «عرض السجل» للأحداث الإدارية وتفاصيل واجهة المزوّد للتشخيص.

تعتمد حالة الصحة على آخر نتيجة مسجلة للاتصال. يظهر وقت المزامنة عند وجود سجل مزامنة ناجح لـMeta أو كتالوج Messaging. يختبر SMTP الاتصال والمصادقة، وتتحقق اختبارات التسليم والدفع عبر إجراءات المزوّد الخاصة بها.

## نسخ PostgreSQL واستعادتها

1. خذ نسخة بصيغة custom من قاعدة النطاق المقصود باستخدام `pg_dump --format=custom --no-owner --no-acl --file`. احتفظ بأرشيف القاعدة ونسخة التخزين الخاص المتوافقة معه ومراجع مفاتيح التشفير ضمن سياسة النسخ للنطاق نفسه.
2. أنشئ قاعدة وجهة فارغة في بيئة معزولة. استعد الأرشيف باستخدام `pg_restore --exit-on-error --single-transaction --no-owner --no-acl --dbname` وحدد قاعدة الوجهة. تطبّق هذه الطريقة القيود أثناء الاستعادة، وتلغي المعاملة عند تعذر تحميل سجل.
3. تحقق من تطابق سجل migrations، وأعداد السجلات وبصماتها، وروابط المصدر والفرص والمحادثات والمدفوعات والتسجيلات. شغّل API على قاعدة الوجهة وحدها وتحقق من readiness، وقراءة السجلات للمستخدم المخوّل، ورفض وصول مستخدم خارج النطاق. تحقق من سلامة المرفقات عند استعادة التخزين الخاص قبل استئناف العمال أو التكاملات.

لأرشيف عند migration 247، استعد `--section=pre-data` أولًا. طبّق `248_restore_constraint_search_path.sql` على schema الوجهة باستخدام `psql --single-transaction --set ON_ERROR_STOP=1 --file`. استعد بعدها باستخدام `pg_restore --section=data --section=post-data --exit-on-error --single-transaction` إلى الوجهة نفسها، ثم شغّل migration runner لتسجيل 248. ثبّتت migration مسار البحث لدوال CHECK التي تستدعي دوال التطبيق، حتى تعمل مع مسار البحث الفارغ الذي يستخدمه `pg_restore`.

في تمرين 2026-11-23، استُعيدت نسخة PostgreSQL اصطناعية بحجم 4.0 MB في 1.3 ثانية على Docker المحلي. تطابقت البصمات في 27 جدولًا وسجل migrations حتى 248. قُبلت مسودات المعرفة الثلاث بمسار البحث الفارغ مع بقاء قيد مسودات المعرفة صالحًا. قرأ الوكيل المخوّل الدفع والتسجيل وAnalytics من النسخة المستعادة، ورفض التطبيق الوكيل غير المسند. نجحت أيضًا استعادة أرشيف 247 بالطريقة المرحلية.

شمل التمرين نسخة مشتركة من قاعدة معزولة وملف Knowledge خاص فحصه ClamAV المحلي. تطابقت بصمة SHA-256 للملف مع السجل، ونجح تنزيله للمدير المخوّل مع `Cache-Control: private, no-store`، ورُفض الطلب من Agent. تغطي الأدلة PostgreSQL وLocal Storage في بيئة اصطناعية. يبقى تمرين S3 ومفاتيح بيئة التشغيل ضمن بوابات التحقق عند توفرها.

اختبرنا إقلاع خادم API المجمّع على loopback مع `NODE_ENV=production` وقاعدة الاستعادة الاصطناعية وOrigin تجريبي. نجحت liveness وreadiness وتسجيل الدخول وقراءة الجلسة، وحمل Cookie علامتي `Secure` و`HttpOnly`. رفض الخادم Origin مختلفًا وطلب قراءة دون جلسة. يبقى اختبار TLS وreverse proxy والبنية التحتية الفعلية ضمن بوابة البيئة المستهدفة.

## تغيير دور الموظف وفرعه

بعد migration 233، يختار Super Admin «الدور والفرع» بجانب الموظف في «المستخدمون». يحدد Manager أو Agent وفرعًا نشطًا ويدخل سبب التغيير. عند وجود عمل معلق باسم الموظف، أعد إسناد الفرص والمتابعات المفتوحة وسلّم التحكم في المحادثات النشطة ثم أعد المحاولة. بعد الحفظ يسجل الموظف دخوله مجددًا. راجع عضوياته وساعات عمله في نطاقه الجديد حسب الحاجة. يعرض سجل الإعداد الدور والفرع قبل التعديل وبعده.

## نقل Lead بين الفروع

يفتح Super Admin تفاصيل الفرصة ويختار «نقل إلى فرع آخر». يحدد الفرع والحملة الفعّالة والوكيل عند الحاجة، ثم يسجل السبب. تعرض التفاصيل سجل النقل. عند تعارض النسخة، حدّث التفاصيل وأعد تقييم الوجهة. أكمل أي مراجعة بشرية مفتوحة من «تحتاج إلى انتباه»، وانتظر حسم الإرسال الجاري من طابور الرسائل.

إذا ظهر منع بسبب الدفع، راجع الطلب في الفرع الأصلي حتى تثبت التسوية أو انتهاء جلسة الدفع من المصدر المعتمد. يستمر المنع عند `UNKNOWN` أو الإلغاء غير المؤكّد. بعد النقل تظهر للمسؤول العام فقط علامة سجل الفرع الأصلي في المحادثات وطلبات الدفع. يمكنه مراجعة السجل دون متابعة المحادثة أو تقديم طلب الدفع منه. افتح محادثة تشغيلية جديدة وفق إعداد مرسل الفرع والحملة الوجهة. راجع الوارد المرتبط بمرجع سابق من حساب Super Admin في «تحتاج إلى انتباه».

## المنطقة الزمنية للفرع

بعد migration 230، افتح «الفروع» ثم «إعداد ساعات العمل» للفرع المخوّل. أدخل اسم منطقة زمنية معتمدًا مثل `Asia/Damascus` وسبب التغيير واحفظه. تظهر المنطقة الحالية في الجدول ومحرّر ساعات العمل، ويعرض سجل المنطقة القيمتين والسبب ووقت التغيير. عند تعارض النسخة حدّث الإعداد وراجع القيمة الحالية قبل الحفظ.

يُستخدم التغيير عند حساب ساعات العمل ونوافذ الإرسال اللاحقة. تبقى مواعيد الاستحقاق التي حُفظت مسبقًا نقاطًا زمنية مطلقة كما سُجلت.

## ملف Agent والسعة

بعد migration 231، افتح «المستخدمون» ثم «ملف الوكيل» بجانب Agent في النطاق المخوّل. يعرض الملف حالة الحساب وعدد الفرص المفتوحة المسندة إليه. لتعديل الاسم أو السعة الافتراضية أدخل سببًا واحفظ. تعني السعة الفارغة عدم وجود حد افتراضي. تمنع القيمة صفر الإسناد التلقائي حين تطبق الحملة السعة الافتراضية. يعرض سجل الملف القيم السابقة والجديدة وسبب التغيير.

## طلب استعادة الحساب من إدارة المستخدمين

يختار Super Admin «إرسال رابط استعادة كلمة المرور» بجانب حساب موظف نشط ويكتب سبب الطلب. يذهب الرابط إلى البريد المسجّل عبر اتصال Identity Email بعد التحقق من الاتصال. تظهر حالة المهمة في تسليم بريد الحسابات. يعاد استخدام طلب الدقيقتين الأخيرتين ما دام رمزه صالحًا. عند استعمال الرابط تُستبدل كلمة المرور وتُبطل جلسات الحساب السابقة.

## إعداد اتصال Generic Webhook

بعد migration 227، افتح «مصادر Webhook» بحساب Super Admin أو Manager. اختر فرعًا نشطًا وأنشئ اتصالًا مع سبب التغيير. احفظ سر التوقيع من شاشة الإصدار في مخزن آمن، وانسخ رابط الاختبار. استخدم «إرسال اختبار موقّع» لإرسال UUID اصطناعيًا من المتصفح، أو طبّق بروتوكول التوقيع المعروض في تفاصيل الاتصال. الترويسات هي `X-Source-Timestamp` بالثواني منذ Unix و`X-Source-Signature` بصيغة `v1=<hex>`. يحسب HMAC-SHA256 بمفتاح hex مفكوك الترميز، فوق `lead-operations.generic-source:test:v1` ثم معرّف الاتصال ثم قيمة الوقت ثم bytes الـJSON كما أُرسلت، ويفصل LF بين المكوّنات. استخدم UUID جديدًا للطلب الجديد. عند إعادة محاولة الاختبار نفسه، أعد إرسال الجسم نفسه موقّعًا بطابع وقت حديث ومفتاح الإصدار نفسه.

تعني «تم التحقق من التوقيع» قبول عيّنة موقّعة بالمفتاح الحالي. راجع النسخة وأحداث الاختبار في السجل. يبطل تغيير السر المفتاح السابق ويعيد الاتصال إلى انتظار اختبار جديد. يتطلب التدوير والتعطيل سببًا ونسخة حالية ويحفظان السجل. عنوان الاختبار يقبل جسمًا اصطناعيًا يحوي `testId` فقط. استقبال Lead مرتبط بمرحلة تعيين الحقول ونشرها.

بعد migrations 228–229 واختبار التوقيع، أدخل مفاتيح الحقول في «حقول Webhook» واحفظ المخطط. اختر `GENERIC_SOURCE` في إعداد الحملة واربط مخطط الاتصال المؤهل ضمن الفرع. افتح `Field Mapping` لمعاينة عيّنة ونشر التعيين، ثم فعّل الحملة. يتطلب تعديل المخطط نشر التعيين من جديد. بعد تدوير السر، أعد اختبار الإصدار الحالي واحفظ المخطط وجدّد نسخة الربط قبل إعادة النشر.

يظهر عنوان استقبال Lead وعينة الجسم في تفاصيل الاتصال. استخدم `POST` مع `eventId` بصيغة UUID و`fields` من مفاتيح المخطط وقيم نصية أو قوائم نصية. استخدم بادئة HMAC `lead-operations.generic-source:intake:v1` والترويسات وطريقة التوقيع نفسها. يعيد الاستقبال `202` للحدث الجديد و`200` عند تكرار UUID والجسم نفسه ضمن نسخة السر الحالية. استخدم عنوان HTTPS عند تشغيل الاستقبال خارج localhost بعد اعتماد بيئة النشر.

شغّل `npm run worker:sources` لمتابعة تقييم التعيين وإنشاء الفرص من الطابور. تعرض «مراجعة بيانات المصدر» في الحملة الانتقالات والسجل وLead المنشأة. عند تغير الإعداد أثناء الانتظار، أصلح الربط أو التعيين للحملة الأصلية واختر «إعادة معالجة المصدر» بسبب موثّق. يجب أن يظل الربط والفرع الأصليان صالحين. تمت تجربة هذا المسار ببيانات اصطناعية محلية.

## تعريف Conversion ضمن الحملة

في إعدادات حملة غير مفعّلة، اختر «قيمة حقل في الحملة» ضمن تعريف التحويل، ثم اختر الحقل وقيمته المعتمدة. يمكن اختيار Campaign Status من الخيارات المتاحة للحقل. بعد الحفظ، يعرض قسم Analytics نسبة التحويل للفرص التي يمكن للمستخدم قراءة تعريف حملتها الحالي، ويفتح عدّاد الفرص المحوّلة النتائج المطابقة.

## البحث في سجل التدقيق

بعد تطبيق migration 225، افتح «سجل التدقيق» بحساب Super Admin أو Manager. يحدد المدير الإجراء أو معرّف السجل أو الفترة ضمن فرعه. يستطيع Super Admin اختيار فرع أو عرض أحداث المؤسسة. تُفسَّر فترة التصفية حسب UTC، ويعرض زر «أحداث أقدم» الصفحة التالية. تفاصيل النشاط التشغيلي متاحة أيضًا من صفحة المورد وفق صلاحياته الحالية.

## تشغيل إشعارات الموظفين عبر Messaging

بعد migrations 202–206، اضبط رقم الموظف وموافقته، ثم خصص مرسلًا مستقلًا واربط قالبًا معتمدًا بلغة الحدث من «الإشعارات». يشغل `npm run worker:notifications` تجهيز المستلمين ومراقبة المهلات. يبقى نقل Messaging الحي مغلقًا افتراضيًا. مفتاح النشر `STAFF_MESSAGING_TRANSPORT_ENABLED=1` مخصص لبيئة حصلت على الموافقات واعتمادات المزود الموثقة. يظل مغلقًا في التطوير والاختبار، وتستخدم اختبارات Edge adapter وهميًا.

من «نشاط Messaging الداخلي» يستطيع صاحب الحساب رؤية الحالة والسجل حسب صلاحية الحدث الحالية. عند رفض حد المعدّل يتبع العامل مهلة المزود ضمن حدود التشغيل وينهي العمل بعد المحاولة الثالثة. عند UNKNOWN تحقق من المعالجة لدى المزوّد قبل أي قرار تشغيلي. [عقد القناة](internal-messaging-notifications.md)

## تنبيهات Lead Needs Attention — migration 200

يتولى `npm run worker:notifications` نشر أحداث Lead الجديدة إلى مركز الإشعارات مع تنبيهات Conversation وFollow-up. يعرض تنبيه Lead سبب المراجعة وحالته الراهنة أو التاريخية. يفتح المستخدم المخوّل الـLead لمعالجة سبب المراجعة، ويستطيع ضبط تفضيله الفردي من المركز.

بعد migration 223، اختر «طلب مراجعة بشرية» عند اعتماد قاعدة Automation. يشغّل `npm run worker:automation` القاعدة، وينشر عامل الإشعارات طلب المراجعة. افتح الفرصة من التنبيه، وأدخل ملاحظة في «مراجعة بشرية طلبتها الأتمتة»، ثم اختر «إتمام المراجعة». تظهر الملاحظة في نشاط الفرصة ويتحوّل التنبيه إلى السجل التاريخي. يستطيع المالك الحالي أو مدير الفرع أو Super Admin إتمام الطلب.

إذا استنفد تنبيه Lead فرص التجهيز الخمس، تظهر حالته في «تنبيهات فرص تعذّر تجهيزها» للمدير ضمن نطاقه. بعد معالجة السبب، اختر «إعادة تجهيز التنبيه». يفحص الطلب صلاحية الجلسة الحالية والنطاق والنسخة، ويحفظ أثر Audit.

## تشغيل إشعارات Email — migrations 198–199

بعد تطبيق migrations حتى199 شغّل `npm run worker:email-notifications` كخدمة مستقلة. يدير فريق التشغيل الاتصال والربط واللغة من «البريد التشغيلي» و«الإشعارات». يبدأ العامل بتجهيز المستلمين فقط. مفتاح النشر `EMAIL_NOTIFICATION_SMTP_ENABLED=1` يفتح مسار النقل بعد الموافقة على تشغيل SMTP الحي والتحقق من إعداد المزود. اترك المفتاح غير مفعّل في التطوير والاختبار المحليين. يستخدم Browser E2E مزودًا اصطناعيًا عبر test harness مستقل.

خيارات السعة هي `EMAIL_NOTIFICATION_WORKER_BATCH` (افتراضي 25، نطاق 1–100) و`EMAIL_NOTIFICATION_WORKER_POLL_MS` (افتراضي 2000، نطاق 250–60000ms). يستخدم فحص التشغيل `EMAIL_NOTIFICATION_WORKER_ONCE=1` على قاعدة test المحلية. يسجل العامل إخفاقات المعالجة في سجل التشغيل دون تفاصيل SMTP أو بيانات الاعتماد. تُظهر قائمة البريد الحالة والسجل بعد تحديثها. عند توقف التحضير بعد خمس حالات فشل، أصلح السبب ثم اختر «إعادة التجهيز» إن كنت مخوّلًا. عند UNKNOWN تحقّق من نتيجة المحاولة لدى المزود. ACCEPTED تعني أن المزوّد قبل الرسالة للمعالجة. [العقد](operational-email.md)

## إعداد قناة إشعارات البريد — Native197

بعد migrations001–197، افتح «الإشعارات» لإعداد Email. يختار Manager حساب SMTP تشغيليًا لفرعه بعد فحصه من «البريد التشغيلي»، ثم يحفظ ربط القناة وتفعيله مع سبب. يختار Super Admin أيضًا حساب Organization لفرع محدد صراحةً؛ يستطيع Manager تعطيل ذلك الربط، ولا يعيد تفعيله دون Super Admin. لا تصل settings/credentials للمؤسسة إلى Manager أو Agent عبر هذه الشاشة.

كل مستخدم يختار opt-in لكل Event ولغة الإرسال إلى عنوان حسابه؛ الافتراضي معطل. إعدادات IN_APP مستقلة. صياغة Email قابلة للإدارة بحسب الصلاحيات مع Preview وdefault fallback والسجل. لا تستعمل بيانات عملاء أو credentials في preview/wording. الحفظ لا يرسل بريدًا؛ هذه المرحلة لا تشغّل outbox أو worker تسليم. لا يعتبر نجاح auth probe إثباتًا لوصول Email.

عند version conflict حدّث الإعداد بدل فرض overwrite؛ وعند تعطيل Branch أوConnection أوقف التفعيل أو صحح السبب عبر إعداداته المصرح بها. SQL لا تستعمل لتزوير الحالة أو حذف التاريخ. rollback preflight واختبارات PG/Browser/Unit وmigrations recheck موثقة في [التقدم](codex-progress.md)؛ Live SMTP ما زال Pending External Credential/Approval.

## إعداد البريد التشغيلي — Native196

طبّق migrations المعتادة حتى196 قبل تشغيل النسخة التي تعرض «البريد التشغيلي». Native001–196 مطبقة وثابتة في development/test؛ لا reset أو تعديل لملفاتها. هذه دورة إدارة اتصال مستقلة عن إعداد بريد الحسابات، ولا تشغّل notification delivery أو worker بريد جديدة. [العقد والصلاحيات والحالة](operational-email.md).

أنشئ credential مخصصة لدى مزود SMTP، ثم أدخلها من الواجهة ضمن Organization بواسطة Super Admin أو Branch بواسطة Manager المصرح له. لا تعدل server/env/DB لتسجيل حساب. بعد الحفظ تظهر NOT_CONFIGURED؛ نفّذ الفحص الصريح. تعني CONNECTED نجاح connectivity/authentication فقط؛ ولا تثبت From address أو وصول الرسالة. تُفرض certificate validation وDirect TLS أو STARTTLS الإلزامي. لم تُستخدم credentials حقيقية أو live verification في هذه الجلسة.

عند EMAIL_VERIFICATION_FAILED راجع host/port/TLS/credentials عند المزود، ثم عدّلها من الواجهة مع reason/version؛ لا تظهر raw provider response أو password في UI/history. عند SUPERSEDED حدّث الإعداد الحالي ولا تعتمد النتيجة القديمة. حد RUNNING الزمني 60s؛ وإعادة الفحص صريحة وبحد5طلبات/15min حسب rate scope الحالية. لا تستخدم SQL لتغيير CONNECTED أو حذف probe/revision. يحفظ التعطيل التاريخ ويوقف الفحص؛ وتحتاج إعادة التشغيل إلى حفظ الإعداد ثم فحص جديد. يمكن تعطيل اتصال فرع غير نشط، ويُمنع تشغيله ما دام الفرع معطلًا.

قوائم API والسجل محدودة وتدعم pagination. تعرض الواجهة safe errors وempty/loading وحالة Mock/Live pending؛ لا تضع credentials في URL أو logs. لا تثبت اختبارات SMTP adapter mocks وPostgreSQL/Browser المحلية live TLS أو delivery. التالي channel preferences/templates وdurable current-recipient delivery؛ [بوابة التحقق](codex-progress.md) هي المرجع، ولا يعلن اكتمال Email/Notifications بمجرد setup.

## Google Export delivery والتعافي الآمن — Native195

Native001–195 مطبقة وثابتة في development/test؛شغّل مسار migrations المعتاد قبل النسخة الجديدة دون reset أوتعديل migrations مطبقة. التصحيحات SQL التالية forward196+. لم تتغير أعدادLead/Contact/Payment/Enrollment/SourceSubmission عند recheck. لا إعادة Preview أوحذف بيانات أوvolumes؛PostgreSQL وClamAV للتطوير والاختبارات محفوظتان.

أصبح npm run worker:google-exports يعالج private preparation ثم delivery المعتمدة في كل cycle،وليس التجهيز فقط. GOOGLE_EXPORT_BATCH افتراضي2(1–20)،وGOOGLE_EXPORT_POLL_MS افتراضي2000(250–60000)،وGOOGLE_EXPORT_ONCE=1 لدورة محدودة. كل delivery تحتاج موافقة نقل مستقلة من واجهة المالك بعد فتح المصدر والمعاينة ومراجعة الهدف. setup/consent/Picker/grants/approval/recovery داخل UI؛لا SQL أوCLI للمستخدم التشغيلي ولا token يدوي لتشغيل adapter.

WAITING قبل محاولة الكتابة،SENDING تحت lease،VERIFYING/READING ليستا نجاحًا،وDONE بعد matching independent typed reads. عند UNKNOWN لا تعِد النقل ولا تُنشئ بديلًا لمجرد فقد الرد؛افتح طلبك الحالي واستخدم reconciliation بSession حقيقية وسبب. بعد attempt الاستعادة قراءة فقط لنفس الوجهة. عند read DEAD_LETTER أصلح health/authorization الحالية ثمrecover من الواجهة؛لا تصفيرfailures/attempt يدويًا. عند TARGET_EXISTS أوتغير Fields/source/availability قبل attempt راجع السبب واختر مصدرًا/وجهة جديدة صراحة عند اللزوم،دونoverwrite. Cancel متاحة قبل attempt فقط؛حذف المعاينة أوexpiry لا يحذفان worksheet خارجية.

عند OAuth UNKNOWN/SUPERSEDED ابدأ consent جديدة من Connection الحالية ثمrecover؛لا تعاودrefresh token مجهولة النتيجة ولا تضبط CONNECTED يدويًا. سحب current scope يحجب private details/rows/history ويوقف المعالجة؛logout وحده لا ينشئ جلسة بديلة للعامل. بعد source expiry استخدم مصدرًا وموافقة جديدة عند الحاجة مع مراجعة الأثر الخارجي القديم،ولا تعتبرالقديم ملغى.

للمراقبة تابع current delivery state/errorCode/verifiedRows/attempted/history من UI،وstructured events google_export_worker_started وgoogle_export_cycle_failed دون raw tokens/cells. lease60s؛crash بعد write لا يؤدي replay. نتائجالبوابة في [التقدم](codex-progress.md). الاختبارات synthetic HTTP/SDK mocks فقط؛**Live Verification Pending External Credential/Approval**،ولا تفعيل تكامل حي أوProduction deployment هنا.

## مرحلة التجهيز المحفوظة — Native194 (تستكملها195 أعلاه)

طبّق migrations حتى194 قبل Backend الجديد باستخدام مسار migrations المعتاد دون reset. Native194 مطبقة بالفعل في development/test لهذه checkpoint؛لا تعدّل ملفها أو ملفات001–193. لا تُعد تهيئة قواعد البيانات أو preview القديمة. تفاصيل البوابة المحلية في[التقدم](codex-progress.md).

في194 كان `npm run worker:google-exports` يجهز المعاينات الخاصة فقط؛العقد الحالي195 أعلاه يشمل delivery المعتمدة. يضبط التشغيل التقني `GOOGLE_EXPORT_BATCH` (افتراضي2،من1 إلى20)،و`GOOGLE_EXPORT_POLL_MS` (افتراضي2000،من250 إلى60000)،و`GOOGLE_EXPORT_ONCE=1` لدورة محدودة. `GOOGLE_EXPORT_TTL_SECONDS` بين5 و86400،ولا يمكنه تجاوز expiry المصدر. لا يحتاج المشغّل إلى CLI لإعداد Connection/Spreadsheet؛هذه اختيارات إدارية من الواجهة القائمة. مرحلة preparation وحدها لا تستدعي Google؛مرحلة delivery195 تستدعي adapter بعد موافقة مستقلة.

افتح CSV Export مكتملة واختر وجهة متاحة،ثم راجع المعاينة الخاصة. عند NEEDS_ATTENTION راجع current source/Fields/Lead access/resource availability؛تغيير النطاق أو تعريف الحقول يتطلب مصدرًا جديدًا. عند DEAD_LETTER أصلح السبب التشغيلي واستخدم recovery من الواجهة بجلسة حقيقية وسبب وversion حاليين. عند فقد ACK أعد الطلب نفسه قبل إنشاء intent جديدة. عند سحب المورد تصبح التفاصيل الخاصة ممنوعة،ويبقى حذف المعاينة من القائمة ممكنًا بمالكها الحالي؛لا تستخدم SQL لتجاوز guards. cancel/expiry يطهران raw cells فقط مع إبقاء التاريخ.

هذه حدود194 التاريخية؛أضافت195 زر نقل وprovider worker وExport RUNTIME كماسبق. لا تشغّل HTTP adapter يدويًا بcredentials ولا تدّع نجاح Export حي. يلزم native dispatch/confirmation/reconciliation وUI واختبارات مستقلة للمرحلة التالية قبل baseline. **Live Verification Pending External Credential/Approval**؛لا تكامل حي أوProduction deployment.

## Google Export: بروتوكول HTTP وcapture retention — Native193

طبقة projection وnew worksheet HTTP adapter اجتازت بوابة193:208Unit/158fullPG/74Browser Regression وBackend/Web build/typecheck. أضافت194 التجهيز الخاص ثم195 delivery كماسبق. الاختبارات تستخدمsynthetic HTTP mocks فقط. لا تشغّلadapter يدويًا بcredentials،ولا تفعّل تكاملًا حيًا. Native193 مطبقةdevelopment/test بعدrollback preflight لإصلاحcapture retention: statement_timestamp للطلبات الجديدة وLEGACY_CLOCK للعقدالقديم؛لا تغييرexpiry تاريخية أوbusiness/deployment setting. ملفات001–194 المطبقة ثابتة. التاليNative195 durable delivery/runtime/confirmation/reconciliation وUI/PG+Browser قبلbaseline كاملة. [العقد](google-sheets.md) و[الحالة المثبتة](codex-progress.md).

## Google range إلىImport — Native190–192

190–192 مطبقةdevelopment/test؛البوابة مستقرة:204Unit/156fullPG/74fullBrowser وBackend/Web build/typecheck؛[الأدلة](codex-progress.md). لا تشغّلAPI/workers الجديدةقبلتطبيقكلmigrations المطلوبةدفعةًبالترتيب. لا تُعدّلmigration مطبقةأوتُشغّلgenerators .local القديمةعليها. افتحcapture READY خاصةبك،أدخلreason ثم«تحضير Google للمراجعة والاستيراد». تأكدأنأولصف محدد هوعناوين؛تنسخالبقية إلىمراجعةخاصة بنفسexpiry. عندlost ACK أعدطلبالتحضيرنفسه؛لاUUID جديدة. إنحُضّرتسابقًا،استخدم«فتح مراجعة استيراد Google» أومدخلهافيقائمةImport.

راجعorigin banner والإحداثياتالأصلية،ثمMap columns وtyped validation وselected worksheet review. `worker:imports` الحاليةتعالجwhole-dataset review ثمintake؛لاworker أوcredentials Google إضافيةللمرحلةالداخلية بعدcapture. عالجالصفوفغيرالصالحةوالتكرار،فعّلCampaign وفقreadiness،ثموافقصراحةعلىdataset وابدأالاستيرادمنreceipt. راقبcounts/rows/history/recovery وافتحLead origin؛تظهرIMPORT_GOOGLE_SHEETS وAPPROVED_IMPORT. Google formatting المحليةغيرالقابلةللتحويللا تُخمّن؛تظهرvalidation errors للمراجعة.

raw المصدر وMapping/approval تحتاجcurrent Source access وretention. سحبالإتاحةيمسحالبياناتالمعروضةبعدdenial،ولايمنعالمالك المخوّلمنحذفالمدخل الخاص. الإلغاء/purge لايحذفapproved source originals أوLead محفوظة،والـworker يعيدcurrent account/scope/Field rules بعدapproval دونجلسةتاريخية. لاادعاءpaid/consent/receipt منcell يؤكدPayment أوEnrollment أوconsent. HTTP/SDK mocks فقط فيالتطوير؛**Live Verification Pending External Credential/Approval**. Export إلىGoogle لمتُنفّذبهذهالشريحة.

## التقاط نطاق Google خاص — Native189

بعدbuild وmigrations001–189: من«ملفاتGoogle المتاحةللحملة» اخترCampaign وresource وورقةGRID،ثمحددstart row/column وrow/column count وlabel/reason. إحداثياتالواجهة تبدأمن1،وsheet ID قدتكون0. راجعالطلبثموافق؛هذهالعمليةتقرأsnapshot مؤقتةخاصةولا تُدخلLeads. عندفقدACK استعملإعادةالطلب نفسه؛تحتفظالواجهةبالـUUID والنيةعبرتغييراللغةحتىتعرفالنتيجة أوتتخلىعنإعادةالطلب صراحة.

خدمةالبنيةالتحتيةالمخصصةبعدbuild: `npm run worker:google` باستخدامDATABASE_URL الصحيحة ومفتاحالتشفيرالحالي. لايلزمbusiness credentials فيenv؛Connection/OAuth/Picker/resource grants تُعدمنالواجهة. GOOGLE_CAPTURE_BATCH افتراضي2(max20)،وGOOGLE_CAPTURE_POLL_MS افتراضي2000(min250/max60000)،وGOOGLE_CAPTURE_ONCE=1 لدورةمحدودة. GOOGLE_CAPTURE_TTL_SECONDS افتراضي86400،ولايتجاوز24ساعة؛خفضهإلى5ثوانٍ مخصصلاختباراتexpiry. API وحدها لاتشغلالعامل. لا يُشغّلworker علىبياناتالتطويرتلقائيًا فياختباراتالجلسة؛الإعداداتالحيةتحتاجالموافقاتالمستقلة.

حدّثقائمةلقطاتGoogle ثمحالةالعملية؛READY تتيحpreview خاصةبصفحات25 فقطلمالكهاالمخوّلحاليًا. البياناتتحذفبالإلغاءأوبانتهاءretention؛التاريخوالـAudit يبقيان. expired raw تُمنعفورًابساعةDB حتىقبلدورةpurge. cancel مفيدلإيقافعمليةجزئيةوحذفصفوفها،ولايلغيآثارGoogle grant. المصدرقديتغيربيندفعاتالقراءة؛لاrevision snapshot ذريةأومزامنةمستمرة.

NEEDS_ATTENTION/DEAD_LETTER: أصلحcurrent resource/connection/availability ثمrefresh الحالةواستعدبـversion/reason. conflict409 تحتاجقراءةأحدثحالة. تغييرConnection/resource version يحتاجطلبالتقاطجديد. UNKNOWN فيتجديدOAuth تعنيلاreplay؛Super Admin أوManager المخوّلـConnection تبدأconsent جديدةمنواجهةالاتصال،ثممالكjob يستعيدهاصراحةمنجلسةحقيقيةحالية. job لاتحتاججلسةSA مستعارة،ولايعادإنشاءجلسةمنتهيةللعامل. أخطاءprovider تظهرcodes آمنة؛لارمزسريأومحتوىخلايافيlogs/Audit. راجع[العقدوالحدود](google-sheets.md) وprogress للأدلة؛Mock Verified فقط،والـLive pending.

## إتاحة Google resources للفروع — Native188

بعدbuild وmigrations001–188،تفتح Super Admin ملفOrganization المتحقق منmetadata فيه منGoogle Connection →«عرض أوراق الملف وتاريخه»→«إتاحة ملف Google للفروع». اخترBranch منcatalog المرقمة،وفعّل أوألغِ السماح معreason واحفظ. version conflict409 تحتاجrefresh ومراجعةlatest grant/history؛ لاforce overwrite. سحب الإتاحة يبقى ممكنًا حتى بعد تعطيلBranch/Connection/resource ويحفظ التاريخ. grant active لا تعنيconnection healthy؛ تعطيل الاتصال أوالمورد يمنع الاستخدام الفعلي حتى استعادة الجاهزية.

Manager تفتح «ملفات Google المتاحة للحملة» داخل«اتصالات Google Sheets»،وتختار Campaign من نطاق فرعها ثم ملفًا لعرضworksheet pages. لا يلزم إعدادOrganization OAuth أومعرفةcredential. لا تظهر الملفات غير المتاحة أوالخاصة بفرع آخر؛ Branch-owned resources تعتمدscope الخاصة بها. سحب الإتاحة يمنع القراءة التالية،والواجهة تمسحmetadata القديمة عندdenial. لاcells/import/export effects بهذه الخطوة؛ نقل بياناتSheets يحتاجsnapshot/approval/jobs التالية. لاكتابةDB/CLI أوcredentials حية للتشغيل التجريبي؛ HTTP/SDK mocks فقط.

## اختيار Spreadsheet والتحقق من metadata — Native187

بعد build وmigrations001–187 دون reset: افتح Connection المتحقق من OAuth فيها، واحفظ Picker prerequisites، ثم «تحضير اختيار ملف Google» و«فتح Google Picker». اسمح popup لهذه العملية إذا حجبها المتصفح؛ SDK تحتاج اتصال Google في الاستخدام الحي المصرح به وAPP_ORIGIN وsame-origin API صحيحين. لاcredentials شخصية أوlive verification في التطوير؛ Browser tests تستبدل SDK وGoogle HTTP ببيانات اصطناعية فقط.

اختر Spreadsheet واحدة، ثم عد للإعدادات وحدّث حالة الاختيار. Backend تعتمد ID فقط وتقرأ metadata مستقلة؛ الأسماء والأبعاد لا تعني cells/import/export أوCampaign/Branch access. اعرض worksheet pages والتاريخ، أوعطّل resource محليًا بسبب موثق دون حذف تاريخها. نفس Session الأصلية مطلوبة لفتح Picker/bootstrap؛ جلسة أخرى لنفس المستخدم ليست بديلًا.

عند فقد رد تحضير الاختيار، استعمل «إعادة طلب الاختيار نفسه» قبل إنشاء نية جديدة؛ يبقى request الأصلي حتى عند تغيير اللغة. metadata failure قابلة للإعادة تعرض زر إعادة الفحص بنفس ID وبحد5 محاولات. إعدادات أوصلاحيات متغيرة تتطلب اختيارًا جديدًا؛ جدّد access token عبر «اختبار التفويض وتجديده» إذا انتهت. VERIFYING بعد فشل الحفظ تبقى حتى انتهاء lease60s ثم ابدأ اختيارًا جديدًا؛ لاDB edits أوcode replay. cancellation منSDK أوالواجهة لا تحذف history أوresource سابقة. [العقد والحدود](google-sheets.md).

## إعداد متطلبات Google Picker — Native186

طبّق001–186 بعدbuild دونreset. افتحConnection من«اتصالات Google Sheets» ثم«إعداد Google Picker». تعرضالواجهةرابطGoogle Cloud وتعليماتتفعيلPicker API فيمشروعOAuth نفسه وإدخالProject number والمفتاحالمخصصالمقيد؛Website patterns ظاهرتانللنسخباتجاهLTR حتىفيالعربية. أدخلreason واحفظ؛المفتاحلايُعادعرضهبعدالحفظ،وتركهفارغًافيالتعديل يحتفظبه. Key rotation/history وCAS منفصلتانعنOAuth،ولاتعيدreauthorization بلاسبب.

الحالةCONFIGURED_NOT_VERIFIED تعنيحفظالمتطلبات فقط؛لااختبارمفتاح أوقراءةملفات/cells أوImport/Export أوBranch/Campaign grant. عندstale version حدّثالإعداداتثمأعدالإجراءالمقصود؛لاoverwrite أومحاولةخفية. DISABLED تمنعتعديلالإعدادات،والصلاحياتSA/Manager scope نفسها. Native187 SDK/tickets/selection/current resources باقية،ولازرselection وهمي. لاLive credentials أوProvider call بهذهالجلسة،و[سجلالبوابة](codex-progress.md) يحددمااختُبرفعليًا.

## Managed Google Connection/OAuth — Native185

بعد build طبّق migrations001–185 دون reset. من «اتصالات Google Sheets» تهيّئ Super Admin اتصال المؤسسة أوالفرع، وManager فرعها فقط. اتبع روابط Google Cloud والشرح، فعّل Sheets API وأعد Auth Platform/Audience/Test users/Data Access، وأنشئ OAuth Web application بالـredirect URI الدقيقة الظاهرة والقابلة للنسخ. أدخل Client ID وSecret وreason واحفظ، ثم اختر «الموافقة عبر Google» بالحساب المؤسسي المقصود. لا business env/CLI/DB edits. بنية النشر الحالية تحتاج APP_ORIGIN وcredential encryption key وsame-origin `/api` كما سبق؛ ليست هذه Google business credentials. [العقد](google-sheets.md).

CONNECTED هنا يثبت OAuth/scopes/refresh/subject فقط، ولا ينقل cells أويجعل Google module كاملة. اختبر التفويض وتجديده من الزر المخصص؛ تظهر status/last success/failure وattempts/history. account mismatch يتطلب Connection جديدة لحساب آخر؛ Client ID لا تتغير في مكانها. تعديل Secret أوreconnect يعطل grant الحالية ويحتاج موافقة جديدة؛ disable إيقاف محلي يحفظ التاريخ ولا يدعي إلغاء Google grant خارجيًا. الجلسة الأصلية نفسها مطلوبة للـcallback، وانتهاء الجلسة أوسحبها يتطلب موافقة جديدة من جلسة حالية.

UNKNOWN لا تعيد code تلقائيًا؛ ابدأ موافقة جديدة. إذا انقطعت العملية بعد Provider وقبل commit فتبقى RUNNING حتى60ثانية، ثم بدء موافقة جديدة يسجل UNKNOWN ويسمح بالاستعادة. pending WAITING تنتهي بعد10دقائق، وموافقة جديدة تلغي السابقة؛ RUNNING غير منتهية تمنع البدء المتزامن. لا SQL repair أوفرض CONNECTED. عند Google401/auth failure أوgrant mismatch، راجع إعدادات المزود ثم أعد الموافقة؛ لا تُقبل success page أوادعاء المستخدم كإثبات تفويض.

هذه الجلسة synthetic HTTP/consent mocks فقط، دون Google credentials أوبيانات عملاء. **Live Verification Pending External Credential/Approval**، وPreviewOFF وPostgreSQL/ClamAVdevelopment/test محفوظتان. Picker وresource grants/ranges/snapshot/import/export/jobs مازالت مطلوبة؛ لا general two-way sync. سجل البوابات الجارية والنهائية في progress/coverage.

## Google Sheets HTTP adapter — checkpoint9c3e395 التاريخية

checkpoint9c3e395 كانتHTTP adapter واختباراتsynthetic mocks فقط،دونGoogle setup UI/callback/jobs. Native185 الحاليةتضيفmanaged authorization أعلاه،ولاتضيفfile jobs. [العقد والخطوة التالية](google-sheets.md). **Live Verification Pending External Credential/Approval**؛لا تُستخدمحساباتالمطور أومفاتيحشخصيةللتحقق.

الاختباراتالمركزةللطبقةHTTP بعدbuild: `node --test dist/test/google-sheets.test.js`. بوابةPG/Browser في9c3e395 كانتregression فقط؛Native185 لهااختباراتmanaged OAuth مركزةمستقلة،معHTTP/consent mocks وليستLive verification. لا تُعدsuccess callback أوtoken وحدهما إثباتًالجاهزيةSheets Import/Export. Preview تبقىOFF وPostgreSQL/ClamAV الحاليةمحفوظتان.

## actual approved Import — Native183–184

طبّق001–184بعدbuild دونreset،واستخدم`npm run worker:imports` الحالية. منملفالاستيرادافتحsource receipts ثم«تنفيذ الاستيراد المعتمد»،واقرأpolicy ثمابدأصراحة. UIتعرضactualImported/Skipped/Invalid/NeedsAttention/Failed counts وDuplicate markers بصفحات25،وتاريخكلصفوالاستعادةبجلسةونسخةحاليتين. لااستدعاءProvider ولاbusinesscredentials جديدةلهذهالطبقة. [العقدالكامل](lead-import-execution.md).

خمسDBfailures→FAILED؛صححسببالبنيةالتحتيةثمRetry منUI. hidden/invalidField أوcurrentaccount/scope/Campaignfailure تحتاجتصحيحالإعداداتوالصلاحياتثمrecovery؛لاSQLrepair. ambiguous/restrictedContact تذهبلـ«مراجعة المطابقة»→«مراجعات جهات اتصال الاستيراد المعتمد»،معcurrentcandidates وreason/confirmation. shared/other-only/unattachedContacts أمامManager تحتاجSuperAdmin؛لافتحprivateuploadedfile للمراجعالآخر. replaylostACKمنالزرالمخصصيحفظUUID،ولاتستخدمstartrequestجديدةلإعادةالتشغيل. importedrowنهائية؛إعادةالطلبلاتعيدإنشاءLead.

حذفquarantine أوTTL لاينهيapprovedexecution أوoriginals/results؛تظلreceipts متاحةللـcurrentprivateowner،وLead IDs تخضعلصلاحياتLead الحالية. انتهاءالجلسةالأصليةلايحتاجworkerlogin،وتعطيلالحساب يمنعالآثارالقادمة. لكلworker cycleحتىbatchscan وbatchreview،وحتى25rowtransactions مستقلةلكلتكرارbatch؛defaultbatch2/poll2s وحدودهاكماسبق. هذهbudgets تقنيةوليستcapacityguarantee؛راقبage/count/state/history وworkercycleerrors الآمنة. PreviewOFF وPostgreSQL/ClamAVdevelopment/test قائمتان؛لاLiveMessaging/AI/Payments بهذهالاختبارات.

## اعتماد أصل Import — Native181–182

بعدbuild طبّق001–182 دونإعادةتهيئةالبيانات. لاخدمةجديدةأوcredentials مطلوبةلهذهالطبقة. أكملscan/Mapping/whole-file READY،فعّلCampaign منواجهتها،وراجعكلvalidduplicate صراحة. فيمراجعةالملف اقرأالسياسةثمحددcheckbox وconfirm «اعتماد صفوف مصدر الاستيراد». validunique دونقرارمرشحةللإدخال؛Skip/Invalid تحفظكذلك. تظهرSourceapproval وcounts وسجلأصولالصفوف بصفحات25؛ليستهذهImported leads ولاPaymentconfirmation. [العقد](lead-import.md).

إذا فُقدت201استخدم«إعادة الطلب نفسه»حتىعبرتغييراللغة؛لاUUID جديدةولاSQL repair. wrongreview/version/intent أوrow سبقاعتمادها409. snapshot المعتمدةلايعادتعديلهابتغييرMapping/review decision؛الصفوفنفسهافيالملفلايمكنcaptureثانية. Cancellation/TTL تنظفrawpreview/storage فقط،وتبقىoriginalsource/approval؛يمكنعرضreceipt metadata بعدالحذفبجلسةوصلاحياتالمالكالحالية. لاoriginaldownload أوraw/Fieldvalues فيreceipts. Native182 تنقلsheet context إلىmanifest دونإعادةكتابةoriginals السابقة،واختبارlegacy schema1 nonempty upgrade مستقلباقٍقبلأيادعاءقبوله.

لايشغلهذاالاعتمادLead worker ولمتُنفذrow intake/results بعد؛التاليNative183approvedauthority/Fieldprovenance. لااعتبارRECEIVEDأوREADY_FOR_INTAKEنجاحًا،ولاتعديلsource state يدويًا. PreviewOFF،DockerPostgreSQL/ClamAV قائمتانللتطويروالاختبار،ولاLiveMessaging/AI/Payments.

## Whole-file Import review — Native180

طبّق migrations001–180 بعد البناء. استخدم `npm run worker:imports` الحالي؛لا خدمة جديدة ولا business credentials لهذه المراجعة المحلية. بعد scan وMapping افتح «مراجعة كامل ملف الاستيراد»،وأعد تحميل mappings ثم اختر الأوراق صراحة. Start يثبت versions/configuration وعدد الصفوف؛Refresh يعرض تقدم العامل،ثم READY تتيح25 صفًا وفلاتر Invalid/Duplicate/Unreviewed وقرارات Skip/Keep وسجلاتها. KEEP فرصة مستقلة مرشحة لموافقة لاحقة،ولا تنشئ Lead أوتختار Contact أوتؤكد Payment/Consent. [العقد](lead-import.md).

كلcycle تشغّل حتى `IMPORT_WORKER_BATCH` عمليات scan وحتى العدد نفسه من دفعات review،كلدفعة≤100 صف داخل معاملة قصيرة. الإعدادات السابقة batch2 (1..20) وpoll2000ms (250..60000) وonce تبقى دونتغيير. راقب state/processed/total/attempt/error/history من الواجهة؛لا raw customer values في logs. FAILED بعد5 أخطاء يحتاج Retry بجلسة وصلاحيات حالية وversion CAS. عند STALE راجع mappings/configuration وابدأ مراجعة جديدة؛لا SQL repair ولا اعتماد snapshot قديمة. Cancel يحذف derived rows ويبقي metadata/decisions/history،وحذف الملف أوانتهاءTTL يمحو derived values أيضًا. الجلسة الأصلية المنتهية لا توقف worker مخولة،لكن كلread/decision يحتاج جلسة حقيقية جديدة. lost ACK يُعاد بنفس intent من الزر المخصص أو يُترك صراحة قبل reload.

الـPreview تظل متوقفة؛PostgreSQL وClamAV للتطوير/الاختبار مستقلتان عنها. لا reinitialization أوseed لقاعدة التطوير،ولا provider/AI/payment send من مراجعة Import. الموافقة وdurable intake/results ليست جزءًا منفذًا من Native180.

## Import Mapping review — Native178–179

طبّق migrations001–179 بعد البناء؛لا worker إضافية لهذه المراجعة read-only،ولا إعادة تهيئة للملفات أوالقواعد. افتح ملفًا REVIEW من Import واختر ورقة ثم اربط الأعمدة بـContact أوحقول Campaign الحالية واحفظ. استخدم Validate لمعاينة25 صفًا في كل مرة؛توضح الواجهة تنسيق الأرقام والمنطقية والقوائم والتواريخ وقيم Select والعملة. هذه مراجعة وليست Import approval،ولا تنشئ Leads أوPayments أوConsent. [العقد والحدود](lead-import.md).

عند تغير الحقول أعد تحميل Mapping وراجعها من جديد؛لا SQL repair أوتجاوزconfiguration fingerprint. lost response يمكن إعادتها بنفس UUID/intent من الزر المخصص عبراللغة،أوترك retry ثم تحميل النسخة الحالية. failure clears مشتقات المعاينة؛انتهاء الملف أوإلغاؤه يمنع قراءتها حتى لو بقي سجل recipes/history. candidate المحجوبة تتطلب Super Admin ولايعاد إظهارها بتغيير Branch input. تحليل الملف كله وقراراته تنفذهما Native180 أعلاه؛الموافقة وrow intake ما زالت Required.

## Import quarantine/inspection — Native175–177

بعد `npm run build` وmigrations001–177 وتهيئة private MediaStorage وClamAV القائمة،شغّل `npm run worker:imports` كـapplication worker منفصلة. UI الخاصة بالـLeads تتيح لصاحب صلاحيةSA/Manager رفع CSV UTF-8/XLSX/XLS ضمن Branch/Campaign الحالية؛لا يتم إنشاء Lead بهذه المرحلة. راجع [عقد Import وحدوده](lead-import.md) قبل تفسير REVIEW على أنها موافقة Import؛Mapping review أُضيفتفي178–179؛file-wide duplicate review/approval/intake/report ما زالت مطلوبة.

الإعدادات `IMPORT_RETENTION_SECONDS=86400` و`IMPORT_WORKER_BATCH=2` و`IMPORT_WORKER_POLL_MS=2000`،وهي infrastructure bounds فقط. `IMPORT_WORKER_ONCE=1` لsmoke معDATABASE_URL للاختبار فقط؛لا تشغله بالتوازي معBrowser/PG tests التي تعيدfixtures. كلالحسابات والملفات والـHTTP mocks فيالاختبارات اصطناعية؛اختبارClamAV الحقيقي يرسلEICAR فيالذاكرة إلى127.0.0.1 ولايكتب ملففيروس علىdisk،ولايتصل بProvider خارجي.

راقب DEAD_LETTER و`IMPORT_FILE_PURGE_FAILED` وAudit وage/count للحفظ الخاص. Owner يستطيع current-session CAS recovery للفحص transient الفاشل،ولا يستطيع استعادة ملفREJECTED/CANCELLED/EXPIRED أوتجاوزscan. Cancel يمحوpreview فورًا،والعامل يحذفobject؛فشلحذفها لهbackoff ولا يفتحالوصول أو يعطلscan أخرى. TTL تمنعقراءةالصفوفبساعةDB حتىقبلcleanup. يحتفظ metadata/history/Audit. لا توقفPG/ClamAV ولا تعيدPreview لهذا المسار؛الخدمات الحالية تكفي.

عند failure/unknown DB outcome بعدstorage put قدتبقىorphan خاصة. لا تحذفobjects bulk ولاتعدلDB يدويًا: طابقinventory معكلreferences وuploads الحديثة/الجارية،ثمجهزcleanup reviewed مستقلة. تغييرbackend يتطلبmigration للبنيةالتحتية أوإبقاءcleanup تصلإلىbackend القديمة حتىpurged_at،كمافيالعقد. ليسغيابcredential مبررًالتجاوزفحصالملف.

## Bulk Fields/Status/Tags — Native170–171

بعد migrations إلى171 والبناء،حدّد حتى50 Lead ثم اختر Field قابلة للتحرير من «حقول الحملات جماعيًا». الحقول تأتي من أول Lead المختارة؛تراجع preview صلاحية كل عنصر ونسخته على حدة. SET يدعم typed Manual Fields ومنها Status؛ADD/REMOVE يخصان TAGS Field. اعرض عدد المؤهلة من المحددة في confirmation،ثم راجع نتائج كل عنصر. Status الحملة مستقلة عن Internal Lifecycle وعن Payment/Enrollment.

في lost ACK أوBULK_REQUEST_PAUSED/BULK_ITEM_RETRYABLE استخدم Retry same request؛لا تغيّر payload لنفس request key. تغيير اللغة يحتفظ بطلب recovery،وتغيير التحديد أوالقيمة يتطلب review جديدة. VERSION/CONFIGURATION conflicts أوفقدان الصلاحية تحتاج Refresh وتحديدًا حاليًا ومراجعة جديدة؛لا تتجاوز guard عبر SQL. سجل Field/History المعتاد في Lead Details يعرض التغييرات MANUAL،وAudit تربط Batch/Field/operation دون قيم العميل. Refresh قائمة Leads المعتادة تعيد تطبيق الفلاتر الحالية؛نتائج batch تاريخية ولا تدّعي أن قيمة قديمة ما زالت الحالية.

`BULK_FIELD_REQUEST_BUDGET_MS` deployment capacity setting افتراضي15000،ومسموح100–30000ms. deadline تمنع بدء عنصر جديد؛قد تنهي transaction بدأت قبلها بعد الموعد. لكل statement8s ولكل lock750ms،مع transaction مستقلة لكل عنصر. هذه حدود تقنية وليست ضمان throughput. العملية لا ترسل Customer Messages أوAI ولا تغيّر المالية،ولا تحتاج Provider credential. [العقد وحدود الشريحة والتغطية الحالية](bulk-fields.md). البوابة الحالية ناجحة:182unit/109full Docker PG/61full Edge Browser و001–171/build/typecheck؛Local verified فقط،ولاLive integration أوdeployment.

## Analytics التشغيلية — Native169

طبّق migrations والبناء قبل تشغيل API/UI الجديدة؛projection والفهارس لا تغيّر Payment/Enrollment ولا تعيد تهيئة البيانات. من Analytics اختر النطاق والفترة (Lead creation cohort) والفلاتر ثم Load. يبقى التاريخ المالي والرسائل المرتبطة بالفرص المختارة مشمولًا؛هذه ليست cash-date accounting report. financial mode الافتراضي LIVE للقراءة فقط،واختر TEST صراحة للسجلات الاختبارية. المجاميع منفصلة حسب mode/currency وdecimal strings دقيقة،دون Exchange-rate assumption.

اضغط Metric لعرض Lead drilldown،أوFilter this group لتطبيق Branch/Campaign/Source،ثم Open Lead بصلاحياتها الحالية. Human authors تعتمد الكاتب الحقيقي وليس المالك الجديد أوAI. Conversion غير المحددة تظهر غير محددة،وconfigured denominator ظاهر. Field equality تتبع current visibility وtyped values؛لا يمكن للـAgent استخدام Field في Campaign بلا Lead مخولة له. خيارات Campaign/Agent تُقرأ بصفحات25؛More تنقل للصفحة التالية وFirst choices تعيد البداية،مع إبقاء اسم وقيمة الاختيار الحالي دون تحميل جميع الخيارات. راجع [العقد](operational-analytics.md) لمعنى contact/response samples وqualification answer counts.

عند فشل query تُمسح الأرقام القديمة؛تحقق من Session/permissions،ضيّق الفترة وأعد المحاولة. statement timeout8s وlock timeout750ms يمنعان انتظارًا غير محدود،ولا يمثلان capacity benchmark. API تعتمد server-side aggregation/pages،ولا worker أوProvider credential إضافية لهذا المسار. قياس index locks وsustained load وrollout/staging والقبول الأوسع ما زال لازمًا؛لا Production deployment مصرح حاليًا.


## الأتمتة الداخلية — Native168

بعد migrations والبناء،تشغّل البنية التحتية `npm run worker:automation` بإعدادات البيئة الصحيحة. لا تشغّلها على production من جلسة التطوير. `AUTOMATION_WORKER_BATCH` بين 1–100 (افتراضي 25)،و`AUTOMATION_WORKER_POLL_MS` بين 250–60000 (افتراضي 2000). سجلات الدورة عامة بلا نصوص أو credentials. تُقاس lag والأحمال قبل أي rollout؛هذه ليست أرقام Capacity مثبتة.

من الأتمتة داخل واجهة Manager/Super Admin أنشئ القاعدة واختر النطاق والحدث والشروط والإجراء والنص والسبب،ثم فعّلها صراحة عند الاعتماد. Manager يدير فرعه فقط. قسم المعالجة يعرض مطابقة المصادر أوتنفيذ الإجراءات بصفحات،والحالة والتاريخ وسبب SKIPPED أوعدد failures. بعد إصلاح خطأ DB استعمل استعادة المعالجة المتعثرة الحالية؛لا SQL repair أوإعادة إجراء ناجح. تعديل/تعطيل القاعدة يمنع نسختها المعلقة،ولا يحذف مهمة/إشعارًا سبق حفظه. Agent يرى الأثر المسموح بالفرصة،ولا يدير القواعد.

Follow-up الناتجة مرتبطة بالمالك الحالي المؤهل ووقتها من وقت الحدث + التأخير؛قد تصبح مستحقة عند تأخر المعالجة. الإشعار داخلي فقط ويخضع للتفضيل الشخصي و current access. لا رسائل عميل أو AI أو Payments من الإجرائين الحاليين. النص يظهر كنص escaped للمخولين؛لا تضع أسرارًا. [المصادر والنسخ والصلاحيات والاستعادة](automation-core.md).

نسّق نشر API/UI/worker مع migration: لا تبدأ worker قبل تحديث readers التي تعرف `AUTOMATION_NOTICE`. Native168 لا backfill،ويمكن أن تنتظر source queue دون تنفيذ أثناء توقف worker. قياس validation/locks و rolling upgrade و production load لم يتم؛لا deployment مصرح حاليًا.

## إشعارات احتياج المحادثة للانتباه — Native167

بعد migrations والبناء شغّل `worker:notifications`؛تعالجAttention وFollow-up ضمننفسحدالدورةبالتناوب. actualMessaging outcome وcapture مستقلتانعنpublication. منLead→محادثاتالعميل→عرضالرسائل→«حالةإشعاراتالمحادثة» راجعpending/failure/history،واستعملإعادةمحاولةحفظالإشعارمنحسابManager/Super Admin حاليبعدإصلاحالسبب. لايتطلبذلكإرسالWhatsApp أوAI أوقراءةcredential. لاSQLrepair أوUNKNOWN replay.

منNotifications اخترنوع«محادثةتحتاجانتباهًا» للتفضيلوالصياغة. التنبيهالتاريخيومقروءلايعنيأنالحالةحُلت؛مراجعةسببالمنعالفعليةوسجلMessage منفصلان. user/branch/Lead access تعادفيكلread/write؛تغييرالمالكيسحبالوصول. [العقد وخطواتالفشل وحدودالقبول](conversation-attention-notifications.md).

## إشعارات تأكيد الدفع والتسجيل — Native166

من Notifications راجع«تأكيد دفع» و«تأكيد تسجيل» كحدثين منفصلين،ثم افتح Lead لمراجعة المصدر والمبلغ والدفع والتسجيل المرتبطين. الحدث لا يحل محل financial record. اختر كل نوع مستقلًا من مجموعة التفضيلات المالية،وللإدارة wording editor الحالي معdefaults واللغة/النطاق/history. تغيير مالك Lead يسحب وصول Agent السابق ولا يحذف الأحداث.

لا worker جديدة لـIn-App financial notices؛تحفظ مع المعاملة المالية الموثوقة نفسها. فشل Notification/Audit يلغي المعاملة ويستعمل نفس مسار recovery/retry المالي الموثق بعد إصلاح السبب،دون تكرار financial POST أوUNKNOWN replay أوSQL insert. لا تحاول تأكيد عميل من success page أوIPN أورفع إيصال لإظهار إشعار. Bank authorized manual reconciliation تبقى مختلفة عن trusted feed؛التفاصيل داخل Lead والسجل المالي. [العقد وحدود المصدر والتحقق](financial-notifications.md).

## إشعارات المتابعات المستحقة — Native165

بعد migrations والبناء شغّل `npm run worker:notifications` ببيئة التطوير المعتادة وقاعدة التطوير، كعملية مستقلة. لا حاجة لتشغيل Preview أو AI/Messaging workers لهذا النوع. worker تقرأ المهام الحالية المفتوحة المستحقة، وتعيد الفحص قبل حفظ الإشعار؛تعطلها يؤخر الرصد ويحفظ الجدول على DB. الإعدادات والحدود في[العقد](follow-up-notifications.md). لا تستعمل قاعدة الاختبار للمعاينة ولا تحذف أي volumes.

من Lead → المتابعات → «حالة إشعار المتابعة» راجع الفشل والسجل، وبعد إصلاح السبب استعمل إعادة المحاولة لنفس الموعد بصلاحية Manager/Super Admin إذا ظهرت حالة فشل خمس محاولات. لا SQL repair أو duplicate event INSERT. تغيير موعد فعلي من المسار المصرح به ينشئ أهلية الموعد الجديد؛تغيير الملاحظة لا يعيد إشعار الموعد القديم. من Notifications راجع الموعد المرصود والحالة الحالية،وخصص التفضيل والصياغة لنوع«استحقاق المتابعة». هذا تنبيه داخلي تاريخي؛ليس دليلًا على أن المهمة ما زالت مفتوحة،ولا يُكمل المهمة أو يرسل إلى العميل.

### إيقاف المعاينة المعزولة — 2026-10-23

**سجل الإيقاف السابق.** أوقفت عمليتا Node على 3300 و5174 وأزيلت الحاوية والشبكة القديمة لمشروع `lop-visual-preview` مع حفظ ملفات `.local/preview` والـvolume الاصطناعية. أعاد المشغّل الرسمي استخدام هذه البيانات لاحقًا. راجع [تشغيل المنصة محليًا بضغطة واحدة](#تشغيل-المنصة-محليًا-بضغطة-واحدة).

## إشعارات الفرص والإسناد — Native164

تُحفظ In-App events تلقائيًا معfresh intake والإسناد؛لاworker إضافيةأوإعادةتوليدتاريخقديم. منNotifications راجعالحدث وافتحLead وحددread/unread أوhistory. إدارةالصياغة تدعمNew Lead/Assigned/Reassigned بنفسscope واللغة،والتفضيلاتالشخصيةتتيحكتمكلنوعباستقلال. الكتم لايحذفالحدث،وتغييرالمالك يزيلوصولالسابقفورًا. event لايعنيأنالمالكالحاليهوالمالكوقتحدوثه؛النص الافتراضي يوجهلمراجعةالحالةالحالية.

فشلAudit يلغيإنشاءLead أوتغييرالإسناد ذرّيًا؛أصلحسببفشلDB/transaction واتبعالمسارالمصرحبه منالواجهة،ولاmanual INSERT/replay للإشعارات. لاEmail/Messaging customer send منحفظهذاالنوع. [العقد وحدودالجزءالمتبقي](lead-assignment-notifications.md).

## Initial Contact الفعلية — Native158–163

بعد migrations المعتادة شغّل `worker:ai` و`worker:messaging`. من Campaign workspace جهّز Published Knowledge وProfile/Tools/behavior والمراسلة، ثم اعتمد approved text template والمعاملات والسبب عبرإعداد Initial Message. راجعpreview وready،ثمcurrent Campaign activation checks. Lead جديدة موثوقة ومسموح بها فقط تدخلjob؛لاbackfill أوSQL replay لadmission قديمة. إعدادالقالب لا يرسلشيئًا.

من Lead ← «مراجعة مصدر الإنشاء» راجع job وaction وmessage وحالة التسليم. تثبت `SENT` إقرار المزوّد، وتعرض `QUEUED` انتظار المعالجة. عند `BLOCKED` أو تولّي الموظف، راجع السبب واتبع المسار البشري المتاح. تبقى `UNKNOWN` في مسار المراجعة القائم على أدلة المزوّد.

بعد خمس إخفاقات محلية تظهر `DEAD_LETTER`. أصلح سبب المعالجة ثم افتح «مراجعة مصدر الإنشاء» واختر «إعادة المعالجة الأولية» وأدخل السبب بصلاحية Manager أو Super Admin. يتطلب الطلب الحالي نفس السياق والإصدار الأصليين قبل إنشاء أي إجراء إرسال. إذا تغير السياق، راجع الحالة واتبع المسار البشري. يسجل Audit المستخدم والسبب، ويستأنف عامل AI معالجة الطلب من الطابور. تبقى سياسات Consent والتحكم والإرسال الحي مطبقة. [العقد](ai-initial-contact.md).

## مراجعة قبول Initial AI وقت الإنشاء — Native154–157

منLead details اختر«مراجعة مصدر الإنشاء». إذا وُجد تقييمInitial AI فراجعhistorical state وأسبابالمنع ونسخةالمعرفة وavailability وسياسةالسماحبدونموظف وSender resolution. ADMITTED تخصإعداداتالقبول وقتالإنشاءفقط؛ Runtime/send لمتبدأ،ولا يُفهممنهاConsent أوDelivery. BLOCKED تحتفظ بالـLead ونتيجةRouting؛صححconfiguration منواجهاتAI/Messaging الحالية للمصادرالجديدة. لاSQLتعديلللسجلولاbackfill/replay للـreceipt القديمة. null تعنيلاadmission محفوظة،ولايُستنتجقبول منالإعداداتالحالية.

Current read تتبعالمالكوالفرعالحاليين،وتختفيالبياناتعندفقدانالوصول. تعطلAI/config لايلغيLead؛فشلAudit/integrity يلغيtransaction ويظهرخطأالمسارالآمن. لا تتجاوز Source/full activation gate أوlive-off؛هذهالمرحلةلاqueue أوConversation أوMessage ولاNotification مزعومة. [العقد والاعتمادالتالي](ai-initial-admission.md).

إذاظهرأنإعداداتAI مشغولةأوقيدالتحديث،فـLead محفوظةوتقييمInitial AI محجوب؛«غيرمُقيّم» لا تعنيأنOwner غيرمتاح فعلًا. لا automatic replay للreceipt بعدانتهاءالانشغال،ولا SQLrepair؛تابعLead عبرمساراتHuman المصرح بها.100ms حدتقني لانتظارdependency locks داخلassessment معاستعادةtimeout الأصلي،وليسprovider timeout أوBusiness sending policy.

## مصدر إنشاء Lead — Native153

منLead details اختر«مراجعة مصدر الإنشاء» لعرضنوعالمصدر ووقتتوثيقه وRouting/Owner الأصليين. المالكالحاليقديختلف؛القراءةتتبعصلاحياتهالحالية. عدموجودreceipt يعنيعدموجودأصل موثّق قابلللإرجاع بهذهالآلية،ولايسمحبتوليدتاريخقديم أوSQLbackfill أوإحياءInitial Contact. فشلحفظreceipt أوAudit أثناءالإدخاليلغيtransaction كلها؛لاrepair بتعديلالصفوف. راجعfailure منمسارالإدخالالمعتاد وأعدالمحاولةالمصرح بها دونتكرارSource PROCESSED. هذهالمرحلةلاتنشئAI job أوMessage ولا ترفعreadiness gate أوlive-off. [العقد](lead-intake-origin.md).

## Qualification continuation — Native150–152

راقب Qualification وSend فيCustomer AI execution history كإجرائين مستقلين. APPLIED للإجابة لا يعني إرسالًا؛ APPLIED للإرسال نية فيالطابور فقط. History/Activity/Audit تربط Send بالـqualification_action_id دون عرض قيم Fields المخفية. مصدر المتابعة ينشأ داخل transaction الإجابة الجديدة إذا كانت النتيجة الموثوقة غير مكتملة ولا تطلب Handoff، ثم يدخل SEND queue/recovery القائمة. لا SQL backfill أوإحياء receipt قديمة.

بعد تغيّر current context/Consent/Owner/Controller/config/Field تبقى الإجابة المحفوظة ويتوقف الرد القديم؛ راجع السبب واستلم Human عبرالواجهة عندالحاجة. Completion/Handoff لا تولدان رسالة إكمال مخترعة. UNKNOWN لا يعاد إرساله. Default live-off وtest-only synthetic transport باقيان وفق العقد السابق. [تفاصيل المصدر ودلتا الإجابة والرسالة](ai-qualification-replies.md).

## Customer AI reply intents — Native148–149

بعدmigrations شغّل `worker:ai` و`worker:messaging` المعتادتين. لا historical send backfill. Live inference/AI sends معطلة افتراضيًا؛هذهbaseline مثبتةsynthetic mocks فقط. Lead→Conversation→AI history تعرضAction/message ID وحالةالتسليم؛APPLIED تعنيqueued intent. راجع SEND local action jobs وسببفشلها،ويستطيعManager/SA إعادةمحاولةمحليةمصرحًابهابعدالإصلاح عبرالواجهةوالسبب،دونتغييرالمصدرأومنحأداة. `AI_CUSTOMER_SEND_BLOCKED` يحتاجمراجعةوقديستلزمHuman takeover؛UNKNOWN لايُعادإرسالها. لاmanual DB recovery أوenv live switch. [العقدوالحدود](ai-customer-replies.md).

`AI_SEND_DISPATCH_LEASE_EXPIRED` تعنيأنworker لمتبدأprovider I/O لأنانتظارالأقفالتركهامشlease غيركافٍ. راجعDB contention والتحكمالحالي؛الرسالةالتاريخيةتبقىفاشلةولاينشأretry آليلـUNKNOWN أوold source. `SEND_OUTCOME_UNKNOWN` تبقىNeeds Attention حتىلووصلتCustomer message جديدة،ولايمسحهاHuman takeover عادي.

## AI send-policy admission — Native147

طبّق migrations المعتادة؛ لا backfill أوmanual replay للمصادر السابقة. Approved Tools UI تدير `sendConversationMessage`،لكن runtime والإرسال الفعلي لم يُفعّلا بهذه المرحلة. Human messaging القائمة تعمل كالمعتاد؛ لا تستخدم Human enqueue لتجاوز source authority عبرauthor آلي. `AI_SEND_ADMISSION_CONTEXT_CHANGED` تعني غياب مصدر أصلي حالي صالح للفحص؛ تغيّرgrant/consent/control/scope يحتاج مصدرًا جديدًا،ولا تعدلsnapshot لإحياء القديم. Live AI transfer تبقى معطلة. [العقد](ai-outbound-authority.md).

## Repeated Misunderstanding

من Branch AI behavior defaults أوCampaign AI behavior policy اضبط **عدد سوء الفهم قبل التحويل**؛ Campaign handoff object تتجاوز Branch object وفق inheritance الحالية. Null تعني عدم تأخير Handoff لتصنيف repeated misunderstanding مثبت المصدر، كما في Preview. راجع Conversation→Customer AI execution history لرؤية العدد والحد وقت الملاحظة، ثم actual Handoff receipt/current controller. لا تعدل counter أوتعيد receipt قديمة؛ مشاكل تنفيذ الأداة تُراجع عبر Native144 action jobs. [العقد](ai-misunderstanding-runtime.md). Live/full activation معطلتان.

## Local AI action recovery — Native144

شغّل `worker:ai` المعتادة بعد migrations؛ startup تستوعب existing pending Qualification/Handoff Jobs بدفعات محدودة. في Lead→Conversation→AI history، افتح **وظائف إجراءات AI المحلية** لمراجعة failure count/next eligibility/dead-letter والتاريخ؛ Completed مخفية افتراضيًا ويمكن إظهارها. بعد إصلاح المشكلة التقنية، يكتب Manager/Super Admin المخوّل سببًا ويطلب retry من الواجهة. الأصل والصلاحيات والسياق تُفحص مجددًا؛ تغير السياق يمنع إحياء مصدر قديم، ويمكن المراجعة والقبول البشري وفق صلاحيات Conversation الحالية. لا تعدل DB أوcounter يدويًا. Logs structured بلا raw SQL/secret، وdead-letter توقف الوظيفة تلقائيًا بعد خمس failures مسجلة. [العقد والحدود](ai-local-action-queues.md).

## Mandatory Handoff safety review

Native143 تعملمع`worker:ai` الحالية بلاsetup جديد. عندBLOCKED mandatory Handoff،راجعExecution history: `safetyStopped=true` تعنيأنالردالآلي أُوقف للمراجعةفيذلكالوقت،ولا تعنيتطبيقHandoff أوإشعار/SLA. أصلحconfig/tool denial وفقصلاحياتك،ثمراجعواطلبHuman takeover صريحًا؛لاتُعدتشغيلold receipt ولا تعدّلDB. Current Human/newer/foreign source/provider blocker لايُستبدل. فشلAudit يبقيjob قابلةلإعادةالمحاولةذريًا. [العقد](ai-mandatory-handoff-safety.md).

## Qualification child Handoff

بعدNative142،اضبطCampaign Qualification completion/conditions وApproved `updateQualificationField` و`requestHumanHandoff` عبرالواجهةالحالية. `worker:ai` تحفظالإجابةثمchild source/job ثمcurrent guarded Handoff؛راقبExecution history للإجراءين وHandoff queue والـSLA/notifications الحالية. Explicit deny أوتغيّرالسياق لايُصلحبتعديلDB أوreplay old receipt: راجعsource/config/current controller،ومصدرeligible جديدفقط يقبلتنفيذًا جديدًا. الإجابةالمحفوظةقبلblocked Handoff تظلصحيحةوتاريخها محفوظ. Live/full activation معطلتان؛[العقدوالحدود](ai-qualification-handoff.md).

## تنبيه تجاوز Handoff SLA — migration141

من 256 يبدأ المؤقت أيضًا عند تحويل المحادثة بعد آخر متابعة AI أو من قاعدة Automation مخوّلة. من تفاصيل Conversation افتح «مراجعة طلبات التسليم» لرؤية سبب التحويل و«مراجعة مؤقت الاستجابة» لرؤية المصدر وهدف الحملة. يتبع التنبيه والتصعيد إعدادات Handoff والتفضيلات الحالية. يؤدي تولّي الموظف إلى إنهاء انتظار الطلب، ويبقى سجل المؤقت متاحًا للمراجعة.

بعدconfigured target وactual waiting request،`worker:handoff-sla` يثبتbreach ويربطSLA alert داخليًا بنفسtransaction. افتحالإشعارات للمراجعة/read/unread/history؛يصلcurrent Owner ومديروBranch وSAالمؤسسةضمنصلاحياتLead الحالية. Unassigned لا تعيّنموظفًا عشوائيًا. كتمSLA alert منالتفضيلالمستقللايكتمinitial Handoff ولايحذفالتاريخأوقائمةالانتظار؛فشلالقراءةلهReload مستقل. منمحررصياغةالإشعاراتاخترنوعالحدثقبلScope/Language،واضبطSLA wording/Preview/history منفصلة. لاCustomer/Email/WhatsApp send ولاLive AI transfer منهذاالمسار. [العقد](ai-handoff-sla-notifications.md).

عندترقيةبيئةعاملة،أوقفSLA worker مؤقتًا أثناءNative141 ثمأعده بعدتحديثAPI/UI؛هذايمنعتعاملنسخةواجهةقديمةمعevent type الجديدة. تغييرprimary key لـnotification history يحفظالبياناتويحتاجنافذةmigration مناسبةللحجم؛لاreset/history deletion. الإجراءinfrastructure rollout فقط،وليسBusiness-managed setup أونشرًاProduction مصرحًا تلقائيًا.

## مؤقتات Handoff SLA — migrations138–140

تُضبط target وClock من Campaign details بصلاحيات Branch/Campaign الحالية. لا يحتاج المستخدم التشغيلي CLI أوDB edits لإنشاء timer؛ receipt الفعلية تقبلها ذريًا. Infrastructure تشغّل `npm run worker:handoff-sla` بعدbuild إلىجانب بقيةworkers؛default25jobs/2000ms،وcapacity tuning عبرenv التقنية الموثقة في[العقد](ai-handoff-sla-runtime.md). العامل منفصل عنAI inference ولايحتاجAI credential أوProvider call.

من Lead→Conversation→مؤقت الاستجابة حمّل آخرملاحظة/history. UNCONFIGURED تحتاج target صحيحة،والـPAUSED معالجةمعلقة حتىعودةBranch/Lead eligible؛لا policy-clock reset. EXPIRED ملاحظةتجاوز فعلية لاcustomer/financial action أوexact deadline. عندSLA_STEP_FAILED وخمسfailures،Manager/SA المخوّلة تراجعسببالفشل وتشغّلretry منالواجهة معreason وCAS؛لاAgent أوتعديلSQL يدوي. التاريخيبقىبعدHuman acceptance معwaiting=false. إشعاراتSLA/reminders/escalation لمتربطبعد؛next step عبرNotification boundary. Live/full activation معطلتان.

## حساب مدة Handoff SLA — migration137

محرك الحساب الداخلي لا يتطلب credential أوإعدادًا إضافيًا؛ يستخدم Clock configuration الحالية عبر caller محلول في المرحلة التالية. لا تشغّله عبرSQL يدوي لتأكيد SLA أوإنشاء تنبيه. Six-hour slice حد عمل تقني؛ target الطويلة لا تُرفض بسببه. `complete=false` تعني استكمالًا من`processedUntil` المحفوظة بدقة microseconds، لاretry منالبداية. لا JavaScript Date للcursor؛ الجمع الطويل bigint. وجود helper لا يعني وجود timer/Reminder/Escalation worker؛ هذه مازالت الخطوة التالية وتبقى full activation معطلة. [العقد](ai-handoff-sla-clock.md).

## إعداد ساعة Handoff SLA — migration136

من Campaign details افتح **ساعة الاستجابة للتحويل البشري**: Branch default ثم Campaign override. حمّل الإعداد قبل التعديل؛ حدد elapsed أوworking hours أوinherit، وtimezone وتقويمًا موروثًا أوغير مقيد أوأسبوعيًا، ثم reason واحفظ وراجع effective sources/history. `24:00` نهاية فقط؛ قسّم الفترة العابرة لمنتصف الليل إلى يومين. مدة الهدف تُدار في operational configuration الموجودة، لا في Clock editor. Null تعني inheritance، و{} calendar غير مقيدة؛ أيام التقويم الصريح الغائبة مغلقة. الـPreview قراءة فقط؛ مؤقتات deadline والتذكيرات والتصعيد لم تُنفّذ بعد. لا تختبر ذلك بإرسال بيانات عملاء أوتعديل DB يدوي. Manager ضمنفرعها وSuper Admin ضمن Organization؛ Agent ممنوعة. Stale edit409 تتطلب reload؛ فشل القراءة يمسح previous context. [العقد والحدود](ai-handoff-sla-clock.md).

## إشعارات Handoff داخل المنصة — migration135

افتح **الإشعارات** لمراجعة طلبات Human Handoff الموثقة، وتغيير read/unread ومراجعة سجل القراءة أوفتح Lead ضمن صلاحيتها الحالية. النقطة بجانب زر المركز تعني وجود unread؛ لا تمثل عددًا. تُفحص كل30s وعند تغيير الصفحة/القراءة/التفضيل. إعادة الإسناد تمنع المالك السابق من المركز/history/actions، وHuman acceptance تحفظ الإشعار كتاريخ.

التفضيل الشخصي يفعّل أو يخفي الحدث في المركز دون حذف history أوتعطيل waiting queue. Manager تدير صياغة فرعها وحملاتها من داخل المركز؛ Super Admin تستطيع Organization default أيضًا. اختر scope/resource ولغة الواجهة، حمّل الصياغة، راجع safe default وsample Preview، ثم active/title/body/reason واحفظ. لكل لغة: Campaign→Branch→Organization→default، والقالب inactive يستخدم fallback. النص plain؛ tokens فقط campaign/owner.

Version conflict تتطلب reload. Permission/scope failure تمسح form/history؛ لا تتجاوزها بتعديل DB. Campaign parent transfer لا ترخص old Branch template؛ تحتاج workflow صريحة لنقل الإعدادات والتاريخ. In-App event محفوظة ذريًا من fresh actual Handoff، ولا تحتاج provider credential أوworker إضافية. إخفاق Audit يترك Handoff job قابلة للمحاولة دون duplicate. لا Email/WhatsApp/Customer send هنا، ولا إشعارات autonomous من diagnostic/old receipt. SLA timers/reminders/escalation وبقية events/channels غير مكتملة. Live AI/full activation معطّلتان. [العقد والتحقق](internal-handoff-notifications.md).

## إعداد ساعات العمل ومراجعة مستلم Handoff — 2026-10-11

من الفروع أو المستخدمين افتح **إعداد ساعات العمل**؛ تُفتح لوحة مستقلة عن الجدول. راجع Branch timezone، ثم اختر عدم التقييد أو فترات الأيام الأسبوعية. الأيام الفارغة مغلقة عند التقييد؛ النهاية غير مشمولة ويمكن أن تكون 24:00. قسّم الفترة العابرة لمنتصف الليل على يومين. احفظ reason وراجع history. Manager تدير Branch وساعات AGENT في فرعها؛ تعديل MANAGER يتطلب Super Admin.409 stale version تتطلب reload ومراجعة، دون overwrite قسري.403/404 تُخفي بيانات الإعداد القديمة. لا تعديل server files أوDB يدويًا لهذا الإعداد.

في قائمة Handoff أو حزمة Conversation راجع **مستلم التسليم الحالي** وسبب عدم التوفّر، مع قرار المستلم التاريخي عند الطلب. تُحسب المعلومات عند القراءة وتحتاج إعادة القراءة بعد تغيير إعداد/ساعات/eligibility. Target من Campaign أوBranch لا تمنح Agent غيرOwner وصولًا؛ عند `TARGET_REQUIRES_AUTHORIZED_ASSIGNMENT` تستخدم Manager إجراء Lead assignment الحالي وفق الصلاحيات والتاريخ، ثم تراجع الحزمة من جديد. عند Unassigned أوinactive/outside-hours تبقى Manager attention مطلوبة وAI متوقفة. لا تغيّر Target إعدادات Lead Owner أو Controller؛ قبول Human control صريح عبر Takeover الحالية. SLA والتنبيهات التلقائية والتصعيد ليست مكتملة بعد، ولا توجد رسالة انتقالية تلقائية في هذه المرحلة. تفاصيل التنفيذ والتحقق في [ai-handoff-reception-availability.md](ai-handoff-reception-availability.md).

## Handoff review package — migrations129–131

من AI Connections/Profiles اختر Profile من task SUMMARIZATION،ثم Branch defaults أوCampaign configuration حسب الصلاحية. لا يفعّل ذلك live data transfer. بعدactual AI Handoff ينتظرsummary job مستقلة؛worker:ai يعالجها دون تغيير Owner/controller أوإرسالCustomer message. راجع Lead→Conversation→Handoff requests لحالة الملخص/generated time/stale/truncation،والرسالة المنتظرة للرد وcurrent Published refs وQualification الناقصة حسبالصلاحيات. استخدم message pagination للمصدرالكامل.

`AI_LIVE_DATA_TRANSFER_DISABLED` متوقعةفيهذهالمرحلة: النقل الحي معطّل،وتحققProvider synthetic HTTP mocks فقط. Missing Profile لايؤخرHuman acceptance. Refresh متاحةفقطللـcurrent waiting Handoff وموظفمخوّل؛لا تعدّلDB أوterminal traces لإعادتها. Pending refresh تعيدjob الموجودة؛terminal trace محفوظة،والطلبالجديد ينشئsnapshot جديدة. Provider transient failures يعادمحاولة5مراتحتى300sdelay؛RUNNING expired lease قابلةللاستعادة. Context/session/Profile/grant/Published/Owner/controller changes تؤديBLOCKED وتحتاجcurrent review،ولاauto-reactivation للـAI. `AI_RETRY_EXHAUSTED` أوFAILED يمكنمراجعتهاثمطلبrefresh بصلاحيةحقيقية بينماالحالةwaiting. Human acceptance تبقىمستقلةعنالملخص؛بعدهاHuman Copilot لهاworkflow منفصلة. التفاصيلفي[ai-handoff-summary-package.md](ai-handoff-summary-package.md). Routing/SLA/escalation/triggers ليستمكتملةبعد.

## Customer AI Human Handoff — migrations125–128

هيّئApproved requestHumanHandoff منCampaign AI حسبالصلاحيات. حفظpolicy لايفعّلAI،وlive data transfer تبقىمعطلة. worker:ai يعالجHANDOFF proposal ذاتfresh admission عبرindexed durable job وcurrent native receipt ثمWAITING_FOR_HUMAN/NONE/history/Audit. Audit failure يعيدكلالكتابةويبقىJob منتظرًا؛context change تنتجBLOCKED دونتغييرConversation ولاreplay. صححالإعداد عبرالمنصةواستخدمcurrent Human takeover أوfresh inbound بعدتصحيحالإعداد؛لاتعدّلDB لتزويرadmission/receipt/session.

راجعقائمةAI conversations awaiting a human فيصفحةLeads. Manager ترىUnassigned ضمنفرعها؛Agent ترىملكيتها. افتحLead→Conversation→Handoff requests للتاريخوسؤالالعميلعندالطلبوQualification الحاليةحسبField permissions. تولّيالمحادثةبسببواضحوقيمتهاالحاليةيقبلHuman control صراحةً؛لاCustomer transition message أوتغييرOwner آليفيهذهالمرحلة. 409تحتاجreload،وrevoked/disabled session أوBranch لا تقبلtakeover. Summary/package في129–131 موثقةأعلاه؛target routing/SLA/escalation مازالتمتطلباتغيرمنفذة،ولايُدعىاكتمالHandoff. تفاصيلالعقدفي[ai-customer-handoff-actions.md](ai-customer-handoff-actions.md).

## Actual AI Qualification — migrations117–124

تهيئة الأداة من Campaign AI → Approved Tools عبر Manager الفرع أوSuper Admin، مع Qualification mapping وusableByAI وPublished Knowledge وConversation Profile الحالية. حفظ policy لا يفعّل AI؛ full runtime/activation وlive data transfer مازالا محجوبين. تستخدم هذه المرحلة HTTP mocks وبيانات اصطناعية فقط في الاختبارات المعزولة.

`worker:ai` يعالج durable proposal ثم local Qualification action job، بالإضافة إلىSimulation/Copilot. كل local action قصيرة وذرية، وتكرارها لا ينشئ كتابة ثانية. عند failure/Audit rollback يبقى Job منتظرًا؛ عندما تغيّرت الصلاحية أوالسياق تصبح Action BLOCKED ولا يُعاد تشغيلها باقتراح قديم. لا تصلح الحالة بتعديل DB أوتزوير session/source. استخدم current Human takeover/الواجهة أوانتظر رسالة جديدة ذات قبول جديد بعد تصحيح الإعداد.

في Lead → Qualification راجع القيمة ومصدر AI/تاريخها حسب صلاحيات الحقول. Customer AI execution history تعرض receipt ID/tool/state/error/time مستقلًا عن الاقتراح، وتحجب mapped values/questions عن DTO العام. Human تعديل مصرح به يحفظ AI history. لا يعني استخراج جواب Currency تأكيد Payment/Enrollment، ولا تُرسل رسالة ضمن هذه الأداة. التفاصيل في [ai-qualification-actions.md](ai-qualification-actions.md)، والتحقق النهائي فيprogress/coverage.

## Approved Customer Tools — migration116

بعدتطبيق116،Manager/Super Admin يضبطApproved Tools منCampaign Details. Campaign null تورّثBranch؛explicit[] تمنعجميعالأدوات حتىعندتغييرBranch. لاSQL أوPayment/Enrollment/security action فيcatalog. استخدمreason وcurrentversion؛409تتطلبreload. History تحتفظبكلنسخة،ولاDelete لتجاوزrevocation. حفظالإعدادلايُفعّلAI أويرفعlive-data block؛PROPOSED ليستإجراءمنفذًا. Policy update تبطلسياقqueued/inflight workers الحالي ويظهرBLOCKED،معإبقاءالتاريخ. لاreplay لسجلقديم لتطبيقصلاحياتجديدة؛الخطوةالتاليةcurrent action proofs/executor. التفاصيل والحدود في[ai-customer-tool-policy.md](ai-customer-tool-policy.md).

## Durable customer proposals — migrations110–115

طبّق migrations قبل تحديث events/AI workers. `worker:ai` تعالج customer proposal queue أولًا، ثم Simulation/Copilot، بbounded batches وgraceful shutdown. Default live inference معطّلة قبل credential access/HTTP؛لا environment switch أو business setup يفتحها حاليًا. Test transport injection مقيدة بقاعدة `lead_operations_test` غيرproduction، ولا يجوز نقل test-control endpoints إلىProduction.

من Lead→Conversation→**مراجعة تنفيذ AI** تظهر QUEUED/RUNNING/PROPOSED/FAILED/BLOCKED وattempt count وPublished version وتغيّر السياق. `PROPOSED` توصية لم تُنفّذ، لا رسالة مرسلة أوQualification/Payment confirmation. القيمة/السؤال التأهيلي لا يظهران فيhistory DTO، لحماية Fields مخفية عن الموظف. Audit/history تحفظ كل transition وهويةAI التقنية دونHuman actor أوraw content/secrets.

`AI_LIVE_DATA_TRANSFER_DISABLED` حجب مقصود. `AI_CUSTOMER_CONTEXT_REVOKED_OR_CHANGED` يتطلب مراجعة current controller/owner/Branch/Campaign/Profile/grant/pinned Sender/Knowledge/Field/consent/source؛لا replay للـartifact القديمة. `AI_SENSITIVE_INPUT_OMITTED` يعني حجب نص المصدر قبلHTTP. Retries تقتصر على inference بلاactions، حتى5attempts وبحد300seconds، وexpired leases تُستعاد بتوكن جديد. Pending limit10 لكلConversation؛burst تظلرسائلها محفوظة معblocked trace و`AI_CUSTOMER_PROPOSAL_BACKPRESSURE` Audit. Human Takeover الحالية تبقى recovery تشغيلية منNeeds Attention؛activation/tools/sends تنتظرالمتطلبات التالية. التفاصيل في [ai-customer-proposal-worker.md](ai-customer-proposal-worker.md).

## Qualification application service

تدفق الموظف وAPI وsource=HUMAN لم تتغيّر. خدمة `collectHumanQualificationAnswer` تحتاج current authenticated Human/session وLead identity صحيحة،وتملك Branch→Lead locks قبل current permission/native100 proof؛الاستدعاء الداخلي لا يتجاوز هذه الضوابط. لا يستعملها Customer AI بانتحال موظف أو باسترجاع session من artifact تاريخية. AI/Form capture تبقى معطّلة حتى تنفيذ separate execution/action proofs. Native100 وmigration checksums القائمة ثابتة؛راجع [lead-qualification-results.md](lead-qualification-results.md).

## مراجعة Customer AI inbound المحجوبة — migrations107–109

طبّق migrations قبل تحديث webhook/events worker. الرسائل الجديدة المقبولة بعد HMAC تملك immutable authentication receipt؛لا backfill ثقة للأحداث القديمة. من Lead→Conversation→**مراجعة تنفيذ AI** تظهر محاولات AI المحجوبة ذات المصدر الموثّق ووقت/Knowledge version وسبب الحجب وتغيّر السياق. Current Lead ownership/session تتحكم بالقراءة؛Human takeover يبقي التاريخ ويوقف إنشاء AI attempts للوارد التالي. هذه المرحلة لا تفعّل runtime أو inference أو approved actions.

`AI_LIVE_DATA_TRANSFER_DISABLED` حجب مقصود وفق موافقة المستخدم؛لا تتجاوزه بتعديل DB/secret/env أو test controls. `AI_PROCESSING_NOT_READY` تبقى حالة Attention القائمة؛يمكن للموظف المخوّل أخذ المحادثة عبر Takeover الحالي. لا تعِد تشغيل terminal execution artifact أو تحوّلها إلى Payment/Qualification proof. Recovery لوارد فشل أثناء Audit تستعمل event retry/review القائمة حسب الصلاحية،مع idempotent message/journal capture. افحص آخر scoped error/history دون طباعة credentials أو raw payload. التفاصيل في [ai-customer-inbound-provenance.md](ai-customer-inbound-provenance.md).

## Published Campaign Knowledge للموظف

منCampaign Knowledge setup: upload→durable scan→explicit approval→Draft save→Publish؛منLead→Human Conversation→**عرض معرفة الحملة** يقرأالموظفlatest Published version ويحملapproved files فقط. Agent لايدخلsetup/review/Draft حتىلوكانملفمنشورًايمكنهقراءتهبـLead scope. لاModel/Profile أوConnection credential مطلوبةللقراءة المحلية. عند`AI_PUBLISHED_KNOWLEDGE_CHANGED` أعدالقراءة؛لاforce older version أوraw storage URL. عندstorage integrity failure تتوقفbytes وتظهر503؛افحصmanaged private storage/history؛لاrelabel الملفلتمريرالفشل. Assignment/session/controller/Branch revoke تحجبالتحميلبعدI/O أيضًا. التفاصيلفي[ai-approved-campaign-knowledge-read.md](ai-approved-campaign-knowledge-read.md).

## Human Copilot summary وAI live transfer disabled — migrations104–106

طبّقmigrations المعتادة. منAI setup اخترcurrent SUMMARIZATION Profile للحملة/Branch بحسبالصلاحيات؛منLead→Conversation يراجعالموظفمصادرالملخص وحقائقDB دونprovider call. Inference فيالتشغيل الافتراضي معطّلة بـ`AI_LIVE_DATA_TRANSFER_DISABLED`،والزر يوضحعدمavailability؛لاتتجاوزها بتعديلenv أوDB أوtest injection. `worker:ai` تستهلكreadonly kinds وتblock المهام القديمةبلاcredential access أوcustomer-data HTTP. هذاالقيدمقصودبناءًعلىتصريحالمستخدم،وليسفشلconnection catalog أوBusiness prerequisite مجهول.

فيisolated tests فقط تُحقنadapters صراحةمعHTTP mocks وsynthetic data. Source review→generate→QUEUED/RUNNING→COMPLETED/FAILED/BLOCKED،وتُعرضgeneratedAt/stale/history وsensitive omissions. بعدsource/context change راجعالسجل ثمrequest جديدة؛لاreset أوتغييرhistorical summary. بعدauth failure أصلحcurrent managed Connection/Profile وcatalog منSetup،وبعدcurrent access revoke لايُعاداستخدامالطلب القديم. لاcustomer send/Payment/Enrollment mutation منCopilot. العقدوحدودVerified/Live pending في[ai-human-copilot-summary.md](ai-human-copilot-summary.md).

تعليماتSimulation التاريخية أدناه تشرحworkflow المنفذة،لكنprovider inference الحالية كذلكlive-disabled وتحتاجisolated HTTP mocks؛لايعنيتشغيلworker تفعيلنقلالبياناتالحية.

## Campaign AI Simulation — migration103

طبّق migrations وشغّل `npm run worker:ai` كعمليةinfrastructure معنفسDB/credential encryption deployment configuration. هذهخدمةserver؛Super Admin/Manager يديرانConnection/Profile/catalog/language/Published Knowledge وSample question منCampaign UI دونCLI أوتعديلserver. شاهدstate/attempts/failure/source coverage/original trace فيSimulation history. QUEUED طويلةتحتاجفحصworker health/service؛FAILED تعرضcode آمنة؛BLOCKED تعنيcurrent scope/session/config تغيرت. صحّحالإعدادوصلاحيةالمستدعي،حدّثالسياق،ثمأنشئاختبارًاجديدًا. لاreset/replay تاريخيأوDB override.

lease60s/timeout20s/attempt budget5/queue cap10 peractor-Campaign قيمتقنية؛monitor pending age وFAILED/BLOCKED منالسجل،واضبطworker capacity منقياساتالبيئةقبلProduction acceptance. providernetwork/rate/5xx تُعادبحدمحدود؛auth/model/refusal/incomplete/invalid outputs نهائية. لايُرسلأيCustomer message ولايتغيرPayment/Enrollment. HTTP mocks مخصصةللاختبارات،وLive Verification Pending External Credential/Approval. العقدوالخطواتفي[ai-campaign-simulation.md](ai-campaign-simulation.md).

## Alma financial baseline — checkpoint086

طبّق migrations001–086 وشغّل payment worker كعملية infrastructure المعتادة؛ أصبحت تشمل independent read cycle. من Payment setup → Alma اختبر Merchant وافحص offers ثم جهّز callback، ومن Payment Methods أنشئ Method بEUR وBranch/Agent/Campaign availability. من Lead اختر الخطة صراحة والمبلغ وفق provider limits، واحفظ request؛ راقب issuance وLink وverification/Payment/Enrollment/history. لا server code/DB override من الإدارة.

Unsigned IPN وreturn وACK ليست proof. عند UNKNOWN لا تنشئ request بديلة لنفس محاولة الدفع ولاreset/POST replay؛ independent read تسوي الأصل، وقد تستعيد OPEN Link دون ACK. بعد Confirmed/terminal proof يختفي الرابط؛ تاريخ UNKNOWN باقٍ. عند read Needs Attention أصلح current key لنفس original Merchant/Mode واختبره ثم استخدم **السماح بإعادة الفحص المستقل** مع السبب. لا تطلب review جديدة إذا سُوّي المال وprocessed read، ولا تعدّل التاريخ عبر SQL.

147/57/26 وfocused3/3 و001–086/build/typecheck ناجحة محليًا فقط. **Mock/Sandbox Verified** = actual adapters معHTTP mocks/Local Browser؛ لا حساب Sandbox خارجي. **Live Verification Pending External Credential/Approval** يتطلب merchant test account/key/HTTPS callback والتفويض الخارجي المقصود قبل ادعاء وصول Alma أوfinancial verification حيّة. لا Production credentials/deployment لهذه checkpoint. Bank Transfer التالية.

## Alma read-only recovery — checkpoint085

بعد migrations001–085، من Payment setup → Alma، أصلح key من داخل المنصة وافحص Authentication لنفس original Merchant/Mode. في الإشعارات غير المتحققة اختر **تاريخ الفحص المستقل**، وراجع state/error/attempts ثم أدخل **سبب إعادة الفحص المالي** واضغط **السماح بإعادة الفحص المستقل** عندما تكون Needs Attention. هذه موافقة reads محدودة، وليست تأكيد دفع. لا تستخدم DB/CLI لإعادة تهيئة budget أوintent أوPOST. عند الاستنفاد تضيف الموافقة خمس reads مع إبقاء التاريخ؛ المفتاح لا يظهر بعد الحفظ.

Wrong account/mode/current version/auth/session تُرفض؛ صحّح الاتصال واختبره قبل الموافقة. تابع history من الواجهة، والموافقة المتزامنة لا تتكرر. 147/57/25 وfocused1/1 و001–085/build/typecheck ناجحة محليًا؛ production read tick/Alma Checkout وLead مالية لم تُفعّل بعد، ولا financial Browser end-to-end أوLive verification. **Live Verification Pending External Credential/Approval**.

## Actual independent read worker — checkpoint084

Migrations001–084 و147unit/57PostgreSQL/25Edge regression ناجحة. Original credential anchor وread worker/UNKNOWN reconciliation مثبتةباستخدامactual HTTP mocks؛function تعملصراحةفيintegration،ولاproduction read tick أوAlma Checkout/Lead financial UI بعد. Read retry/poll budget5 وmerchant lease60s قيمtechnical قابلةللمراجعةبقياساتالبيئة،ليستbusiness capacity أوLive Verification.

UNKNOWN لاsecond create؛read تستعملoriginal TEST/LIVE context والkey snapshot حتىبعدcurrent connection rotation. OPEN أو503 قدتعيدreadonly retry ضمنbudget؛interruption تحفظattempt ويُرفضlate result. نفادbudget أورفضالهوية/المفتاح يحتاجNeeds Attention. لاreset budget/anchor أوتعديلhistory فيDB؛المرحلةالتاليةتوفرexplicit scoped readonly recovery منUI. Live Verification Pending External Credential/Approval،لاexternal Sandbox account أوproduction deployment.

## Independent financial proof boundary — checkpoint083

Migrations001–083 و145unit/57PostgreSQL/25Edge regression ناجحة. unsigned notifications تُحفظمعindependent read jobs،لكنAlma read worker/financial registry/UI لمتُفعّل بعد؛لاmanual DB claim أوPayment insertion كتشغيلمنتج. claim native فيintegration fixture فقط. IPN/status=authorized/return page/ACK ليستإثباتًا؛original exact-money captured read هيالسلطةقبلPayment/Enrollment.

Proof/history لا تُعدل،وPending/Confirmed وEnrollment تحافظعلىmonotonicity وAudit/Activities الذرية. UNKNOWN بلاreplay أوreset؛الخطوةالتاليةoriginal credential anchor وactual bounded read worker/Needs Attention/recovery وUI. Live Verification Pending External Credential/Approval،ولاexternal Sandbox account أوproduction credentials لهذهالبوابة.

## Alma durable issuance boundary — checkpoint 2026-10-08

طبّق migration082 معالبقيةعلىبيئةمحددة؛لاعدل081 أوintent/history بعدالتطبيق. One-write marker وnative Audit/current authorization بعدpreflight مثبتةباختباراتlocal mocks/PostgreSQL،لكنAlma ليستفيproduction financial registry أوLead issuance UI حتىاكتمالconfirmation/Enrollment/repair. لاتستخدمcredentials حقيقيةلهذهالبوابة.

UNKNOWN أوworker interruption تعنيNeeds Attention؛لاreset job/attempt/marker أوsecond create أوinvented idempotency key. Original-account independent read هوالخطوةالتاليةللتسوية،ولم يُربطماليًا بعد. رجوع العميل/authorized/ACK/IPN UNVERIFIED لاPayment proof. اختبارات145/57/25 و001–082 ثابتة؛Browser regression فقطلاAlmafinancialE2E،Live Verification Pending External Credential/Approval.

## إعداد واستقبال إشعارات Alma غير الموقّعة — checkpoint مثبتة 2026-10-08

بعد migration081 ومن Payment setup → Alma افحص Authentication، وأدخل سببًا ثم **تجهيز callback لـAlma**. العنوان server-generated من أصل التطبيق ويُرفق بطلب الدفع عند اكتمال issuance؛ لا يُطلب سر توقيع أوتعديل source/DB من الإدارة. HTTP المحلي ليس استقبالًا عامًا من Alma. نسخ URL وتفعيلها لا يثبت وصولًا حيًا أوالدفع، وAlma المالية لا تزال غير مفعّلة.

راجع **إشعارات غير متحققة** وتاريخ callback. `UNVERIFIED` تعني مرجعًا مستلمًا فقط، بلا Payment/Enrollment. لا تختبر بـProduction credentials أوcustomer claim. تعود duplicate لنفس المرجع دون سجل أصلي جديد. 429 تعني حد IP أوالضغط على Connection؛ صحّح السبب وأعد notification وفق حدود التشغيل، دون إنشاء دفع جديد. الحد الافتراضي600 مرجع جديد/ساعة/Connection ويمكن ضبط infrastructure `PAYMENT_NOTIFICATION_HOURLY_LIMIT` من1 إلى10000؛ لا تسجّل query strings أوsecrets.

Disable Connection لا توقف callback تاريخية؛ لإيقافها اختر **تعطيل callback لـAlma** مع السبب. **إعادة تفعيل callback لـAlma** تتطلب حسابها وإعدادها الأصليين الحاليين وversion صحيحة؛ بعد rotation جهّز endpoint جديدة، ولا تعِد كتابة التاريخ أوتجاوز الحماية عبر DB/CLI. **Live Verification Pending External Credential/Approval**؛ تحقق الاستقبال والمال الخارجيان يحتاجان حساب اختبار/موافقة منفصلة، والتفاصيل في [Alma integration](alma-integration.md).

## حدود Alma hosted protocol — 2026-10-08

Contract creation/independent read وno-replay kernel موجودة ومختبرةمحليًا بالعقد HTTP،لكنhosted issuance/IPN الماليينغيرمفعّلينفيruntime بعد. لاCLI/DB override لتسجيلAlma أوإصدارLinks؛الsetup Authentication/Offers/eligibility وحدهاهيالمساراتالحالية. UNKNOWN تعنيعدممعرفةنتيجةwrite ولا تبررsecond create/key؛success return وGETIPN pid لا تؤكدالدفع. التاليnative durable single write وauthorization recheckقبلPOST وindependent proof/repair/Lead UI؛Live Verification Pending External Credential/Approval. [Alma integration](alma-integration.md) تصفالحمايةوحالةكلprerequisite.

## فحص أهلية مبلغ وخطة Alma — 2026-10-08

شغّل migrations حتى080. من Payment setup → Alma افحص Authentication/Offers ثم أدخل مبلغ EUR بأرقام إنجليزية ونقطة عشرية واختر خطة allowed صراحة. زر **فحص أهلية خطة Alma** يقيّم المبلغ والخطة فقط؛راجع result money/plan/merchant/mode/history. لا اختيار افتراضي أوcustomer credit approval أورابط/Payment/Enrollment منالفحص. PAYMENT_AMOUNT_PRECISION_INVALID/AMOUNT_INVALID ترفض rounding/zero/int32 overflow قبل I/O؛false eligible تعني عدم أهلية الخطة للمبلغ دونتأكيدفشل دفع. provider/auth failure finite وتتطلبتصحيح الاتصال وإعادةفحص؛rotation/disable لا تحذفhistory. Actual eligibility HTTP mocked محليًا؛Live Verification Pending External Credential/Approval.

## فحص عروض Alma — 2026-10-08

شغّل migrations حتى079. من Payment setup → Alma احفظ الاتصال ثم **فحص عروض Alma**؛ العملية قراءة current Merchant وfee plans فقط. راجع allowed والخطط والتأجيل وحدود purchase amount بالسنتات، والهوية/config version وhistory. العروض ليست أهلية العميل النهائية؛ لا default plan مختلقة ولا currency capability مستنتجة منها. Failure/rotation تزيل current offers ويحتاج الاتصال فحصًا جديدًا؛ التاريخ باقٍ. `PAYMENT_FLOW_NOT_READY` تظل صحيحة حتى تفعيل financial baseline؛ لا DB/CLI override. الاختبارات المحلية126unit/54PostgreSQL/24Edge ناجحة؛ Live Verification Pending External Credential/Approval.

## إعداد Alma Authentication — 2026-10-08

شغّلmigrations حتى078 علىDocker PostgreSQL. منPayment setup اخترAlma وConnection scope المسموحة وTEST،واتبعتعليماتالمزود للحصول علىمفتاحSandbox مخصص؛الحفظ مشفّر وTest authentication قراءةMerchant فقط. راجعcurrent identity/version/history والfinite error،ودوّرالمفتاح/disable/reconnect منUI. `PAYMENT_FLOW_NOT_READY` مقصودةفيهذهprerequisite ولا تعنيPayment confirmed؛لاCheckout/IPN ماليةمفعّلةبعد. المصدر والتفاصيل في[Alma integration](alma-integration.md)،والتحققبHTTP mocks فقطوالLive pending.

## تشغيل PayPal المالي — 2026-10-08

راجع [PayPal financial flow](paypal-financial-flow.md) لإعداد credentials/Merchant ID/Webhook/Branch Method من UI، ثم إصدار Link وطلب capture وتتبع attempts/financial confirmation/separate Enrollment. `PAYMENT_APPROVAL_REQUIRED` تحجب capture حتى موافقة PayPal وطلب جديد بصلاحية حالية؛ UNKNOWN أوexhausted window لا تعني فشل الدفع ولا تبرر مفتاحًا جديدًا تلقائيًا. historical receipt recovery للقراءة فقط من Payment webhooks مع Provider/Merchant ID/mode ثابتة. شغّل migrations حتى077 وpayment worker الحالي؛ التطوير والاختبارات تعتمد Docker PostgreSQL لاembedded-postgres. التحقق الخارجي pending، والتفاصيل والأعداد الحالية في progress/coverage؛ النصوص السابقة تاريخية عند تعارضها مع هذا المسار.

## هوية PayPal receipt وorder أثناء التحقق

Capture ID فيالإيصال التاريخي ليستOrder ID المستخدمةلـhosted checkout. الأصل المشفر وresource ID لا يتغيران؛related order تستخدمlookup فقط. غيابها لا يعالج باختيارLead أوorder عشوائية أوcustom_id وحدها،ويبقىNeeds Attention عندتفعيلالتدفق. CHECKOUT.ORDER.APPROVED ليستإيصالcapture؛تحتاجdurable capture مستقلة ثمtrusted independent read قبلPayment/Enrollment.

Standalone decoder المختبرةلمتُسجل فيfinancial runtime بعد؛الحالةالفعليةللjobs الحاليةPAYMENT_RECEIPT_PROFILE_UNSUPPORTED كماسابقًا،ولاworker تتصلبOrders/capture لمجردnormalization. عندتفعيلDurable capture/native proof لاحقًا،PAYMENT_CAPTURE_FLOW_NOT_READY تعنيغيابمسارcapture الآمنولايمكنتجاوزهابتأكيديدوي أوsuccess-page claim. لاCLI/DB action تشغيلي لهذهالمرحلة؛Live Verification Pending External Credential/Approval،ولاPayPal financial end-to-end claim.

## إعداد المستفيد المتوقع في PayPal

من Payment setup → PayPal أدخل **PayPal Merchant ID المتوقع** للحساب Business المقصود؛ فيTEST استخدمSandbox Business المرتبطةبالتطبيق. [تعليماتPayPal](https://www.paypal.com/us/cshelp/article/how-do-i-find-my-secure-merchant-id-on-my-paypal-account-help538) تعرضAccount Settings → Business information. المعرف13 محرفًا ضمنpattern الرسمية؛ ليسClient ID أوApp ID أوemail. يمكنتركهفارغًا عندإعدادAuthentication فقط،ولايتحولذلكإلىجاهزيةإصدارروابط.

احفظثمراجع **تاريخ إعداد مستفيد PayPal**؛records تعرضالقيمةأوعدموجودها ونسخةالإعداد/البيئة/دورالفاعل،دونالأسرار. Manager يديرفرعهفقط،Super Admin يتعاملصراحةمعOrganization shared،Agent ممنوعة. تغييرالقيمةأوالبيئةيسقطالفحوصالحالية،والسرالمحفوظيُحتفظبهإنلمتدوّره. clear لا تحذفالتاريخ. هذهexpectation ذاتAudit،وليستهويةمفحوصةأوإثباتPaid/capture/currency capability.

`CONNECTION_VERSION_CONFLICT` عندحفظdraft قديمةتحتاجإعادةفتحالاتصالومراجعةالإعدادالحاليثمsave مقصودة؛Refresh وحدها لا تتجاوزversion الأصليةللform. DISABLED تمنعedit/fحصًا جديدًاوتسمحقراءةالتاريخ؛Reconnect يحتفظبالمستفيدويحتاجفحصًا جديدًا. لاتغيرDB أوتستعملCLI لتجاوزconflict أوتفعيلfinancialProcessingReady؛ PayPal الماليباقٍقيدالتنفيذ وحالةLive Verification Pending External Credential/Approval.

## حالة PayPal Orders/capture قبل تفعيل المسار المالي

عقد Orders create/read وcapture وindependent capture proof موجود ومختبر بـHTTP mocks. لم يُفعّل إصدار روابط PayPal أوcapture worker أوPayment/Enrollment لهذهProvider بعد؛ لا تحاول تشغيله يدويًا بـCLI أوتعديلDB. setup الحالية تظلAuthentication وsigned Webhook receipt فقط، وfinancialProcessingReady=false. APPROVED تعني موافقة العميل وليستدفعًا، وPENDING ليستPaid؛success/cancel لا تؤكدالمال.

المرحلة التالية تضيفexpected merchant منواجهةالإدارة ثمdurable order/capture وnative proof/UI. لاexpiry مصطنعة أوcurrency/account readiness مختلقة. عندتفعيلها ستكونorder/capture keys مستقلتين وثابتتين، وUNKNOWN يحتاجrecovery ضمنretention الموثقة، دونkey بديلة أوhidden retry. لا حسابخارجيأوSandbox credentials حقيقيةاستُعملت فيالتحقق؛ Live Verification Pending External Credential/Approval. راجعprogress/coverage للحالةالمثبتة والاختبارات، ولا تعتبروجودadapter standalone إكمالProvider.

## إعداد PayPal Webhooks

افتح Connection PayPal منPayment setup، ثمأدخلreason وجهّزcallback. داخلPayPal Developer Dashboard → Apps & Credentials افتحREST App نفسها فيبيئةSandbox أوLive المقصودة،ثمWebhooks → Add Webhook. انسخpublic HTTPS callback والأحداثالأربعةالمعروضة؛احفظWebhook ID فيالمنصة. لاSigning Secret ولاcertificate يرفعهاالمستخدم. callback المحليةHTTP لا تستقبلProvider عامة؛ النشر يحتاجHTTPS443. [دليلPayPal](https://developer.paypal.com/api/rest/webhooks/rest/).

Test payment endpoint يقرأإعدادApp ويقارنURL والevents؛ ليستsigned-delivery proof. أرسلactual sandbox event منApp نفسها ثمRefresh للتحقق منوصولموقع. generic Simulator تستخدمWEBHOOK_ID وتُرفضلهذهApp-bound endpoint؛ لا تعتبرهاfinancial proof. current configuration/endpoint verified/signed delivery verified مستقلة،ولاWebhook Ready وحدهاfinancialProcessingReady. فيهذهالمرحلةالماليةPayPal غيرمفعلة؛ الإيصالاتمحفوظةوتظهرNeeds Attention/PAYMENT_RECEIPT_PROFILE_UNSUPPORTED دونPayment/Enrollment. لا تعالجهابإدخالمبلغأوالتأكيداليدوي؛ يلزمfinancial adapter/order/capture verification قبلإصدارالروابط.

PAYMENT_WEBHOOK_SIGNATURE_INVALID ترفضأصلًا غيرموقعأومتغيرًا أوWebhook ID/بيئة/certificate URL/time/certificate غيرصالحة؛ لاraw error/secret فيlogs. PAYMENT_CERTIFICATE_UNAVAILABLE/BUSY تعيد503 حتىيعيدالمزوّدالمحاولة،ولاتحفظunsigned receipt. لاRetry خلفيخفيذلك. تتطلبrotation Callback جديدة؛ احتفظبالقديمةإلىتسويةpendingmoney. Connection rotation/disable لا يحذفالإيصالاتولايفرضcurrent requester علىhistorical money؛ disable Endpoint نفسهايوقفاستقبالها. UI/history/events paginated وManager فرعهفقط/Agentdenied. حالتناMock/PostgreSQL/Local Browser Verified بعدالاختباراتالمثبتةفيprogress،وLive Verification Pending External Credential/Approval.

## إعداد PayPal Authentication

منIntegrations/Payments اختراتصالًا جديدًا وProvider=PayPal ثمTEST أوLIVE المقصودة. أنشئREST App لحسابBusiness منPayPal Developer Dashboard → Apps & Credentials فيالبيئةنفسها،وأدخلClient ID وClient Secret معًا. للتطويراستخدمSandbox مخصصة؛ الاختباراتفيالمشروعsynthetic HTTP mocks/local PostgreSQL/Edge ولا تتصلبحسابPayPal حقيقي. [تعليماتPayPal الرسمية](https://developer.paypal.com/api/rest/authentication/).

احفظالاتصالثمTest authentication. VERIFIED وWARNING تثبتانقبولالتطبيقcredentials فقط؛ ليستحسابالمستفيدأوcheckout/capture/Callback/Payment confirmation. لاStripe options/Endpoint form لهذهالمرحلة،ولاPayPal financial readiness. token/oauth scope لا تصلإلىالشاشةأوAudit. للrotation افتحالاتصالوادخلpair كاملة؛ اتركالحقلينفارغينللاحتفاظبالمحفوظة،ولاmix معStripe key. لايعادعرضالمحفوظة؛ تغيرconfig/credentials يسقطverification وتحتاجإعادةtest. Disable يمنعفحصًا جديدًا ويحفظالتاريخ؛Reconnect يعيدNOT_CONFIGURED وتتطلبtest مقصودة. Manager يديرفرعهفقط،Super Admin جميعالنطاقات،Agent لايقرأsetup/credentials/history.

AUTH_EXPIRED/PAYMENT_PROVIDER_AUTH_FAILED تحتاجمراجعةApp/environment/pair وصلاحياتهافيالمزوّد؛ RATE_LIMITED/UNAVAILABLE تحتاجإعادةفحصمقصودةبعدزوالالسبب. SUPERSEDED تعنيوصولنتيجةقديمةبعدedit/rotation/disable أوprobe أحدث؛ BLOCKED تتضمنسحبالجلسة/الصلاحيةأوتعطيلالفرع. التاريخيبقىمخفيالأسراروpaginated،ولاlatest success تستبدلnewer failure. لاCustomer claim أوsuccess page تؤكدPayment أوEnrollment. الحالةLive Verification Pending External Credential/Approval؛ PayPal ليستend-to-end مكتملةبعد.

## أخطاء normalization للإيصالات

`PAYMENT_RECEIPT_PROFILE_UNSUPPORTED` تعني غياب adapter runtime لهذا Provider؛ لا تعالجها بنقل الإيصال أوتغيير الحساب أوإضافة بيانات يدويًا. `PAYMENT_RECEIPT_CONTENT_INVALID` تعني تعذر قراءة الأصل المشفر أو عدم تطابق decoder/identity/schema؛ تحقق من deployment encryption key والنسخة والتاريخ عبر فريق التشغيل، مع حفظ الأصل واتباع backup/restore المعتمدة عند فساد البيانات. هذه مشكلة بنية/تكامل، وليست سببًا لاعتبار الدفع فاشلًا أوConfirmed. Credential repair للقراءة لا تصلح فساد الأصل نفسه.

الأحداث الموثوقة غير المدعومة تعرضIGNORED دونfinancial retrieval. الأحداث المدعومة تحتاج server-created dispatch وaccount/mode/resource/intent/exact-money proof كما سابقًا. Audit التحقق تحفظreceiptProfile/receiptSchemaVersion لتتبع النسخة المستخدمة دونraw claims/secret. لا Provider إضافية متاحة بسبب وجودContract أوunit fake وحدها؛ القائمة الحاليةStripe v1 فقط، وLive verification باقية.

## مشاركة رابط الدفع من المحادثة

من Lead details حدّث **طلبات روابط الدفع** ثم اختر **تجهيز رسالة برابط الدفع** لرابط صادر وصالح. يظهر اختيار الرابط في **محادثات العميل**؛ التجهيز لا ينشئ Message أو يرسلها. اختر Conversation المطلوبة أو افتحها من زرها الحالي، وتأكد من Human controller والإذن وحالة عدم التواصل. الإدراج يحتاج فعلًا صريحًا ويقرأ الرابط الحالي مرة أخرى؛ إذا أُكد الدفع أو انتهت/اكتملت Session قبل الإدراج يظهر عدم إتاحة الرابط ويبقى النص السابق.

للنص الحر استخدم **إدراج رابط الدفع في النص**؛ يضاف URL إلى draft الموجودة. خارج نافذة الرد استخدم القالب المعتمد المسموح للحملة: **استخدام رابط الدفع لهذا المتغير** يضع URL في BODY parameter المحددة، أو **إدراج رابط الدفع في زر URL** إذا كان prefix القالب متوافقًا. عدم توافق destination يعطي `PAYMENT_TEMPLATE_URL_INCOMPATIBLE`؛ اختر قالبًا مناسبًا ولا تغيّر target تلقائيًا. تجاوز الحد الحالي للمتغير يرفض الإدراج؛ استخدم نصًا ضمن النافذة أو قالب زر متوافقًا بدل تقصير الرابط أو تغييره عشوائيًا.

راجع الرسالة ثم **وضع الرسالة في قائمة الإرسال**. QUEUED ليست SENT؛ تابع **عرض الرسائل** وdelivery/attempt history وerror/recovery الحالية. DNC/التحكم/القالب/الصلاحيات/النافذة/صحة Sender تحرس Queue وWorker، وreplay بنفس المفتاح لا ينشئ رسالة ثانية. الإرسال والنسخ وفتح الرابط لا تؤكد الدفع؛ تأكيد المزود الموثوق وحده ينشئ Payment/Enrollment. لا Messaging credentials أوpayment secrets للـAgent، ولاprovider CLI أوتعديل DB مطلوب للمشاركة.

## استرداد التحقق من إيصال بمفتاح تاريخي ملغى —068–069

إذا ظهرت `NEEDS_ATTENTION/PAYMENT_PROVIDER_AUTH_FAILED`، صحّح صلاحية القراءة لدى المزود، أو دوّر المفتاح من **إعداد الدفع** ثم افحص خيارات Connection الحالية. يجب أن يبقى provider/account/mode مطابقًا للحساب الذي أصدر الطلب. لا تنقل الإيصال إلى حساب مختلف ولا تنشئ Link بديلة لإخفاء نتيجة غير مؤكدة. بيانات الاتصال لا تظهر كاملة بعد الحفظ ولا تُعدل في DB أو server files.

من **Webhooks الدفع** أدخل سببًا، واختر **استخدام بيانات الاتصال الحالية المفحوصة لهذا الإيصال** ثم **إعادة التحقق من الإيصال**. Super Admin أو Manager المخولة للاتصال فقط تستطيع الموافقة؛ Agent أو Manager فرع آخر ممنوعة. Backend تعيد فحص الجلسة والنطاق ونسخة الاتصال وخيارات الحساب وعدّاد المحاولات. فشل version/account/options يستلزم تحديث الصفحة وتصحيح الربط، ولا يُتجاوز بمحو التاريخ.

الاسترداد يحفظ credential snapshot مشفرة مستقلة للقراءة فقط. الطلب الأصلي وبيانات إنشاء الدفع وحدود POST وidempotency لا تتغير. إذا استُنفدت خمس قراءات، هذا الاختيار يجيز خمس قراءات إضافية؛ لا تصفير للعداد أو التاريخ ولا تمديد تلقائي. بدون هذا الإقرار لا تُفتح نافذة مستنفدة. بعد worker، حدّث الأحداث وافتح **محاولات تأكيد الإيصال**؛ تظهر البيانات البديلة المعتمدة وعلامات النجاح والفشل، مع pagination. `PROCESSED` تعني التحقق من الإيصال؛ راجع Lead لمعرفة Payment وEnrollment، ولا تعتبر مجرد retry أو signed callback تأكيدًا للدفع.

اختبارات هذه المرحلة تستخدم مفاتيح اصطناعية وprovider mocks مع PostgreSQL وBrowser محليتين فقط. لا Live Provider Verified أو production credential؛ لا إجراء CLI/DB recovery تشغيلي مطلوب.

## تشغيل وإدارة Worker المالية —064–067

بعد migrations والبناء، شغّل `npm run worker:payments` كservice منفصلة مع deployment `DATABASE_URL` و`CREDENTIAL_ENCRYPTION_KEY` نفسها المستخدمة فيAPI. Development/test تعتمد Docker PostgreSQL وmocks فقط؛ لا تستخدم CLI بمفتاحprovider حقيقي لتهيئةProduct. زيادة replicas ممكنة وSKIP LOCKED/merchant lease تمنعparallel writes للحساب نفسه؛ راقب DB pool لكلreplica. Worker تعالج حتى10 receipt/dispatch pairs ثم تنتظر2s، وتغلق graceful معSIGTERM. خطأSQL/worker لايحذفJobs أوhistory؛ lease60s تعيد recovery معINTERRUPTED والمحاولةنفسها لايعاداستعمالها.

منConnection UI جهّزAuthentication وAccount options وWebhook/current signed verification. Restricted Key تحتاجCheckout Sessions create/read وAccount read وpermissions التابعةللإنشاء inline لدىالمزود، إضافةBalance/Country Specs/Webhook Endpoints read للفحوص الموجودة؛ Provider رفضالصلاحية يظهرfailure ولايجعلالدفعConfirmed. UIتحفظcredentials مشفرة. Shared Connection يربطهاRoot بالMethod صراحة؛Agent تستخدمحسبLead/Method availability دونوصولللsetup/secret. Current Method readiness مشتقةمنcurrent options/Endpoint، ولاتعتمدعلىauth-probe cached financial flags.

حفظطلبLead يُنشئ QUEUED وPAYMENT_LINK_REQUESTED مرةواحدة. حدّثطلباتالدفع لمتابعةRUNNING/RETRY/ACCEPTED/FAILED/BLOCKED/NEEDS_ATTENTION وسجلالمحاولات. ACCEPTED تضيفPAYMENT_LINK_CREATED ورابطsafe HTTPS مشفرمخزن؛ copy/open متاحللمخولعلىLead الحاليةفقط. رابطمنتهي أوPayment Confirmed/Expired/Failed لاتعرضURL. النسخليسإرسالًا؛ إذاشاركتعبرMessaging يجبالمسارالمركزي للقواعدالموجودة، لاprovider send جانبية. فتحرابطأوصفحةsuccess/cancel أوclaimلايؤكدPayment أوEnrollment.

منWebhook history تابعQUEUED/RUNNING/RETRY/PROCESSED/IGNORED/NEEDS_ATTENTION وerrorcode ومحاولاتverification دونraw customer data. PROCESSED لايعنيPaid: راجعLead payment status. Receiptموقّعةتحتاجمطابقةserver dispatch وGETموثوقللحساب/الجلسة/mode/amount/currency؛unmatched setup testevent قدتظهرNEEDS_ATTENTION بدونPayment. عندفشلالفحصصححالسببثمأدخلreason وأعدالتحقق منUI؛ النافذة التلقائية خمس محاولات، والتمديد الصريح للقراءة فقط موضح في068–069 أعلاه. duplicate callback لا تجدد الميزانية ولا تنشئ Payment أخرى. Agent ممنوعةمنConnection recovery. Connection rotation/disable أوانتهاءجلسةrequester لايوقفhistorical confirmation بمفتاحintentالمحفوظ؛احتفظبالEndpoint القديمة حتىتسويةمدفوعاتها.

UNKNOWN/INTERRUPTED تعني قبولًا قد يكون حدث؛ لا تنشئ key بديلة أوتعدّلDB لإزالةambiguity. Worker تحافظ على params/key/first-dispatch/retention وتتوقف قبل انتهاء24h Stripe window مع ميزانيةI/O كاملة. Receipt موثوقة قبلACK يمكنها إثبات الدفع؛ recovery عند وجودها لا تعيدPOST. Native guards تحفظ attempt/receipt/confirmation/Enrollment history. عند trusted PAID تُحفظ Confirmed Payment وEnrollment منفصلة وActivities/Audit atomic، بدون إغلاقLead تلقائي. استرداد read-only credential موضح في القسم068–069، ومشاركة الرابط منUI موضحة في القسم الأول أعلاه؛ multi-provider ما زال ضمن baseline التالية، ولاLive verification.

الأقسام063وHosted Checkout التاليةتوثيقالمراحل السابقةقبلتوصيلworker؛سلوكQUEUEDوالpipeline أعلاههيالحالية. لاتشغّلintegration/Browserمعًالأنهمايفرغانقاعدةtestالمعزولة.

## حفظ طلب رابط دفع — مرحلة063

من Lead details تظهر **طلبات روابط الدفع**. اختر Method جاهزة وأدخل amount بأرقام إنجليزية ونقطة عشرية وcurrency مسموحة؛ لا rounding أوscientific notation أوفواصل آلاف. readiness للحفظ تتطلب Method/Campaign/Agent availability الحالية، active Branch،authentication/options من Connection version الحالية وcharges enabled، وEndpoint configured/provider verified مع signed delivery. Super Admin يربط shared Connection بMethod صراحةً؛ Manager/Agent تستخدمها ضمن Lead scope دون رؤية الحساب أوcredentials. إذا تغيرت Method بعد عرضها، حدّث الخيارات بدل إعادة استخدام version قديمة.

**حفظ طلب** يسجل `PAYMENT_LINK_REQUESTED` مرة واحدة مع مبلغ canonical وMethod name؛ ليس `PAYMENT_LINK_CREATED`. يظهر تاريخ `PREPARED` وغياب Customer URL. لا ترسل الطلب كأنه Link ولا تعتبره Paid/Enrolled، ولا تعدل صفوف DB لإصدار رابط. لا worker مالية مفعلة في هذه checkpoint؛ durable dispatch وtrusted confirmation/Enrollment التالية يجب أن تستقر قبل الإرسال المالي. Provider rotation/disable تحفظ intent الأصلية وencrypted credential/account/mode snapshot، وLead reassignment تغير الوصول للتاريخ حسب current Lead access. technical return targets تأتي من APP_ORIGIN؛ success/cancel page لا تؤكد الدفع.

الفحص الحالي يستخدم Docker PostgreSQL وخيارات/signatures اصطناعية وProvider mocks؛ لا external account أوLive Stripe أوproduction credentials. قواعد التطوير والاختبار منفصلتان، ولا تُشغّل integration وBrowser suites معًا لأنهما تفَرغان قاعدة الاختبار المعزولة.

## Hosted Checkout profile الحالية

money validation وStripe create/retrieve adapter متاحة تقنيًا ومختبرة بمزود HTTP وهمي، لكنها غير موصولة بعد بـLead Link API/worker/UI أوPayment confirmation. لا تستخدمها من CLI بcredential حقيقية لتفعيل سلوك مالي؛ التشغيل المعتمد يأتي من application service والواجهة في المرحلة التالية. لا زر إنشاء صوري أوجاهزية true بسبب وجود adapter وحدها.

عند اكتمال UI التالية: Restricted Key تحتاج Account read وCheckout Session create/read والصلاحيات المطلوبة لإنشاء price/product inline حسب مزودها. charges_enabled=false تمنع إنشاء جديد ولا تمنع retrieval تاريخية. UNKNOWN بعدPOST تعني احتمال قبول المزود؛ لا تغيّر intent/idempotency key أوتعاملها كرفض ثمتنشئ duplicate. Worker يجب أن تحفظ first dispatch و24h safety deadline وتجري reconciliation من Session/Event موثوقة بعد الانقطاع. 400/401/403 رفض للمحاولة الحالية لا يمحو UNKNOWN تاريخية؛ 429/concurrent409 قابلة لمحاولة محدودة بنفس params/key ضمن retention، وparameter conflict تحتاج مراجعة. UI/recovery job لهذه المرحلة التالية غير منفذة بعد.

المبالغ decimal strings لا floats، والعملة/precision حسب provider profile لاpayout أوCLDR وحدها. Stripe ISK/UGX integer-major×100، zero-decimal كما توثق المزود، وHUF/TWD two-decimal charges. actual account offers وmin/max/rail limits تحتاج runtime gates ولا تستنتج من صحة currency code وحدها. لا Live Checkout verification، ولا Production/personal credentials أوprovider URLs معدلة يدويًا.

## إعداد Payment Webhook ومراجعة الاستلام

بعد migrations001–062، من **إعداد الدفع** اختر Connection المسموحة ثم **Webhooks الدفع**. Manager تدير فرعها، Super Admin المؤسسة والفروع، Agent ممنوعة. أدخل سببًا ثم **تجهيز callback للدفع** وانسخ العنوان نفسه. في [Stripe Developers Dashboard](https://docs.stripe.com/development/dashboard/webhooks): Webhooks → Create an event destination → Account، بيئة Sandbox/LIVE المطابقة، ثم العنوان والأحداث الأربعة المعروضة → Add endpoint. هذه profile تستعمل v1 we_ ولا تقبل v2 ed_ أوConnect/thin. إذا كانت الواجهة Workbench اختر Developers Dashboard من Developers preferences لدى Stripe، كما توثق صفحة المزود؛ لا CLI أوتعديل server. انسخ we_ Endpoint ID وwhsec_ Signing Secret إلى الشاشة ثم احفظ. لا حسابًا شخصيًا أوProduction key في التطوير، ولا source/env/DB edits تشغيلية. APP_ORIGIN العام وHTTPS متطلبات deployment؛ HTTP المحلي لا يستقبل Stripe العامة.

Restricted key تحتاج Webhook Endpoints read لاختبار الوجهة، مع صلاحيات Authentication/options حسب الفحص. **اختبار Endpoint الدفع** يتحقق من ID/URL/mode/enabled/events لدى حساب المفتاح، ولا يثبت Secret. أرسل Test event من Workbench ثم **تحديث Webhooks الدفع** لإثبات وصول موقّع بصورة مستقلة. السر مشفّر ولا يعرض ثانية. endpointVerified وsignedDeliveryVerified منفصلان، والمعالجة المالية غير جاهزة هنا. RECEIVED_NOT_PROCESSED ليست Paid ولا تنشئ Enrollment، ولا Customer claim أوsuccess page تؤكد الدفع.

AUTH_FAILED: راجع المفتاح وصلاحيات read؛ MODE_MISMATCH: طابق البيئة؛ ENDPOINT_MISMATCH: راجع ID وURL الدقيقة؛ EVENTS_MISSING: حدّث أحداث الوجهة؛ ENDPOINT_DISABLED: فعّلها لدى المزود ثم اختبر. RATE_LIMITED/UNAVAILABLE قابلة لفحص جديد بعد التعافي. FAILED لا تمحو history؛ SUPERSEDED/BLOCKED/INTERRUPTED لا تعني نجاحًا. حدّث الإعداد والجلسة والصلاحية ثم اختبر من UI دون تعديل DB.

Receiver ترفض signature/payload/mode/Connect scope الفاسدة دون حفظها. Retry موقّعة حديثًا لنفس الهوية والمحتوى لا تكرر Event؛ content conflict409 يحتاج تحقيقًا لدى المزود ولا يعالج بمحو الأصل. Provider timestamp القديمة لا تمنع signature حديثة. Body64KiB وrate300/min/IP؛ overload429/DB500 تبقي retry للمزود، ولا2xx قبل الحفظ الذري. UI تعرض ID/type/mode/timestamps فقط، دون raw customer/amount أوfinancial status claim. Processor المالية تأتي مع Links التالية، دون worker وهمية أوأوامر DB يدوية.

لتدوير Secret جهّز Endpoint جديدة وافحصها واحتفظ بالقديمة للمدفوعات المعلقة. Connection/Branch disable يحجب عملًا جديدًا ويبقي callbacks الأصلية؛ receipt قديمة لا تعيد current readiness. **تعطيل Webhook الدفع** نهائي يوقف هذه Endpoint ولا يمحو history؛ نفذه بعد reconciliation وعطّل وجهة Workbench أيضًا. Events immutable ومشفّرة؛ backups تحتاج مفتاح encryption مستقلًا وآمنًا. كل التحقق mocks/PostgreSQL/Local Browser؛ Live Stripe Pending External Setup. لا ترفع أسرارًا أوfixture أوlogs/صور .local.

## فحص خيارات مزود الدفع

اختر Connection من **إعداد الدفع** ثم **فحص خيارات الدفع**. يلزم server key الموافق TEST/LIVE بصلاحية قراءة Balance وAccount وCountry Specs؛ اقرأ [API keys](https://docs.stripe.com/keys) و[Account API](https://docs.stripe.com/api/accounts/retrieve). الفحص read-only؛ لا ينشئ Checkout أوWebhook ولا يؤكد Payment. تعرض الواجهة بلد الحساب/default currency/country currencies-methods وcharges/card status ووقت الفحص. Country options ليست ضمانًا لتفعيل كل rail للحساب أوصلاحية Checkout write؛ WARNING/PAYMENT_FLOW_NOT_READY باقية حتى اكتمال financial flow.

Unknown/malformed/mismatched/oversized response تعطي PAYMENT_PROVIDER_RESPONSE_INVALID، و403 AUTH_EXPIRED تحتاج صلاحية المفتاح، و429/UNAVAILABLE تحتاج انتظار المزود ثم فحصًا جديدًا. لا raw error أوbank/business info في الواجهة. Rotation أوreconfigure تلغي current options حتى فحص نسخة الإعداد الجديدة؛ Authentication الناجحة بعد OPTIONS تحتفظ بالنتيجة ووقتها فقط إذا كانت من نفس version. History تعرض OPTIONS/VERIFIED snapshot القديمة حتى بعد failure/disable دون جعلها current. Active Method غير المطابقة للعملات المطروحة ترفض PAYMENT_CURRENCY_NOT_OFFERED؛ صحح currencies أوعطّلها بسبب موثق.

لا Stack/CLI/DB edits مطلوبة لفحص Business connection. Credentials/images/logs/fixtures المحلية تبقى خارج Git؛ صورة Arabic في.local/e2e/payment-provider-options-ar.png فُحصت، والتشغيل Mock/PostgreSQL/Browser فقط. Webhook setup وPayment Links/Enrollment ما زالت غير متاحة؛ لا success page أوcustomer claim تؤكد الدفع.

## طرق الدفع للفروع

من **إعداد الدفع → طرق الدفع للفروع** اختر الفرع وConnection، وأدخل اسمًا وعملات مثل USD, EUR، وإتاحة ALL أوSELECTED Agents/Campaigns من الفرع. فعّل الطريقة صراحة وحدد السبب ثم احفظ. Super Admin فقط تربط اتصال المؤسسة بطريقة فرع؛ Manager تستطيع إدارة الطريقة المخولة لفرعها، ولا تدير أسرار الاتصال المشترك. خيارات Connection/Agent/Campaign وMethods paginated، ولا يقبل Backend IDs من فرع آخر. حالة active لا تؤكد قدرة الدفع: PAYMENT_AUTHENTICATION_REQUIRED تحتاج فحص الاتصال، وPAYMENT_FLOW_NOT_READY تعني أن Links/trusted webhook غير مكتملة بعد.

Version conflict تحتاج تحديث الطرق وفتح التفاصيل ومراجعة أحدث نسخة قبل إعادة المحاولة. عند تعطيل Connection أوBranch يمكن تعطيل Method الحالية مع حفظ تاريخها؛ لا يعاد تفعيل طريقة blocked بصمت. افتح Method لرؤية النسخ والأسباب والعملات والاسم التاريخي. Agent ترى **طرق الدفع المتاحة** داخل Lead المصرح بها فقط، دون Connection config/secret/history؛ إعادة الإسناد تنقل الوصول، وتغيير availability ينعكس بعد التحديث. Currency code المعروفة ليست ضمان دعم Provider؛ لا تستخدم هذه الشاشة لتأكيد Payment أوإنشاء Enrollment أوCustomer link. هذه المرحلة local PostgreSQL/mock/Browser Verified وليستLive Stripe.

## Payment Connection Authentication

من **إعداد الدفع** أنشئ اتصال Stripe باسم واضح وTEST/LIVE المطابقة لمفتاحه؛ Super Admin تختار المؤسسة أوالفرع، وManager تعمل بفرعها. أنشئ الحساب/Sandbox والمفتاح من [Stripe API keys](https://docs.stripe.com/keys)، ثم أدخل restricted server key بصلاحية قراءة Balance لفحص Authentication الحالي. استخدم test key مخصصة في التطوير؛ لا حسابات شخصية أوProduction credential. لا تتطلب العملية تعديل source أوenv أوDB. المفتاح يحفظ مشفرًا ولا يعرض ثانية؛ في التعديل اترك الحقل فارغًا للاحتفاظ به أوأدخل replacement لتدويره.

**اختبار Authentication** يحفظ attempt ونتيجة آمنة. VERIFIED مع WARNING/PAYMENT_FLOW_NOT_READY تعني نجاحAuthentication فقط؛ لا Payment Links أوtrusted webhook أوEnrollment في هذه checkpoint. لا تعتبر Customer claim أوsuccess page دفعًا. AUTH_EXPIRED تحتاج تصحيح صلاحية المفتاح ثم إعادة الاختبار؛ RATE_LIMITED/UNAVAILABLE تحتاج انتظار المزود ثم اختبارًا جديدًا. RESPONSE_INVALID/MODE_MISMATCH تحتاج إعداد البيئة الصحيحة. لا raw provider errors أوأرصدة في UI/history.

Disable وReconnect تتطلبان السبب ونسخة الإعداد الحالية، وتحفظان التاريخ. Reconfigure/rotate/reconnect ترجع NOT_CONFIGURED حتى الاختبار التالي. SUPERSEDED تعني تغييرconfig/disable أوفحص أحدث أثناء الطلب؛ BLOCKED تعني تغيرجلسة/دور/نطاق أوتعطيلفرع. INTERRUPTED تعني انتهاء TTL بعد interruption، وتسترد باختبار جديد من UI؛ لا تعديل DB. عند version conflict حدّث القائمة وراجع الإعداد قبل المحاولة. الصور/logs/fixture credentials في.local لا ترفع إلىGit. Browser ar/en/fr وRTL390px محلية وfakes، وليستLive Stripe.

## مراجعة مراجع المصدر فيMessaging

شغّل worker:events المعتادة بعد migrations001–058. signed webhook تحفظ raw/referral دون provider GET إضافية؛ worker تربط Ad context المثبتة أوتحفظ Needs Attention. لا تحتاج Production credentials لإعادة الاختبارات المحلية. إعداد Source Ad binding الصريحة يتم من Campaign Sources القائمة، وإعداد Sender/Connection من Messaging setup؛ لا تعديل كود أوDB تشغيلي يدويًا.

من Messaging setup اختر Connection ثم Inbound review. تعرض الرسالة المحفوظة وreference ID/type/captions الآمنة، مع أهداف حالية مسموحة. SOURCE_REFERENCE_UNRESOLVED تعني أن Ad/Post لم تثبت Campaign/Thread؛ تحقق من العميل والحملة ثم حدد Lead أوConversation صراحة. MULTIPLE_ACTIVE_CONVERSATIONS/LEADS تبقى غامضة ولا تُخمن. SOURCE_REFERENCE_TARGET_CONFLICT أوINBOUND_CONTEXT_TARGET_CONFLICT تتطلب التحقق من سياق المزود؛ تغيير هدف يدوي لا يتجاوز الدليل. PINNED_SENDER_MISMATCH لا يسقط إلى رقم بديل. المرجع الفاسد يمنع الربط؛ يمكن تجاهل Event بسبب موثق مع حفظ الأصل. لا يرسل Resolve/Ignore أي Customer message.

بعد الحسم يظهر reference snapshot في تاريخ المحادثة للمستخدم المصرح حاليًا؛ reassignment تنقل الوصول دون حذف التاريخ، ونقل Lead خارج Branch Connection يمنع inbound attach الجديدة حتى توجد resolution صحيحة. Source connection المعطلة لا تمحو السياق المثبت في Source Submission؛ current Sender/Connection scope وpinning تبقى نافذة. الصور المحلية الجديدة في `.local/e2e/messaging-source-reference-ar.png` و`messaging-source-review-ar.png`، ولا ترفع fixture/cookies/screenshots/traces إلى Git.

## تشغيل Historical Meta sync

من **مصادر Meta** اختر Connection ثم Page وForm من Catalog الحالية. Super Admin تدير Organization source، وManager مصدر فرعها؛ منح Form مشتركة للحملة لا يجيز قراءة سجلها الكامل. أدخل البداية والنهاية بصيغة UTC (تشمل البداية وتستثني النهاية)، ثم «إنشاء معاينة تاريخية». انتظر Preview Ready واستخدم «تحديث المزامنات التاريخية» لرؤية الصفحات والسجلات المقروءة والمطابقة والمعروفة. المعاينة لا تنشئ Lead ولا تعرض بيانات العميل. النتائج تقتصر على السجل المتاح لدى Meta؛ العدد النهائي غير معروف حتى اكتمال المعاينة.

اكتب سببًا ثم «تأكيد الاستيراد التاريخي» بعد مراجعة النطاق والملخص. خدمة worker:sources تشغل preview/import/evaluation/intake بمواعيد مستقلة. Imported تعني Source Submission محفوظة؛ راقب عدد Leads المنشأة والحالات التي تحتاج مراجعة، ثم افتح «مراجعة المصدر» للحالات غير المحسومة. تبقى Campaign ACTIVE وMapping الحالية وrequired fields ومطابقة Contact قواعد نافذة. لا ترسل هذه المهمة رسائل للعميل. DUPLICATE_SUBMISSION تحفظ الأصل؛ DUPLICATE_RECEIPT تنتظر retrieval الواردة؛ CONTEXT_CONFLICT تحفظ تعارض الهوية دون استبدال الأصل، ويجب مراجعة Connection والمصدر الصحيحين.

Timeout و429 تؤديان إلى backoff ومحاولات محدودة، مع رمز فشل آمن. «إعادة محاولة» تتطلب reason/version وتستأنف Failed/Blocked ضمن الإصدارات والصلاحيات الأصلية. إذا تغيرت resources/config، أكمل reconnect/discovery ثم ألغِ المهمة القديمة وأنشئ معاينة جديدة. إذا تعطّل حساب requester، أنشئ معاينة بالحساب المصرح حاليًا. Cancel توقف العمل القادم وتُسقط نتائج Provider المتأخرة؛ تبقى الدفعات المحفوظة والسجلات التي لم تستورد محفوظة للمراجعة. SUCCEEDED تعني اكتمال حفظ الاستيراد، وليس ضمان إنشاء كل Lead.

حدود Infrastructure: SOURCE_HISTORICAL_MAX_PAGES=10000 افتراضيًا (1..100000)، وSOURCE_RETRIEVAL_MAX_FAILURES=5 وlease=30s وbackoff=30..1800s؛ حتى20 item لكل import transaction، و100 record/512KiB/8s لكل Provider page. PAGE_LIMIT تحفظ cursor/items وتعرض الفشل؛ راجع قياسات السعة وحد runtime قبل retry. لا تعدّل DB أوcursor يدويًا. expired lease تحفظ Attempt SUPERSEDED وتعيد حجز الصفحة بأمان. المحاولات والنتائج مرئية من UI، وlogs الآمنة تستخدم component source-historical-worker/source-historical-import. تشمل استراتيجية backup قاعدة البيانات والمعاينات وSource PII. تحقق Live Meta وretention وApp Review ما زال يتطلب إعدادًا خارجيًا مقصودًا.

## جاهزية Source Campaign وتفعيلها

من Campaigns افتح الحملة ثم راجع «الجاهزية». لكل active binding: Connection/موارد متاحة ومنحة Form الحالية، Mapping PUBLISHED صالحة تشمل required LEAD_CREATION، App ID وcredentials محفوظة، Verify and Save للـCallback واشتراك Page مثبت للإصدارات الحالية. Manager تعمل ضمن فرعها والموارد المخولة؛ Organization connection setup أوPage subscription تحتاج Super Admin. لا تحتاج name/phone/email ثابتة إن لم تحددها Mapping أوالقواعد. عطّل binding غير المقصودة صراحة مع reason/version؛ لا يتجاهل الفحص binding مفعلة ناقصة لأن ربطاً آخر صالح.

بعد تغيير config/credentials أوPage catalog أعد discovery/subscription test كما تشير الأكواد؛ بعد تغيير Fields/required/options انشر Mapping محدثة. Draft لا تحل محل Published. إذا Messaging/AI enabled تعرض Dependencies حتى اكتمال setup/dispatch لوحدتيهما؛ لا تُفعّل بصمت. Activate يعيد current requester/config checks، وconcurrent requests تحفظ Audit وversion واحدة. CONNECTED تعني نجاح الاتصال بالمزود؛ انتظر readiness الصحيحة ثم ACTIVE وPROCESSED لإثبات نتائج الإنشاء. التشغيل المحلي هنا فakes/signatures اصطناعية/PostgreSQL، ولا يثبت Meta App Review أوProduction webhook delivery.


## تشغيل Source intake ومراجعة المطابقة

بعد migrations001–054 وbuild شغّل worker:sources. VALIDATED تنتظر transaction الإنشاء؛ PROCESSED تعرض Lead UUID في Source review وتاريخ التنفيذ والسبب والMapping المستعملة. ابحث عن UUID في Leads لفتح تفاصيلها حسب الصلاحية. SOURCE_CAMPAIGN_INACTIVE تحتاج تفعيل الحملة بعد جاهزية setup؛ SOURCE_CAMPAIGN_FLOW_NOT_READY تعني أن Messaging/AI المفعلة تحتاج dispatch dependencies التالية. فعّل Campaign من شاشة Campaigns بعد أن تعرض الجاهزية دون أخطاء؛ Activation تعيد الفحص في Backend. Browser readiness تختبر public Activation ثم actual intake؛ اختبارات data path السابقة تحتفظ بـACTIVE domain fixtures الصريحة.

CONTACT_AMBIGUOUS: افتح «مراجعة مطابقة Contact»، راجع incoming Contact والمرشحين المتاحين، اختر الشخص واكتب سبباً ثم اعتمد المطابقة لإنشاء Lead. بيانات العميل نص غير موثوق، ولا HTML. Manager تحتاج Super Admin عند scope restriction؛ لا تختار Contact خارج المرشحين ولا تعرض IDs/أسماء المقيدين. تغير Mapping/identities أوversion يتطلب تحديث المطابقة وإعادة مراجعتها. PROCESSED لا يمكن إعادة معالجتها أوتبديل Lead link لها. التصحيح التشغيلي من Contact/Lead fields حسب الصلاحية ويحفظ الأصل والتاريخ؛ لا تعديل DB يدوي للاسترداد.

## إعداد Source Webhook وPage subscription

1. من Meta Sources أنشئ أو عدّل Connection وأدخل App ID وGraph version وcredentials الخاصة بالمؤسسة. App ID مطلوبة لـsubscription/test، وليست secret. استبدال config/credentials يبطل Catalog الحالي وverification status؛ أعد اكتشاف Pages/Forms. الأسرار لا تعاد بعد الحفظ.
2. اختر Page المكتشفة، ثم من Meta App Dashboard → Webhooks → Page أدخل Source Callback URL التي تعرضها المنصة وVerify Token نفسها المحفوظة عند setup؛ Verify and Save ثم حقل leadgen. يلزم public HTTPS وApp Review وصلاحيات Pages/Lead Ads/Leads Access وإسناد الموارد لدى Meta؛ credentials التطوير الاصطناعية لا تحققها. لا تعديل source code/env/DB لإعداد business connection.
3. Subscribe Page to leadgen تنفذ subscription API ثم verification GET، وTest Page subscription تفحص الحالة فقط. existing fields لنفس التطبيق محفوظة؛ App/Page token mismatch يمنع أي mutation. فشل الصلاحيات/token يظهر بكود آمن وسجل محاولة؛ أصلح إعدادات المزود أو credentials ثم اختبر من الواجهة.
4. Refresh Webhook status تقرأ handshake الحقيقي وvalid signed event وآخر Incoming وnotifications pending؛ لا تولد verification أو Leads وهمية. استخدم Meta Lead Ads Testing للمورد المخول لإرسال حدث اختبار. POST تحفظ الأحداث الموقعة فقط، وForm numeric الجديدة تحفظ دون تخمين، replay لا يزيد العدد أو يغير الأصل. نتيجة subscription قديمة بعد Catalog/config changes تظهر قديمة حتى إعادة الاختبار.
5. local disable يمنع handshake/callbacks ويحفظ التاريخ؛ لا يحذف subscription لدى Meta. بعد إعادة الإعداد أعد discovery ثم subscription test. فشل محلي بعد mutation خارجية لا يعني إلغاءها لدى المزود؛ test/resubscribe يفحص الحالة قبل POST جديد. RUNNING بعد crash تنتهي بعد lease120s عند طلب جديد، ثم تسجل FAILED قبل محاولة جديدة، دون تحرير DB يدوي.
6. retrieval تحفظ Submission الأصلية، ثم evaluation وintake schedules تنشئ Lead عند صلاحية الإعدادات وCampaign ACTIVE. نجاح verification/subscription/retrieval وحده ليس إثباتاً لإنشاء Lead؛ راقب PROCESSED. Activation تفحص current setup لكل active binding؛ source Connection intakeReady مشتقة من وجود target جاهزة في Campaign مفعلة، وليست إثبات Live Meta. DTO/history لا تعيد raw أوPage/App secrets؛ Organization setup للمسؤول الأعلى فقط. لا production credentials للاختبارات المحلية.

## Source retrieval worker وfailure recovery

بعد build/migrations، شغّل `npm run worker:sources` كخدمة بنية مستقلة بـDATABASE_URL وCREDENTIAL_ENCRYPTION_KEY نفسهما؛ هذا deployment/runtime setup، أما tokens/resources/recovery كلها من UI. worker تستعمل Page credential الخاصة بالمصدر فقط. يمكن ضبط الحدود التقنية المذكورة في `.env.example`؛ defaults20/batch وpoll2s و5 automatic failures/cycle وlease30s، وHTTP8s. لا تعد هذه الأرقام Campaign capacity أو provider business rules.

من Source Webhook setup راجع Pending/Running/Retrieved/Failed/Blocked وآخر event، ثم Source retrieval attempts للإشعار المطلوب. FAILED تحتاج إصلاح المزود أوpayload issue، وBLOCKED قد تتطلب credential/config/catalog repair: عدّل credentials عند الحاجة، أعد discovery واختبار اشتراك Page، ثم أدخل سبب retry. Recovery ترفض نسخة قديمة وتحتفظ بالتاريخ والعدد الكلي للمحاولات؛ تفتح cycle آلية جديدة محدودة، ولا SUCCEEDED retry أوraw overwrite. تغيّر config/catalog أثناء GET يجعل النتيجة SUPERSEDED ويحتاج retry بعد إصلاح readiness؛ `AUTH_EXPIRED` تمنع الجلب إلى حين repair. expired RUNNING lease تتعافى آلياً عند tick جديدة، وليس بتعديل DB.

Submission raw محفوظة مع notification +provider lead +external context وsource timestamp الأصلية، دون تسطيح Multi-values أوmetadata. retrieval وevaluation لا تنشئان Lead؛ intake تعيد current published setup وتنفذ المطابقة/الحقول/routing أوNeeds Attention. لا تستخدم manual Contact review لتجاوز Source rules. اختبارات worker adapter fakes على Docker فقط، وليست Live Meta.

## الحالة الحالية

### Lead بدون بيانات Contact

تدعم Core Lead الآن غياب Contact عندما لا تتوفر بيانات الشخص؛ تظهر حالة واضحة في القائمة والتفاصيل، ويمكن متابعة Field values/notes/assignment/follow-ups حسب صلاحية Lead. لا يُنشأ Contact فارغ أواسم وهمي. إذن التواصل readonly مع CONTACT_REQUIRED، وإنشاء WhatsApp conversation يحتاج Contact phone؛ historical thread لا تسمح بالإرسال دون Contact الحالية. Source intake/Contact matching/link review ما زالت قيد التنفيذ، وهذه checkpoint لا توفر إنشاء Lead من Meta بعد؛ لا تستخدم Manual Contact Review لتجاوزها أواصلاحها بتعديل DB.

### مراجعة المصدر وإعادة تقييم Mapping

من Meta Sources → الاتصال أوCampaign → Sources افتح **مراجعة بيانات المصدر**. PENDING تنتظر `worker:sources`، وNEEDS_ATTENTION تعرض كود فشل آمن: Form غير مكتشفة تحتاج discovery، وbinding غير مطابقة تحتاج مراجعة identifiers وشروط الربط، وMapping غير منشورة/قديمة تحتاج publish وفق Catalog وFields الحالية. خطأ قيم/required/scalar ambiguity لا يُحل بتغيير Raw Source؛ أصلح Mapping المسموح بها ثم أدخل سببًا لإعادة المعالجة. لا يمكنك اختيار Campaign عشوائية لتجاوز قواعد السياق.

إعادة المعالجة تضع PENDING وتحفظ history، والworker تفحص الأصل والإعدادات الحالية دون GET جديدة. VALIDATED تحويل فقط وتنتظر intake؛ PROCESSED نجاح Contact/Lead/fields/routing. Organization Submission غير المحلولة للـSuper Admin فقط؛ Manager تحتاج Campaign فرعها والمنحة الحالية. سحب المنحة يمنع review/history/reprocess، وإعادتها لا تعيد binding تلقائياً. بعد repair/republication أدخل سبباً وأعد الفحص. DB exception أثناء intake تبقي VALIDATED وتعيد الدورة المحاولة؛ لا تعديل يدوي للبيانات للاسترداد. Status/history لا تعيد raw أوcustomer values؛ Contact review المخولة وحدها تعرض mapped Contact وvisible candidates.

التعليمات هنا لتشغيل **الأجزاء المنفذة حالياً** ومراجعتها. المنصة ليست مكتملة أو جاهزة للإنتاج؛ راجع `codex-progress.md` و`requirement-coverage.md` قبل أي نشر. تحققت migrations واختبارات API على PostgreSQL 18 المحلي عبر Docker Desktop.

## المتطلبات

- Node.js 24 أو أحدث، npm.
- FFmpeg installation موثوقة توفر `ffprobe` في API وoutbound worker وCI؛ تضبط `MEDIA_PROBE_BINARY` إلى binary أو مسارها المطلق. التطوير الحالي وجد FFmpeg9.0.1/ffprobe المثبتتين ولم يحتج installation أو Administrator. لا تستخدم مسار جهاز المطور في deployment؛ ثبّت dependency داخل environment/image المناسبة.
- PostgreSQL 18 عبر Docker Compose أو instance مُدار. التطوير والاختبارات الحالية تستعمل Docker Compose فقط؛ لا تستخدم `embedded-postgres` خارج العزل.
- قيم مستقلة لكل بيئة لـ`DATABASE_URL` و`APP_ORIGIN` و`CREDENTIAL_ENCRYPTION_KEY` و`BOOTSTRAP_TOKEN` قبل التهيئة الأولى. لا تُخزن القيم في Git.

## تشغيل محلي

1. `npm ci`.
2. ولّد `POSTGRES_PASSWORD` عشوائية في `.env` المحلي المتجاهل من Git، ثم `docker compose up -d --wait postgres`. احفظ `DATABASE_URL` المطابق في `.local/database-url` المحلي المتجاهل من Git. لا تستخدم اعتماداً حقيقياً أو حساباً شخصياً. على جهاز التطوير الحالي، CLI موجود في `C:\Users\Bashar\AppData\Local\Programs\DockerDesktop\resources\bin\docker.exe` ويحتاج تشغيله من Codex إلى إذن خارج العزل؛ يمكن استدعاؤه بالمسار الكامل. لا تستخدم `embedded-postgres` خارج العزل.
3. اضبط `DATABASE_URL` في عملية الـAPI، ثم `npm run db:migrate`.
4. ولّد مفتاح تشفير credential من 32 بايت عشوائية، ورمز bootstrap عشوائياً مستقلاً. عين `CREDENTIAL_ENCRYPTION_KEY` و`BOOTSTRAP_TOKEN` في بيئة الـAPI، و`APP_ORIGIN=http://127.0.0.1:5173` للتطوير.
5. شغّل `npm run build` ثم `npm start` للـAPI، وفي نافذة ثانية `npm run web:dev` للواجهة.
6. افتح `http://127.0.0.1:5173` وأنشئ أول Super Admin برمز bootstrap. بعد النجاح يصبح مسار التهيئة غير صالح لأن وجود أول مستخدم يمنع تكراره. احذف رمز bootstrap من بيئة النشر بعد ذلك.
7. لتفعيل دعوات الموظفين واستعادة كلمة المرور: من صفحة **بريد الحسابات**، أدخل بيانات SMTP التي أُنشئت لدى مزود البريد واختبر الاتصال. لا يُعاد عرض كلمة المرور بعد حفظها. شغّل عملية `npm run worker:identity` مستقلة مع `DATABASE_URL` و`APP_ORIGIN` و`CREDENTIAL_ENCRYPTION_KEY` نفسها. يمكن للـSuper Admin وManager المصرح لهما رؤية حالة التسليم وإعادة محاولة Job فاشل صالح. `APP_ORIGIN` يجب أن يكون origin الواجهة الذي يستقبل رابط الدعوة/الاستعادة. لا تستخدم Credential شخصية أو Production للتطوير.
8. عند إدخال Lead يطابق أكثر من Contact أو يطابق Contact خارج فرع Manager، تُحفظ Submission وتظهر في **مراجعة المطابقة** دون إنشاء Lead. يختار المسؤول Contact المرشحة صراحة؛ الحالات التي تضم مرشحاً خارج نطاق الفرع تحتاج Super Admin. تأكد من ظهور Lead بعد الحسم في صفحة الفرص ومن بقاء Submission التاريخية؛ تكرار الحسم نفسه يعيد Lead نفسها.
9. من **الحقول الديناميكية** اختر Campaign ثم أنشئ Field بالنطاق المسموح واربطها بالحملة. اضبط `requiredStage` وظهور Agent/Manager والتحرير والترتيب. تظهر القيم المصرح بها في Lead Details ويمكن حفظها ومراجعة تاريخها. عند تعيين `LEAD_CREATION` يجب إدخال القيمة أثناء إنشاء Lead؛ وعند `CLOSE` يمنع الـAPI إغلاق Lead إن كانت ناقصة. `ENROLLMENT` ينتظر خدمة التسجيل قبل التحقق التشغيلي الكامل. تعديل خيارات مستخدمة تاريخياً يستلزم إبقاء المفتاح وتعطيله بدل حذفه.

لعامل الرسائل شغّل `npm run worker:messaging` كعملية مستقلة بعد `npm run build` مع `DATABASE_URL` و`CREDENTIAL_ENCRYPTION_KEY` نفسيهما. يلتقط Jobs المعلقة ويعيد فحص السياسة قبل الاتصال بالمزوّد. `SENT` تعني قبول طلب الإرسال مع Provider Message ID ولا تثبت `DELIVERED`؛ `UNKNOWN` تعني أن نتيجة الطلب ملتبسة وتحتاج مراجعة ولا يعيد العامل إرسالها تلقائياً. إدارة Meta templates وإنشاء قالب نصي ثابت ومزامنة اعتماده وربطه بحملة، ثم إرساله عبر العامل، اجتازت الاختبارات بموفر وهمي. يجب اعتماد القالب من Meta وربطه بالحملة من الواجهة، ويعيد العامل فحص Approval وSnapshot قبل الإرسال. لاختبار اتصال من الواجهة: اكتشف الأرقام، أنشئ/زامن قالباً نصياً ثابتاً معتمداً (BODY مع HEADER TEXT/FOOTER اختياريين)، اختر Sender ورقم اختبار تتحكم به أو حصلت على موافقته، وأكد ذلك ثم أرسل اختباراً. تعرض الواجهة `SUCCEEDED/REJECTED/UNKNOWN` دون رقم المستلم الكامل؛ عند `UNKNOWN` افحص Meta قبل طلب جديد، إذ لا تحدث إعادة تلقائية. `CONNECTED` هنا يعني قبول مزود الاختبار للطلب من رقم محدد، مع بقاء `webhookVerified=false` وSender `DEGRADED`. اختبارات التطوير تستخدم fake provider وتوقيعات محلية وتثبت API/Worker paths فقط؛ لم تثبت Meta live أو التسليم الحقيقي؛ لا تعتبر المنصة جاهزة لتشغيل Messaging الحي اعتماداً على هذه الاختبارات وحدها.

في صفحة الاتصال انسخ Callback URL الظاهر إلى Meta App → Webhooks، وأدخل Verify Token الذي حُفظ عند إنشاء الاتصال، ثم اشترك في حقل `messages` لحساب WhatsApp Business Account. لا تعرض المنصة الرمز بعد حفظه؛ يمكن استبداله بتعديل الاتصال الذي يتطلب إعادة الاكتشاف والاختبار. نجاح GET handshake يظهر مستقلاً عن استقبال POST موقّع. عند وصول Status موقّعة تحفظ المنصة تاريخ `SENT/FAILED/DELIVERED/READ` وتمنع رجوع الحالة عند ترتيب وصول مختلف؛ Worker يعيد وصل callback وصل قبل حفظ Provider Message ID. افحص قائمة الأحداث التي تحتاج مراجعة عند Sender/Participant mismatch أو Message غير معروفة. Inbound messages تُحفظ أولاً كأحداث دائمة ثم يحل Worker النص منها إلى Conversation/Lead عند تطابق وحيد؛ تُعالج أنواع الوسائط المدعومة عبر Media worker مع فحص المحتوى، ويبقى الغموض للمراجعة، ولا تعتمد على الاختبار المحلي لتشغيل تكامل حي. التحقق الحالي من Webhook تم بتوقيع اختباري محلي، ولم يجر ربط Meta sandbox/live.

عند وصول inbound text موقعة يحاول عامل Messaging ربطها بمرجع الرد أو Conversation نشطة أو Lead وحيدة ذات Sender مضبوط؛ لا يرسل ردًا تلقائياً. تظهر الأحداث الملتبسة في **مراجعة الرسائل الواردة** على صفحة الاتصال للمسؤول الأعلى أو Manager اتصال فرعه، مع مرشحي Lead/Conversation المصرح بهم فقط. اختر الهدف بعد التحقق من العميل والحملة أو تجاهل الحدث مع سبب؛ يبقى السجل محفوظاً. إذا فتحت الرسالة محادثة بلا Agent فستنتظر متحكماً بشرياً؛ من صفحة Lead استخدم **تولّي المحادثة** مع سبب قبل محاولة الرد، وتبقى الموافقة ونافذة الإرسال والسياسة مطلوبة. المرفقات المدعومة تُلحق بالمحادثة مع metadata وحالة فحص؛ التحميل يتطلب READY. الأنواع غير المدعومة أو Payload الفاسدة تبقى للمراجعة. لم يجر UI E2E أو Meta sandbox/live؛ لا تعتبر هذا تحققاً من تكامل حي.

في الإنتاج، اجعل الواجهة والـAPI وراء HTTPS وreverse proxy على origin واحد أو اضبط `APP_ORIGIN` على origin الواجهة الحقيقي. Cookie الجلسة `Secure` في `NODE_ENV=production`. يجب أن يوجه proxy مسار `/api` و`/health` إلى الـAPI، وأن يقدّم ملفات `dist-web` بعد `npm run web:build`.

## إعداد Meta كمصدر Leads

### Field Mapping وPreview

من binding الحملة اختر **Field Mapping** ثم **اقتراح الربط** لمراجعة الاقتراحات أو **إضافة ربط حقل** للاختيار اليدوي. تختار Source key الفعلية وContact name/phone/email أو حقل Lead مرتبط ومصرح به. حقل SOURCE readonly يظل قابلاً للربط حسب visibility؛ SYSTEM/CALCULATED/حقول فرع آخر ليست destinations. السؤال بلا key وحيدة يبقى غير قابل للمطابقة، ولا تستبدله بlabel/index. يمكن أن تختار source نفسها لعدة destinations مختلفة، لكن لا destination مكررة في Mapping واحدة.

اختر conversion المناسبة؛ الأرقام decimal، Boolean true/false، multi-values قيمة لكل سطر، والعملة من إعداد الحقل. خيارات المصدر المختلفة عن platform values تستعمل **إضافة تحويل خيار** مع source value وplatform option الصريحة. لا تُستبدل required أو datatype checks بالـMapping. أدخل سبباً واحفظ Draft أو Publish؛ missing required LEAD_CREATION mapping تمنع Publish، ولا تُفرض Contact fields ثابتة. حقول CLOSE/ENROLLMENT لا تجعل mapping إنشاء Lead إجبارية عند تلك المرحلة.

استخدم قيم اختبار مخصصة في preview؛ لا credential أو customer production data في التطوير. preview تفحص القيم الحالية وتعرض typed contact/field outputs والأخطاء، ولا تنشئ Lead أو تعدل Source/Operational records. Draft لا تستبدل آخر PUBLISHED؛ التاريخ محفوظ. تغيير Catalog/Connection/Field configuration يستلزم review ثم publish جديدة؛ resync مطابقة لا تبطل mapping دون سبب. عند conflict أعد تحميل Mapping قبل التعديل. نشر نسخة لا يعيد معالجة submissions أو Leads سابقة تلقائياً؛ reprocess الصريحة غير متاحة إلى حين تنفيذ intake. يبقى SOURCE_INTAKE_NOT_CONFIGURED وحجب تفعيل الحملة رغم Mapping منشورة وصحيحة.

من **مصادر Meta** اختر إضافة مصدر، وأدخل اسم الاتصال وإصدار Graph API الذي يستعمله تطبيق المؤسسة، وUser access token مصرحاً له بـPages المطلوبة وPage tokens، وApp Secret ورمز Verify خاصاً للتطبيق. Super Admin تختار نطاق المؤسسة أو الفرع؛ Manager ضمن فرعها فقط. لا تستعمل حساب مطور شخصياً أو credential production في التطوير؛ أتمم متطلبات Meta App/Review/Pages/Lead Ads وLeads Access لدى المزود حسب روابط الإرشاد الرسمية داخل الواجهة. هذه connection مستقلة عن Messaging/WABA، ولا يحتاج الإعداد تعديل server/environment أو hardcoded Page ID.

استخدم **اختبار واكتشاف Pages** ثم اختر Page صراحة و**اكتشاف Forms**، ثم Form لقراءة الأسئلة/options. Page tokens تحفظ مشفرة ولا تعرض في الخيارات أو download أو API أو Audit. metadata نصوص غير موثوقة تعرض escaped، ولا تفتح روابطها أو تنفذ HTML. نجاح catalog يظهر WARNING وINTAKE_NOT_CONFIGURED؛ لا يعني Subscription أو Lead delivery. bindings ومعايير المصدر متاحة حسب التعليمات أدناه؛ Mapping setup/preview متاحة أعلاه؛ Webhook/Lead retrieval/intake وhistorical sync غير متاحة بعد، ولا تفعّل source Campaign اعتماداً على discovery أو binding وحدها.

لـOrganization connection: Super Admin تختار Form ثم **مشاركة Form مع الفروع**، وتحدد Branch وسبب المنحة وتحفظها. المنحة لهذه Form فقط؛ Manager تجد المصدر وPage/Form الممنوحة داخل إعداد Campaign، دون root/Page token أو تعديل الاتصال المشترك أو discovery. إلغاء المنحة يعطل bindings التابعة للفرع ذرياً ويحفظ تاريخها؛ إعادة المنحة لا تعيد تفعيلها. Branch connection تستعمل حصراً داخل فرعها، ولا تحتاج shared grant.

من إعداد Campaign ذات source META، اختر **ربط Form جديدة** ثم Connection/Page/Form. يمكن إضافة عدة Forms/References. حدد External Campaign/Ad Set/Ad IDs الموثوقة عندما تحتاج الفصل بين استعمالات Form؛ لا تدخل اسم Campaign بدل ID. كل شرط محدد يجب أن يطابق الحدث، والشرط الفارغ يقبل أي قيمة. احفظ بسبب واضح، واختر تفعيل اختيار المصدر عندما يصبح السياق مناسباً. رفض `SOURCE_BINDING_CONTEXT_CONFLICT` يعني وجود binding نشطة يمكن أن تطابق الحدث نفسه؛ ضيّق المعايير أو عطّل الربط السابق من الحملة المصرح بها بعد المراجعة. لا تكشف رسالة التعارض هوية حملة فرع آخر، ولا تختَر binding عشوائية. غياب selector لازم في حدث مستقبلي يبقى unresolved للمراجعة، ولا يلغيه الترتيب أو specificity.

تعديل الربط يحفظ version/history؛ عند conflict حدّث القائمة وأعد المراجعة. Connection/Form/Campaign identity محفوظة: تغيير المصدر يحتاج binding جديدة، ولا يمحو القديمة. يمكن تعطيل binding بعد بطلان المورد/المنحة، ويبقى التاريخ. تغيير Connection configuration يجعل النسخة القديمة غير متاحة؛ أعد discovery ثم عدّل/فعّل binding صراحة بالنسخة الحالية. Mapping غير المنشورة أو stale تمنع readiness؛ `SOURCE_INTAKE_NOT_CONFIGURED` تمنع استقبال Leads وتفعيل Campaign المصدر حتى مع Mapping صالحة؛ هذه checkpoint لا تنشئ Lead أو Message.

عند SOURCE_PROVIDER_AUTH_FAILED أصلح صلاحية التطبيق/Pages أو استبدل الثلاثة credentials من Edit source، ثم أعد اكتشاف Pages وForms. اترك حقول الأسرار جميعاً فارغة للاحتفاظ بها؛ لا يمكن قراءتها بعد الحفظ. فشل provider/response/pagination أو تجاوز الحد التقني لا يستبدل Catalog جزئياً؛ اقرأ Sync history/error ثم أعد العملية بعد معالجة السبب. ما زالت HTTP401/403 مميزة كauth failures، وبقية رفض المزود يظهر safe code؛ لا تعرض raw response/token. توجد محاولة RUNNING واحدة لكل Connection مع lease120s، وexpired lease تعالجها discovery التالية تلقائياً مع history دون حذف.

Disable يحافظ على الاتصال والموارد والتاريخ ويبطل availability، وReconfigure تعيد NOT_CONFIGURED؛ يلزم اكتشاف Pages/Forms من جديد. Edit يحافظ على النطاق ويزيد version، وأي provider result بدأت بإعداد قديم لا تصبح صالحة. الحدود التقنية الحالية10 صفحات×100 مورد،512KiB لكل استجابة و90s للعملية؛ SOURCE_CATALOG_TOO_LARGE ليست حذفاً أو نجاحاً جزئياً. القوائم paginated ولا تحمل جميع موارد المنظمة إلى الواجهة دفعة واحدة.

التحقق الحالي Mock/PostgreSQL/Local Browser فقط، وليس Meta live أوOAuth/App Review verification. `worker:sources` تشغل retrieval/evaluation/intake schedules مستقلة؛ Campaign resolution/current publication/Contact review والتحقق من ACTIVE تسبق Lead creation. Messaging/AI enabled تحتاج flow dependencies الموثقة قبل التشغيل، وhistorical sync تستكمل بعد checkpoint readiness.

## تشغيل مرفقات Messaging الواردة

### تشغيل القوالب النصية المركبة

لرابط مختلف لكل إرسال، اجعل هدف URL HTTPS تنتهي بمتغير `{{1}}` واحدة مثل `https://example.test/orders/{{1}}` وأدخل **مثال لاحقة URL** منفصلاً عن أمثلة HEADER/BODY. لا تستخدم رابطاً كاملاً كلاحقة، ولا whitespace/control/backslash أو percent encoding فاسدة. بعد اعتماد المزود والمزامنة والسماح للحملة، يظهر **قيمة لاحقة URL** في composer مع preview للرابط النهائي. Agent تختار قيمة الإرسال نفسها؛ مثال الاعتماد لا يملأها تلقائياً. عند نجاح queue تُمسح draft ويظل الهدف المرسل في History من snapshot الأصلية. تغير prefix أو موضع الزر قبل الإرسال/recovery يمنع dispatch؛ لا يعيد التطبيق اختيار index أو target أخرى. Test send التشغيلي يختار قوالب بلا متغيرات HEADER/BODY/URL؛ لا تحذف المتغير لتجاوز هذا الشرط. تحقق المسار بunit/integration/Browser fakes وPostgreSQL Docker؛ لا Meta live.

أضف optional static buttons من نموذج القالب: URL لرابط HTTPS كامل بلا username/password، وPHONE_NUMBER بصيغة + الدولية. profile الحالية تسمح بواحدة من كل نوع، label حتى25 حرفاً وURL حتى2000؛ بعد الاعتماد والمزامنة والربط تظهر الأهداف في Conversation preview والسجل. التغيير في Catalog بعد Queue يمنع dispatch/recovery، والتغيير بعد SENT لا يعيد كتابة الهدف التاريخي. الروابط لا تُفتح أو تُجلب تلقائياً أثناء العرض؛ Browser tests تتحقق من href ولا تتصل بموقع أو رقم حقيقي. URL variable واحدة نهائية مدعومة كما أعلاه؛ Quick Reply متاحة بنمط مستقل كما أدناه؛ media template headers مدعومة كما أدناه، والتحقق Live Meta معلّق.

من إعداد Connection أنشئ BODY مع HEADER TEXT ثابت أو متغير واحد وFOOTER اختياريين (حتى60 حرفاً لكل منهما). BODY تقبل placeholders متسلسلة وأمثلتها. HEADER تقبل {{1}} مرة واحدة مع HEADER parameter example مستقلة؛ عند الإرسال أدخل HEADER parameter value منفصلة عن قيم BODY. النص النهائي للعنوان حتى60 حرفاً؛ FOOTER ثابتة بلا variables. ينتظر القالب اعتماد المزود، ثم استخدم Sync approvals واربطه من Campaign templates. Agent تختاره في Conversation المسموحة وتدخل قيم BODY؛ سجل الرسالة يحتفظ بكل الأجزاء، والعامل يمنع dispatch إذا تغيرت النسخة المعتمدة بعد Queue. لا يعد قبول create أو sync تحققاً من التسليم.

اختبار الاتصال يسمح بالقوالب المدعومة الثابتة فقط؛ BODY متغيرة لا تظهر ضمن خياراته حتى لو كانت معتمدة. اختر قالباً ثابتاً بعد Refresh templates ورقم اختبار مصرحاً، وأكد الموافقة. Manager تدير اتصال فرعها، واتصال Organization تديره Super Admin. القوالب ذات HEADER أو URL variable لا تظهر في اختبار الاتصال حتى لو كانت BODY ثابتة؛ static URL/PHONE_NUMBER buttons مدعومة؛ Quick Reply تستبعد من اختبار الاتصال لاحتياجها Conversation context؛ media headers تستبعد أيضاً لغياب Customer attachment context في test-send؛ استخدم Conversation للإرسال. Browser تستخدم provider fake ولا تثبت اعتماد Meta أو تسليمه الحقيقي.

### تشغيل Quick Reply

من نموذج القالب اختر نمط Quick Reply وأدخل حتى3 labels ثابتة، حتى25 حرفاً لكل label؛ لا تخلط CTA ولا تضف variables. بعد approval/sync وربط Campaign، اختر القالب من Conversation. preview يعرض labels كنص ولا ينفذ الزر؛ العميل يضغط الأزرار في تطبيقه بعد الإرسال. الخادم يولد payload خاصة لكل Message/زر ولا يحتاج إدخالها من المستخدم. recovery المؤهلة تعيد الرسالة نفسها وtokens نفسها، ولا تعيد إنشاء reply context.

الرد الوارد الموقّع يظهر كنص مع رابط إلى Message الأصلية ورقم الزر ضمن Conversation المصرح بها. لا يغير Contact consent أو DNC أو Lead workflow/Controller ولا ينفذ Automation تلقائياً. إذا سبق الرد حفظ ACK تظهر reference pending في Review؛ بعد ACK يستطيع المسؤول المصرح حلها إلى Conversation المصدر فقط. المرجع المزور/المجهول أو label/context/participant المخالفة أو Conversation مغلقة تبقى Needs Attention، ولا تتجاوز قواعد المطابقة باختيار Lead أخرى. يمكن مراجعة النص وتجاهل الحدث بسبب وفق الصلاحيات الحالية. Agent لا يحصل على raw tokens أو أحداث اتصال خارج نطاقه. لا Quick Reply recovery/review Browser أو Meta live؛ integration تغطي هذه الحالات بcallbacks موقعة اختبارياً.

### عينات اعتماد media templates

من Connection اختر **عينات اعتماد القوالب**، والنوع Image/Video/PDF والملف. الواجهة تعرض MIME/size profile من الخادم؛ الفحص الفعلي يعتمد على bytes وscan وcodec للفيديو، وليس اسم الملف. Upload تنشئ QUEUED مفحوصة في private storage ثم تعالجها `worker:media`. هذه عينة إدارية لا تُرسل للعميل ولا تعني approval لقالب. access token يجب أن يكون تابعاً لتطبيق Meta مخول للرفع؛ sample adapter تستعمل app alias فلا تحتاج تعديل server أو App ID hardcoded. الإدارة تحافظ على متطلبات حساب/app/token لدى Meta من setup الموجودة.

استخدم **تحديث العينات** ثم **محاولات رفع العينة** لمعرفة الحالة والخطأ الآمن؛ بعد FAILED أصلح provider/credential/storage/scanner failure وأدخل سبباً ثم **إعادة رفع العينة للمزود**. لا retry أثناء RUNNING/READY، ولا تتجاوز scan malware؛ بعد تغيير Connection تصبح READY قديمة غير صالحة، فارفع ملفاً بعينة جديدة. Provider reference تبقى مشفرة ولا تعرضها الواجهة. **تحميل العينة المفحوصة** تنزيل خاص بعد authorization/hash/size، وليس inline PDF/HTML؛ malware المكتشفة لاحقاً تحجبه. Manager لاتصال فرعها، وOrganization shared للمسؤول الأعلى، وAgent لا تصل إلى عينات الإدارة. Browser تحقق VIDEO/failure/retry/download وArabic mobile فقط، وintegration تتحقق PNG/PDF/video profile/failures؛ لم يُتحقق Meta live. media template create/send متاحة بالمسار التالي؛ العينة الإدارية لا تستخدم كملف عميل.

### إنشاء وإرسال Media Template

بعد READY لعينة الاعتماد، اختر HEADER Image/Video/Document من نموذج Meta templates، ثم حدّث العينات واختر عينة مطابقة صراحة. أدخل BODY وأمثلتها وFOOTER/buttons المسموحة، ثم Submit template. PENDING ليست قابلة للإرسال؛ بعد اعتماد Meta استخدم Sync approvals ثم السماح من Campaign templates. لا تدخل provider handle أو URL للملف، ولا تعدل records/credentials عبر CLI. أي تغيير Connection يجعل reference القديمة غير صالحة ويلزم عينة جديدة.

في Lead Conversation المصرح بها، اختر TEMPLATE المعتمدة وأدخل BODY values، ثم ارفع Customer template header file من النوع المطلوب للفحص. ملف العميل مستقل عن sample، ويخضع لbytes/type/size/scan/codec/private storage وController/Lead ACL؛ لا تستخدم مثال الاعتماد كملف إرسال. Download في preview لا يرسل Message، وrefresh يحفظ draft؛ Queue message تنشئ النية مرة واحدة وتُمسح المسودة بعد النجاح. خارج freeform window يمكن استعمال template معتمدة عبر نفس السياسة؛ لا تتجاوز consent/DNC أو نافذة المؤسسة/الحملة.

العامل يرفع ملف العميل للمزود ثم يعيد فحص القواعد قبل Customer template dispatch. HEADER kind/content approval change تمنع الإرسال وتظهر TEMPLATE_CHANGED؛ بعد معالجة السبب ومراجعة Needs Attention المطلوبة يمكن للمؤلف الحالي المؤهل إعادة المحتوى الأصلي من Send details and attempts. UNKNOWN/accepted outcomes لا تملك resend recovery. السجل يحفظ body وملف HEADER الأصلي ولا يتغير عند تغيير Catalog أو assignment؛ التنزيل يتبع صلاحية Lead الحالية. Browser تحقق VIDEO rejection/recovery/download/Arabic mobile، وintegration تحقق IMAGE/VIDEO/DOCUMENT بfakes؛ لا Meta live أو IMAGE/DOCUMENT template Browser.

### workers المطلوبة الآن

بعد migrations `001`–`044` والبناء، شغّل `npm run worker:messaging` للإرسال و`npm run worker:events` لمعالجة inbound وDelivery callbacks، و`npm run worker:media` للملفات وعينات اعتماد القوالب. كل عملية لها `DATABASE_URL` ومفتاح التشفير المناسبان للبيئة نفسها. `worker:messaging` لم تعد تحل inbound/callbacks؛ غياب `worker:events` يبقي الأحداث محفوظة ومعلقة، ولا يضيعها أو يجعل قبول Webhook دليلاً على نجاح معالجتها. لا تُشغل worker بأسرار Production في بيئة الاختبار.

Worker الأحداث لا تتصل بمزود خارجي. `MESSAGING_EVENT_BATCH_SIZE` الافتراضي 50 (1–500)، و`MESSAGING_EVENT_POLL_MS` الافتراضي 2000 (100–60000)؛ هذه إعدادات deployment تقنية، وBusiness connections لا تزال من UI. تعرض صفحة Webhook أعداد pending/failed/Needs Attention وآخر معالجة وأقدم حدث معلق، ويمكن تصفية الحالة وقراءة سجل المحاولات. عند فشل DB/domain processing تحفظ backoff وخمس محاولات مع rollback لأي أثر جزئي. بعد FAILED أصلح السبب ثم أعد المعالجة من UI بملاحظة وversion؛ Manager اتصال فرعه أو Super Admin فقط. لا تعدل payload أو counters يدوياً، ولا تستخدم Event retry لإعادة إرسال Customer message.

اختبار integration شغّل worker الأحداث المترجمة كعملية Node مستقلة أثناء Provider send وهمية معلقة، وثبت استمرار inbound/Delivery؛ لا يثبت UI E2E أو Meta live. راجع `messaging-performance.md` لقياس burst قبل فصل HTTP ingestion وبعده.

شغّل `docker compose --profile media up -d clamav`، ثم تحقق من `docker compose ps` وصحة الخدمة. خدمة ClamAV لا تعرض ملفات الجهاز ولا تتلقى paths، ومنفذها مقيد بـlocalhost؛ تحتاج نحو 4 GiB RAM وفق إعداد Compose. يحدّث FreshClam signatures تلقائياً؛ adapter يرفض definitions أقدم من سبعة أيام. إعداد `infra/clamd.conf` يرفض الملفات المشفرة وتجاوز حدود الفحص. لا تستخدم scanner وهمياً في عملية التطبيق أو العامل الحقيقية.

اضبط متغيرات infrastructure في بيئة API وMedia worker: `CLAMAV_HOST` و`CLAMAV_PORT` و`MEDIA_MAX_BYTES` و`MEDIA_STORAGE_BACKEND`. Local للتطوير يخزن الملفات في `.local/media` خارج web root. بعد `npm run build`، شغّل `npm run worker:media` إلى جانب `worker:messaging` و`worker:events`؛ Media worker مستقل ولا يحتاج Business credential إضافية خارج إعداد Messaging في الواجهة. يمكن تشغيل `node dist/scripts/check-media-scanner.js` ببيئة ClamAV نفسها؛ يجب أن يقبل PDF اختبارياً ويرفض توقيع الاختبار الآمن لمضاد الفيروسات دون حفظه على disk. تحقق ذلك محلياً على ClamAV 1.5.4، ولا يثبت اتصال Meta/S3 حياً.

للإنتاج اختر صراحة `MEDIA_STORAGE_BACKEND=s3` وbucket خاصاً عبر `MEDIA_S3_BUCKET` و`AWS_REGION`، وcredentials deployment صريحة `MEDIA_S3_ACCESS_KEY_ID` و`MEDIA_S3_SECRET_ACCESS_KEY` و`MEDIA_S3_SESSION_TOKEN` اختيارية؛ لا يقرأ adapter ملفات `~/.aws` أو AWS profiles الشخصية، أو إعدادات endpoint لمخزن S3-compatible. لا تعط bucket public access؛ API وحده يحمل ويراجع ACL. Local ممكن فقط باختيار صريح ومسار خاص مشترك بين API والعمال، ويحتاج نسخاً احتياطية متسقة؛ لا يصلح disk مؤقت داخل replicas مستقلة. إعداد مخزن الملفات والـscanner هو infrastructure deployment، بينما credentials المزود وأرقام Messaging تدار من UI. تغيير backend أو bucket بدون نقل objects القديمة سيجعل قراءتها `MEDIA_STORAGE_UNAVAILABLE`؛ لا تغير metadata في قاعدة البيانات لتجاوز ذلك.

الأنواع المدعومة حالياً للوارد هي JPEG/PNG وPDF وOGG/MP3/M4A وMP4 وWebP sticker. يظهر المرفق في المحادثة بحالة `QUEUED/RUNNING` مع تعليق العميل كنص؛ التحميل محجوب حتى `READY`. عند malware/type/hash/size rejection يبقى `REJECTED` بلا bypass. عند provider/scanner/storage failure تحدث حتى خمس محاولات وbackoff، ثم `FAILED`؛ بعد معالجة السبب يستطيع Super Admin أو Manager ضمن النطاق طلب دورة جديدة من UI بملاحظة وversion، دون تعديل Message أو حذف سجل المحاولات. Agent يحمل مرفقات Leads المملوكة له فقط. Media الملتبسة تبقى في مراجعة Connection، والربط الصريح ينقل الصلاحية إلى Lead؛ لا تُخمن الحملة.

الإرسال الصادر من Composer يدعم JPEG/PNG/PDF وOGG/Opus وMP3 وM4A/AAC وMP4/H.264 مع AAC واحد أو بلا صوت، وWebP512×512 ثابتة/متحركة. اختر النوع المسموح لدى Sender ثم الملف وارفعه للفحص؛ image/document/video تدعم caption اختيارية، وaudio/sticker بلا caption وتعرض الواجهة إرسال أي نص برسالة مستقلة. تعرض الواجهة سقف infrastructure/provider، وهو5 MiB للصورة،16 MiB للصوت/الفيديو،100/500 KiB للملصق الثابت/المتحرك، وPDF حتى الحد الأدنى من100 MiB وحد infrastructure الافتراضي25 MiB. لا تقبل uploads غير المفحوصة أو codecs غير مدعومة؛ غياب ffprobe يظهر MEDIA_PROBE_UNAVAILABLE بـ503 ولا يحفظ READY. العامل يحفظ failure retryable دون provider call عند غياب probe؛ عالج installation ثم أعد المحاولة من history عند بلوغ DEAD، بلا تعديل DB يدوي.

الإرسال يخضع للـController وConsent/DNC والنافذة والسياسة؛ خارج نافذة Meta لا يرسل هذا المسار media freeform. Worker يرفع asset ثم يعيد فحص السياسة قبل customer dispatch؛ upload failure retryable، وUNKNOWN من send تحتاج مراجعة دون retry تلقائي. Office/AAC/AMR/3GP formats غير مدعومة حالياً؛ media template headers تستخدم مسار TEMPLATE المستقل أدناه، ولا تدعي capability دعمها. تحديث حدود المزود يتم ضمن adapter profile موثقة بعد مراجعة المصدر، ولا يغير حدود Business للحملة. refresh للمحادثة الحالية يحفظ draft؛ أزرار التحميل والفحص لا ترسل النموذج.

تضمّن backup ملفات التخزين الخاصة مع PostgreSQL ونسخ object versions/lifecycle المناسبة. لا تحذف object مرتبطة بـ`READY` أو Message تاريخية؛ ملفات `.part-*` المحلية ليست قابلة للتحميل، وتُنظف بعد انقطاع كتابة عند التحقق من أنها غير نشطة وضمن Media root فقط. لم يجر اختبار restore للمرفقات أو S3 live، ويبقي Coverage ذلك واضحاً.

## إيقاف الإرسال المؤقت بعد نتيجة مجهولة

نتيجة مجهولة تعني أن المزوّد ربما قبل الرسالة. توقف المنصة رقم الإرسال نفسه مؤقتًا وتواصل بقية الأرقام. بعد ثلاث نتائج مجهولة متتالية على الاتصال يتوقف الاتصال كله. تعرض **إعداد الرسائل ← حالة الإرسال** عدد الأرقام المتوقفة وسبب التوقف ووقت انتهائه.

لا يلزم إجراء لاستئناف الإرسال: بعد المهلة تُجرّب رسالة واحدة. راجع الرسائل المجهولة نفسها في WhatsApp قبل إعادة كتابتها. اتصال لم يُختبر بعد، أو سُحب إذنه، يبقى ممنوعًا من الإرسال حتى ينجح اختباره.

## استرداد فشل إرسال Message

في Lead Conversation اختر **تفاصيل الإرسال والمحاولات** بجوار outbound Message. تعرض الحالة ومعرف المزود وتوقيتاته وQueue error وعدد محاولات worker، وسجل dispatch وDelivery events والاسترداد مع pagination. فشل رفع media قبل customer dispatch قد يملك Queue attempt دون dispatch attempt؛ هذا ليس فقداً للتاريخ. الصفحات تعيد فحص Lead access؛ Agent السابق يفقدها بعد إعادة الإسناد.

عندما يظهر إجراء إعادة القائمة، أصلح سبب الخطأ ثم أدخل سبباً واضحاً وأكد إرسال المحتوى المحفوظ نفسه. يشترط المؤلف البشري الأصلي الذي بقي Controller وصلاحية Lead، وFAILED/DEAD مؤكدة قبل قبول المزود. الطلب يحفظ Audit وversion/history ويمنح خمس محاولات worker إضافية دون تصفير الأرقام، ثم يعيد فحص السياسة قبل الإرسال. إعادة الطلب بالنسخة القديمة تعرض conflict ولا ترسل نسخة أخرى. تغيير DNC/Controller/Template/Scope أو تعطيل Sender يمنع المسار ولا يختار رقماً بديلاً.

UNKNOWN أو PREPARED/accepted outcome لا تستخدم هذا الإجراء، وكذلك FAILED بعد قبول/Delivery callback. راجع المزود وNeeds Attention وفق الإجراء السابق؛ إزالة سبب المراجعة لا تسمح بإعادة Message مجهولة. لا تغيّر Message/Job states أو Provider ID يدوياً. إذا تولّى مستخدم آخر المحادثة، لا يغير author في سجل سابق؛ يبدأ Message جديدة بهويته الحالية من composer وفق السياسة. تحقق المسار بPostgreSQL وfakes، وبBrowser لمساري Human TEXT وVIDEO template؛ لا Meta live أو standalone attachment recovery Browser.

## الاختبارات العامة والنسخ الاحتياطي

`npm test` يشغّل اختبارات الوحدة الحالية. `npm run typecheck` و`npm run web:typecheck` و`npm run web:build` تفحص البناء. لا تُعتبر هذه بديلاً عن integration/E2E/load tests الواردة في `06`.
`npm run test:integration` يستخدم Email adapter وهمياً، ولا يتصل بمزود بريد حقيقي. يتطلب تحقق SMTP sandbox/live حساباً أو Credential مخصصة ومصرحاً بها؛ حالياً الحالة `Live Verification Pending External Credential/Approval`. لا تشغّل worker ضد اتصال Production أثناء الاختبارات.

لاختبارات API: أنشئ قاعدة منفصلة `lead_operations_test` داخل حاوية المشروع (`docker compose exec -T postgres createdb -U lead_operations lead_operations_test` مرة واحدة). اضبط `DATABASE_URL` على هذه القاعدة وطبّق `npm run db:migrate`، ثم اضبط `TEST_DATABASE_URL` على الرابط نفسه وشغّل `npm run test:integration`. الاختبار يرفض أي اسم قاعدة غير `lead_operations_test` ويفرّغ بياناتها قبل كل تشغيل؛ لا توجهه إلى قاعدة التطوير أو الإنتاج. لا تعرض روابط الاتصال أو كلمات المرور في السجل. قاعدة التطوير نفسها تبقى منفصلة.

إذا توقفت بوابة PostgreSQL أثناء اختبار يحقن أخطاء عبر trigger اصطناعي، افحص كتالوج قاعدة الاختبار عند تكرار الإخفاقات. لإعادة الانحدار، استخدم قاعدة اختبار Compose مؤقتة حديثة التهيئة بالمخطط نفسه، أو أزل أثر fixture المثبت بعد انتهاء عمليات الاختبار. يزيل تفريغ الصفوف بيانات fixtures ويبقي تعريفات triggers.

خطة الإنتاج هي نسخة PostgreSQL متسقة عبر `pg_dump`/managed snapshots مع نسخ ملفات object storage ذات الصلة، واحتفاظ محدد واختبار استعادة دوري في بيئة معزولة. يجب اختبار استعادة فعلية قبل اعتماد المنصة؛ لم يُجر هذا الاختبار بعد. migrations تُطبق قبل تفعيل نسخة التطبيق الجديدة، وبعد snapshot، ولا يُنفذ تعديل يدوي غير موثق لبيانات الإنتاج.

## الأسرار والتكاملات

### Browser E2E محلية

بعد migrations على `lead_operations_test` اضبط `TEST_DATABASE_URL` المحلية و`E2E_RESET_TEST_DATABASE=1` صراحة ثم شغّل `npm run test:e2e`. هذا يفرغ قاعدة الاختبار ويُنشئ fixtures؛ لا تشغله بالتوازي مع integration tests أو benchmark، ولا في production. تحتاج port4100 فارغة؛ harness ترفض reuse لخدمة موجودة. للاختبار على Windows استخدم `E2E_BROWSER_CHANNEL=msedge` (تحقق محلياً) أو `chrome` المثبتة، بcontext جديدة مؤقتة بلا حساب شخصي. في CI اترك channel غير مضبوطة وثبّت Browser الخاصة بـPlaywright عبر `npx playwright install chromium` في بيئة الاختبار المناسبة. لا تُحفظ cookies أو credential حقيقية أو profile مستخدم في الاختبارات. رحلات media template وMeta Source وSource bindings تعيدان استعمال storage state لجلسات Manager/Agent اصطناعية سابقة في الذاكرة فقط؛ quota login الإنتاجية10/15min تبقى مفعلة.

المسار الحالي يثبت Human text/recovery/control/history/ACL وDNC/UNKNOWN وXSS وArabic mobile/RTL وFrench/English، وaudio/video/animated sticker upload/send/download وcodec rejection وحفظ draft وعدم إرسال preview download؛ تشمل أيضاً إنشاء/اعتماد/ربط/إرسال قالب HEADER/BODY/FOOTER من الواجهة واختبار اتصال بقالب ثابت وLogout؛ CTA وdynamic URL suffix preview/history وQuick Reply create/bind/send/signed inbound/replay/history/link مع escaped labels وArabic390px؛ 9 Browser tests ناجحة، بما فيها approval sample VIDEO/failure/retry/download وVIDEO template منفصلة مع rejection/recovery/SENT/history/download/Arabic390px. تشمل أيضاً Meta Source create/discovery/questions/failure/rediscovery/disable/reconfigure/history/secrets/Agent denial/Arabic390px. تشمل أيضاً Super Admin shared Form grant وManager binding/edit/conflict/history/revoke-restore/explicit reactivate وAgent403/RTL390px، وMapping suggestions/typed preview/error-valid/normalization/Draft-Publish-Draft retains published/RTL390px. لا standalone media/text template recovery أو Messaging Connection setup أو كامل platform E2E. لقطات `.local/e2e/conversation-ar.png` و`mobile-fr.png` و`template-url-ar.png` و`quick-reply-ar.png` و`template-sample-ar.png` و`media-template-ar.png` و`meta-source-ar.png` و`source-binding-ar.png` و`source-access-ar.png` و`source-mapping-ar.png`، وtrace/screenshot failures داخل `.local/e2e/results`، وfixture ذات password/token اختبارية عشوائية داخل `.local/e2e/fixture.json`؛ جميعها ignored ولا ترفعها إلى Git. harness تغلق API وDB والـBrowser بعد الاختبار، ولا تتطلب إيقاف Docker؛ استخدم entrypoint الإنتاج المعتادة للتطبيق، وليس `test-e2e/server`.

للتحقق المحلي من Messaging burst استخدم `npm run benchmark:messaging -- --reset-test-database` بعد ضبط `TEST_DATABASE_URL` المحلية وتطبيق migrations؛ يفرغ بيانات `lead_operations_test` ويرفض development/remote database. لا تشغله بالتوازي مع integration tests؛ التقرير في `.local/performance/messaging-latest.json`. إعدادات workload والقياسات والحدود موثقة في `messaging-performance.md`؛ المزود وهمي ولا تثبت النتائج Meta live أو سعة إنتاجية.

للتحقق من حمل الإدخال الموقّع، طبّق migrations على قاعدة `lead_operations_test` المحلية المعزولة، واضبط `TEST_DATABASE_URL` لها، ثم شغّل `npm run build` و`node --test dist/test-integration/generic-sources.test.js`. تُهيّأ بيانات الاختبار في القاعدة المحددة، لذا خصّص لها نسخة مستقلة عن أي مجموعة اختبارات جارية. يرسل الاختبار أربع دفعات عبر HTTP على loopback ويطبع p95 وزمن معالجة الدفعات. تشمل بوابة النجاح إزالة التكرار، وسعة التوزيع، وتطابق المتابعات وAudit وإشعارات المدير وAnalytics.

`CREDENTIAL_ENCRYPTION_KEY` سر deployment مستقل عن Business-managed credentials؛ لا يُنشر ولا يُرسل للـAI. تغيير المفتاح يحتاج عملية تدوير تعيد تشفير الأسرار؛ لم تُنفذ واجهة التدوير بعد. لا تضف Credential حقيقية إلى التطوير الحالي. إعداد مزودي Meta وMessaging وPayment وEmail وAI من الواجهة لم يكتمل بعد، لذا لا تُستخدم Connections حقيقية أو تُعرض حالة نجاح مزيفة.
# تشغيل Bank Transfer — 2026-10-08

ابدأ من Payment setup → إعداد التحويل البنكي، ثم Branch Payment Method. أدخل حساب الشركة المقصود وعملاته وTEST/LIVE صراحة، ولا تستخدم حسابًا شخصيًا. تغيير المستفيد أوaccount identity يحتاج Connection جديدة؛ تعديل التعليمات والتعطيل يحفظان الطلبات والتاريخ. إنشاء الطلب لا يثبت دفعًا.

التحقق اليدوي: Manager ضمن الفرع أوSuper Admin يراجع الحركة SETTLED في البنك نفسه ويطابق account/beneficiary/reference/exact amount/currency، ثم يسجل transaction ID ووقت التسوية والسبب والإقرار. تصريح العميل أوإيصال مصوّر لا يكفي. مصدر التأكيد AUTHORIZED_MANUAL يبقى ظاهرًا في Lead، مع Payment وEnrollment منفصلتين.

التحقق الآلي: لا Bank API مفترضة. جهّز connector مستقلًا مصرحًا له بقراءة سجلات البنك، وراجعه ثم أعد source HMAC من واجهة الحساب وفق `bank-transfer-integration.md`. لا تمنح signing key للعميل/Agent أوAI. اختبر في TEST بمصدر مخصص؛ اختبار feed الاصطناعية لا يثبت external bank أوLIVE. المصدر الجديد يعطل القديمة دون حذف الأدلة المقبولة. مصدر/حساب معطل يمنع inbound جديدة؛ worker تستكمل evidence المقبولة تاريخيًا.

`payment-worker` تشغّل bank reconciliation مع بقية providers. راقب Inbox state/error/attempts، وعالج السبب قبل retry ذات reason/version. Wrong money/reference أوunmatched request لا تُصلح بتعديل DB/receipt؛ تبقى Needs Attention. Budget خمس attempts؛ exhausted records محفوظة، ولا يوجد replay لعملية مالية خارجية لأن feed read-only. Audit failure لا يسمح بحفظ proof/Payment/Enrollment جزئية. Backup/restore تشمل account/source secrets/requests/receipts/jobs/proofs وcredential encryption key كما في بقية Connections.

## AI Provider/Profile setup

من AI setup ينشئ Manager اتصالًا لفرعه أوSuper Admin اتصالًا مشتركًا/لفرع، ويدخل credential مخصصة للمؤسسة والمشروع من مزودها. الاختبار يفحص authentication/model catalog فقط؛ لا يرسل Lead data ولايثبت inference. اختر task/model صراحة من catalog الحالية. Credential لا تُعرض بعد الحفظ؛ rotation/reconnect/disable/history متاحة داخل المنتج. بعد rotation أوتعطيل الاتصال/الفرع تصبح profiles غير متاحة حتى تحقق حالي صالح؛ التاريخ يبقى.

عند AUTH_EXPIRED/ERROR راجع credential لدى المزود، عدّلها من UI، ثم أعد test. Late response بعد rotation/revocation لا تعيد CONNECTED أوcatalog قديمة. لا تستخدم CLI/DB لإجبار الجاهزية أوتفعيل Campaign AI؛ knowledge/effective config/tools/runtime لم تكتمل بعد. التحقق المحلي actual HTTP mocks فقط: 151 unit/60 integration/28 Browser، 001–091/build/typecheck. Live Verification Pending External Credential/Approval. تفاصيل القرارات في `ai-provider-foundations.md`.

## Campaign Knowledge

من Campaign details يمكن Manager ضمن فرعه أوSuper Admin تحرير الأقسام/FAQs/claims/links، ومراجعة Preview ثم Save Draft مع سبب. Publish approved knowledge ينشر Draft محفوظة فقط ويحفظ snapshot/history؛ التعديل التالي لا يبدل Published حتى اعتماد جديد. History تعرض metadata بصفحات ونسخة مختارة بمحتواها. Version conflict يتطلب Reload ومراجعة التعديل الحالي قبل حفظ جديد؛ لا force overwrite أوDB edits.

لا تستنتج inference/assistant readiness من Publish؛ scanned approved files وqualification/effective configuration/tools/runtime/evaluations باقية. الروابط HTTPS معتمدة كعناوين دون fetching محتواها. GET/history مسموحة للمراجعة بعد تعطيل Branch، والتعديل/النشر ممنوعان؛ Agent لا يدير Knowledge. التحقق 153 unit/61 integration/29 Browser و001–092/build/typecheck؛ لا external provider call من Knowledge. `ai-campaign-knowledge.md` يحدد الحدود الحالية.

## Shared AI profiles

Super Admin فقط تدير Organization AI connection branch-use من تفاصيل AI setup. اختر Branch وactive وسبب، واحفظ grant أوrevoke؛ version/history/Audit محفوظة. Manager يختار فرعه في usable profiles view لقراءة metadata/catalog availability فقط، ولا يحصل على credential أوconnection management. Version conflict يتطلب refresh/review دون force overwrite. Connection/Branch/Profile disable توقف current availability؛ revoke تمنع shared metadata use التالية وتحفظ التاريخ. لا تستنتج inference أوassistant activation من grant أوcatalog. Native/API/UI regression 153 unit/62 integration/30 Browser و001–093/build/typecheck؛ actual HTTP mock في Browser، وLive Verification Pending External Credential/Approval. `ai-shared-profile-use.md` يحدد الحدود.

## Campaign Knowledge files

من Campaign Knowledge ارفع TXT/PDF/PNG/JPEG بعنوان واضح. `worker:media` مع private storage وClamAV ينقل QUEUED إلى REVIEW بعد نجاح الفحص؛ إذا بقي QUEUED افحص worker/scanner/storage health وerror/history من الواجهة. Scanner transient failure يعاد حتى خمس محاولات، FAILED/REJECTED تبقى تاريخيًا؛ أصلح infrastructure ثم أعد رفع أصل جديد. لا تثق في filename/MIME ولا تستخدم public blob URLs.

في REVIEW اقرأ النص أوdownload الملف ثم اعتمد أوارفض مع reason. Approval لا تنشر المعرفة: حدد Include in Draft ثم Save/Preview/Publish. Pending/foreign/rejected IDs تُرفض من Backend وDB. History publication تعرض manifest الأصلية، وإزالة file من Draft لا تمحوها. Agent لا يدير/ينزل Knowledge assets؛ runtime access scope يُنفذ في مرحلة AI tools. حجم TXT 32KiB، والحد العام عبر infrastructure `KNOWLEDGE_ASSET_MAX_BYTES` الافتراضي 10MiB. Restore يجب أن يجمع DB وprivate blobs. لا delete آلي للأصول، ومراجعة orphan storage تتطلب DB inventory موثوقة دون حذف أي key referenced. راجع `ai-knowledge-assets.md`.

## Campaign Qualification setup

في تفاصيل Campaign افتح إعداد التأهيل. أضف الأسئلة ورتبها وحدد required/optional؛ ربط Field اختياري،والحقل يجب أن يكون active/MANUAL/usable_by_ai في الحملة. Field binding التي غُيّرت صلاحيتها تُرفض في save/preview/reenable. عرّف ALL_REQUIRED أوشروط صريحة بقيم typed،وhandoff on completion أوشروط إضافية؛global mandatory handoff لا يتوقف من هذه الإعدادات. أدخل preview answers للتحقق دون أي تغيير للـLead/Field/Conversation،ثم احفظ مع reason. Version conflict يتطلب reload/review. Disable-only ممكن بعد field revocation،ويحفظ history؛الإعادة تتطلب mapping صالحة. تاريخ التعريف ونسخه السابقة من نفس الواجهة. لا تعتبر config enabled دليل تشغيل AI؛actual tools/runtime/evaluations باقية. راجع `ai-qualification-configuration.md`.

## Effective AI Configuration

من Campaign setup راجع Branch defaults ثمCampaign overrides؛ تغيير Default يؤثر على الحملات التي ترثه فقط،ويحفظ version/history/reason. اختر task Profile متاحة حاليًا،واللغة والنبرة والوجهة البشرية/SLA عند الحاجة؛null فيCampaign تعني وراثة،tone فارغة explicit clear. لا تعدّلlegacy JSON أوdeployment. استخدم Refresh effective AI preview لعرض source/Knowledge-Qualification/Profile-Connection-grant versions/hash/Messaging window/Sender وreadiness blockers. Shared Profile تحتاج current Admin grant؛بعدrevoke/disable لاfallback،أصلح setup أوامسحreference. أي Field type/options/permission change تعيدفحصcriteria. History الأصلية منواجهةكلscope. هذه preview لا inference أوsend أوLead mutation؛runtime/tools/policies/simulation لمتكتمل. راجع `ai-effective-configuration.md`.

## جمع Qualification على Lead

من تفاصيل Lead افتح «تأهيل Lead»، وحدّث الإجابات لقراءة الحالة الحالية. احفظ كل إجابة من واجهتها؛ السؤال المرتبط بـField يستعمل type/options/validation وصلاحيات Field نفسها، ويحدث Field الحالية وسجلها. المصدر Human لهذه العملية؛ العميل لا يختار AI/Form. النتيجة تعرض ما ينقص والشروط المحققة من القواعد الحالية، ولا تُنقل المحادثة أوترسل رسالة عند الحفظ.

عند Version conflict حدّث البيانات وراجع draft قبل إعادة الحفظ؛ لا force overwrite أوتعديل DB. Retry لنفس الطلب محفوظة تمنع duplicate history/Field writes. بعد تعديل Field من واجهة أخرى استعمل تحديث الإجابات لمشاهدة المرجع الحالي؛ تاريخ الجمع يحتفظ بالإجابة الأصلية. تغيير تعريف السؤال يحجب تفسير إجابته القديمة، أما السؤال المطابق فيحتفظ بإجابته عند إعادة الترتيب أوdisable/reenable. التاريخ متاح readonly بعد تعطيل التأهيل؛ Branch معطلة تمنع الحفظ.

إذا كانت النتيجة unavailable راجع current Field visibility/type/options/binding/usable_by_ai مع Manager. لا تستنتج اكتمالًا من Fields لا يحق للمستخدم رؤيتها. التصحيح typed ممكن لقيمة قديمة غير صالحة إذا كان Field نفسه متاحًا ومسموحًا. إعادة assignment أوSession revocation تمنع القراءة والحفظ والتاريخ قبل أي idempotency replay. كل Capture وAudit/Field history ذرية. راجع `lead-qualification-results.md`. AI/Form approved actions وruntime/evaluations لم تُنفذ في هذه المرحلة.

## AI Follow-up policy

من تفاصيل Campaign افتح «سياسة متابعة AI». حدد initial delay وأضف التأخيرات بالترتيب وبالثواني؛عددها هوmax attempts للدورة. حددstop-on-reply وfinal COMPLETE/HANDOFF،واكتبreason واحفظ. لاschedule مفعلة دونdelay واحدة علىالأقل،ولاBusiness delays افتراضية. Disable يحتفظبالتعريفوالتاريخ. عندVersion conflict حدّثوقارنقبلالحفظ؛Branch disable تمنعالتعديل،وتبقيhistory للمراجعة.

Preview تستعملinputs مفترضة وDBclock؛تختبرWAIT/DUE/stops/exhaustion فقط،ولاLead facts أوCustomer send. Human/handoff/closed stops إلزامية؛sending hours/timezone/frequency/provider constraints منCentral Messaging Policy التييجبفحصهاقبلأيsend حقيقية. DUE لايعنيsend authorization،وconfiguration enabled لاتشغلassistant/jobs. راجعنسخةpolicy/history منالواجهة،وcurrent policy/hash منeffective AI preview. Actual runtime/dispatch/evaluations باقية؛لاCLI/DB edits لتجاوزالجاهزية. تفاصيلالعقدفي `ai-followup-policy.md`.

## تشغيل إعدادAI behavior policies

منCampaign details افتحسياساتسلوكAI: اضبطBranch defaults للformality/disclosure/handoff،ثمCampaign overrides وreturning-contact rule عندالحاجة. راجعالنص معالسياسةالقانونيةوالتشغيليةالمعتمدة؛النصالمحفوظلايعنيlegal verification. Null تعنيوراثة،وclear returning يعيدUNCONFIGURED/review. احفظreason وراجعcurrent effective versions/source/history. Stale edit409 تحتاجreload ومراجعة؛لاforce overwrite.

المعاينةhypothetical وتعرضno-mutation/no-send؛لاتفتحLead/Conversation أوتنشئLead أوترسلtransition message. CREATE_NEW تتطلبعندالتنفيذمطابقةوحيدةومرجعCampaign صريحًاوبياناتFields المطلوبةمنمصدرموثوق. AI runtime/approved tools/actual handoff/returning/follow-up/SLA/jobs مازالتغيرمنفذةفيهذهالمرحلة؛setup لايفعلAI.

## تشغيل واستعادة Bulk Create Follow-up — Native172

راجع [العقد](bulk-follow-ups.md). شغّل migration172 على development وtest دون إعادة تهيئة بيانات الأعمال. استخدام المنتج من Leads: تحديد حتى50 → موعد المتصفح/الأولوية/الملاحظة/المسؤول → مراجعة وتأكيد. نتائجكل عنصر مستقلة؛رسالة النجاح أوretry لا تُرسل للعميل. المهمة تظهر في Lead وFollow-ups،وسجلها من زر Task history. إشعارات الاستحقاق تعمل بالـnotification worker الحالية ولا تتجاوز current task/Lead ACL.

عندlost ACK/HTTP500 أوBULK_REQUEST_PAUSED/BULK_ITEM_RETRYABLE أعد الطلب الأصلي من زر retry قبلتغيير التحديد/الحقول أوrefresh. لا تكرر intent بمفتاح جديد لتجاوز خطأ. راجع current scope/Lead version/owner active ثمحدّث preview إذا لم ينشأ العنصر. لا تغيّر receipt أوhistory أوSession يدويًا. budget البنية `BULK_FOLLOW_UP_REQUEST_BUDGET_MS` افتراضي15s،100..30000ms،statement8s وlock750ms لكلtransaction؛ليس business-managed setup أوقدرة إنتاجية مضمونة. unknown failures آمنة فيالواجهة،وتفاصيلها في structured server logs دون أسرار؛Audit failure يلغي العنصر فقط.

التحقق: compiled unit وPostgreSQL integration علىlead_operations_test،ثمBrowserE2E مع E2E_RESET_TEST_DATABASE=1 وEdge،بالترتيب دون تزامن PG/Browser علىالقاعدة نفسها. لاreset لقاعدةdevelopment ولاPreview. اختبارات focused الجديدة: bulk-follow-ups،ومعهاbulk-fields وlead-workflow وfollow-up-notifications للتراجع.

## تشغيل Export — Native173–174

راجع [عقد التصدير](lead-export.md). بعدmigrations173–174 شغّل `npm run worker:exports` كخدمة application worker منفصلة بجانب Backend. الإعداد الافتراضي لا يحتاج credential خارجيًا أوتعديل business records. اختبارات التشغيل تستعمل `EXPORT_WORKER_ONCE=1` معDATABASE_URL لقاعدةtest فقط؛لا تشغّل workers أخرى أوPreview لأجلExport. خيارات capacity/retention فيالعقد،وهي deployment settings وليستbusiness setup يدويًا.

المستخدم: طبّق الفلاتر أوSaved View منLeads،راجع أعمدةExport وحقولCampaign إن وجدت،اخترfiltered/selected ثمpreview/confirmation. يوضح الطلب WAITING/DONE/count/history. تنزيلCSV يعيدقراءةقيموصلاحياتحالية منmanifest الخاصة. عندlost ACK استخدمزرإعادةطلبالإنشاءنفسه؛عندDead Letter أصلحالسببالتشغيليثمزرRetry failed processing بصلاحيةصاحبالطلبالحالية. لا تغيّرhash/cursor/receipt أوDB rows يدويًا. الإلغاءمنقائمةالصادراتيحذفmembership دونتعديلLeads،وTTL تمنعالتنزيلوتنظفmembership فيدورةworker. التاريخيبقىمحفوظًا.

الـprocessing error generic فيUI؛راجعstructured event `export_worker_cycle_failed` أوhistory/errorCode. إذاكانAudit نفسهغيرقابلللكتابةتفشلtransaction كلهاولا تُنشرصفحةبلاAudit. ملفجزئيأوقراءةمنقطعةلا تُعدنجاحًا؛أعدتنزيلالطلببعدتصحيحالوصول أوإنشئintent جديدةللنطاقالحالي. CSV تحتويبادئةنصيةلبعضالخلايا؛لا تعدهاround-trip خامًا أوتزيلحمايتها ثم تفتحهاكصيغ. لاpublic artifact أوfilesystem cleanup commands؛القيملا تُخزنفيملفخاصقديم.

### مراجعة الهوية والحقول قبل اعتماد المعالجة

نفّذ القراءة على نسخة محمية حديثة بحساب مخوّل بالفرع فقط. اربط ‎$1 بمعرّف المؤسسة و‎$2 بمعرّف الفرع. تحدد النتائج مواضع المراجعة دون استخراج بيانات الاتصال أو نصوص الطلبات.

```sql
BEGIN READ ONLY;
SELECT l.id AS lead_id, l.contact_id, s.id AS submission_id
FROM lead l
LEFT JOIN contact c ON c.id=l.contact_id AND c.organization_id=l.organization_id
LEFT JOIN source_submission s ON s.lead_id=l.id AND s.organization_id=l.organization_id AND s.branch_id=l.branch_id
WHERE l.organization_id=$1 AND l.branch_id=$2
 AND (c.phone_normalized !~ '^\+[1-9][0-9]{7,14}$'
 OR s.raw_payload#>>'{contact,phone}' ~ '^[[:space:]().-]+$')
ORDER BY l.id;
SELECT l.id AS lead_id, v.field_id, cf.required_stage
FROM lead l JOIN lead_field_value v ON v.lead_id=l.id
JOIN campaign_field cf ON cf.field_id=v.field_id AND cf.campaign_id=l.campaign_id
WHERE l.organization_id=$1 AND l.branch_id=$2 AND cf.required_stage IN ('LEAD_CREATION','CLOSE')
 AND v.value='[]'::jsonb;
ROLLBACK;
```

راجع المصدر والتاريخ ضمن صلاحيات السجل. وجود طلبين للشخص نفسه لا يثبت التكرار. راجع الحالات الملتبسة مع مالك البيانات دون دمج أو فصل آلي. لا تكشف القراءة مدخلات خارج هذا الفرع أو بيانات لم تُحفظ في المصدر. عند إنشاء طلب يدوي أرسل requestId جديداً لكل طلب مقصود، واحتفظ بالمفتاح والحمولة نفسيهما عند إعادة المحاولة. تتعارض إعادة استخدام المفتاح مع حمولة مختلفة برمز 409.
## مراقبة المعالجة المستقلة والاستعادة

يختبر المسار /health/ready اتصال API بقاعدة البيانات. لا يضمن وصول رسالة ولا انتهاء مهمة. بعد الترحيل 286 وتشغيل العمال، شغّل `npm run health:operations` من البناء نفسه في عملية مراقبة مستقلة لها اتصال القاعدة والماسح. لا تمرر المفاتيح عبر سطر الأوامر. اضبط المشرف ليجمع stdout وstderr ويرسل إنذارًا لقناة التشغيل خارج طوابير المنصة عند رمز خروج غير صفري أو فقد التنفيذ. التكرار المقترح مرة في الدقيقة، مع مهلة خارجية لدورة الفحص. لم تُضبط قناة حية في بيئة المراجعة.

- يُحدّث كل عامل سجل آخر دورة مكتملة لكل نوع مرة كل 30 ثانية على الأكثر عند ثبات الحالة، وفور تغيرها. لمصدر البيانات مسارات مستقلة. نطاق القياس نوع العامل عبر النسخ، وقد تخفي نسخة سليمة تعطل نسخة أخرى. راقب كل عملية أيضًا عبر المشرف. لا يشترط نجاح دورة خالية وجود مهمة.
- يبيّن worker_health الأسماء المفقودة أو المتأخرة أو المخفقة وأقدم استحقاق بالثواني في الطوابير المحددة في operation_queue_due. تظهر الإيجارات المنتهية مستقلة. القيمة الافتراضية WORKER_ALERT_SECONDS هي 300، والحد الأدنى 60. اختر قيمة أكبر من الدورة القصوى المتوقعة. لا تشمل القائمة كل مراحل الخدمات، وخصوصًا المراجعات اليدوية. افحص كذلك تنبيهات التشغيل وحالات DEAD_LETTER والنتائج المجهولة من واجهاتها. لا تُعد إرسال مهمة مجهولة تلقائيًا. سجّل وقت العطل وأعد فحص العامل بعد عودته.
- يعرض `records` ضمن worker_health عدد السجلات المؤجلة (`retrying`) والمعزولة (`held`) لكل طابور. وجود سجل معزول يجعل النتيجة غير سليمة. السجل المعزول لا يوقف غيره، لكنه لن يُعالج وحده. تقديمات المصادر المعزولة تظهر في «يحتاج إجراء» وتُستأنف من شاشتها. لبقية الطوابير أصلح السبب ثم شغّل `npm run release:records -- <queue>`، ويمكن إضافة معرّف سجل واحد. يعيد الأمر السجل إلى الدور فقط، ويطبق العامل كل القواعد الحالية من جديد.
- يتحقق scanner_health من حداثة التعريفات وفحص عينة سليمة دون بيانات عملاء. عند الفشل راجع حالة clamd وحجم الذاكرة وتحديث التواقيع. يبقى الحجز مفروضًا على الملفات. تعطل المراقبة لا يفتح الحجز ولا يوقف API. في التشغيل المحلي المقيد يظهر غياب عمّال غير مشغّلين عمدًا، فلا تبدأ عمّال النقل الحقيقي لجعل المؤشر أخضر.

### استعادة متسقة وتدوير مفاتيح

1. أوقف الكتابات والاستهلاك قبل اللقطة المتسقة واحتفظ بتوقيت التوقف وإصدار التطبيق وملفات الترحيل ومعرّف حزمة النسخ. احفظ dump كاملًا ونسخة مخزن الملفات أو إصدارات كائناته وبصماتها تحت حماية منفصلة. تحقق من قراءة كامل الأرشيف وبصماته قبل أي ترحيل. نسخة المشغّل تضمن اختبار قراءة dump وحده. لا تنقل قاعدة قديمة بترميز آخر في موضعها. أنشئ قاعدة UTF8 فارغة واستعد إليها بعد التحقق من التحويل.
2. احتفظ بنسخة مفتاح تشفير الاعتمادات ومفاتيح البنية اللازمة في خزنة منفصلة مقيدة الوصول. سجّل معرّف الإصدار وإذن الاستعادة دون القيمة. لا تخلط مفتاح Development مع Preview. لا تضع نسخة المفتاح في حزمة البيانات أو سجل الفحص.
3. استعد إلى وجهة معزولة بلا إرسال خارجي. افحص عدد السجلات والمراجع وبصمات الملفات وسجل الترحيلات، وصحة فتح عينة اعتماد لكل نوع باستخدام الخدمة ومفتاح اللقطة. ارفض البدء عند خطأ التحقق. سجّل مدة الاستعادة وآخر حدث مستعاد وأي فجوة. انقل الخدمة بعد مطابقة النتائج وإجازتها، واحتفظ بالأصل للرجوع وفق سياسة الحفظ.
4. لا يدعم العقد الحالي تبديل مفتاح التشغيل مباشرة فوق بيانات مشفرة سابقة. قبل تدوير فعلي احصر جميع الحقول المشفرة والمراجع والتواقيع المشتقة والمفاتيح المرتبطة بالسجلات غير القابلة للتعديل. يلزم إجراء ترحيل معتمد لكل نوع أو إعادة ربط مصرّح بها مع إبقاء إمكانية قراءة التاريخ. اختبر نسخة كاملة واسترجاعها قبل اعتماد تغيير المفتاح. وثّق المراجع وإصدارات المفاتيح والعدادات ومن وافق ونفذ وتحقق، دون أسرار. عند الإخفاق ارجع إلى اللقطة المتسقة ومفتاحها مع إبقاء الكتابات متوقفة حتى المطابقة. لا تتجاوز قيود ثبات السجلات.
5. بعد البناء، يجري `node dist/scripts/rehearse-recovery.js` تمرينًا اصطناعيًا على Docker Desktop المحلي وصورة postgres:18 المثبتة. يستخدم حاوية مؤقتة دون شبكة ومخزنًا مؤقتًا ونسختي مفتاح في الذاكرة. يختبر استعادة dump وملف مرتبط ورفض مفتاح خاطئ وإعادة تشفير عينة وفتح الأصل. لا يقرأ قاعدة المالك ولا يثبت نجاح تدوير كامل.
