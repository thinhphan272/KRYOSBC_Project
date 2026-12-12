import axios from 'axios';

const resolveDefaultApiBase = () => {
  const envBase = import.meta.env.VITE_API_BASE_URL;
  if (envBase) {
    return envBase;
  }
  if (typeof window !== 'undefined' && window.location) {
    return `${window.location.origin}/api/v1`;
  }
  return 'http://localhost:8080/api/v1';
};

const API_BASE_URL = resolveDefaultApiBase();

export const resolveWebSocketUrl = () => {
  const envBase = import.meta.env.VITE_API_BASE_URL;
  if (envBase && /^https?:\/\//i.test(envBase)) {
    return envBase.replace(/\/api\/v1\/?$/, '') + '/ws-smartchain';
  }
  if (typeof window !== 'undefined' && window.location) {
    return `${window.location.origin}/ws-smartchain`;
  }
  return 'http://localhost:8080/ws-smartchain';
};

export const apiClient = axios.create({
  baseURL: API_BASE_URL,
  timeout: 12000,
  headers: {
    'Content-Type': 'application/json',
  },
});

apiClient.interceptors.request.use((config) => {
  config.baseURL = resolveDefaultApiBase();
  const token = localStorage.getItem('smartchain_jwt_token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

apiClient.interceptors.response.use(
  (response) => response,
  (error) => {
    const reqUrl = String(error?.config?.url || '');
    const isAuthAttempt = reqUrl.includes('/auth/login') || reqUrl.includes('/auth/register')
      || reqUrl.includes('/auth/google') || reqUrl.includes('/auth/change-password');
    const isPublicTrace = reqUrl.includes('/trace/');
    if (error.response && error.response.status === 401 && !isAuthAttempt && !isPublicTrace) {
      console.warn('[SmartChain Auth] Token JWT đã hết hạn hoặc không hợp lệ (401). Đang làm sạch...');
      localStorage.removeItem('smartchain_jwt_token');
      localStorage.removeItem('smartchain_user');
      window.dispatchEvent(new Event('smartchain-auth-expired'));
    }
    return Promise.reject(error);
  }
);

// 1. Authentication & RBAC (MySQL)
export const loginUser = async (username, password) => {
  const res = await apiClient.post('/auth/login', { username, password });
  if (res.data?.token) {
    localStorage.setItem('smartchain_jwt_token', res.data.token);
  }
  return res.data;
};

export const registerUser = async (payload) => {
  const res = await apiClient.post('/auth/register', payload);
  if (res.data?.token) {
    localStorage.setItem('smartchain_jwt_token', res.data.token);
  }
  return res.data;
};

export const adminCreateUser = async (payload) => {
  const res = await apiClient.post('/auth/users', payload);
  return res.data;
};

export const googleSignInApi = async (param1, param2 = '', param3 = '') => {
  let body = {};
  if (typeof param1 === 'object' && param1 !== null) {
    body = param1;
  } else {
    body = { email: param1, name: param2, phone: param3 };
  }
  const res = await apiClient.post('/auth/google', body);
  if (res.data?.token) {
    localStorage.setItem('smartchain_jwt_token', res.data.token);
  }
  return res.data;
};

export const toggleUserStatus = async (userId, isActive) => {
  const res = await apiClient.patch(`/auth/users/${encodeURIComponent(userId)}/status`, { isActive });
  return res.data;
};

export const updateUser = async (userId, payload) => {
  const res = await apiClient.put(`/auth/users/${encodeURIComponent(userId)}`, payload);
  return res.data;
};

export const deleteUser = async (userId) => {
  const res = await apiClient.delete(`/auth/users/${encodeURIComponent(userId)}`);
  return res.data;
};

export const changeUserPassword = async (payload) => {
  const res = await apiClient.post('/auth/change-password', payload);
  return res.data;
};

export const fetchAllUsers = async () => {
  const res = await apiClient.get('/auth/users');
  return res.data;
};

export const fetchAllRoles = async () => {
  const res = await apiClient.get('/auth/roles');
  return res.data;
};

// 2. Storage Profiles (MySQL & Redis)
export const fetchStorageProfiles = async () => {
  const res = await apiClient.get('/profiles');
  return res.data;
};

export const createStorageProfile = async (payload) => {
  const res = await apiClient.post('/profiles', payload);
  return res.data;
};

export const updateStorageProfile = async (categoryCode, payload) => {
  const res = await apiClient.put(`/profiles/${encodeURIComponent(categoryCode)}`, payload);
  return res.data;
};

export const deleteStorageProfile = async (categoryCode) => {
  const res = await apiClient.delete(`/profiles/${encodeURIComponent(categoryCode)}`);
  return res.data;
};

// 3. Batches & QR Serialization
export const fetchAllBatches = async () => {
  const res = await apiClient.get('/batches');
  return res.data;
};

export const createFoodBatch = async (payload) => {
  const res = await apiClient.post('/batches', payload);
  return res.data;
};

export const updateFoodBatch = async (batchCode, payload) => {
  const res = await apiClient.put(`/batches/${encodeURIComponent(batchCode)}`, payload);
  return res.data;
};

export const generateItemQrCodes = async (batchCode, payload) => {
  const res = await apiClient.post(`/batches/${encodeURIComponent(batchCode)}/generate-qr`, payload);
  return res.data;
};

export const getBatchScanHistory = async (batchCode) => {
  const res = await apiClient.get(`/batches/${encodeURIComponent(batchCode)}/scan-history`);
  return res.data;
};

export const confirmRecallByProducer = async (batchCode, payload = {}) => {
  const res = await apiClient.post(`/batches/${encodeURIComponent(batchCode)}/confirm-recall`, payload);
  return res.data;
};

// 4. Logistics, Telemetry & OTA Sync
export const fetchDriverTrips = async (vehiclePlate = 'all') => {
  const res = await apiClient.get('/driver/trips', { params: { vehiclePlate } });
  return res.data;
};

export const assignBatchToDriver = async (payload) => {
  const res = await apiClient.post('/driver/assign-batch', payload);
  return res.data;
};

export const revokeBatchAssignment = async (batchCode) => {
  const res = await apiClient.post('/driver/revoke-batch', { batchCode });
  return res.data;
};

export const respondToBatchAssignment = async (payload) => {
  const res = await apiClient.post('/driver/respond-batch', payload);
  return res.data;
};

export const requestDoorOpen = async (payload) => {
  const res = await apiClient.post('/driver/request-door-open', payload);
  return res.data;
};

export const approveDoorOpen = async (payload) => {
  const res = await apiClient.post('/driver/approve-door-open', payload);
  return res.data;
};

export const openTruckDoor = async (payload) => {
  const res = await apiClient.post('/driver/open-door', payload);
  return res.data;
};

export const startDriverTrip = async (payload) => {
  const res = await apiClient.post('/driver/start-trip', payload);
  return res.data;
};

export const completeDriverTrip = async (payload) => {
  const res = await apiClient.post('/driver/complete-trip', payload);
  return res.data;
};

export const resetDriverTrip = async (batchCode = '') => {
  const res = await apiClient.post('/driver/reset-trip', { batchCode });
  return res.data;
};

export const syncIotProfileOta = async (payload) => {
  const res = await apiClient.post('/iot/sync-profile', payload);
  return res.data;
};

export const triggerIotScenario = async (scenarioMode) => {
  const res = await apiClient.post(`/iot/scenario/${encodeURIComponent(scenarioMode)}`);
  return res.data;
};

export const sendRelayCommand = async (deviceId, action, reason) => {
  const res = await apiClient.post('/iot/command', { deviceId, action, reason });
  return res.data;
};

export const fetchTelemetryByBatch = async (batchCode) => {
  const res = await apiClient.get(`/telemetry/${encodeURIComponent(batchCode)}`);
  return res.data;
};

export const fetchLatestTelemetry = async (batchCode) => {
  const res = await apiClient.get(`/telemetry/latest/${encodeURIComponent(batchCode)}`);
  return res.data;
};

export const verifyBlockchainIntegrity = async (batchCode) => {
  const res = await apiClient.get(`/blockchain/verify/${encodeURIComponent(batchCode)}`);
  return res.data;
};

// 5. Inbound QC Audit & AI TTI Engine
export const runQcAudit = async (batchCode) => {
  const res = await apiClient.get(`/qc/audit/${encodeURIComponent(batchCode)}`);
  return res.data;
};

export const approveQcGate = async (batchCode, payload) => {
  const res = await apiClient.post(`/qc/approve/${encodeURIComponent(batchCode)}`, payload);
  return res.data;
};

// 6. Shelf Allocation & POS Checkout
export const stockShelfFefo = async (batchCode, shelfName, staffName) => {
  const res = await apiClient.post(`/shelf/stock/${encodeURIComponent(batchCode)}`, { shelfName, staffName });
  return res.data;
};

export const fetchFefoQueues = async () => {
  const res = await apiClient.get('/shelf/fefo');
  return res.data;
};

export const posCheckout = async (serialCode, cashierId) => {
  try {
    const res = await apiClient.post('/pos/checkout', { serialCode, cashierId });
    return { status: res.status, data: res.data };
  } catch (err) {
    if (err.response) {
      return { status: err.response.status, data: err.response.data };
    }
    throw err;
  }
};

export const posCheckoutWithRedlock = posCheckout;

export const fetchPosReceipts = async () => {
  const res = await apiClient.get('/pos/receipts');
  return res.data;
};

// 6b. Consumer History & Points (MongoDB)
export const fetchConsumerHistory = async (username) => {
  const res = await apiClient.get(`/consumer/history/${encodeURIComponent(username)}`);
  return res.data;
};

export const saveConsumerHistoryItem = async (username, record) => {
  const res = await apiClient.post(`/consumer/history/${encodeURIComponent(username)}`, record);
  return res.data;
};

export const deleteConsumerHistoryItem = async (username, batchCode) => {
  const res = await apiClient.delete(`/consumer/history/${encodeURIComponent(username)}/${encodeURIComponent(batchCode)}`);
  return res.data;
};

export const clearConsumerHistory = async (username) => {
  const res = await apiClient.delete(`/consumer/history/${encodeURIComponent(username)}`);
  return res.data;
};

// 7. Traceability & Emergency Recall
export const traceByCode = async (code, { readonly = false } = {}) => {
  const res = await apiClient.get(`/trace/${encodeURIComponent(code)}`, {
    params: readonly ? { readonly: true } : undefined,
  });
  return res.data;
};

export const triggerEmergencyRecall = async (batchCode, reason, actorName) => {
  const res = await apiClient.post('/admin/recall', { batchCode, reason, actorName });
  return res.data;
};

// 8. Polyglot Metrics & Data Export
export const fetchNoSqlOverview = async () => {
  const res = await apiClient.get('/nosql/overview');
  return res.data;
};

export const downloadCassandraCsv = async () => {
  const res = await apiClient.get('/nosql/export/cassandra', { responseType: 'blob' });
  return res.data;
};

export const downloadMongoJson = async () => {
  const res = await apiClient.get('/nosql/export/mongodb', { responseType: 'blob' });
  return res.data;
};
