# Architecture

Huddle is a network-first messenger. The [product notes](product.md) describe identity, membership and visibility rules.

## Browser

[main.js](../src/web/main.js) starts the session, scopes services to the authenticated account and dispatches paths using the History API. A route owns an AbortController. Navigation aborts the old route, releases subscriptions and prevents late reads from replacing a newer screen.

| Path | Module | Purpose |
| --- | --- | --- |
| /auth | auth.js | Email registration and password sign-in |
| /profile | profile.js | Identity, network and sign-out |
| / | topics.js | Search, filter, pin and browse active or archived huddles |
| /topics/new | topics.js | Create from a search and selected members |
| /topics/:id | chat.js | Messages, activity, drafts, replies and pinned content |
| /topics/:id/settings | topics.js | Edit membership and metadata or leave |
| /abandoned-huddles | topics.js | Rejoin retained memberships |

A display name and a tag or phone number are required before entering the main experience. PocketBase authenticates email and password credentials. Profile lookup uses exact tags or phone numbers. Unknown phone numbers create placeholder identities whose relationships transfer when a profile claims the number. Phone numbers are not verified.

## Shared code

Use ordinary ES modules for business rules. Keep the DOM, keyboard handling, browser history and dialogs in `src/web`. The helpers in `src/models` and `src/features` work independently of the renderer. The checked-in icon search index loads when the picker opens.

The services expose operations for profiles, network connections, directory resolution, topics and messages. Each service has a cloud implementation and a local implementation for focused tests. The web runtime uses the cloud implementations. Tests use memory storage and fixtures. Browser drafts use account-scoped keys via `localJsonStorage.js`.

A future client supplies its PocketBase URL, token persistence, JSON storage adapter and presentation layer. Keep the shared rules independent of any choice of client framework.

## Data boundaries

The [migration](../backend/pb_migrations) creates private profiles, reciprocal contacts, huddles, memberships and messages. The [API](../backend/pb_hooks/main.pb.js) requires a users token. Each operation runs in a transaction. The [handler](../backend/pb_hooks/huddle.js) derives the actor from the token, verifies membership and validates writes. Collection writes are locked to server code except for account registration.

Clients subscribe to their own membership records. Changes to a huddle increment a revision for its active members. The client then reloads authorized data. A membership may be active, left voluntarily or removed by another member. Only voluntary departures support self-rejoining. Private topic pins and the last read sequence live on the membership. The shared pinned message lives on the huddle.

- Read status is private to a member. Load the visible feed before marking it read.
- Auto-archive changes list placement. Members retain access and editing rights.
- Leaving a huddle removes access while retaining membership history for rejoining.
- Adding members exposes the existing conversation to them. Confirm this when editing membership.

## Verification

Run the service tests and production build. Check direct route loads, history navigation, session changes, drafts and error states in a browser. Run `npm run test:integration` to exercise a temporary PocketBase database with three accounts.
