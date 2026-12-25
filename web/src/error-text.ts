import { reasonKnown, reasonText, type ReasonLocale } from './reason-text.js';

type Text = readonly [string, string, string];

// Refused requests people meet in daily work: what happened, then what to do or who can resolve it. [ar, en, fr]
// Stored reasons live in reason-text.ts. Every other code gets the general wording of its kind below, with the code for support.
export const errors: Record<string, Text> = {
  // Sign-in and account
  INVALID_CREDENTIALS: ['البريد أو كلمة المرور غير صحيحة.', 'The email or password is not correct.', 'L’adresse e-mail ou le mot de passe est incorrect.'],
  INVALID_AUTHENTICATOR_CODE: ['رمز تطبيق المصادقة غير صحيح أو انتهى وقته. أدخل الرمز الظاهر الآن.', 'The authenticator code is wrong or has expired. Enter the code shown now.', 'Le code d’authentification est incorrect ou expiré. Saisissez le code affiché maintenant.'],
  AUTH_REQUIRED: ['انتهت جلستك، فلم يُنفَّذ آخر إجراء. سجّل الدخول ثم أعده.', 'Your session ended, so the last action did not run. Sign in, then repeat it.', 'Votre session a pris fin : la dernière action n’a pas été exécutée. Connectez-vous puis répétez-la.'],
  SIGN_IN_DELAYED: ['محاولات الدخول الخاطئة كثيرة، فأوقفنا المحاولة التالية قليلًا.', 'There were several wrong sign-in attempts, so the next one has to wait.', 'Plusieurs tentatives de connexion ont échoué : la prochaine doit attendre.'],
  TIME_LIMIT_REACHED: ['هذا الطلب يشمل بيانات كثيرة، فأوقفه النظام قبل أن يكتمل. اختر فترة أقصر أو فرعًا واحدًا، أو اكتب جزءًا أطول من الاسم أو الرقم.', 'This covers too much data, so it was stopped before it finished. Choose a shorter period or one branch, or type more of the name or number.', 'Cette demande couvre trop de données et a été arrêtée avant la fin. Choisissez une période plus courte ou une seule agence, ou saisissez davantage du nom ou du numéro.'],
  TEMPORARILY_BUSY: ['يعدّل شخص آخر هذا السجل الآن، فلم يُحفظ شيء. أعد المحاولة بعد لحظات.', 'Someone else is changing this record right now, so nothing was saved. Try again in a moment.', 'Quelqu’un modifie cet élément en ce moment : rien n’a été enregistré. Réessayez dans un instant.'],
  NETWORK_UNREACHABLE: ['تعذر الوصول إلى الخادم. تحقق من الاتصال، وحدّث الصفحة قبل تكرار آخر إجراء.', 'The server cannot be reached. Check your connection, and refresh before repeating your last action.', 'Le serveur est injoignable. Vérifiez votre connexion et actualisez avant de répéter votre dernière action.'],
  INVALID_RESET_TOKEN: ['رابط الاستعادة غير صالح أو انتهت مدته. اطلب رابطًا جديدًا.', 'This reset link is not valid or has expired. Request a new one.', 'Ce lien de réinitialisation n’est pas valide ou a expiré. Demandez-en un nouveau.'],
  INVALID_INVITATION_TOKEN: ['رابط الدعوة غير صالح أو انتهت مدته. اطلب دعوة جديدة من مديرك.', 'This invitation link is not valid or has expired. Ask your manager for a new one.', 'Ce lien d’invitation n’est pas valide ou a expiré. Demandez-en un nouveau à votre responsable.'],
  PASSWORD_LENGTH: ['اختر كلمة مرور من 12 حرفًا على الأقل.', 'Choose a password of at least 12 characters.', 'Choisissez un mot de passe d’au moins 12 caractères.'],
  AUTHENTICATOR_SETUP_EXPIRED: ['انتهت مهلة إعداد تطبيق المصادقة. ابدأ الإعداد من جديد.', 'The authenticator setup expired. Start it again.', 'La configuration de l’authentification a expiré. Recommencez-la.'],
  AUTHENTICATOR_REQUIRED: ['أدخل رمز تطبيق المصادقة.', 'Enter the code from your authenticator app.', 'Saisissez le code de votre application d’authentification.'],
  ALREADY_INITIALIZED: ['أُنشئ المسؤول الأول من قبل. سجّل الدخول.', 'The first administrator already exists. Sign in.', 'Le premier administrateur existe déjà. Connectez-vous.'],
  BOOTSTRAP_DENIED: ['رمز الإعداد الأول غير صحيح.', 'The first setup token is not correct.', 'Le jeton de première configuration est incorrect.'],
  ORIGIN_DENIED: ['فُتحت المنصة من عنوان غير معتمد. افتحها من عنوانها المعتاد.', 'The platform was opened from an address that is not approved. Open it from its usual address.', 'La plateforme a été ouverte depuis une adresse non approuvée. Ouvrez-la à son adresse habituelle.'],
  // Staff
  CANNOT_DISABLE_SELF: ['لا يمكنك تعطيل حسابك بنفسك. يعطّله مسؤول عام آخر.', 'You cannot disable your own account. Another Super Admin can.', 'Vous ne pouvez pas désactiver votre propre compte. Un autre super administrateur peut le faire.'],
  AGENT_NOT_ELIGIBLE: ['لا يمكن إسناد العمل إلى هذا الوكيل. اختر وكيلًا فعالًا من الفرع والحملة نفسيهما.', 'Work cannot be assigned to this agent. Choose an active agent of the same branch and campaign.', 'Impossible d’affecter ce travail à cet agent. Choisissez un agent actif de la même agence et de la même campagne.'],
  FOLLOW_UP_OWNER_NOT_ELIGIBLE: ['لا يمكن إسناد المتابعة إلى هذا الموظف. اختر موظفًا فعالًا من الفرع نفسه.', 'This person cannot own the follow-up. Choose an active member of the same branch.', 'Cette personne ne peut pas être chargée du suivi. Choisissez un membre actif de la même agence.'],
  STAFF_WORKLOAD_CHANGED: ['تغيّر عمل الموظف منذ فتح الشاشة. حدّثها ثم راجع خطة التوزيع.', 'This person’s work changed since you opened the screen. Refresh, then review the plan.', 'Le travail de cette personne a changé depuis l’ouverture de l’écran. Actualisez puis vérifiez le plan.'],
  // Leads and contacts
  LEAD_ARCHIVED: ['العميل المحتمل مؤرشف للقراءة فقط.', 'This lead is archived and read-only.', 'Ce prospect est archivé en lecture seule.'],
  CONTACT_DATA_REQUIRED: ['أدخل رقم الهاتف أو البريد على الأقل.', 'Enter at least a phone number or an email.', 'Saisissez au moins un téléphone ou une adresse e-mail.'],
  CONTACT_PHONE_REQUIRED: ['لا يوجد رقم هاتف لهذا العميل. أضف الرقم أولًا.', 'This customer has no phone number. Add one first.', 'Ce client n’a pas de numéro de téléphone. Ajoutez-en un d’abord.'],
  PHONE_E164_REQUIRED: ['اكتب الرقم بصيغته الدولية، مثل ‎+33612345678.', 'Write the number in international form, such as +33612345678.', 'Écrivez le numéro au format international, par exemple +33612345678.'],
  EMAIL_INVALID: ['البريد الإلكتروني غير صالح.', 'The email address is not valid.', 'L’adresse e-mail n’est pas valide.'],
  CONTACT_IDENTITY_CONFLICT: ['الهاتف أو البريد مسجل لعميل آخر. تحقق من البيانات قبل الحفظ.', 'Another customer already has this phone or email. Check the details before saving.', 'Un autre client possède déjà ce téléphone ou cet e-mail. Vérifiez les informations avant d’enregistrer.'],
  CONTACT_REVIEW_REQUIRES_ADMIN: ['قد يكون العميل مسجلًا في فرع آخر. يحسم المسؤول العام هذه المطابقة.', 'This customer may exist in another branch. A Super Admin decides this match.', 'Ce client existe peut-être dans une autre agence. Un super administrateur tranche cette correspondance.'],
  LEAD_INTAKE_ROUTING_REQUIRED: ['لم تُحفظ طريقة توزيع هذا العميل. يراجع المدير إعداد الحملة.', 'The distribution of this lead is not set. A manager reviews the campaign setup.', 'La répartition de ce prospect n’est pas définie. Un responsable vérifie la campagne.'],
  LEAD_TRANSFER_REASON_INVALID: ['اكتب سبب النقل بوضوح.', 'Write a clear reason for the transfer.', 'Indiquez clairement le motif du transfert.'],
  EMPTY_NOTE: ['اكتب الملاحظة أولًا.', 'Write the note first.', 'Écrivez d’abord la note.'],
  NAME_REQUIRED: ['اكتب الاسم أولًا.', 'Write the name first.', 'Saisissez d’abord le nom.'],
  BULK_REQUEST_PAUSED: ['لم يصل الدور إلى هذا السجل. أعد التنفيذ للسجلات المتبقية.', 'This record was not reached. Run the action again for the remaining records.', 'Cet enregistrement n’a pas été atteint. Relancez l’action pour les éléments restants.'],
  BULK_ITEM_RETRYABLE: ['كان السجل مشغولًا، فلم يتغير. أعد المحاولة.', 'This record was busy, so nothing changed. Try again.', 'Cet enregistrement était occupé ; rien n’a changé. Réessayez.'],
  BULK_ITEM_UNCONFIRMED: ['لم تتأكد نتيجة هذا السجل. حدّث القائمة وتحقق منه قبل إعادة المحاولة.', 'The result for this record is not confirmed. Refresh the list and check it before trying again.', 'Le résultat de cet enregistrement n’est pas confirmé. Actualisez la liste et vérifiez-le avant de réessayer.'],
  AI_INITIAL_CONTEXT_CHANGED: ['تغيّرت بيانات العميل أو إعداد الحملة قبل الإرسال. لم تُرسل الرسالة.', 'The lead or the campaign setup changed before sending. The message was not sent.', 'Le prospect ou la campagne a changé avant l’envoi. Le message n’a pas été envoyé.'],
  LEAD_OR_OWNER_NOT_AVAILABLE: ['العميل أو الموظف المختار لم يعد متاحًا لك.', 'The lead or the chosen person is no longer available to you.', 'Le prospect ou la personne choisie n’est plus disponible pour vous.'],
  LEAD_OR_FIELD_NOT_AVAILABLE: ['العميل أو الحقل المختار لم يعد متاحًا لك.', 'The lead or the chosen field is no longer available to you.', 'Le prospect ou le champ choisi n’est plus disponible pour vous.'],
  LEAD_VIEW_NAME_CONFLICT: ['لديك عرض محفوظ بهذا الاسم. اختر اسمًا آخر.', 'You already have a saved view with this name. Choose another.', 'Une vue enregistrée porte déjà ce nom. Choisissez-en un autre.'],
  // Campaigns and fields
  CAMPAIGN_NOT_AVAILABLE: ['الحملة غير فعالة أو غير متاحة لك. اختر حملة أخرى أو راجع المدير.', 'The campaign is not active or not available to you. Choose another or ask a manager.', 'La campagne n’est pas active ou n’est pas accessible. Choisissez-en une autre ou voyez un responsable.'],
  CAMPAIGN_NOT_READY: ['إعداد الحملة غير مكتمل.', 'The campaign setup is not complete.', 'La configuration de la campagne est incomplète.'],
  CAMPAIGN_ACTIVE: ['الحملة مفعلة. أوقفها أولًا ثم عدّل هذا الإعداد.', 'The campaign is active. Pause it first, then change this setting.', 'La campagne est active. Suspendez-la d’abord puis modifiez ce réglage.'],
  DEACTIVATE_CAMPAIGN_BEFORE_EDIT: ['أوقف الحملة قبل تغيير هذا الإعداد.', 'Pause the campaign before changing this setting.', 'Suspendez la campagne avant de modifier ce réglage.'],
  MANUAL_INTAKE_FIELDS_NOT_READY: ['حقل مطلوب في الحملة لا يستطيع مدخل البيانات تعبئته. يراجع المدير صلاحيات الحقول.', 'A required campaign field cannot be filled by the person entering data. A manager reviews field permissions.', 'Un champ obligatoire ne peut pas être rempli par la personne qui saisit. Un responsable vérifie les droits des champs.'],
  FIELD_READ_ONLY: ['لا تسمح صلاحيتك بتعديل هذا الحقل.', 'Your role cannot change this field.', 'Votre rôle ne permet pas de modifier ce champ.'],
  FIELD_REQUIRED_AT_LEAD_CREATION: ['أكمل الحقول المطلوبة قبل إضافة العميل.', 'Complete the required fields before adding the lead.', 'Remplissez les champs obligatoires avant d’ajouter le prospect.'],
  FIELD_KEY_EXISTS: ['يوجد حقل بهذا المفتاح. اختر مفتاحًا آخر.', 'A field with this key exists. Choose another key.', 'Un champ avec cette clé existe déjà. Choisissez une autre clé.'],
  FIELD_TYPE_IN_USE: ['للحقل قيم محفوظة، فلا يمكن تغيير نوعه. أنشئ حقلًا جديدًا.', 'This field has saved values, so its type cannot change. Create a new field.', 'Ce champ contient des valeurs ; son type ne peut plus changer. Créez un nouveau champ.'],
  FIELD_OPTION_IN_HISTORY: ['الخيار مستخدم في سجلات سابقة. أوقفه بدل حذفه.', 'Earlier records use this option. Turn it off instead of deleting it.', 'Des enregistrements utilisent cette option. Désactivez-la au lieu de la supprimer.'],
  INVALID_DATE_RANGE: ['تاريخ البداية يجب أن يسبق تاريخ النهاية.', 'The start date must be before the end date.', 'La date de début doit précéder la date de fin.'],
  INVALID_TIMEZONE: ['المنطقة الزمنية غير معروفة.', 'The time zone is not known.', 'Le fuseau horaire est inconnu.'],
  INVALID_WORKING_HOURS: ['ساعات العمل غير صالحة. تأكد أن كل فترة تبدأ قبل نهايتها دون تداخل.', 'The working hours are not valid. Each period must start before it ends, without overlap.', 'Les horaires ne sont pas valides. Chaque période doit commencer avant sa fin, sans chevauchement.'],
  // Follow-ups
  FOLLOW_UP_TIME_NONEXISTENT: ['هذا الوقت غير موجود بسبب تغيير الساعة. اختر وقتًا آخر.', 'This time is skipped by the clock change. Choose another time.', 'Cette heure est sautée au changement d’heure. Choisissez-en une autre.'],
  FOLLOW_UP_TIME_AMBIGUOUS: ['هذا الوقت يتكرر مرتين بسبب تغيير الساعة. اختر وقتًا آخر.', 'This time happens twice because of the clock change. Choose another time.', 'Cette heure se produit deux fois au changement d’heure. Choisissez-en une autre.'],
  FOLLOW_UP_NOT_OWNED: ['هذه المتابعة مسندة إلى موظف آخر.', 'This follow-up belongs to another person.', 'Ce suivi est confié à une autre personne.'],
  // Conversations
  CONVERSATION_CLOSE_CONTROLLER_REQUIRED: ['يغلق المحادثة من يتولاها أو المدير.', 'Only the person handling the conversation or a manager can close it.', 'Seule la personne chargée de la conversation ou un responsable peut la fermer.'],
  MESSAGE_BODY_REQUIRED: ['اكتب الرسالة أولًا.', 'Write the message first.', 'Écrivez d’abord le message.'],
  EXTERNAL_CONTACT_REVIEW_REQUIRED: ['المحادثة تنتظر مراجعة المدير قبل أي تواصل.', 'The conversation waits for a manager’s review before any contact.', 'La conversation attend la vérification d’un responsable avant tout contact.'],
  MEDIA_TYPE_UNSUPPORTED: ['نوع الملف غير مقبول في هذه القناة.', 'This channel does not accept this file type.', 'Ce canal n’accepte pas ce type de fichier.'],
  MEDIA_PROVIDER_SIZE_INVALID: ['حجم الملف أكبر من المسموح في هذه القناة.', 'The file is larger than this channel allows.', 'Le fichier dépasse la taille autorisée par ce canal.'],
  MEDIA_TYPE_OR_SIZE_INVALID: ['نوع الملف أو حجمه غير مقبول هنا.', 'The type or size of this file is not accepted here.', 'Le type ou la taille de ce fichier n’est pas accepté ici.'],
  MEDIA_CONTENT_REJECTED: ['لم يجتز الملف فحص السلامة، فلم يُحفظ.', 'The file did not pass the safety check, so it was not saved.', 'Le fichier n’a pas passé le contrôle de sécurité ; il n’a pas été enregistré.'],
  MEDIA_SCANNER_UNAVAILABLE: ['خدمة فحص الملفات متوقفة الآن. لم يُحفظ الملف. حاول بعد قليل.', 'The file safety service is not running. The file was not saved. Try again shortly.', 'Le service de contrôle des fichiers est arrêté. Le fichier n’a pas été enregistré. Réessayez bientôt.'],
  MESSAGE_BODY_TOO_LONG: ['الرسالة أطول من المسموح. اختصرها أو قسّمها.', 'The message is longer than allowed. Shorten or split it.', 'Le message dépasse la longueur autorisée. Raccourcissez-le ou divisez-le.'],
  PAYMENT_TEMPLATE_URL_INCOMPATIBLE: ['رابط الدفع لا يناسب زر هذا القالب. اختر قالبًا آخر أو أرسله نصًا.', 'The payment link does not fit this template’s button. Choose another template or send it as text.', 'Le lien de paiement ne convient pas au bouton de ce modèle. Choisissez-en un autre ou envoyez-le en texte.'],
  LEAD_VERSION_CONFLICT: ['عدّل شخص آخر هذا العميل المحتمل منذ فتحته. حدّث الصفحة وراجعه ثم أعد المحاولة.', 'Someone changed this lead since you opened it. Refresh, check it, then try again.', 'Ce prospect a été modifié depuis son ouverture. Actualisez, vérifiez puis réessayez.'],
  CONNECTION_NOT_LOADED: ['حمّل صفحة الاتصال أولًا، أو حدّث القائمة.', 'Load the page that holds this connection first, or refresh the list.', 'Chargez d’abord la page de cette connexion ou actualisez la liste.'],
  CREDENTIALS_INCOMPLETE: ['لاستبدال بيانات الدخول أدخل كل حقولها معًا.', 'To replace the access details, fill in all of them together.', 'Pour remplacer les identifiants, remplissez-les tous ensemble.'],
  CREDENTIALS_REQUIRED: ['أدخل بيانات الدخول إلى الخدمة.', 'Enter the access details of the service.', 'Saisissez les identifiants du service.'],
  PERSONAL_PHOTO_INVALID: ['اختر صورة JPEG أو PNG لا تتجاوز 5 ميغابايت.', 'Choose a JPEG or PNG picture up to 5 MB.', 'Choisissez une image JPEG ou PNG de 5 Mo au plus.'],
  MEDIA_CAPTION_TOO_LONG: ['النص المرافق للملف طويل. اختصره.', 'The text with the file is too long. Shorten it.', 'Le texte joint au fichier est trop long. Raccourcissez-le.'],
  UPLOAD_FAILED: ['لم يكتمل رفع الملف. أعد المحاولة.', 'The upload did not finish. Try again.', 'L’envoi du fichier n’a pas abouti. Réessayez.'],
  DOWNLOAD_FAILED: ['لم يكتمل تنزيل الملف. أعد المحاولة.', 'The download did not finish. Try again.', 'Le téléchargement n’a pas abouti. Réessayez.'],
  AI_COPILOT_REWRITE_SENSITIVE_DRAFT: ['تحتوي المسودة على بيانات حساسة، فلا تُرسل إلى المساعد. احذفها أو اكتب الصياغة بنفسك.', 'The draft contains sensitive data, so it is not sent to the assistant. Remove it or write the text yourself.', 'Le brouillon contient des données sensibles ; il n’est pas transmis à l’assistant. Retirez-les ou rédigez vous-même.'],
  AI_COPILOT_HUMAN_CONTROL_REQUIRED: ['تولَّ المحادثة أولًا لاستخدام المساعد.', 'Take over the conversation first to use the assistant.', 'Prenez d’abord la conversation en charge pour utiliser l’assistant.'],
  AI_RETURN_CONSENT_REQUIRED: ['لا يوجد إذن مسجل للتواصل، فلا تعود المحادثة إلى المساعد. يسجل المدير الإذن.', 'No permission is recorded, so the assistant cannot take the conversation back. A manager records it.', 'Aucun consentement n’est enregistré ; l’assistant ne peut pas reprendre la conversation. Un responsable l’enregistre.'],
  AI_RETURN_ATTENTION_REQUIRED: ['المحادثة تنتظر مراجعة. احسمها قبل إعادتها إلى المساعد.', 'The conversation waits for a review. Resolve it before returning it to the assistant.', 'La conversation attend une vérification. Réglez-la avant de la rendre à l’assistant.'],
  AI_RETURN_CONFIGURATION_NOT_READY: ['إعداد المساعد في الحملة غير مكتمل. يراجعه المدير.', 'The assistant setup of this campaign is not complete. A manager reviews it.', 'La configuration de l’assistant pour cette campagne est incomplète. Un responsable la vérifie.'],
  // Payments
  PAYMENT_AMOUNT_INVALID: ['المبلغ غير صالح.', 'The amount is not valid.', 'Le montant n’est pas valide.'],
  PAYMENT_AMOUNT_PRECISION_INVALID: ['عدد الخانات العشرية لا يناسب هذه العملة.', 'The number of decimals does not fit this currency.', 'Le nombre de décimales ne convient pas à cette devise.'],
  PAYMENT_AMOUNT_NOT_OFFERED: ['المبلغ خارج الحدود التي تقبلها طريقة الدفع.', 'The amount is outside the limits of this payment method.', 'Le montant est hors des limites de ce moyen de paiement.'],
  PAYMENT_CURRENCY_NOT_OFFERED: ['طريقة الدفع لا تقبل هذه العملة.', 'This payment method does not accept this currency.', 'Ce moyen de paiement n’accepte pas cette devise.'],
  PAYMENT_METHOD_NOT_AVAILABLE: ['طريقة الدفع غير متاحة لهذا العميل. اختر غيرها أو راجع المدير.', 'This payment method is not available for this lead. Choose another or ask a manager.', 'Ce moyen de paiement n’est pas disponible pour ce prospect. Choisissez-en un autre ou voyez un responsable.'],
  PAYMENT_PROTECTED_HISTORY: ['يوجد سجل مالي سابق لهذا العميل المحتمل. تفاصيله لا تظهر إلا للمسؤول العام في الملخص المالي للعميل. راجعه معه قبل طلب الدفع.', 'An earlier financial record exists for this lead. Only a Super Admin sees its details, in the lead’s financial summary. Check with them before asking for payment.', 'Un dossier financier antérieur existe pour ce prospect. Seul un super administrateur en voit les détails, dans le résumé financier du prospect. Vérifiez avec lui avant de demander un paiement.'],
  PAYMENT_SAME_AMOUNT_PAID: ['دفع هذا العميل المحتمل المبلغ نفسه من قبل. تأكد أن المطلوب دفعة أخرى.', 'This lead has already paid the same amount. Make sure you are asking for another payment.', 'Ce prospect a déjà payé le même montant. Assurez-vous de demander un autre paiement.'],
  PAYMENT_SAME_AMOUNT_OPEN: ['يوجد طلب مفتوح بالمبلغ نفسه. أرسل الطلب الموجود إلى العميل، أو أنشئ آخر إن كانت الدفعة مستقلة.', 'A request for the same amount is still open. Send that one to the customer, or create another if this is a separate payment.', 'Une demande du même montant est encore ouverte. Envoyez-la au client, ou créez-en une autre s’il s’agit d’un paiement distinct.'],
  BANK_REQUEST_NOT_FOUND: ['لا يوجد طلب تحويل بهذا المرجع.', 'No transfer request carries this reference.', 'Aucune demande de virement ne porte cette référence.'],
  BANK_TRANSACTION_ALREADY_USED: ['أكدت هذه الحركة البنكية طلبًا آخر من قبل. راجع رقم الحركة.', 'This bank transaction already confirmed another request. Check the transaction number.', 'Cette opération bancaire a déjà confirmé une autre demande. Vérifiez son numéro.'],
  BANK_REQUEST_ALREADY_CONFIRMED: ['تأكد هذا الطلب من قبل بحركة بنكية أخرى. ربما دفع العميل مرتين، فراجع كشف البنك.', 'This request was already confirmed with another transaction. The customer may have paid twice, so check the bank statement.', 'Cette demande a déjà été confirmée par une autre opération. Le client a peut-être payé deux fois ; vérifiez le relevé.'],
  BANK_SETTLEMENT_PREDATES_REQUEST: ['وصل التحويل إلى البنك قبل إنشاء الطلب، فلا يؤكده. راجعه مع المسؤول المالي.', 'The bank settled this transfer before the request existed, so it does not confirm it. Review it with finance.', 'La banque a réglé ce virement avant la création de la demande ; il ne la confirme donc pas. Examinez-le avec la finance.'],
  BANK_NON_SETTLEMENT_CONFLICT: ['أُغلق الطلب على أنه غير مدفوع، ثم ظهر له تحويل في البنك. راجعه مع المسؤول المالي.', 'The request was closed as unpaid, and a transfer then appeared at the bank. Review it with finance.', 'La demande a été clôturée comme impayée, puis un virement est apparu à la banque. Examinez-la avec la finance.'],
  BANK_CONFLICT_EVIDENCE_MISMATCH: ['سُجّلت هذه الحركة على الطلب من قبل ببيانات مختلفة. راجع التسجيل السابق.', 'This transaction is already recorded on the request with other details. Review the earlier record.', 'Cette opération est déjà enregistrée sur la demande avec d’autres données. Vérifiez cet enregistrement.'],
  BANK_LEASE_EXPIRED: ['توقفت المطابقة قبل أن تكتمل. أعد المحاولة.', 'Matching stopped before it finished. Try again.', 'Le rapprochement s’est arrêté avant la fin. Réessayez.'],
  BANK_RECONCILIATION_FAILED: ['لم تكتمل المطابقة لسبب تقني. أعد المحاولة، وأبلغ المسؤول العام إن تكرر ذلك.', 'Matching failed for a technical reason. Try again, and tell a Super Admin if it repeats.', 'Le rapprochement a échoué pour une raison technique. Réessayez, et prévenez un super administrateur si cela se répète.'],
  BANK_EVIDENCE_ALREADY_REVIEWED: ['راجع شخص آخر هذا التحويل وكتب ما وجده. حدّث القائمة.', 'Someone else reviewed this transfer and wrote down what they found. Refresh the list.', 'Une autre personne a examiné ce virement et noté ses constats. Actualisez la liste.'],
  BANK_REPORT_TOO_LARGE: ['التقرير أكبر من أن يُنزَّل مرة واحدة. اختر فترة أقصر أو فرعًا واحدًا.', 'The report is too large for one download. Choose a shorter period or one branch.', 'Le rapport est trop volumineux pour un seul téléchargement. Choisissez une période plus courte ou une seule agence.'],
  BANK_METHOD_NOT_AVAILABLE: ['التحويل البنكي غير متاح لهذا العميل. اختر طريقة أخرى أو راجع المدير.', 'Bank transfer is not available for this lead. Choose another method or ask a manager.', 'Le virement n’est pas disponible pour ce prospect. Choisissez un autre moyen ou voyez un responsable.'],
  BANK_CONFIRMATION_MISMATCH: ['بيانات التحويل لا تطابق الطلب. راجع المبلغ والعملة والحساب والمرجع، ولا تعدّلها لتتطابق.', 'The transfer details do not match the request. Check amount, currency, account and reference; do not alter them to match.', 'Le virement ne correspond pas à la demande. Vérifiez montant, devise, compte et référence, sans les modifier pour les faire concorder.'],
  BANK_SETTLEMENT_TIME_INVALID: ['تاريخ التحويل غير صالح أو في المستقبل.', 'The transfer date is not valid or is in the future.', 'La date du virement n’est pas valide ou se situe dans le futur.'],
  BANK_ACCOUNT_DISABLED: ['حساب الاستقبال موقوف. يراجعه المسؤول عن إعداد الدفع.', 'The receiving account is turned off. The person managing payment setup reviews it.', 'Le compte de réception est désactivé. Le responsable de la configuration des paiements le vérifie.'],
  // Imports and exports
  IMPORT_FILE_EXTENSION: ['امتداد الملف لا يطابق نوعه. اختر ملف CSV أو Excel.', 'The file extension does not match its type. Choose a CSV or Excel file.', 'L’extension ne correspond pas au type du fichier. Choisissez un fichier CSV ou Excel.'],
  IMPORT_FILE_INVALID: ['تعذرت قراءة الملف. احفظه من جديد ثم أعد رفعه.', 'The file cannot be read. Save it again, then upload it.', 'Le fichier est illisible. Enregistrez-le de nouveau puis envoyez-le.'],
  IMPORT_PRIVATE_STORAGE_QUOTA: ['لديك ملفات استيراد كثيرة قيد العمل. أكمل بعضها أو ألغها أولًا.', 'You have too many import files open. Finish or cancel some first.', 'Vous avez trop de fichiers d’import en cours. Terminez-en ou annulez-en d’abord.'],
  GOOGLE_RESOURCE_UNAVAILABLE: ['ملف Google غير متاح لفرعك الآن. يشاركه المسؤول العام من جديد عند الحاجة.', 'This Google file is not available to your branch now. A Super Admin shares it again if needed.', 'Ce fichier Google n’est pas disponible pour votre agence. Un super administrateur le partage à nouveau si besoin.'],
  EXPORT_ROW_LIMIT: ['عدد الصفوف أكبر من المسموح. ضيّق التصفية ثم أعد التصدير.', 'There are too many rows. Narrow the filter, then export again.', 'Il y a trop de lignes. Affinez le filtre puis relancez l’export.'],
  EXPORT_UNAVAILABLE: ['انتهت مدة الملف أو حُذف. أنشئ تصديرًا جديدًا.', 'The file expired or was removed. Create a new export.', 'Le fichier a expiré ou a été supprimé. Créez un nouvel export.'],
  // Whole requests
  FORBIDDEN: ['صلاحيتك لا تسمح بهذا. اطلبه من مدير الفرع أو المسؤول العام.', 'Your role does not allow this. Ask the branch manager or a Super Admin.', 'Votre rôle ne le permet pas. Demandez au responsable d’agence ou à un super administrateur.'],
  INVALID_REQUEST: ['بعض البيانات ناقصة أو غير صالحة. راجع المدخلات ثم أعد المحاولة.', 'Some information is missing or not valid. Check the entries, then try again.', 'Certaines informations manquent ou ne sont pas valides. Vérifiez la saisie puis réessayez.'],
  REQUEST_TOO_LARGE: ['حجم البيانات أو الملف أكبر من المسموح.', 'The data or file is larger than allowed.', 'Les données ou le fichier dépassent la taille autorisée.'],
  UNSUPPORTED_MEDIA_TYPE: ['نوع الملف غير مدعوم هنا.', 'This file type is not supported here.', 'Ce type de fichier n’est pas pris en charge ici.'],
};

