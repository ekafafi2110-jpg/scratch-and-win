# Scratch and Win

قاعدة مستقلة وقابلة لإعادة الاستخدام لواجهات حملات اكشط واربح لمتجر واحد في كل نسخة.

## المتطلبات

- Node.js 20.9 أو أحدث.
- npm.

## التشغيل المحلي

```bash
npm ci
Copy-Item .env.example .env.local # PowerShell
npm run dev
```

أو انسخ `.env.example` إلى `.env.local` يدويًا على الأنظمة الأخرى. المتغير الوحيد حاليًا هو `NEXT_PUBLIC_STORE_NAME` لتسمية المتجر، ولا يحتوي الملف النموذجي على أسرار.

## الفحوص

```bash
npm run lint
npm run typecheck
npm run test
npm run build
```

تصف [AGENTS.md](./AGENTS.md) البنية والحدود المتفق عليها في مرحلة SCR-01.
