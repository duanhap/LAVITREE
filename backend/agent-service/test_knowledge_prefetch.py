"""Tra sổ tay trước lượt Gemini đầu (AGENT_PREFETCH_KNOWLEDGE): bớt một lượt gọi, không nới chốt an toàn nào."""
import tempfile
from unittest.mock import patch

import pytest

_DIR = tempfile.mkdtemp(prefix="lavitree_prefetch_")
TEST_ENV = {
    "AGENT_DATA_DIR": _DIR,
    "RAG_DATA_DIR": _DIR,
    "TRACE_EXPORT_DIR": _DIR,
    "INTERNAL_API_SECRET": "test_prefetch_internal_secret_32chars",
    "JWT_SECRET_KEY": "test-prefetch-jwt-secret-key-at-least-32-chars",
    "AGENT_DB_URL": None,
    "PERSISTENT_MEMORY_ENABLED": "false",
    "AGENT_RESPONSE_CACHE_ENABLED": "false",
    "AGENT_REAL_STREAMING": "true",
    "AGENT_PREFETCH_KNOWLEDGE": "true",
    "RAG_ALLOW_CSV_FALLBACK": "1",
    "TRANSFORMERS_OFFLINE": "1",
    "HF_HUB_OFFLINE": "1",
}

from app.agent.gemini_client import GeminiAgentClient
from app.agent.guardrails import answer_body
from app.agent.react_agent import ReActAgent, _prefetch_disease_code
from app.agent.resilience import circuit_breaker
from app.mcp.schema import MCPCallResponse
from test_task41_real_streaming import MockChunk, MockFunctionCall, MockPart, _collect_stream, _deltas_after_last_reset

BLIGHT = "Tomato___Late_blight"
LOOKUP = {
    "disease_code": BLIGHT,
    "disease_name": "Bệnh mốc sương cà chua",
    "total_found": 1,
    "citations": [{
        "source_id": "src-1", "source_title": "Sổ tay", "organization": "Viện BVTV", "source_url": "https://example.org",
        "excerpt": "Ngắt bỏ lá bệnh.", "full_text": "Ngắt bỏ lá bệnh và tưới gốc vào buổi sáng.",
        "unit_type": "paragraph", "is_verbatim": True, "rrf_score": 0.1, "rerank_score": 0.9,
    }],
    "reference_images": [],
}


@pytest.fixture(autouse=True)
def _fresh():
    circuit_breaker.reset()
    yield
    circuit_breaker.reset()


def _run(turns, tool_results, **kwargs):
    """turns: danh sách lượt, mỗi lượt là list chunk. Trả (events, prompt từng lượt, tool đã gọi)."""
    prompts, calls = [], []

    def fake_stream(*args, **kw):
        prompts.append(list(kw["contents"]))
        yield from turns[len(prompts) - 1]

    def fake_tool(name, args):
        calls.append(name)
        return tool_results[name]

    with patch.object(GeminiAgentClient, "is_available", return_value=True), \
            patch.object(GeminiAgentClient, "stream_react_turn", side_effect=fake_stream), \
            patch("app.agent.react_agent.mcp_server.call_tool", side_effect=fake_tool):
        events = _collect_stream(ReActAgent(max_iterations=5), **kwargs)
    return events, prompts, calls


def _ok(name, result):
    return MCPCallResponse(tool=name, is_error=False, result=result)


def test_known_disease_answers_in_one_gemini_turn():
    events, prompts, calls = _run(
        [[MockChunk([MockPart(text="Bạn ngắt bỏ lá bệnh. ")]), MockChunk([MockPart(text="Tưới gốc vào buổi sáng.")])]],
        {"lookup_disease_knowledge": _ok("lookup_disease_knowledge", LOOKUP)},
        message="Bệnh này có lây không?", disease_code=BLIGHT,
    )
    assert len(prompts) == 1 and calls == ["lookup_disease_knowledge"]
    sent = prompts[0][-1]["parts"][0]["text"]
    assert "Ngắt bỏ lá bệnh và tưới gốc vào buổi sáng." in sent
    assert "VẪN BẮT BUỘC gọi query_pesticide_store" in sent
    names = [e[0] for e in events]
    assert names.index("action") < names.index("observation") < names.index("delta")
    final = dict(events)["final_answer"]
    assert [c["source_id"] for c in final["citations"]] == ["src-1"]
    assert "".join(_deltas_after_last_reset(events)) == final["answer"]


