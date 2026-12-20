from ortools.sat.python import cp_model


def get_enum_value(value):
    """Support both Enum values and ordinary strings."""
    return value.value if hasattr(value, "value") else value


def add_warm_seating_objectives(
    model: cp_model.CpModel,
    guests,
    seats,
    x
):
    """
    Build separate integer objective expressions for warm seating.

    Lexicographic order:
    1. Accessibility-required guests with warm preference.
    2. HIGH-priority warm-preferring guests.
    3. Age preference among HIGH-priority guests.
    4. MEDIUM-priority warm-preferring guests.
    5. Age preference among MEDIUM-priority guests.

    Only explicitly WARM seats are considered.
    """

    objectives = {
        "accessible_warm": [],
        "high_priority_warm": [],
        "high_priority_age": [],
        "medium_priority_warm": [],
        "medium_priority_age": []
    }

    for guest in guests:

        if not guest.warm_seat_requirement:
            continue

        priority = get_enum_value(guest.priority)

        for seat in seats:

            if get_enum_value(seat.seat_type) != "WARM":
                continue

            # Accessibility must never be compromised.
            if guest.accessibility_required and not seat.is_accessible:
                continue

            key = (guest.guest_id, seat.seat_id)

            # Support filtered decision variables.
            if key not in x:
                continue

            var = x[key]

            if guest.accessibility_required:

                objectives["accessible_warm"].append(var)

            elif priority == "HIGH":

                objectives["high_priority_warm"].append(var)

                # Integer age score; maximised only after HIGH warm count.
                objectives["high_priority_age"].append(
                    guest.age * var
                )

            elif priority == "MEDIUM":

                objectives["medium_priority_warm"].append(var)

                # Integer age score; maximised only after MEDIUM warm count.
                objectives["medium_priority_age"].append(
                    guest.age * var
                )

    return {
        name: sum(expressions)
        for name, expressions in objectives.items()
    }
