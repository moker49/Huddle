# Coding standards

Use JavaScript ES modules with explicit imports and named exports. Keep domain rules in feature modules and put browser-specific behavior in `src/web`. Prefer built-in browser and Node APIs.

## Screens

- Keep state local to a screen. Pass shared session and navigation state explicitly.
- Render user data as text. Use semantic buttons, labels, forms and dialogs.
- Preserve search focus when selecting members. Give icon-only buttons accessible names and visible keyboard focus.
- Release timers, listeners and subscriptions on navigation. Check the route signal after asynchronous reads.
- Show actionable errors and keep unsent drafts when a send fails.

## Services

Keep persistence and network operations behind domain-specific service methods. Preserve account scoping and stable identifiers. Use JSON round trips in in-memory storage tests to match browser persistence. Add focused tests for identity, visibility, membership and messaging rules.

## Changes

Prefer small, complete changes. Introduce dependencies for demonstrated needs and keep UI frameworks out of shared modules. Run `npm test` and `npm run build` after meaningful changes. Check affected flows at compact and wide browser widths.