def _store(**extra):
    return {"total": 1, "disease_code": BLIGHT, "is_fallback": False, "items": [{
        "id": 7, "name": "Ridomil Gold 68WG", "active_ingredient": "Metalaxyl + Mancozeb", "medicine_type": "Hóa học",
        "phi_days": 14, "is_allowed": True, "price": 1000, "dosage_instruction": "Pha 50g cho 16 lít nước", **extra,
    }]}


def _both(store):
    return {"lookup_disease_knowledge": _ok("lookup_disease_knowledge", LOOKUP),
            "query_pesticide_store": _ok("query_pesticide_store", store)}


def test_medicine_question_also_gets_the_store_in_one_turn():
    dose = "Pha 50g cho 16 lít nước"
    events, prompts, calls = _run(
        [[MockChunk([MockPart(text="Ridomil Gold 68WG pha 50g cho 16 lít nước.")])]],
        _both(_store(image_url="https://x.org/a.png", resolved_usage={"scope": "PACKAGE", "dosage_instruction": dose})),
        message="Dùng thuốc gì?", disease_code=BLIGHT, harvest_days_left=30,
    )
    assert len(prompts) == 1 and sorted(calls) == ["lookup_disease_knowledge", "query_pesticide_store"]
    sent = prompts[0][-1]["parts"][0]["text"]
    assert sent.count(dose) == 1 and "a.png" not in sent  # không gửi trùng liều, không gửi link ảnh
    assert "CHỈ được nêu thuốc có trong danh sách này" in sent and "VẪN BẮT BUỘC" not in sent
    final = dict(events)["final_answer"]
    assert "50g" in final["answer"]  # liều có trong kho thì không bị gỡ
    assert final["suggested_products"][0]["image_url"] == "https://x.org/a.png"  # thẻ sản phẩm vẫn đủ ảnh


def test_blocked_medicine_still_never_leaks():
    events, prompts, _ = _run(
        [[MockChunk([MockPart(text="Bạn ngắt bỏ lá bệnh. ")]), MockChunk([MockPart(text="Phun Ri")]),
          MockChunk([MockPart(text="domil Gold 50g cho 16 lít nước.")])]],
        _both(_store()), message="Dùng thuốc gì?", disease_code=BLIGHT, harvest_days_left=3,
    )
    assert len(prompts) == 1
    sent = prompts[0][-1]["parts"][0]["text"]
    assert "Ridomil" not in sent and "50g" not in sent  # thuốc không kịp cách ly bị bỏ trước khi tới mô hình
    body = answer_body("".join(p["token"] for n, p in events if n == "delta"))
    assert "Ridomil" not in body and "50g" not in body
    assert dict(events)["final_answer"]["guardrail_triggered"] == "HARVEST_BEFORE_PHI_VIOLATION"


def test_direct_answer_about_blocked_medicine_comes_first_without_redraw():
    events, _, _ = _run(
        [[MockChunk([MockPart(text="Bạn ngắt bỏ lá bệnh. ")]), MockChunk([MockPart(text="Tưới gốc vào buổi sáng.")])]],
        _both(_store()), message="Phun Ridomil được không?", disease_code=BLIGHT, harvest_days_left=3,
    )
    assert not [e for e in events if e[0] == "answer_reset"]
    text = "".join(p["token"] for n, p in events if n == "delta")
    assert text.startswith("[DRAFT_RECOMMENDATION] Không nên dùng Ridomil Gold 68WG lúc này")
    assert text == dict(events)["final_answer"]["answer"]


def test_failed_store_prefetch_keeps_the_handbook_and_the_store_rule():
    bad = MCPCallResponse(tool="query_pesticide_store", is_error=True, result=None, error_code="INTERNAL", error_message="x")
    _, prompts, _ = _run(
        [[MockChunk([MockPart(text="Bạn ngắt bỏ lá bệnh.")])]],
        {**_both(_store()), "query_pesticide_store": bad}, message="Dùng thuốc gì?", disease_code=BLIGHT,
    )
    sent = prompts[0][-1]["parts"][0]["text"]
    assert "SỔ TAY BỆNH ĐÃ TRA SẴN" in sent and "KHO THUỐC ĐÃ TRA SẴN" not in sent
    assert "VẪN BẮT BUỘC gọi query_pesticide_store" in sent


