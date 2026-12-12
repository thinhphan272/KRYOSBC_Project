import React from 'react';
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  Title,
  Tooltip,
  Legend,
  Filler,
} from 'chart.js';
import { Line } from 'react-chartjs-2';
import { MapContainer, TileLayer, Polyline, CircleMarker, Popup, useMap } from 'react-leaflet';

import { Maximize, Minimize, Truck, Activity } from './MomentumIcons';

function MapResizer() {
  const map = useMap();
  React.useEffect(() => {
    const timer = setTimeout(() => {
      try {
        map.invalidateSize();
      } catch (e) { }
    }, 150);
    return () => clearTimeout(timer);
  }, [map]);
  return null;
}

ChartJS.register(
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  Title,
  Tooltip,
  Legend,
  Filler
);

/**
 * Biểu đồ Kép 2 Trục Tung (Dual-Axis Line Chart bằng react-chartjs-2)
 * Theo phong cách thiết kế Momentum (Warm Orange #134E4A, Plus Jakarta Sans, Light/Dark theme)
 * - Trục Y trái: Nhiệt độ thực tế (°C) kèm đường ngưỡng Trần & Sàn
 * - Trục Y phải: Nồng độ khí sinh học (ppm)
 */
class ChartCanvasErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false };
  }
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  componentDidUpdate(prevProps) {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false });
    }
  }
  componentDidCatch(err) {
    console.warn('[ChartCanvasErrorBoundary] Caught canvas error:', err);
  }
  render() {
    if (this.state.hasError) {
      return (
        <div className="flex flex-col items-center justify-center p-8 text-center min-h-[340px] w-full bg-neutral-50/50 dark:bg-white/[0.01] rounded-lg border border-dashed border-neutral-300 dark:border-neutral-800">
          <Activity size={24} className="text-[#134E4A] dark:text-[#5EEAD4] mb-2" />
          <h4 className="text-sm font-bold text-[#1A1A1A] dark:text-[#F5F5F5]">Biểu đồ vi khí hậu đang nạp dữ liệu</h4>
          <p className="text-xs text-neutral-400 mt-1">Dữ liệu telemetry của lô hàng đang được đồng bộ.</p>
        </div>
      );
    }
    return this.props.children;
  }
}

export function DualAxisTelemetryChart({ telemetryList = [], profile = null, isDark = false }) {
  const ordered = React.useMemo(() => {
    const arr = Array.isArray(telemetryList) ? [...telemetryList] : [];
    arr.sort((a, b) => {
      const ta = new Date(a?.recorded_at || a?.timestamp || 0).getTime() || 0;
      const tb = new Date(b?.recorded_at || b?.timestamp || 0).getTime() || 0;
      return ta - tb;
    });
    return arr.slice(-25);
  }, [telemetryList]);

  const hasMinTemp = profile?.minTemp != null && Number.isFinite(Number(profile.minTemp));
  const hasMaxTemp = profile?.maxTemp != null && Number.isFinite(Number(profile.maxTemp));
  const minTemp = hasMinTemp ? Number(profile.minTemp) : null;
  const maxTemp = hasMaxTemp ? Number(profile.maxTemp) : null;
  const gasType = profile?.gasType || 'GAS';

  if (ordered.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center p-8 text-center min-h-[340px] w-full bg-neutral-50/50 dark:bg-white/[0.01] rounded-lg border border-dashed border-neutral-300 dark:border-neutral-800">
        <div className="w-12 h-12 rounded-full bg-[#134E4A]/10 dark:bg-[#1B6B5C]/15 text-[#134E4A] dark:text-[#5EEAD4] flex items-center justify-center mb-3">
          <Activity size={24} />
        </div>
        <h4 className="text-sm font-bold text-[#1A1A1A] dark:text-[#F5F5F5]">
          Chưa có dữ liệu vi khí hậu hành trình
        </h4>
        <p className="text-xs text-neutral-400 max-w-sm mt-1">
          Dữ liệu nhiệt độ và khí sinh học sẽ được cảm biến IoT ESP32 tự động ghi nhận và đồng bộ trực tiếp khi xe lạnh xuất bến.
        </p>
      </div>
    );
  }

  const labels = ordered.map((item, idx) => {
    const ts = item.recorded_at || item.timestamp;
    if (!ts) {
      return `Mẫu #${idx + 1}`;
    }
    try {
      const d = new Date(ts);
      const day = String(d.getDate()).padStart(2, '0');
      const month = String(d.getMonth() + 1).padStart(2, '0');
      const hours = String(d.getHours()).padStart(2, '0');
      const minutes = String(d.getMinutes()).padStart(2, '0');
      const seconds = String(d.getSeconds()).padStart(2, '0');
      return `${day}/${month} ${hours}:${minutes}:${seconds}`;
    } catch {
      return `Mẫu #${idx + 1}`;
    }
  });

  const textColor = isDark ? '#A3A3A3' : '#737373';
  const gridColor = isDark ? 'rgba(255, 255, 255, 0.05)' : 'rgba(0, 0, 0, 0.05)';

  const data = {
    labels: labels,
    datasets: [
      {
        label: 'Nhiệt độ Thực tế (°C)',
        data: ordered.map((d) => {
          const raw = d.temperature ?? d.temp;
          return raw != null && Number.isFinite(Number(raw)) ? Number(raw) : null;
        }),
        borderColor: '#134E4A',
        backgroundColor: (context) => {
          const ctx = context?.chart?.ctx;
          if (!ctx) return 'rgba(19, 78, 74, 0.15)';
          try {
            const gradient = ctx.createLinearGradient(0, 0, 0, 280);
            gradient.addColorStop(0, 'rgba(19, 78, 74, 0.28)');
            gradient.addColorStop(1, 'rgba(19, 78, 74, 0.00)');
            return gradient;
          } catch {
            return 'rgba(19, 78, 74, 0.15)';
          }
        },
        yAxisID: 'yTemp',
        tension: 0.35,
        fill: true,
        pointRadius: 4,
        pointHoverRadius: 6,
        pointBackgroundColor: '#134E4A',
        pointBorderColor: isDark ? '#0F171A' : '#FFFFFF',
        pointBorderWidth: 2,
        borderWidth: 2.8,
      },
      ...(hasMaxTemp
        ? [
          {
            label: `Ngưỡng Trần (${maxTemp}°C)`,
            data: labels.map(() => maxTemp),
            borderColor: '#64748B',
            borderDash: [5, 4],
            yAxisID: 'yTemp',
            pointRadius: 0,
            borderWidth: 1.5,
            fill: false,
          },
        ]
        : []),
      ...(hasMinTemp
        ? [
          {
            label: `Ngưỡng Sàn (${minTemp}°C)`,
            data: labels.map(() => minTemp),
            borderColor: '#94A3B8',
            borderDash: [4, 4],
            yAxisID: 'yTemp',
            pointRadius: 0,
            borderWidth: 1.5,
            fill: false,
          },
        ]
        : []),
      {
        label: `Khí ${gasType} (ppm)`,
        data: ordered.map((d) => {
          const raw = d.gas_ppm ?? d.gas_value ?? d.gasPpm ?? d.gas;
          return raw != null && Number.isFinite(Number(raw)) ? Number(raw) : null;
        }),
        borderColor: '#134E4A',
        backgroundColor: 'transparent',
        yAxisID: 'yGas',
        tension: 0.3,
        pointRadius: 3,
        pointBackgroundColor: '#134E4A',
        borderWidth: 2,
      },
    ],
  };

  const options = {
    responsive: true,
    maintainAspectRatio: false,
    interaction: {
      mode: 'index',
      intersect: false,
    },
    plugins: {
      legend: {
        position: 'top',
        labels: {
          usePointStyle: true,
          boxWidth: 8,
          color: isDark ? '#E5E5E5' : '#1A1A1A',
          font: { family: "'Inter', sans-serif", size: 11, weight: '500' },
        },
      },
      tooltip: {
        backgroundColor: isDark ? '#0F171A' : '#1A1A1A',
        titleColor: '#FFFFFF',
        bodyColor: '#FFFFFF',
        borderColor: isDark ? 'rgba(19, 78, 74,0.3)' : 'transparent',
        borderWidth: 1,
        titleFont: { family: "'Be Vietnam Pro', 'Inter', sans-serif", size: 12, weight: '600' },
        bodyFont: { family: "'IBM Plex Mono', monospace", size: 11 },
        padding: 10,
        cornerRadius: 8,
      },
    },
    scales: {
      x: {
        grid: { color: gridColor },
        ticks: {
          color: textColor,
          font: { family: "'IBM Plex Mono', monospace", size: 10 },
          maxRotation: 0,
        },
      },
      yTemp: {
        type: 'linear',
        display: true,
        position: 'left',
        title: {
          display: true,
          text: 'Nhiệt độ (°C)',
          font: { family: "'Inter', sans-serif", size: 11, weight: '600' },
          color: '#134E4A',
        },
        grid: { color: gridColor },
        ticks: { color: textColor },
      },
      yGas: {
        type: 'linear',
        display: true,
        position: 'right',
        min: 0,
        suggestedMax: Math.max(50, (profile?.maxGas || 30) * 1.4),
        title: {
          display: true,
          text: `Khí ${gasType} (ppm)`,
          font: { family: "'Inter', sans-serif", size: 11, weight: '600' },
          color: '#F59E0B',
        },
        grid: { drawOnChartArea: false },
        ticks: { color: textColor },
      },
    },
  };

  const chartKey = `chart-${isDark ? 'dark' : 'light'}`;
  const chartResetKey = `${ordered.length}-${ordered[ordered.length - 1]?.recorded_at || ordered[ordered.length - 1]?.timestamp || ''}-${profile?.categoryCode || ''}`;

  return (
    <div className="w-full h-[380px] sm:h-[420px]">
      <ChartCanvasErrorBoundary resetKey={chartResetKey}>
        <Line key={chartKey} data={data} options={options} />
      </ChartCanvasErrorBoundary>
    </div>
  );
}

