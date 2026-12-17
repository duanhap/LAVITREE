import React from 'react';
import { Link } from 'react-router-dom';
import {
  Scan,
  BookOpen,
  MessageSquare,
  ShoppingBag,
  ShieldCheck,
  Leaf,
  GraduationCap,
  Mail,
  MapPin,
  HeartHandshake,
  CheckCircle2,
} from 'lucide-react';
import logoImg from '@/assets/brand/lavitree-logo-64.webp';

export const AppFooter: React.FC = () => {
  return (
    <footer className="w-full border-t border-emerald-900/50 bg-[#0B1E13] text-white mt-auto relative overflow-hidden">
      {/* Vầng sáng hữu cơ trang trí nền footer */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_60%_50%_at_20%_0%,rgba(46,107,63,0.35),transparent_70%)]"
      />

      {/* Main Footer Content */}
      <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 sm:py-16">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-8 lg:gap-10">
          {/* Cột 1: Thương hiệu & Sứ mệnh */}
          <div className="space-y-4">
            <Link to="/" className="flex items-center space-x-3 group w-fit">
              <div className="relative flex items-center justify-center p-1 rounded-xl bg-emerald-900/50 border border-emerald-500/30 shadow-xs">
                <img
                  src={logoImg}
                  alt="Lavitree Logo"
                  className="w-8 h-8 object-contain group-hover:scale-105 transition-transform"
                />
              </div>
              <div className="flex flex-col">
                <span className="font-bold text-xl tracking-tight text-white font-sans leading-none">
                  Lavitree
                </span>
                <span className="text-[11px] text-emerald-400 font-medium mt-0.5">
                  Bác sĩ cây trồng thông minh
                </span>
              </div>
            </Link>

            <p className="text-sm text-emerald-50/90 leading-relaxed">
              Chụp ảnh lá để biết cây bị bệnh gì, xem cách chữa và hỏi Trợ lý Lavi, vì một nền nông nghiệp sạch.
            </p>

            <div className="flex flex-col gap-1.5 pt-1 text-[11px] text-emerald-50/90">
              <span className="inline-flex items-center gap-1.5 font-medium text-emerald-300">
                <GraduationCap className="w-4 h-4 text-emerald-400 shrink-0" />
                Đề tài Đồ án Tốt nghiệp Kỹ sư CNTT
              </span>
              <span className="text-emerald-50/80 pl-5.5">
                Học viện Công nghệ Bưu chính Viễn thông (PTIT)
              </span>
            </div>
          </div>

          {/* Cột 2: Điều hướng nhanh */}
          <div className="space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-emerald-400">
              Tính năng chính
            </h3>
            <ul className="space-y-2 text-sm">
              <li>
                <Link
                  to="/"
                  className="text-emerald-50/90 hover:text-white transition-colors flex items-center gap-2 group"
                >
                  <Scan className="w-3.5 h-3.5 text-emerald-400 group-hover:scale-110 transition-transform" />
                  <span>Khám bệnh lá cây</span>
                </Link>
              </li>
              <li>
                <Link
                  to="/handbook"
                  className="text-emerald-50/90 hover:text-white transition-colors flex items-center gap-2 group"
                >
                  <BookOpen className="w-3.5 h-3.5 text-emerald-400 group-hover:scale-110 transition-transform" />
                  <span>Sổ tay bệnh cây trồng</span>
                </Link>
              </li>
              <li>
                <Link
                  to="/chat"
                  className="text-emerald-50/90 hover:text-white transition-colors flex items-center gap-2 group"
                >
                  <MessageSquare className="w-3.5 h-3.5 text-emerald-400 group-hover:scale-110 transition-transform" />
                  <span>Hỏi Trợ lý Lavi</span>
                </Link>
              </li>
              <li>
                <Link
                  to="/store"
                  className="text-emerald-50/90 hover:text-white transition-colors flex items-center gap-2 group"
                >
                  <ShoppingBag className="w-3.5 h-3.5 text-emerald-400 group-hover:scale-110 transition-transform" />
                  <span>Cửa hàng thuốc và vật tư</span>
                </Link>
              </li>
              <li>
                <Link
                  to="/history"
                  className="text-emerald-50/90 hover:text-white transition-colors flex items-center gap-2 group"
                >
                  <Leaf className="w-3.5 h-3.5 text-emerald-400 group-hover:scale-110 transition-transform" />
                  <span>Lịch sử khám bệnh cây</span>
                </Link>
              </li>
            </ul>
          </div>

          {/* Cột 3: Nền tảng Khoa học & Pháp lý */}
          <div className="space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-emerald-400">
              Lavi làm được gì
            </h3>
            <ul className="space-y-2 text-sm text-emerald-50/90">
              <li className="flex items-start gap-2">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                <span>Xem ảnh lá, nhận ra bệnh và tô màu chỗ nghi bị bệnh</span>
              </li>
              <li className="flex items-start gap-2">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                <span>Trả lời dựa trên tài liệu khuyến nông đã được kiểm tra</span>
              </li>
              <li className="flex items-start gap-2">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                <span>Nhận ra 26 bệnh và lá khỏe trên 14 loại cây trồng</span>
              </li>
              <li className="flex items-start gap-2">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                <span>Không gợi ý thuốc cấm (theo danh mục của Nhà nước)</span>
              </li>
            </ul>
          </div>

          {/* Cột 4: Đơn vị nghiên cứu & Liên hệ */}
          <div className="space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-emerald-400">
              Đơn vị nghiên cứu & Hỗ trợ
            </h3>
            <div className="space-y-2.5 text-sm text-emerald-50/90">
              <div className="flex items-start gap-2">
                <MapPin className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                <span>
                  Khoa Công nghệ Thông tin — Học viện Công nghệ Bưu chính Viễn thông (Km10, Nguyễn Trãi, Hà Đông, Hà Nội)
                </span>
              </div>
              <div className="flex items-center gap-2">
                <Mail className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span className="font-mono text-[11px] text-emerald-200">support@lavitree.io.vn</span>
              </div>
            </div>
          </div>
        </div>

        {/* Dòng bản quyền & Căn cứ pháp lý Điều 25 Luật SHTT */}
        <div className="mt-12 pt-6 border-t border-emerald-900/60 flex flex-col md:flex-row items-center justify-between gap-4 text-center md:text-left text-[11px] text-emerald-50/80">
          <div className="space-y-1">
            <p className="font-medium text-emerald-100/90">
              © 2026 Lavitree Project. Bản quyền thuộc về Nhóm Nghiên cứu Đồ án Tốt nghiệp PTIT.
            </p>
            <p className="text-[10px] text-emerald-50/75 max-w-3xl leading-relaxed">
              Trích dẫn tài liệu kỹ thuật và khuyến nông phục vụ nghiên cứu khoa học, giáo dục & phi thương mại theo quy định tại Điều 25 Luật Sở hữu trí tuệ Việt Nam. Người nông dân cần đọc kỹ hướng dẫn trên bao bì thuốc bảo vệ thực vật trước khi sử dụng thực tế.
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0 text-[10px]">
            <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-emerald-900/40 border border-emerald-500/30 font-medium text-emerald-300">
              <HeartHandshake className="w-3 h-3 text-emerald-400" /> Nông nghiệp Xanh & Bền vững
            </span>
          </div>
        </div>
      </div>
    </footer>
  );
};

export default AppFooter;
