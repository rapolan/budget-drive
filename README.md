# Budget Drive Protocol (BDP)

A multi-tenant driving school management platform. The records are in PostgreSQL. Proof on the **BSV blockchain** that nobody changed them is planned, and switched off today.

**Version:** 1.0.0-beta  
**Status:** Beta Implementation

---

## Vision

Software that runs a driving school, built so that a change to its records can't go unnoticed. Part of that is in place and part is planned: [where things stand](docs/BLOCKCHAIN.md#where-things-stand-december-2026). At launch a school pays a normal subscription in dollars, with that protection included. Small fees per action may come later, always priced in dollars and shown as one monthly total. The whole model: [docs/research/bsv-business-model.md](docs/research/bsv-business-model.md).

**Core Principles:**
- A school's records belong to the school
- Records are added to, never quietly changed ([the six record rules](docs/BLOCKCHAIN.md#the-record-rules))
- Personal data never goes on a blockchain
- Corrections and safety are never charged
- Built for many schools, each fully separated from the others

---

## Features

### Core Operations
- **Multi-Tenant Architecture:** Complete data isolation for individual schools.
- **Smart Scheduling:** Proprietary 6D conflict detection engine.
- **Resource Management:** Unified tracking for students, instructors, and vehicles.
- **Lesson Lifecycle:** From booking to payment and recurring patterns.
- **External Integration:** Live ICS calendar feeds for global compatibility.
- **Developer Tools:** 60+ REST API endpoints and a React-based admin dashboard.

### Blockchain & Financials (groundwork in place, not yet live)
- **Hybrid data model:** PostgreSQL holds all operational and personal data. The design anchors hashes, never personal data, on the BSV ledger. Some fingerprints are computed today; nothing is written to a chain (`BSV_ENABLED=false`).
- **Fees per action:** an idea for later, not built and without prices. None are collected today.
- **Protocol standards:** BRC-100, BRC-52, and BRC-24 are the planned targets and are not implemented yet.
- **Records that can be checked later:** certificate, completion and archive hashes are stored today. Proof on BSV is planned: one per school per day.

---

## Tech Stack

| Layer | Technology |
|-------|------------|
| **Frontend** | React 18 + TypeScript + Vite 6 + Tailwind CSS |
| **Backend** | Node.js 24 + Express + TypeScript |
| **Database** | PostgreSQL 18 (multi-tenant) |
| **Blockchain** | BSV + @bsv/sdk (overlay services via @bsv/overlay-express: planned, not yet installed) |
| **Development** | LARS (Local Automated Runtime System) |

---

## Quick Start

### Prerequisites
- Node.js 24 (`engines` in `backend/package.json` and `frontend/package.json`: `24.x`)
- PostgreSQL 18 (what production and CI run)
- Docker (for overlay services)

### Installation

```bash
# Clone repository
git clone https://github.com/your-org/budget-drive-protocol.git
cd budget-drive-protocol

# Backend setup
cd backend
npm install
cp .env.example .env
# Edit .env with your database credentials

# Run migrations
node database/run-all-migrations.js

# Frontend setup
cd ../frontend
npm install
```

### Running

```bash
# Terminal 1: Backend (port 3000)
cd backend && npm run dev

# Terminal 2: Frontend (port 5173)
cd frontend && npm run dev
```

### Enhanced Services
The protocol incorporates advanced overlay services for blockchain integration. Use the integrated toolkit to manage these services.

```bash
# Start local environment
./start-dev.ps1
```

---

## Documentation

### 🏁 Core Manifests

| Document | Description |
|----------|-------------|
| [docs/MISSION.md](docs/MISSION.md) | **Mission & Vision** - What the project is for, its values and its roadmap. |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | **Technical Architecture** - Hybrid data layer, BSV standards, and system design. |
| [docs/BLOCKCHAIN.md](docs/BLOCKCHAIN.md) | **Records and blockchain** - The record rules, what is locked today, what is planned, and dev notes. |
| [docs/research/bsv-business-model.md](docs/research/bsv-business-model.md) | **Business model** - Subscription first, what may follow, and what is still open. |
| [docs/OPERATIONS.md](docs/OPERATIONS.md) | **Operational Guide** - Daily workflows, smart scheduling, and admin features. |
| [docs/BLUEPRINTS.md](docs/BLUEPRINTS.md) | **Technical Blueprints** - 6D engine, Merkle batching, and future roadmaps. |

---

## Project Structure

```
budget-drive-protocol/
├── backend/
│   ├── src/
│   │   ├── controllers/     # HTTP request handlers
│   │   ├── services/        # Business logic
│   │   ├── routes/          # API routes
│   │   ├── middleware/      # Auth, validation
│   │   └── overlay/         # Topic Managers, Lookup Services (Phase 2)
│   └── database/
│       └── migrations/      # PostgreSQL migrations
├── frontend/
│   ├── src/
│   │   ├── components/      # React components
│   │   ├── pages/           # Page components
│   │   ├── api/             # API client
│   │   └── lib/             # Wallet integration (Phase 2)
│   └── ...
├── docs/
│   └── ARCHITECTURE.md      # Technical reference
├── deployment-info.json     # LARS/CARS config
└── README.md
```

---

## BSV Standards

BDP plans to use the following BSV standards. None is implemented yet:

| Standard | Name | Purpose |
|----------|------|---------|
| **BRC-100** | Wallet Interface | App-to-wallet communication |
| **BRC-52** | Identity Certificates | Verifiable credentials |
| **BRC-22** | SHIP Protocol | Transaction broadcasting |
| **BRC-24** | SLAP Protocol | Service discovery |

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for complete technical details.

---

## Contributing

1. Read [docs/MISSION.md](docs/MISSION.md)
2. Check [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for technical standards
3. Follow existing code patterns
4. Submit PR with clear description

---

## License

Copyright (c) 2025-2026 Rob Polan. All rights reserved. No use, copying, changing or distribution without written permission: [LICENSE](LICENSE).

---

**We want driving schools to use this software because it is the best at running a school, and because its records can be trusted.**
