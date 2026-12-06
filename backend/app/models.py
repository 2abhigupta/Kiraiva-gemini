from datetime import date, time
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_serializer, model_validator

Language = Literal["hinglish", "hi", "bn", "en"]
Reason = Literal["out_of_stock", "never_carried"]
PromiseStatus = Literal["pending", "tentative", "reserved", "fulfilled", "cancelled"]
PromiseGroup = Literal["due_today", "upcoming", "overdue", "completed"]
Timeframe = Literal["all", "today", "week", "month"]
Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
Unit = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=30)]
Quantity = Annotated[float, Field(gt=0, le=1_000_000, allow_inf_nan=False)]
Clock = Annotated[time, Field(strict=False)]


class InputModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class DemandIntent(InputModel):
    type: Literal["unmet_demand"]
    product_name: Name
    reason: Reason = "out_of_stock"
    customer_count: int = Field(default=1, ge=1, le=1_000_000)
    requested_quantity: Quantity | None = None
    requested_unit: Unit | None = None
    substitute_accepted: Name | None = None
    missed_count: int | None = Field(default=None, ge=0)
    occurred_on: date | None = None

    @model_validator(mode="after")
    def validate_missed_count(self):
        if self.missed_count is not None and self.missed_count > self.customer_count:
            raise ValueError("Missed count cannot exceed customer count")
        return self


class PromiseIntent(InputModel):
    type: Literal["customer_promise"]
    product_name: Name
    customer_name: Name
    quantity: Quantity | None = None
    unit: Unit | None = None
    due_date: date | None = None
    due_time: Clock | None = None
    suggested_reminder_time: Clock = time(7)
    reminder_time: Clock | None = None
    status: PromiseStatus = "pending"

    @field_serializer("due_time", "suggested_reminder_time", "reminder_time")
    def serialize_clock(self, value: time | None):
        return value.strftime("%H:%M") if value else None


Intent = Annotated[DemandIntent | PromiseIntent, Field(discriminator="type")]


class NoteContent(InputModel):
    transcript: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=6000)]
    language: Language


class ExtractNote(NoteContent):
    client_note_id: Name


class TranscribeAudio(InputModel):
    audio_base64: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=6_990_508)]
    mime_type: Annotated[str, StringConstraints(strip_whitespace=True, min_length=3, max_length=100)] = "audio/webm"
    language: Language = "hinglish"


class EditNote(NoteContent):
    intents: list[Intent] = Field(max_length=100)


class CommitNote(EditNote):
    client_note_id: Name
    approval_id: Name | None = None
    owner_added: list[Annotated[int, Field(ge=0, le=99)]] = Field(default_factory=list, max_length=100)


class PromisePatch(InputModel):
    status: PromiseStatus | None = None
    due_date: date | None = None
    reminder_time: Clock | None = None
    quantity: Quantity | None = None
    unit: Unit | None = None

    @model_validator(mode="after")
    def validate_status(self):
        if "status" in self.model_fields_set and self.status is None:
            raise ValueError("Status cannot be cleared")
        return self

    @field_serializer("reminder_time")
    def serialize_clock(self, value: time | None):
        return value.strftime("%H:%M") if value else None


class RestockPatch(InputModel):
    order_quantity: Quantity | None = None
    order_unit: Unit | None = None
    selected: bool | None = None

    @model_validator(mode="after")
    def validate_selected(self):
        if "selected" in self.model_fields_set and self.selected is None:
            raise ValueError("Selection cannot be cleared")
        return self


class ConfirmOrder(InputModel):
    item_ids: list[int] | None = Field(default=None, max_length=100)
