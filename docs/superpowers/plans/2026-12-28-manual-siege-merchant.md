# Plan: Siege and Merchant from typed numbers

Design: `../specs/2026-12-28-manual-siege-merchant-design.md`.

1. Migration 0465 `personal_plans` with pgTAP and the hand-edited types.
2. `personalPlans/`: read, save and delete, the save bar, the two-halves switch.
3. Siege: wave table from the client data, `calculator.ts`, `siegePlan.ts`, the page.
4. Merchant: `teamViews.tsx` split out of `TradeShopPage.tsx`, `typedPeople.ts`, the page.
5. My account: typed plans in `SavedPlans.tsx`.
6. Translations in all catalogs; dashboard tests; browser check at phone and desktop width.
7. After the community access PR: rebase and open both routes to community accounts.
