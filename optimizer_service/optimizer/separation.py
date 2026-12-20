from ortools.sat.python import cp_model


def add_separation_constraints(
    model: cp_model.CpModel,
    guests,
    seats,
    x,
    separation_rules,
    distance: int
):
    """
    Enforce minimum separation between explicitly specified groups.

    A group is considered present in a unit if at least one
    member of that group occupies a seat in that unit.

    Every occupied unit of group 1 must be sufficiently
    separated from every occupied unit of group 2.
    """

    if distance < 1:
        raise ValueError("Separation distance must be at least 1")

    guests_by_group = {}

    for guest in guests:
        guests_by_group.setdefault(
            guest.group_id, []
        ).append(guest)

    units = sorted({
        seat.unit_number for seat in seats
    })

    # Canonicalise pairs to avoid duplicate/reversed rules.
    unique_rules = set()

    for rule in separation_rules:

        g1 = rule.g1_id
        g2 = rule.g2_id

        if g1 == g2:
            raise ValueError(
                f"Group {g1} cannot be separated from itself"
            )

        if g1 not in guests_by_group or g2 not in guests_by_group:
            raise ValueError(
                f"Unknown group in separation rule: {g1}, {g2}"
            )

        unique_rules.add(
            tuple(sorted((g1, g2)))
        )

    # Create occupancy variables: group occupies unit or not.
    occupancy = {}

    for group_id, group_guests in guests_by_group.items():

        for unit in units:

            assignment_vars = []

            for guest in group_guests:
                for seat in seats:

                    if seat.unit_number != unit:
                        continue

                    key = (guest.guest_id, seat.seat_id)

                    if key in x:
                        assignment_vars.append(x[key])

            if not assignment_vars:
                continue

            occupied = model.NewBoolVar(
                f"group_{group_id}_unit_{unit}"
            )

            model.Add(sum(assignment_vars) >= occupied)

            model.Add(
                sum(assignment_vars)
                <= len(assignment_vars) * occupied
            )

            occupancy[(group_id, unit)] = occupied

    # Enforce separation between occupied units.
    for g1, g2 in unique_rules:

        for unit1 in units:
            for unit2 in units:

                if abs(unit1 - unit2) < distance:

                    occ1 = occupancy.get((g1, unit1))
                    occ2 = occupancy.get((g2, unit2))

                    if occ1 is not None and occ2 is not None:

                        model.Add(occ1 + occ2 <= 1)
