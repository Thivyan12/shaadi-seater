# Shaadi Seating Solver

Production-oriented wedding seating management platform built with **React 18 + Vite + TypeScript**, **Node.js + Express + Prisma + PostgreSQL**, and a stateless **Python FastAPI + OR-Tools CP-SAT** optimization service.

---

## Architecture Overview

```text
┌─────────────────────────┐      HTTP/JSON       ┌──────────────────────────────┐
│  React 18 + Vite SPA    │ ───────────────────► │  Express + Prisma API        │
│  (frontend/)            │                      │  (backend/)                  │
│  Port 5173              │                      │  Port 3000                   │
└─────────────────────────┘                      └──────────────┬───────────────┘
                                                                │
                                        ┌───────────────────────┴───────────────────────┐
                                        ▼                                               ▼
                         ┌──────────────────────────────┐               ┌──────────────────────────────┐
                         │  PostgreSQL 16/17            │               │  FastAPI + OR-Tools Solver   │
                         │  (Prisma ORM)                │               │  (optimizer/ - stateless)    │
                         │  Port 5432                   │               │  Port 8000                   │
                         └──────────────────────────────┘               └──────────────────────────────┘
```

- **Express (`backend/`)** is the canonical application API and persistence layer.
- **PostgreSQL** stores plans, guests, venue units, seats, separation rules, uploaded file metadata, and seat assignments.
- **FastAPI (`optimizer/`)** exposes `POST /internal/optimize` as a stateless solver for Express.
- **Authentication note**: No user authentication/multi-tenancy is implemented in this release. All plans in the database are accessible from the workspace; place behind an authenticated reverse proxy / Cognito / VPN before public internet exposure.

---

## Environment Variables

Never commit `.env` files or real credentials. Copy the `.env.example` templates in each service:

### 1. Express API (`backend/.env`)
```env
DATABASE_URL="postgresql://shaadi:<PASSWORD>@localhost:5432/shaadi_seating_solver?schema=public"
PORT=3000
OPTIMIZER_URL="http://127.0.0.1:8000"
CORS_ORIGINS="http://localhost:5173,http://127.0.0.1:5173"
NODE_ENV="development"
```

### 2. Python Optimizer (`optimizer/.env`)
```env
HOST=127.0.0.1
PORT=8000
CORS_ORIGINS="*"
```

### 3. React Frontend (`frontend/.env`)
```env
VITE_API_URL="http://localhost:3000"
```

---

## Local Setup & Startup

### Database & Migrations
```powershell
# Start PostgreSQL (or use docker compose up -d)
cd backend
npm install
npx prisma generate
npx prisma migrate deploy
```

### Start All Services (3 terminals)

**Terminal 1 — Express API (Port 3000):**
```powershell
cd backend
npm run dev
```

**Terminal 2 — Python FastAPI Optimizer (Port 8000):**
```powershell
cd optimizer
.\.venv\Scripts\Activate.ps1
$env:PYTHONPATH = (Get-Location).Path
uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload
```

**Terminal 3 — React Frontend (Port 5173):**
```powershell
cd frontend
npm install
npm run dev -- --host 127.0.0.1
```

---

## Production Builds & Testing

```powershell
# Express API TypeScript build + unit tests
cd backend
npm run build
npx tsx --test tests/guest-parser.test.ts tests/comparison.test.ts tests/validation-export.test.ts

# Frontend TypeScript check + Vite production bundle
cd frontend
npm run build

# Python optimizer test suite
cd optimizer
.\.venv\Scripts\python.exe -m pytest tests -q
```

---

## Health Checks

- **Express API**: `GET /api/health` → `200 OK`
- **Database**: `GET /api/db-health` → `200 OK` (`503` if PostgreSQL is unreachable)
- **Python Optimizer**: `GET /api/health` (on port 8000) → `{"status": "ok"}`

---

## API Reference (Express)

