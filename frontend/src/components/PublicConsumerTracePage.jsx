import React, { useEffect, useState } from 'react';
import { useParams, Link, useNavigate, useLocation } from 'react-router-dom';
import {
  KryosBCMark,
  KryosBCLogo,
  KryosBCWordmark,
  ShieldCheck,
  AlertTriangle,
  Thermometer,
  CheckCircle,
  ChevronLeft,
  MapPin,
  Clock,
  Sun,
  Moon,
  ArrowUpRight,
  Search,
} from './MomentumIcons';
import { traceByCode } from '../services/api';
import { DualAxisTelemetryChart } from './ColdChainWidgets';
import { resolveFoodBatchMedia, CONSUMER_LOGIN_BG } from '../utils/foodMediaResolver';

const DEFAULT_FOOD_BG = CONSUMER_LOGIN_BG;

const KRYOS_BG_STYLE = {
  backgroundColor: '#050A0C',
  backgroundImage: 'linear-gradient(128deg, #050A0C 0%, #091B21 38%, #103F3C 72%, #236143 100%)',
};

/**
 * Cổng Truy Xuất Nguồn Gốc Công Khai Độc Lập cho Người Tiêu Dùng (/trace/:code)
 * Thiết kế chuẩn phong cách Momentum: Bo góc 28px, Warm Orange #134E4A, phông chữ Plus Jakarta Sans.
 * Hỗ trợ mở trực tiếp khi quét mã QR trên điện thoại mà không yêu cầu đăng nhập.
 */
const formatBlockchainStage = (eventType, details, actor, actorRole) => {
  const normalizedType = String(eventType || '').toUpperCase();
  const normalizedRole = String(actorRole || '').toUpperCase();
  const rawDetails = String(details || '').trim();
  const cleanDetails = rawDetails && !/^[A-Z0-9_]+$/.test(rawDetails) ? rawDetails : '';

  const neutralBadge =
    'bg-slate-900/[0.06] text-slate-700 border border-slate-300/60 dark:bg-white/10 dark:text-slate-200 dark:border-white/15';
  const alertBadge =
    'bg-red-500/15 text-red-700 border border-red-300/60 dark:bg-red-500/15 dark:text-red-300 dark:border-red-500/30';

  let stageName = 'Giai đoạn: Khởi tạo nguồn gốc lô hàng';
  let description = cleanDetails || 'Khai báo thông tin lô hàng tại cơ sở sản xuất và thiết lập chứng thực chuỗi lạnh.';
  let signer = actor || 'Cơ sở sản xuất nông trại';
  let badgeColor = neutralBadge;

  if (normalizedType.includes('CONFIRM_RECALL')) {
    stageName = 'Giai đoạn thu hồi: Nông trại xác nhận tiếp nhận lô thu hồi';
    description = cleanDetails || 'Cơ sở sản xuất đã xác nhận tiếp nhận lại lô hàng thu hồi và khóa toàn bộ mã tem lưu hành.';
    signer = actor || 'Cơ sở sản xuất nông trại';
    badgeColor = alertBadge;
  } else if (normalizedType.includes('QC_SMART_CONTRACT_REJECTED') || (normalizedType.includes('QC') && normalizedType.includes('REJECT'))) {
    stageName = 'Giai đoạn 3: Kiểm định KCS từ chối nhập kho & yêu cầu thu hồi';
    description = cleanDetails || 'Lô hàng không đạt tiêu chuẩn kiểm định tại cổng tiếp nhận siêu thị, đã phát lệnh trả hàng về cơ sở sản xuất.';
    signer = actor || 'Bộ phận kiểm định KCS';
    badgeColor = alertBadge;
  } else if (normalizedType.includes('RECALL')) {
    stageName = 'Cảnh báo khẩn cấp: Phát lệnh thu hồi & phong tỏa lô hàng';
    description = cleanDetails || 'Phát lệnh thu hồi khẩn cấp trên toàn chuỗi cung ứng và đưa toàn bộ mã định danh vào danh sách thu hồi.';
    signer = actor || 'Trung tâm kiểm soát an toàn thực phẩm';
    badgeColor = alertBadge;
  } else if (normalizedType.includes('UNAUTHORIZED_DOOR') || normalizedType.includes('BREACH')) {
    stageName = 'Cảnh báo an ninh chuỗi lạnh: Mở cửa thùng xe trái phép';
    description = cleanDetails || 'Phát hiện sự kiện mở cửa thùng xe lạnh khi chưa tới điểm đích và chưa có phê duyệt của quản trị viên.';
    signer = actor || 'Hệ thống giám sát an ninh IoT';
    badgeColor = alertBadge;
  } else if (normalizedType.includes('GENESIS')) {
    stageName = 'Giai đoạn 1: Khai báo nguồn gốc tại nông trại';
    description = cleanDetails || 'Khai báo lô hàng đạt tiêu chuẩn VietGAP/GlobalGAP tại vùng trồng và niêm phong nguồn gốc điện tử.';
    signer = actor || 'Cơ sở sản xuất nông trại';
    badgeColor = neutralBadge;
  } else if (normalizedType.includes('COLD_CHAIN') || normalizedType.includes('OTA') || normalizedType.includes('DRIVER') || normalizedType.includes('TRUCK') || normalizedRole.includes('LOGISTICS') || normalizedRole.includes('DRIVER')) {
    stageName = 'Giai đoạn 2: Bàn giao vận tải xe lạnh';
    description = cleanDetails || 'Đồng bộ quy chuẩn vi khí hậu xuống thùng xe lạnh, cảm biến IoT giám sát nhiệt độ và khí sinh học liên tục.';
    signer = actor || 'Tài xế đội xe lạnh Logistics';
    badgeColor = neutralBadge;
  } else if (normalizedType.includes('QC') || normalizedRole.includes('QC')) {
    stageName = 'Giai đoạn 3: Kiểm định chất lượng tiếp nhận siêu thị';
    description = cleanDetails || 'Đối soát vi khí hậu hành trình xe lạnh, thẩm định chỉ số độ tươi TTI và xác nhận đủ tiêu chuẩn nhập kho.';
    signer = actor || 'Bộ phận kiểm định KCS';
    badgeColor = neutralBadge;
  } else if (normalizedType.includes('SHELF') || normalizedRole.includes('SHELF')) {
    stageName = 'Giai đoạn 4: Trưng bày quầy kệ thông minh (FEFO)';
    description = cleanDetails || 'Đưa hàng lên quầy kệ thông minh, tự động phân luồng theo hạn dùng thực tế để ưu tiên hàng cần bán trước.';
    signer = actor || 'Nhân viên quản lý quầy kệ';
    badgeColor = neutralBadge;
  } else if (normalizedType.includes('POS') || normalizedRole.includes('CASHIER')) {
    stageName = 'Giai đoạn 5: Thanh toán bán lẻ & hủy niêm phong tem';
    description = cleanDetails || 'Quét mã tem tại quầy thu ngân, xác thực thanh toán chống trùng lặp và hoàn tất vòng đời sản phẩm.';
    signer = actor || 'Thu ngân quầy thanh toán';
    badgeColor = neutralBadge;
  }

  // Loại bỏ các enum kỹ thuật tiếng Anh trong chuỗi tên tác nhân
  signer = String(signer)
    .replace(/\s*\((PRODUCER|LOGISTICS_DRIVER|QC_INSPECTOR|SHELF_OPERATOR|CASHIER|ADMIN|CONSUMER)\)/gi, '')
    .trim();

  return { stageName, description, signer, badgeColor };
};

