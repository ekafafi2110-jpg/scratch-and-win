# Project guide

## Purpose and boundaries

- This repository is the independent `scratch-and-win` foundation. It is not part of or connected to the Karaz and Enab project.
- Each copy of this starter serves one store. Keep store-specific presentation configurable so the foundation can be copied for another store.
- SCR-02 adds the single-store Supabase schema, staff authorization, and server-side Auth routes. Campaign operations, scratch-card gameplay, final screens, and hosting require later approved scope.
- Use the local scratch-and-win Supabase stack for development and tests. Cloud changes require explicit approval.
- Prefer free development and CI tooling. Do not add paid services or require a paid plan.
- Keep secrets out of source control. Add names only to `.env.example`; never put real credentials there.

## Structure

- `src/app/`: Next.js App Router root layout, global styles, and the temporary foundation page.
- `src/components/`: shared, store-agnostic UI components when needed.
- `src/lib/`: small shared configuration and domain utilities.
- `src/lib/*.test.ts`: unit tests colocated with the utility they cover.
- `public/`: static assets only.
- `.github/workflows/ci.yml`: pull request and branch checks.

Keep the app server-rendered by default. Add client components only when browser interaction requires them. Keep modules small and avoid introducing abstractions before a second real use case exists.

## Product and interface rules

- The document language is Arabic and the page direction is RTL.
- Build mobile first, then add wider-screen refinements with Tailwind breakpoints.
- Use semantic HTML, keyboard-accessible controls, and responsive layouts.
- Do not couple the generic foundation to one store's brand, catalog, or business rules. Read the display name from `NEXT_PUBLIC_STORE_NAME` with a safe local default.

## Engineering checks

- TypeScript strict mode is required. Avoid `any`; validate external data at its boundary.
- Use the scripts in `package.json`: `lint`, `typecheck`, `test`, and `build`.
- Update or add focused unit tests when changing pure shared logic.
- Keep CI checks aligned with the same local scripts and use the npm lockfile.
