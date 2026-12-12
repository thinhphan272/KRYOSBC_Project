import { NativeModules, Platform } from 'react-native';

function resolveDefaultApiBase() {
  if (typeof process !== 'undefined' && process.env?.EXPO_PUBLIC_API_BASE_URL) {
    return process.env.EXPO_PUBLIC_API_BASE_URL;
  }
  if (Platform.OS === 'web' && typeof window !== 'undefined' && window.location?.hostname) {
    const h = window.location.hostname;
    if (h === 'localhost' || h === '127.0.0.1') {
      return `http://${h}:8080/api/v1`;
    }
    return `${window.location.origin}/api/v1`;
  }
  const scriptUrl = NativeModules?.SourceCode?.scriptURL || '';
  const match = scriptUrl.match(/^https?:\/\/([^:/]+)/i);
  if (match && match[1]) {
    return `http://${match[1]}:8080/api/v1`;
  }
  return 'http://localhost:8080/api/v1';
}

export const DEFAULT_API_BASE = resolveDefaultApiBase();

async function fetchWithTimeout(url, options = {}, timeoutMs = 12000) {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    return await fetch(url, {
      ...options,
      ...(controller ? { signal: controller.signal } : {}),
    });
  } catch (err) {
    if (err?.name === 'AbortError') {
      throw new Error(`Hết thời gian kết nối tới máy chủ (${timeoutMs / 1000}s)`);
    }
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function parseJsonSafe(res) {
  const text = await res.text();
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch (e) {
    return { message: text.slice(0, 200) };
  }
}

// 1. Xác thực đăng nhập
export async function loginMobile(apiBaseUrl, username, password) {
  const res = await fetchWithTimeout(`${apiBaseUrl}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username: (username || '').trim(),
      password: password || '',
    }),
  });
  const data = await parseJsonSafe(res);
  if (!res.ok) {
    const error = new Error(data?.message || `Đăng nhập không thành công (HTTP ${res.status})`);
    error.status = res.status;
    error.data = data;
    throw error;
  }
  return data;
}

// 2. Đăng ký tài khoản Khách hàng người tiêu dùng
export async function registerMobileConsumer(apiBaseUrl, { username, password, fullName, phone }) {
  const res = await fetchWithTimeout(`${apiBaseUrl}/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username: (username || '').trim(),
      password: password || '',
      fullName: (fullName || username || '').trim(),
      role: 'CONSUMER',
      department: 'Khách Hàng Tiêu Dùng Mobile',
      phone: (phone || '').trim(),
    }),
  });
  const data = await parseJsonSafe(res);
  if (!res.ok) {
    const error = new Error(data?.message || `Đăng ký không thành công (HTTP ${res.status})`);
    error.status = res.status;
    error.data = data;
    throw error;
  }
  return data;
}

// 3. Tra cứu nguồn gốc tem QR / Lô hàng
export async function fetchTraceData(apiBaseUrl, code, { readonly = false } = {}) {
  const qs = readonly ? '?readonly=true' : '';
  const res = await fetchWithTimeout(`${apiBaseUrl}/trace/${encodeURIComponent(code)}${qs}`);
  const data = await parseJsonSafe(res);
  if (!res.ok) {
    throw new Error(data?.message || `HTTP ${res.status}`);
  }
  return data;
}

// 4. Kiểm toán KCS lô hàng
export async function fetchQcAuditData(apiBaseUrl, batchCode, token = '') {
  const headers = {};
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const res = await fetchWithTimeout(`${apiBaseUrl}/qc/audit/${encodeURIComponent(batchCode)}`, { headers });
  const data = await parseJsonSafe(res);
  if (!res.ok) {
    throw new Error(data?.message || `HTTP ${res.status}`);
  }
  return data;
}

// 4b. Xếp hàng lên kệ FEFO (dành cho SHELF_OPERATOR / ADMIN)
export async function stockShelfMobile(apiBaseUrl, batchCode, shelfName, staffName, token = '') {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const res = await fetchWithTimeout(`${apiBaseUrl}/shelf/stock/${encodeURIComponent(batchCode)}`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ shelfName, staffName }),
  });
  const data = await parseJsonSafe(res);
  if (!res.ok) throw new Error(data?.message || `HTTP ${res.status}`);
  return data;
}

