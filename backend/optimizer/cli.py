"""Standalone JSON stdin/stdout CLI for the embedded Shaadi seating optimizer.

Uses only the Python standard library when running with the default pure-Python
backend (`SEATING_OPTIMIZER_BACKEND=python`). Optionally supports OR-Tools on
Linux when `ortools` is installed and `SEATING_OPTIMIZER_BACKEND=ortools` or
`auto` is configured.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from typing import Any

# Ensure `backend/` (parent of `optimizer/`) is importable regardless of cwd.
_BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if _BACKEND_DIR not in sys.path:
    sys.path.insert(0, _BACKEND_DIR)

from optimizer.base import check_feasibility_detailed  # noqa: E402
from optimizer.solver import get_optimizer, optimize  # noqa: E402


def run_optimize(payload: dict[str, Any]) -> dict[str, Any]:
    """Validate hard constraints and run the seating optimizer on a JSON payload."""
    guests = payload.get("guests") or []
    seats = payload.get("seats") or []
    constraints = payload.get("constraints") or []
    separated_groups = payload.get("separated_groups") or []
    locked_unit_groups = payload.get("locked_unit_groups") or {}
    previous = payload.get("previous") or {}
    tables = payload.get("tables") or None

    raw_time_limit = payload.get("time_limit", 20)
    try:
        time_limit = max(1, min(120, int(raw_time_limit)))
    except (TypeError, ValueError):
        time_limit = 20

    errors, suggestions, conflicts = check_feasibility_detailed(
        guests,
        seats,
        constraints,
        separated_groups=separated_groups,
        locked_unit_groups=locked_unit_groups,
    )
    if errors:
        return {
            "status": "INFEASIBLE",
            "errors": errors,
            "reasons": errors,
            "suggestions": suggestions,
            "conflicts": conflicts,
            "assignments": [],
        }

    return optimize(
        guests,
        seats,
        constraints,
        previous,
        time_limit,
        tables=tables,
        separated_groups=separated_groups,
        locked_unit_groups=locked_unit_groups,
    )


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Shaadi embedded seating optimizer CLI")
    parser.add_argument(
        "--health",
        action="store_true",
        help="Verify the optimizer can be imported and initialized, then exit.",
    )
    args = parser.parse_args(argv)

    try:
        if args.health:
            solver = get_optimizer()
            sys.stdout.write(json.dumps({"status": "ok", "backend": solver.name}) + "\n")
            return 0

        raw = sys.stdin.read()
        if not raw.strip():
            raise ValueError("Optimizer CLI received empty stdin payload.")
        payload = json.loads(raw)
        if not isinstance(payload, dict):
            raise ValueError("Optimizer payload must be a JSON object.")

        result = run_optimize(payload)
        sys.stdout.write(json.dumps(result) + "\n")
        return 0
    except Exception as exc:  # pragma: no cover - surfaced to Node runner via stderr
        sys.stderr.write(json.dumps({"error": str(exc)}) + "\n")
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
