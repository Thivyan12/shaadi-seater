from enum import Enum
from pydantic import BaseModel, Field, ConfigDict


class SeatType(str, Enum):
    WARM = "WARM"
    COLD = "COLD"
    UNKNOWN = "UNKNOWN"


class Seat(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    seat_id: int = Field(..., description="Unique seat ID")

    unit_number: int = Field(
        ...,
        ge=1,
        description="Row or table number"
    )

    seat_number: int = Field(
        ...,
        ge=1,
        description="Seat number within the unit"
    )

    seat_type: SeatType = Field(
        default=SeatType.UNKNOWN,
        description="Temperature classification"
    )

    is_accessible: bool = Field(
        default=False,
        description="Whether the seat is accessible"
    )

    front_rank: int = Field(
        ...,
        ge=0,
        description="Lower value means closer to the front"
    )
