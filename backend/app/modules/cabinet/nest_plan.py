"""Manual nest saved on a jobcard: positions, turns, edge instructions, and cut-outs."""

from __future__ import annotations

import math

from fastapi import HTTPException
from pydantic import ValidationError

from app.modules.cabinet.schemas import NestPlan

EDGE_SIDES = ("lengthA", "lengthB", "widthA", "widthB")
EDGE_SYMBOLS = ("polish", "arris", "bullnose", "mitre", "join", "saw", "edge", "profile")
CUTOUT_SHAPES = ("rectangle", "square", "circle")
ROTATIONS = (0, 90, 180, 270)


def plan_out(raw) -> NestPlan:
    if not isinstance(raw, dict):
        return NestPlan()
    try:
        return NestPlan.model_validate(raw)
    except ValidationError:
        return NestPlan()


def _mm(value: float | None, message: str) -> float:
    if value is None or not math.isfinite(value) or value < 0 or value > 100000:
        raise HTTPException(400, message)
    return round(float(value), 2)


def _size(value: float | None, message: str) -> float:
    if value is None or not math.isfinite(value) or value <= 0 or value > 100000:
        raise HTTPException(400, message)
    return round(float(value), 2)


def clean_nest_plan(body: NestPlan) -> dict:
    if len(body.panels) > 500:
        raise HTTPException(400, "Too many placed parts")
    panels: dict[str, dict] = {}
    for raw_key, panel in body.panels.items():
        key = raw_key.strip()
        if not key or len(key) > 80:
            raise HTTPException(400, "A placed part is not recognised")
        edges: dict[str, dict] = {}
        for side, edge in (panel.edges or {}).items():
            if side not in EDGE_SIDES:
                raise HTTPException(400, "That edge is not on the part")
            symbol = (edge.symbol or "").strip().lower()
            if symbol not in EDGE_SYMBOLS:
                raise HTTPException(400, "Choose a symbol from the list")
            note = (edge.note or "").strip()
            if not note:
                raise HTTPException(400, "Type what has to happen on this edge")
            if len(note) > 500:
                raise HTTPException(400, "An edge note must be 500 characters or less")
            edges[side] = {"symbol": symbol, "note": note}
        cutouts: list[dict] = []
        for raw in panel.cutouts or []:
            shape = (raw.shape or "").strip().lower()
            if shape not in CUTOUT_SHAPES:
                raise HTTPException(400, "Choose a rectangle, square, or circle")
            if shape == "circle":
                cutouts.append(
                    {
                        "shape": "circle",
                        "x": _mm(raw.x, "Enter the circle center along the length"),
                        "y": _mm(raw.y, "Enter the circle center along the width"),
                        "radius": _size(raw.radius, "Enter the circle radius"),
                    }
                )
            else:
                length = _size(raw.length, "Enter the cut-out length")
                width = length if shape == "square" else _size(raw.width, "Enter the cut-out width")
                cutouts.append(
                    {
                        "shape": shape,
                        "length": length,
                        "width": width,
                        "x": _mm(raw.x, "A cut-out spacing is not on the part"),
                        "y": _mm(raw.y, "A cut-out spacing is not on the part"),
                    }
                )
        if len(cutouts) > 3:
            raise HTTPException(400, "A part can have 3 cut-outs")
        item: dict = {"edges": edges}
        if cutouts:
            item["cutouts"] = cutouts
        if panel.x is not None or panel.y is not None:
            if panel.x is None or panel.y is None or not math.isfinite(panel.x) or not math.isfinite(panel.y):
                raise HTTPException(400, "A part position is not valid")
            if abs(panel.x) > 100000 or abs(panel.y) > 100000:
                raise HTTPException(400, "A part position is not valid")
            item["x"] = round(float(panel.x), 2)
            item["y"] = round(float(panel.y), 2)
        if panel.rotation is not None:
            rotation = int(panel.rotation)
            if rotation not in ROTATIONS:
                raise HTTPException(400, "Turn a part by 90 degrees")
            item["rotation"] = rotation
        panels[key] = item
    return {"panels": panels}
