# Scratch and Win

تطبيق مستقل لحملات اكشط واربح لمتجر واحد في كل نسخة. يشمل مخطط Supabase ودخول الموظفين ومحرك الحملات والجوائز.

## التشغيل المحلي

يتطلب Node.js 22.18 أو أحدث وnpm وDocker. شغّل الأوامر من جذر هذا المستودع.

```bash
npm ci
npm run db:local -- start
npm run auth:bootstrap
```

يستخدم أمر التهيئة Supabase المحلي وينشئ المدير الأول مرة واحدة. أدخل اسم المستخدم وكلمة المرور في الطرفية. تُخفى كلمة المرور عند الإدخال وتبقى في Supabase Auth.

انسخ `.env.example` إلى `.env.local` واضبط `SCRATCH_APP_ORIGIN=http://localhost:3000`. اقرأ عنوان API ومفتاح النشر والمفتاح السري للمكدس المحلي بالأمر التالي وضعها في متغيرات `SCRATCH_SUPABASE_*` المقابلة داخل `.env.local`.

```bash
npm run db:local -- status
npm run dev
```

إعدادات SCR-02 محلية ومخصصة لـ`scratch-and-win`. يحتاج تطبيقها على مشروع Supabase السحابي إلى موافقة منفصلة.

## واجهات الدخول وإدارة الحسابات

ترسل الطلبات المعدّلة ترويسة `Origin` المطابقة لـ`SCRATCH_APP_ORIGIN`. تُرسل الأجسام بصيغة JSON.

| الطريقة والمسار | الاستخدام |
| --- | --- |
| `POST /api/auth/login` | دخول المدير أو الموظف عبر `username` و`password`. |
| `GET /api/auth/session` | حالة الحساب الحالي وقدرتاه المستقلتان `canIssue` و`canRedeem`. |
| `POST /api/auth/password` | تغيير الكلمة المؤقتة عبر `currentPassword` و`newPassword`، ثم إعادة الدخول. |
| `POST /api/auth/logout` | إنهاء الجلسة الحالية. |
| `GET /api/staff` | عرض حسابات الموظفين للمدير، بما فيها `username` و`display_name`. |
| `POST /api/staff` | إنشاء موظف عبر `username` و`displayName`، وإرجاع الاسم وكلمة المرور المؤقتة للمدير. |
| `PATCH /api/staff/:id` | المدير يحدّث أيًا من `displayName` و`active` و`canIssue` و`canRedeem` بصورة مستقلة. |
| `POST /api/staff/:id/reset-password` | المدير يولّد كلمة مؤقتة جديدة ويستلمها في الاستجابة. |

يسلّم المدير الكلمة المؤقتة إلى الموظف. تبدأ صلاحيتا الموظف مغلقتين، وتُحجبان أثناء انتظار تغيير الكلمة أو توقف الحساب. المدير المفعّل يملك الصلاحيتين. يسحب الإيقاف وإعادة التفعيل وإعادة تعيين كلمة المرور وصول الجلسات السابقة.

يقبل `displayName` من حرف واحد إلى 100 حرف بعد إزالة الفراغات من الطرفين، ويرفض محارف التحكم. يمكن أن يُرجع العرض `display_name: null` للحسابات الموجودة قبل إضافة الحقل حتى يحدّثها المدير. يستمر تسجيل الدخول عبر `username`.

يدعم `prize_definitions.cost_fils` تكلفة اختيارية للصنف المجاني (`free_item`) بعدد صحيح من الفلوس. القيمة `null` تعني أن التكلفة غير مسجلة، والصفر تكلفة صالحة. تبقى التكلفة فارغة لأنواع الجوائز الأخرى.

### الاستعادة محليًا

إذا عاد `credential_recovery_required` وتعذر إكمال العملية، يظل الحساب محجوبًا. في التطوير المحلي، أوقف خادم Next.js وانتظر انتهاء طلب Auth. افتح PostgreSQL من الحاوية المحلية عبر `docker exec -it supabase_db_scratch-and-win psql -U postgres`، واستبدل المثال باسم المستخدم المطلوب، ثم نفّذ:

```sql
\set staff_username 'synthetic-employee'
with recovered as (
  update public.profiles
  set credential_operation = null, credentials_ready = false,
      must_change_password = true, session_valid_after = clock_timestamp()
  where username = :'staff_username' and role = 'employee' and credential_operation is not null
  returning id
)
insert into public.audit_events (subject_id, action)
select id, 'staff.credential_recovery' from recovered;
```

بعد تشغيل خادم Next.js مجددًا، يعيد المدير تعيين كلمة المرور من مسار الإدارة.

### استعادة حساب موظف في Supabase السحابي