/**
 * Bộ phân giải tuyến đường động theo dữ liệu thực tế từ MongoDB (origin_coords, dest_coords, farm_name, destination_store, distance_km)
 */
const VIETNAM_ORIGIN_COORDS = [
  { keywords: ['đơn dương', 'don duong', 'organik'], coords: [11.7820, 108.5630], label: 'Đơn Dương, Lâm Đồng' },
  { keywords: ['bảo lộc', 'bao loc'], coords: [11.5479, 107.8077], label: 'Bảo Lộc, Lâm Đồng' },
  { keywords: ['đà lạt', 'da lat', 'lâm đồng', 'lam dong', 'langbiang', 'tuyền lâm', 'bio-fresh'], coords: [11.9404, 108.4583], label: 'Đà Lạt, Lâm Đồng' },
  { keywords: ['nha trang', 'khánh hòa', 'khanh hoa', 'cam ranh', 'vân phong'], coords: [12.2388, 109.1967], label: 'Nha Trang, Khánh Hòa' },
  { keywords: ['đắk lắk', 'dak lak', 'buôn ma thuột', 'buon ma thuot', 'cư m\'gar'], coords: [12.6667, 108.0500], label: 'Buôn Ma Thuột, Đắk Lắk' },
  { keywords: ['ninh thuận', 'ninh thuan', 'phan rang', 'ninh phước'], coords: [11.5643, 108.9886], label: 'Phan Rang, Ninh Thuận' },
  { keywords: ['bình phước', 'binh phuoc', 'cpv'], coords: [11.7512, 106.9048], label: 'Bình Phước' },
  { keywords: ['tây ninh', 'tay ninh', 'baf'], coords: [11.3100, 106.0980], label: 'Tây Ninh' },
  { keywords: ['long an', 'bến lức', 'meatdeli'], coords: [10.6433, 106.4950], label: 'Bến Lức, Long An' },
  { keywords: ['bình dương', 'binh duong', 'thuận an', 'central kitchen'], coords: [10.9320, 106.6980], label: 'Thuận An, Bình Dương' },
  { keywords: ['long thành', 'đồng nai', 'dong nai'], coords: [10.7925, 106.9538], label: 'Long Thành, Đồng Nai' },
  { keywords: ['tân phú', 'tan phu', 'cầu tre'], coords: [10.7750, 106.6270], label: 'Tân Phú, TP.HCM' },
  { keywords: ['tân sơn nhất', 'tan son nhat', 'tân bình'], coords: [10.8185, 106.6588], label: 'Tân Sơn Nhất, TP.HCM' },
  { keywords: ['bến tre', 'ben tre', 'tiền giang', 'tien giang', 'cần thơ', 'can tho', 'đồng tháp', 'dong thap', 'miền tây'], coords: [10.3540, 106.3650], label: 'Đồng Bằng Sông Cửu Long' },
  { keywords: ['cát lái', 'cat lai', 'biển đông', 'sài gòn', 'hcm', 'tp.hcm', 'quận'], coords: [10.7626, 106.7865], label: 'Cát Lái, TP. Hồ Chí Minh' },
];

