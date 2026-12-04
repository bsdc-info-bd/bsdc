"""
Undal Worker #9: advanced-brain-ai.api.bsdc.info.bd (Cloudflare Python Worker)
Exposes dynamic rider fare/surge calculation and zone demand heatmap forecasting.
"""
import json
from js import Response
from pricing_engine import FareRequest, compute_dynamic_rider_fare, forecast_zone_heatmap


def _json_response(data, status=200):
    return Response.new(
        json.dumps(data),
        status=status,
        headers={"Content-Type": "application/json", "Access-Control-Allow-Origin": "*"},
    )


async def on_fetch(request, env):
    url = request.url
    if url.endswith("/health"):
        return _json_response({"service": "bsdc-advanced-brain-ai", "runtime": "python-pyodide", "status": "ok"})

    if url.endswith("/v1/ai/fare") and request.method == "POST":
        try:
            body = json.loads(await request.text())
            req = FareRequest(
                vehicle_type=body["vehicle_type"],
                base_fare_paisa=int(body["base_fare_paisa"]),
                per_km_paisa=int(body["per_km_paisa"]),
                travel_distance_km=float(body["travel_distance_km"]),
                traffic_delay_minutes=float(body.get("traffic_delay_minutes", 0)),
                traffic_step_paisa=int(body.get("traffic_step_paisa", 500)),
                active_orders_in_zone=int(body["active_orders_in_zone"]),
                active_riders_in_zone=int(body["active_riders_in_zone"]),
                weather_condition=body.get("weather_condition", "clear"),
                is_batched_secondary=bool(body.get("is_batched_secondary", False)),
            )
            return _json_response(compute_dynamic_rider_fare(req))
        except ValueError as exc:
            return _json_response({"error": str(exc)}, status=400)

    if url.endswith("/v1/ai/heatmap") and request.method == "POST":
        body = json.loads(await request.text())
        return _json_response({"heatmap": forecast_zone_heatmap(body.get("zones", []))})

    return _json_response({"error": "Not Found"}, status=404)
