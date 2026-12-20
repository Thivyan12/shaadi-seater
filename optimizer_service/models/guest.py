from enum import Enum
from pydantic import BaseModel, Field, ConfigDict


class Priority(str, Enum):
    HIGH = "HIGH"
    MEDIUM = "MEDIUM"


class Guest(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    guest_id: int = Field(..., description="Unique guest ID")
    group_id: str = Field(..., description="Family or group identifier")
    age: int = Field(..., ge=0, le=120, description="Guest age")

    priority: Priority = Field(
        default=Priority.MEDIUM,
        description="Guest seating priority"
    )

    accessibility_required: bool = False

    warm_seat_requirement: bool = False
