"""
Undal AI Engine #2: Dynamic Rider Fare, Surge Optimization & Demand Heatmap Engine.
Uses exact Decimal ROUND_HALF_UP arithmetic in integer paisa (100 paisa = 1.00 BDT).
"""
from dataclasses import dataclass
from decimal import Decimal, ROUND_HALF_UP
from typing import Dict, List

BICYCLE_MAX_RADIUS_KM = 4.0
BATCH_BUNDLE_BONUS_PAISA = 1000  # +10.00 BDT

WEATHER_MULTIPLIERS: Dict[str, Decimal] = {
    "clear": Decimal("1.00"),
    "extreme_heat": Decimal("1.10"),
    "rain": Decimal("1.20"),
    "storm": Decimal("1.40"),
}


def _round_paisa(val: Decimal) -> int:
    return int(val.quantize(Decimal("1"), rounding=ROUND_HALF_UP))


def calculate_sdr(active_riders: int, active_orders: int) -> float:
    if active_orders <= 0:
        return 2.0
    return active_riders / max(1, active_orders)


def calculate_surge_multiplier(sdr: float) -> float:
    if sdr < 0.5:
        return min(2.2, max(1.5, 1.5 + (0.5 - sdr) * 1.4))
    if sdr <= 1.0:
        return 1.2 + (1.0 - sdr) * 0.4
    return 1.0


@dataclass(frozen=True)
class FareRequest:
    vehicle_type: str
    base_fare_paisa: int
    per_km_paisa: int
    travel_distance_km: float
    traffic_delay_minutes: float
    traffic_step_paisa: int
    active_orders_in_zone: int
    active_riders_in_zone: int
    weather_condition: str = "clear"
    is_batched_secondary: bool = False


def compute_dynamic_rider_fare(req: FareRequest) -> Dict[str, object]:
    if req.vehicle_type == "BICYCLE" and req.travel_distance_km > BICYCLE_MAX_RADIUS_KM:
        raise ValueError("BICYCLE_RADIUS_EXCEEDED_4KM")

    sdr = calculate_sdr(req.active_riders_in_zone, req.active_orders_in_zone)
    surge = calculate_surge_multiplier(sdr)
    weather_mult = WEATHER_MULTIPLIERS.get(req.weather_condition, Decimal("1.00"))

    batch_factor = Decimal("0.75") if req.is_batched_secondary else Decimal("1.00")
    base_component = _round_paisa(Decimal(req.base_fare_paisa) * batch_factor * Decimal(str(surge)))
    billable_km = max(Decimal("0"), Decimal(str(req.travel_distance_km)) - Decimal("2.0"))
    distance_component = _round_paisa(billable_km * Decimal(req.per_km_paisa))
    traffic_steps = int(max(0.0, req.traffic_delay_minutes) // 5)
    traffic_component = traffic_steps * req.traffic_step_paisa
    bundle_bonus = BATCH_BUNDLE_BONUS_PAISA if req.is_batched_secondary else 0

    subtotal = Decimal(base_component + distance_component + traffic_component)
    total_fare = _round_paisa(subtotal * weather_mult) + bundle_bonus

    return {
        "sdr": round(sdr, 4),
        "surge_multiplier": round(surge, 4),
        "weather_multiplier": float(weather_mult),
        "base_component_paisa": base_component,
        "distance_component_paisa": distance_component,
        "traffic_component_paisa": traffic_component,
        "bundle_bonus_paisa": bundle_bonus,
        "total_rider_fare_paisa": total_fare,
    }


def forecast_zone_heatmap(zones: List[Dict[str, object]]) -> List[Dict[str, object]]:
    out: List[Dict[str, object]] = []
    for z in zones:
        orders = int(z.get("active_orders", 0))
        riders = int(z.get("active_riders", 0))
        sdr = calculate_sdr(riders, orders)
        surge = calculate_surge_multiplier(sdr)
        heat_level = "CRITICAL" if sdr < 0.5 else "ELEVATED" if sdr <= 1.0 else "BALANCED"
        out.append({
            "zone_id": z.get("zone_id"),
            "sdr": round(sdr, 4),
            "surge_multiplier": round(surge, 4),
            "heat_level": heat_level,
        })
    return out