export default function PublicConsumerTracePage() {
  const { code } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const isReadonlyPreview = new URLSearchParams(location.search).get('readonly') === '1';
  const [traceData, setTraceData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [searchCodeInput, setSearchCodeInput] = useState(code || '');
  const [activeTab, setActiveTab] = useState('overview');
  const [isDark, setIsDark] = useState(() => {
    try {
      return localStorage.getItem('smartchain_theme_v2') === 'dark';
    } catch (e) {
      return false;
    }
  });

  const applyPublicTheme = (nextDark) => {
    try {
      const root = document.documentElement;
      const meta = document.querySelector('meta[name="color-scheme"]');
      if (nextDark) {
        root.classList.add('dark');
        root.setAttribute('data-theme', 'dark');
        root.style.colorScheme = 'dark';
        if (document.body) document.body.classList.add('dark');
        if (meta) meta.setAttribute('content', 'dark');
        localStorage.setItem('smartchain_theme_v2', 'dark');
      } else {
        root.classList.remove('dark');
        root.setAttribute('data-theme', 'light');
        root.style.colorScheme = 'only light';
        if (document.body) document.body.classList.remove('dark');
        if (meta) meta.setAttribute('content', 'only light');
        localStorage.setItem('smartchain_theme_v2', 'light');
      }
    } catch (e) {}
  };

  const handleToggleTheme = () => {
    const nextDark = !isDark;
    setIsDark(nextDark);
    applyPublicTheme(nextDark);
  };

  useEffect(() => {
    applyPublicTheme(isDark);
  }, [isDark]);

  useEffect(() => {
    let mounted = true;
    setLoading(true);
    setErrorMsg('');
    setActiveTab('overview');

    const loadTrace = async () => {
      try {
        const targetCode = (code || '').trim();
        if (!targetCode) {
          if (mounted) {
            setTraceData(null);
            setErrorMsg('');
            setLoading(false);
          }
          return;
        }
        if (mounted) setSearchCodeInput(targetCode);
        const res = await traceByCode(targetCode, { readonly: isReadonlyPreview });
        if (mounted) {
          setTraceData(res);
          setLoading(false);
        }
      } catch (err) {
        if (mounted) {
          setErrorMsg(err?.response?.data?.message || 'Không tìm thấy dữ liệu cho mã lô hàng hoặc mã tem này.');
          setLoading(false);
        }
      }
    };

    loadTrace();
    return () => {
      mounted = false;
    };
  }, [code, isReadonlyPreview]);

  const handleTraceSubmit = (e) => {
    e.preventDefault();
    let trimmed = (searchCodeInput || '').trim();
    if (trimmed.includes('/trace/')) {
      trimmed = trimmed.split('/trace/').pop().split('?')[0].split('#')[0].trim();
    }
    if (trimmed) {
      navigate(`/trace/${encodeURIComponent(trimmed.toUpperCase())}`);
    }
  };

  const CARD =
    'rounded-2xl border border-white/65 bg-white/75 p-6 shadow-[0_12px_36px_rgba(15,41,51,0.08)] backdrop-blur-2xl dark:border-white/15 dark:bg-white/[0.08] dark:shadow-[0_14px_40px_rgba(0,0,0,0.28)]';

  if (loading) {
    return (
      <div
        className="min-h-screen relative overflow-hidden font-sans antialiased text-white flex items-center justify-center p-6"
        style={KRYOS_BG_STYLE}
      >
        <div className="pointer-events-none fixed inset-0 z-0 overflow-hidden">
          <div className="absolute -top-24 right-[-6%] h-[520px] w-[520px] rounded-full bg-[#14B8A6]/20 blur-[120px]" />
          <div className="absolute top-[36%] right-[4%] h-[420px] w-[420px] rounded-full bg-[#2E6F40]/30 blur-[110px]" />
        </div>
        <div className="relative z-10 rounded-2xl bg-white text-slate-900 p-9 shadow-[0_24px_70px_rgba(0,0,0,0.5)] text-center max-w-md w-full space-y-4">
          <div className="inline-flex items-center justify-center gap-2.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#0F2933] via-[#134E4A] to-[#2E6F40] text-white shadow-sm">
              <KryosBCMark size={20} />
            </span>
            <KryosBCWordmark height={24} />
          </div>
          <div className="w-11 h-11 border-[3px] border-[#134E4A] border-t-transparent rounded-full animate-spin mx-auto" />
          <div>
            <h3 className="font-heading font-bold text-slate-900 text-lg">
              Đang xác thực dữ liệu truy xuất
            </h3>
            <p className="text-[13px] font-mono text-slate-500 mt-1.5">
              Mã tra cứu: {code}
            </p>
          </div>
        </div>
      </div>
    );
  }

  if (errorMsg || !traceData) {
    return (
      <div
        className="min-h-screen w-full relative overflow-hidden font-sans antialiased text-white flex flex-col justify-between"
        style={KRYOS_BG_STYLE}
      >
        {/* Hiệu ứng chuyển sắc đồng bộ hoàn toàn với trang đăng nhập */}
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

        {/* Ảnh nền sắc nét hòa chuyển sang phải giống trang đăng nhập */}
        <div
          className="pointer-events-none fixed inset-y-0 left-0 w-full lg:w-[66%] z-0 hidden lg:block overflow-hidden"
          style={{
            maskImage: 'linear-gradient(to right, rgba(0,0,0,1) 46%, rgba(0,0,0,0.52) 74%, rgba(0,0,0,0) 100%)',
            WebkitMaskImage: 'linear-gradient(to right, rgba(0,0,0,1) 46%, rgba(0,0,0,0.52) 74%, rgba(0,0,0,0) 100%)',
          }}
        >
          <img
            src={DEFAULT_FOOD_BG}
            alt="KRYOSBC Food Traceability"
            className="absolute inset-0 h-full w-full object-cover object-center filter brightness-[0.74] contrast-[1.04]"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#050A0C]/95 via-[#050A0C]/35 to-[#050A0C]/40" />
        </div>

        {/* Header đồng bộ */}
        <header className="relative z-20 mx-auto w-full max-w-[1520px] px-6 lg:px-10 xl:px-12 pt-6 pb-2 flex items-center justify-between gap-4">
          <Link to="/" className="cursor-pointer">
            <KryosBCLogo size={32} lightText />
          </Link>

          <div className="flex items-center gap-3">
            <Link
              to="/"
              className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-white/10 hover:bg-white/20 backdrop-blur-md border border-white/15 text-white text-[13px] font-semibold transition-all"
            >
              <ChevronLeft size={14} />
              <span>Đăng nhập hệ thống</span>
            </Link>
          </div>
        </header>

        {/* Bố cục 2 cột: Trái giới thiệu rõ ràng | Phải khung kính mờ nhập liệu cỡ lớn */}
        <main className="relative z-10 flex-1 mx-auto w-full max-w-[1520px] px-6 lg:px-10 xl:px-12 py-6 grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-center">
          <div className="hidden lg:flex lg:col-span-6 flex-col justify-end min-h-[480px] pb-6 pr-6 xl:pr-10">
            <div className="space-y-4 max-w-2xl">
              <p className="text-xs font-semibold uppercase tracking-[0.22em] text-[#6EE7B7]">
                KRYOSBC &bull; TRUY XUẤT MINH BẠCH
              </p>
              <h1 className="font-heading text-4xl xl:text-[46px] font-bold leading-[1.15] text-white tracking-tight drop-shadow-[0_4px_24px_rgba(0,0,0,0.75)]">
                Tra cứu nguồn gốc thực phẩm &amp; nhật ký chuỗi lạnh toàn trình
              </h1>
              <p className="text-[16px] leading-relaxed text-slate-100/95 max-w-xl drop-shadow-[0_2px_10px_rgba(0,0,0,0.75)]">
                Kiểm chứng xuất xứ nông trại, lịch sử nhiệt độ vận chuyển IoT, chỉ số độ tươi TTI và chữ ký số ECDSA trên sổ cái bất biến.
              </p>
            </div>

            <div className="mt-10 max-w-2xl flex items-center gap-4 pt-5 border-t border-white/20 text-xs font-medium text-slate-300">
              <span>IoT Thời Gian Thực</span>
              <span className="text-white/30">&bull;</span>
              <span>Blockchain ECDSA</span>
              <span className="text-white/30">&bull;</span>
              <span>Chuẩn TTI &amp; FEFO</span>
            </div>
          </div>

          <div className="lg:col-span-6 flex items-center justify-center lg:justify-end">
            <div className="w-full max-w-[600px] rounded-3xl border border-white/25 bg-white/10 backdrop-blur-2xl p-3 shadow-[0_28px_80px_rgba(0,0,0,0.42)]">
              <div className="w-full rounded-2xl border border-white/65 bg-white/80 backdrop-blur-2xl text-slate-900 p-8 sm:p-10 lg:p-11 shadow-[0_12px_36px_rgba(15,41,51,0.10)] space-y-6">
                <div className="text-center">
                  <div className="inline-flex items-center justify-center gap-3 mb-4">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#0F2933] via-[#134E4A] to-[#2E6F40] text-white shadow-sm">
                      <KryosBCMark size={22} />
                    </span>
                    <KryosBCWordmark height={26} />
                  </div>

                  <h2 className="font-heading text-[26px] sm:text-[28px] font-semibold text-slate-900 tracking-tight leading-snug">
                    Tra cứu nguồn gốc thực phẩm
                  </h2>
                  <p className="mt-2 text-[15px] text-slate-600 leading-relaxed">
                    Nhập mã lô hàng hoặc mã định danh sản phẩm để xem hồ sơ chất lượng.
                  </p>
                </div>

                {errorMsg && (
                  <div className="flex items-start gap-2.5 rounded-xl border border-rose-300/70 bg-rose-50/85 backdrop-blur-md p-3.5 text-[13.5px] font-medium text-rose-700">
                    <AlertTriangle size={18} className="shrink-0 mt-0.5 text-rose-600" />
                    <span>{errorMsg}</span>
                  </div>
                )}

                <form onSubmit={handleTraceSubmit} className="space-y-4">
                  <div>
                    <label className="text-[14px] font-medium text-slate-700 block mb-2">
                      Mã lô hàng / Mã sản phẩm
                    </label>
                    <div className="relative">
                      <Search
                        size={20}
                        className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-500 z-10 pointer-events-none"
                      />
                      <input
                        type="text"
                        required
                        autoFocus
                        value={searchCodeInput}
                        onChange={(e) => setSearchCodeInput(e.target.value)}
                        placeholder="Nhập mã lô hoặc mã định danh sản phẩm"
                        className="w-full h-14 rounded-xl border border-white/80 bg-white/85 backdrop-blur-md pl-12 pr-4 text-[16px] font-medium text-slate-900 placeholder:font-normal placeholder:text-slate-400 tabular-nums focus:outline-none focus:bg-white focus:border-[#134E4A] transition-all"
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    className="w-full h-14 rounded-xl bg-gradient-to-r from-[#0F2933] via-[#134E4A] to-[#2E6F40] hover:brightness-110 text-[16px] font-semibold text-white shadow-sm transition-all cursor-pointer"
                  >
                    Tra cứu nguồn gốc
                  </button>
                </form>

                <div className="pt-4 border-t border-slate-300/50 text-center">
                  <Link
                    to="/"
                    className="inline-flex items-center gap-1.5 text-[14px] font-semibold text-slate-700 hover:text-[#134E4A]"
                  >
                    <ChevronLeft size={16} />
                    <span>Quay lại cổng đăng nhập</span>
                  </Link>
                </div>
              </div>
            </div>
          </div>
        </main>

        <footer className="relative z-10 mx-auto w-full max-w-[1520px] px-6 lg:px-10 xl:px-12 py-4 flex items-center justify-between text-[11.5px] text-slate-400">
          <span>&copy; 2026 KRYOSBC. Nền tảng chuỗi lạnh &amp; truy xuất nguồn gốc Blockchain.</span>
          <span className="hidden sm:inline">Hỗ trợ tra cứu công khai không cần tài khoản</span>
        </footer>
      </div>
    );
  }

  const batch = traceData.batch || {};
  const profile = traceData.storageProfile || {};
  const ai = traceData.aiFreshnessEvaluation || {};
  const verify = traceData.blockchainVerification || {};
  const ledger = traceData.blockchainLedger || [];
  const telemetry = traceData.coldChainTelemetry || [];

  const batchStatusUpper = String(batch.status || '').toUpperCase();
  const isRecalled =
    Boolean(traceData.emergencyRecalled) ||
    batchStatusUpper.includes('RECALL') ||
    batchStatusUpper === 'QC_REJECTED';
  const isStockedOnShelf = batchStatusUpper === 'ON_SHELF' || batchStatusUpper === 'SOLD';
  const isQcApproved = isStockedOnShelf || batchStatusUpper === 'QC_ACCEPTED';
  const isTransported =
    isQcApproved ||
    isRecalled ||
    batchStatusUpper === 'IN_TRANSIT' ||
    batchStatusUpper === 'DELIVERED' ||
    batchStatusUpper === 'ARRIVED_AT_STORE';
  const isChainValid = Boolean(verify.chainValid ?? verify.valid);
  const resolvedTransport = batch.transportJourney || batch.transport_journey || {};
  const resolvedVehiclePlate =
    resolvedTransport.vehicle_plate || batch.transport_vehicle_plate || batch.vehicle_plate || '';
  const hasVehiclePlate =
    Boolean(resolvedVehiclePlate) &&
    !String(resolvedVehiclePlate).toUpperCase().includes('CHƯA') &&
    String(resolvedVehiclePlate).trim() !== '';
  const resolvedWeightKg = Number(batch.total_weight_kg || batch.weight_kg || 0);
  const resolvedPackageCount = Number(batch.package_count || 0);

  const foodMedia = resolveFoodBatchMedia(batch);
  const itemSerials = Array.isArray(batch.item_qr_serials)
    ? batch.item_qr_serials
    : Array.isArray(batch.itemQrSerials)
    ? batch.itemQrSerials
    : [];
  const soldItemsFromBatch = itemSerials.filter((it) => {
    const ist = String(it?.status || '').toUpperCase();
    return ist.includes('SOLD') || ist.includes('VOID');
  }).length;
  const soldCount =
    soldItemsFromBatch > 0
      ? soldItemsFromBatch
      : traceData.sealVoidAlreadySold || batchStatusUpper === 'SOLD'
      ? 1
      : 0;

  return (
    <div className={isDark ? 'dark' : ''}>
      <div
        className={`h-screen relative font-sans antialiased overflow-hidden flex flex-col ${
          isDark ? 'text-slate-100' : 'text-slate-900'
        }`}
        style={
          isDark
            ? KRYOS_BG_STYLE
            : {
                backgroundColor: '#122E32',
                backgroundImage:
                  'linear-gradient(135deg, #0D2228 0%, #163E3A 32%, #2B674E 65%, #6A8C7D 88%, #B4A899 100%)',
                backgroundAttachment: 'fixed',
              }
        }
      >
        {/* Nền ảnh & chuyển sắc đa lớp toàn màn hình (kiểu kính mờ nghệ thuật đồng bộ KryosBC) */}
        <div className="pointer-events-none fixed inset-0 z-0 overflow-hidden">
          <img
            src={foodMedia.banner || DEFAULT_FOOD_BG}
            alt="KRYOSBC Atmospheric Backdrop"
            className={`w-full h-full object-cover object-center scale-105 filter blur-[28px] transition-all duration-700 ${
              isDark ? 'opacity-25 brightness-[0.45]' : 'opacity-40 brightness-[0.82]'
            }`}
          />
          <div
            className="absolute inset-0"
            style={{
              background: isDark
                ? 'radial-gradient(at 10% 25%, rgba(19,78,74,0.48) 0px, transparent 52%), radial-gradient(at 90% 20%, rgba(20,184,166,0.22) 0px, transparent 48%), radial-gradient(at 88% 82%, rgba(46,111,64,0.36) 0px, transparent 54%), radial-gradient(at 12% 85%, rgba(15,41,51,0.58) 0px, transparent 52%)'
                : 'radial-gradient(at 12% 20%, rgba(15,41,51,0.52) 0px, transparent 52%), radial-gradient(at 90% 18%, rgba(20,184,166,0.28) 0px, transparent 48%), radial-gradient(at 86% 84%, rgba(212,186,154,0.38) 0px, transparent 52%), radial-gradient(at 14% 88%, rgba(19,78,74,0.48) 0px, transparent 54%)',
            }}
          />
          {/* Họa tiết chấm lưới trang trí tinh tế ở hai bên rìa */}
          <div
            className="hidden xl:block absolute left-6 top-28 bottom-16 w-48 opacity-25"
            style={{
              backgroundImage: 'radial-gradient(rgba(255,255,255,0.55) 1.4px, transparent 1.4px)',
              backgroundSize: '18px 18px',
              maskImage: 'linear-gradient(to right, rgba(0,0,0,0.9), transparent)',
              WebkitMaskImage: 'linear-gradient(to right, rgba(0,0,0,0.9), transparent)',
            }}
          />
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

        {/* Header kính mờ cố định phía trên (không trôi khi cuộn) */}
        <header className="relative z-50 shrink-0 w-full bg-[#060E12]/65 backdrop-blur-2xl border-b border-white/15 px-4 sm:px-8 lg:px-12 py-3.5 shadow-[0_8px_32px_rgba(0,0,0,0.22)] flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <Link to="/" className="flex items-center gap-2.5 group shrink-0">
              <KryosBCLogo size={30} lightText />
            </Link>

            <span className="hidden md:inline-flex items-center pl-4 border-l border-white/15 text-[13px] font-medium text-slate-300">
              Tra cứu nguồn gốc thực phẩm
            </span>

            {/* Chỉ báo trạng thái bảo chứng Sổ cái Blockchain thực tế */}
            <div className="hidden xl:flex items-center gap-2 pl-4 border-l border-white/15 text-xs text-white/80 shrink-0">
              {traceData?.blockchainVerification?.chainValid === true ? (
                <>
                  <span className="relative flex h-2 w-2">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                    <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
                  </span>
                  <span className="font-semibold text-[12.5px] text-emerald-300">
                    Sổ cái hợp lệ ({traceData.blockchainVerification.totalBlocks ?? 0} khối)
                  </span>
                </>
              ) : traceData?.blockchainVerification?.chainValid === false ? (
                <>
                  <span className="h-2 w-2 rounded-full bg-red-500" />
                  <span className="font-semibold text-[12.5px] text-red-300">
                    Cảnh báo toàn vẹn sổ cái
                  </span>
                </>
              ) : (
                <>
                  <span className="h-2 w-2 rounded-full bg-amber-400" />
                  <span className="font-semibold text-[12.5px] text-amber-200">
                    Chờ đối soát sổ cái
                  </span>
                </>
              )}
            </div>
          </div>

          {/* Thanh tìm kiếm mã lô chuẩn KryosBC */}
          <form
            onSubmit={handleTraceSubmit}
            className="flex items-center gap-2 flex-1 max-w-xs sm:max-w-md"
          >
            <div className="relative flex-1">
              <Search
                size={16}
                className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-300 pointer-events-none"
              />
              <input
                type="text"
                value={searchCodeInput}
                onChange={(e) => setSearchCodeInput(e.target.value)}
                placeholder="Nhập mã lô hoặc mã định danh sản phẩm..."
                className="w-full rounded-xl border border-white/20 bg-white/10 backdrop-blur-md pl-10 pr-3.5 py-2 text-[13.5px] font-medium text-white placeholder:text-slate-300 focus:outline-none focus:border-[#6EE7B7] focus:bg-white/15 transition-all"
              />
            </div>
            <button
              type="submit"
              className="px-4 py-2 rounded-xl bg-white/15 hover:bg-white/25 border border-white/20 text-white text-[13.5px] font-semibold transition-all cursor-pointer shrink-0"
            >
              Tra cứu
            </button>
          </form>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={handleToggleTheme}
              aria-label={isDark ? 'Chuyển sang giao diện Sáng' : 'Chuyển sang giao diện Tối'}
              title={isDark ? 'Chuyển sang giao diện Sáng' : 'Chuyển sang giao diện Tối'}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/15 bg-white/10 text-white transition-all hover:bg-white/20 cursor-pointer"
            >
              {isDark ? (
                <Sun size={16} className="text-amber-300" />
              ) : (
                <Moon size={16} className="text-white" />
              )}
            </button>
            <Link
              to="/"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white border border-white/15 text-[13.5px] font-semibold transition-all"
            >
              Trang chủ
              <ArrowUpRight size={14} />
            </Link>
          </div>
        </header>

        <main className="relative z-10 flex-1 overflow-y-auto px-4 sm:px-6 lg:px-8 py-7">
          {/* Khung kính mờ tổng thể bao bọc nội dung giống phong cách glassmorphism chuyên nghiệp */}
          <div className="max-w-6xl w-full mx-auto rounded-3xl border border-white/30 bg-white/15 dark:border-white/15 dark:bg-white/[0.04] backdrop-blur-2xl p-4 sm:p-6 lg:p-7 shadow-[0_28px_80px_rgba(0,0,0,0.28)] space-y-6">
            {/* Hero Identity Banner — tăng lớp phủ tối để chữ trắng luôn nổi bật kể cả trên ảnh nền sáng/trắng */}
            <section className="relative overflow-hidden rounded-2xl p-6 sm:p-8 text-white shadow-[0_18px_45px_rgba(5,10,12,0.34)] border border-white/25">
              <div className="absolute inset-0 z-0 pointer-events-none">
                <img
                  src={foodMedia.banner}
                  alt={batch.product_name || 'Thực phẩm chuỗi lạnh'}
                  className="w-full h-full object-cover object-center"
                />
                <div className="absolute inset-0 bg-[#050A0C]/55" />
                <div className="absolute inset-0 bg-gradient-to-r from-[#050A0C]/95 via-[#07161B]/75 to-[#050A0C]/90" />
              </div>

              <div className="relative z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
                <div className="flex flex-col sm:flex-row sm:items-center gap-5 max-w-2xl">
                  <div className="w-24 h-24 sm:w-28 sm:h-28 rounded-xl overflow-hidden border border-white/35 shadow-2xl shrink-0 bg-black/40">
                    <img
                      src={foodMedia.thumb}
                      alt={batch.product_name || 'Food Thumbnail'}
                      className="w-full h-full object-cover"
                    />
                  </div>

                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center px-3 py-1 rounded-lg bg-black/45 backdrop-blur-md text-white text-[12.5px] font-medium border border-white/25 shadow-sm">
                        {foodMedia.label}
                      </span>
                    </div>

                    <h1 className="mt-2.5 font-heading text-2xl sm:text-3xl font-semibold tracking-tight text-white drop-shadow-[0_2px_12px_rgba(0,0,0,0.9)]">
                      {batch.product_name || batch.productName || batch.batch_code || 'Sản phẩm truy xuất'}
                    </h1>

                    <p className="mt-1.5 text-[14.5px] text-white font-normal flex items-center gap-1.5 drop-shadow-[0_2px_8px_rgba(0,0,0,0.9)]">
                      <MapPin size={16} className="text-white shrink-0" />
                      <span>
                        Xuất xứ: <strong className="font-semibold">{batch.farm_name || batch.farmName || 'Chưa cập nhật'}</strong>
                      </span>
                    </p>

                    <div className="mt-4 pt-3.5 border-t border-white/20 flex flex-wrap items-end gap-x-7 gap-y-3 text-white drop-shadow-[0_2px_8px_rgba(0,0,0,0.85)]">
                      <div>
                        <div className="text-[11.5px] font-medium uppercase tracking-wider text-white/75">
                          Giá bán lẻ
                        </div>
                        <div className="mt-0.5 text-2xl sm:text-[28px] font-semibold tracking-tight text-white tabular-nums leading-none">
                          {(() => {
                            const isSoldAlready = Boolean(traceData.sealVoidAlreadySold);
                            const rawP = Number(
                              (isSoldAlready ? traceData.itemUnit?.price : null) ||
                              batch.unit_price ||
                              batch.unitPrice ||
                              traceData.itemUnit?.price ||
                              batch.item_qr_serials?.[0]?.price ||
                              0
                            );
                            const discountPct = Number(ai.suggestedDiscountPercent ?? 0);
                            if (rawP <= 0) return 'Chưa niêm yết';
                            const applyDiscount = !isSoldAlready && discountPct > 0 && discountPct < 100;
                            const finalP = applyDiscount ? Math.round(rawP * (1 - discountPct / 100)) : rawP;
                            return `${finalP.toLocaleString('vi-VN')} đ${applyDiscount ? ` (-${discountPct}%)` : ''}`;
                          })()}
                        </div>
                      </div>

                      <div>
                        <div className="text-[11.5px] font-medium uppercase tracking-wider text-white/75">
                          Mã lô
                        </div>
                        <div className="mt-1 text-[15px] font-medium text-white tabular-nums">
                          {batch.batch_code}
                        </div>
                      </div>

                      <div>
                        <div className="text-[11.5px] font-medium uppercase tracking-wider text-white/75">
                          Khối lượng &amp; Quy cách
                        </div>
                        <div className="mt-1 text-[15px] font-medium text-white tabular-nums">
                          {resolvedWeightKg.toFixed(0)} kg &middot; {resolvedPackageCount} thùng
                        </div>
                      </div>

                      <div>
                        <div className="text-[11.5px] font-medium uppercase tracking-wider text-white/75">
                          Xe vận chuyển
                        </div>
                        <div className="mt-1 text-[15px] font-medium text-white">
                          {hasVehiclePlate ? resolvedVehiclePlate : 'Chưa phân công'}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Chỉ số Độ Tươi TTI với nền tối bảo vệ tương phản */}
                <div className="shrink-0 lg:text-right pt-2 lg:pt-0 lg:pl-6">
                  <div className="inline-block lg:block rounded-xl bg-black/35 backdrop-blur-md border border-white/15 px-5 py-4 lg:bg-transparent lg:backdrop-blur-none lg:border-0 lg:p-0">
                    <div className="text-[12.5px] font-medium uppercase tracking-[0.14em] text-white/90 drop-shadow-[0_2px_8px_rgba(0,0,0,0.9)]">
                      Độ tươi thực tế (TTI)
                    </div>
                    <div className={`text-5xl sm:text-6xl lg:text-[64px] font-semibold tracking-tight leading-none mt-1.5 tabular-nums drop-shadow-[0_4px_18px_rgba(0,0,0,0.95)] ${isRecalled ? 'text-red-300' : 'text-white'}`}>
                      {isRecalled
                        ? 'THU HỒI'
                        : !isTransported && telemetry.length === 0
                        ? 'CHỜ VẬN CHUYỂN'
                        : (ai.ttiFreshnessScore != null || ai.freshness_score != null)
                        ? `${Number(ai.ttiFreshnessScore ?? ai.freshness_score).toFixed(1)}%`
                        : '—'}
                    </div>
                    <div className="mt-2.5 text-[14px] font-medium text-white/95 inline-flex items-center lg:justify-end gap-1.5 max-w-sm drop-shadow-[0_2px_8px_rgba(0,0,0,0.95)]">
                      {isRecalled ? (
                        <>
                          <AlertTriangle size={16} className="text-red-300 shrink-0" />
                          <span>Không đạt chuẩn an toàn</span>
                        </>
                      ) : !isTransported && telemetry.length === 0 ? (
                        <>
                          <Clock size={16} className="text-amber-300 shrink-0" />
                          <span>Chưa xuất bến vận chuyển</span>
                        </>
                      ) : (
                        <span>{ai.qcRecommendation || ai.recommendation || 'Đang thẩm định chuỗi lạnh'}</span>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </section>

            {/* Thanh chuyển Tab chuyên biệt — Đã bỏ số lượng khối ở nút Hành trình Blockchain */}
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="inline-flex items-center gap-1.5 rounded-2xl border border-white/40 bg-white/30 p-1.5 shadow-sm backdrop-blur-xl dark:border-white/15 dark:bg-white/[0.06]">
                <button
                  type="button"
                  onClick={() => setActiveTab('overview')}
                  className={`px-5 py-2.5 rounded-xl text-[14px] font-semibold transition-all cursor-pointer ${
                    activeTab === 'overview'
                      ? 'bg-white text-[#0F2933] shadow-sm dark:bg-white/95 dark:text-[#0F2933]'
                      : 'text-white/90 hover:text-white hover:bg-white/15 dark:text-slate-200 dark:hover:text-white'
                  }`}
                >
                  Tổng quan &amp; Chuỗi lạnh
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('ledger')}
                  className={`px-5 py-2.5 rounded-xl text-[14px] font-semibold transition-all cursor-pointer ${
                    activeTab === 'ledger'
                      ? 'bg-white text-[#0F2933] shadow-sm dark:bg-white/95 dark:text-[#0F2933]'
                      : 'text-white/90 hover:text-white hover:bg-white/15 dark:text-slate-200 dark:hover:text-white'
                  }`}
                >
                  Hành trình Blockchain
                </button>
              </div>
            </div>

            {activeTab === 'overview' ? (
              <div className="space-y-5">
                {/* Thẻ Xác Thực Niêm Phong Kính Mờ (Bỏ viền xanh bên trái, bỏ trạng thái Chưa bán ra khỏi đây) */}
                {isRecalled ? (
                  <div className="rounded-2xl border border-red-300/70 dark:border-red-500/35 bg-white/80 dark:bg-white/[0.09] backdrop-blur-2xl p-6 sm:p-7 shadow-[0_12px_36px_rgba(220,38,38,0.12)]">
                    <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
                      <div className="space-y-2.5 max-w-3xl">
                        <div className="inline-flex items-center gap-2 text-[13px] font-bold uppercase tracking-wide text-red-600 dark:text-red-400">
                          <AlertTriangle size={17} />
                          <span>Lô hàng đang bị thu hồi &bull; Cấm sử dụng &amp; cấm thanh toán</span>
                        </div>
                        <h2 className="font-heading text-xl sm:text-[22px] font-bold text-slate-900 dark:text-white leading-snug">
                          Sản phẩm này thuộc lô hàng đã bị phát lệnh thu hồi khẩn cấp
                          {(batch?.dynamic_attributes?.recall_reason || batch?.recall_reason || batch?.qc_inspection?.reason)
                            ? ` (${batch.dynamic_attributes?.recall_reason || batch.recall_reason || batch.qc_inspection?.reason})`
                            : ''}
                          . Vui lòng không tiêu thụ và hoàn trả tại quầy dịch vụ siêu thị.
                        </h2>
                      </div>

                      <div className="shrink-0 grid grid-cols-2 lg:flex items-center gap-7 border-t lg:border-t-0 lg:border-l border-slate-300/50 dark:border-white/15 pt-4 lg:pt-0 lg:pl-7">
                        <div>
                          <div className="text-[13px] font-medium text-slate-500 dark:text-slate-300">
                            Mã định danh thu hồi
                          </div>
                          <div className="mt-1 text-[19px] font-medium tracking-tight text-red-600 dark:text-red-400 tabular-nums">
                            {traceData.scannedCode}
                          </div>
                        </div>
                        <div>
                          <div className="text-[13px] font-medium text-slate-500 dark:text-slate-300">
                            Lượt tra cứu
                          </div>
                          <div className="mt-1 text-[30px] font-medium tracking-tight text-slate-900 dark:text-white tabular-nums leading-none">
                            {traceData.scanCount || 1}
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                ) : traceData.sealVoidAlreadySold ? (
                  <div className="rounded-2xl border border-rose-300/70 dark:border-rose-500/35 bg-white/80 dark:bg-white/[0.09] backdrop-blur-2xl p-6 sm:p-7 shadow-[0_12px_36px_rgba(244,63,94,0.12)]">
                    <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
                      <div className="space-y-2.5 max-w-3xl">
                        <div className="inline-flex items-center gap-2 text-[13px] font-semibold uppercase tracking-wide text-rose-600 dark:text-rose-400">
                          <AlertTriangle size={17} />
                          <span>Tem đã hủy niêm phong &bull; Đã thanh toán tại POS</span>
                        </div>
                        <h2 className="font-heading text-xl sm:text-[22px] font-semibold text-slate-900 dark:text-white leading-snug">
                          Sản phẩm mang mã tem này đã hoàn tất thanh toán tại quầy thu ngân trước đó. Hãy kiểm tra kỹ nếu sản phẩm vẫn đang bày bán trên kệ.
                        </h2>
                      </div>

                      <div className="shrink-0 grid grid-cols-2 lg:flex items-center gap-7 border-t lg:border-t-0 lg:border-l border-slate-300/50 dark:border-white/15 pt-4 lg:pt-0 lg:pl-7">
                        <div>
                          <div className="text-[13px] font-medium text-slate-500 dark:text-slate-300">
                            Mã định danh
                          </div>
                          <div className="mt-1 text-[19px] font-medium tracking-tight text-rose-600 dark:text-rose-400 tabular-nums">
                            {traceData.scannedCode}
                          </div>
                        </div>
                        <div>
                          <div className="text-[13px] font-medium text-slate-500 dark:text-slate-300">
                            Lượt tra cứu
                          </div>
                          <div className="mt-1 text-[30px] font-medium tracking-tight text-slate-900 dark:text-white tabular-nums leading-none">
                            {traceData.scanCount || 1}
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="rounded-2xl border border-white/65 dark:border-white/15 bg-white/75 dark:bg-white/[0.08] backdrop-blur-2xl p-6 sm:p-7 shadow-[0_12px_36px_rgba(15,41,51,0.08)]">
                    <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
                      <div className="space-y-2.5 max-w-3xl">
                        <div className="inline-flex items-center gap-2 text-[13px] font-semibold uppercase tracking-wide text-[#134E4A] dark:text-[#6EE7B7]">
                          <ShieldCheck size={17} />
                          <span>Niêm phong hợp lệ &bull; Nguồn gốc chính hãng</span>
                        </div>
                        <h2 className="font-heading text-xl sm:text-[22px] font-semibold text-slate-900 dark:text-white leading-snug">
                          {batchStatusUpper === 'ON_SHELF'
                            ? 'Sản phẩm đang được bày bán chính thức trên quầy kệ siêu thị, bảo đảm còn nguyên niêm phong chuỗi lạnh.'
                            : batchStatusUpper === 'SOLD'
                            ? 'Lô hàng đã hoàn tất phân phối và thanh toán tại quầy thu ngân siêu thị.'
                            : batchStatusUpper === 'QC_ACCEPTED'
                            ? 'Sản phẩm đã vượt qua kiểm định chất lượng KCS và đang chuẩn bị trưng bày lên quầy kệ.'
                            : batchStatusUpper === 'IN_TRANSIT'
                            ? 'Sản phẩm đang trong lộ trình vận chuyển xe lạnh giám sát IoT thời gian thực.'
                            : batchStatusUpper === 'DELIVERED' || batchStatusUpper === 'ARRIVED_AT_STORE'
                            ? 'Sản phẩm đã cập bến kho siêu thị và đang chờ cổng kiểm định KCS thẩm định.'
                            : 'Sản phẩm chính hãng đã khai báo nguồn gốc trên sổ cái Blockchain.'}
                        </h2>
                      </div>

                      <div className="shrink-0 grid grid-cols-2 lg:flex items-center gap-7 border-t lg:border-t-0 lg:border-l border-slate-300/50 dark:border-white/15 pt-4 lg:pt-0 lg:pl-7">
                        <div>
                          <div className="text-[13px] font-medium text-slate-500 dark:text-slate-300">
                            {traceData.scanType === 'ITEM_UNIT_QR' ? 'Mã đơn vị lẻ' : 'Mã lô hàng'}
                          </div>
                          <div className="mt-1 text-[19px] font-medium tracking-tight text-slate-900 dark:text-white tabular-nums">
                            {traceData.scannedCode}
                          </div>
                        </div>
                        <div>
                          <div className="text-[13px] font-medium text-slate-500 dark:text-slate-300">
                            Lượt tra cứu
                          </div>
                          <div className="mt-1 text-[30px] font-medium tracking-tight text-slate-900 dark:text-white tabular-nums leading-none">
                            {traceData.scanCount || 1}
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {/* 4 Thẻ Thông Số Cốt Lõi Kính Mờ — Chữ lớn vừa mắt, cân đối độ đầy thẻ, font số gọn thanh thoát */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  <div className={`${CARD} flex flex-col justify-between min-h-[126px]`}>
                    <div className="flex items-center justify-between">
                      <span className="text-[14px] font-medium text-slate-600 dark:text-slate-300">
                        Nhiệt độ bảo quản
                      </span>
                      <Thermometer size={19} className="text-[#134E4A] dark:text-[#6EE7B7]" />
                    </div>
                    <div className="mt-4">
                      <div className="text-[28px] sm:text-[31px] font-medium tracking-tight leading-none text-slate-900 dark:text-white tabular-nums">
                        {profile.minTemp != null && profile.maxTemp != null
                          ? `${profile.minTemp}°C – ${profile.maxTemp}°C`
                          : 'Chưa có'}
                      </div>
                      {profile.gasType && profile.gasType !== 'NONE' && profile.maxGas != null && Number(profile.maxGas) > 0 && (
                        <div className="text-[13px] font-normal text-slate-500 dark:text-slate-300 mt-2">
                          Khí {profile.gasType} &le; {profile.maxGas} ppm
                        </div>
                      )}
                    </div>
                  </div>

                  <div className={`${CARD} flex flex-col justify-between min-h-[126px]`}>
                    <div className="flex items-center justify-between">
                      <span className="text-[14px] font-medium text-slate-600 dark:text-slate-300">
                        Kiểm định cổng KCS
                      </span>
                      <CheckCircle
                        size={19}
                        className={
                          isRecalled
                            ? 'text-red-600'
                            : isQcApproved
                            ? 'text-[#134E4A] dark:text-[#6EE7B7]'
                            : 'text-amber-500'
                        }
                      />
                    </div>
                    <div
                      className={`mt-4 text-[28px] sm:text-[31px] font-medium tracking-tight leading-none ${
                        isRecalled
                          ? 'text-red-600 dark:text-red-400'
                          : isQcApproved
                          ? 'text-slate-900 dark:text-[#6EE7B7]'
                          : 'text-amber-600 dark:text-amber-400'
                      }`}
                    >
                      {isRecalled
                        ? 'Thu hồi'
                        : isQcApproved
                        ? isChainValid
                          ? 'Hợp lệ'
                          : 'Đã duyệt'
                        : 'Chờ duyệt'}
                    </div>
                  </div>

                  <div className={`${CARD} flex flex-col justify-between min-h-[126px]`}>
                    <div className="flex items-center justify-between">
                      <span className="text-[14px] font-medium text-slate-600 dark:text-slate-300">
                        Thời gian lưu kệ
                      </span>
                      <Clock size={19} className="text-[#134E4A] dark:text-[#6EE7B7]" />
                    </div>
                    <div className="mt-4 text-[28px] sm:text-[31px] font-medium tracking-tight leading-none text-slate-900 dark:text-white tabular-nums">
                      {isRecalled
                        ? 'Đã khóa'
                        : isStockedOnShelf
                        ? (() => {
                            const rawHours =
                              ai.remainingShelfLifeHours ??
                              ai.remaining_shelf_life_hours ??
                              ai.remainingHours ??
                              (profile.shelfLifeDays
                                ? profile.shelfLifeDays * 24
                                : profile.shelf_life_days
                                ? profile.shelf_life_days * 24
                                : null);
                            return rawHours != null ? `${Math.round(Number(rawHours))} giờ` : '—';
                          })()
                        : 'Chưa lên kệ'}
                    </div>
                  </div>

                  <div className={`${CARD} flex flex-col justify-between min-h-[126px]`}>
                    <div className="flex items-center justify-between">
                      <span className="text-[14px] font-medium text-slate-600 dark:text-slate-300">
                        Số lượng bán
                      </span>
                      <ShieldCheck size={19} className="text-[#134E4A] dark:text-[#6EE7B7]" />
                    </div>
                    <div className="mt-4 text-[28px] sm:text-[31px] font-medium tracking-tight leading-none text-slate-900 dark:text-white tabular-nums">
                      {soldCount}
                    </div>
                  </div>
                </div>

                {/* Biểu đồ vi khí hậu chuỗi lạnh */}
                <div className={CARD}>
                  <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
                    <h3 className="font-heading text-xl font-semibold text-slate-900 dark:text-white">
                      {isTransported ? 'Phổ đo vi khí hậu xe lạnh' : 'Nhật ký vi khí hậu chuỗi lạnh'}
                    </h3>
                    <span className="px-3.5 py-1.5 rounded-xl bg-white/60 dark:bg-white/10 border border-white/60 dark:border-white/15 text-[#0F2933] dark:text-[#6EE7B7] text-[13.5px] font-medium tabular-nums">
                      {telemetry.length} điểm giám sát
                    </span>
                  </div>
                  {telemetry.length > 0 ? (
                    <DualAxisTelemetryChart telemetryList={telemetry} profile={profile} isDark={isDark} />
                  ) : (
                    <div className="p-8 rounded-xl border border-dashed border-slate-400/40 dark:border-white/20 text-center text-[15px] text-slate-600 dark:text-slate-300">
                      Chưa có bản ghi cảm biến vi khí hậu cho lô hàng này.
                    </div>
                  )}
                </div>
              </div>
            ) : (
              /* TAB 2: HÀNH TRÌNH SỔ CÁI BLOCKCHAIN RIÊNG BIỆT */
              <div className={CARD}>
                <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
                  <h3 className="font-heading text-xl font-semibold text-slate-900 dark:text-white">
                    Hành trình sổ cái Blockchain
                  </h3>
                  <span className="px-3.5 py-1.5 rounded-xl bg-white/60 dark:bg-white/10 border border-white/60 dark:border-white/15 text-slate-700 dark:text-slate-200 text-[13.5px] font-medium tabular-nums">
                    {ledger.length} khối sổ cái
                  </span>
                </div>

                {ledger.length > 0 ? (
                  <div className="space-y-4">
                    {ledger.map((blk, idx) => {
                      const stage = formatBlockchainStage(
                        blk.event_type || blk.eventType,
                        blk.details,
                        blk.actorName || blk.actor,
                        blk.actor_role || blk.actorRole
                      );
                      const parsedTs = blk.timestamp ? new Date(blk.timestamp) : null;
                      const tsLabel = parsedTs && !Number.isNaN(parsedTs.getTime()) ? parsedTs.toLocaleString('vi-VN') : '—';
                      return (
                        <div
                          key={blk.current_hash || blk.currentHash || blk.blockIndex || blk.block_index || idx}
                          className="p-5 sm:p-6 rounded-2xl border border-white/60 dark:border-white/15 bg-white/55 dark:bg-white/[0.05] backdrop-blur-md"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-3">
                            <div className="flex flex-wrap items-center gap-3">
                              <span className="h-7 min-w-[32px] px-2.5 rounded-lg bg-[#0F2933] dark:bg-[#134E4A] text-white flex items-center justify-center text-[13px] font-medium tabular-nums">
                                #{blk.blockIndex ?? blk.block_index ?? blk.index ?? idx}
                              </span>
                              <span className="text-[17px] sm:text-[18px] font-semibold tracking-tight text-slate-900 dark:text-white">
                                {stage.stageName}
                              </span>
                              <span className={`px-2.5 py-0.5 rounded-md text-[12.5px] font-medium ${stage.badgeColor}`}>
                                Đã ký số
                              </span>
                            </div>
                            <span className="text-[14px] font-normal text-slate-600 dark:text-slate-300 tabular-nums">
                              {tsLabel}
                            </span>
                          </div>
                          <div className="mt-3 text-[15px] font-normal text-slate-700 dark:text-slate-200 leading-relaxed">
                            {stage.description}
                          </div>
                          <div className="mt-3.5 pt-3 border-t border-slate-300/40 dark:border-white/10 flex flex-wrap items-center justify-between gap-2 text-[14px]">
                            <span className="font-normal text-slate-600 dark:text-slate-300 truncate max-w-lg tabular-nums">
                              Hash: {blk.current_hash || blk.currentHash || 'Đang chờ đồng bộ'}
                            </span>
                            <span className="text-[#134E4A] dark:text-[#6EE7B7] font-medium">
                              Tác nhân ký: {stage.signer}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="p-8 rounded-xl border border-dashed border-slate-400/40 dark:border-white/20 text-center text-[15px] text-slate-600 dark:text-slate-300">
                    Chưa ghi nhận khối sổ cái nào cho lô hàng này.
                  </div>
                )}
              </div>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}
