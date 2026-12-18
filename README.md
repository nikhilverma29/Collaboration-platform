# Syncra

<div align="center">

**Multi-Tenant Collaboration & Real-Time Workspace Platform**

[![TypeScript](https://img.shields.io/badge/TypeScript-5.9%20%2F%206.0-blue?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![React](https://img.shields.io/badge/React-19.2-61dafb?logo=react&logoColor=black)](https://react.dev/)
[![Vite](https://img.shields.io/badge/Vite-8.1-646CFF?logo=vite&logoColor=white)](https://vite.dev/)
[![Express](https://img.shields.io/badge/Express-5.2-black?logo=express&logoColor=white)](https://expressjs.com/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-Supabase-336791?logo=postgresql&logoColor=white)](https://www.postgresql.org/)
[![Prisma](https://img.shields.io/badge/Prisma-7.8-2D3748?logo=prisma&logoColor=white)](https://www.prisma.io/)
[![Socket.IO](https://img.shields.io/badge/Socket.IO-4.8-010101?logo=socket.io&logoColor=white)](https://socket.io/)
[![Tailwind CSS](https://img.shields.io/badge/TailwindCSS-v4-38B2AC?logo=tailwind-css&logoColor=white)](https://tailwindcss.com/)
[![Turborepo](https://img.shields.io/badge/Turborepo-Monorepo-EF4444?logo=turborepo&logoColor=white)](https://turbo.build/)
[![OpenAPI](https://img.shields.io/badge/OpenAPI-3.0.3-6BA539?logo=openapi-initiative&logoColor=white)](docs/openapi.yaml)

</div>

---

## 📌 Executive Summary

**Syncra** is a full-stack, multi-tenant collaboration platform built as a type-safe TypeScript monorepo (`Turborepo`). It unifies project tracking, real-time team messaging, workspace dashboards, cloud file management, organizational workflows, and AI-assisted productivity behind strict tenant isolation and shared Zod validation contracts.

Core engineering guarantees across the codebase include:

- **Tenant-scoped persistence** across **26 Prisma models** and **14 Express API route modules** on PostgreSQL (`@prisma/adapter-pg`).
- **Dual-token `HttpOnly` authentication** with `15m` HS256 access JWTs, `7d` 512-bit SHA-256 hashed refresh tokens, token reuse theft detection, and role-based access control (`OWNER`, `ADMIN`, `MANAGER`, `EMPLOYEE`).
- **Focused Kanban workspace** featuring $\mathcal{O}(1)$ fractional indexing, automatic column-to-status syncing, atomic per-project sequential ticket IDs (`MOB-1`, `CPR-1`, `IDI-1`), and persistent relational subtasks and comments.
- **Channel-isolated real-time messaging** over Socket.IO (`channel:*`, `workspace:*`, `user:*` rooms) with thread replies, emoji reactions, read receipts, live inline `#MOB-1` task unfurling, and message-to-task creation.

---

## 🚀 Current Implementation Status

All 8 backend phases are implemented in `apps/api`, and the primary React 19 collaboration experience (`apps/web`) — including Home Dashboard, Kanban Board & Detail Drawer, Chat, Global Navigation, Command Palette, Auth/Workspaces, and Settings — is live, with three secondary frontend routes (`Docs`, `Calendar`, `AI`) currently wired as upcoming UI placeholders over completed backend APIs.

| Domain | Backend (`apps/api`) | Frontend (`apps/web`) | Key Capabilities Implemented |
| :--- | :--- | :--- | :--- |
| **Auth & Multi-Tenancy** | ✅ Complete | ✅ Complete | Registration, login, `15m` JWT + `7d` rotating `HttpOnly` cookie sessions, forgot/reset password, multi-workspace switching |
| **Governance & RBAC** | ✅ Complete | ✅ Complete | 4-tier `WorkspaceRole` hierarchy, 18 granular permissions (`@syncra/validators`), member invites/removal, immutable `AuditLog` |
| **Home Command Center** | ✅ Complete | ✅ Complete | Greeting status chips (overdue, due today, unread), 3-tier hierarchy (`My tasks` hero, `Inbox`, `Jump back in` 2×2 grid, `Project health` 3-tier escalation, compact `Assigned by me`), quick inline task creation |
| **Projects & Kanban Board** | ✅ Complete | ✅ Complete | Project switcher, fractional drag-and-drop, column-status sync, unique workspace project keys & per-project `seqId` (`MOB-1`, `CPR-1`, `IDI-1`), completion checkboxes, multi-filter bar, open project channel link, 2-pane Task Detail Drawer (subtasks & comments) |
| **Real-Time Chat & Task Unfurling** | ✅ Complete | ✅ Complete | Public/private channels & DMs, nested threads, reactions, edit/delete, read receipts, typing & presence indicators, `#KEY-1` inline task links + rich standalone unfurl cards, one-click Message-to-Task modal |
| **Global Search & Palette** | ✅ Complete | ✅ Complete | PostgreSQL full-text search + exact `KEY-NUM` ticket lookup across tasks, messages, and files; `Ctrl+K` / `⌘K` Command Palette |
| **Notifications & Chrome** | ✅ Complete | ✅ Complete | Unread notifications popover, quick `+ New` menu, breadcrumbs, deterministic user avatars, **Dark Mode** (`#141414` frame / `#0A0A0A` canvas) & **Light Mode**, `Geist` typography |
| **Documents & Storage** | ✅ Complete | ⏳ UI Stub (`/workspace/docs`) | Hierarchical folders, file upload/download via Supabase Storage CDN, expiring share links (`/api/storage/*`) |
| **Calendar, Org & Presence** | ✅ Complete | ⏳ UI Stub (`/workspace/calendar`) | Org reporting tree with cycle detection, leave requests, meetings & RSVP, availability states (`/api/org/*`, `/api/calendar/*`, `/api/presence/*`) |
| **AI Copilot Engine** | ✅ Complete | ⏳ UI Stub (`/workspace/ai`) | Vercel AI SDK v7 (`@ai-sdk/openai` `gpt-4o`): streaming chat, channel summary, structured task enrichment, document Q&A, workspace assistant (`/api/ai/*`) |

---

## 🏗️ System Architecture

Syncra separates browser state, REST APIs, real-time sockets, storage, and AI orchestration across a Turborepo monorepo using shared contracts in `packages/validators`.

```mermaid
flowchart TD
    subgraph ClientLayer ["Client Layer (apps/web — React 19 + Vite 8)"]
        UI["Workspace Shell (Home, Kanban, Chat, Settings)"]
        State["6 Zustand Stores + TanStack Query"]
        Palette["Command Palette (Ctrl+K / Cmd+K) & Theme Engine"]
        WSClient["Socket.IO Client"]
    end

    subgraph SharedLayer ["Shared Packages (packages/*)"]
        Validators["@syncra/validators (Zod Schemas, RBAC Matrix, Socket Contracts)"]
    end

    subgraph GatewayLayer ["Application Server (apps/api — Express 5 + Socket.IO)"]
        Security["Helmet + CORS + Tiered Rate Limiters (/health Bypass)"]
        Guards["JWT Cookie Auth + Tenant Isolation + RBAC Guards"]
        REST["14 Domain API Modules (/api/*)"]
        WSServer["SocketGateway & SocketService (workspace / channel / user rooms)"]
    end

    subgraph DataAndExternal ["Data, Storage & AI Services"]
        Prisma["Prisma 7 ORM (@prisma/adapter-pg)"]
        Postgres[("PostgreSQL (Supabase / FTS)")]
        Storage["Supabase Storage CDN"]
        OpenAI["OpenAI gpt-4o via Vercel AI SDK"]
    end

    UI --> State
    UI --> Palette
    State -->|"HTTPS + HttpOnly Cookies (Axios)"| Security
    WSClient ---|"WSS with Cookie Handshake"| WSServer
    Security --> Guards
    Guards --> REST
    REST --> Prisma
    WSServer --> Prisma
    Prisma --> Postgres
    REST -->|"Folders, Assets & Signed Links"| Storage
    REST -->|"Streaming Chat, RAG & Structured Output"| OpenAI
    ClientLayer -.-> Validators
    GatewayLayer -.-> Validators
```

---

## ⚡ Key Engineering Highlights

### 1. $\mathcal{O}(1)$ Fractional Indexing & Column-Status Sync
Integer ordering requires shifting every subsequent card on drag-and-drop. Syncra stores floating-point positions and computes midpoints on drop ($P_{\text{new}} = \frac{P_{\text{before}} + P_{\text{after}}}{2}$), keeping reorders as single-row updates. Moving cards into a workflow column inside `TaskService.move` also infers and synchronizes the task's `TaskStatus` (`TODO`, `IN_PROGRESS`, `IN_REVIEW`, `DONE`) atomically in Postgres.
* 👉 Reference: [**`ADR-002: Fractional Indexing for Kanban Card Reordering`**](docs/adr/002-fractional-indexing-kanban-ordering.md)

### 2. Per-Project Ticket Keys (`MOB-1`, `CPR-1`, `IDI-1`)
Every project stores an uppercase workspace-unique `key` (`2–6` alphanumeric characters, auto-derived by `deriveProjectKey` when omitted) and an atomic `nextSeq` counter (`@default(1)`). Creating a task increments `Project.nextSeq` transactionally so every project's ticket sequence starts cleanly at `1` (`MOB-1`, `CPR-1`, `IDI-1`), while search (`SearchService.searchTasks`), Board filtering, Task Detail Drawer, Command Palette, and Chat unfurling (`#MOB-1`) all share deterministic resolution helpers (`apps/web/src/lib/task-code.ts`).

### 3. Cryptographic Dual-Token Session Auth & Cross-Origin Hardening
* **Token Pair**: Short-lived `15m` `HS256` JWT access token (`syncra_access`) paired with a `7d` 512-bit CSPRNG refresh token (`syncra_refresh`) persisted as a **SHA-256** digest in `RefreshToken`.
* **Cookie & Deployment Hardening**: Stored in `HttpOnly` cookies configured dynamically (`SameSite=Lax` for local HTTP development; `SameSite=None; Secure=true` for cross-origin production deployments across Vercel and Render).
* **Rotation & Defense-in-Depth**: Implements rotating refresh sessions with reuse-based theft detection (revoking all user sessions if a revoked token is replayed), fail-fast startup environment validation, password-hash stripping (`bcryptjs` 12 rounds), and tiered `express-rate-limit` guards (`10 req / 15m` on auth mutations, `20 req / 15m` on AI routes, `2500 req / 15m` general API in production with explicit `/health`, `/`, and `/api/health` bypasses). Remaining multi-tab refresh concurrency trade-offs are tracked in `ADR-008`.
* 👉 References: [**`ADR-001`**](docs/adr/001-sha256-vs-bcrypt-refresh-tokens.md) · [**`ADR-003`**](docs/adr/003-httponly-cookies-vs-localstorage.md) · [**`ADR-007`**](docs/adr/007-tenant-context-omission-on-token-refresh.md) · [**`ADR-008`**](docs/adr/008-refresh-token-rotation-toctou-race-condition.md)

### 4. Channel-Isolated Real-Time Socket Engine
Socket.IO connections authenticate via `HttpOnly` cookies during the WebSocket handshake (`socket.middleware.ts`) and join three room scopes: workspace (`workspace:${workspaceId}`), authorized channel/DM (`channel:${channelId}`), and user (`user:${userId}`). Messages, reactions, typing events, and read receipts emit strictly to channel rooms rather than workspace-wide channels, closing the privacy trade-off originally documented in `ADR-004`.
* 👉 References: [**`ADR-004`**](docs/adr/004-socket-workspace-room-privacy-tradeoffs.md) · [**`ADR-005`**](docs/adr/005-socketio-inmemory-to-redis-adapter.md)

### 5. Multi-Tenant Isolation & Hierarchical RBAC
Workspaces enforce tenant boundaries on queries via `requireWorkspace` (`workspaceId` filtering), backed by the single-source RBAC matrix in `packages/validators/src/rbac.ts`:
* **4 Workspace Roles**: `OWNER` > `ADMIN` > `MANAGER` > `EMPLOYEE`
* **18 Scoped Permissions**: Workspace governance (`workspace:*`), member management (`member:*`), audit reading (`audit:read`), projects (`project:*`), tasks (`task:*`), documents (`document:*`), and channels (`channel:*`).

### 6. Five-Layer Workspace AI Engine (`/api/ai/*`)
Built on Vercel AI SDK (`ai` + `@ai-sdk/openai`), `AiService` exposes five tenant-scoped AI endpoints protected by auth, workspace membership checks, and a strict financial-DoS rate limiter (`20 req / 15m`):
* **Streaming Chat** (`POST /api/ai/chat`)
* **Channel Summarization** (`POST /api/ai/summarize/channel/:channelId`)
* **Zod-Structured Task Enrichment** (`POST /api/ai/enrich/task/:taskId`)
* **Document Q&A / RAG** (`POST /api/ai/qa/document/:fileId` fetching assets from Supabase Storage)
* **Workspace Assistant** (`POST /api/ai/assistant` with live task context injection)

---

## 📂 Monorepo Structure

```text
Collaboration Platform/
├── apps/
│   ├── api/                             # Express 5 REST API, Prisma 7 & Socket.IO Engine (:4000)
│   │   ├── prisma/
│   │   │   ├── schema.prisma            # 26 PostgreSQL models & 7 enums
│   │   │   └── migrations/              # 10 sequential SQL migrations (incl. subtasks, project keys & seqId)
│   │   ├── prisma.config.ts             # Prisma v7 datasource migration config (DIRECT_URL)
│   │   ├── run-all-tests.mjs            # Sequential integration runner (13 backend test suites)
│   │   └── src/
│   │       ├── index.ts                 # App bootstrap, env guard, Helmet, CORS, rate limiters & routes
│   │       ├── lib/                     # db, jwt, cookie, supabase, project-key
│   │       ├── middleware/              # requireAuth, requireWorkspace, RBAC guards
│   │       └── modules/                 # ai, audit, auth, calendar, chat, notification, org,
│   │                                    # presence, project, search, socket, storage, user, workspace
│   └── web/                             # React 19 SPA with Vite 8 & Tailwind CSS v4 (:5173)
│       ├── vercel.json                  # SPA rewrite rules for production Vercel hosting
│       └── src/
│           ├── components/              # Layout shell (rail, sidebar, topbar), TaskDetailDrawer,
│           │                            # CommandPalette (Ctrl+K), ThemeSelector
│           ├── hooks/                   # Workspace bootstrap hook
│           ├── lib/                     # Axios client, Socket.IO client, task-code, avatar, domain APIs
│           ├── pages/                   # Login, WorkspaceSelect, Home Dashboard, Kanban Tasks, Chat,
│           │                            # Settings & upcoming AI / Calendar / Docs views
│           ├── routes/                  # Auth & workspace route guards + router tree
│           ├── stores/                  # auth, breadcrumb, chat, home, task, ui Zustand stores
│           └── types/                   # Shared frontend TypeScript models & tag color helpers
├── packages/
│   ├── validators/                      # @syncra/validators — 16 Zod schema modules + RBAC & socket types
│   ├── ui/                              # Shared UI primitives
│   ├── eslint-config/                   # Shared ESLint configurations
│   └── typescript-config/               # Shared tsconfig bases
├── docs/
│   ├── adr/                             # 8 Architecture Decision Records (ADR-001 to ADR-008)
│   ├── openapi.yaml                     # OpenAPI 3.0.3 API specification
│   └── README.md                        # Architecture & engineering docs index
└── turbo.json                           # Turborepo task pipeline orchestration
```

---

## 📑 Architecture Decision Records (ADRs)

Every foundational trade-off is documented with context, evaluated alternatives, and operational constraints:

| ADR ID | Decision Title | Status | Core Trade-off |
| :--- | :--- | :--- | :--- |
| [**ADR-001**](docs/adr/001-sha256-vs-bcrypt-refresh-tokens.md) | SHA-256 vs. bcrypt for Refresh Tokens | `ACCEPTED` | Sub-ms hashing of 512-bit CSPRNG tokens vs. worker pool CPU saturation |
| [**ADR-002**](docs/adr/002-fractional-indexing-kanban-ordering.md) | Fractional Indexing for Kanban Card Reordering | `ACCEPTED` | $\mathcal{O}(1)$ single-row updates vs. $\mathcal{O}(N)$ integer shifting cascades |
| [**ADR-003**](docs/adr/003-httponly-cookies-vs-localstorage.md) | HttpOnly Cookies vs. localStorage for Auth | `ACCEPTED` | Eliminates XSS token theft vs. cross-origin cookie/CSRF configuration |
| [**ADR-004**](docs/adr/004-socket-workspace-room-privacy-tradeoffs.md) | Socket.IO Workspace-Wide Rooms vs. Channel Rooms | `ACCEPTED` | Channel-scoped room isolation (`channel:${id}`) vs. workspace-wide broadcast leakage |
| [**ADR-005**](docs/adr/005-socketio-inmemory-to-redis-adapter.md) | In-Memory Socket.IO vs. Redis Pub/Sub Adapter | `ACCEPTED` | Zero-dependency single-node dev vs. horizontal scale-out path |
| [**ADR-006**](docs/adr/006-cross-entity-search-prisma-vs-postgres-fts.md) | Cross-Entity Search: Prisma vs. PostgreSQL FTS | `ACCEPTED` | Postgres `fullTextSearchPostgres` + `KEY-NUM` lookup vs. dedicated search infra |
| [**ADR-007**](docs/adr/007-tenant-context-omission-on-token-refresh.md) | Tenant Context Omission on Token Refresh | `ACCEPTED` | Global identity refresh tokens vs. workspace-scoped request headers |
| [**ADR-008**](docs/adr/008-refresh-token-rotation-toctou-race-condition.md) | Refresh Token Rotation TOCTOU Race Condition | `ACCEPTED` | Atomic SQL conditional revocation vs. read-check-write race conditions |

---

## 🛠️ Quickstart & Local Setup

### Prerequisites
* **Node.js**: `>= 18` (`v20.x` or `v22.x` LTS recommended)
* **Package Manager**: `npm` (`v10.9.0+`)
* **Database & Storage**: PostgreSQL 15+ (local or Supabase) and a Supabase project for Storage
* **AI Features** *(optional for core tasks/chat, required for `/api/ai/*`)*: OpenAI API Key (`OPENAI_API_KEY`)

### 1. Clone & Install Dependencies

```bash
git clone https://github.com/nikhilverma29/Collaboration-platform.git
cd Collaboration-platform
npm install
```

### 2. Configure Environment Variables

Create `.env` inside `apps/api/`:

```env
PORT=4000
NODE_ENV=development

# Runtime connection (transaction pooler or local Postgres)
DATABASE_URL="postgresql://user:password@localhost:5432/syncra?schema=public"
# Direct non-pooled connection used by Prisma 7 CLI migrations (apps/api/prisma.config.ts)
DIRECT_URL="postgresql://user:password@localhost:5432/syncra?schema=public"

JWT_SECRET="your-256-bit-access-token-secret"

# Frontend origin(s) for CORS and Socket.IO credentials
CLIENT_URL="http://localhost:5173"
CORS_ORIGIN="http://localhost:5173"

# Supabase Storage (service_role bypasses RLS; tenant isolation enforced in Express)
SUPABASE_URL="https://your-project.supabase.co"
SUPABASE_SERVICE_ROLE_KEY="your-supabase-service-role-key"

# OpenAI API key for AI Copilot routes (/api/ai/*)
OPENAI_API_KEY="sk-..."
```

Optional `.env` inside `apps/web/` (defaults to `http://localhost:4000` locally):

```env
VITE_API_URL="http://localhost:4000/api"
VITE_SOCKET_URL="http://localhost:4000"
```

### 3. Apply Migrations & Generate Prisma Client

Run Prisma commands from `apps/api` so `prisma.config.ts` loads `DIRECT_URL`:

```bash
cd apps/api
npx prisma migrate deploy
npx prisma generate
cd ../..
```

### 4. Run Development Servers & Production Builds

```bash
# Start Express API (:4000) and Vite Web SPA (:5173) in parallel via Turborepo
npm run dev

# Build all workspaces (TypeScript checks + Vite production bundle)
npm run build
```

Visit **`http://localhost:5173`** to register or sign in, create or select a workspace, and use the **`+ New`** topbar menu to create spaces, tasks, channels, or workspace invitations.

### 5. Run Backend Integration Suites

With the API server running on `:4000`, execute the end-to-end verification suite:

```bash
cd apps/api
node run-all-tests.mjs
```

### Deployment Topology
* **Frontend (`apps/web`)**: Configured for static SPA deployment on **Vercel** (`apps/web/vercel.json` catch-all rewrite to `/`), targeting `VITE_API_URL` and `VITE_SOCKET_URL`.
* **Backend (`apps/api`)**: Configured for Node hosting on **Render** (`npm run build` / `npm start` via `tsx src/index.ts`), with health probes exposed at `/health`, `/`, and `/api/health` bypassing rate limits and `SameSite=None; Secure` cookies enabled when `NODE_ENV=production`.

---

## 📡 API Surface & Contract

`apps/api` mounts **14** domain route modules plus unthrottled health probes:

- **Health**: `/health`, `/`, `/api/health`
- **Identity & Workspaces**: `/api/auth/*`, `/api/users/*`, `/api/workspaces/*`
- **Projects & Kanban**: `/api/projects/*`, `/api/tasks/*` (tasks, moves, subtasks, comments, history)
- **Chat & Notifications**: `/api/channels/*`, `/api/messages/*`, `/api/notifications/*`
- **Search & Storage**: `/api/search/*`, `/api/storage/*` (folders, files, share links)
- **People, Schedule & AI**: `/api/org/*`, `/api/calendar/*`, `/api/presence/*`, `/api/ai/*`

Core endpoints for Authentication, Workspaces, Projects/Tasks, and Chat are documented in the OpenAPI 3.0.3 contract at [**`docs/openapi.yaml`**](docs/openapi.yaml).

---

## 🛡️ License

This project is open-source software licensed under the MIT License.