const VIETNAM_DEST_COORDS = [
  { keywords: ['quang trung', 'gò vấp'], coords: [10.8350, 106.6620] },
  { keywords: ['tân bình'], coords: [10.7992, 106.6528] },
  { keywords: ['thủ đức'], coords: [10.8494, 106.7717] },
  { keywords: ['quận 1', 'cống quỳnh'], coords: [10.7684, 106.6870] },
  { keywords: ['quận 3'], coords: [10.7798, 106.6820] },
  { keywords: ['huỳnh tấn phát'], coords: [10.7420, 106.7320] },
  { keywords: ['quận 7', 'phú mỹ hưng'], coords: [10.7295, 106.7068] },
];

export function resolveCanonicalDistanceKm(farmName = '') {
  const farm = String(farmName || '').toLowerCase();
  if (farm.includes('đà lạt') || farm.includes('langbiang') || farm.includes('tuyền lâm') || farm.includes('bio-fresh')) return 308;
  if (farm.includes('đơn dương')) return 295;
  if (farm.includes('bảo lộc')) return 190;
  if (farm.includes('nha trang') || farm.includes('vân phong') || farm.includes('khánh hòa')) return 435;
  if (farm.includes('ninh thuận') || farm.includes('ninh phước')) return 340;
  if (farm.includes('đắk lắk') || farm.includes('cư m\'gar')) return 352;
  if (farm.includes('bình phước') || farm.includes('cpv')) return 118;
  if (farm.includes('tây ninh') || farm.includes('baf')) return 98;
  if (farm.includes('long thành') || farm.includes('đồng nai')) return 52;
  if (farm.includes('long an') || farm.includes('bến lức') || farm.includes('meatdeli')) return 48;
  if (farm.includes('bình dương') || farm.includes('thuận an') || farm.includes('central kitchen')) return 38;
  if (farm.includes('cát lái') || farm.includes('biển đông')) return 28;
  if (farm.includes('tân phú') || farm.includes('cầu tre')) return 22;
  if (farm.includes('tân sơn nhất') || farm.includes('tân bình')) return 18;
  return 0;
}

function computeHaversineKm(c1, c2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(c2[0] - c1[0]);
  const dLon = toRad(c2[1] - c1[1]);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(c1[0])) * Math.cos(toRad(c2[0])) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return Math.max(10, Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)) * 1.25));
}

/**
 * Bộ phân giải tuyến đường động theo dữ liệu thực tế từ MongoDB (farm_name, destination_store, distance_km)
 */
export function getRouteForBatch(batchCode, batch = null) {
  const tj = batch?.transportJourney || batch?.transport_journey || {};
  const farmName = (batch?.farm_name || batch?.farmName || '').trim();
  const destStore = (tj.destination_store || '').trim();
  const dbDistanceKm = Number(tj.distance_km || 0);
  const canonicalKm = resolveCanonicalDistanceKm(farmName);

  const parseCoords = (val) => {
    const isValidGeo = (lat, lng) =>
      lat != null && lat !== '' && lng != null && lng !== '' &&
      Number.isFinite(Number(lat)) && Number.isFinite(Number(lng)) &&
      Math.abs(Number(lat)) > 0.001 && Math.abs(Number(lng)) > 0.001;
    if (Array.isArray(val) && val.length >= 2 && isValidGeo(val[0], val[1])) {
      return [Number(val[0]), Number(val[1])];
    }
    if (val && typeof val === 'object') {
      const lat = val.lat ?? val.latitude;
      const lng = val.lng ?? val.longitude;
      if (isValidGeo(lat, lng)) {
        return [Number(lat), Number(lng)];
      }
    }
    return null;
  };

  // Xây dựng tuyến động ưu tiên tọa độ thực từ MongoDB (origin_coords / dest_coords) rồi mới nội suy địa danh
  const normFarm = farmName.toLowerCase();
  const matchedOrigin = VIETNAM_ORIGIN_COORDS.find((loc) =>
    loc.keywords.some((kw) => normFarm.includes(kw))
  );
  const originCoords =
    parseCoords(batch?.origin_coords) ||
    parseCoords(tj?.origin_coords) ||
    (matchedOrigin ? matchedOrigin.coords : [11.9404, 108.4583]);

  const normDest = destStore.toLowerCase();
  const matchedDest = VIETNAM_DEST_COORDS.find((loc) =>
    loc.keywords.some((kw) => normDest.includes(kw))
  );
  const destCoords =
    parseCoords(batch?.dest_coords) ||
    parseCoords(tj?.dest_coords) ||
    (matchedDest ? matchedDest.coords : [10.7295, 106.7068]);

  const midCoords = [
    Number(((originCoords[0] + destCoords[0]) / 2).toFixed(4)),
    Number(((originCoords[1] + destCoords[1]) / 2).toFixed(4)),
  ];
  const originLabel = farmName || 'Cơ sở sản xuất';
  const destLabel = destStore || 'Kho Tiếp Nhận Siêu Thị';
  const computedKm = dbDistanceKm > 0 ? dbDistanceKm : (canonicalKm > 0 ? canonicalKm : computeHaversineKm(originCoords, destCoords));

  return {
    routeName: `${originLabel} → ${destLabel} (${computedKm} km)`,
    highway: `${computedKm} km • Hành lang Logistics Chuỗi Lạnh Quốc Gia`,
    totalKm: computedKm,
    center: midCoords,
    zoom: computedKm > 400 ? 6 : computedKm > 150 ? 7 : 10,
    coords: [originCoords, midCoords, destCoords],
    checkpoints: [
      { name: originLabel, coords: originCoords, type: 'origin', time: 'Xuất phát', note: 'Điểm xuất bến • Niêm phong chuỗi lạnh' },
      { name: 'Trạm Trung Chuyển Tuyến Lạnh', coords: midCoords, type: 'waypoint', time: 'Giữa tuyến', note: 'Kiểm soát vi khí hậu IoT liên tục' },
      { name: destLabel, coords: destCoords, type: 'destination', time: 'Điểm đích', note: 'Cổng tiếp nhận KCS siêu thị' },
    ],
  };
}

