# Merge notes — v3 is the active application

This package uses the v3 architecture as its single active runtime:

- `frontend/`: React + Vite multi-step workflow
- `backend/`: Express + Prisma + PostgreSQL API
- `optimizer_service/`: stateless FastAPI + OR-Tools optimizer
- `sample_data/`: CSV template and sample guest list

The previous integrated project's FastAPI optimizer and its 13-test suite are retained under
`legacy_reference/backend/` for reference only. They are **not** part of the active runtime
and are not wired into the v3 Express API. Do not run both backend implementations on the
same port or merge their Prisma schemas.

## Important verification boundary

The v3 development package's own status report says the frontend and optimizer flow were
tested in its build sandbox, but Prisma/PostgreSQL-backed routes were not verified there.
The old project's 13 passing tests validate its legacy FastAPI service, not the v3 service.
Therefore this is a consolidated integration candidate, not a certified production release.

## Safe replacement

1. Keep your current `shaadi-seating-solver` folder and backup unchanged.
2. Extract this ZIP into a new folder, e.g. `shaadi-seating-solver-merged`.
3. Follow the root `README.md` for the v3 local setup.
4. Verify Prisma generation/migration and run the full browser workflow before replacing
   the current folder.
5. Do not copy the old `api-server/` into this project. The active API is `backend/`.
