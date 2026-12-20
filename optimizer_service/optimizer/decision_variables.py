from ortools.sat.python import cp_model


def create_decision_variables(model: cp_model.CpModel, guests, seats):
    """
    Create binary assignment variables only for eligible guest-seat pairs.

    x[(guest_id, seat_id)] = 1 if guest is assigned to seat.
    """

    x = {}

    for guest in guests:
        for seat in seats:

            # Never create an assignment variable that violates accessibility.
            if guest.accessibility_required and not seat.is_accessible:
                continue

            var = model.NewBoolVar(
                f"x_g{guest.guest_id}_s{seat.seat_id}"
            )

            x[(guest.guest_id, seat.seat_id)] = var

    return x
