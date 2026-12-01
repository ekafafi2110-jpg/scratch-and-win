# Scratch and Win

تطبيق مستقل لحملات اكشط واربح لمتجر واحد في كل نسخة. يضيف SCR-02 مخطط Supabase والدخول وإدارة صلاحيات الموظفين.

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

أمر `reset` يمسح بيانات مكدس `scratch-and-win` المحلي. يتطلب اختبار Auth قاعدة محلية نظيفة ويهيّئ مديرًا وموظفًا اصطناعيين. يستخدم CI المهمة نفسها للمهاجرات وpgTAP وAuth. يصف [AGENTS.md](./AGENTS.md) حدود المشروع.