/**
 * Hàm nội suy vị trí GPS mượt mà dọc theo tuyến đường theo tiến độ di chuyển (0.0 -> 1.0)
 */
export function getInterpolatedPosition(coords, progress) {
  if (!coords || coords.length === 0) return [10.76, 106.69];
  if (progress <= 0) return coords[0];
  if (progress >= 1) return coords[coords.length - 1];
  const numSegments = coords.length - 1;
  const scaled = progress * numSegments;
  const segIndex = Math.min(Math.floor(scaled), numSegments - 1);
  const frac = scaled - segIndex;
  const lat = coords[segIndex][0] + frac * (coords[segIndex + 1][0] - coords[segIndex][0]);
  const lng = coords[segIndex][1] + frac * (coords[segIndex + 1][1] - coords[segIndex][1]);
  return [Number(lat.toFixed(5)), Number(lng.toFixed(5))];
}

/**
 * Bản đồ GPS Hành trình Xe Lạnh Thực tế tại Việt Nam (react-leaflet)
 * - Đa dạng tuyến đường tự động theo mã lô hàng được chọn
 * - Chiều cao cân đối hoàn hảo khớp với biểu đồ kép bên cạnh
 * - Vị trí xe ban đầu đỗ chính xác 100% tại điểm xuất bến (chỉ di chuyển khi xe đã bắt đầu chạy)
 * - Tự động cập nhật vị trí GPS di chuyển thời gian thực dọc tuyến
 * - Nút thu nhỏ bản đồ rõ nét chuẩn design
 */