// Codes that name the problem in their ending. The first match wins, so the narrow endings come first.
export const groups: readonly (readonly [RegExp, Text])[] = [
  [/(?:_|^)(?:REASON|NOTE|EVIDENCE)_(?:REQUIRED|INVALID)$/, ['اكتب السبب أو الدليل المطلوب بوضوح ثم أعد المحاولة.', 'Write the requested reason or evidence clearly, then try again.', 'Indiquez clairement le motif ou la preuve demandés puis réessayez.']],
  [/_(?:ACCESS_REVOKED|AUTHORITY_REVOKED|ACCESS_CHANGED)$/, ['تغيّرت صلاحيتك على هذا السجل. حدّث الصفحة، واسأل المدير إن استمر ذلك.', 'Your access to this record changed. Refresh the page; ask a manager if this continues.', 'Votre accès à cet élément a changé. Actualisez la page ; voyez un responsable si cela persiste.']],
  [/_(?:REQUEST_CONFLICT|IDEMPOTENCY_CONFLICT|INTENT_CONFLICT|REUSED)$/, ['استُخدم هذا الطلب سابقًا ببيانات مختلفة. حدّث الصفحة قبل طلب جديد.', 'This request was already used with other details. Refresh before making a new one.', 'Cette demande a déjà servi avec d’autres informations. Actualisez avant d’en faire une nouvelle.']],
  [/_(?:VERSION_CONFLICT|IDENTITY_CONFLICT|VERSION_INVALID|CHANGED|STALE)$/, ['تغيّرت البيانات منذ فتح الشاشة. حدّثها وراجعها ثم أعد المحاولة.', 'The information changed since you opened this screen. Refresh and check it, then try again.', 'Les informations ont changé depuis l’ouverture de l’écran. Actualisez, vérifiez puis réessayez.']],
  [/_(?:PENDING|RUNNING|BUSY|IN_PROGRESS|LEASE_LOST|STILL_RUNNING)$/, ['عملية أخرى على هذا السجل لم تنتهِ. انتظر قليلًا ثم حدّث.', 'Another operation on this record is not finished. Wait a moment, then refresh.', 'Une autre opération sur cet élément n’est pas terminée. Patientez puis actualisez.']],
  [/_(?:NOT_RETRYABLE|NOT_RECOVERABLE|RETRY_NOT_ALLOWED|RETRY_NOT_AVAILABLE|RETRY_EXHAUSTED|RETRIES_EXHAUSTED|RECOVERY_NOT_ALLOWED|RECOVERY_UNAVAILABLE|RETRY_CONFLICT|RECOVERY_CONFLICT)$/, ['لا يمكن إعادة تنفيذ هذا العنصر في حالته الحالية. حدّث لرؤية آخر حالة.', 'This item cannot be run again in its current state. Refresh to see the latest state.', 'Cet élément ne peut pas être relancé dans son état actuel. Actualisez pour voir son dernier état.']],
  [/_EXPIRED$/, ['انتهت المدة المتاحة. ابدأ الخطوة من جديد.', 'The time allowed has passed. Start this step again.', 'Le délai est dépassé. Recommencez cette étape.']],
  [/_(?:TOO_LARGE|TOO_LONG|LIMIT|QUOTA|SIZE|SIZE_INVALID|LENGTH)$/, ['العدد أو الحجم أكبر من المسموح. قلّله ثم أعد المحاولة.', 'The count or size is over the limit. Reduce it, then try again.', 'Le nombre ou la taille dépasse la limite. Réduisez-le puis réessayez.']],
  [/_(?:QUEUE_FULL|BACKPRESSURE)$/, ['توجد طلبات كثيرة الآن. حاول بعد قليل.', 'There are too many requests now. Try again shortly.', 'Il y a trop de demandes en ce moment. Réessayez bientôt.']],
  [/_(?:AUTH_FAILED|TEST_FAILED|VERIFICATION_FAILED|CREDENTIAL_UNAVAILABLE|CREDENTIAL_MISSING)$/, ['تعذر الدخول إلى الخدمة الخارجية. راجع بيانات الاتصال في الإعداد ثم اختبره.', 'The external service refused access. Check the connection details in the setup, then test it.', 'Le service externe a refusé l’accès. Vérifiez les informations de connexion puis testez-la.']],
  [/_(?:UNSUPPORTED|NOT_SUPPORTED)$/, ['هذا الخيار غير مدعوم هنا.', 'This option is not supported here.', 'Cette option n’est pas prise en charge ici.']],
  [/_(?:DISABLED|INACTIVE)$/, ['هذا العنصر موقوف. يفعّله المسؤول عن إعداده.', 'This item is turned off. The person who manages its setup can turn it on.', 'Cet élément est désactivé. La personne qui gère sa configuration peut l’activer.']],
  [/_(?:NOT_READY|NOT_CONFIGURED|NOT_PUBLISHED|SETUP_REQUIRED)$/, ['الإعداد غير مكتمل بعد. يكمله المدير ثم تُعاد المحاولة.', 'The setup is not complete yet. A manager completes it, then try again.', 'La configuration n’est pas terminée. Un responsable la complète, puis réessayez.']],
  [/_REQUIRED$/, ['تنقص خطوة أو بيان مطلوب. أكمله ثم أعد المحاولة.', 'A required step or detail is missing. Complete it, then try again.', 'Une étape ou une information requise manque. Complétez-la puis réessayez.']],
  [/_(?:IMMUTABLE|TERMINAL|NOT_EDITABLE)$/, ['لا يمكن تغيير هذا بعد اعتماده. أنشئ عنصرًا جديدًا عند الحاجة.', 'This cannot change once it is set. Create a new item if you need one.', 'Ceci ne peut plus changer une fois défini. Créez un nouvel élément si besoin.']],
];
const byStatus: Record<string, Text> = {
  400: errors.INVALID_REQUEST!, 401: errors.AUTH_REQUIRED!, 403: errors.FORBIDDEN!,
  404: ['هذا السجل غير متاح لك. ربما نُقل أو أُغلق. حدّث القائمة.', 'This record is not available to you. It may have been moved or closed. Refresh the list.', 'Cet élément n’est pas accessible. Il a peut-être été déplacé ou fermé. Actualisez la liste.'],
  409: ['الحالة الحالية لا تسمح بهذه الخطوة. حدّث لرؤية آخر حالة.', 'The current state does not allow this step. Refresh to see the latest state.', 'L’état actuel ne permet pas cette étape. Actualisez pour voir le dernier état.'],
  410: ['انتهت المدة المتاحة. ابدأ الخطوة من جديد.', 'The time allowed has passed. Start this step again.', 'Le délai est dépassé. Recommencez cette étape.'],
  413: errors.REQUEST_TOO_LARGE!, 415: errors.UNSUPPORTED_MEDIA_TYPE!, 422: errors.INVALID_REQUEST!,
  500: ['حدث خلل في الخادم. أعد المحاولة، وأبلغ الدعم بالرمز إن تكرر.', 'Something went wrong on the server. Try again; if it repeats, give support the code.', 'Une erreur est survenue sur le serveur. Réessayez ; si cela persiste, donnez le code au support.'],
  503: ['الخدمة المطلوبة لا تستجيب الآن. حاول بعد قليل.', 'The service needed for this is not answering now. Try again shortly.', 'Le service nécessaire ne répond pas. Réessayez bientôt.'],
};
const at = { ar: 0, en: 1, fr: 2 } as const;
const codeLabel = { ar: 'الرمز', en: 'Code', fr: 'Code' } as const;

