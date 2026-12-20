"""Local optimizer service. Run: uvicorn main:app --port 8000. No database access (per spec)."""
from fastapi import FastAPI
from fastapi.responses import JSONResponse
from models.optimizer_input import OptimizerInput
from optimizer.solver import solve_seating

app = FastAPI(title="Shaadi Optimizer")

@app.get("/health")
def health(): return {"status": "ok"}

@app.post("/optimize")
def optimize(payload: OptimizerInput):
    try:
        return solve_seating(payload)
    except Exception as e:  # adapter treats non-2xx as optimizer failure (502)
        return JSONResponse(status_code=500, content={"status": "MODEL_INVALID", "reason": str(e)})
