# Huddle

A web prototype for finding and creating conversations with people in your network. The interface uses HTML, JavaScript modules and CSS. Vite runs the development server and builds static assets. Supabase handles Google sign-in, profiles, membership, messages and realtime changes.

## Run locally

Use Node.js 22.13 or a newer supported 22.x release and npm.

```sh
npm ci
npm start
```

Open [localhost on port 8081](http://localhost:8081). The existing project `.env` still works. For a new installation, copy `.env.example` to `.env` and set the project URL and **publishable** key. Both values are public in the browser build. Never include a service role key.

Use the existing Supabase project or provision a development project with [the schema](supabase/schema.sql). Enable the Google provider in Supabase Auth and allow the callback URL `http://localhost:8081/auth` or the matching deployed origin plus `/auth`. Restart after changing configuration.

## Check and deploy

- `npm test` runs the local JavaScript and schema tests without contacting Supabase.
- `npm run build` produces `dist/`. Serve only this directory over HTTPS. Rewrite unknown application paths to `index.html` so direct links and authentication callbacks work. An IIS rewrite configuration is included.
- `npm run web` remains an alias for the development server. The optional `hot/` scripts are for the existing IIS development setup.

## Project map

| Location | Responsibility |
| --- | --- |
| [index.html](index.html) and [src/web](src/web) | Browser entry point, navigation, screens and CSS |
| [src/features](src/features) | Identity, membership presentation, duplicate detection, archive rules, message grouping and dates |
| [src/models](src/models) | Identifier and connection helpers |
| [src/services](src/services) | Supabase operations, local implementations, persistence and fixtures |
| [supabase](supabase) | Database schema, policies and operations |

See the [architecture](docs/architecture.md), [product](docs/product.md), [design system](docs/design-system.md), [coding standards](docs/coding-standards.md) and [roadmap](docs/roadmap.md). The original prompt and idea files are historical references.

The current target is the browser. A future client can reuse the service operations and feature logic. The choice of native framework remains open.