يستخدم مشغّل قاعدة البيانات المخوّل هذا الإجراء بعد موافقة مالك المشروع عند بقاء `credential_operation` معلّقة. قد تعني استجابة `credential_recovery_required` أن Supabase Auth غيّر كلمة المرور قبل انقطاع الاستجابة.

1. سجّل معرّف الحادث وهوية المشغّل ومعرّف الموظف في سجل الحوادث المقيّد. تحقّق من مرجع مشروع `scratch-and-win` المقصود، ثم ضع نسخ التطبيق التي تتصل به في وضع الصيانة. أوقف استقبال طلبات تغيير كلمة المرور وإعادة تعيينها وانتظر اكتمال الطلبات القائمة في التطبيق وSupabase Auth. راجع السجلات للتحقق من ذلك. إذا تعذّر التأكد من انتهاء الطلبات، أبقِ حجب الحساب قائمًا وصعّد الحادث.
2. اتصل بقاعدة المشروع عبر `psql` باستخدام اتصال إداري معتمد يتحقق من شهادة TLS واسم المضيف. تحقّق من تطابق معرّف الموظف واسم المستخدم في الاستعلام التالي، وسجّل معرّف العملية المعلّقة في الحادث. إذا كانت العملية فارغة أو لم يظهر الموظف المقصود، توقّف وراجع الحادث قبل إجراء أي تعديل.

   ```sql
   \set staff_id 'REPLACE_WITH_EMPLOYEE_UUID'
   select id, username, credential_operation
   from public.profiles
   where id = :'staff_id'::uuid and role = 'employee';
   ```

3. بعد التحقق، استخدم معرّف العملية نفسه في المعاملة التالية. يبقى الوصول إلى الحساب محجوبًا بعد إزالة العملية المعلّقة بفضل ضبط `credentials_ready` على `false`. يقطع تحديث `session_valid_after` وصول الجلسات السابقة. نفّذ `COMMIT;` عند إرجاع صف واحد يطابق معرّف الموظف. عند غياب الصف أو وقوع خطأ، نفّذ `ROLLBACK;` وراجع الحادث.

   ```sql
   \set ON_ERROR_STOP on
   \set operation_id 'REPLACE_WITH_OBSERVED_OPERATION_UUID'
   \set incident_ref 'REPLACE_WITH_INCIDENT_REFERENCE'
   \set operator_id 'REPLACE_WITH_AUTHORIZED_OPERATOR_ID'

   begin;
   with recovered as (
     update public.profiles
     set credential_operation = null,
         credentials_ready = false,
         must_change_password = true,
         session_valid_after = clock_timestamp()
     where id = :'staff_id'::uuid and role = 'employee'
       and credential_operation = :'operation_id'::uuid
     returning id
   )
   insert into public.audit_events (subject_id, action, details)
   select id, 'staff.credential_recovery', jsonb_build_object(
     'incident_ref', :'incident_ref'::text,
     'operator_id', :'operator_id'::text,
     'operation_id', :'operation_id'::uuid
   )
   from recovered
   returning subject_id;
   ```

4. أتح لمدير مفعّل استخدام `POST /api/staff/:id/reset-password` عبر التطبيق المعتاد. يسلّم المدير كلمة المرور المؤقتة الجديدة للموظف عبر قناة خاصة، ويحفظ سجل الحادث المعرّفات والنتيجة فقط. إذا تعطل الطلب مجددًا، راجع حالة العملية وأبقِ الحساب محجوبًا حتى تكتمل إعادة التعيين.
5. تحقّق من تسجيل `staff.credential_recovery` و`staff.password_reset`، ورفض الجلسات السابقة، وطلب تغيير كلمة المرور المؤقتة قبل إتاحة الصلاحيات. أعد فتح حركة التطبيق بعد التحقق. يبقى الموظف الموقوف خاضعًا لإجراء التفعيل المعتاد.

## محرك الحملات والجوائز

اضبط `SCRATCH_BROWSER_SIGNING_KEY` في `.env.local` بمفتاح عشوائي ثابت خاص بهذه النسخة. يولّد `openssl rand -hex 32` قيمة مناسبة. يحتفظ ملف الارتباط الموقّع بمعرّف المتصفح بعد الخروج من حساب الموظف، ويمنع هذا المتصفح من كشف البطاقات التي أصدرها. يستخدم سجل الكشف معرّفًا مستعارًا لرصد تكرار الكشف من المتصفح نفسه.

يُصدر المتجر بطاقات فضية عند 5000 فلس وبطاقات ذهبية عند 10000 فلس وفق القيم الافتراضية. تستمر نافذة الخدش 24 ساعة افتراضيًا، ويبدأ أجل الاستبدال البالغ سبعة أيام عند أول كشف ناجح من 60%. يوزّع المحرك الخانات المتاحة عشوائيًا من الفئة المستحقة ويحفظ الجائزة وإصدار القواعد عند الحجز. النسخة الحالية تستخدم مفتاح إيصال واحدًا للمتجر، بعد إزالة الفراغات الطرفية وتوحيد حالة الأحرف اللاتينية، إلى حين اعتماد نطاق POS عند الربط.

