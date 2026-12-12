import React, { useState, useEffect } from 'react';
import { Trash2 } from '../../MomentumIcons';

function formatRole(role) {
  const r = (typeof role === 'object' ? role?.roleName : role) || 'LOGISTICS_DRIVER';
  return String(r).replace(/^ROLE_/, '');
}

export default function UserDetailModal({
  selectedUserDetail,
  setSelectedUserDetail,
  handleToggleStatus,
  handleDeleteEnterpriseUser,
  handleSaveUserDetail,
  currentUser = null,
}) {
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!selectedUserDetail) return;
    const onKeyDown = (e) => {
      if (e.key === 'Escape' && !submitting) setSelectedUserDetail(null);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [selectedUserDetail, setSelectedUserDetail, submitting]);

  if (!selectedUserDetail) return null;

  const targetUname = String(selectedUserDetail.username || '').toLowerCase();
  const isProtectedAccount = targetUname === 'admin'
    || (currentUser?.username && targetUname === String(currentUser.username).toLowerCase());

  const onFormSubmit = async (e) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    try {
      await handleSaveUserDetail(e);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-in fade-in">
      <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-xl border border-slate-200/90 bg-white p-7 shadow-2xl dark:border-slate-800 dark:bg-[#0F171A]">
        <div className="flex items-center justify-between pb-4 border-b border-slate-200/90 dark:border-slate-800">
          <div className="flex items-center gap-3">
            <span className="flex h-11 w-11 items-center justify-center rounded-lg bg-[#134E4A] dark:bg-[#1B6B5C] text-white font-extrabold text-base">
              {(selectedUserDetail.fullName || selectedUserDetail.username || 'U').slice(0, 1)}
            </span>
            <div>
              <h3 className="text-base font-extrabold text-[#1A1A1A] dark:text-[#F5F5F5]">
                Chi tiết tài khoản #{selectedUserDetail.userId || selectedUserDetail.id || selectedUserDetail.username}
              </h3>
              <span className="inline-block px-2.5 py-0.5 rounded-md text-[10.5px] font-bold bg-[#134E4A]/10 dark:bg-[#1B6B5C]/10 text-[#134E4A] dark:text-[#5EEAD4]">
                {formatRole(selectedUserDetail.role?.roleName || selectedUserDetail.role)}
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setSelectedUserDetail(null)}
            className="text-neutral-400 hover:text-[#1A1A1A] dark:hover:text-white p-1 text-xl leading-none"
          >
            &times;
          </button>
        </div>

        <form onSubmit={onFormSubmit} className="mt-5 space-y-3.5 text-xs">
          <div>
            <label className="text-neutral-400 font-bold block mb-1">Tên đăng nhập (Bất biến)</label>
            <input
              type="text"
              disabled
              value={selectedUserDetail.username}
              className="w-full rounded-lg border border-slate-200/90 bg-neutral-100 p-2.5 font-mono text-xs dark:border-slate-800 dark:bg-neutral-800"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-neutral-400 font-bold block mb-1">Họ và tên</label>
              <input
                type="text"
                value={selectedUserDetail.fullName || ''}
                onChange={(e) => setSelectedUserDetail({ ...selectedUserDetail, fullName: e.target.value })}
                className="w-full rounded-lg border border-slate-200/90 bg-slate-50 p-2.5 text-xs focus:border-[#134E4A] dark:border-[#2E6F40] dark:border-slate-800 dark:bg-white/[0.02]"
              />
            </div>
            <div>
              <label className="text-neutral-400 font-bold block mb-1">Số điện thoại</label>
              <input
                type="text"
                value={selectedUserDetail.phone || ''}
                onChange={(e) => setSelectedUserDetail({ ...selectedUserDetail, phone: e.target.value })}
                className="w-full rounded-lg border border-slate-200/90 bg-slate-50 p-2.5 text-xs focus:border-[#134E4A] dark:border-[#2E6F40] dark:border-slate-800 dark:bg-white/[0.02]"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-neutral-400 font-bold block mb-1">Phòng ban / Đơn vị</label>
              <input
                type="text"
                value={selectedUserDetail.department || ''}
                onChange={(e) => setSelectedUserDetail({ ...selectedUserDetail, department: e.target.value })}
                className="w-full rounded-lg border border-slate-200/90 bg-slate-50 p-2.5 text-xs focus:border-[#134E4A] dark:border-[#2E6F40] dark:border-slate-800 dark:bg-white/[0.02]"
              />
            </div>
            <div>
              <label className="text-neutral-400 font-bold block mb-1">Căn cước / CCCD</label>
              <input
                type="text"
                value={selectedUserDetail.identityCard || ''}
                onChange={(e) => setSelectedUserDetail({ ...selectedUserDetail, identityCard: e.target.value })}
                className="w-full rounded-lg border border-slate-200/90 bg-slate-50 p-2.5 text-xs focus:border-[#134E4A] dark:border-[#2E6F40] dark:border-slate-800 dark:bg-white/[0.02]"
              />
            </div>
          </div>

          <div>
            <label className="text-neutral-400 font-bold block mb-1">Đơn vị / Phương tiện phụ trách</label>
            <input
              type="text"
              value={selectedUserDetail.assignedEntity || ''}
              onChange={(e) => setSelectedUserDetail({ ...selectedUserDetail, assignedEntity: e.target.value })}
              className="w-full rounded-lg border border-slate-200/90 bg-slate-50 p-2.5 text-xs focus:border-[#134E4A] dark:border-[#2E6F40] dark:border-slate-800 dark:bg-white/[0.02]"
            />
          </div>

          <div className="flex items-center justify-between pt-2">
            <span className="text-neutral-400 font-bold">Trạng thái tài khoản:</span>
            <button
              type="button"
              disabled={isProtectedAccount || submitting}
              onClick={() => handleToggleStatus(selectedUserDetail)}
              className={`px-3 py-1 rounded-full text-xs font-bold transition-all disabled:opacity-40 disabled:cursor-not-allowed ${
                selectedUserDetail.isActive
                  ? 'bg-emerald-500/10 text-emerald-600 hover:bg-red-500/10 hover:text-red-500'
                  : 'bg-red-500/10 text-red-500 hover:bg-emerald-500/10 hover:text-emerald-600'
              }`}
            >
              {isProtectedAccount
                ? 'Tài khoản hệ thống được bảo vệ'
                : selectedUserDetail.isActive
                  ? 'Đang hoạt động (Click để khóa)'
                  : 'Đang bị khóa (Click để mở)'}
            </button>
          </div>

          <div className="mt-6 pt-4 border-t border-slate-200/90 dark:border-slate-800 flex gap-3">
            {!isProtectedAccount && (
              <button
                type="button"
                disabled={submitting}
                onClick={async () => {
                  if (submitting) return;
                  setSubmitting(true);
                  try {
                    await handleDeleteEnterpriseUser(selectedUserDetail.userId, selectedUserDetail.username);
                  } finally {
                    setSubmitting(false);
                  }
                }}
                className="px-4 py-2.5 rounded-lg border border-red-500/30 bg-red-500/10 text-xs font-bold text-red-500 hover:bg-red-500 hover:text-white transition-all flex items-center gap-1.5 disabled:opacity-50"
              >
                <Trash2 size={13} /> Xóa tài khoản
              </button>
            )}
            <button
              type="submit"
              disabled={submitting}
              className="flex-1 py-2.5 rounded-lg bg-[#134E4A] dark:bg-[#1B6B5C] text-xs font-bold text-white shadow-sm hover:brightness-105 transition-all disabled:opacity-50"
            >
              {submitting ? 'Đang lưu...' : 'Lưu thay đổi'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

