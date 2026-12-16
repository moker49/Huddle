# Architecture

Huddle is a network-first messenger. The [product notes](product.md) describe identity, membership and visibility rules.

## Browser

[main.js](../src/web/main.js) starts the session, scopes services to the authenticated account and dispatches paths using the History API. A route owns an AbortController. Navigation aborts the old route, releases subscriptions and prevents late reads from replacing a newer screen.

| Path | Module | Purpose |
| --- | --- | --- |
| /auth | main.js | Google sign-in and callback |
| /profile | profile.js | Identity, network and sign-out |
| / | topics.js | Search, filter, pin and browse active or archived huddles |
| /topics/new | topics.js | Create from a search and selected members |
| /topics/:id | chat.js | Messages, activity, drafts, replies and pinned content |
| /topics/:id/settings | topics.js | Edit membership and metadata or leave |
| /abandoned-huddles | topics.js | Rejoin retained memberships |

A display name and a tag or phone number are required before entering the main experience. Phone numbers identify members. Google authenticates accounts.

## Shared code

Use ordinary ES modules for business rules. Keep the DOM, keyboard handling, browser history and dialogs in `src/web`. The helpers in `src/models` and `src/features` work independently of the renderer. The checked-in icon search index loads when the picker opens.

The services expose operations for profiles, network connections, directory resolution, topics and messages. Each service has a cloud implementation and a local implementation for focused tests. The web runtime uses the cloud implementations. Tests use memory storage and fixtures. Browser drafts use account-scoped keys via `localJsonStorage.js`.

The integration points for a future client are the Supabase client configuration, OAuth redirect, JSON storage adapter and presentation layer. Keep the shared rules independent of any choice of client framework.

## Data boundaries

The [schema](../supabase/schema.sql) defines the tables, access policies, RPCs and realtime publication. The authenticated profile determines authorship. Membership controls visibility. Realtime notifications trigger reads of the canonical service data.

- Read status is private to a member. Load the visible feed before marking it read.
- Auto-archive changes list placement. Members retain access and editing rights.
- Leaving a huddle removes access while retaining membership history for rejoining.
- Adding members exposes the existing conversation to them. Confirm this when editing membership.

## Verification

Run the service tests and production build. Check direct route loads, history navigation, session changes, drafts and error states in a browser. Live integration testing requires a configured Supabase project and separate test accounts.
