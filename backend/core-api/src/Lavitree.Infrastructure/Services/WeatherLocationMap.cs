namespace Lavitree.Infrastructure.Services;

/// <summary>
/// Tên địa điểm người dùng chọn trên web (frontend/web/src/lib/vnLocations.ts) -> thành phố OpenWeather nhận ra.
/// Tra khu vực trước tỉnh: "Bình Thuận, Lâm Đồng" phải ra Phan Thiết, không phải Đà Lạt.
/// Nơi OpenWeather không có tên (404) thì ghi tọa độ "vĩ độ,kinh độ".
/// </summary>
public static class WeatherLocationMap
{
    private static readonly Dictionary<string, string> Cities = new(StringComparer.OrdinalIgnoreCase)
    {
        ["an giang"] = "Long Xuyen", ["long xuyên"] = "Long Xuyen", ["châu đốc"] = "Chau Doc",
        ["rạch giá"] = "Rach Gia", ["phú quốc"] = "Duong Dong",
        ["bắc ninh"] = "Bac Ninh", ["bắc giang"] = "Bac Giang",
        ["cà mau"] = "Ca Mau", ["bạc liêu"] = "Bac Lieu",
        ["cao bằng"] = "Cao Bang",
        ["cần thơ"] = "Can Tho", ["sóc trăng"] = "Soc Trang", ["hậu giang"] = "Vi Thanh",
        ["đà nẵng"] = "Da Nang", ["quảng nam"] = "Tam Ky",
        ["đắk lắk"] = "Buon Ma Thuot", ["buôn ma thuột"] = "Buon Ma Thuot", ["phú yên"] = "Tuy Hoa",
        ["điện biên"] = "Dien Bien Phu",
        ["đồng nai"] = "Bien Hoa", ["biên hòa"] = "Bien Hoa", ["bình phước"] = "Dong Xoai",
        ["đồng tháp"] = "Cao Lanh", ["cao lãnh"] = "Cao Lanh", ["sa đéc"] = "Sa Dec", ["tiền giang"] = "My Tho",
        ["gia lai"] = "Pleiku", ["pleiku"] = "Pleiku", ["bình định"] = "Qui Nhon",
        ["hà nội"] = "Hanoi",
        ["hà tĩnh"] = "Ha Tinh",
        ["hải phòng"] = "Haiphong", ["hải dương"] = "Hai Duong",
        ["hồ chí minh"] = "Ho Chi Minh City", ["bình dương"] = "Thu Dau Mot", ["vũng tàu"] = "Vung Tau",
        ["huế"] = "Hue",
        ["hưng yên"] = "Hung Yen", ["thái bình"] = "Thai Binh",
        ["khánh hòa"] = "Nha Trang", ["nha trang"] = "Nha Trang", ["ninh thuận"] = "Phan Rang-Thap Cham",
        ["lai châu"] = "Lai Chau",
        ["lạng sơn"] = "Lang Son",
        ["lào cai"] = "Lao Cai", ["yên bái"] = "Yen Bai",
        ["lâm đồng"] = "Da Lat", ["đà lạt"] = "Da Lat", ["đức trọng"] = "11.75,108.37", ["bảo lộc"] = "11.55,107.81",
        ["đắk nông"] = "12.00,107.69", ["bình thuận"] = "Phan Thiet",
        ["nghệ an"] = "Vinh",
        ["ninh bình"] = "Ninh Binh", ["hà nam"] = "Phu Ly", ["nam định"] = "Nam Dinh",
        ["phú thọ"] = "Viet Tri", ["việt trì"] = "Viet Tri", ["vĩnh phúc"] = "Vinh Yen", ["hòa bình"] = "Hoa Binh",
        ["quảng ngãi"] = "Quang Ngai", ["kon tum"] = "Kon Tum",
        ["quảng ninh"] = "Ha Long",
        ["quảng trị"] = "Dong Ha", ["đông hà"] = "Dong Ha", ["quảng bình"] = "Dong Hoi",
        ["sơn la"] = "Son La",
        ["tây ninh"] = "Tay Ninh", ["long an"] = "Tan An",
        ["thái nguyên"] = "Thai Nguyen", ["bắc kạn"] = "Bac Kan",
        ["thanh hóa"] = "Thanh Hoa",
        ["tuyên quang"] = "Tuyen Quang", ["hà giang"] = "Ha Giang",
        ["vĩnh long"] = "Vinh Long", ["bến tre"] = "Ben Tre", ["trà vinh"] = "Tra Vinh",
    };

    /// <summary>Phần truy vấn của OpenWeather ("q=Da Lat,VN" hoặc "lat=..&amp;lon=.."). Trả null khi không phần nào của địa điểm nằm trong danh mục (địa điểm cũ gõ tay).</summary>
    public static string? Find(string location)
    {
        var place = FindPlace(location);
        if (place == null) return null;
        return place.Latitude.HasValue
            ? $"lat={place.Latitude.Value.ToString(System.Globalization.CultureInfo.InvariantCulture)}&lon={place.Longitude!.Value.ToString(System.Globalization.CultureInfo.InvariantCulture)}"
            : $"q={Uri.EscapeDataString(place.City!)},VN";
    }

    /// <summary>TASK-69: tên thành phố hoặc tọa độ của địa điểm (dùng chung cho OpenWeather và Open-Meteo). Null khi không có trong danh mục.</summary>
    public static KnownPlace? FindPlace(string location)
    {
        foreach (var part in location.Split(',', StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries))
        {
            if (!Cities.TryGetValue(part.Normalize(), out var city)) continue;
            var coordinates = city.Split(',');
            if (coordinates.Length == 2
                && double.TryParse(coordinates[0], System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out var lat)
                && double.TryParse(coordinates[1], System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out var lon))
            {
                return new KnownPlace(null, lat, lon);
            }
            return new KnownPlace(city, null, null);
        }
        return null;
    }
}

/// <summary>Địa điểm đã biết: hoặc tên thành phố (cần tra tọa độ), hoặc tọa độ sẵn.</summary>
public sealed record KnownPlace(string? City, double? Latitude, double? Longitude);
