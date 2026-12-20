from ortools.sat.python import cp_model


def add_hard_constraints(model: cp_model.CpModel, guests, seats, x):
    """
    Add mandatory seating constraints.

    1. Every guest receives exactly one seat.
    2. Every seat receives at most one guest.
    3. Accessibility requirements are never violated.
    """

    # Every guest must receive exactly one eligible seat.
    for guest in guests:
        guest_variables = [
            x[(guest.guest_id, seat.seat_id)]
            for seat in seats
            if (guest.guest_id, seat.seat_id) in x
        ]

        if not guest_variables:
            raise ValueError(
                f"No eligible seats available for guest {guest.guest_id}"
            )

        model.Add(sum(guest_variables) == 1)

    # Every seat can accommodate at most one guest.
    for seat in seats:
        seat_variables = [
            x[(guest.guest_id, seat.seat_id)]
            for guest in guests
            if (guest.guest_id, seat.seat_id) in x
        ]

        if seat_variables:
            model.Add(sum(seat_variables) <= 1)
