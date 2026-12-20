from ortools.sat.python import cp_model


def get_value(value):
    """
    Support both Python Enum values and ordinary strings.
    """
    return value.value if hasattr(value, "value") else value


def build_objective_stages(model, guests, seats, x):
    """
    Build lexicographic optimization objectives.

    Objective order:

    1. Accessible guests receiving warm seats.
    2. HIGH-priority guests receiving warm seats.
    3. Older HIGH-priority guests receiving warm seats.
    4. MEDIUM-priority guests receiving warm seats.
    5. Older MEDIUM-priority guests receiving warm seats.
    6. HIGH-priority guests sitting with family members.
    7. MEDIUM-priority guests sitting with family members.
    8. HIGH-priority guests receiving front seats.
    9. MEDIUM-priority guests receiving front seats.
    10. Overall family grouping.

    Each objective is optimized and locked before the next one.
    """

    stages = []

    # ---------------------------------------------------------
    # 1. Warm-seat objectives
    # ---------------------------------------------------------

    accessible_warm = []
    high_warm = []
    high_warm_age = []
    medium_warm = []
    medium_warm_age = []

    for guest in guests:

        if not guest.warm_seat_requirement:
            continue

        priority = get_value(guest.priority)

        for seat in seats:

            if get_value(seat.seat_type) != "WARM":
                continue

            # Accessibility-required guests must use accessible seats.
            if guest.accessibility_required and not seat.is_accessible:
                continue

            key = (guest.guest_id, seat.seat_id)

            if key not in x:
                continue

            assignment = x[key]

            if guest.accessibility_required:
                accessible_warm.append(assignment)

            elif priority == "HIGH":
                high_warm.append(assignment)
                high_warm_age.append(guest.age * assignment)

            elif priority == "MEDIUM":
                medium_warm.append(assignment)
                medium_warm_age.append(guest.age * assignment)

    stages.extend([
        {
            "name": "accessible_warm",
            "expression": sum(accessible_warm)
        },
        {
            "name": "high_priority_warm",
            "expression": sum(high_warm)
        },
        {
            "name": "high_priority_warm_age",
            "expression": sum(high_warm_age)
        },
        {
            "name": "medium_priority_warm",
            "expression": sum(medium_warm)
        },
        {
            "name": "medium_priority_warm_age",
            "expression": sum(medium_warm_age)
        }
    ])

    # ---------------------------------------------------------
    # 2. Build guest-unit assignment variables
    # ---------------------------------------------------------

    units = sorted({
        seat.unit_number
        for seat in seats
    })

    seats_by_unit = {}

    for seat in seats:
        seats_by_unit.setdefault(
            seat.unit_number, []
        ).append(seat)

    guest_unit = {}

    for guest in guests:

        for unit in units:

            assignment_vars = []

            for seat in seats_by_unit[unit]:

                key = (guest.guest_id, seat.seat_id)

                if key in x:
                    assignment_vars.append(x[key])

            if not assignment_vars:
                continue

            unit_var = model.NewBoolVar(
                f"guest_{guest.guest_id}_unit_{unit}"
            )

            # A guest occupies exactly one unit.
            model.Add(
                sum(assignment_vars) == unit_var
            )

            guest_unit[(guest.guest_id, unit)] = unit_var

    # ---------------------------------------------------------
    # 3. Group-unit occupancy and grouping objectives
    # ---------------------------------------------------------

    guests_by_group = {}

    for guest in guests:
        guests_by_group.setdefault(
            guest.group_id, []
        ).append(guest)

    high_grouping = []
    medium_grouping = []
    family_grouping = []

    for group_id, members in guests_by_group.items():

        high_members = [
            guest for guest in members
            if get_value(guest.priority) == "HIGH"
        ]

        medium_members = [
            guest for guest in members
            if get_value(guest.priority) == "MEDIUM"
        ]

        for unit in units:

            member_unit_vars = [
                guest_unit[(guest.guest_id, unit)]
                for guest in members
                if (guest.guest_id, unit) in guest_unit
            ]

            if len(member_unit_vars) < 2:
                continue

            member_count = sum(member_unit_vars)

            # -------------------------------------------------
            # Group occupancy
            # -------------------------------------------------

            occupied = model.NewBoolVar(
                f"group_{group_id}_unit_{unit}_occupied"
            )

            model.Add(member_count >= occupied)

            model.Add(
                member_count <= len(member_unit_vars) * occupied
            )

            # -------------------------------------------------
            # Shared-unit indicator
            # -------------------------------------------------

            shared = model.NewBoolVar(
                f"group_{group_id}_unit_{unit}_shared"
            )

            model.Add(
                member_count >= 2
            ).OnlyEnforceIf(shared)

            model.Add(
                member_count <= 1
            ).OnlyEnforceIf(shared.Not())

            # -------------------------------------------------
            # HIGH-priority family grouping
            # -------------------------------------------------

            high_vars = [
                guest_unit[(guest.guest_id, unit)]
                for guest in high_members
                if (guest.guest_id, unit) in guest_unit
            ]

            if high_vars:

                high_count = sum(high_vars)

                shared_high_count = model.NewIntVar(
                    0,
                    len(high_vars),
                    f"group_{group_id}_unit_{unit}_high_shared"
                )

                # shared_high_count = high_count * shared

                model.Add(
                    shared_high_count <= high_count
                )

                model.Add(
                    shared_high_count <= len(high_vars) * shared
                )

                model.Add(
                    shared_high_count >=
                    high_count - len(high_vars) * (1 - shared)
                )

                high_grouping.append(shared_high_count)

            # -------------------------------------------------
            # MEDIUM-priority family grouping
            # -------------------------------------------------

            medium_vars = [
                guest_unit[(guest.guest_id, unit)]
                for guest in medium_members
                if (guest.guest_id, unit) in guest_unit
            ]

            if medium_vars:

                medium_count = sum(medium_vars)

                shared_medium_count = model.NewIntVar(
                    0,
                    len(medium_vars),
                    f"group_{group_id}_unit_{unit}_medium_shared"
                )

                # shared_medium_count = medium_count * shared

                model.Add(
                    shared_medium_count <= medium_count
                )

                model.Add(
                    shared_medium_count <= len(medium_vars) * shared
                )

                model.Add(
                    shared_medium_count >=
                    medium_count - len(medium_vars) * (1 - shared)
                )

                medium_grouping.append(shared_medium_count)

            # -------------------------------------------------
            # Overall family grouping
            # -------------------------------------------------

            # Rewards additional family members sharing a unit.
            family_grouping.append(
                member_count - occupied
            )

    stages.extend([
        {
            "name": "high_priority_grouping",
            "expression": sum(high_grouping)
        },
        {
            "name": "medium_priority_grouping",
            "expression": sum(medium_grouping)
        }
    ])

    # ---------------------------------------------------------
    # 4. Front-seat objectives
    # ---------------------------------------------------------

    max_rank = max(
        (seat.front_rank for seat in seats),
        default=0
    )

    high_front = []
    medium_front = []

    for guest in guests:

        priority = get_value(guest.priority)

        for seat in seats:

            key = (guest.guest_id, seat.seat_id)

            if key not in x:
                continue

            front_score = max_rank - seat.front_rank

            if front_score <= 0:
                continue

            if priority == "HIGH":
                high_front.append(
                    front_score * x[key]
                )

            elif priority == "MEDIUM":
                medium_front.append(
                    front_score * x[key]
                )

    stages.extend([
        {
            "name": "high_priority_front",
            "expression": sum(high_front)
        },
        {
            "name": "medium_priority_front",
            "expression": sum(medium_front)
        },
        {
            "name": "family_grouping",
            "expression": sum(family_grouping)
        }
    ])

    return stages
