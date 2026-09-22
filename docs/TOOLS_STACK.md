# MarKom Workplace — Complete Technology & Tools Stack

> **Document Type:** Technical Architecture, Infrastructure Tooling & Pricing Reference  
> **Platform Version:** 1.0 Production  
> **Live Production System:** [workplace.markom.co.in](https://workplace.markom.co.in)  
> **API Host:** [Google Cloud Run](https://cloud.google.com/run) (Region: `asia-south1` Mumbai)  
> **Currency Benchmark:** ₹1 USD ≈ ₹85.00 INR (Standard September 2026 conversion)  
> **Last Updated:** September 2026

---

## 1. High-Level Architecture Overview

MarKom Workplace is structured as a modern, decoupled cloud application:

```
                                [ CLIENT / BROWSER ]
                                         │
                 ┌───────────────────────┴───────────────────────┐
                 │ HTTPS (Static Web Assets)                     │ WSS / WebRTC (Live Calls)
                 ▼                                               ▼
      ┌─────────────────────┐                        ┌───────────────────────┐
      │  Netlify Global CDN │                        │  LiveKit Cloud Global │
      │  (React 18 SPA)     │                        │  WebRTC Mesh Network  │
      └──────────┬──────────┘                        └───────────┬───────────┘
                 │ Proxied API Requests (/api/*)                 │
                 ▼                                               │
      ┌───────────────────────────────────────────────┐          │
      │       Google Cloud Run (asia-south1)          │          │
      │   FastAPI Async Backend (Python 3.13 + uv)    │◄─────────┘ (Token Auth)
      └───────┬──────────────┬─────────────┬──────────┘
              │              │             │
              ▼              ▼             ▼
      ┌──────────────┐ ┌──────────┐ ┌──────────────┐
      │ Neon Postgres│ │Redis Cl. │ │ Google Cloud │
      │ (Serverless) │ │ (L2/Strm)│ │ Storage (GCS)│
      └──────────────┘ └──────────┘ └──────────────┘
              ▲              ▲             ▲
              └──────────────┴─────────────┘
                             │
                      ┌──────┴──────┐
                      │ Resend API  │ (Transactional Email)
                      └─────────────┘
```

---

## 2. Frontend Technology Stack

The client-side single-page application is built for sub-second performance, high information density, and zero browser reloads.

| Technology / Tool | Version | Category | Purpose & Implementation |
|---|---|---|---|
| **React** | `18.3.1` | Core Framework | UI component model with concurrent rendering and hooks |
| **TypeScript** | `5.8.0` | Programming Language | End-to-end type safety, strict interfaces, and autocomplete |
| **Vite** | `5.4.14` | Build Tool & Dev Server | Fast build pipeline with `@vitejs/plugin-react-swc` (Rust SWC compiler) |
| **Tailwind CSS** | `3.4.17` | Styling Engine | Utility-first CSS with dark theme default, custom typography, and CSS variables |
| **shadcn/ui** | Latest | UI Component Library | Accessible Radix UI primitives (Dialog, Dropdown, Tabs, Popover, Sheet, Sheet drawers) |
| **Radix UI Primitives** | 20+ packages | Accessibility / WAI-ARIA | Unstyled, fully accessible UI primitives (Accordion, Avatar, Slider, Tooltip, etc.) |
| **Lucide React** | `0.462.0` | Iconography | High-quality, consistent SVG icon suite |
| **Three.js & React Three** | `0.160.0` / `8.18.0` | 3D Graphics | Hardware-accelerated 3D logo rendering (`@react-three/fiber`, `@react-three/drei`) |
| **Recharts** | `2.15.4` | Data Visualization | Interactive analytics charts (Attendance trends, velocity area charts, task bar graphs) |
| **LiveKit Components React** | `2.9.24` | WebRTC Video/Audio UI | PreJoin mic/cam testing, room participant grid tiles, screen share controls |
| **LiveKit Client SDK** | `2.22.1` | Real-Time WebRTC | Low-latency audio/video streaming and in-call DataChannel text chat |
| **Krisp Noise Filter** | `0.4.4` | AI Audio Processing | `@livekit/krisp-noise-filter` for real-time background noise cancellation in video calls |
| **Next Themes** | `0.3.0` | Theme Engine | Dark/Light mode switching without flash of unstyled content (FOUC) |
| **React Router DOM** | `6.30.1` | Client Routing | Declarative routing with `<ProtectedRoute />` role gates and URL state |
| **Date-fns** | `3.6.0` | Date & Time Formatting | IST time calculation, duration math, relative time formatting |
| **CMDK** | `1.1.1` | Command Palette | Global `Ctrl+K` quick search navigation modal |
| **Vaul** | `0.9.9` | Drawer Primitive | Mobile swipeable bottom sheet drawers |
| **Sonner** | `1.7.4` | Toast Notifications | Modern toast alerts with undo triggers and rich formatting |
| **React Markdown & Rehype** | `10.1.0` / `7.0.0` | Content Rendering | GitHub-flavored markdown parsing in tasks, chat, and documentation (`remark-gfm`) |
| **React Syntax Highlighter** | `16.1.1` | Code Highlighting | Syntax-highlighted code blocks for technical discussions in chat and tasks |
| **Docx Preview & XLSX** | `0.4.0` / `0.18.5` | Document Previews | In-browser preview for Word documents (`.docx`) and Excel sheets (`.xlsx`) |
| **React Hook Form & Zod** | `7.61.1` / `3.25.76` | Forms & Validation | Schema-based validation for profile and settings forms |
| **Vitest & Testing Library** | `2.1.8` / `16.0.0` | Unit & Component Testing | Fast Vite-native test runner with `@testing-library/react` and `jsdom` |
| **Playwright** | `1.62.1` | End-to-End Testing | Automated browser testing, visual regression, and screenshot capture |

---

## 3. Backend Technology Stack

The backend is an asynchronous, high-throughput RESTful API designed for reliability and speed.

| Technology / Tool | Version | Category | Purpose & Implementation |
|---|---|---|---|
| **Python** | `3.13` | Runtime Environment | High-performance Python runtime with optimized async event loop |
| **FastAPI** | `0.115.8` | Web Framework | Modern, async web framework with automatic OpenAPI docs and dependency injection |
| **Uvicorn** | `0.34.0` | ASGI Server | Lightning-fast ASGI web server (`uvicorn[standard]`) with uvloop support |
| **uv** | Latest | Package & Virtualenv Manager | Ultra-fast Rust-based Python package resolver and environment manager |
| **SQLAlchemy** | `2.0.38` | Database ORM | Modern async ORM (`sqlalchemy[asyncio]`) for querying ~30 normalized relational tables |
| **Asyncpg** | `0.30.0` | PostgreSQL Driver | High-performance asynchronous binary PostgreSQL driver for Python |
| **Alembic** | `1.14.1` | Database Migrations | Version-controlled database schema migrations and automatic migration scripts |
| **Pydantic & Settings** | `2.9.2` / `2.6.0` | Data Validation & Config | Strict request/response payload schemas and `.env` configuration management |
| **Python-JOSE** | `3.3.0` | Authentication / JWT | Cryptographic stateless JWT token generation (HS256) with role validation |
| **Passlib & Bcrypt** | `1.7.4` | Password Hashing | Salted `bcrypt` password hashing for secure authentication |
| **Redis-py** | `5.0.8` | Cache & Message Broker | Async Redis client for L2 caching, pub/sub, and write-behind workers |
| **Cachetools** | `5.3.3` | In-Memory Caching | L1 in-process `TTLCache` for sub-millisecond user role and session lookups |
| **Msgpack** | `1.2.1` | Binary Serialization | Fast, compact binary serialization for cached Redis objects |
| **Google Cloud Storage SDK** | `2.19.0` | Cloud File Storage | Private bucket upload management and time-limited cryptographic signed URLs |
| **LiveKit API SDK** | `1.2.0` | WebRTC Server SDK | Generation of secure LiveKit video call access tokens, room metadata, and egress recording |
| **Resend SDK** | `2.11.0` | Transactional Email | Modern email API for password resets, meeting invites, and notification alerts |
| **HTTPX** | `0.27.2` | Async HTTP Client | Non-blocking HTTP client for external service integration |
| **Python-Docx** | `1.2.0` | Document Generation | Programmatic Microsoft Word (`.docx`) file generation with custom styling |
| **Openpyxl & Python-Pptx** | `3.1.5` / `1.0.2` | Office File Generation | Excel spreadsheet (`.xlsx`) and PowerPoint (`.pptx`) generation libraries |
| **Pillow (PIL)** | `10.4.0` | Image Processing | Image resizing, metadata extraction, and thumbnail generation |
| **Ruff** | `0.8.6` | Linter & Formatter | Extremely fast Rust-based Python linter and code formatter |
| **Mypy** | `1.13.0` | Static Type Checker | Compile-time static type analysis for backend Python code |
| **Pytest & Pytest-Asyncio** | `8.3.4` / `0.24.0` | Test Framework | Async test suite for API routers, authentication, and database models |

---

## 4. Cloud Services & Infrastructure

The application runs entirely on managed, enterprise-grade cloud platforms with zero on-premise hardware dependencies.

| Cloud Service | Provider | Category | Purpose & Configuration |
|---|---|---|---|
| **Google Cloud Run** | Google Cloud Platform | Compute / Container Runtime | Serverless container execution with auto-scaling (0 to N instances) in `asia-south1` (Mumbai) |
| **Google Artifact Registry** | Google Cloud Platform | Container Registry | Secure Docker image repository (`asia-south1-docker.pkg.dev`) |
| **Google Cloud Storage (GCS)** | Google Cloud Platform | Object Storage | Dedicated private buckets (`markom-avatars`, `markom-workplace-files`) for user uploads and media |
| **Neon PostgreSQL** | Neon Inc. | Serverless Database | Managed PostgreSQL with automated connection pooling (PgBouncer) and autoscaling storage |
| **Redis Cloud** | Redis Ltd. | Managed Cache | High-performance Redis Cloud v8.6 cluster for L2 session caching and Redis Streams |
| **LiveKit Cloud** | LiveKit Inc. | WebRTC Infrastructure | Global Selective Forwarding Unit (SFU) mesh network for low-latency video, audio, and recording |
| **Resend** | Resend Inc. | Transactional Email | High-deliverability transactional email delivery with custom DKIM, SPF, and DMARC verification |
| **Netlify Global CDN** | Netlify Inc. | Frontend Web Hosting | Global edge distribution, asset compression, atomic deploys, and SPA routing rewrites |
| **Workforce Identity Federation** | Google Cloud Platform | CI/CD Security | Keyless OIDC authentication between GitHub Actions and GCP (zero stored service account keys) |

---

## 5. Security & Governance Stack

| Security Layer | Implementation | Description |
|---|---|---|
| **Transport Security** | TLS 1.3 / HTTPS | All traffic between client, Netlify, Cloud Run, and database is strictly encrypted |
| **User Authentication** | JWT (HS256) + Bcrypt | Stateless Bearer token authentication with cryptographically salted password hashes |
| **Role-Based Access Control** | Server-Side RBAC | 4-tier authorization (`admin`, `manager`, `team_lead`, `employee`) enforced at every endpoint |
| **File Access Control** | Signed URLs | Storage files are strictly private; users access media via short-lived cryptographic signed URLs |
| **Meeting Knock Lobby** | WebRTC Token Scoping | External guests join via isolated token scopes and must be admitted by the host |
| **AI Audit Compliance** | Database Event Logging | Every generative prompt is logged with user ID, timestamp, prompt preview, and INR cost tracking |
| **Database Isolation** | Single-Tenant Architecture | Available upon request: dedicated private database instance completely isolated per client |

---

## 6. Development & DevOps Tooling

| Tool | Purpose | Commands / Usage |
|---|---|---|
| **Docker** | Multi-stage container build | `docker build -t workplace-api -f Dockerfile .` |
| **uv** | Python environment & package management | `uv sync`, `uv run uvicorn app.main:app` |
| **npm** | Frontend package management | `npm run dev`, `npm run build`, `npm run test` |
| **Alembic** | Database migrations | `uv run alembic upgrade head` |
| **Ruff** | Python formatting & linting | `uv run ruff check .`, `uv run ruff format .` |
| **ESLint 9** | TypeScript/React linting | `npm run lint` |
| **Mypy** | Static typing validation | `uv run mypy app` |
| **Vitest** | Frontend unit testing | `npm run test` |
| **Pytest** | Backend API test suite | `uv run pytest tests -v` |
| **Playwright** | Browser automation & screenshots | Used for automated UI audits and capturing document screenshots |
| **GitHub Actions** | Automated CI/CD pipeline | Automatic container build, push to Artifact Registry, and deploy to Cloud Run |

---

## 7. Cloud Infrastructure Pricing & Monthly Cost Breakdown (INR)

The infrastructure follows a modern **serverless pay-as-you-go architecture**. When the office is closed (nights, weekends), compute automatically scales down to zero, saving massive infrastructure costs.

### 7.1 Detailed Service-by-Service Pricing in INR

| Infrastructure Component | Billing Metric & Plan | Monthly Cost (USD) | Monthly Cost (INR) | Free Tier / Included Allowance |
|---|---|---|---|---|
| **Neon Serverless PostgreSQL** | Launch Plan ($0.106/CU-hour + $0.35/GB storage) | ~$15 – $25 / mo | **₹1,275 – ₹2,125 / mo** | 100 CU-hours free, 0.5 GB storage free |
| **Google Cloud Run (asia-south1)** | vCPU-sec ($0.000024) + GiB-sec ($0.0000025) | ~$5 – $12 / mo | **₹425 – ₹1,020 / mo** | 2M requests free, 180k vCPU-sec free |
| **Redis Cloud v8.6** | Fixed Cache (Free 30MB or Paid 250MB) | $0 – $5 / mo | **₹0 – ₹425 / mo** | 30 MB / 30 connections free forever |
| **LiveKit Cloud (WebRTC Calls)** | Usage ($0.0014 audio / $0.0058 720p video/min) | $0 – $15 / mo | **₹0 – ₹1,275 / mo** | 50,000 participant-minutes free/mo |
| **Google Cloud Storage (GCS)** | Standard Storage ($0.023/GB/mo) in Mumbai | ~$2 – $5 / mo | **₹170 – ₹425 / mo** | 5 GB free standard storage |
| **Resend (Transactional Emails)** | Base Plan (Free 3,000 emails/mo or Pro) | $0 – $20 / mo | **₹0 – ₹1,700 / mo** | 3,000 emails/month free |
| **Netlify Global CDN (Frontend)** | Starter Plan ($0) or Pro ($19/mo) | $0 – $19 / mo | **₹0 – ₹1,615 / mo** | 100 GB bandwidth, 300 build mins free |
| **ESTIMATED TOTAL INFRASTRUCTURE** | **All 7 Cloud Services Combined** | **~$22 – $65 / month** | **₹1,870 – ₹5,525 / month** | **Generous free tiers heavily offset costs** |

> **Note on Currency Conversion:** Computed at an exchange rate of **1 USD = ₹85.00 INR**. Prices fluctuate slightly based on live exchange rates and exact network bandwidth consumed.

---

### 7.2 Current Deployment Setup (MarKom Workplace Live Baseline)

For our active live deployment hosting an agency setup of **30 to 50 active employees**:

- **Neon PostgreSQL:** Runs with `scale-to-zero` enabled (5-minute idle suspension). Active during office hours (9:00 AM – 7:00 PM IST, Monday to Saturday). Average monthly consumption: ~220 CU-hours and 4.2 GB data = **~$24.50 / month (₹2,080 / month)**.
- **Google Cloud Run:** Hosted in Mumbai (`asia-south1`) with minimum instances set to `0` and maximum instances set to `10`. Sub-second wake up. Traffic is within Google's monthly free request tier = **~$4.00 / month (₹340 / month)**.
- **Redis Cloud:** Running 30 MB free cluster for L1/L2 role cache and burst write-behind stream = **₹0 / month**.
- **LiveKit Cloud:** Video conferencing & direct calling with ~8,000 monthly participant-minutes used. Well within the 50,000 free minutes quota = **₹0 / month**.
- **Netlify CDN:** Serving pre-compiled static SPA bundles = **₹0 / month** (Starter plan).
- **GCS Storage & Resend:** Storing ~15 GB avatars/files and sending ~1,200 emails = **~$1.20 / month (₹100 / month)**.
- **CURRENT REAL-WORLD MONTHLY RUN RATE:** **₹2,520 / month (~$29.70 USD / month)**.

---

## 8. Maximum Capacity & Load Thresholds ("How Much Can It Handle?")

The architecture is built on serverless, auto-scaling building blocks capable of handling sudden spikes (e.g. 10:00 AM check-in rush) without manual intervention.

### 8.1 Component Maximum Throughput & Scaling Limits

```
┌─────────────────────────────────────────────────────────────────────────────────────────┐
│                              MAXIMUM SYSTEM LOAD CAPACITY                               │
│                                                                                         │
│   GOOGLE CLOUD RUN          NEON POSTGRESQL            REDIS CLOUD       LIVEKIT WEBRTC │
│   80,000+ Req/sec           10,000+ Connections        100,000+ Ops/sec  1,000+ Video   │
│   (Auto-scales 0 to 1,000)  (16 vCPUs / 64 GB RAM)     (<1ms Latency)    Participants   │
└─────────────────────────────────────────────────────────────────────────────────────────┘
```

| Component | Maximum Scaling Limit | Peak Load Throughput | Bottleneck Behavior |
|---|---|---|---|
| **Google Cloud Run** | Auto-scales up to **1,000 container instances** (default, can be raised to 10,000) | **80,000+ requests per second (RPS)** | Automatically spins up a new container instance in <1.5 seconds if concurrent requests exceed 80 per instance. |
| **Neon Serverless PostgreSQL** | Dynamic compute auto-scaling from 0.25 CU up to **16 CUs (16 vCPUs / 64 GB RAM)** | **10,000+ concurrent database connections** via built-in PgBouncer connection pooling | Compute scales up automatically in real-time under heavy analytical or bulk write queries. Never rejects queries due to connection saturation. |
| **Redis Cloud L2 Cache** | Clusters scale up to **100+ GB memory** | **100,000+ operations per second** with sub-millisecond (<1ms) latency | Absorbs authentication validation and token queries, keeping 90% of read traffic away from the primary database. |
| **LiveKit Cloud WebRTC** | Global distributed Selective Forwarding Unit (SFU) mesh network | **Up to 250 active video feeds per room**, or **1,000+ participants per broadcast meeting** | Automatically degrades video resolution (adaptive simulcast) for participants on slow mobile connections to prevent call drops. |
| **Google Cloud Storage** | Auto-scales with no capacity ceiling (Exabyte scale) | **50,000+ read requests/sec** and **5,000+ write requests/sec** per bucket | Automatic edge caching through Google's global private fiber backbone. |

---

### 8.2 Estimated Monthly Cost Scaling by Team Size (INR)

As your organization grows from a 50-person agency to a 1,000+ employee enterprise, the infrastructure costs scale linearly and remain drastically lower than per-seat SaaS alternatives:

| Organization Scale | Active Staff Count | Database Sizing (Neon) | Video Usage (LiveKit) | Estimated Monthly Cloud Cost (INR) | Equivalent SaaS Cost (Slack+Jira+Zoom+Keka) |
|---|---|---|---|---|---|
| **Tier 1: Small Team (Current)** | **10 – 50 Employees** | 0.5 – 1 CU (Scale-to-zero) | <10k mins / mo (Free Tier) | **₹2,200 – ₹4,500 / month** | ₹2,25,000 / month |
| **Tier 2: Mid-Size Business** | **50 – 250 Employees** | 1 – 2 CUs (Autoscaling) | ~40k mins / mo | **₹5,500 – ₹12,500 / month** | ₹11,25,000 / month |
| **Tier 3: Growth Enterprise** | **250 – 1,000 Employees** | 2 – 4 CUs + 1 Read Replica | ~150k mins / mo | **₹18,000 – ₹42,000 / month** | ₹45,00,000 / month |
| **Tier 4: Large Enterprise** | **1,000 – 5,000 Employees** | 4 – 8 CUs + 2 Read Replicas | Dedicated WebRTC tier | **₹55,000 – ₹1,35,000 / month** | ₹2,25,00,000+ / month |

---

## 9. Key Technical Takeaways for IT & Finance Decision Makers

1. **Massive Efficiency:** A 250-person company running MarKom Workplace incurs approximately **₹8,000 to ₹12,000/month** in total hosting costs, compared to paying over **₹11 Lakhs/month** for a bundle of Slack, Asana, Zoom, and Keka seats.
2. **Scale-to-Zero Night Savings:** Because Neon PostgreSQL and Google Cloud Run automatically suspend when traffic ceases, you do not pay for idle compute during the 14 hours of non-office hours every night and on Sundays.
3. **Connection Saturation Immunity:** Traditional PostgreSQL deployments crash when hundreds of employees clock in at 10:00 AM because database connection pools get exhausted. Neon's built-in PgBouncer pooling architecture easily handles up to **10,000 simultaneous connections** without dropping requests.
4. **Dedicated Client DB Option:** For clients requiring private database isolation, deploying a dedicated Neon project costs as little as **₹1,500 – ₹2,500/month** additional infrastructure expense.