def test_failed_prefetch_leaves_model_free_to_call_the_tool():
    bad = MCPCallResponse(tool="lookup_disease_knowledge", is_error=True, result=None,
                          error_code="INTERNAL", error_message="x")
    events, prompts, _ = _run(
        [[MockChunk([MockPart(text="Bạn ngắt bỏ lá bệnh.")])]],
        {"lookup_disease_knowledge": bad}, message="Bệnh này có lây không?", disease_code=BLIGHT,
    )
    sent = prompts[0][-1]["parts"][0]["text"]
    assert "ĐÃ TRA SẴN" not in sent and "gọi công cụ kiểm tra thông tin trước" in sent
    assert "Bạn ngắt bỏ lá bệnh." in dict(events)["final_answer"]["answer"]


def test_flag_off_keeps_old_flow(monkeypatch):
    monkeypatch.setenv("AGENT_PREFETCH_KNOWLEDGE", "false")
    _, prompts, calls = _run([[MockChunk([MockPart(text="Chào bạn.")])]], {}, message="Cách xử lý?", disease_code=BLIGHT)
    assert calls == [] and len(prompts) == 1


@pytest.mark.parametrize("ctx,expected", [
    ({"main_disease_code": BLIGHT}, BLIGHT),
    ({"text_disease_code": BLIGHT, "requested_plan_id": "p1"}, BLIGHT),
    ({"main_disease_code": BLIGHT, "requested_plan_id": "p1"}, None),
    ({"main_disease_code": BLIGHT, "wants_new_plan": True}, None),
    ({"main_disease_code": BLIGHT, "image_context": {"is_uncertain": True}}, None),
    ({"main_disease_code": "Tomato___healthy"}, None),
    ({"disease_code": BLIGHT}, None),  # bệnh nhớ từ câu trước chỉ là gợi ý
])
def test_when_to_prefetch(ctx, expected):
    assert _prefetch_disease_code(ctx) == expected


@pytest.mark.parametrize("message,expected", [
    ("Lúa bị gỉ sắt thì làm sao", True),
    ("Sầu riêng bị nhện đỏ chữa thế nào", True),
    ("Bưởi bị nhện đỏ chữa thế nào", True),
    ("Ngô bị gỉ sắt thì làm sao", False),
    ("Ngô trồng cạnh ruộng lúa bị gỉ sắt", False),
    ("Cà chua trồng cạnh bưởi bị nhện đỏ", False),
    ("Bị nhện đỏ thì làm sao", False),
    ("Bị nhện đỏ điều trị thế nào", False),
    ("Lá bị nhện đỏ, đọc nhãn thuốc rồi tiến hành phun được không", False),
    ("Cây điều bị nhện đỏ", True),
])
def test_other_plant_does_not_get_this_plants_disease(message, expected):
    from app.agent.disease_mentions import disease_from_text
    from app.agent.plan_autoattach import names_unlisted_plant

    assert names_unlisted_plant(disease_from_text(message), message) is expected


def test_rice_rust_does_not_load_corn_handbook():
    # Lúa không có trong sổ tay: trả lời cố định, không tra sổ tay ngô và không gọi Gemini
    events, prompts, calls = _run([], {}, message="Lúa bị gỉ sắt thì làm sao?")
    assert calls == [] and prompts == []
    assert "bệnh trên cây lúa" in dict(events)["final_answer"]["answer"]


def test_asking_about_another_plant_does_not_load_the_attached_disease():
    _, _, calls = _run(
        [[MockChunk([MockPart(text="Sổ tay chưa có bệnh này trên bưởi.")])]], {},
        message="Cây bưởi bị vàng lá thì làm sao?", disease_code=BLIGHT,
    )
    assert calls == []


@pytest.mark.parametrize("value,expected", [
    (0.9965, "trên 99%"), (0.99996, "trên 99%"), (1.0, "trên 99%"), (0.9899, "98,9%"), (0.57, "57,0%"), (None, "dưới 0,1%"),
])
def test_confidence_is_never_rounded_up(value, expected):
    from app.agent.react_agent import _confidence_text
    assert _confidence_text(value) == expected


def _photo(**extra):
    return {"class_code": "Grape___Leaf_blight_(Isariopsis_Leaf_Spot)", "disease_name": "Bệnh cháy lá nho", "plant_name": "Nho",
            "confidence": 0.99996, "is_uncertain": False, "confusion_group": None, "top3": [], **extra}


