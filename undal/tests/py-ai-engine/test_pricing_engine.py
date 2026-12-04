import sys
from pathlib import Path
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "workers" / "09-advanced-brain-ai" / "src"))

from pricing_engine import (
    FareRequest,
    calculate_sdr,
    calculate_surge_multiplier,
    compute_dynamic_rider_fare,
    forecast_zone_heatmap,
)


def test_ai_01_to_03_sdr_and_surge_curve():
    assert calculate_sdr(10, 0) == 2.0
    assert calculate_surge_multiplier(2.0) == 1.0
    assert pytest.approx(calculate_surge_multiplier(0.25), abs=1e-5) == 1.85
    assert pytest.approx(calculate_surge_multiplier(0.75), abs=1e-5) == 1.30


def test_ai_04_motorbike_clear_fare():
    res = compute_dynamic_rider_fare(
        FareRequest("MOTORBIKE", 3000, 1200, 5.0, 0, 500, 10, 15, "clear", False)
    )
    assert res["total_rider_fare_paisa"] == 6600


def test_ai_05_bicycle_rain_and_traffic():
    res = compute_dynamic_rider_fare(
        FareRequest("BICYCLE", 2500, 800, 3.5, 10, 500, 5, 10, "rain", False)
    )
    assert res["total_rider_fare_paisa"] == 5640


def test_ai_06_batched_secondary_order():
    res = compute_dynamic_rider_fare(
        FareRequest("MOTORBIKE", 3000, 1200, 2.0, 0, 500, 5, 10, "clear", True)
    )
    assert res["bundle_bonus_paisa"] == 1000
    assert res["total_rider_fare_paisa"] == 3250


def test_ai_07_bicycle_radius_guard_and_heatmap():
    with pytest.raises(ValueError, match="BICYCLE_RADIUS_EXCEEDED_4KM"):
        compute_dynamic_rider_fare(
            FareRequest("BICYCLE", 2500, 800, 4.5, 0, 500, 5, 10, "clear", False)
        )
    hm = forecast_zone_heatmap([{"zone_id": "z1", "active_orders": 20, "active_riders": 5}])
    assert hm[0]["heat_level"] == "CRITICAL"
