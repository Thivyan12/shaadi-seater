# Shaadi Seating Solver - Integration Notes

## Services
- React/Vite frontend: http://localhost:5173
- Express + Prisma API: http://localhost:3000
- Python FastAPI optimizer: http://127.0.0.1:8000
- PostgreSQL database: configured by `backend/.env`

## Windows local startup
Open three PowerShell terminals from the project folder.

Terminal 1 - API:
```powershell
cd backend
npm install
npx prisma generate
npm run dev
```

Terminal 2 - optimizer:
```powershell
cd optimizer
py -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
$env:PYTHONPATH = (Get-Location).Path
uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload
```

Terminal 3 - frontend:
```powershell
cd frontend
npm install
npm run dev -- --host 127.0.0.1
```

Set `OPTIMIZER_URL=http://127.0.0.1:8000` in `backend/.env`.
Keep the existing PostgreSQL `DATABASE_URL` value in that file; do not commit credentials.

## New workspace endpoints
- `GET /api/workspace/:id`
- `POST /api/workspace/:id/guests`
- `PATCH /api/workspace/:id/guests/:guestId`
- `DELETE /api/workspace/:id/guests/:guestId`
- `PUT /api/workspace/:id/seat-zones`
- `POST /api/workspace/:id/manual-assignment`
- `POST /api/workspace/:id/optimize`
- `POST /api/workspace/:id/approve`
- `GET /api/workspace/:id/export`

The Python service exposes a stateless `POST /internal/optimize` endpoint for the Express application. Existing legacy JSON-backed endpoints are retained for compatibility.

## Verification status
- Existing Python optimizer tests: 13 passed in the provided test run.
- Express TypeScript build: passed after the integration changes.
- Frontend TypeScript check: passed; Vite bundling could not be verified in this Linux runtime because the supplied `node_modules` contains Windows-native esbuild binaries. Run `npm install` on Windows before the frontend build.
- Full end-to-end verification against the user's local PostgreSQL database and Windows environment remains to be performed.
