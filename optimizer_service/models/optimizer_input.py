from typing import List, Optional
from enum import Enum

from pydantic import (
    BaseModel,
    Field,
    ConfigDict,
    model_validator
)

from models.guest import Guest
from models.seat import Seat


class ArrangementType(str, Enum):
    ROW = "ROW"
    TABLE = "TABLE"


class SeparationRule(BaseModel):
    """
    Defines two groups that must be seated apart.
    """

    model_config = ConfigDict(from_attributes=True)

    g1_id: str = Field(
        ...,
        min_length=1,
        description="First group ID"
    )

    g2_id: str = Field(
        ...,
        min_length=1,
        description="Second group ID"
    )


class OptimizerInput(BaseModel):
    """
    Input configuration for the seating optimizer.
    """

    model_config = ConfigDict(from_attributes=True)

    arrangement_type: ArrangementType

    guests: List[Guest] = Field(
        ...,
        min_length=1
    )

    seats: List[Seat] = Field(
        ...,
        min_length=1
    )

    separation_rules: List[SeparationRule] = Field(
        default_factory=list
    )

    default_separation_distance: Optional[int] = Field(
        default=None,
        ge=1,
        description="Minimum separation distance between specified groups"
    )

    @model_validator(mode="after")
    def validate_input(self):

        # -----------------------------------------------------
        # 1. Validate unique guest IDs
        # -----------------------------------------------------

        guest_ids = [
            guest.guest_id
            for guest in self.guests
        ]

        if len(guest_ids) != len(set(guest_ids)):
            raise ValueError("Duplicate guest IDs found")

        # -----------------------------------------------------
        # 2. Validate unique seat IDs
        # -----------------------------------------------------

        seat_ids = [
            seat.seat_id
            for seat in self.seats
        ]

        if len(seat_ids) != len(set(seat_ids)):
            raise ValueError("Duplicate seat IDs found")

        # -----------------------------------------------------
        # 3. Validate seating capacity
        # -----------------------------------------------------

        if len(self.seats) < len(self.guests):
            raise ValueError(
                "Insufficient seating capacity: "
                "number of seats must be greater than or equal "
                "to number of guests"
            )

        # -----------------------------------------------------
        # 4. Validate group IDs
        # -----------------------------------------------------

        group_ids = {
            guest.group_id
            for guest in self.guests
        }

        # -----------------------------------------------------
        # 5. Validate separation rules
        # -----------------------------------------------------

        seen_pairs = set()

        for rule in self.separation_rules:

            if rule.g1_id == rule.g2_id:
                raise ValueError(
                    f"Group '{rule.g1_id}' cannot be separated "
                    "from itself"
                )

            if rule.g1_id not in group_ids:
                raise ValueError(
                    f"Unknown group ID in separation rule: "
                    f"{rule.g1_id}"
                )

            if rule.g2_id not in group_ids:
                raise ValueError(
                    f"Unknown group ID in separation rule: "
                    f"{rule.g2_id}"
                )

            # Treat A-B and B-A as the same separation rule.
            pair = tuple(sorted((rule.g1_id, rule.g2_id)))

            if pair in seen_pairs:
                raise ValueError(
                    f"Duplicate separation rule found: "
                    f"{rule.g1_id} and {rule.g2_id}"
                )

            seen_pairs.add(pair)

        return self
