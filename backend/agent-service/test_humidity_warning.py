from app.mcp.tools import add_humidity_warning


def test_high_humidity_is_not_called_favourable():
    out = add_humidity_warning({"humidity_percent": 94, "recommendation": "Không mưa, có thể phun."})
    assert "Độ ẩm cao 94%" in out["recommendation"]
    assert "Không được nói thời tiết thuận lợi" in out["recommendation"]
    assert out["disease_pressure"] == "HIGH_HUMIDITY"


def test_normal_humidity_untouched():
    data = {"humidity_percent": 70, "recommendation": "Không mưa."}
    assert add_humidity_warning(dict(data)) == data
