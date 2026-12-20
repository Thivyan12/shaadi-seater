from ortools.sat.python import cp_model

from config import Config

from optimizer.decision_variables import create_decision_variables
from optimizer.hard_constraints import add_hard_constraints
from optimizer.separation import add_separation_constraints
from optimizer.objective_functions import build_objective_stages
from optimizer.result_validator import validate_result

def get_enum_value(value):
    """
    Convert enum values to strings when necessary.
    """
    return value.value if hasattr(value, "value") else value


def create_solver():
    """
    Create and configure a CP-SAT solver.
    """

    solver = cp_model.CpSolver()

    solver.parameters.max_time_in_seconds = (
        Config.SOLVER_TIME_LIMIT_SECS
    )

    solver.parameters.num_search_workers = getattr(
        Config,
        "NUM_SEARCH_WORKERS",
        8
    )

    return solver


def get_status_name(status):
    """
    Convert CP-SAT status into an application-friendly status.
    """

    if status == cp_model.OPTIMAL:
        return "OPTIMAL"

    if status == cp_model.FEASIBLE:
        return "FEASIBLE"

    if status == cp_model.INFEASIBLE:
        return "INFEASIBLE"

    if status == cp_model.MODEL_INVALID:
        return "MODEL_INVALID"

    return "UNKNOWN"


def extract_assignments(solver, guests, seats, x):
    """
    Extract guest-to-seat assignments from a valid solution.
    """

    assignments = []

    for guest in guests:

        assigned_seat = None

        for seat in seats:

            key = (guest.guest_id, seat.seat_id)

            if key not in x:
                continue

            if solver.Value(x[key]) == 1:

                assigned_seat = seat.seat_id
                break

        if assigned_seat is None:
            raise RuntimeError(
                f"No seat assignment found for guest {guest.guest_id}"
            )

        assignments.append({
            "guest_id": guest.guest_id,
            "seat_id": assigned_seat
        })

    return assignments


def calculate_warm_summary(guests, seats, assignments):
    """
    Calculate warm-seat fulfillment statistics.
    """

    warm_required = [
        guest.guest_id
        for guest in guests
        if guest.warm_seat_requirement
    ]

    seat_type_map = {
        seat.seat_id: get_enum_value(seat.seat_type)
        for seat in seats
    }

    assigned_warm = 0

    for assignment in assignments:

        if assignment["guest_id"] not in warm_required:
            continue

        if seat_type_map.get(assignment["seat_id"]) == "WARM":
            assigned_warm += 1

    return {
        "warm_seat_required": len(warm_required),
        "warm_seat_assigned": assigned_warm,
        "warm_seat_shortfall": len(warm_required) - assigned_warm
    }


def build_model(guests, seats, separation_rules=None, distance=None):
    """
    Build a fresh CP-SAT model.

    Separation constraints are optional.
    """

    model = cp_model.CpModel()

    x = create_decision_variables(
        model,
        guests,
        seats
    )

    add_hard_constraints(
        model,
        guests,
        seats,
        x
    )

    if separation_rules is not None and distance is not None:

        add_separation_constraints(
            model,
            guests,
            seats,
            x,
            separation_rules,
            distance
        )

    return model, x


def optimize_lexicographically(model, solver, guests, seats, x):
    """
    Optimize each objective sequentially.

    An objective is locked only when CP-SAT proves OPTIMAL.

    If an objective returns FEASIBLE, optimization stops because
    its optimal value has not been proven.

    The latest valid solution is retained.
    """

    stages = build_objective_stages(
        model,
        guests,
        seats,
        x
    )

    best_assignments = None
    completed_objectives = []

    for stage in stages:

        expression = stage["expression"]
        objective_name = stage["name"]

        # Skip objectives that cannot improve the solution.
        if isinstance(expression, (int, float)) and expression == 0:
            continue

        model.Maximize(expression)

        result = solver.Solve(model)

        status_name = get_status_name(result)

        if result == cp_model.OPTIMAL:

            objective_value = solver.Value(expression)

            best_assignments = extract_assignments(
                solver,
                guests,
                seats,
                x
            )

            completed_objectives.append({
                "name": objective_name,
                "value": objective_value
            })

            # Lock this objective's optimal value.
            model.Add(expression == objective_value)

        elif result == cp_model.FEASIBLE:

            # Valid seating exists, but this objective's optimum
            # has not been proven.
            best_assignments = extract_assignments(
                solver,
                guests,
                seats,
                x
            )

            return {
                "status": "FEASIBLE",
                "assignments": best_assignments,
                "completed_objectives": completed_objectives,
                "unfinished_objective": objective_name
            }

        else:

            # UNKNOWN or MODEL_INVALID.
            # Keep the last previously established valid solution.
            if best_assignments is not None:

                return {
                    "status": "FEASIBLE",
                    "assignments": best_assignments,
                    "completed_objectives": completed_objectives,
                    "unfinished_objective": objective_name,
                    "optimization_status": status_name
                }

            return {
                "status": status_name,
                "assignments": None,
                "completed_objectives": completed_objectives,
                "unfinished_objective": objective_name
            }

    return {
        "status": "OPTIMAL",
        "assignments": best_assignments,
        "completed_objectives": completed_objectives,
        "unfinished_objective": None
    }