def test_photo_of_another_crop_is_not_advised_as_that_crop():
    """Chat thật 23/12: hỏi lá dâu tây, máy nhận ra nho, Lavi tư vấn luôn bệnh cháy lá nho với 99,99%."""
    photo = _photo()
    events, prompts, calls = _run([[MockChunk([MockPart(text="Máy chưa chắc, bác chụp lại giúp nhé.")])]], {},
                                  message="lá dâu tây của tôi bị bệnh gi day a", disease_code=photo["class_code"], image_context=photo)
    prompt = str(prompts[0])
    assert "ẢNH VÀ LỜI NÓI KHÁC CÂY" in prompt and "giống lá nho" in prompt and "KHÔNG CHẮC CHẮN" in prompt
    assert "99" not in prompt.split("KẾT QUẢ NHẬN DIỆN ẢNH")[1].split("LƯU Ý")[0]
    assert calls == []
    assert photo["is_uncertain"] is False  # không sửa dữ liệu đầu vào


def test_photo_forced_into_the_named_crop_still_asks_which_crop():
    """Web gửi kèm "dâu tây" nên máy chỉ xét bệnh dâu, nhưng tự nó thấy lá nho: phải hỏi lại, không tư vấn bệnh dâu."""
    code = "Strawberry___Leaf_scorch"
    photo = _photo(class_code=code, disease_name="Bệnh đốm cháy lá dâu tây", plant_name="Dâu tây", is_uncertain=True, auto_plant_name="Nho")
    events, prompts, calls = _run([[MockChunk([MockPart(text="Ảnh giống lá nho, bác xem lại giúp.")])]], {},
                             message="lá dâu tây của tôi bị bệnh gì", disease_code=code, image_context=photo)
    assert "giống lá nho" in str(prompts[0]) and "HỎI lại" in str(prompts[0])
    assert calls == []
    assert "Đây là lá nho" in str(events[-1]) and "Tôi chắc là lá dâu tây" in str(events[-1])
    assert "kế hoạch chăm cây dâu tây" not in str(events[-1])


def test_photo_of_the_named_crop_keeps_its_result():
    photo = _photo()
    _, prompts, _ = _run([[MockChunk([MockPart(text="Cháy lá nho.")])]] * 2,
                         {"lookup_disease_knowledge": _ok("lookup_disease_knowledge", {**LOOKUP, "citations": []}),
                          "query_pesticide_store": _ok("query_pesticide_store", {"items": [], "total": 0})},
                         message="lá nho nhà tôi bị gì", disease_code=photo["class_code"], image_context=photo)
    assert "ẢNH VÀ LỜI NÓI KHÁC CÂY" not in str(prompts[0])
    assert "trên 99%" in str(prompts[0])
    assert "KHÔNG đổ cho ngày hái" in str(prompts[0])  # kho không có thuốc cho cháy lá nho


def test_empty_store_is_not_blamed_on_the_harvest_date():
    _, prompts, _ = _run([[MockChunk([MockPart(text="Kho chưa có thuốc cho bệnh này.")])]], {
        "lookup_disease_knowledge": _ok("lookup_disease_knowledge", LOOKUP),
        "query_pesticide_store": _ok("query_pesticide_store", {"items": [], "total": 0}),
    }, message="mốc sương cà chua thì phun thuốc gì", disease_code=BLIGHT)
    assert "KHÔNG đổ cho ngày hái" in str(prompts[0])


@pytest.mark.parametrize("message,expected", [
    ("thế phun thuốc gì", BLIGHT), ("bệnh này chữa sao", BLIGHT), ("ok cảm ơn", None),
    ("bệnh thối nhũn thì phun gì", None), ("cây bưởi phun thuốc gì", None),
])
def test_short_medicine_follow_up_keeps_the_disease(message, expected):
    context = {"message": message, "session_disease": BLIGHT, "main_disease_code": None}
    assert _prefetch_disease_code(context) == expected


def test_naming_the_right_crop_asks_for_the_photo_again():
    """Đáp "à nhầm, lá nho" mà chưa có kết quả khám lá nho: không được đoán bệnh."""
    photo, conv, owner = _photo(), "conv-hoilaicay", "guest:hoilaicay"
    events, _, _ = _run([[MockChunk([MockPart(text="Ảnh giống lá nho hơn, bạn xem lại cây giúp nhé.")])]], {},
                        message="lá dâu tây bị bệnh gì", disease_code=photo["class_code"], image_context=photo,
                        conversation_id=conv, owner_id=owner)
    assert "gửi lại ảnh và ghi kèm tên cây" in str(events[-1])
    _, prompts, _ = _run([[MockChunk([MockPart(text="Bạn gửi lại ảnh nhé.")])]] * 2, {}, message="à nhầm, lá nho",
                         conversation_id=conv, owner_id=owner)
    assert "VỪA HỎI LẠI ảnh là cây gì" in str(prompts[0])
