# Shaadi Seating Solver

### Intelligent Wedding Seating Management & Optimization Platform

Shaadi Seating Solver is an intelligent wedding seating management platform that automates the process of arranging guests across wedding venues while respecting individual preferences, accessibility requirements, family relationships, and seating constraints.

Instead of manually organizing hundreds of guests, the platform uses **Google OR-Tools CP-SAT constraint optimization** to generate feasible seating arrangements, minimize conflicts, and simplify last-minute modifications.

---

## 📑 Table of Contents

- [Live Demo & Screenshots](#-live-demo--screenshots)
- [Features](#-features)
- [Tech Stack](#-tech-stack)
- [System Architecture](#-system-architecture)
- [Installation & Setup](#-installation--setup)
- [Testing & Validation](#-testing--validation)

---

## 1. Live Demo & Screenshots

🚧 **Live Demo:** Coming Soon

### Application Preview

<!-- Add application screenshots here -->

| Dashboard | Wedding Plan Creation |
|:---:|:---:|
| ![Dashboard](screenshots/dashboard.png) | ![Create Plan](screenshots/create-plan.png) |

| Venue Configuration | Seating Arrangement |
|:---:|:---:|
| ![Venue Configuration](screenshots/venue-configuration.png) | ![Seating Arrangement](screenshots/seating-arrangement.png) |

| Guest Management | Optimization Results |
|:---:|:---:|
| ![Guest Management](screenshots/guest-management.png) | ![Optimization Results](screenshots/optimization-results.png) |

---

## 2. Features

### 🎯 Wedding Plan Management
- Create and manage multiple wedding seating plans.
- Configure venue dimensions, tables, rows, and seating capacity.
- Import guest information using CSV and Excel files.
- Validate uploaded guest information before importing.

### 🪑 Intelligent Seating Optimization
- Automatically assign guests to available seats.
- Optimize seating arrangements using Google OR-Tools CP-SAT.
- Consider multiple seating constraints during optimization.
- Preserve existing assignments where possible.
- Validate seating feasibility before generating arrangements.

### 👨‍👩‍👧 Relationship-Based Seating Constraints
- Family grouping: Keep related guests together.
- Group separation: Prevent specified groups from sitting together.
- Different-table constraints: Ensure specified groups occupy different tables.
- Not-adjacent constraints: Prevent specified groups from occupying neighboring positions.

### 🌡️ Warm & Cold Seat Management
- Configure warm and cold seating zones.
- Prioritize warm seats for elderly guests.
- Consider environmental seating preferences during optimization.

### ♿ Accessibility Management
- Identify and configure accessible seats.
- Prioritize accessible seating for guests who require it.
- Incorporate accessibility requirements into the optimization process.

### 🔄 Flexible Seating Management
- Manually assign or move guests between seats.
- Validate manual assignments against seating constraints.
- Lock individual assignments to preserve important seating decisions.
- Swap assignments between unlocked guests.
- Handle late RSVPs and seating modifications.

### 📊 Export & Reporting
- Export guest-wise seating arrangements as CSV.
- Export table-wise seating arrangements as CSV.
- Generate Excel exports.
- Print seating arrangements.

---

## 3. Tech Stack

### Frontend

![React](https://img.shields.io/badge/React-20232A?style=for-the-badge&logo=react&logoColor=61DAFB)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=for-the-badge&logo=typescript&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-646CFF?style=for-the-badge&logo=vite&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-06B6D4?style=for-the-badge&logo=tailwindcss&logoColor=white)

### Backend

![Node.js](https://img.shields.io/badge/Node.js-339933?style=for-the-badge&logo=nodedotjs&logoColor=white)
![Express.js](https://img.shields.io/badge/Express.js-000000?style=for-the-badge&logo=express&logoColor=white)
![Python](https://img.shields.io/badge/Python-3776AB?style=for-the-badge&logo=python&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-009688?style=for-the-badge&logo=fastapi&logoColor=white)

### Database & ORM

![PostgreSQL](https://img.shields.io/badge/PostgreSQL-4169E1?style=for-the-badge&logo=postgresql&logoColor=white)
![Prisma](https://img.shields.io/badge/Prisma-2D3748?style=for-the-badge&logo=prisma&logoColor=white)

### Cloud & Storage

![AWS RDS](https://img.shields.io/badge/AWS_RDS-527FFF?style=for-the-badge&logo=amazonrds&logoColor=white)
![AWS S3](https://img.shields.io/badge/AWS_S3-569A31?style=for-the-badge&logo=amazons3&logoColor=white)

### Optimization Engine

![Google OR-Tools](https://img.shields.io/badge/Google_OR--Tools-4285F4?style=for-the-badge&logo=google&logoColor=white)

### Development & Infrastructure

![Docker](https://img.shields.io/badge/Docker-2496ED?style=for-the-badge&logo=docker&logoColor=white)
![Git](https://img.shields.io/badge/Git-F05032?style=for-the-badge&logo=git&logoColor=white)
![GitHub](https://img.shields.io/badge/GitHub-181717?style=for-the-badge&logo=github&logoColor=white)

---

## 4. System Architecture

The application follows a modular architecture consisting of three independent services and a centralized database.

- **Frontend:** React application responsible for user interactions, venue configuration, guest management, and seating visualization.
- **Backend API:** Express.js handles business logic, validation, database operations, and communication between services.
- **Optimization Service:** Python FastAPI exposes an optimization endpoint powered by Google OR-Tools CP-SAT.
- **Database:** PostgreSQL stores wedding plans, guests, venue configurations, seating assignments, and constraints.

### Architecture Diagram

```mermaid
flowchart LR
    A["Organizer"] --> B["Frontend<br/>React + TypeScript"]

    B <-->|"REST API"| C["Backend<br/>Node.js + Express"]

    C <-->|"Prisma ORM"| D[("PostgreSQL")]

    C -->|"Optimization Request"| E["Optimization Service<br/>Python + FastAPI"]

    E --> F["Google OR-Tools<br/>CP-SAT Solver"]

    F -->|"Optimized Assignments"| C

    C -->|"API Response"| B
```

---

## 5. Installation & Setup

Follow these instructions to run the project locally.

### Prerequisites

Make sure the following tools are installed:

- Node.js and npm
- Python 3.10+
- PostgreSQL 16 or later
- Docker Desktop (optional, for running PostgreSQL)
- Git

### Step 1: Clone the Repository

```bash
git clone https://github.com/Thivyan12/shaadi-seater.git

cd shaadi-seater
```

### Step 2: Configure PostgreSQL

You can use an existing PostgreSQL installation or start a database using Docker Compose.

```bash
docker compose up -d
```

This starts a PostgreSQL container on port `5432`.

### Step 3: Configure the Backend

Navigate to the backend directory.

```bash
cd backend

npm install
```

Create a `.env` file inside the `backend` directory.

```env
DATABASE_URL="postgresql://shaadi:YOUR_PASSWORD@localhost:5432/shaadi_seating_solver?schema=public"

PORT=3000

OPTIMIZER_URL="http://127.0.0.1:8000"

CORS_ORIGINS="http://localhost:5173,http://127.0.0.1:5173"

NODE_ENV="development"
```

Generate Prisma Client and apply database migrations.

```bash
npx prisma generate

npx prisma migrate deploy
```

Start the backend server.

```bash
npm run dev
```

Backend API:

```text
http://localhost:3000
```

### Step 4: Configure the Optimization Service

Open another terminal and navigate to the optimizer directory.

```bash
cd optimizer
```

Create and activate a Python virtual environment.

**Windows:**

```powershell
python -m venv .venv

.\.venv\Scripts\Activate.ps1
```

**Linux / macOS:**

```bash
python -m venv .venv

source .venv/bin/activate
```

Install the dependencies.

```bash
pip install -r requirements.txt
```

Create an `.env` file inside the optimizer directory.

```env
HOST=127.0.0.1
PORT=8000
CORS_ORIGINS=*
```

**Windows PowerShell:**

```powershell
$env:PYTHONPATH = (Get-Location).Path

uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload
```

Optimization service:

```text
http://localhost:8000
```

### Step 5: Configure the Frontend

Open another terminal and navigate to the frontend directory.

```bash
cd frontend

npm install
```

Create a `.env` file inside the frontend directory.

```env
VITE_API_URL=http://localhost:3000
```

Start the frontend development server.

```bash
npm run dev -- --host 127.0.0.1
```

Frontend application:

```text
http://localhost:5173
```

### Step 6: Verify the Application

Check the following health endpoints:

| Service | Endpoint |
|---|---|
| Backend API | `http://localhost:3000/api/health` |
| Database | `http://localhost:3000/api/db-health` |
| Optimization Service | `http://localhost:8000/api/health` |

---

## 6. Testing & Validation

The project includes tests for backend functionality, optimization logic, and frontend build validation.

### Backend Tests

```bash
cd backend

npm run build

npx tsx --test tests/guest-parser.test.ts tests/comparison.test.ts tests/validation-export.test.ts
```

### Optimization Service Tests

```bash
cd optimizer

python -m pytest tests -q
```

### Frontend Build

```bash
cd frontend

npm run build
```