| Method | Endpoint | Purpose |
| :--- | :--- | :--- |
| `GET` | `/api/plans` | List all seating plans with guest & assignment counts |
| `GET` | `/api/plans/template` | Download sample CSV guest template |
| `POST` | `/api/plans/preview-guests` | Parse & validate CSV/XLSX guest upload before import |
| `POST` | `/api/plans` | Create wedding plan (with optional `guest_file`) |
| `DELETE` | `/api/plans/:id` | Delete a non-approved plan |
| `GET` | `/api/workspace/:id` | Load full plan workspace (guests, units, seats, assignments, rules) |
| `POST` | `/api/workspace/:id/guests` | Add a guest |
| `PATCH` | `/api/workspace/:id/guests/:guestId` | Update a guest |
| `DELETE` | `/api/workspace/:id/guests/:guestId` | Remove a guest |
| `POST` | `/api/workspace/:id/guests/import` | Import validated CSV/XLSX into an editable plan |
| `PUT` | `/api/workspace/:id/seat-zones` | Set `WARM` / `COLD` seat zones |
| `PUT` | `/api/workspace/:id/seat-accessibility` | Set accessible seats |
| `PUT` | `/api/workspace/:id/venue` | Update venue layout dimensions |
| `POST` | `/api/workspace/:id/separation-rules` | Create a hard group separation rule |
| `DELETE` | `/api/workspace/:id/separation-rules/:ruleId` | Delete a separation rule |
| `POST` | `/api/workspace/:id/validate` | Run pre-optimization and final approval diagnostics |
| `POST` | `/api/workspace/:id/optimize` | Run OR-Tools optimization & return before/after comparison |
| `POST` | `/api/workspace/:id/manual-assignment` | Assign or unassign a guest manually |
| `POST` | `/api/workspace/:id/swap-assignments` | Atomically swap two unlocked guests |
| `PATCH` | `/api/workspace/:id/assignments/:guestId/lock` | Lock or unlock a guest's assignment |
| `POST` | `/api/workspace/:id/approve` | Validate and lock final approved plan |
| `GET` | `/api/workspace/:id/export?view=guest\|table` | Export guest-wise or table-wise CSV |
| `GET` | `/api/workspace/:id/export-xlsx` | Export 3-sheet Excel `.xlsx` workbook |

---

## AWS Deployment Handoff

1. **PostgreSQL (Amazon RDS)**: Provision PostgreSQL 16/17 in a private subnet; run `npx prisma migrate deploy` from CI/CD or a bastion/ECS task.
2. **Python Optimizer (AWS ECS Fargate or App Runner / Lambda Container)**: Containerize `optimizer/` (`uvicorn app.main:app --host 0.0.0.0 --port 8000`) inside the VPC so only the Express API can reach it.
3. **Express API (AWS ECS Fargate / App Runner / EC2)**: Build with `npm run build` and run `npm start`. Set `DATABASE_URL`, `OPTIMIZER_URL`, `CORS_ORIGINS` (your CloudFront/Amplify domain), and `NODE_ENV=production`.
4. **React Frontend (AWS Amplify Hosting or S3 + CloudFront)**: Build `frontend/` with `VITE_API_URL` pointing to the HTTPS Express API domain; deploy `frontend/dist/`.



## 🛠️ Tech Stack

### Frontend
![React](https://img.shields.io/badge/React-20232A?style=for-the-badge&logo=react&logoColor=61DAFB)
![Vite](https://img.shields.io/badge/Vite-646CFF?style=for-the-badge&logo=vite&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=for-the-badge&logo=typescript&logoColor=white)

### Backend
![Node.js](https://img.shields.io/badge/Node.js-339933?style=for-the-badge&logo=nodedotjs&logoColor=white)
![Express.js](https://img.shields.io/badge/Express.js-000000?style=for-the-badge&logo=express&logoColor=white)
![Python](https://img.shields.io/badge/Python-3776AB?style=for-the-badge&logo=python&logoColor=white)

### Database & ORM
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-4169E1?style=for-the-badge&logo=postgresql&logoColor=white)
![Prisma](https://img.shields.io/badge/Prisma-2D3748?style=for-the-badge&logo=prisma&logoColor=white)

### Optimization Engine
![Google OR-Tools](https://img.shields.io/badge/Google_OR--Tools-4285F4?style=for-the-badge&logo=google&logoColor=white)

### Infrastructure & Tools
![Docker](https://img.shields.io/badge/Docker-2496ED?style=for-the-badge&logo=docker&logoColor=white)
![Git](https://img.shields.io/badge/Git-F05032?style=for-the-badge&logo=git&logoColor=white)
![GitHub](https://img.shields.io/badge/GitHub-181717?style=for-the-badge&logo=github&logoColor=white)