def solve_seating(input_data):
    """
    Main seating optimization entry point.

    Workflow:

    1. Validate basic capacity.
    2. Check baseline feasibility without separation.
    3. Retry separation distances from requested distance to 1.
    4. Perform lexicographic optimization.
    5. Return assignments and optimization summary.
    """

    guests = input_data.guests
    seats = input_data.seats
    separation_rules = input_data.separation_rules

    num_guests = len(guests)
    num_seats = len(seats)

    # ---------------------------------------------------------
    # 1. Basic capacity validation
    # ---------------------------------------------------------

    if num_seats < num_guests:

        return {
            "status": "INFEASIBLE",
            "reason": "Not enough seats for all guests"
        }

    required_accessible = sum(
        guest.accessibility_required
        for guest in guests
    )

    available_accessible = sum(
        seat.is_accessible
        for seat in seats
    )

    if required_accessible > available_accessible:

        return {
            "status": "INFEASIBLE",
            "reason": (
                "Not enough accessible seats for "
                "guests requiring accessibility"
            )
        }

    # ---------------------------------------------------------
    # 2. Determine requested separation distance
    # ---------------------------------------------------------

    requested_distance = (
        input_data.default_separation_distance
        if input_data.default_separation_distance is not None
        else Config.DEFAULT_SEPARATION_DISTANCE
    )

    if requested_distance < 1:

        return {
            "status": "MODEL_INVALID",
            "reason": "Separation distance must be at least 1"
        }

    # ---------------------------------------------------------
    # 3. Check baseline feasibility without separation
    # ---------------------------------------------------------

    baseline_model, baseline_x = build_model(
        guests,
        seats
    )

    solver = create_solver()

    baseline_result = solver.Solve(baseline_model)

    baseline_status = get_status_name(baseline_result)

    if baseline_result == cp_model.INFEASIBLE:

        return {
            "status": "INFEASIBLE",
            "reason": (
                "The seating problem is infeasible even "
                "without separation constraints"
            )
        }

    if baseline_result not in (
        cp_model.OPTIMAL,
        cp_model.FEASIBLE
    ):

        return {
            "status": baseline_status,
            "reason": (
                "Could not establish baseline seating feasibility"
            )
        }

    # ---------------------------------------------------------
    # 4. Retry separation distances
    # ---------------------------------------------------------

    for distance in range(requested_distance, 0, -1):

        model, x = build_model(
            guests,
            seats,
            separation_rules,
            distance
        )

        # First check whether this separation distance is feasible.
        feasibility_solver = create_solver()

        feasibility_result = feasibility_solver.Solve(model)

        if feasibility_result == cp_model.INFEASIBLE:
            continue

        if feasibility_result not in (
            cp_model.OPTIMAL,
            cp_model.FEASIBLE
        ):

            return {
                "status": get_status_name(feasibility_result),
                "reason": (
                    "Could not determine feasibility at "
                    f"separation distance {distance}"
                ),
                "separation_distance_used": None
            }

        # -----------------------------------------------------
        # 5. Lexicographic optimization
        # -----------------------------------------------------

        optimization_solver = create_solver()

        optimization_result = optimize_lexicographically(
            model,
            optimization_solver,
            guests,
            seats,
            x
        )

        if optimization_result["assignments"] is None:

            return {
                "status": optimization_result["status"],
                "reason": (
                    "A feasible seating arrangement was found, "
                    "but optimization could not produce a "
                    "usable solution"
                ),
                "separation_distance_used": distance
            }

        assignments = optimization_result["assignments"]

        validation = validate_result(
                        guests=guests,
                        seats=seats,
                        assignments=assignments,
                        separation_rules=separation_rules,
                        separation_distance=distance
                    )

        if not validation["valid"]:
            return {
                "status": "VALIDATION_FAILED",
                "assignments": None,
                "validation_errors": validation["errors"],
                "separation_distance_used": distance
            }

        warm_summary = calculate_warm_summary(
            guests,
            seats,
            assignments
        )

        return {
            "status": optimization_result["status"],

            "assignments": assignments,

            "requested_separation_distance": requested_distance,

            "separation_distance_used": distance,

            "completed_objectives": (
                optimization_result["completed_objectives"]
            ),

            "unfinished_objective": (
                optimization_result["unfinished_objective"]
            ),

            **warm_summary
        }

    # ---------------------------------------------------------
    # 6. No valid separation arrangement
    # ---------------------------------------------------------

    return {
        "status": "INFEASIBLE",
        "reason": (
            "No valid seating arrangement exists even "
            "at the minimum separation distance of 1"
        ),
        "requested_separation_distance": requested_distance,
        "separation_distance_used": None
    }