/** A code the platform stored on a record, such as why a job stopped. The general wording keeps the code for support. */
export function codeText(code: string | null | undefined, locale: ReasonLocale): string {
  if (!code) return '';
  if (Object.hasOwn(errors, code)) return errors[code]![at[locale]];
  const text = reasonKnown(code) ? undefined : groups.find(([pattern]) => pattern.test(code))?.[1];
  return text ? `${text[at[locale]]} (${codeLabel[locale]}: \u2068${code}\u2069)` : reasonText(code, locale);
}
export const errorKnown = (code: string): boolean => Object.hasOwn(errors, code) || reasonKnown(code);
/** The sentence a person reads for a refused request. Only a general sentence carries the code, so support can find the exact cause. */
export function errorText(status: number, code: string, locale: ReasonLocale, detail = '', requestId = ''): string {
  if (Object.hasOwn(errors, code)) {
    const extra = detail.split(',').filter((part) => part !== code && errorKnown(part)).map((part) => errorText(status, part, locale));
    return [errors[code]![at[locale]], ...new Set(extra)].join(' ');
  }
  if (reasonKnown(code)) return reasonText(code, locale);
  const text = (status < 500 && groups.find(([pattern]) => pattern.test(code))?.[1])
    || byStatus[status] || byStatus[status >= 500 ? (status === 500 ? 500 : 503) : 409]!;
  return `${text[at[locale]]} (${codeLabel[locale]}: \u2068${[code, requestId].filter(Boolean).join(' · ')}\u2069)`;
}