| المسار | عقد API |
| --- | --- |
| `POST /api/scratch/issue` | يستقبل `campaignId` و`receiptNumber` و`netAmountFils` من حساب يملك صلاحية الإصدار. الاستجابة الأولى `428 browser_required` تهيّئ المتصفح، ثم يعاد الطلب نفسه. ترجع البطاقة غير المكشوفة `open_url` و`qr_data_url` وتتكرر الاستجابة في المتصفح المصدر للحساب نفسه عند إعادة الطلب المطابق. |
| `POST /api/scratch` | يستقبل `token` و`progressBasisPoints` اختياريًا. يعرض حالة البطاقة والعتبة قبل الكشف. بعد الكشف يرجع الجائزة ورمز استبدال مستقلًا وصورة QR له. |
| `POST /api/scratch/redeem` | يستقبل `token` و`action` بقيمة `quote` أو `confirm` من حساب يملك صلاحية الاستبدال. يمسح `quote` رمز QR ويعرض صلاحيته دون تغيير حالة الكوبون. يتطلب `confirm` رقم فاتورة استبدال `receiptNumber` لكل جائزة. تتيح فاتورة التسليم تأكيد الصنف المجاني دون شراء. في الجوائز المالية، يُدخل الموظف `eligibleAmountFils` و`purchaseNetFils` إذا اختلف صافي السلة قبل خصم الجائزة عن الجزء المؤهل. تحسب القاعدة قيمة الخصم. |

تستخدم المسارات `Origin` المطابق وترويسة `Cache-Control: no-store`. يحمل QR الإصدار الرمز في الجزء `#open=…` من رابط `/scratch` الذي ستستخدمه شاشة العميل في مرحلة الواجهات. يحمل QR الاستبدال نص رمز الاستبدال. يطبق الاستبدال المالي قبل طلب استحقاق جديد على الفاتورة نفسها. يسجل التأكيد رقم فاتورة الاستبدال وهوية الموظف ووقت العملية من القاعدة مع حالة الكوبون في معاملة واحدة. يسجل الاستبدال صافي المدفوع، ويطابقه المحرك عند إصدار البطاقة التالية. يقرّب الخصم النسبي إلى أقرب فلس ويستخدم من القسيمة ما يغطي مبلغ الشراء المؤهل مرة واحدة.

يستدعي خادم موثوق دوال الإدارة ببيانات جلسة مدير مفعّل. تنشر `scr03_publish_version` القواعد وكميات الجوائز الأساسية والاحتياطية في معاملة واحدة. تعرض `scr03_inventory` المخزون لكل فئة. يمكن للمدير إيقاف الإصدار عبر `scr03_pause_campaign`، وتحرير الاحتياطي المموّل عبر `scr03_release_reserve`، وتسوية حادثة نفاد أو تعطل خدمة عبر `scr03_settle_incident` ضمن فئتها وإصدارها الأصليين. عند تعطل الخدمة يمكن للمدير توثيق فاتورة متحقَّق منها بعد استعادتها باستدعاء `scr03_issue` مع وقت العطل في `p_disruption_at`. تعيد تسوية الحادثة إتاحة إصدار QR في متصفح المصدر. يتطلب إلغاء بطاقة غير مكشوفة سببًا عبر `scr03_cancel`.

يعالج Cron المواعيد كل دقيقة وتفحص المعاملات وقت الانتهاء مباشرة. تعود الخانة غير المكشوفة إلى المخزون إذا سمح إصدار الحملة الحالي بذلك وكان ضمن جدول الحملة. تبقى خانات الجوائز المكشوفة مستهلكة عند انتهاء أجل الاستبدال. تسجّل القاعدة التنبيهات لكل فئة وأحداث الإصدار والكشف والاستبدال والانتهاء والإلغاء وتسوية الحوادث.

## الفحوص

```bash
npm run lint
npm run typecheck
npm run test
npm run build

npm run db:local -- start
npm run db:local -- reset
npm run db:local -- lint
npm run db:local -- test
npm run test:auth:local
npm run db:local -- stop
```

أمر `reset` يمسح بيانات مكدس `scratch-and-win` المحلي. يتطلب اختبار التكامل قاعدة محلية نظيفة ويهيّئ مديرًا وموظفًا اصطناعيين. يغطي الاختبار Auth ومسارات SCR-03 وطلبات متزامنة على قاعدة فعلية. يستخدم CI المهمة نفسها للمهاجرات وpgTAP والتكامل. يصف [AGENTS.md](./AGENTS.md) حدود المشروع.
