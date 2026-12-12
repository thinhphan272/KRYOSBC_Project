import React, { useState, useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import {
  KryosBCLogo,
  KryosBCMark,
  KryosBCWordmark,
  Search,
  AlertTriangle,
  ArrowUpRight,
  ChevronDown,
  CheckCircle,
  Eye,
  EyeOff,
} from '../components/MomentumIcons';

function GoogleGIcon({ size = 16, className = '' }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" className={`inline-block shrink-0 ${className}`}>
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}

const SHOWCASE_SLIDES = [
  {
    key: 'gateway',
    label: 'Hạ tầng chuỗi lạnh',
    title: 'Giám sát chuỗi lạnh IoT xuyên suốt theo thời gian thực',
    subtitle: 'Theo dõi liên tục nhiệt độ DHT22, nồng độ khí MQ-4 và định vị GPS từ nông trại đến siêu thị.',
    bgImage: 'https://images.unsplash.com/photo-1586528116311-ad8dd3c8310d?auto=format&fit=crop&w=1600&q=85',
  },
  {
    key: 'consumer',
    label: 'Minh bạch nguồn gốc',
    title: 'Truy xuất hành trình thực phẩm chuẩn xác tới từng đơn vị',
    subtitle: 'Quét mã xác thực độ tươi Arrhenius TTI, chứng nhận VietGAP và lịch sử bảo quản không thể chỉnh sửa.',
    bgImage: 'https://images.unsplash.com/photo-1542838132-92c53300491e?auto=format&fit=crop&w=1600&q=85',
  },
  {
    key: 'enterprise',
    label: 'Điều phối đa vai trò',
    title: 'Kết nối đồng bộ sản xuất, vận tải lạnh và kiểm định chất lượng',
    subtitle: 'Tự động hóa quy trình từ tạo lô hàng, khóa cửa thùng xe an ninh tới xếp kệ ưu tiên hạn dùng FEFO.',
    bgImage: 'https://images.unsplash.com/photo-1553413077-190dd305871c?auto=format&fit=crop&w=1600&q=85',
  },
  {
    key: 'admin',
    label: 'Sổ cái Blockchain',
    title: 'Bảo chứng toàn vẹn dữ liệu bằng chữ ký số ECDSA',
    subtitle: 'Đối soát tự động 5 cơ sở dữ liệu chuyên biệt và lưu dấu kiểm toán bất biến trên toàn chuỗi cung ứng.',
    bgImage: 'https://images.unsplash.com/photo-1558494949-ef010cbdcc31?auto=format&fit=crop&w=1600&q=85',
  },
];

const PORTAL_NAV = [
  { key: 'gateway', path: '/', label: 'Trang chủ' },
  { key: 'consumer', path: '/consumer/login', label: 'Khách hàng' },
  { key: 'enterprise', path: '/enterprise/login', label: 'Doanh nghiệp' },
  { key: 'admin', path: '/admin/login', label: 'Quản trị' },
];

const ENTERPRISE_ROLES = [
  { id: 'LOGISTICS_DRIVER', title: 'Tài xế xe lạnh', code: 'driver_01' },
  { id: 'PRODUCER', title: 'Nông trại sản xuất', code: 'farm_dalat' },
  { id: 'QC_INSPECTOR', title: 'Kiểm định KCS', code: 'qc_gate' },
  { id: 'SHELF_OPERATOR', title: 'Quản lý quầy kệ', code: 'shelf_staff' },
  { id: 'CASHIER', title: 'Thu ngân POS', code: 'pos_01' },
];

export default function AuthPages({
  location,
  navigate,
  authError,
  setAuthError,
  authLoading,
  authView,
  setAuthView,
  authUsername,
  setAuthUsername,
  authPassword,
  setAuthPassword,
  authFullName,
  setAuthFullName,
  authPhone,
  setAuthPhone,
  authConfirmPassword,
  setAuthConfirmPassword,
  enterpriseLoginRole,
  setEnterpriseLoginRole,
  showPassword,
  setShowPassword,
  handleLoginSubmit,
  handleRegisterSubmit,
  handleGoogleSignIn,
}) {
  const isPathAdmin = location.pathname === '/admin/login' || location.pathname === '/admin';
  const isPathEnterprise = location.pathname === '/enterprise/login' || location.pathname === '/enterprise';
  const isPathConsumer = location.pathname === '/consumer/login' || location.pathname === '/consumer';

  const currentPortal = isPathAdmin ? 'admin' : isPathEnterprise ? 'enterprise' : isPathConsumer ? 'consumer' : 'gateway';

  const GOOGLE_CLIENT_ID = (import.meta.env.VITE_GOOGLE_CLIENT_ID || '').trim();
  const [footerPolicyModal, setFooterPolicyModal] = useState(null);
  const [roleDropdownOpen, setRoleDropdownOpen] = useState(false);
  const roleDropdownRef = useRef(null);

  // Tự động chuyển slide mỗi 4 giây cho cột giới thiệu bên trái
  const [slideIndex, setSlideIndex] = useState(0);

  useEffect(() => {
    const idx = SHOWCASE_SLIDES.findIndex((s) => s.key === currentPortal);
    if (idx >= 0) setSlideIndex(idx);
  }, [currentPortal]);

  useEffect(() => {
    const timer = setInterval(() => {
      setSlideIndex((prev) => (prev + 1) % SHOWCASE_SLIDES.length);
    }, 4000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    setAuthError('');
    setAuthUsername('');
    setAuthPassword('');
    if (setAuthConfirmPassword) setAuthConfirmPassword('');
    setShowPassword(false);
    setRoleDropdownOpen(false);
  }, [currentPortal]);

  useEffect(() => {
    function handleOutside(e) {
      if (roleDropdownRef.current && !roleDropdownRef.current.contains(e.target)) {
        setRoleDropdownOpen(false);
      }
    }
    if (roleDropdownOpen) {
      document.addEventListener('mousedown', handleOutside);
    }
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [roleDropdownOpen]);

  useEffect(() => {
    if (!footerPolicyModal) return;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') setFooterPolicyModal(null);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [footerPolicyModal]);

  const triggerRealGoogleSignIn = () => {
    const clientId = GOOGLE_CLIENT_ID;
    if (!clientId) {
      setAuthError('Tính năng đăng nhập bằng Google hiện chưa được kích hoạt trên hệ thống.');
      return;
    }
    if (typeof window !== 'undefined' && window.location?.hostname?.endsWith('.trycloudflare.com')) {
      setAuthError('Google OAuth không hỗ trợ tên miền tạm thời Cloudflare Tunnel. Vui lòng truy cập qua http://localhost:5173.');
      return;
    }
    if (!window.google || !window.google.accounts || !window.google.accounts.oauth2) {
      setAuthError('Đang tải thư viện Google Identity Services... Vui lòng thử lại sau giây lát.');
      return;
    }
    try {
      setAuthError('');
      const tokenClient = window.google.accounts.oauth2.initTokenClient({
        client_id: clientId,
        scope: 'openid email profile',
        callback: async (tokenResponse) => {
          if (tokenResponse.error) {
            setAuthError('Đăng nhập Google thất bại: ' + (tokenResponse.error_description || tokenResponse.error));
            return;
          }
          if (!tokenResponse.access_token) {
            setAuthError('Google không phản hồi Access Token hợp lệ.');
            return;
          }
          try {
            const gRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
              headers: { Authorization: `Bearer ${tokenResponse.access_token}` },
            });
            const realUser = await gRes.json();
            if (!realUser.email) throw new Error('Google không cung cấp địa chỉ email được xác thực.');
            await handleGoogleSignIn({
              email: realUser.email,
              name: realUser.name || realUser.given_name || 'Khách Hàng Google',
              picture: realUser.picture || '',
              accessToken: tokenResponse.access_token,
              sub: realUser.sub,
            });
          } catch (err) {
            setAuthError('Lỗi xác thực tài khoản Google: ' + err.message);
          }
        },
      });
      tokenClient.requestAccessToken({ prompt: 'select_account' });
    } catch (err) {
      setAuthError('Lỗi khởi tạo Google OAuth: ' + err.message);
    }
  };

  const activeSlide = SHOWCASE_SLIDES[slideIndex] || SHOWCASE_SLIDES[0];
  const selectedRoleObj = ENTERPRISE_ROLES.find((r) => r.id === enterpriseLoginRole) || ENTERPRISE_ROLES[0];

  const portalHeading = {
    gateway: {
      title: 'Đăng nhập hệ thống',
      subtitle: 'Chọn cổng truy cập phù hợp với vai trò vận hành của bạn.',
    },
    consumer: {
      title: authView === 'register' ? 'Tạo tài khoản khách hàng' : 'Đăng nhập Khách hàng',
      subtitle: 'Tra cứu độ tươi thực phẩm và lịch sử chuỗi lạnh minh bạch.',
    },
    enterprise: {
      title: 'Đăng nhập Doanh nghiệp',
      subtitle: 'Truy cập không gian vận hành theo vai trò được phân quyền.',
    },
    admin: {
      title: 'Đăng nhập Quản trị viên',
      subtitle: 'Điều hành hạ tầng, cơ sở dữ liệu và phân quyền tài khoản.',
    },
  }[currentPortal];

  const primaryBtnClass =
    'w-full rounded-xl bg-gradient-to-r from-[#0F2933] via-[#134E4A] to-[#2E6F40] hover:brightness-110 py-3 text-[15px] font-semibold text-white shadow-sm transition-all cursor-pointer';

  return (
    <div
      className="min-h-screen w-full relative overflow-hidden font-sans antialiased text-white flex flex-col justify-between"
      style={{
        backgroundColor: '#050A0C',
        backgroundImage:
          'linear-gradient(128deg, #050A0C 0%, #091B21 38%, #103F3C 72%, #236143 100%)',
      }}
    >
      {/* HIỆU ỨNG CHUYỂN SẮC GRADIENT NGHỆ THUẬT + CHẤM LƯỚI TRANG TRÍ ĐỒNG BỘ KRYOSBC */}
      <div className="pointer-events-none fixed inset-0 z-0 overflow-hidden">
        <div className="absolute -top-24 right-[-6%] h-[520px] w-[520px] rounded-full bg-[#14B8A6]/20 blur-[120px]" />
        <div className="absolute top-[36%] right-[4%] h-[420px] w-[420px] rounded-full bg-[#2E6F40]/30 blur-[110px]" />
        <div className="absolute -bottom-28 right-[18%] h-[400px] w-[480px] rounded-full bg-[#34D399]/15 blur-[130px]" />
        <div
          className="hidden xl:block absolute right-6 top-28 bottom-16 w-48 opacity-25"
          style={{
            backgroundImage: 'radial-gradient(rgba(255,255,255,0.55) 1.4px, transparent 1.4px)',
            backgroundSize: '18px 18px',
            maskImage: 'linear-gradient(to left, rgba(0,0,0,0.9), transparent)',
            WebkitMaskImage: 'linear-gradient(to left, rgba(0,0,0,0.9), transparent)',
          }}
        />
      </div>

      {/* LỚP ẢNH NỀN SẮC NÉT BÊN TRÁI HÒA TAN LIỀN MẠCH SANG PHẢI (KHÔNG CÓ LẰNG RANH TÁCH BIỆT) */}
      <div
        className="pointer-events-none fixed inset-y-0 left-0 w-full lg:w-[66%] z-0 hidden lg:block overflow-hidden"
        style={{
          maskImage: 'linear-gradient(to right, rgba(0,0,0,1) 46%, rgba(0,0,0,0.52) 74%, rgba(0,0,0,0) 100%)',
          WebkitMaskImage: 'linear-gradient(to right, rgba(0,0,0,1) 46%, rgba(0,0,0,0.52) 74%, rgba(0,0,0,0) 100%)',
        }}
      >
        {SHOWCASE_SLIDES.map((s, idx) => (
          <img
            key={s.key}
            src={s.bgImage}
            alt={s.title}
            className={`absolute inset-0 h-full w-full object-cover object-center filter brightness-[0.76] contrast-[1.04] transition-opacity duration-1000 ease-in-out ${
              idx === slideIndex ? 'opacity-100' : 'opacity-0'
            }`}
          />
        ))}
        <div className="absolute inset-0 bg-gradient-to-t from-[#050A0C]/95 via-[#050A0C]/30 to-[#050A0C]/35" />
      </div>

      {/* HEADER TRONG SUỐT PHÍA TRÊN */}
      <header className="relative z-20 mx-auto w-full max-w-[1520px] px-6 lg:px-10 xl:px-12 pt-6 pb-2 flex items-center justify-between gap-4">
        <div onClick={() => { setAuthError(''); navigate('/'); }} className="cursor-pointer">
          <KryosBCLogo size={32} lightText />
        </div>

        <div className="flex items-center gap-3">
          <nav className="hidden sm:flex items-center gap-1 rounded-full border border-white/10 bg-white/[0.06] p-1 backdrop-blur-md">
            {PORTAL_NAV.map((s) => (
              <button
                key={s.key}
                type="button"
                onClick={() => { setAuthError(''); navigate(s.path); }}
                className={`px-4 py-1.5 rounded-full text-[13px] font-medium transition-all cursor-pointer ${
                  currentPortal === s.key
                    ? 'bg-white text-slate-900 font-semibold shadow-sm'
                    : 'text-slate-200 hover:text-white'
                }`}
              >
                {s.label}
              </button>
            ))}
          </nav>

          <Link
            to="/trace"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-white/10 hover:bg-white/20 backdrop-blur-md border border-white/15 text-white text-[13px] font-semibold transition-all"
          >
            <Search size={14} />
            <span>Tra cứu nguồn gốc thực phẩm</span>
          </Link>
        </div>
      </header>

      {/* NỘI DUNG CHÍNH: TRÁI CHỮ LỚN + CTA TRA CỨU NGUỒN GỐC THỰC PHẨM | PHẢI THẺ ĐĂNG NHẬP TRẮNG CỐ ĐỊNH */}
      <main className="relative z-10 flex-1 mx-auto w-full max-w-[1520px] px-6 lg:px-10 xl:px-12 py-6 grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-center">
        {/* CỘT TRÁI: CHỮ TO NỔI TRỰC TIẾP TRÊN NỀN ẢNH RÕ NÉT + CTA TRA CỨU NGUỒN GỐC THỰC PHẨM */}
        <div className="hidden lg:flex lg:col-span-7 flex-col justify-end min-h-[500px] pb-4 pr-6 xl:pr-12">
          <div key={activeSlide.key} className="space-y-4 max-w-2xl animate-in fade-in duration-700">
            <p className="text-xs font-semibold uppercase tracking-[0.22em] text-[#6EE7B7]">
              KRYOSBC &bull; {activeSlide.label}
            </p>
            <h1 className="font-heading text-4xl xl:text-[46px] font-bold leading-[1.15] text-white tracking-tight drop-shadow-[0_4px_24px_rgba(0,0,0,0.75)]">
              {activeSlide.title}
            </h1>
            <p className="text-[16px] leading-relaxed text-slate-100/95 max-w-xl drop-shadow-[0_2px_10px_rgba(0,0,0,0.75)]">
              {activeSlide.subtitle}
            </p>
          </div>

          {/* CTA TRA CỨU NGUỒN GỐC THỰC PHẨM PHONG CÁCH TRẮNG MỜ TINH TẾ */}
          <div className="mt-7 max-w-2xl flex flex-wrap items-center gap-4">
            <Link
              to="/trace"
              target="_blank"
              rel="noreferrer"
              className="group inline-flex items-center gap-3.5 rounded-2xl bg-white/10 hover:bg-white/20 backdrop-blur-md border border-white/20 px-6 py-3.5 text-white shadow-lg transition-all"
            >
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/15 text-white">
                <Search size={19} />
              </span>
              <span className="text-[15.5px] font-semibold tracking-tight">
                Tra cứu nguồn gốc thực phẩm ngay
              </span>
              <ArrowUpRight size={18} className="text-white/80 ml-1 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
            </Link>
          </div>

          <div className="mt-8 max-w-2xl flex items-center justify-between gap-6 pt-5 border-t border-white/20">
            <div className="flex items-center gap-4 text-xs font-medium text-slate-300">
              <span>IoT Thời Gian Thực</span>
              <span className="text-white/30">&bull;</span>
              <span>Blockchain ECDSA</span>
              <span className="text-white/30">&bull;</span>
              <span>Chuẩn TTI &amp; FEFO</span>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {SHOWCASE_SLIDES.map((s, idx) => (
                <button
                  key={s.key}
                  type="button"
                  onClick={() => setSlideIndex(idx)}
                  title={s.label}
                  className={`h-2 rounded-full transition-all duration-300 cursor-pointer ${
                    idx === slideIndex ? 'w-6 bg-[#6EE7B7]' : 'w-2 bg-white/35 hover:bg-white/65'
                  }`}
                />
              ))}
            </div>
          </div>
        </div>

        {/* CỘT PHẢI: KHUNG KÍNH MỜ ĐA LỚP ĐỒNG BỘ HOÀN TOÀN VỚI TRANG NGUỒN GỐC THỰC PHẨM */}
        <div className="lg:col-span-5 flex items-center justify-center lg:justify-end">
          <div className="w-full max-w-[492px] rounded-3xl border border-white/25 bg-white/10 backdrop-blur-2xl p-2.5 shadow-[0_28px_80px_rgba(0,0,0,0.42)]">
            <div className="w-full h-[640px] rounded-2xl border border-white/65 bg-white/80 backdrop-blur-2xl text-slate-900 p-7 sm:p-8 shadow-[0_12px_36px_rgba(15,41,51,0.10)] flex flex-col justify-between overflow-hidden">
              {/* Đầu thẻ: Icon chữ K nằm cạnh logo SVG vector KRYOSBC sắc nét ở giữa phía trên */}
              <div className="text-center shrink-0">
                <div className="inline-flex items-center justify-center gap-2.5 mb-3.5">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#0F2933] via-[#134E4A] to-[#2E6F40] text-white shadow-sm">
                    <KryosBCMark size={20} />
                  </span>
                  <KryosBCWordmark height={24} />
                </div>

                <h2 className="font-heading text-[23px] font-semibold text-slate-900 tracking-tight leading-snug">
                  {portalHeading.title}
                </h2>
                <p className="mt-1.5 text-[14px] text-slate-600 leading-relaxed">
                  {portalHeading.subtitle}
                </p>
              </div>

              {/* Thân thẻ cố định chiều cao */}
              <div className="flex-1 flex flex-col justify-center py-3 min-h-0 overflow-visible">
                {authError && (
                  <div className="mb-3 flex items-start gap-2 rounded-xl border border-rose-300/70 bg-rose-50/85 backdrop-blur-md p-3 text-[13px] font-medium text-rose-700 shrink-0">
                    <AlertTriangle size={16} className="shrink-0 mt-0.5 text-rose-600" />
                    <span>{authError}</span>
                  </div>
                )}

                {/* CỔNG CHỌN (GATEWAY) */}
                {currentPortal === 'gateway' && (
                  <div className="space-y-3">
                    <button
                      type="button"
                      onClick={() => { setAuthError(''); navigate('/consumer/login'); }}
                      className="w-full flex items-center justify-between rounded-xl border border-white/75 bg-white/60 hover:bg-white/85 backdrop-blur-md px-4 py-3.5 text-left shadow-sm transition-all cursor-pointer"
                    >
                      <div>
                        <div className="text-[15px] font-semibold text-slate-900">
                          Khách hàng tiêu dùng
                        </div>
                        <div className="text-[13px] text-slate-600 mt-0.5">
                          Tra cứu độ tươi &amp; đăng nhập bằng Google
                        </div>
                      </div>
                      <ArrowUpRight size={18} className="text-slate-500 shrink-0" />
                    </button>

                    <button
                      type="button"
                      onClick={() => { setAuthError(''); navigate('/enterprise/login'); }}
                      className="w-full flex items-center justify-between rounded-xl border border-white/75 bg-white/60 hover:bg-white/85 backdrop-blur-md px-4 py-3.5 text-left shadow-sm transition-all cursor-pointer"
                    >
                      <div>
                        <div className="text-[15px] font-semibold text-slate-900">
                          Cán bộ doanh nghiệp
                        </div>
                        <div className="text-[13px] text-slate-600 mt-0.5">
                          Tài xế xe lạnh, Nông trại, KCS, Quầy kệ, Thu ngân
                        </div>
                      </div>
                      <ArrowUpRight size={18} className="text-slate-500 shrink-0" />
                    </button>

                    <button
                      type="button"
                      onClick={() => { setAuthError(''); navigate('/admin/login'); }}
                      className="w-full flex items-center justify-between rounded-xl bg-gradient-to-r from-[#0F2933] via-[#134E4A] to-[#2E6F40] hover:brightness-110 px-4 py-3.5 text-left text-white shadow-sm transition-all cursor-pointer"
                    >
                      <div>
                        <div className="text-[15px] font-semibold">
                          Quản trị viên hệ thống
                        </div>
                        <div className="text-[13px] text-slate-200 mt-0.5">
                          Quản trị cơ sở dữ liệu &amp; phân quyền tài khoản
                        </div>
                      </div>
                      <ArrowUpRight size={18} className="text-white/80 shrink-0" />
                    </button>

                    <Link
                      to="/trace"
                      target="_blank"
                      rel="noreferrer"
                      className="w-full flex items-center justify-between rounded-xl border border-white/75 bg-white/60 hover:bg-white/85 backdrop-blur-md px-4 py-3 text-left shadow-sm transition-all"
                    >
                      <div className="flex items-center gap-3">
                        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-900/[0.06] text-[#134E4A]">
                          <Search size={18} />
                        </span>
                        <div>
                          <div className="text-[14.5px] font-semibold text-slate-900">
                            Tra cứu nguồn gốc thực phẩm
                          </div>
                          <div className="text-[12.5px] text-slate-600">
                            Nhập mã lô để xem lịch sử chuỗi lạnh &amp; độ tươi
                          </div>
                        </div>
                      </div>
                      <ArrowUpRight size={18} className="text-slate-500 shrink-0" />
                    </Link>
                  </div>
                )}

                {/* CỔNG ADMIN */}
                {currentPortal === 'admin' && (
                  <form onSubmit={(e) => { e.preventDefault(); handleLoginSubmit(e); }} className="space-y-4">
                    <div>
                      <label className="text-[13.5px] font-medium text-slate-700 block mb-1.5">
                        Tài khoản quản trị
                      </label>
                      <input
                        type="text"
                        required
                        value={authUsername}
                        onChange={(e) => setAuthUsername(e.target.value)}
                        placeholder="Nhập username quản trị"
                        className="w-full rounded-xl border border-white/80 bg-white/75 backdrop-blur-md px-4 py-3 text-[15px] text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white/95 focus:border-[#134E4A] transition-all"
                      />
                    </div>

                    <div>
                      <label className="text-[13.5px] font-medium text-slate-700 block mb-1.5">
                        Mật khẩu
                      </label>
                      <div className="relative">
                        <input
                          type={showPassword ? 'text' : 'password'}
                          required
                          value={authPassword}
                          onChange={(e) => setAuthPassword(e.target.value)}
                          placeholder="Nhập mật khẩu"
                          className="w-full rounded-xl border border-white/80 bg-white/75 backdrop-blur-md pl-4 pr-11 py-3 text-[15px] text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white/95 focus:border-[#134E4A] transition-all"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword(!showPassword)}
                          aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                          className="absolute inset-y-0 right-0 flex items-center px-3.5 text-slate-500 hover:text-[#134E4A] transition-colors cursor-pointer"
                        >
                          {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                        </button>
                      </div>
                    </div>

                    <button type="submit" disabled={authLoading} className={`${primaryBtnClass} mt-2`}>
                      {authLoading ? 'Đang xác thực...' : 'Đăng nhập Quản trị'}
                    </button>
                  </form>
                )}

                {/* CỔNG DOANH NGHIỆP */}
                {currentPortal === 'enterprise' && (
                  <form onSubmit={(e) => { e.preventDefault(); handleLoginSubmit(e); }} className="space-y-3.5">
                    <div className="relative" ref={roleDropdownRef}>
                      <div className="flex items-center justify-between mb-1.5">
                        <label className="text-[13.5px] font-medium text-slate-700">
                          Vai trò vận hành
                        </label>
                        <span className="text-[12.5px] text-[#134E4A] font-medium">
                          {selectedRoleObj.code}
                        </span>
                      </div>

                      <button
                        type="button"
                        onClick={() => setRoleDropdownOpen((prev) => !prev)}
                        className="w-full flex items-center justify-between rounded-xl border border-white/80 bg-white/75 hover:bg-white/90 backdrop-blur-md px-4 py-3 text-[15px] font-medium text-slate-900 transition-all cursor-pointer focus:outline-none focus:border-[#134E4A]"
                      >
                        <span className="truncate">{selectedRoleObj.title}</span>
                        <ChevronDown
                          size={18}
                          className={`text-slate-500 shrink-0 transition-transform duration-200 ${
                            roleDropdownOpen ? 'rotate-180 text-[#134E4A]' : ''
                          }`}
                        />
                      </button>

                      {roleDropdownOpen && (
                        <div className="absolute left-0 right-0 top-full mt-1.5 z-50 rounded-xl border border-white/70 bg-white/95 backdrop-blur-2xl p-1.5 shadow-[0_18px_42px_rgba(15,23,42,0.18)] animate-in fade-in zoom-in-95 duration-150">
                          {ENTERPRISE_ROLES.map((role) => {
                            const isSelected = role.id === enterpriseLoginRole;
                            return (
                              <button
                                type="button"
                                key={role.id}
                                onClick={() => {
                                  setEnterpriseLoginRole(role.id);
                                  setAuthError('');
                                  setRoleDropdownOpen(false);
                                }}
                                className={`w-full flex items-center justify-between rounded-lg px-3.5 py-2.5 text-left text-[14px] transition-colors cursor-pointer ${
                                  isSelected
                                    ? 'bg-[#134E4A]/10 text-[#134E4A] font-semibold'
                                    : 'text-slate-700 hover:bg-slate-100/80 font-medium'
                                }`}
                              >
                                <div className="flex items-center gap-2 min-w-0">
                                  <span className="truncate">{role.title}</span>
                                  <span className="text-[12px] text-slate-400">
                                    ({role.code})
                                  </span>
                                </div>
                                {isSelected && <CheckCircle size={16} className="text-[#134E4A] shrink-0" />}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    <div>
                      <label className="text-[13.5px] font-medium text-slate-700 block mb-1.5">
                        Tên đăng nhập
                      </label>
                      <input
                        type="text"
                        required
                        value={authUsername}
                        onChange={(e) => setAuthUsername(e.target.value)}
                        placeholder="Nhập username doanh nghiệp"
                        className="w-full rounded-xl border border-white/80 bg-white/75 backdrop-blur-md px-4 py-3 text-[15px] text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white/95 focus:border-[#134E4A] transition-all"
                      />
                    </div>

                    <div>
                      <label className="text-[13.5px] font-medium text-slate-700 block mb-1.5">
                        Mật khẩu
                      </label>
                      <div className="relative">
                        <input
                          type={showPassword ? 'text' : 'password'}
                          required
                          value={authPassword}
                          onChange={(e) => setAuthPassword(e.target.value)}
                          placeholder="Nhập mật khẩu"
                          className="w-full rounded-xl border border-white/80 bg-white/75 backdrop-blur-md pl-4 pr-11 py-3 text-[15px] text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white/95 focus:border-[#134E4A] transition-all"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword(!showPassword)}
                          aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                          className="absolute inset-y-0 right-0 flex items-center px-3.5 text-slate-500 hover:text-[#134E4A] transition-colors cursor-pointer"
                        >
                          {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                        </button>
                      </div>
                    </div>

                    <button type="submit" disabled={authLoading} className={`${primaryBtnClass} mt-1`}>
                      {authLoading ? 'Đang xác thực...' : 'Đăng nhập'}
                    </button>
                  </form>
                )}

                {/* CỔNG KHÁCH HÀNG */}
                {currentPortal === 'consumer' && (
                  <div className="space-y-3.5">
                    {authView === 'login' ? (
                      <>
                        <button
                          type="button"
                          onClick={() => triggerRealGoogleSignIn()}
                          disabled={authLoading}
                          className="w-full flex items-center justify-center gap-2.5 rounded-xl bg-gradient-to-b from-[#23272D] to-[#0B0E11] hover:brightness-110 py-3 px-4 text-[14px] font-semibold text-white shadow-sm transition-all cursor-pointer"
                        >
                          <GoogleGIcon size={17} />
                          <span>Đăng nhập bằng Google</span>
                        </button>

                        <div className="flex items-center gap-3 py-1">
                          <div className="flex-1 h-px bg-slate-300/60" />
                          <span className="text-[12.5px] font-medium text-slate-500">
                            hoặc đăng nhập bằng tài khoản
                          </span>
                          <div className="flex-1 h-px bg-slate-300/60" />
                        </div>

                        <form onSubmit={(e) => { e.preventDefault(); handleLoginSubmit(e); }} className="space-y-3.5">
                          <div>
                            <label className="text-[13.5px] font-medium text-slate-700 block mb-1.5">
                              Email / Tên đăng nhập
                            </label>
                            <input
                              type="text"
                              required
                              value={authUsername}
                              onChange={(e) => setAuthUsername(e.target.value)}
                              placeholder="Nhập email hoặc tên đăng nhập"
                              className="w-full rounded-xl border border-white/80 bg-white/75 backdrop-blur-md px-4 py-2.5 text-[15px] text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white/95 focus:border-[#134E4A] transition-all"
                            />
                          </div>

                          <div>
                            <label className="text-[13.5px] font-medium text-slate-700 block mb-1.5">
                              Mật khẩu
                            </label>
                            <div className="relative">
                              <input
                                type={showPassword ? 'text' : 'password'}
                                required
                                value={authPassword}
                                onChange={(e) => setAuthPassword(e.target.value)}
                                placeholder="Nhập mật khẩu"
                                className="w-full rounded-xl border border-white/80 bg-white/75 backdrop-blur-md pl-4 pr-11 py-2.5 text-[15px] text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white/95 focus:border-[#134E4A] transition-all"
                              />
                              <button
                                type="button"
                                onClick={() => setShowPassword(!showPassword)}
                                aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                                className="absolute inset-y-0 right-0 flex items-center px-3.5 text-slate-500 hover:text-[#134E4A] transition-colors cursor-pointer"
                              >
                                {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                              </button>
                            </div>
                          </div>

                          <button type="submit" disabled={authLoading} className={primaryBtnClass}>
                            {authLoading ? 'Đang xử lý...' : 'Đăng nhập'}
                          </button>
                        </form>
                      </>
                    ) : (
                      <form onSubmit={(e) => { e.preventDefault(); handleRegisterSubmit(e); }} className="space-y-3">
                        <div className="grid grid-cols-2 gap-3">
                          <div>
                            <label className="text-[13px] font-medium text-slate-700 block mb-1">
                              Tên đăng nhập
                            </label>
                            <input
                              type="text"
                              required
                              value={authUsername}
                              onChange={(e) => setAuthUsername(e.target.value)}
                              placeholder="username"
                              className="w-full rounded-xl border border-white/80 bg-white/75 backdrop-blur-md px-3.5 py-2.5 text-[14px] text-slate-900 placeholder:text-slate-400 focus:bg-white/95 focus:border-[#134E4A] focus:outline-none"
                            />
                          </div>
                          <div>
                            <label className="text-[13px] font-medium text-slate-700 block mb-1">
                              Số điện thoại
                            </label>
                            <input
                              type="tel"
                              value={authPhone}
                              onChange={(e) => setAuthPhone(e.target.value)}
                              placeholder="09xx xxx xxx"
                              className="w-full rounded-xl border border-white/80 bg-white/75 backdrop-blur-md px-3.5 py-2.5 text-[14px] text-slate-900 placeholder:text-slate-400 focus:bg-white/95 focus:border-[#134E4A] focus:outline-none"
                            />
                          </div>
                        </div>
                        <div>
                          <label className="text-[13px] font-medium text-slate-700 block mb-1">
                            Họ và tên
                          </label>
                          <input
                            type="text"
                            required
                            value={authFullName}
                            onChange={(e) => setAuthFullName(e.target.value)}
                            placeholder="Nguyễn Văn A"
                            className="w-full rounded-xl border border-white/80 bg-white/75 backdrop-blur-md px-3.5 py-2.5 text-[14px] text-slate-900 placeholder:text-slate-400 focus:bg-white/95 focus:border-[#134E4A] focus:outline-none"
                          />
                        </div>
                        <div className="grid grid-cols-2 gap-3">
                          <div>
                            <label className="text-[13px] font-medium text-slate-700 block mb-1">
                              Mật khẩu
                            </label>
                            <div className="relative">
                              <input
                                type={showPassword ? 'text' : 'password'}
                                required
                                value={authPassword}
                                onChange={(e) => setAuthPassword(e.target.value)}
                                placeholder="••••••"
                                className="w-full rounded-xl border border-white/80 bg-white/75 backdrop-blur-md pl-3.5 pr-9 py-2.5 text-[14px] text-slate-900 placeholder:text-slate-400 focus:bg-white/95 focus:border-[#134E4A] focus:outline-none"
                              />
                              <button
                                type="button"
                                onClick={() => setShowPassword(!showPassword)}
                                aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                                className="absolute inset-y-0 right-0 flex items-center px-2.5 text-slate-500 hover:text-[#134E4A] cursor-pointer"
                              >
                                {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                              </button>
                            </div>
                          </div>
                          <div>
                            <label className="text-[13px] font-medium text-slate-700 block mb-1">
                              Xác nhận
                            </label>
                            <input
                              type={showPassword ? 'text' : 'password'}
                              required
                              value={authConfirmPassword}
                              onChange={(e) => setAuthConfirmPassword(e.target.value)}
                              placeholder="••••••"
                              className="w-full rounded-xl border border-white/80 bg-white/75 backdrop-blur-md px-3.5 py-2.5 text-[14px] text-slate-900 placeholder:text-slate-400 focus:bg-white/95 focus:border-[#134E4A] focus:outline-none"
                            />
                          </div>
                        </div>

                        <button type="submit" disabled={authLoading} className={`${primaryBtnClass} mt-1`}>
                          {authLoading ? 'Đang tạo...' : 'Đăng ký tài khoản'}
                        </button>
                      </form>
                    )}
                  </div>
                )}
              </div>

              {/* Chân thẻ cố định */}
              <div className="pt-3.5 border-t border-slate-300/50 text-center text-[13.5px] text-slate-600 shrink-0 space-y-1.5">
                {currentPortal === 'consumer' ? (
                  <div>
                    {authView === 'login' ? (
                      <>
                        Chưa có tài khoản?{' '}
                        <button
                          type="button"
                          onClick={() => { setAuthView('register'); setAuthError(''); }}
                          className="font-semibold text-[#134E4A] hover:underline cursor-pointer"
                        >
                          Đăng ký ngay
                        </button>
                      </>
                    ) : (
                      <>
                        Đã có tài khoản?{' '}
                        <button
                          type="button"
                          onClick={() => { setAuthView('login'); setAuthError(''); }}
                          className="font-semibold text-[#134E4A] hover:underline cursor-pointer"
                        >
                          Đăng nhập
                        </button>
                      </>
                    )}
                  </div>
                ) : currentPortal !== 'gateway' ? (
                  <button
                    type="button"
                    onClick={() => { setAuthError(''); navigate('/'); }}
                    className="font-semibold text-slate-700 hover:text-[#134E4A] cursor-pointer"
                  >
                    &larr; Quay lại chọn cổng truy cập
                  </button>
                ) : (
                  <div className="flex items-center justify-center gap-4 text-[12px]">
                    <button type="button" onClick={() => setFooterPolicyModal('privacy')} className="hover:text-slate-900 cursor-pointer">
                      Bảo mật
                    </button>
                    <span>&bull;</span>
                    <button type="button" onClick={() => setFooterPolicyModal('terms')} className="hover:text-slate-900 cursor-pointer">
                      Điều khoản
                    </button>
                    <span>&bull;</span>
                    <Link to="/trace" className="hover:text-slate-900">
                      Cổng tra cứu
                    </Link>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </main>

      {/* FOOTER TỐI GIẢN */}
      <footer className="relative z-10 mx-auto w-full max-w-[1520px] px-6 lg:px-10 xl:px-12 py-4 flex items-center justify-between text-[11.5px] text-slate-400">
        <span>&copy; 2026 KRYOSBC. Nền tảng chuỗi lạnh &amp; truy xuất nguồn gốc Blockchain.</span>
        <div className="flex items-center gap-4">
          <button type="button" onClick={() => setFooterPolicyModal('privacy')} className="hover:text-white cursor-pointer">
            Bảo mật
          </button>
          <button type="button" onClick={() => setFooterPolicyModal('terms')} className="hover:text-white cursor-pointer">
            Điều khoản
          </button>
        </div>
      </footer>

      {footerPolicyModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-2xl space-y-4 text-left text-slate-800">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="text-base font-bold text-slate-900">
                {footerPolicyModal === 'privacy' ? 'Chính sách bảo mật KRYOSBC' : 'Điều khoản vận hành chuỗi lạnh'}
              </h3>
              <button type="button" onClick={() => setFooterPolicyModal(null)} className="text-slate-400 hover:text-slate-700 cursor-pointer text-lg leading-none">
                &times;
              </button>
            </div>
            <p className="text-xs leading-relaxed text-slate-600">
              {footerPolicyModal === 'privacy'
                ? 'Thông tin định danh được mã hóa qua JWT HMAC-SHA256. Nhật ký cảm biến IoT và chứng thư chất lượng được băm SHA-256 + ký số ECDSA P-256 trên sổ cái bất biến để phục vụ truy xuất nguồn gốc minh bạch.'
                : 'Mọi thao tác vận chuyển, kiểm định TTI Arrhenius, xếp kệ FEFO và thanh toán POS đều gắn với vai trò RBAC thực tế và được lưu dấu kiểm toán theo thời gian thực.'}
            </p>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setFooterPolicyModal(null)}
                className="px-4 py-2 rounded-lg bg-[#134E4A] hover:bg-[#0F3D3A] text-white text-xs font-semibold cursor-pointer"
              >
                Đóng
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
