import React, { useState, useEffect } from 'react';
import { changeUserPassword } from '../../../services/api';
import {
  X,
  Copy,
  CheckCircle,
  Lock,
  Power,
  Doc,
  UserCheck,
  ShieldCheck,
  Clock,
  Truck,
  Layers,
  QrCode,
} from '../../MomentumIcons';

const ROLE_LABELS = {
  ADMIN: 'Quản trị hệ thống',
  PRODUCER: 'Cơ sở sản xuất',
  LOGISTICS_DRIVER: 'Tài xế xe lạnh',
  QC_INSPECTOR: 'Kiểm định viên KCS',
  SHELF_OPERATOR: 'Quản lý quầy kệ',
  CASHIER: 'Thu ngân quầy POS',
  CONSUMER: 'Người tiêu dùng',
};

function decodeJwtPayloadUtf8(token) {
  const b64 = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
  const pad = b64.length % 4 ? '='.repeat(4 - (b64.length % 4)) : '';
  const binStr = atob(b64 + pad);
  const bytes = Uint8Array.from(binStr, (ch) => ch.charCodeAt(0));
  return JSON.parse(new TextDecoder('utf-8').decode(bytes));
}

export default function UserProfileModal({
  showUserProfileModal,
  setShowUserProfileModal,
  currentUser,
  handleLogout,
}) {
  const [showPwdForm, setShowPwdForm] = useState(false);
  const [oldPassword, setOldPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPwd, setConfirmPwd] = useState('');
  const [pwdStatus, setPwdStatus] = useState({ type: '', text: '' });
  const [pwdSubmitting, setPwdSubmitting] = useState(false);
  const [copiedField, setCopiedField] = useState('');

  useEffect(() => {
    if (!showUserProfileModal) {
      setShowPwdForm(false);
      setOldPassword('');
      setNewPassword('');
      setConfirmPwd('');
      setPwdStatus({ type: '', text: '' });
      setCopiedField('');
      return;
    }
    const onKeyDown = (e) => {
      if (e.key === 'Escape') setShowUserProfileModal(false);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [showUserProfileModal, setShowUserProfileModal]);

  if (!showUserProfileModal) return null;

  let authStatusText = 'Chưa xác thực';
  let authValid = false;
  try {
    const token = localStorage.getItem('smartchain_jwt_token');
    if (token && token.split('.').length === 3) {
      const payload = decodeJwtPayloadUtf8(token);
      if (payload?.exp) {
        const expMs = payload.exp * 1000;
        if (expMs > Date.now()) {
          authValid = true;
          const minsLeft = Math.max(1, Math.round((expMs - Date.now()) / 60000));
          authStatusText = `Hợp lệ (còn ${minsLeft >= 60 ? `${Math.round(minsLeft / 60)} giờ` : `${minsLeft} phút`})`;
        } else {
          authStatusText = 'Phiên đã hết hạn';
        }
      } else {
        authValid = true;
        authStatusText = 'Hợp lệ';
      }
    }
  } catch {
    authStatusText = 'Phiên không hợp lệ';
  }

  const displayName = currentUser?.fullName || currentUser?.username || 'Người dùng';
  const initials = displayName
    .split(/\s+/)
    .filter(Boolean)
    .slice(-2)
    .map((w) => w[0])
    .join('')
    .toUpperCase() || 'U';
  const roleLabel = ROLE_LABELS[currentUser?.role] || currentUser?.role || 'Thành viên';

  const handleCopyText = async (field, text) => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(field);
      setTimeout(() => setCopiedField(''), 1800);
    } catch {
      setCopiedField('');
    }
  };

  const handleChangePasswordSubmit = async (e) => {
    e.preventDefault();
    setPwdStatus({ type: '', text: '' });
    if (!oldPassword || newPassword.length < 3) {
      setPwdStatus({ type: 'error', text: 'Mật khẩu mới phải có ít nhất 3 ký tự.' });
      return;
    }
    if (newPassword !== confirmPwd) {
      setPwdStatus({ type: 'error', text: 'Xác nhận mật khẩu mới không khớp.' });
      return;
    }
    setPwdSubmitting(true);
    try {
      const res = await changeUserPassword({ oldPassword, newPassword });
      setPwdStatus({ type: 'success', text: res?.message || 'Đổi mật khẩu thành công!' });
      setOldPassword('');
      setNewPassword('');
      setConfirmPwd('');
    } catch (err) {
      setPwdStatus({
        type: 'error',
        text: err?.response?.data?.message || err?.message || 'Đổi mật khẩu thất bại.',
      });
    } finally {
      setPwdSubmitting(false);
    }
  };

  const summaryText = [
    displayName,
    roleLabel,
    currentUser?.phone ? `SĐT: ${currentUser.phone}` : null,
    currentUser?.assignedEntity ? `Mã/Xe: ${currentUser.assignedEntity}` : null,
  ]
    .filter(Boolean)
    .join(' | ');

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) setShowUserProfileModal(false);
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 backdrop-blur-sm p-4 animate-in fade-in duration-150"
    >
      <div className="relative w-full max-w-[440px] max-h-[90vh] overflow-y-auto rounded-xl bg-white p-6 sm:p-7 shadow-[0_24px_64px_rgba(15,23,42,0.18)] border border-slate-100 dark:border-slate-800 dark:bg-[#0F171A]">
        {/* Nút đóng góc trên bên phải */}
        <button
          type="button"
          onClick={() => setShowUserProfileModal(false)}
          aria-label="Đóng thẻ cá nhân"
          className="absolute right-5 top-5 flex h-8 w-8 items-center justify-center rounded-full text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-white/10 dark:hover:text-white transition-colors cursor-pointer"
        >
          <X size={18} />
        </button>

        {/* Phần đầu: Ảnh đại diện tròn + Tên & các thao tác nhanh */}
        <div className="flex items-center gap-5 pr-6">
          <div className="flex h-20 w-20 sm:h-[88px] sm:w-[88px] shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#134E4A] to-[#134E4A] text-white text-2xl sm:text-[26px] font-extrabold tracking-tight shadow-md ring-4 ring-slate-100 dark:ring-slate-800 select-none">
            {initials}
          </div>

          <div className="min-w-0 flex-1">
            <h3 className="text-[19px] sm:text-[21px] font-bold text-[#1A1A1A] dark:text-[#F5F5F5] leading-snug truncate">
              {displayName}
            </h3>

            <div className="mt-2 flex flex-col gap-1.5 text-[12px] text-slate-500 dark:text-neutral-400">
              <button
                type="button"
                onClick={() => handleCopyText('username', currentUser?.username || '')}
                className="inline-flex items-center gap-2 text-left hover:text-[#1A1A1A] dark:hover:text-white transition-colors cursor-pointer"
              >
                {copiedField === 'username' ? (
                  <CheckCircle size={14} className="text-emerald-500 shrink-0" />
                ) : (
                  <Copy size={14} className="text-slate-400 shrink-0" />
                )}
                <span className="truncate">
                  {copiedField === 'username'
                    ? 'Đã sao chép tài khoản'
                    : `Sao chép tài khoản (${currentUser?.username || '—'})`}
                </span>
              </button>

              <button
                type="button"
                onClick={() => handleCopyText('summary', summaryText)}
                className="inline-flex items-center gap-2 text-left hover:text-[#1A1A1A] dark:hover:text-white transition-colors cursor-pointer"
              >
                {copiedField === 'summary' ? (
                  <CheckCircle size={14} className="text-emerald-500 shrink-0" />
                ) : (
                  <QrCode size={14} className="text-slate-400 shrink-0" />
                )}
                <span className="truncate">
                  {copiedField === 'summary' ? 'Đã sao chép thông tin' : 'Sao chép thông tin thẻ'}
                </span>
              </button>

              {currentUser?.assignedEntity && (
                <button
                  type="button"
                  onClick={() => handleCopyText('entity', currentUser.assignedEntity)}
                  className="inline-flex items-center gap-2 text-left hover:text-[#1A1A1A] dark:hover:text-white transition-colors cursor-pointer"
                >
                  {copiedField === 'entity' ? (
                    <CheckCircle size={14} className="text-emerald-500 shrink-0" />
                  ) : (
                    <Truck size={14} className="text-slate-400 shrink-0" />
                  )}
                  <span className="truncate">
                    {copiedField === 'entity'
                      ? 'Đã sao chép biển số / mã'
                      : `Sao chép biển số (${currentUser.assignedEntity})`}
                  </span>
                </button>
              )}
            </div>
          </div>
        </div>

        {/* 2 nút hành động chính cân đối */}
        <div className="mt-5 grid grid-cols-2 gap-3">
          <button
            type="button"
            onClick={() => {
              setShowPwdForm((prev) => !prev);
              setPwdStatus({ type: '', text: '' });
            }}
            className="flex h-10 items-center justify-center gap-2 rounded-xl bg-[#4A5D80] px-4 text-[13px] font-semibold text-white shadow-sm hover:bg-[#3D4E6D] active:scale-[0.99] transition-all cursor-pointer"
          >
            <Lock size={15} />
            <span>{showPwdForm ? 'Ẩn đổi mật khẩu' : 'Đổi mật khẩu'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setShowUserProfileModal(false);
              handleLogout();
            }}
            className="flex h-10 items-center justify-center gap-2 rounded-xl bg-[#4A5D80] px-4 text-[13px] font-semibold text-white shadow-sm hover:bg-rose-600 active:scale-[0.99] transition-all cursor-pointer"
          >
            <Power size={15} />
            <span>Đăng xuất</span>
          </button>
        </div>

        {/* Form đổi mật khẩu thu gọn khi cần */}
        {showPwdForm && (
          <form
            onSubmit={handleChangePasswordSubmit}
            className="mt-4 rounded-lg bg-[#F5F7FA] dark:bg-white/[0.04] p-4 space-y-2.5 text-xs border border-slate-200/60 dark:border-slate-800"
          >
            {pwdStatus.text && (
              <div
                className={`p-2.5 rounded-xl font-semibold ${
                  pwdStatus.type === 'success'
                    ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                    : 'bg-red-500/10 text-red-500'
                }`}
              >
                {pwdStatus.text}
              </div>
            )}
            <input
              type="password"
              required
              value={oldPassword}
              onChange={(e) => setOldPassword(e.target.value)}
              placeholder="Mật khẩu hiện tại..."
              className="w-full rounded-xl border border-slate-200 bg-white p-2.5 text-[#1A1A1A] placeholder:text-slate-400 focus:outline-none focus:border-[#4A5D80] dark:border-slate-800 dark:bg-[#140E0A] dark:text-[#F5F5F5]"
            />
            <input
              type="password"
              required
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="Mật khẩu mới (>= 3 ký tự)..."
              className="w-full rounded-xl border border-slate-200 bg-white p-2.5 text-[#1A1A1A] placeholder:text-slate-400 focus:outline-none focus:border-[#4A5D80] dark:border-slate-800 dark:bg-[#140E0A] dark:text-[#F5F5F5]"
            />
            <input
              type="password"
              required
              value={confirmPwd}
              onChange={(e) => setConfirmPwd(e.target.value)}
              placeholder="Xác nhận mật khẩu mới..."
              className="w-full rounded-xl border border-slate-200 bg-white p-2.5 text-[#1A1A1A] placeholder:text-slate-400 focus:outline-none focus:border-[#4A5D80] dark:border-slate-800 dark:bg-[#140E0A] dark:text-[#F5F5F5]"
            />
            <button
              type="submit"
              disabled={pwdSubmitting}
              className="w-full rounded-xl bg-[#134E4A] dark:bg-[#1B6B5C] py-2 font-bold text-white shadow-sm hover:brightness-105 disabled:opacity-50 cursor-pointer"
            >
              {pwdSubmitting ? 'Đang cập nhật...' : 'Xác nhận đổi mật khẩu'}
            </button>
          </form>
        )}

        {/* Khối thông tin 1: Liên hệ & Xác thực */}
        <div className="mt-4 rounded-lg bg-[#F5F7FA] dark:bg-white/[0.04] px-4 py-3.5 space-y-2.5 text-[12.5px]">
          <div className="flex items-center justify-between gap-4">
            <span className="inline-flex items-center gap-2 text-slate-500 dark:text-neutral-400 shrink-0">
              <Doc size={14} className="text-slate-400" />
              Tên đăng nhập:
            </span>
            <span className="font-semibold text-[#1A1A1A] dark:text-[#F5F5F5] truncate text-right">
              {currentUser?.username || '—'}
            </span>
          </div>

          <div className="flex items-center justify-between gap-4">
            <span className="inline-flex items-center gap-2 text-slate-500 dark:text-neutral-400 shrink-0">
              <UserCheck size={14} className="text-slate-400" />
              Số điện thoại:
            </span>
            <span className="font-semibold text-[#1A1A1A] dark:text-[#F5F5F5] truncate text-right">
              {currentUser?.phone || 'Chưa cập nhật'}
            </span>
          </div>

          <div className="flex items-center justify-between gap-4">
            <span className="inline-flex items-center gap-2 text-slate-500 dark:text-neutral-400 shrink-0">
              <ShieldCheck size={14} className="text-slate-400" />
              CCCD:
            </span>
            <span className="font-semibold text-[#1A1A1A] dark:text-[#F5F5F5] truncate text-right">
              {currentUser?.identityCard || 'Chưa cập nhật'}
            </span>
          </div>

          <div className="flex items-center justify-between gap-4">
            <span className="inline-flex items-center gap-2 text-slate-500 dark:text-neutral-400 shrink-0">
              <Clock size={14} className="text-slate-400" />
              Xác thực:
            </span>
            <span
              className={`inline-flex items-center gap-1.5 font-semibold text-right ${
                authValid ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-500'
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  authValid ? 'bg-emerald-500' : 'bg-red-500'
                }`}
              />
              {authStatusText}
            </span>
          </div>
        </div>

        {/* Khối thông tin 2: Tổ chức & Vận hành */}
        <div className="mt-3 rounded-lg bg-[#F5F7FA] dark:bg-white/[0.04] px-4 py-3.5 space-y-2.5 text-[12.5px]">
          <div className="flex items-center justify-between gap-4">
            <span className="inline-flex items-center gap-2 text-slate-500 dark:text-neutral-400 shrink-0">
              <Layers size={14} className="text-slate-400" />
              Đơn vị:
            </span>
            <span className="font-semibold text-[#1A1A1A] dark:text-[#F5F5F5] truncate text-right">
              {currentUser?.department || 'Chưa cập nhật'}
            </span>
          </div>

          <div className="flex items-center justify-between gap-4">
            <span className="inline-flex items-center gap-2 text-slate-500 dark:text-neutral-400 shrink-0">
              <UserCheck size={14} className="text-slate-400" />
              Vai trò:
            </span>
            <span className="font-semibold text-[#1A1A1A] dark:text-[#F5F5F5] truncate text-right">
              {roleLabel}
            </span>
          </div>

          <div className="flex items-center justify-between gap-4">
            <span className="inline-flex items-center gap-2 text-slate-500 dark:text-neutral-400 shrink-0">
              <Truck size={14} className="text-slate-400" />
              Phương tiện / Mã:
            </span>
            <span className="font-semibold text-[#3B66B0] dark:text-[#134E4A] truncate text-right">
              {currentUser?.assignedEntity || 'Chưa phân công'}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
