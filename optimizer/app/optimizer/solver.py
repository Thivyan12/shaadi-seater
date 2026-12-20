"""Modular seating optimizer facade.

Defaults to the pure-Python optimizer (`PurePythonOptimizer`) so the service runs
without native DLL dependencies on Windows. To use OR-Tools CP-SAT in a
compatible Linux/AWS environment, install `ortools` and set
`SEATING_OPTIMIZER_BACKEND=ortools` (or pass `backend="ortools"`).
"""

from __future__ import annotations

import os
import sys
from typing import Any, Optional

from .base import FAMILY_SPLIT, KEEP_SEAT, NEARBY_TABLE, OptimizerBackend, feasibility
from .ortools_solver import OrToolsOptimizer
from .python_solver import PurePythonOptimizer

__all__ = [
    "FAMILY_SPLIT",
    "KEEP_SEAT",
    "NEARBY_TABLE",
    "OptimizerBackend",
    "OrToolsOptimizer",
    "PurePythonOptimizer",
    "feasibility",
    "get_optimizer",
    "optimize",
]


def get_optimizer(backend: Optional[str] = None) -> OptimizerBackend:
    """Resolve and instantiate the requested optimizer backend."""
    selected = (backend or os.getenv("SEATING_OPTIMIZER_BACKEND", "python")).strip().lower()

    if selected == "python":
        return PurePythonOptimizer()
    if selected == "ortools":
        return OrToolsOptimizer()
    if selected == "auto":
        # Avoid loading native OR-Tools DLLs on Windows where Application Control may block them.
        if sys.platform != "win32" and OrToolsOptimizer.is_available():
            return OrToolsOptimizer()
        return PurePythonOptimizer()

    raise ValueError(
        f"Unknown optimizer backend '{selected}'. Expected 'python', 'ortools', or 'auto'."
    )


def optimize(
    guests: list[dict[str, Any]],
    seats: list[dict[str, Any]],
    constraints: list[Any],
    previous: Optional[dict[str, str]] = None,
    time_limit: int = 20,
    backend: Optional[str] = None,
    tables: Optional[list[dict[str, Any]]] = None,
    separated_groups: Optional[list[Any]] = None,
    locked_unit_groups: Optional[dict[str, list[str]]] = None,
) -> dict[str, Any]:
    """Run seating optimization using the configured modular optimizer backend."""
    solver = get_optimizer(backend)
    return solver.solve(
        guests=guests,
        seats=seats,
        constraints=constraints,
        previous=previous,
        time_limit=time_limit,
        tables=tables,
        separated_groups=separated_groups,
        locked_unit_groups=locked_unit_groups,
    )
