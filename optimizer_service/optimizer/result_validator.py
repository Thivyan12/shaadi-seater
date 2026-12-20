def validate_result(
    guests,
    seats,
    assignments,
    separation_rules,
    separation_distance
):
    """
    Independently validate the generated seating arrangement.

    Returns:
        {
            "valid": bool,
            "errors": []
        }
    """

    errors = []

    guest_map = {
        guest.guest_id: guest
        for guest in guests
    }

    seat_map = {
        seat.seat_id: seat
        for seat in seats
    }

    # -------------------------------------------------
    # 1. Check assignment count
    # -------------------------------------------------

    if len(assignments) != len(guests):
        errors.append(
            "Every guest must have exactly one assignment."
        )

    assigned_guest_ids = [
        item["guest_id"]
        for item in assignments
    ]

    assigned_seat_ids = [
        item["seat_id"]
        for item in assignments
    ]

    # -------------------------------------------------
    # 2. Check duplicate guest assignments
    # -------------------------------------------------

    if len(assigned_guest_ids) != len(set(assigned_guest_ids)):
        errors.append(
            "A guest has been assigned more than once."
        )

    # -------------------------------------------------
    # 3. Check duplicate seat assignments
    # -------------------------------------------------

    if len(assigned_seat_ids) != len(set(assigned_seat_ids)):
        errors.append(
            "A seat has been assigned to multiple guests."
        )

    # -------------------------------------------------
    # 4. Check guest and seat references
    # -------------------------------------------------

    guest_to_unit = {}
    group_to_units = {}

    for assignment in assignments:

        guest_id = assignment["guest_id"]
        seat_id = assignment["seat_id"]

        if guest_id not in guest_map:
            errors.append(
                f"Unknown guest ID: {guest_id}"
            )
            continue

        if seat_id not in seat_map:
            errors.append(
                f"Unknown seat ID: {seat_id}"
            )
            continue

        guest = guest_map[guest_id]
        seat = seat_map[seat_id]

        # -------------------------------------------------
        # 5. Accessibility validation
        # -------------------------------------------------

        if guest.accessibility_required and not seat.is_accessible:
            errors.append(
                f"Guest {guest_id} requires an accessible seat."
            )

        guest_to_unit[guest_id] = seat.unit_number

        group_to_units.setdefault(
            guest.group_id, set()
        ).add(seat.unit_number)

    # -------------------------------------------------
    # 6. Check explicit separation rules
    # -------------------------------------------------

    for rule in separation_rules:

        g1 = rule.g1_id
        g2 = rule.g2_id

        if g1 not in group_to_units or g2 not in group_to_units:
            errors.append(
                f"Cannot validate separation rule ({g1}, {g2}): "
                "one or both groups have no assignments."
            )
            continue

        for unit1 in group_to_units[g1]:

            for unit2 in group_to_units[g2]:

                actual_distance = abs(unit1 - unit2)

                if actual_distance < separation_distance:

                    errors.append(
                        f"Separation violation between groups "
                        f"{g1} and {g2}: units {unit1} and {unit2} "
                        f"are only {actual_distance} apart; "
                        f"required distance is {separation_distance}."
                    )

    return {
        "valid": len(errors) == 0,
        "errors": errors
    }


### Usage
