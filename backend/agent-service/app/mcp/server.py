import inspect
import time
import logging
from typing import Any, Callable, Dict, List, Optional
from fastapi import APIRouter, HTTPException, status
from pydantic import ValidationError

from app.mcp.schema import (
    MCPCallRequest,
    MCPCallResponse,
    MCPToolDefinition,
    ToolInputSchema,
    ToolParameterProperty
)
from app.mcp import tools

logger = logging.getLogger("mcp.server")


class MCPServer:
    """
    Danh mục công cụ của Agent Service, khai báo theo kiểu MCP (tên, mô tả, JSON Schema) và gọi trong cùng tiến trình.
    Không phải MCP đầy đủ: không có phiên JSON-RPC, không nối với MCP client bên ngoài,
    đồng thời xuất định dạng tương thích với Gemini Function Calling cho ReAct Loop (TASK-07).
    Đa số công cụ chỉ đọc. edit_care_plan ghi các thay đổi ít rủi ro; propose_care_plan_change chỉ tạo thẻ chờ người dùng
    bấm Áp dụng. Ranh giới do Core API quyết định, Agent không ghi thẳng vào database.
    """
    def __init__(self):
        self._tools: Dict[str, MCPToolDefinition] = {}
        self._handlers: Dict[str, Callable[..., Any]] = {}
        self._register_default_tools()

    def register_tool(
        self,
        name: str,
        description: str,
        properties: Dict[str, ToolParameterProperty],
        required: List[str],
        handler: Callable[..., Any]
    ) -> None:
        schema = ToolInputSchema(
            type="object",
            properties=properties,
            required=required
        )
        tool_def = MCPToolDefinition(
            name=name,
            description=description,
            inputSchema=schema
        )
        self._tools[name] = tool_def
        self._handlers[name] = handler
        logger.info(f"Registered MCP Tool: {name}")

    def list_tools(self) -> List[MCPToolDefinition]:
        return list(self._tools.values())

    def get_tool(self, name: str) -> Optional[MCPToolDefinition]:
        return self._tools.get(name)

    def call_tool(self, name: str, arguments: Dict[str, Any]) -> MCPCallResponse:
        """Thực thi một MCP Tool theo tên với đối số đã truyền."""
        if name not in self._handlers:
            return MCPCallResponse(
                tool=name,
                is_error=True,
                result=None,
                error_code="NOT_FOUND",
                error_message=f"MCP Tool '{name}' not found."
            )

        handler = self._handlers[name]
        # LLM có thể thiếu hoặc tự nghĩ ra tham số: đó là input sai, không phải lỗi hệ thống
        try:
            inspect.signature(handler).bind(**arguments)
        except TypeError:
            return MCPCallResponse(
                tool=name,
                is_error=True,
                result=None,
                error_code="INVALID_INPUT",
                error_message="Invalid tool input parameters."
            )

        start_time = time.perf_counter()
        try:
            res = handler(**arguments)
            elapsed_ms = (time.perf_counter() - start_time) * 1000.0
            return MCPCallResponse(
                tool=name,
                is_error=False,
                result=res,
                execution_time_ms=round(elapsed_ms, 2)
            )
        except ValidationError as ve:
            elapsed_ms = (time.perf_counter() - start_time) * 1000.0
            logger.warning(f"Validation error in tool '{name}': {ve}")
            return MCPCallResponse(
                tool=name,
                is_error=True,
                result=None,
                error_code="INVALID_INPUT",
                error_message="Invalid tool input parameters.",
                execution_time_ms=round(elapsed_ms, 2)
            )
        except ConnectionError as ce:
            elapsed_ms = (time.perf_counter() - start_time) * 1000.0
            logger.error(f"Downstream service connection error in tool '{name}': {ce}")
            return MCPCallResponse(
                tool=name,
                is_error=True,
                result=None,
                error_code="UPSTREAM_UNAVAILABLE",
                error_message="Downstream service is currently unavailable.",
                execution_time_ms=round(elapsed_ms, 2)
            )
        except Exception as e:
            elapsed_ms = (time.perf_counter() - start_time) * 1000.0
            logger.error(f"Unexpected error executing MCP Tool '{name}': {e}", exc_info=True)
            return MCPCallResponse(
                tool=name,
                is_error=True,
                result=None,
                error_code="INTERNAL",
                error_message="Internal error while executing tool.",
                execution_time_ms=round(elapsed_ms, 2)
            )

    def to_gemini_declarations(self) -> List[Dict[str, Any]]:
        """
        Chuyển đổi các MCP Tools sang định dạng Gemini Function Declarations
        sẵn sàng nạp trực tiếp vào google-genai Client trong TASK-07.
        """
        declarations = []
        for tool in self._tools.values():
            props = {}
            for prop_name, prop_val in tool.inputSchema.properties.items():
                prop_schema: Dict[str, Any] = {
                    "type": prop_val.type.upper(),
                    "description": prop_val.description or ""
                }
                if prop_val.enum:
                    prop_schema["enum"] = prop_val.enum
                if prop_val.items:
                    prop_schema["items"] = prop_val.items
                props[prop_name] = prop_schema

            declarations.append({
                "name": tool.name,
                "description": tool.description,
                "parameters": {
                    "type": "OBJECT",
                    "properties": props,
                    "required": tool.inputSchema.required
                }
            })
        return declarations

    def _register_default_tools(self) -> None:
        """Đăng ký các công cụ của Lavitree Agent Service."""
        # Tool 1: lookup_disease_knowledge
        self.register_tool(
            name="lookup_disease_knowledge",
            description=(
                "Tra cứu tài liệu khoa học khuyến nông đã được Kỹ sư/Admin duyệt và cơ chế phát sinh bệnh "
                "theo mã bệnh cây trồng (Ví dụ: 'Tomato___Late_blight'). Hợp nhất Dense Vector và BM25."
            ),
            properties={
                "disease_code": ToolParameterProperty(
                    type="string",
                    description="Mã định danh bệnh học cây trồng (Ví dụ: 'Tomato___Late_blight')."
                ),
                "query_focus": ToolParameterProperty(
                    type="string",
                    description="Từ khóa hoặc trọng tâm câu hỏi cần tìm (Ví dụ: 'biện pháp sinh học', 'triệu chứng lá')."
                ),
                "top_k": ToolParameterProperty(
                    type="integer",
                    description="Số lượng đoạn trích khuyến nông tối đa cần lấy (mặc định 3)."
                )
            },
            required=["disease_code"],
            handler=tools.lookup_disease_knowledge
        )

        # Tool 2: check_weather_risk
        self.register_tool(
            name="check_weather_risk",
            description=(
                "Tra cứu nhiệt độ, độ ẩm và nguy cơ mưa rửa trôi thuốc bảo vệ thực vật tại địa phương trồng cây. "
                "Kết quả có 'days': mưa từng ngày tới (tối đa 5 ngày, xác suất cao nhất và tổng lượng mưa trong ngày). "
                "Người dùng hỏi mưa mấy ngày tới, tuần này, ngày mai thì trả lời theo từng ngày trong 'days'. "
                "Core API chịu trách nhiệm cache 1 giờ để tiết kiệm quota gọi API ngoài."
            ),
            properties={
                "location": ToolParameterProperty(
                    type="string",
                    description="Tên tỉnh, thành phố hoặc địa danh trồng cây tại Việt Nam (Ví dụ: 'Hà Nam', 'Đà Lạt')."
                ),
                "forecast_hours": ToolParameterProperty(
                    type="integer",
                    description="Số giờ dự báo tới (mặc định 12 giờ)."
                )
            },
            required=["location"],
            handler=tools.check_weather_risk
        )

        # Tool 3: query_pesticide_store
        self.register_tool(
            name="query_pesticide_store",
            description=(
                "Tra cứu danh mục thuốc BVTV chính ngạch có sẵn trong kho, giá bán, thời gian cách ly (PHI), "
                "đặc tính bám dính chống rửa trôi. Tự động loại bỏ hoàn toàn thuốc bị cấm lưu hành."
            ),
            properties={
                "disease_code": ToolParameterProperty(
                    type="string",
                    description="Mã bệnh để lọc thuốc phù hợp trong kho (Ví dụ: 'Tomato___Late_blight')."
                ),
                "require_rain_resistant": ToolParameterProperty(
                    type="boolean",
                    description="Nếu True: chỉ lấy các loại thuốc có phụ gia bám dính chống mưa rửa trôi."
                ),
                "product_name": ToolParameterProperty(
                    type="string",
                    description="Tên thuốc khi người dùng nhắc đích danh (ví dụ 'Ortiva'), để biết cửa hàng có bán không."
                )
            },
            required=["disease_code"],
            handler=tools.query_pesticide_store
        )

        # Tool 4: verify_phi_safety
        self.register_tool(
            name="verify_phi_safety",
            description=(
                "Kiểm tra chốt chặn an toàn thời gian cách ly (Pre-Harvest Interval - PHI). "
                "Kích hoạt báo động đỏ bảo thủ nếu số ngày còn lại đến kỳ thu hoạch <= thời gian cách ly của thuốc."
            ),
            properties={
                "harvest_days_left": ToolParameterProperty(
                    type="integer",
                    description="Số ngày dự kiến còn lại đến thời điểm thu hoạch nông sản."
                ),
                "phi_days": ToolParameterProperty(
                    type="integer",
                    description="Thời gian cách ly PHI của thuốc tính theo ngày (Ví dụ: 7, 14 ngày)."
                )
            },
            required=["harvest_days_left", "phi_days"],
            handler=tools.verify_phi_safety
        )

        # Tool 5: lookup_farmer_history (TASK-14 Episodic & Profile LTM — Read-Only, no user_id arg)
        self.register_tool(
            name="lookup_farmer_history",
            description=(
                "Tra cứu lịch sử các lần chẩn đoán ảnh lá gần nhất và hồ sơ vườn (địa phương mặc định, cây trồng chính, "
                "VietGAP/hữu cơ) của CHÍNH người dùng đang đăng nhập để theo dõi tiến trình hồi phục cây trồng. "
                "Không cần truyền user_id vì hệ thống tự gắn từ phiên đăng nhập."
            ),
            properties={
                "limit": ToolParameterProperty(
                    type="integer",
                    description="Số ca chẩn đoán gần nhất cần xem (từ 1 đến 10, mặc định 5)."
                ),
                "include_profile": ToolParameterProperty(
                    type="boolean",
                    description="Có lấy kèm hồ sơ vườn dài hạn của nông dân hay không (mặc định True)."
                )
            },
            required=[],
            handler=tools.lookup_farmer_history
        )

        # Tools 6-9: Kế hoạch chăm vườn (TASK-39) — KHÔNG nhận user_id từ LLM
        _operation_item_schema: Dict[str, Any] = {
            "type": "OBJECT",
            "properties": {
                "op": {
                    "type": "STRING",
                    "enum": ["create_plan", "update_plan", "delete_plan", "add_step", "update_step", "delete_step"],
                    "description": "Loại thao tác trên kế hoạch."
                },
                "step_id": {"type": "STRING", "description": "UUID của bước khi update_step hoặc delete_step."},
                "title": {"type": "STRING", "description": "Tên kế hoạch hoặc tên bước."},
                "plant_name": {
                    "type": "STRING",
                    "description": (
                        "Tên loài cây bằng tiếng Việt đúng như người dùng nói, ví dụ 'Cà chua', 'Khoai tây'. "
                        "BẮT BUỘC với create_plan; người dùng chưa nói cây gì thì điền 'KHONG_RO'. Hệ thống tự tra danh mục."
                    ),
                },
                "disease_code": {
                    "type": "STRING",
                    "description": (
                        "Mã bệnh (ClassCode) đúng như trong kết quả công cụ. BẮT BUỘC với create_plan; "
                        "người dùng không nhắc tới bệnh nào thì điền 'KHONG_CO'."
                    ),
                },
                "location": {
                    "type": "STRING",
                    "description": "Địa điểm canh tác người dùng nói cho kế hoạch này; không chép địa điểm của kế hoạch khác.",
                },
                "harvest_date": {"type": "STRING", "description": "Ngày thu hoạch dự kiến định dạng YYYY-MM-DD."},
                "clear_harvest_date": {"type": "BOOLEAN", "description": "Đặt true để xóa ngày thu hoạch."},
                "status": {"type": "STRING", "description": "Trạng thái kế hoạch (ACTIVE = đang chạy, DONE = đã kết thúc vụ, ARCHIVED = đã cất) hoặc bước (TODO/DONE/SKIPPED)."},
                "notes": {"type": "STRING", "description": "Ghi chú chi tiết."},
                "step_type": {
                    "type": "STRING",
                    "enum": ["SPRAY", "FERTILIZE", "CULTURAL", "RECHECK", "HARVEST", "NOTE"],
                    "description": "Loại bước thực hiện (FERTILIZE = bón vật tư canh tác)."
                },
                "time_of_day": {
                    "type": "STRING",
                    "enum": ["SANG_SOM", "CHIEU_MAT"],
                    "description": "Buổi làm: sáng sớm hoặc chiều mát."
                },
                "scheduled_date": {"type": "STRING", "description": "Ngày thực hiện bước định dạng YYYY-MM-DD."},
                "product_id": {"type": "INTEGER", "description": "ID sản phẩm thuốc từ kho (chỉ dùng cho bước SPRAY)."},
                "dosage_text": {"type": "STRING", "description": "Liều lượng pha chế đúng nguồn."},
            },
            "required": ["op"],
        }
        # UAT 20/12: thiếu ô này nên thẻ "Tạo kế hoạch mới" luôn rỗng, Lavi đành viết lịch bằng chữ
        _step_fields = ("title", "step_type", "time_of_day", "scheduled_date", "product_id", "dosage_text", "notes")
        _operation_item_schema["properties"]["steps"] = {
            "type": "ARRAY",
            "description": "Các việc của kế hoạch mới. BẮT BUỘC có với create_plan, mỗi việc một ngày cụ thể.",
            "items": {
                "type": "OBJECT",
                "properties": {name: _operation_item_schema["properties"][name] for name in _step_fields},
                "required": ["title", "step_type", "scheduled_date"],
            },
        }

        self.register_tool(
            name="list_my_care_plans",
            description=(
                "Liệt kê danh sách tóm tắt các Kế hoạch chăm vườn (tối đa 30) của CHÍNH nông dân đang đăng nhập "
                "để chọn đúng kế hoạch khi họ nhắc tới tên lô/cây. Không cần truyền user_id."
            ),
            properties={
                "status": ToolParameterProperty(
                    type="string",
                    enum=["ACTIVE", "DONE", "ARCHIVED", "ALL"],
                    description="Trạng thái kế hoạch cần lọc (mặc định ACTIVE)."
                )
            },
            required=[],
            handler=tools.list_my_care_plans
        )

        self.register_tool(
            name="get_care_plan",
            description=(
                "Đọc chi tiết một Kế hoạch chăm vườn (ngày thu hoạch, ngày cuối được phun PHI, toàn bộ các bước) "
                "của CHÍNH người dùng đang đăng nhập. Không cần truyền user_id."
            ),
            properties={
                "plan_id": ToolParameterProperty(
                    type="string",
                    description="UUID của kế hoạch chăm vườn cần xem chi tiết."
                )
            },
            required=["plan_id"],
            handler=tools.get_care_plan
        )

        self.register_tool(
            name="edit_care_plan",
            description=(
                "Cập nhật trực tiếp (Nhóm A, ít rủi ro, tự có Hoàn tác) một kế hoạch đã có: "
                "sửa title/location/notes, điền plant_name khi đang trống, thêm/sửa bước CULTURAL/RECHECK/NOTE, "
                "đánh dấu bước DONE/SKIPPED khi người dùng nói rõ đã làm/bỏ. "
                "Không dùng cho ngày thu hoạch, bước SPRAY, tạo mới hay xóa (những thao tác đó dùng propose_care_plan_change)."
            ),
            properties={
                "plan_id": ToolParameterProperty(
                    type="string",
                    description="UUID kế hoạch cần cập nhật."
                ),
                "operations": ToolParameterProperty(
                    type="array",
                    description="Danh sách thao tác Nhóm A (tối đa 5).",
                    items=_operation_item_schema,
                )
            },
            required=["plan_id", "operations"],
            handler=tools.edit_care_plan
        )

        self.register_tool(
            name="propose_care_plan_change",
            description=(
                "Tạo thẻ đề xuất (Nhóm B, người dùng bấm Áp dụng mới lưu) cho các thay đổi ảnh hưởng an toàn: "
                "tạo kế hoạch mới (care_plan_id=null, op=create_plan), đặt/đổi harvest_date (chỉ cần gửi update_plan, hệ thống tự bỏ "
                "lần phun phạm thời gian cách ly và dời bước thu hoạch; đừng thêm lại các lần phun đã có), "
                "dời bước đã có (người dùng nhắc một ngày mà kế hoạch không có bước nào vào ngày đó thì nói rõ các ngày đang có và hỏi lại, không tự chọn bước khác), "
                "thêm/sửa/xóa bước SPRAY (thuốc/ngày/liều), xóa kế hoạch/bước, hoặc đổi status sang DONE/ARCHIVED."
            ),
            properties={
                "care_plan_id": ToolParameterProperty(
                    type="string",
                    description="UUID kế hoạch cần sửa (bỏ trống khi op là create_plan)."
                ),
                "operations": ToolParameterProperty(
                    type="array",
                    description="Danh sách thao tác đề xuất.",
                    items=_operation_item_schema,
                ),
                "summary": ToolParameterProperty(
                    type="string",
                    description="Câu tóm tắt ngắn gọn, dễ hiểu bằng tiếng Việt mô tả đề xuất cho nông dân."
                )
            },
            required=["operations", "summary"],
            handler=tools.propose_care_plan_change
        )

        # TASK-49: gợi ý lịch do Core tính (ngày, số lần, liều, PHI, luân phiên, mưa, ngày bận, trùng lịch)
        self.register_tool(
            name="suggest_care_schedule",
            description=(
                "Lập lịch phun thuốc / bón phân cho một Kế hoạch chăm vườn và tạo thẻ đề xuất (người dùng bấm Áp dụng). "
                "Core tự tính ngày, số lần, liều, thời gian cách ly, luân phiên nhóm thuốc, dời ngày vì mưa, ngày bận "
                "và trùng lịch với kế hoạch khác. Chỉ truyền product_ids người dùng đã chọn hoặc đồng ý."
            ),
            properties={
                "plan_id": ToolParameterProperty(
                    type="string",
                    description="UUID kế hoạch chăm vườn cần lập lịch."
                ),
                "product_ids": ToolParameterProperty(
                    type="array",
                    description="ID sản phẩm (thuốc hoặc vật tư) người dùng đã chọn, tối đa 10.",
                    items={"type": "INTEGER"},
                ),
                "start_date": ToolParameterProperty(
                    type="string",
                    description="Ngày bắt đầu YYYY-MM-DD (bỏ trống = hôm nay)."
                ),
                "extra_busy_dates": ToolParameterProperty(
                    type="array",
                    description="Ngày bận người dùng vừa nói trong chat (YYYY-MM-DD, tối đa 14), chỉ dùng cho lần gợi ý này.",
                    items={"type": "STRING"},
                ),
            },
            required=["plan_id", "product_ids"],
            handler=tools.suggest_care_schedule
        )