// 4b2. Phê duyệt / Từ chối Smart Contract tại Cổng KCS (QC_INSPECTOR / ADMIN)
export async function approveQcGateMobile(apiBaseUrl, batchCode, payload, token = '') {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const res = await fetchWithTimeout(`${apiBaseUrl}/qc/approve/${encodeURIComponent(batchCode)}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  const data = await parseJsonSafe(res);
  if (!res.ok) throw new Error(data?.message || `HTTP ${res.status}`);
  return data;
}

// 4b3. Tải hàng đợi FEFO thực tế từ Redis ZSET
export async function fetchFefoQueuesMobile(apiBaseUrl, token = '') {
  const headers = {};
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const res = await fetchWithTimeout(`${apiBaseUrl}/shelf/fefo`, { headers });
  const data = await parseJsonSafe(res);
  if (!res.ok) throw new Error(data?.message || `HTTP ${res.status}`);
  return data;
}

// 4c. Tải danh sách vai trò RBAC từ MySQL
export async function fetchRolesMobile(apiBaseUrl) {
  const res = await fetchWithTimeout(`${apiBaseUrl}/auth/roles`);
  const data = await parseJsonSafe(res);
  if (!res.ok) {
    throw new Error(data?.message || `HTTP ${res.status}`);
  }
  return data;
}

// 5. Thanh toán quầy POS và hủy tem QR
export async function performPosCheckout(apiBaseUrl, serialCode, token = '', cashierId = 'MOBILE-POS') {
  const headers = { 'Content-Type': 'application/json' };
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const res = await fetchWithTimeout(`${apiBaseUrl}/pos/checkout`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ serialCode, cashierId }),
  });
  const data = await parseJsonSafe(res);
  return { httpCode: res.status, ...data };
}

// 6. Lấy dữ liệu vi khí hậu IoT của xe lạnh
export async function fetchTelemetryByBatch(apiBaseUrl, batchCode) {
  const res = await fetchWithTimeout(`${apiBaseUrl}/telemetry/${encodeURIComponent(batchCode)}`);
  const data = await parseJsonSafe(res);
  if (!res.ok) {
    throw new Error(data?.message || `HTTP ${res.status}`);
  }
  return data;
}

// 6b. Lấy danh sách cấu hình vi khí hậu (MySQL StorageProfile)
export async function fetchStorageProfilesMobile(apiBaseUrl) {
  const res = await fetchWithTimeout(`${apiBaseUrl}/profiles`);
  const data = await parseJsonSafe(res);
  if (!res.ok) {
    throw new Error(data?.message || `HTTP ${res.status}`);
  }
  return data;
}

// 6c. Điều khiển rơ-le dàn lạnh ESP32
export async function sendRelayCommandMobile(apiBaseUrl, deviceId, action, reason, token = '') {
  const headers = { 'Content-Type': 'application/json' };
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  const res = await fetchWithTimeout(`${apiBaseUrl}/iot/command`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ deviceId, action, reason }),
  });
  const data = await parseJsonSafe(res);
  if (!res.ok) throw new Error(data?.message || 'Lỗi gửi lệnh điều khiển lốc lạnh');
  return data;
}

// 6d. Lịch sử tra cứu người tiêu dùng (MongoDB)
export async function fetchConsumerHistoryMobile(apiBaseUrl, username, token = '') {
  const headers = {};
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const res = await fetchWithTimeout(`${apiBaseUrl}/consumer/history/${encodeURIComponent(username)}`, { headers });
  const data = await parseJsonSafe(res);
  if (!res.ok) {
    throw new Error(data?.message || `HTTP ${res.status}`);
  }
  return data;
}

// 6e. Lịch sử biên lai POS đã thanh toán (MySQL)
export async function fetchPosReceiptsMobile(apiBaseUrl, token = '') {
  const headers = {};
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const res = await fetchWithTimeout(`${apiBaseUrl}/pos/receipts`, { headers });
  const data = await parseJsonSafe(res);
  if (!res.ok) {
    throw new Error(data?.message || `HTTP ${res.status}`);
  }
  return data;
}

// 7. Lấy danh sách các lô hàng trên hệ thống
export async function fetchAllBatchesMobile(apiBaseUrl, token = '') {
  const headers = {};
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const res = await fetchWithTimeout(`${apiBaseUrl}/batches`, { headers });
  const data = await parseJsonSafe(res);
  if (!res.ok) {
    throw new Error(data?.message || `HTTP ${res.status}`);
  }
  return data;
}

// 8. Tài xế xác nhận Nhận lô (ACCEPT) hoặc Từ chối (REJECT)
export async function respondToBatchAssignmentMobile(apiBaseUrl, payload, token = '') {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const res = await fetchWithTimeout(`${apiBaseUrl}/driver/respond-batch`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  const data = await parseJsonSafe(res);
  if (!res.ok) throw new Error(data?.message || 'Lỗi phản hồi phân công lô hàng');
  return data;
}

// 9. Tài xế bắt đầu chuyến xe
export async function startDriverTripMobile(apiBaseUrl, payload, token = '') {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const res = await fetchWithTimeout(`${apiBaseUrl}/driver/start-trip`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  const data = await parseJsonSafe(res);
  if (!res.ok) throw new Error(data?.message || 'Lỗi bắt đầu chuyến xe');
  return data;
}

// 10. Tài xế hoàn thành chuyến xe
export async function completeDriverTripMobile(apiBaseUrl, payload, token = '') {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const res = await fetchWithTimeout(`${apiBaseUrl}/driver/complete-trip`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  const data = await parseJsonSafe(res);
  if (!res.ok) throw new Error(data?.message || 'Lỗi hoàn thành chuyến xe');
  return data;
}

// 11. Tài xế gửi yêu cầu mở cửa khẩn cấp đến Admin
export async function requestDoorOpenMobile(apiBaseUrl, payload, token = '') {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const res = await fetchWithTimeout(`${apiBaseUrl}/driver/request-door-open`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  const data = await parseJsonSafe(res);
  if (!res.ok) throw new Error(data?.message || 'Lỗi gửi yêu cầu mở cửa');
  return data;
}

// 12. Tài xế mở cửa hoặc đóng cửa thùng xe
export async function openTruckDoorMobile(apiBaseUrl, payload, token = '') {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const res = await fetchWithTimeout(`${apiBaseUrl}/driver/open-door`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  const data = await parseJsonSafe(res);
  if (!res.ok) throw new Error(data?.message || 'Lỗi thao tác cửa thùng xe');
  return data;
}

// 13. Lưu & Xóa lịch sử Sổ tay tiêu dùng MongoDB
export async function saveConsumerHistoryMobile(apiBaseUrl, username, item, token = '') {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const res = await fetchWithTimeout(`${apiBaseUrl}/consumer/history/${encodeURIComponent(username)}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(item),
  });
  const data = await parseJsonSafe(res);
  if (!res.ok) throw new Error(data?.message || `HTTP ${res.status}`);
  return data;
}

export async function deleteConsumerHistoryMobile(apiBaseUrl, username, batchCode, token = '') {
  const headers = {};
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const res = await fetchWithTimeout(
    `${apiBaseUrl}/consumer/history/${encodeURIComponent(username)}/${encodeURIComponent(batchCode)}`,
    { method: 'DELETE', headers }
  );
  const data = await parseJsonSafe(res);
  if (!res.ok) throw new Error(data?.message || `HTTP ${res.status}`);
  return data;
}

// 14. Nông trại khai báo lô mới & xác nhận thu hồi trên Mobile
export async function createFoodBatchMobile(apiBaseUrl, payload, token = '') {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const res = await fetchWithTimeout(`${apiBaseUrl}/batches`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  const data = await parseJsonSafe(res);
  if (!res.ok) throw new Error(data?.message || `HTTP ${res.status}`);
  return data;
}

export async function confirmRecallProducerMobile(apiBaseUrl, batchCode, payload, token = '') {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const res = await fetchWithTimeout(`${apiBaseUrl}/batches/${encodeURIComponent(batchCode)}/confirm-recall`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload || {}),
  });
  const data = await parseJsonSafe(res);
  if (!res.ok) throw new Error(data?.message || `HTTP ${res.status}`);
  return data;
}