export function VietnamColdChainMap({
  latestTelemetry = null,
  batchCode = '',
  batch = null,
  profile = null,
  blockchainVerification = null,
  vehiclePlate = '',
  isTripStarted = false,
  isTripDelivered = false,
  isAtDestination = false,
  isBatchAssigned = false,
  currentLat = null,
  currentLng = null,
  tripProgress = 0,
}) {
  const [isExpanded, setIsExpanded] = React.useState(false);

  React.useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') setIsExpanded(false);
    };
    if (isExpanded) {
      window.addEventListener('keydown', handleKeyDown);
    }
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isExpanded]);

  const hasBatchSelected = Boolean(batch && (batch.batch_code || batchCode));

  // Chọn tuyến đường tương ứng với lô hàng được chọn
  const routeData = getRouteForBatch(batchCode, batch);
  const routeCoords = routeData.checkpoints.map((cp) => cp.coords);

  // Điểm xuất bến & Điểm đích
  const originLat = routeCoords[0][0];
  const originLng = routeCoords[0][1];
  const destLat = routeCoords[routeCoords.length - 1][0];
  const destLng = routeCoords[routeCoords.length - 1][1];

  let vehicleLat = originLat;
  let vehicleLng = originLng;

  const hasValidCoords = (lat, lng) =>
    lat != null && lat !== '' && lng != null && lng !== '' &&
    Number.isFinite(Number(lat)) && Number.isFinite(Number(lng)) &&
    Math.abs(Number(lat)) > 0.001 && Math.abs(Number(lng)) > 0.001;

  if (isTripDelivered) {
    vehicleLat = destLat;
    vehicleLng = destLng;
  } else if (isTripStarted && isBatchAssigned && hasBatchSelected) {
    if (isAtDestination) {
      vehicleLat = destLat;
      vehicleLng = destLng;
    } else if (hasValidCoords(currentLat, currentLng)) {
      vehicleLat = Number(currentLat);
      vehicleLng = Number(currentLng);
    } else if (tripProgress > 0) {
      const [iLat, iLng] = getInterpolatedPosition(routeCoords, tripProgress);
      vehicleLat = iLat;
      vehicleLng = iLng;
    } else {
      const midPoint = routeCoords[Math.min(1, routeCoords.length - 2)] || [originLat, originLng];
      if (hasValidCoords(latestTelemetry?.latitude, latestTelemetry?.longitude)) {
        vehicleLat = Number(latestTelemetry.latitude);
        vehicleLng = Number(latestTelemetry.longitude);
      } else {
        vehicleLat = midPoint[0];
        vehicleLng = midPoint[1];
      }
    }
  } else {
    vehicleLat = originLat;
    vehicleLng = originLng;
  }
  if (!Number.isFinite(vehicleLat) || !Number.isFinite(vehicleLng)) {
    vehicleLat = originLat;
    vehicleLng = originLng;
  }

  const currentTemp = latestTelemetry?.temperature ?? latestTelemetry?.temp ?? null;
  const currentGasVal = latestTelemetry?.gas_ppm ?? latestTelemetry?.gas_value ?? latestTelemetry?.gasPpm ?? null;
  const gasLabel = profile?.gasType ? `Khí ${profile.gasType}` : 'Khí sinh học MQ';
  const gasThresholdText = profile?.maxGas && Number(profile.maxGas) > 0
    ? `≤ ${profile.maxGas} ppm`
    : 'Theo quy chuẩn';
  const alertStatus = latestTelemetry?.alert_status ?? latestTelemetry?.alertTriggered ?? 'NORMAL';
  const isBreach = alertStatus && alertStatus !== 'NORMAL';
  const showLiveMetrics = hasBatchSelected && isBatchAssigned && (isTripStarted || isTripDelivered);

  const renderMapCore = (expandedMode = false) => (
    <div className="w-full h-full relative z-0 min-h-[380px]">
      <MapContainer
        key={`${batchCode || 'NONE'}-${expandedMode}-${isBatchAssigned}-${hasBatchSelected}`}
        center={routeData.center}
        zoom={expandedMode ? routeData.zoom + 1 : routeData.zoom}
        scrollWheelZoom={expandedMode}
        style={{ height: '100%', width: '100%', minHeight: expandedMode ? '500px' : '380px' }}
      >
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        <MapResizer />

        {/* CHỈ VẼ TUYẾN ĐƯỜNG KHI ĐÃ CHỌN LÔ VÀ LÔ ĐÃ CÓ TÀI XẾ NHẬN */}
        {hasBatchSelected && isBatchAssigned && (
          <Polyline
            positions={routeCoords}
            pathOptions={{ color: '#134E4A', weight: expandedMode ? 5 : 4, dashArray: '8, 6' }}
          />
        )}

        {/* KHI ĐÃ CHỌN LÔ NHƯNG CHƯA CÓ TÀI XẾ: CHỈ HIỂN THỊ ĐIỂM KHO NÔNG TRẠI */}
        {hasBatchSelected && !isBatchAssigned && (
          <CircleMarker
            center={routeCoords[0]}
            radius={expandedMode ? 10 : 8}
            pathOptions={{ color: '#1A1A1A', fillColor: '#9CA3AF', fillOpacity: 0.95, weight: 2.5 }}
          >
            <Popup>
              <div className="text-xs font-sans p-1">
                <strong className="text-neutral-800">Kho lưu trữ: {routeData.checkpoints[0].name}</strong>
                <div className="text-[11px] text-amber-600 font-bold mt-1">⏳ Chưa có tài xế nhận lô hàng</div>
                <div className="text-[10px] text-neutral-400 mt-0.5">Tuyến đường vận chuyển sẽ được vẽ khi xe tiếp nhận.</div>
              </div>
            </Popup>
          </CircleMarker>
        )}

        {/* KHI ĐÃ CHỌN LÔ VÀ ĐÃ CÓ TÀI XẾ: VẼ CÁC TRẠM VÀ VỊ TRÍ XE */}
        {hasBatchSelected && isBatchAssigned && (
          <>
            {routeData.checkpoints.map((cp, idx) => {
              const isOrigin = idx === 0;
              const isDest = idx === routeData.checkpoints.length - 1;
              const fillColor = isOrigin ? '#10B981' : isDest ? '#0284C7' : '#F59E0B';
              const radius = (isOrigin || isDest) ? (expandedMode ? 9 : 7) : 5.5;

              return (
                <CircleMarker
                  key={idx}
                  center={cp.coords}
                  radius={radius}
                  pathOptions={{ color: '#1A1A1A', fillColor, fillOpacity: 0.95, weight: 2 }}
                >
                  <Popup>
                    <div className="text-xs font-sans">
                      <strong className={isOrigin ? 'text-emerald-700' : isDest ? 'text-sky-700' : 'text-[#134E4A] dark:text-[#5EEAD4]'}>
                        {cp.name}
                      </strong>
                      <div className="text-[11px] text-neutral-500 mt-0.5">{cp.note}</div>
                      <div className="text-[10px] text-neutral-400 font-mono mt-0.5">Dự kiến: {cp.time}</div>
                    </div>
                  </Popup>
                </CircleMarker>
              );
            })}

            <CircleMarker
              center={[vehicleLat, vehicleLng]}
              radius={expandedMode ? 13 : 10}
              pathOptions={{
                color: '#FFFFFF',
                fillColor: isBreach ? '#EF4444' : isTripDelivered ? '#10B981' : isTripStarted ? '#134E4A' : '#F59E0B',
                fillOpacity: 1,
                weight: 3.5,
              }}
            >
              <Popup>
                <div className="text-xs font-sans p-1">
                  <div className="font-bold text-[#134E4A] dark:text-[#5EEAD4]">
                    🚛 {vehiclePlate}
                  </div>
                  <div className="text-[11px] font-semibold mt-0.5">
                    {isTripDelivered
                      ? '✓ Đã bàn giao tại điểm đích'
                      : isTripStarted
                        ? (isAtDestination ? '📍 Đã tới bến đích' : '⚡ Xe đang di chuyển trên đường')
                        : '⏳ Xe đang đỗ tại bến xuất phát'}
                  </div>
                  <div className="mt-1">Mã lô: <strong>{batchCode}</strong></div>
                  <div>Nhiệt độ hiện tại: <strong>{showLiveMetrics ? `${currentTemp}°C` : '-- °C'}</strong></div>
                  <div className="text-[10px] text-neutral-400 font-mono mt-0.5">
                    Tọa độ GPS: {vehicleLat.toFixed(4)}°N, {vehicleLng.toFixed(4)}°E
                  </div>
                </div>
              </Popup>
            </CircleMarker>
          </>
        )}
      </MapContainer>

      {/* Floating status badge */}
      <div className="absolute bottom-3 left-3 z-[1000] bg-white/95 dark:bg-[#0F171A]/95 backdrop-blur-md px-3.5 py-1.5 rounded-full border border-slate-200/90 dark:border-slate-800 text-[11px] font-semibold text-[#1A1A1A] dark:text-[#F5F5F5] shadow-sm flex items-center gap-2">
        <span
          className={`w-2 h-2 rounded-full ${!hasBatchSelected || !isBatchAssigned
            ? 'bg-neutral-400'
            : isTripStarted
              ? 'bg-[#134E4A] dark:bg-[#1B6B5C] animate-pulse'
              : isTripDelivered
                ? 'bg-emerald-500'
                : 'bg-amber-400'
            }`}
        />
        <span>
          {!hasBatchSelected
            ? 'Chưa chọn lô hàng'
            : !isBatchAssigned
              ? 'Chưa có tài xế nhận lô hàng'
              : routeData.routeName}
        </span>
      </div>
    </div>
  );

  return (
    <>
      <div className="w-full h-full min-h-[420px] rounded-xl overflow-hidden border border-slate-200/90 dark:border-slate-800 shadow-sm relative z-0 flex flex-col">
        <button
          type="button"
          onClick={() => setIsExpanded(true)}
          className="absolute top-3 right-3 z-[1000] bg-white/95 dark:bg-[#0F171A]/95 hover:bg-[#134E4A] dark:hover:bg-[#1B6B5C] hover:text-white dark:hover:bg-[#134E4A] dark:hover:bg-[#1B6B5C] text-[#134E4A] dark:text-[#5EEAD4] backdrop-blur-md px-3.5 py-1.5 rounded-full border border-slate-200/90 dark:border-slate-800 text-xs font-bold transition-all shadow-md flex items-center gap-1.5 cursor-pointer"
          title="Phóng to bản đồ"
        >
          <Maximize size={13} />
          Phóng to bản đồ
        </button>
        <div className="flex-1 w-full h-full min-h-[380px]">
          {renderMapCore(false)}
        </div>
      </div>

      {/* Modal phóng to giao diện bản đồ */}
      {isExpanded && (
        <div className="fixed inset-0 z-[99999] bg-[#060B0D]/85 backdrop-blur-md flex flex-col p-3 md:p-6 animate-fadeIn">
          {/* Thanh điều khiển trên cùng */}
          <div className="flex flex-wrap items-center justify-between gap-4 mb-3 bg-white dark:bg-[#0F171A] px-5 py-3.5 rounded-lg border border-slate-200/90 dark:border-slate-800 shadow-lg">
            <div className="flex flex-wrap items-center gap-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-[#134E4A]/10 dark:bg-[#1B6B5C]/15 text-[#134E4A] dark:text-[#5EEAD4] flex items-center justify-center font-bold">
                  <Truck size={22} />
                </div>
                <div>
                  <h3 className="text-base sm:text-lg font-bold text-[#1A1A1A] dark:text-[#F5F5F5] flex items-center gap-2.5">
                    <span>Giám sát hành trình xe lạnh chuỗi cung ứng</span>
                    {hasBatchSelected && isBatchAssigned && isTripStarted && (
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md text-[11px] font-bold bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 animate-pulse">
                        <span className="w-2 h-2 rounded-full bg-emerald-500" />
                        Live
                      </span>
                    )}
                  </h3>
                  {hasBatchSelected && isBatchAssigned && (
                    <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
                      {routeData.highway} &bull; {routeData.routeName}
                    </p>
                  )}
                </div>
              </div>

              {/* Biển số vàng và Mã lô lớn dễ nhìn bên cạnh tiêu đề */}
              {!hasBatchSelected ? (
                <span className="px-4 py-2 rounded-xl bg-neutral-100 dark:bg-white/5 border border-neutral-200 dark:border-white/10 text-xs font-bold text-neutral-500">
                  Chưa chọn lô hàng
                </span>
              ) : (
                <div className="flex flex-wrap items-center gap-3">
                  {isBatchAssigned && vehiclePlate ? (
                    <div className="inline-flex flex-col items-center justify-center bg-slate-100 dark:bg-slate-800 border-2 border-slate-400 dark:border-slate-600 rounded-xl px-4 py-1.5 shadow-sm">
                      <div className="text-[9px] font-bold tracking-widest text-neutral-800 uppercase flex items-center gap-1">
                        <span>VIỆT NAM</span>
                        <span className="w-1 h-1 rounded-full bg-red-600" />
                      </div>
                      <div className="font-mono text-lg sm:text-xl font-bold tracking-widest text-slate-900 dark:text-white leading-none mt-0.5">
                        {vehiclePlate}
                      </div>
                    </div>
                  ) : (
                    <span className="px-3.5 py-1.5 rounded-xl bg-neutral-100 dark:bg-white/5 border border-neutral-200 dark:border-white/10 text-xs font-bold text-neutral-500">
                      Chưa có tài xế nhận lô hàng
                    </span>
                  )}

                  <div className="px-4 py-2 rounded-xl bg-[#134E4A]/10 dark:bg-[#1B6B5C]/15 border border-[#134E4A]/30 dark:border-[#2E6F40]/30 flex items-center gap-2">
                    <span className="text-[11px] font-extrabold uppercase text-neutral-500 dark:text-neutral-400">
                      Mã lô:
                    </span>
                    <span className="font-mono text-lg sm:text-xl font-bold text-[#134E4A] dark:text-[#5EEAD4]">
                      {batchCode}
                    </span>
                  </div>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => setIsExpanded(false)}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#134E4A] hover:bg-[#0F3D3A] dark:bg-[#1B6B5C] dark:hover:bg-[#24826F] active:scale-95 text-white text-xs font-semibold transition-all shadow-sm cursor-pointer shrink-0"
              title="Thu nhỏ bản đồ (phím ESC)"
            >
              <Minimize size={15} />
              <span>Thu nhỏ bản đồ</span>
            </button>
          </div>

          {/* Bản đồ lớn & Bảng HUD thời gian thực */}
          <div className="flex-1 w-full rounded-lg overflow-hidden border border-slate-200/90 dark:border-slate-800 shadow-2xl relative flex flex-col lg:flex-row">
            <div className="flex-1 h-full min-h-[350px]">
              {renderMapCore(true)}
            </div>

            {/* Bảng HUD thông số chi tiết của tuyến đường tương ứng */}
            <div className="w-full lg:w-[380px] bg-white/95 dark:bg-[#0F171A]/95 backdrop-blur-md p-5 border-t lg:border-t-0 lg:border-l border-slate-200/90 dark:border-slate-800 flex flex-col justify-between overflow-y-auto">
              <div className="space-y-4">
                <div>
                  <div className="text-xs font-bold text-neutral-400 uppercase tracking-wider">
                    Thông số vi khí hậu thời gian thực
                  </div>
                  <div className="grid grid-cols-2 gap-2 mt-2">
                    <div className="p-3 rounded-xl bg-[#134E4A]/10 dark:bg-[#1B6B5C]/15 dark:bg-white/5 border border-slate-200/90 dark:border-slate-800">
                      <div className="text-[10px] font-bold text-neutral-400">Nhiệt độ thùng</div>
                      <div className="text-xl font-extrabold text-[#134E4A] dark:text-[#5EEAD4] mt-0.5">
                        {showLiveMetrics && currentTemp != null ? `${Number(currentTemp).toFixed(1)}°C` : '—'}
                      </div>
                      <div className="text-[10px] text-neutral-400 mt-0.5 font-medium">
                        {showLiveMetrics
                          ? (isBreach ? 'Cảnh báo vi phạm' : (profile ? `${profile.minTemp}°C – ${profile.maxTemp}°C` : 'Đạt chuẩn'))
                          : !hasBatchSelected ? 'Chưa chọn lô hàng' : 'Chưa kích hoạt'}
                      </div>
                    </div>
                    <div className="p-3 rounded-xl bg-[#134E4A]/10 dark:bg-[#1B6B5C]/15 dark:bg-white/5 border border-slate-200/90 dark:border-slate-800">
                      <div className="text-[10px] font-bold text-neutral-400">{gasLabel}</div>
                      <div className="text-xl font-extrabold text-[#1A1A1A] dark:text-[#F5F5F5] mt-0.5">
                        {showLiveMetrics && currentGasVal != null ? `${Number(currentGasVal).toFixed(1)} ppm` : '—'}
                      </div>
                      <div className="text-[10px] text-neutral-400 mt-0.5 font-medium">
                        {showLiveMetrics ? gasThresholdText : !hasBatchSelected ? 'Chưa chọn lô hàng' : 'Chưa kích hoạt'}
                      </div>
                    </div>
                  </div>
                </div>

                <div>
                  <div className="text-xs font-bold text-neutral-400 uppercase tracking-wider">
                    Các trạm kiểm soát của tuyến
                  </div>
                  {!hasBatchSelected ? (
                    <div className="mt-3 p-4 rounded-xl bg-neutral-100/70 dark:bg-white/5 border border-dashed border-neutral-300 dark:border-neutral-700 text-center text-xs font-bold text-neutral-500">
                      Chưa chọn lô hàng
                    </div>
                  ) : !isBatchAssigned ? (
                    <div className="mt-3 p-4 rounded-xl bg-neutral-100/70 dark:bg-white/5 border border-dashed border-neutral-300 dark:border-neutral-700 text-center text-xs font-bold text-neutral-500">
                      Chưa có tài xế nhận lô hàng
                    </div>
                  ) : (
                    <div className="mt-3 space-y-3">
                      {routeData.checkpoints.map((cp, idx) => {
                        const isOrigin = idx === 0;
                        const isDest = idx === routeData.checkpoints.length - 1;
                        const isCurrent = isTripDelivered
                          ? isDest
                          : isTripStarted
                            ? (isAtDestination ? isDest : idx === 1)
                            : isOrigin;

                        return (
                          <div key={idx} className="flex items-start gap-2.5 text-xs">
                            <span
                              className={`w-2.5 h-2.5 rounded-full mt-1 shrink-0 ${isCurrent
                                ? 'bg-[#134E4A] dark:bg-[#1B6B5C] animate-ping'
                                : isOrigin
                                  ? 'bg-emerald-500'
                                  : isDest
                                    ? 'bg-sky-500'
                                    : 'bg-neutral-300 dark:bg-neutral-600'
                                }`}
                            />
                            <div>
                              <div className={`font-bold ${isCurrent ? 'text-[#134E4A] dark:text-[#5EEAD4]' : 'text-[#1A1A1A] dark:text-[#F5F5F5]'}`}>
                                {cp.name}
                              </div>
                              <div className="text-[11px] text-neutral-400">
                                {cp.time} &bull; {cp.note}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              <div className="mt-4 pt-4 border-t border-slate-200/90 dark:border-slate-800 flex items-center justify-between text-xs">
                <span className="text-neutral-400">Bảo chứng sổ cái:</span>
                <span className="font-mono text-[11px] text-[#134E4A] dark:text-[#5EEAD4] font-bold">
                  {!hasBatchSelected
                    ? 'Chưa chọn lô hàng'
                    : blockchainVerification == null
                      ? 'Đang xác thực sổ cái...'
                      : blockchainVerification.chainValid === true
                        ? `100% Khớp ECDSA (${blockchainVerification.totalBlocks ?? 0} khối)`
                        : 'CẢNH BÁO SAI LỆCH SỔ CÁI'}
                </span>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

/**
 * Mạng Lưới Đồ Thị Chuỗi Cung Ứng (Farm-to-Fork Supply Chain Graph)
 * Phong cách Momentum tối giản, tinh tế, không chữ nhỏ rườm rà.
 */
export function SupplyChainGraphView({ batch = {}, stages = [], latestTelemetry = null, currentTemp = null, currentGas = null }) {
  const batchStatus = (batch?.status || 'CREATED').toUpperCase();
  const farmName = batch?.farm_name || batch?.producer_name || 'Nông Trại Sản Xuất';
  const rawVehicle =
    batch?.transportJourney?.vehicle_plate ||
    batch?.transport_journey?.vehicle_plate ||
    batch?.transport_vehicle_plate ||
    batch?.vehicle_plate ||
    '';
  const hasVehicle = Boolean(rawVehicle && rawVehicle.trim() !== '' && !rawVehicle.toUpperCase().includes('CHƯA'));
  const vehicleLabel = hasVehicle ? rawVehicle : 'Chưa phân công xe';
  const rawCreatedAt = batch?.created_at || batch?.createdAt;
  const formatSafeDate = (raw, mode = 'datetime', fallback = null) => {
    if (!raw) return fallback;
    const d = new Date(raw);
    if (Number.isNaN(d.getTime())) return fallback;
    return mode === 'time'
      ? d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })
      : d.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  };
  const createdAt = formatSafeDate(rawCreatedAt, 'datetime', 'Đã đúc Block #0');
  const latestTs = latestTelemetry?.recorded_at || latestTelemetry?.timestamp;
  const currentTime = formatSafeDate(latestTs, 'time', null);

  const isRecalled =
    batchStatus.includes('RECALL') ||
    batchStatus === 'QC_REJECTED';

  const isTransporting =
    isRecalled ||
    batchStatus === 'IN_TRANSIT' ||
    batchStatus === 'ARRIVED_AT_STORE' ||
    batchStatus === 'DELIVERED' ||
    batchStatus === 'QC_ACCEPTED' ||
    batchStatus === 'ON_SHELF' ||
    batchStatus === 'SOLD';
  const isArrivedOrLater =
    isRecalled ||
    batchStatus === 'ARRIVED_AT_STORE' ||
    batchStatus === 'DELIVERED' ||
    batchStatus === 'QC_ACCEPTED' ||
    batchStatus === 'ON_SHELF' ||
    batchStatus === 'SOLD';
  const isQcDone = batchStatus === 'QC_ACCEPTED' || batchStatus === 'ON_SHELF' || batchStatus === 'SOLD';
  const isOnShelf = batchStatus === 'ON_SHELF' || batchStatus === 'SOLD';
  const isSold = batchStatus === 'SOLD';

  const dynamicStages = [
    {
      id: 1,
      name: farmName,
      desc: `Khai báo nguồn gốc & Đúc Genesis Block (${batch?.batch_code || 'Lô hàng'}) • ${Number(batch?.total_weight_kg || batch?.weight_kg || 0).toFixed(0)} kg`,
      status: 'COMPLETED',
      time: createdAt,
    },
    {
      id: 2,
      name: `Vận Chuyển Xe Lạnh (${vehicleLabel})`,
      desc: isRecalled
        ? 'Hoàn tất vận chuyển đến cổng tiếp nhận • Đã lưu trữ lịch sử vi khí hậu trên Blockchain'
        : isTransporting
          ? (() => {
            const rawT = currentTemp ?? latestTelemetry?.temperature ?? latestTelemetry?.temp;
            const rawG = currentGas ?? latestTelemetry?.gas_ppm ?? latestTelemetry?.gas_value;
            const hasT = rawT != null && Number.isFinite(Number(rawT));
            const gasText = rawG != null && Number.isFinite(Number(rawG)) ? `${Number(rawG).toFixed(1)} ppm` : '--';
            return hasT
              ? `Nhiệt độ ${isArrivedOrLater ? 'trung bình' : 'hiện tại'}: ${Number(rawT).toFixed(1)}°C • Khí: ${gasText}`
              : 'Đang chờ cảm biến IoT truyền gói tin vi khí hậu...';
          })()
          : hasVehicle
            ? 'Chờ tài xế khởi hành chuyến xe • Cảm biến nhiệt độ & khí ở chế độ chờ'
            : 'Chưa phân công xe vận chuyển • Cảm biến chưa kích hoạt',
      status: isArrivedOrLater ? 'COMPLETED' : batchStatus === 'IN_TRANSIT' ? 'ACTIVE' : 'PENDING',
      time: isRecalled ? 'Đã giao tới cổng' : batchStatus === 'IN_TRANSIT' ? (currentTime ? `Cập nhật ${currentTime}` : 'Đang vận chuyển') : isArrivedOrLater ? 'Đã bàn giao' : hasVehicle ? 'Chờ rời bến' : 'Chưa phân công',
    },
    {
      id: 3,
      name: 'Cổng Tiếp Nhận QC Siêu Thị',
      desc: isRecalled
        ? 'Kiểm định không đạt chuẩn • Đã phát lệnh thu hồi khẩn cấp về nông trại'
        : isQcDone
          ? 'Đã nghiệm thu đạt chuẩn & Ký số tiếp nhận'
          : 'Chờ kiểm định đối soát chất lượng 72h',
      status: isRecalled
        ? 'REJECTED'
        : isOnShelf
          ? 'COMPLETED'
          : isQcDone
            ? 'COMPLETED'
            : batchStatus === 'ARRIVED_AT_STORE' || batchStatus === 'DELIVERED'
              ? 'ACTIVE'
              : 'PENDING',
      time: isRecalled ? 'Đã thu hồi' : isQcDone ? 'Đã nghiệm thu' : batchStatus === 'ARRIVED_AT_STORE' || batchStatus === 'DELIVERED' ? 'Chờ KCS duyệt' : 'Chờ xe đến cổng',
    },
    {
      id: 4,
      name: 'Kệ Hàng Thông Minh FEFO',
      desc: isRecalled
        ? 'Đình chỉ nhập kệ • Toàn bộ tem niêm phong số đã bị hủy (SEAL_VOID)'
        : isOnShelf || isSold
          ? 'Đã hoàn tất lên quầy kệ • Sắp xếp tối ưu hạn dùng FEFO'
          : 'Chờ phân luồng nhập quầy kệ',
      status: isRecalled ? 'BLOCKED' : (isOnShelf || isSold) ? 'COMPLETED' : 'PENDING',
      time: isRecalled ? 'Đã hủy' : (isOnShelf || isSold) ? 'Đã xếp kệ' : 'Chờ xếp kệ',
    },
    {
      id: 5,
      name: 'Quầy Thu Ngân POS',
      desc: isRecalled
        ? 'Đã đưa vào Redis Blacklist • Khóa quẹt mã thanh toán trên toàn hệ thống'
        : isSold
          ? 'Đã hoàn tất thanh toán & Hủy tem niêm phong số'
          : isOnShelf
            ? 'Đang mở bán tại quầy kệ • Sẵn sàng quét mã thanh toán POS'
            : 'Sẵn sàng phục vụ người tiêu dùng',
      status: isRecalled ? 'BLOCKED' : isSold ? 'COMPLETED' : isOnShelf ? 'ACTIVE' : 'PENDING',
      time: isRecalled ? 'Khóa POS' : isSold ? 'Đã bán hết' : isOnShelf ? 'Sẵn sàng bán' : 'Sẵn sàng',
    },
  ];

  const currentStages = stages.length > 0 ? stages : dynamicStages;

  return (
    <div className="space-y-2.5">
      {currentStages.map((st, idx) => {
        const isDone = st.status === 'COMPLETED';
        const isActive = st.status === 'ACTIVE';
        const isRejected = st.status === 'REJECTED';
        const isBlocked = st.status === 'BLOCKED';
        const statusLabel = isDone
          ? 'Hoàn thành'
          : isActive
            ? 'Đang thực hiện'
            : isRejected
              ? 'Đã thu hồi'
              : isBlocked
                ? 'Đã khóa / Hủy'
                : 'Chờ xử lý';
        return (
          <div
            key={st.id || idx}
            className={`flex items-center gap-3.5 p-3.5 rounded-lg border transition-all ${isActive
              ? 'border-[#134E4A]/30 dark:border-[#2E6F40]/30 bg-[#134E4A]/[0.03] dark:bg-[#1B6B5C]/[0.03] shadow-[0_4px_16px_rgba(19, 78, 74,0.08)]'
              : isRejected || isBlocked
                ? 'border-red-500/20 bg-red-500/[0.03]'
                : 'border-slate-200/90 dark:border-slate-800 bg-white/40 dark:bg-white/[0.02]'
              }`}
          >
            <div
              className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-[12px] font-bold ${isDone
                ? 'bg-emerald-500 text-white shadow-sm'
                : isActive
                  ? 'bg-[#134E4A] dark:bg-[#1B6B5C] text-white shadow-[0_4px_12px_rgba(19, 78, 74,0.30)]'
                  : isRejected || isBlocked
                    ? 'bg-red-500 text-white shadow-sm'
                    : 'bg-slate-50 dark:bg-white/10 text-neutral-400'
                }`}
            >
              {idx + 1}
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-[13px] font-bold text-[#1A1A1A] dark:text-[#F5F5F5]">
                  {st.name}
                </h4>
                <span className="text-[11px] font-medium text-neutral-400 shrink-0 font-mono">
                  {st.time}
                </span>
              </div>
              <div className="mt-1 flex items-center gap-2">
                <span
                  className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold ${isDone
                    ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                    : isActive
                      ? 'bg-[#134E4A]/10 dark:bg-[#1B6B5C]/10 text-[#134E4A] dark:text-[#5EEAD4]'
                      : isRejected || isBlocked
                        ? 'bg-red-500/10 text-red-600 dark:text-red-400 border border-red-500/20'
                        : 'bg-slate-50 dark:bg-white/5 text-neutral-400'
                    }`}
                >
                  {statusLabel}
                </span>
                <span className="text-[11.5px] text-neutral-400 dark:text-neutral-500 truncate">
                  {st.desc}
                </span>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
