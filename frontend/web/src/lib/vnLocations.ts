/**
 * 34 tỉnh / thành (từ 01/07/2025) và các khu vực quen gọi (tỉnh cũ, vùng trồng).
 * Giá trị lưu: "Đà Lạt, Lâm Đồng" hoặc chỉ "Lâm Đồng". Core đổi khu vực sang tên OpenWeather
 * (WeatherLocationMap.cs): thêm khu vực ở đây thì thêm cả bên đó.
 */
export const VN_LOCATIONS: Record<string, string[]> = {
  'An Giang': ['Long Xuyên', 'Châu Đốc', 'Rạch Giá', 'Phú Quốc'],
  'Bắc Ninh': ['Bắc Ninh', 'Bắc Giang'],
  'Cà Mau': ['Cà Mau', 'Bạc Liêu'],
  'Cao Bằng': [],
  'Cần Thơ': ['Cần Thơ', 'Sóc Trăng', 'Hậu Giang'],
  'Đà Nẵng': ['Đà Nẵng', 'Quảng Nam'],
  'Đắk Lắk': ['Buôn Ma Thuột', 'Phú Yên'],
  'Điện Biên': [],
  'Đồng Nai': ['Biên Hòa', 'Bình Phước'],
  'Đồng Tháp': ['Cao Lãnh', 'Sa Đéc', 'Tiền Giang'],
  'Gia Lai': ['Pleiku', 'Bình Định'],
  'Hà Nội': [],
  'Hà Tĩnh': [],
  'Hải Phòng': ['Hải Phòng', 'Hải Dương'],
  'Hồ Chí Minh': ['Hồ Chí Minh', 'Bình Dương', 'Vũng Tàu'],
  'Huế': [],
  'Hưng Yên': ['Hưng Yên', 'Thái Bình'],
  'Khánh Hòa': ['Nha Trang', 'Ninh Thuận'],
  'Lai Châu': [],
  'Lạng Sơn': [],
  'Lào Cai': ['Lào Cai', 'Yên Bái'],
  'Lâm Đồng': ['Đà Lạt', 'Đức Trọng', 'Bảo Lộc', 'Đắk Nông', 'Bình Thuận'],
  'Nghệ An': [],
  'Ninh Bình': ['Ninh Bình', 'Hà Nam', 'Nam Định'],
  'Phú Thọ': ['Việt Trì', 'Vĩnh Phúc', 'Hòa Bình'],
  'Quảng Ngãi': ['Quảng Ngãi', 'Kon Tum'],
  'Quảng Ninh': [],
  'Quảng Trị': ['Đông Hà', 'Quảng Bình'],
  'Sơn La': [],
  'Tây Ninh': ['Tây Ninh', 'Long An'],
  'Thái Nguyên': ['Thái Nguyên', 'Bắc Kạn'],
  'Thanh Hóa': [],
  'Tuyên Quang': ['Tuyên Quang', 'Hà Giang'],
  'Vĩnh Long': ['Vĩnh Long', 'Bến Tre', 'Trà Vinh'],
};

export const VN_PROVINCES = Object.keys(VN_LOCATIONS);

export interface ParsedLocation {
  province: string;
  area: string;
  /** Địa điểm cũ do người dùng gõ tay, không có trong danh mục */
  legacy: string | null;
}

const same = (a: string, b: string) =>
  a.trim().toLocaleLowerCase('vi') === b.trim().toLocaleLowerCase('vi');

export function parseLocation(value: string | null | undefined): ParsedLocation {
  const text = (value || '').trim();
  if (!text) return { province: '', area: '', legacy: null };
  const parts = text.split(',').map((p) => p.trim()).filter(Boolean);
  const province = VN_PROVINCES.find((p) => same(p, parts[parts.length - 1]));

  if (parts.length === 1) {
    if (province) return { province, area: '', legacy: null };
    // "Đà Lạt", "Bình Thuận": tên khu vực đứng một mình thì suy ra tỉnh
    const owner = VN_PROVINCES.find((p) => VN_LOCATIONS[p].some((a) => same(a, text)));
    if (owner) {
      return { province: owner, area: VN_LOCATIONS[owner].find((a) => same(a, text)) || '', legacy: null };
    }
  } else if (parts.length === 2 && province) {
    const area = VN_LOCATIONS[province].find((a) => same(a, parts[0]));
    if (area) return { province, area, legacy: null };
  }
  return { province: '', area: '', legacy: text };
}

export function formatLocation(province: string, area: string): string {
  if (!province) return '';
  return area && !same(area, province) ? `${area}, ${province}` : province;
}