# Singleton instance của MCP Server
mcp_server = MCPServer()

_ERROR_STATUS = {
    "NOT_FOUND": status.HTTP_404_NOT_FOUND,
    "INVALID_INPUT": 422,
    "UPSTREAM_UNAVAILABLE": status.HTTP_503_SERVICE_UNAVAILABLE,
    "INTERNAL": status.HTTP_500_INTERNAL_SERVER_ERROR,
}

# FastAPI Router cho MCP Endpoints
mcp_router = APIRouter(prefix="/api/v1/mcp", tags=["Model Context Protocol (MCP)"])


@mcp_router.get("/tools")
def list_mcp_tools():
    """Liệt kê các công cụ kèm JSON Schema tương ứng."""
    return {"tools": [t.model_dump() for t in mcp_server.list_tools()]}


@mcp_router.post("/tools/{tool_name}")
def execute_mcp_tool(tool_name: str, payload: Optional[MCPCallRequest] = None):
    """
    Thực thi một MCP Tool trực tiếp qua HTTP.
    Kiểm tra sự tồn tại của tool trước khi gọi; bắt lỗi chặt chẽ:
    - 404: Tool không tồn tại trong danh mục.
    - 422: Tham số truyền vào không hợp lệ.
    - 503: Dịch vụ Core API phụ thuộc không khả dụng.
    - 500: Lỗi nội bộ, không trả chi tiết ra ngoài.
    """
    arguments = payload.arguments if payload else {}
    resp = mcp_server.call_tool(tool_name, arguments)

    if resp.is_error:
        raise HTTPException(
            status_code=_ERROR_STATUS.get(resp.error_code, status.HTTP_500_INTERNAL_SERVER_ERROR),
            detail=resp.error_message or "Tool execution failed."
        )

    return resp.model_dump()
