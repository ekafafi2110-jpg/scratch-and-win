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
| `GET /api/staff` | عرض حسابات الموظفين للمدير. |
| `POST /api/staff` | إنشاء موظف عبر `username` وتسليم كلمة المرور المؤقتة للمدير في الاستجابة. |
| `PATCH /api/staff/:id` | المدير يحدّث أيًا من `active` و`canIssue` و`canRedeem` بصورة مستقلة. |
| `POST /api/staff/:id/reset-password` | المدير يولّد كلمة مؤقتة جديدة ويستلمها في الاستجابة. |

يسلّم المدير الكلمة المؤقتة إلى الموظف. تبدأ صلاحيتا الموظف مغلقتين، وتُحجبان أثناء انتظار تغيير الكلمة أو توقف الحساب. المدير المفعّل يملك الصلاحيتين. يسحب الإيقاف وإعادة التفعيل وإعادة تعيين كلمة المرور وصول الجلسات السابقة.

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
